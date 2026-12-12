use std::time::Duration;

use anyhow::{bail, Context, Result};
use quick_xml::events::Event;
use quick_xml::Reader;
use scraper::{ElementRef, Html, Selector};
use url::Url;

use crate::models::{TorrentDetail, TorrentItem, TorrentQuery, TorrentSearchResponse};

pub const DEFAULT_NYAA_BASE_URL: &str = "https://nyaa.si";
const HTTP_TIMEOUT_SECS: u64 = 20;
const USER_AGENT: &str = "Beryl/1.0";

/// Client for searching torrents on `nyaa.si` (or compatible mirrors) via HTML with RSS fallback.
#[derive(Debug, Clone)]
pub struct NyaaClient {
    base_url: String,
    client: reqwest::Client,
}

impl Default for NyaaClient {
    fn default() -> Self {
        Self::new(DEFAULT_NYAA_BASE_URL)
    }
}

impl NyaaClient {
    /// Creates a client configured for `base_url`, normalizing any trailing slash.
    pub fn new(base_url: impl Into<String>) -> Self {
        let client = reqwest::Client::builder()
            .user_agent(USER_AGENT)
            .timeout(Duration::from_secs(HTTP_TIMEOUT_SECS))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            base_url: normalize_base_url(base_url),
            client,
        }
    }

    /// Searches `nyaa.si` using HTML parsing and falls back to RSS if HTML yields no rows or fails.
    pub async fn search(&self, query: &TorrentQuery) -> Result<Vec<TorrentItem>> {
        Ok(self.search_paged(query).await?.items)
    }

    /// Searches `nyaa.si` and returns both parsed rows and the total Nyaa page count from HTML pagination.
    pub async fn search_paged(&self, query: &TorrentQuery) -> Result<TorrentSearchResponse> {
        let current_page = query.page.unwrap_or(1).max(1);
        let html_url = build_search_url(&self.base_url, query, false)?;
        if let Ok(resp) = self.client.get(&html_url).send().await {
            if resp.status().is_success() {
                if let Ok(html) = resp.text().await {
                    let items = parse_nyaa_html(&html, &self.base_url);
                    if !items.is_empty() {
                        let total_pages = parse_nyaa_total_pages(&html, current_page);
                        return Ok(TorrentSearchResponse { items, total_pages });
                    }
                }
            }
        }

        let rss_url = build_search_url(&self.base_url, query, true)?;
        let resp = self
            .client
            .get(&rss_url)
            .send()
            .await
            .context("nyaa RSS request failed")?;
        let status = resp.status();
        if !status.is_success() {
            bail!("nyaa search failed with HTTP {status}");
        }
        let xml = resp.text().await.context("failed to read nyaa RSS body")?;
        let items = parse_nyaa_rss(&xml, &self.base_url);
        Ok(TorrentSearchResponse {
            items,
            total_pages: current_page,
        })
    }

    /// Fetches and parses a `nyaa.si/view/<id>` detail page for in-app inspection.
    pub async fn fetch_detail(&self, view_url: &str) -> Result<TorrentDetail> {
        let resolved = normalize_url(view_url, &self.base_url);
        if resolved.is_empty()
            || (!resolved.starts_with("https://") && !resolved.starts_with("http://"))
        {
            bail!("invalid torrent detail URL");
        }
        let resp = self
            .client
            .get(&resolved)
            .send()
            .await
            .context("nyaa torrent detail request failed")?;
        let status = resp.status();
        if !status.is_success() {
            bail!("nyaa torrent detail failed with HTTP {status}");
        }
        let html = resp
            .text()
            .await
            .context("failed to read nyaa torrent detail body")?;
        Ok(parse_nyaa_detail_html(&html, &resolved, &self.base_url))
    }
}

fn normalize_base_url(base_url: impl Into<String>) -> String {
    let trimmed = base_url.into().trim().trim_end_matches('/').to_string();
    if trimmed.is_empty() {
        DEFAULT_NYAA_BASE_URL.to_string()
    } else {
        trimmed
    }
}

fn build_search_url(base_url: &str, query: &TorrentQuery, rss: bool) -> Result<String> {
    let mut url = Url::parse(&format!("{}/", base_url.trim_end_matches('/')))
        .context("invalid nyaa base URL")?;
    {
        let mut pairs = url.query_pairs_mut();
        if rss {
            pairs.append_pair("page", "rss");
        }
        pairs.append_pair("f", &query.filter);
        pairs.append_pair("c", &query.category);
        pairs.append_pair("q", &query.query);
        pairs.append_pair("s", &query.sort_by);
        pairs.append_pair("o", &query.order);
        if let Some(page) = query.page {
            pairs.append_pair("p", &page.to_string());
        }
    }
    Ok(url.into())
}

fn normalize_url(raw: &str, base_url: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || trimmed.starts_with("magnet:")
    {
        return trimmed.to_string();
    }
    if let Ok(base) = Url::parse(&format!("{}/", base_url.trim_end_matches('/'))) {
        if let Ok(joined) = base.join(trimmed) {
            return joined.into();
        }
    }
    format!(
        "{}/{}",
        base_url.trim_end_matches('/'),
        trimmed.trim_start_matches('/')
    )
}

fn parse_count(raw: &str) -> u32 {
    let digits: String = raw.chars().filter(|c| c.is_ascii_digit()).collect();
    digits.parse::<u32>().unwrap_or(0)
}

fn collect_text(el: ElementRef<'_>) -> String {
    el.text().collect::<Vec<_>>().join(" ").split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Extracts the highest page number advertised by Nyaa's `ul.pagination` bar.
pub fn parse_nyaa_total_pages(html: &str, fallback_page: u32) -> u32 {
    let doc = Html::parse_document(html);
    let Ok(sel) = Selector::parse("ul.pagination li a") else {
        return fallback_page.max(1);
    };
    let mut max_page = fallback_page.max(1);
    for a in doc.select(&sel) {
        let text = collect_text(a);
        if let Ok(num) = text.trim().parse::<u32>() {
            if num > max_page {
                max_page = num;
            }
        }
    }
    max_page
}

/// Parses `nyaa.si` search result rows from HTML.
pub fn parse_nyaa_html(html: &str, base_url: &str) -> Vec<TorrentItem> {
    let norm_base = normalize_base_url(base_url);
    let doc = Html::parse_document(html);

    let Ok(row_sel) = Selector::parse("table.torrent-list tbody tr") else {
        return Vec::new();
    };
    let Ok(td_sel) = Selector::parse("td") else {
        return Vec::new();
    };
    let Ok(a_sel) = Selector::parse("a") else {
        return Vec::new();
    };
    let Ok(img_sel) = Selector::parse("img") else {
        return Vec::new();
    };

    let mut items = Vec::new();
    for row in doc.select(&row_sel) {
        let is_trusted = row.value().classes().any(|c| c == "success");
        let is_remake = row.value().classes().any(|c| c == "danger");

        let tds: Vec<ElementRef<'_>> = row.select(&td_sel).collect();
        if tds.len() < 8 {
            continue;
        }

        let category = tds[0]
            .select(&a_sel)
            .find_map(|a| a.value().attr("title").map(str::trim).filter(|s| !s.is_empty()))
            .or_else(|| {
                tds[0]
                    .select(&img_sel)
                    .find_map(|img| img.value().attr("alt").map(str::trim).filter(|s| !s.is_empty()))
            })
            .map(str::to_string)
            .unwrap_or_else(|| collect_text(tds[0]));

        let title_link = tds[1].select(&a_sel).find(|a| {
            let is_comments_class = a.value().classes().any(|c| c == "comments");
            let is_comments_href = a
                .value()
                .attr("href")
                .is_some_and(|h| h.contains("#comments"));
            !is_comments_class && !is_comments_href
        });

        let view_url = title_link
            .and_then(|a| a.value().attr("href"))
            .map(|h| normalize_url(h, &norm_base))
            .unwrap_or_default();

        let title = title_link
            .and_then(|a| {
                let from_attr = a
                    .value()
                    .attr("title")
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                from_attr.or_else(|| {
                    let t = collect_text(a);
                    (!t.is_empty()).then_some(t)
                })
            })
            .unwrap_or_else(|| collect_text(tds[1]));

        if title.is_empty() {
            continue;
        }

        let mut magnet_url = String::new();
        let mut torrent_url = String::new();
        for a in tds[2].select(&a_sel) {
            let Some(href) = a.value().attr("href").map(str::trim) else {
                continue;
            };
            if href.starts_with("magnet:") {
                magnet_url = href.to_string();
            } else if href.ends_with(".torrent") || href.contains("/download/") {
                torrent_url = normalize_url(href, &norm_base);
            }
        }

        let size = collect_text(tds[3]);
        let published_at = {
            let txt = collect_text(tds[4]);
            if txt.is_empty() {
                tds[4]
                    .value()
                    .attr("data-timestamp")
                    .unwrap_or_default()
                    .to_string()
            } else {
                txt
            }
        };
        let seeders = parse_count(&collect_text(tds[5]));
        let leechers = parse_count(&collect_text(tds[6]));
        let downloads = parse_count(&collect_text(tds[7]));

        items.push(TorrentItem {
            title,
            category,
            magnet_url,
            torrent_url,
            view_url,
            size,
            seeders,
            leechers,
            downloads,
            published_at,
            is_trusted,
            is_remake,
        });
    }

    items
}

#[derive(Default)]
struct RssItemBuilder {
    title: String,
    category: String,
    torrent_url: String,
    magnet_url: String,
    view_url: String,
    info_hash: String,
    size: String,
    seeders: u32,
    leechers: u32,
    downloads: u32,
    published_at: String,
    is_trusted: bool,
    is_remake: bool,
}

fn parse_rss_bool(raw: &str) -> bool {
    matches!(
        raw.trim().to_ascii_lowercase().as_str(),
        "yes" | "true" | "1"
    )
}

/// Parses `nyaa.si` search result items from RSS XML.
pub fn parse_nyaa_rss(xml: &str, base_url: &str) -> Vec<TorrentItem> {
    let norm_base = normalize_base_url(base_url);
    let mut reader = Reader::from_str(xml);

    let mut items = Vec::new();
    let mut current: Option<RssItemBuilder> = None;
    let mut current_tag: Option<String> = None;
    let mut current_text = String::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let tag = e.name().as_ref().to_string();
                if tag == "item" {
                    current = Some(RssItemBuilder::default());
                    current_tag = None;
                    current_text.clear();
                } else if current.is_some() {
                    current_tag = Some(tag);
                    current_text.clear();
                }
            }
            Ok(Event::Empty(e)) => {
                if let Some(item) = current.as_mut() {
                    if e.name().as_ref() == "enclosure" {
                        let xml_version = quick_xml::XmlVersion::default();
                        for attr in e.attributes().flatten() {
                            if attr.key.as_ref() == "url" {
                                if let Ok(val) = attr.normalized_value(xml_version) {
                                    if item.torrent_url.is_empty() {
                                        item.torrent_url = normalize_url(val.as_ref(), &norm_base);
                                    }
                                }
                            }
                        }
                    }
                }
            }
            Ok(Event::Text(e)) => {
                if current.is_some() && current_tag.is_some() {
                    current_text.push_str(e.xml10_content().as_ref());
                }
            }
            Ok(Event::CData(e)) => {
                if current.is_some() && current_tag.is_some() {
                    current_text.push_str(e.as_ref());
                }
            }
            Ok(Event::GeneralRef(e)) => {
                if current.is_some() && current_tag.is_some() {
                    if let Ok(Some(ch)) = e.resolve_char_ref() {
                        current_text.push(ch);
                    } else if let Some(resolved) =
                        quick_xml::escape::resolve_xml_entity(e.as_ref())
                    {
                        current_text.push_str(resolved);
                    }
                }
            }
            Ok(Event::End(e)) => {
                let name = e.name();
                let tag = name.as_ref();
                if tag == "item" {
                    if let Some(mut item) = current.take() {
                        if !item.title.is_empty() {
                            if item.magnet_url.is_empty() && !item.info_hash.is_empty() {
                                let encoded_dn: String =
                                    url::form_urlencoded::byte_serialize(item.title.as_bytes())
                                        .collect();
                                item.magnet_url = format!(
                                    "magnet:?xt=urn:btih:{}&dn={encoded_dn}",
                                    item.info_hash
                                );
                            }
                            items.push(TorrentItem {
                                title: item.title,
                                category: item.category,
                                magnet_url: item.magnet_url,
                                torrent_url: item.torrent_url,
                                view_url: item.view_url,
                                size: item.size,
                                seeders: item.seeders,
                                leechers: item.leechers,
                                downloads: item.downloads,
                                published_at: item.published_at,
                                is_trusted: item.is_trusted,
                                is_remake: item.is_remake,
                            });
                        }
                    }
                } else if let (Some(item), Some(active_tag)) =
                    (current.as_mut(), current_tag.as_deref())
                {
                    if active_tag == tag {
                        apply_rss_field(item, active_tag, &current_text, &norm_base);
                    }
                }
                current_tag = None;
                current_text.clear();
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }

    items
}

fn apply_rss_field(item: &mut RssItemBuilder, tag: &str, value: &str, base_url: &str) {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return;
    }
    match tag {
        "title" => item.title.push_str(trimmed),
        "link" => {
            if trimmed.starts_with("magnet:") {
                item.magnet_url = trimmed.to_string();
            } else {
                item.torrent_url = normalize_url(trimmed, base_url);
            }
        }
        "guid" => {
            if trimmed.contains("/view/") {
                item.view_url = normalize_url(trimmed, base_url);
            }
        }
        "pubDate" => item.published_at = trimmed.to_string(),
        "nyaa:seeders" => item.seeders = parse_count(trimmed),
        "nyaa:leechers" => item.leechers = parse_count(trimmed),
        "nyaa:downloads" => item.downloads = parse_count(trimmed),
        "nyaa:infoHash" => item.info_hash = trimmed.to_string(),
        "nyaa:category" => item.category = trimmed.to_string(),
        "nyaa:categoryId" if item.category.is_empty() => item.category = trimmed.to_string(),
        "category" if item.category.is_empty() => item.category = trimmed.to_string(),
        "nyaa:size" => item.size = trimmed.to_string(),
        "nyaa:trusted" => item.is_trusted = parse_rss_bool(trimmed),
        "nyaa:remake" => item.is_remake = parse_rss_bool(trimmed),
        "nyaa:magnet" | "magnetURI" if trimmed.starts_with("magnet:") => {
            item.magnet_url = trimmed.to_string();
        }
        _ => {}
    }
}

/// Parses a `nyaa.si/view/<id>` HTML page into structured `TorrentDetail`.
pub fn parse_nyaa_detail_html(html: &str, view_url: &str, base_url: &str) -> TorrentDetail {
    let norm_base = normalize_base_url(base_url);
    let doc = Html::parse_document(html);

    let panel_sel = Selector::parse("div.panel").ok();
    let title_sel = Selector::parse("h3.panel-title").ok();
    let row_sel = Selector::parse("div.panel-body div.row").ok();
    let col_sel = Selector::parse("div").ok();
    let desc_sel = Selector::parse("#torrent-description").ok();
    let file_sel = Selector::parse("div.torrent-file-list li").ok();
    let footer_a_sel = Selector::parse("div.panel-footer a").ok();

    let mut is_trusted = false;
    let mut is_remake = false;
    if let Some(ref sel) = panel_sel {
        if let Some(panel) = doc.select(sel).next() {
            is_trusted = panel.value().classes().any(|c| c == "panel-success");
            is_remake = panel.value().classes().any(|c| c == "panel-danger");
        }
    }

    let title = title_sel
        .as_ref()
        .and_then(|sel| doc.select(sel).next())
        .map(collect_text)
        .unwrap_or_default();

    let mut category = String::new();
    let mut submitter = None;
    let mut information = None;
    let mut file_size = String::new();
    let mut published_at = String::new();
    let mut seeders = 0u32;
    let mut leechers = 0u32;
    let mut downloads = 0u32;
    let mut info_hash = None;

    if let (Some(ref r_sel), Some(ref c_sel)) = (row_sel, col_sel) {
        for row in doc.select(r_sel) {
            let cols: Vec<ElementRef<'_>> = row
                .children()
                .filter_map(ElementRef::wrap)
                .filter(|el| el.value().name() == "div")
                .collect();
            let _ = c_sel;
            let mut i = 0;
            while i + 1 < cols.len() {
                let label = collect_text(cols[i]).to_ascii_lowercase();
                let value = collect_text(cols[i + 1]);
                if !value.is_empty() {
                    if label.starts_with("category") {
                        category = value;
                    } else if label.starts_with("date") {
                        published_at = value;
                    } else if label.starts_with("submitter") {
                        submitter = Some(value);
                    } else if label.starts_with("seeders") {
                        seeders = parse_count(&value);
                    } else if label.starts_with("leechers") {
                        leechers = parse_count(&value);
                    } else if label.starts_with("completed") {
                        downloads = parse_count(&value);
                    } else if label.starts_with("information") {
                        information = Some(value);
                    } else if label.starts_with("file size") {
                        file_size = value;
                    } else if label.starts_with("info hash") {
                        info_hash = Some(value);
                    }
                }
                i += 2;
            }
        }
    }

    let mut magnet_url = String::new();
    let mut torrent_url = String::new();
    if let Some(ref sel) = footer_a_sel {
        for a in doc.select(sel) {
            let Some(href) = a.value().attr("href").map(str::trim) else {
                continue;
            };
            if href.starts_with("magnet:") {
                magnet_url = href.to_string();
            } else if href.ends_with(".torrent") || href.contains("/download/") {
                torrent_url = normalize_url(href, &norm_base);
            }
        }
    }

    let description = desc_sel
        .as_ref()
        .and_then(|sel| doc.select(sel).next())
        .map(|el| el.text().collect::<Vec<_>>().join("").trim().to_string())
        .filter(|s| !s.is_empty());

    let mut files = Vec::new();
    if let Some(ref sel) = file_sel {
        for li in doc.select(sel) {
            // Skip directory wrapper nodes that contain nested <ul>.
            let has_ul = li
                .children()
                .filter_map(ElementRef::wrap)
                .any(|el| el.value().name() == "ul");
            if has_ul {
                continue;
            }
            let text = collect_text(li);
            if !text.is_empty() {
                files.push(text);
            }
            if files.len() >= 100 {
                break;
            }
        }
    }

    TorrentDetail {
        title,
        view_url: view_url.to_string(),
        category,
        submitter,
        information,
        file_size,
        published_at,
        seeders,
        leechers,
        downloads,
        info_hash,
        magnet_url,
        torrent_url,
        description,
        files,
        is_trusted,
        is_remake,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    async fn spawn_nyaa_mock<F>(handler: F) -> (String, Arc<Mutex<Vec<String>>>)
    where
        F: Fn(&str) -> (u16, &'static str, String) + Send + Sync + 'static,
    {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let targets = Arc::new(Mutex::new(Vec::new()));
        let targets_clone = Arc::clone(&targets);
        let handler = Arc::new(handler);

        tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else {
                    break;
                };
                let targets_inner = Arc::clone(&targets_clone);
                let handler_inner = Arc::clone(&handler);
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = stream.read(&mut buf).await.unwrap_or(0);
                    if n == 0 {
                        return;
                    }
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let target = req
                        .lines()
                        .next()
                        .and_then(|line| line.split_whitespace().nth(1))
                        .unwrap_or_default()
                        .to_string();
                    targets_inner.lock().unwrap().push(target.clone());
                    let (status, content_type, body) = handler_inner(&target);
                    let reason = if status == 200 { "OK" } else { "Error" };
                    let resp = format!(
                        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = stream.write_all(resp.as_bytes()).await;
                    let _ = stream.shutdown().await;
                });
            }
        });

        (format!("http://{addr}"), targets)
    }

    #[test]
    fn parses_nyaa_html_rows_with_trusted_remake_seeders_and_magnet() {
        let html = r#"
        <html><body>
        <table class="torrent-list">
          <tbody>
            <tr class="success">
              <td>
                <a href="/?c=1_2" title="Anime - English-translated">
                  <img src="/static/img/icons/nyaa/1_2.png" alt="Anime - English-translated" />
                </a>
              </td>
              <td colspan="2">
                <a href="/view/1712345#comments" class="comments" title="4 comments">4</a>
                <a href="/view/1712345" title="[SubsPlease] Sousou no Frieren - 01 (1080p) [1234ABCD].mkv">[SubsPlease] Sousou no Frieren - 01 (1080p) [1234ABCD].mkv</a>
              </td>
              <td class="text-center">
                <a href="/download/1712345.torrent">dl</a>
                <a href="magnet:?xt=urn:btih:ABCDEF1234567890&amp;dn=Frieren">mag</a>
              </td>
              <td class="text-center">1.4 GiB</td>
              <td class="text-center" data-timestamp="1696000000">2023-09-29 12:00</td>
              <td class="text-center">120</td>
              <td class="text-center">15</td>
              <td class="text-center">5432</td>
            </tr>
            <tr class="danger">
              <td>
                <a href="/?c=3_1">
                  <img src="/static/img/icons/nyaa/3_1.png" alt="Literature - English-translated" />
                </a>
              </td>
              <td colspan="2">
                <a href="/view/1712346" title="[Group] Manga Vol 01">[Group] Manga Vol 01</a>
              </td>
              <td class="text-center">
                <a href="https://nyaa.si/download/1712346.torrent">dl</a>
                <a href="magnet:?xt=urn:btih:0987654321FEDCBA&amp;dn=Manga">mag</a>
              </td>
              <td class="text-center">85.2 MiB</td>
              <td class="text-center" data-timestamp="1696061700">2023-09-30 08:15</td>
              <td class="text-center">42</td>
              <td class="text-center">3</td>
              <td class="text-center">901</td>
            </tr>
          </tbody>
        </table>
        </body></html>
        "#;

        let items = parse_nyaa_html(html, "https://nyaa.si/");
        assert_eq!(items.len(), 2);

        assert_eq!(
            items[0].title,
            "[SubsPlease] Sousou no Frieren - 01 (1080p) [1234ABCD].mkv"
        );
        assert_eq!(items[0].category, "Anime - English-translated");
        assert_eq!(
            items[0].torrent_url,
            "https://nyaa.si/download/1712345.torrent"
        );
        assert_eq!(
            items[0].magnet_url,
            "magnet:?xt=urn:btih:ABCDEF1234567890&dn=Frieren"
        );
        assert_eq!(items[0].size, "1.4 GiB");
        assert_eq!(items[0].published_at, "2023-09-29 12:00");
        assert_eq!(items[0].seeders, 120);
        assert_eq!(items[0].leechers, 15);
        assert_eq!(items[0].downloads, 5432);
        assert!(items[0].is_trusted);
        assert!(!items[0].is_remake);

        assert_eq!(items[1].title, "[Group] Manga Vol 01");
        assert_eq!(items[1].category, "Literature - English-translated");
        assert_eq!(
            items[1].torrent_url,
            "https://nyaa.si/download/1712346.torrent"
        );
        assert_eq!(
            items[1].magnet_url,
            "magnet:?xt=urn:btih:0987654321FEDCBA&dn=Manga"
        );
        assert_eq!(items[1].size, "85.2 MiB");
        assert_eq!(items[1].published_at, "2023-09-30 08:15");
        assert_eq!(items[1].seeders, 42);
        assert_eq!(items[1].leechers, 3);
        assert_eq!(items[1].downloads, 901);
        assert!(!items[1].is_trusted);
        assert!(items[1].is_remake);
    }

    #[test]
    fn parses_nyaa_rss_items_with_info_hash_trusted_and_remake() {
        let rss = r#"<?xml version="1.0" encoding="UTF-8"?>
        <rss xmlns:atom="http://www.w3.org/2005/Atom" xmlns:nyaa="https://nyaa.si/xmlns/nyaa" version="2.0">
          <channel>
            <title>Nyaa - Home - Torrent File RSS</title>
            <item>
              <title>[SubsPlease] Frieren &amp; Fern - 02 (1080p).mkv</title>
              <link>/download/1712999.torrent</link>
              <pubDate>Fri, 06 Oct 2023 12:00:00 -0000</pubDate>
              <nyaa:seeders>250</nyaa:seeders>
              <nyaa:leechers>12</nyaa:leechers>
              <nyaa:downloads>3400</nyaa:downloads>
              <nyaa:infoHash>1111222233334444555566667777888899990000</nyaa:infoHash>
              <nyaa:category>Anime - English-translated</nyaa:category>
              <nyaa:size>1.3 GiB</nyaa:size>
              <nyaa:trusted>Yes</nyaa:trusted>
              <nyaa:remake>No</nyaa:remake>
            </item>
            <item>
              <title>[Remake] Frieren Manga Ch 10</title>
              <link>https://nyaa.si/download/1713000.torrent</link>
              <pubDate>Sat, 07 Oct 2023 09:00:00 -0000</pubDate>
              <nyaa:seeders>18</nyaa:seeders>
              <nyaa:leechers>2</nyaa:leechers>
              <nyaa:downloads>110</nyaa:downloads>
              <nyaa:infoHash>aaaabbbbccccddddeeeeffff0000111122223333</nyaa:infoHash>
              <nyaa:category>Literature - English-translated</nyaa:category>
              <nyaa:size>45.0 MiB</nyaa:size>
              <nyaa:trusted>No</nyaa:trusted>
              <nyaa:remake>Yes</nyaa:remake>
            </item>
          </channel>
        </rss>
        "#;

        let items = parse_nyaa_rss(rss, "https://nyaa.si");
        assert_eq!(items.len(), 2);

        assert_eq!(items[0].title, "[SubsPlease] Frieren & Fern - 02 (1080p).mkv");
        assert_eq!(items[0].category, "Anime - English-translated");
        assert_eq!(
            items[0].torrent_url,
            "https://nyaa.si/download/1712999.torrent"
        );
        assert!(items[0]
            .magnet_url
            .starts_with("magnet:?xt=urn:btih:1111222233334444555566667777888899990000"));
        assert_eq!(items[0].size, "1.3 GiB");
        assert_eq!(items[0].seeders, 250);
        assert_eq!(items[0].leechers, 12);
        assert_eq!(items[0].downloads, 3400);
        assert!(items[0].is_trusted);
        assert!(!items[0].is_remake);

        assert_eq!(items[1].title, "[Remake] Frieren Manga Ch 10");
        assert!(!items[1].is_trusted);
        assert!(items[1].is_remake);
    }

    #[tokio::test]
    async fn search_falls_back_to_rss_when_html_returns_no_rows() {
        let (base_url, targets) = spawn_nyaa_mock(|target| {
            if target.contains("page=rss") {
                (
                    200,
                    "application/rss+xml",
                    r#"<rss xmlns:nyaa="https://nyaa.si/xmlns/nyaa" version="2.0"><channel><item><title>Fallback Torrent</title><link>/download/99.torrent</link><pubDate>Mon, 09 Oct 2023 00:00:00 -0000</pubDate><nyaa:seeders>10</nyaa:seeders><nyaa:leechers>1</nyaa:leechers><nyaa:downloads>55</nyaa:downloads><nyaa:infoHash>abcdef0123456789abcdef0123456789abcdef01</nyaa:infoHash><nyaa:category>Anime - English-translated</nyaa:category><nyaa:size>500 MiB</nyaa:size><nyaa:trusted>No</nyaa:trusted><nyaa:remake>No</nyaa:remake></item></channel></rss>"#.to_string(),
                )
            } else {
                (200, "text/html", "<html><body><p>Changed layout</p></body></html>".to_string())
            }
        })
        .await;

        let client = NyaaClient::new(format!("{base_url}/"));
        let query = TorrentQuery {
            query: "Frieren 1080p".into(),
            category: "1_2".into(),
            filter: "2".into(),
            sort_by: "seeders".into(),
            order: "desc".into(),
            page: Some(2),
        };

        let items = client.search(&query).await.unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].title, "Fallback Torrent");
        assert_eq!(items[0].torrent_url, format!("{base_url}/download/99.torrent"));

        let recorded = targets.lock().unwrap();
        assert_eq!(recorded.len(), 2);
        assert!(recorded[0].contains("f=2"));
        assert!(recorded[0].contains("c=1_2"));
        assert!(recorded[0].contains("q=Frieren+1080p") || recorded[0].contains("q=Frieren%201080p"));
        assert!(recorded[0].contains("s=seeders"));
        assert!(recorded[0].contains("o=desc"));
        assert!(recorded[0].contains("p=2"));
        assert!(recorded[1].contains("page=rss"));
    }

    #[tokio::test]
    async fn search_uses_html_without_rss_when_rows_present() {
        let (base_url, targets) = spawn_nyaa_mock(|_target| {
            (
                200,
                "text/html",
                r#"<table class="torrent-list"><tbody><tr class="success"><td><a title="Anime - English-translated"></a></td><td colspan="2"><a href="/view/1" title="Direct HTML Hit">Direct HTML Hit</a></td><td><a href="/download/1.torrent"></a><a href="magnet:?xt=urn:btih:1234"></a></td><td>1.0 GiB</td><td>2024-01-01 00:00</td><td>50</td><td>5</td><td>100</td></tr></tbody></table>"#.to_string(),
            )
        })
        .await;

        let client = NyaaClient::new(base_url);
        let items = client.search(&TorrentQuery::default()).await.unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].title, "Direct HTML Hit");
        assert!(items[0].is_trusted);
        assert!(items[0].view_url.ends_with("/view/1"));
        assert_eq!(targets.lock().unwrap().len(), 1);
    }

    #[test]
    fn parse_nyaa_detail_html_extracts_metadata_description_and_files() {
        let html = r#"
        <div class="panel panel-success">
          <div class="panel-heading"><h3 class="panel-title">[SubsPlease] Frieren - 01 (1080p).mkv</h3></div>
          <div class="panel-body">
            <div class="row">
              <div class="col-md-1">Category:</div><div class="col-md-5">Anime - English-translated</div>
              <div class="col-md-1">Date:</div><div class="col-md-5">2026-01-01 12:00 UTC</div>
            </div>
            <div class="row">
              <div class="col-md-1">Submitter:</div><div class="col-md-5">SubsPlease</div>
              <div class="col-md-1">Seeders:</div><div class="col-md-5">420</div>
            </div>
            <div class="row">
              <div class="col-md-1">Information:</div><div class="col-md-5">https://subsplease.org</div>
              <div class="col-md-1">Leechers:</div><div class="col-md-5">15</div>
            </div>
            <div class="row">
              <div class="col-md-1">File size:</div><div class="col-md-5">1.4 GiB</div>
              <div class="col-md-1">Completed:</div><div class="col-md-5">9800</div>
            </div>
            <div class="row">
              <div class="col-md-1">Info hash:</div><div class="col-md-5">deadbeef123456</div>
            </div>
          </div>
          <div class="panel-footer">
            <a href="/download/12345.torrent">Download Torrent</a>
            <a href="magnet:?xt=urn:btih:deadbeef123456">Magnet</a>
          </div>
        </div>
        <div id="torrent-description">Official release with English subtitles.</div>
        <div class="torrent-file-list"><ul><li>[SubsPlease] Frieren - 01 (1080p).mkv (1.4 GiB)</li></ul></div>
        "#;

        let detail = parse_nyaa_detail_html(html, "https://nyaa.si/view/12345", "https://nyaa.si");
        assert!(detail.is_trusted);
        assert!(!detail.is_remake);
        assert_eq!(detail.submitter.as_deref(), Some("SubsPlease"));
        assert_eq!(detail.seeders, 420);
        assert_eq!(detail.leechers, 15);
        assert_eq!(detail.downloads, 9800);
        assert_eq!(detail.file_size, "1.4 GiB");
        assert_eq!(detail.info_hash.as_deref(), Some("deadbeef123456"));
        assert_eq!(detail.torrent_url, "https://nyaa.si/download/12345.torrent");
        assert_eq!(detail.magnet_url, "magnet:?xt=urn:btih:deadbeef123456");
        assert_eq!(
            detail.description.as_deref(),
            Some("Official release with English subtitles.")
        );
        assert_eq!(detail.files.len(), 1);
    }

    #[test]
    fn parse_nyaa_total_pages_reads_highest_page_from_pagination_bar() {
        let html = r#"
        <ul class="pagination">
          <li class="previous disabled"><a>&laquo;</a></li>
          <li class="active"><a>1</a></li>
          <li><a href="/?p=2">2</a></li>
          <li><a href="/?p=3">3</a></li>
          <li class="disabled"><a>...</a></li>
          <li><a href="/?p=14">14</a></li>
          <li><a href="/?p=15">15</a></li>
          <li class="next"><a href="/?p=2">&raquo;</a></li>
        </ul>
        "#;
        assert_eq!(parse_nyaa_total_pages(html, 1), 15);
        assert_eq!(parse_nyaa_total_pages("<html></html>", 1), 1);
    }
}
