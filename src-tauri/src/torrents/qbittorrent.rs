use std::time::Duration;

use anyhow::{bail, Context, Result};
use async_trait::async_trait;
use reqwest::multipart::Form;
use serde::Deserialize;

use crate::models::QBitTorrentInfo;

use super::system::{validate_magnet_uri, validate_torrent_url};
use super::{TorrentCapabilities, TorrentHandler};

pub const QBIT_TRACKER_TAG: &str = "beryl";
const HTTP_TIMEOUT_SECS: u64 = 20;
const USER_AGENT: &str = "Beryl/1.0";

/// Handoff handler that pushes magnets and `.torrent` URLs to a qBittorrent WebUI v2 instance.
#[derive(Debug, Clone)]
pub struct QBittorrentHandler {
    base_url: String,
    username: Option<String>,
    password: Option<String>,
    client: reqwest::Client,
}

impl QBittorrentHandler {
    /// Creates a handler targeting `base_url` with optional WebUI credentials.
    pub fn new(
        base_url: impl Into<String>,
        username: Option<String>,
        password: Option<String>,
    ) -> Self {
        let client = reqwest::Client::builder()
            .cookie_store(true)
            .user_agent(USER_AGENT)
            .timeout(Duration::from_secs(HTTP_TIMEOUT_SECS))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            base_url: base_url.into().trim().trim_end_matches('/').to_string(),
            username,
            password,
            client,
        }
    }

    async fn authenticate(&self) -> Result<()> {
        let user = self.username.as_deref().unwrap_or("");
        let pass = self.password.as_deref().unwrap_or("");
        if user.is_empty() && pass.is_empty() {
            return Ok(());
        }

        let login_url = format!("{}/api/v2/auth/login", self.base_url);
        let resp = self
            .client
            .post(&login_url)
            .form(&[("username", user), ("password", pass)])
            .send()
            .await
            .context("qBittorrent login request failed")?;

        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            bail!("qBittorrent login failed with HTTP {status}: {}", body.trim());
        }
        if body.trim() != "Ok." {
            bail!("qBittorrent login rejected: {}", body.trim());
        }
        Ok(())
    }

    async fn add_torrent_urls(&self, url: &str, save_path: Option<&str>) -> Result<()> {
        if self.base_url.is_empty() {
            bail!("qBittorrent base URL is not configured");
        }
        self.authenticate().await?;

        let mut form = Form::new()
            .text("urls", url.to_string())
            .text("tags", QBIT_TRACKER_TAG.to_string());
        if let Some(path) = save_path.map(str::trim).filter(|s| !s.is_empty()) {
            form = form.text("savepath", path.to_string());
        }

        let add_url = format!("{}/api/v2/torrents/add", self.base_url);
        let resp = self
            .client
            .post(&add_url)
            .multipart(form)
            .send()
            .await
            .context("qBittorrent torrents/add request failed")?;

        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            bail!(
                "qBittorrent torrents/add failed with HTTP {status}: {}",
                body.trim()
            );
        }
        if body.trim().eq_ignore_ascii_case("Fails.") {
            bail!("qBittorrent rejected torrent addition");
        }
        Ok(())
    }

    /// Lists all qBittorrent torrents tagged with `beryl`.
    pub async fn list_tracked_torrents(&self) -> Result<Vec<QBitTorrentInfo>> {
        if self.base_url.is_empty() {
            bail!("qBittorrent base URL is not configured");
        }
        self.authenticate().await?;

        let url = format!("{}/api/v2/torrents/info?tag={QBIT_TRACKER_TAG}", self.base_url);
        let resp = self
            .client
            .get(&url)
            .send()
            .await
            .context("qBittorrent torrents/info request failed")?;

        let status = resp.status();
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            bail!(
                "qBittorrent torrents/info failed with HTTP {status}: {}",
                body.trim()
            );
        }

        let raw: Vec<RawQBitTorrent> = resp
            .json()
            .await
            .context("failed to parse qBittorrent torrents/info JSON")?;

        Ok(raw
            .into_iter()
            .map(|t| QBitTorrentInfo {
                hash: t.hash,
                name: t.name,
                size: t.size.max(0) as u64,
                progress: t.progress.clamp(0.0, 1.0),
                dlspeed: t.dlspeed.max(0) as u64,
                upspeed: t.upspeed.max(0) as u64,
                eta: t.eta,
                state: t.state,
                num_seeds: t.num_seeds,
                num_leechs: t.num_leechs,
                save_path: t.save_path,
            })
            .collect())
    }

    /// Controls a tracked qBittorrent torrent (`pause`, `resume`, or `remove`).
    /// Supports both qBittorrent v5 (`stop`/`start`) and v4 (`pause`/`resume`) endpoints.
    pub async fn control_torrent(
        &self,
        hash: &str,
        action: &str,
        delete_files: bool,
    ) -> Result<()> {
        if self.base_url.is_empty() {
            bail!("qBittorrent base URL is not configured");
        }
        let clean_hash = hash.trim();
        if clean_hash.is_empty() {
            bail!("torrent hash cannot be empty");
        }
        self.authenticate().await?;

        match action.trim().to_ascii_lowercase().as_str() {
            "pause" | "stop" => {
                self.post_with_v4_fallback("stop", "pause", &[("hashes", clean_hash)])
                    .await
            }
            "resume" | "start" => {
                self.post_with_v4_fallback("start", "resume", &[("hashes", clean_hash)])
                    .await
            }
            "remove" | "delete" => {
                let delete_flag = if delete_files { "true" } else { "false" };
                let url = format!("{}/api/v2/torrents/delete", self.base_url);
                let resp = self
                    .client
                    .post(&url)
                    .form(&[("hashes", clean_hash), ("deleteFiles", delete_flag)])
                    .send()
                    .await
                    .context("qBittorrent torrents/delete request failed")?;
                let status = resp.status();
                if !status.is_success() {
                    let body = resp.text().await.unwrap_or_default();
                    bail!(
                        "qBittorrent torrents/delete failed with HTTP {status}: {}",
                        body.trim()
                    );
                }
                Ok(())
            }
            other => bail!("unsupported qBittorrent action: {other}"),
        }
    }

    async fn post_with_v4_fallback(
        &self,
        v5_endpoint: &str,
        v4_endpoint: &str,
        form: &[(&str, &str)],
    ) -> Result<()> {
        let v5_url = format!("{}/api/v2/torrents/{v5_endpoint}", self.base_url);
        let resp = self
            .client
            .post(&v5_url)
            .form(form)
            .send()
            .await
            .with_context(|| format!("qBittorrent torrents/{v5_endpoint} request failed"))?;

        if resp.status() == reqwest::StatusCode::NOT_FOUND {
            let v4_url = format!("{}/api/v2/torrents/{v4_endpoint}", self.base_url);
            let fallback = self
                .client
                .post(&v4_url)
                .form(form)
                .send()
                .await
                .with_context(|| format!("qBittorrent torrents/{v4_endpoint} request failed"))?;
            let status = fallback.status();
            if !status.is_success() {
                let body = fallback.text().await.unwrap_or_default();
                bail!(
                    "qBittorrent torrents/{v4_endpoint} failed with HTTP {status}: {}",
                    body.trim()
                );
            }
            return Ok(());
        }

        let status = resp.status();
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            bail!(
                "qBittorrent torrents/{v5_endpoint} failed with HTTP {status}: {}",
                body.trim()
            );
        }
        Ok(())
    }
}

#[derive(Debug, Deserialize)]
struct RawQBitTorrent {
    hash: String,
    name: String,
    #[serde(default)]
    size: i64,
    #[serde(default)]
    progress: f64,
    #[serde(default)]
    dlspeed: i64,
    #[serde(default)]
    upspeed: i64,
    #[serde(default)]
    eta: i64,
    #[serde(default)]
    state: String,
    #[serde(default)]
    num_seeds: i64,
    #[serde(default)]
    num_leechs: i64,
    #[serde(default)]
    save_path: String,
}

#[async_trait]
impl TorrentHandler for QBittorrentHandler {
    fn name(&self) -> &'static str {
        "qBittorrent"
    }

    fn capabilities(&self) -> TorrentCapabilities {
        TorrentCapabilities {
            name: self.name().to_string(),
            supports_save_path: true,
            supports_embedded_progress: self.supports_embedded_progress(),
        }
    }

    async fn handoff_magnet(&self, magnet: &str, save_path: Option<&str>) -> Result<()> {
        let valid = validate_magnet_uri(magnet)?;
        self.add_torrent_urls(&valid, save_path).await
    }

    async fn handoff_torrent_file(&self, url: &str, save_path: Option<&str>) -> Result<()> {
        let valid = validate_torrent_url(url)?;
        self.add_torrent_urls(&valid, save_path).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[derive(Debug, Clone)]
    struct RecordedReq {
        method: String,
        target: String,
        headers: HashMap<String, String>,
        body: String,
    }

    async fn spawn_qbt_mock<F>(handler: F) -> (String, Arc<Mutex<Vec<RecordedReq>>>)
    where
        F: Fn(&RecordedReq) -> (u16, Vec<(&'static str, &'static str)>, String)
            + Send
            + Sync
            + 'static,
    {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let log = Arc::new(Mutex::new(Vec::new()));
        let log_clone = Arc::clone(&log);
        let handler = Arc::new(handler);

        tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else {
                    break;
                };
                let log_inner = Arc::clone(&log_clone);
                let handler_inner = Arc::clone(&handler);
                tokio::spawn(async move {
                    let mut buf = Vec::new();
                    let mut chunk = [0u8; 4096];
                    let header_end;
                    loop {
                        let n = match stream.read(&mut chunk).await {
                            Ok(0) | Err(_) => return,
                            Ok(n) => n,
                        };
                        buf.extend_from_slice(&chunk[..n]);
                        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                            header_end = pos + 4;
                            break;
                        }
                    }

                    let header_str = String::from_utf8_lossy(&buf[..header_end]).to_string();
                    let mut lines = header_str.split("\r\n");
                    let request_line = lines.next().unwrap_or_default();
                    let mut parts = request_line.split_whitespace();
                    let method = parts.next().unwrap_or_default().to_string();
                    let target = parts.next().unwrap_or_default().to_string();

                    let mut headers = HashMap::new();
                    let mut content_len = 0usize;
                    for line in lines {
                        if let Some((k, v)) = line.split_once(':') {
                            let kl = k.trim().to_ascii_lowercase();
                            let val = v.trim().to_string();
                            if kl == "content-length" {
                                content_len = val.parse::<usize>().unwrap_or(0);
                            }
                            headers.insert(kl, val);
                        }
                    }

                    while buf.len() < header_end + content_len {
                        let n = match stream.read(&mut chunk).await {
                            Ok(0) | Err(_) => break,
                            Ok(n) => n,
                        };
                        buf.extend_from_slice(&chunk[..n]);
                    }
                    let body_end = (header_end + content_len).min(buf.len());
                    let body = String::from_utf8_lossy(&buf[header_end..body_end]).to_string();

                    let req = RecordedReq {
                        method,
                        target,
                        headers,
                        body,
                    };
                    log_inner.lock().unwrap().push(req.clone());

                    let (status, extra_headers, resp_body) = handler_inner(&req);
                    let reason = if status == 200 { "OK" } else { "Error" };
                    let mut raw = format!(
                        "HTTP/1.1 {status} {reason}\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n",
                        resp_body.len()
                    );
                    for (k, v) in extra_headers {
                        raw.push_str(&format!("{k}: {v}\r\n"));
                    }
                    raw.push_str("\r\n");
                    raw.push_str(&resp_body);

                    let _ = stream.write_all(raw.as_bytes()).await;
                    let _ = stream.shutdown().await;
                });
            }
        });

        (format!("http://{addr}"), log)
    }

    #[tokio::test]
    async fn qbittorrent_handler_authenticates_and_posts_magnet_with_savepath() {
        let (base_url, log) = spawn_qbt_mock(|req| match req.target.as_str() {
            "/api/v2/auth/login" => (
                200,
                vec![("Set-Cookie", "SID=test_sid; Path=/")],
                "Ok.".to_string(),
            ),
            "/api/v2/torrents/add" => (200, vec![], "Ok.".to_string()),
            _ => (404, vec![], "Not Found".to_string()),
        })
        .await;

        let handler =
            QBittorrentHandler::new(format!("{base_url}/"), Some("admin".into()), Some("secret".into()));
        let magnet = "magnet:?xt=urn:btih:ABCDEF1234567890&dn=Frieren";
        handler
            .handoff_magnet(magnet, Some("D:\\Anime\\Frieren"))
            .await
            .unwrap();

        let recorded = log.lock().unwrap();
        assert_eq!(recorded.len(), 2);

        assert_eq!(recorded[0].method, "POST");
        assert_eq!(recorded[0].target, "/api/v2/auth/login");
        assert!(recorded[0].body.contains("username=admin"));
        assert!(recorded[0].body.contains("password=secret"));

        assert_eq!(recorded[1].method, "POST");
        assert_eq!(recorded[1].target, "/api/v2/torrents/add");
        assert_eq!(
            recorded[1].headers.get("cookie").map(String::as_str),
            Some("SID=test_sid")
        );
        let ct = recorded[1]
            .headers
            .get("content-type")
            .cloned()
            .unwrap_or_default();
        assert!(ct.starts_with("multipart/form-data"));
        assert!(recorded[1].body.contains("name=\"urls\""));
        assert!(recorded[1].body.contains(magnet));
        assert!(recorded[1].body.contains("name=\"tags\""));
        assert!(recorded[1].body.contains(QBIT_TRACKER_TAG));
        assert!(recorded[1].body.contains("name=\"savepath\""));
        assert!(recorded[1].body.contains("D:\\Anime\\Frieren"));
    }

    #[tokio::test]
    async fn qbittorrent_handler_rejects_failed_login_and_skips_add() {
        let (base_url, log) = spawn_qbt_mock(|req| match req.target.as_str() {
            "/api/v2/auth/login" => (200, vec![], "Fails.".to_string()),
            _ => (200, vec![], "Ok.".to_string()),
        })
        .await;

        let handler =
            QBittorrentHandler::new(base_url, Some("admin".into()), Some("wrong".into()));
        let err = handler
            .handoff_magnet("magnet:?xt=urn:btih:1234", None)
            .await
            .unwrap_err();
        assert!(err.to_string().to_lowercase().contains("login")
            || err.to_string().contains("Fails."));

        let recorded = log.lock().unwrap();
        assert_eq!(recorded.len(), 1);
        assert_eq!(recorded[0].target, "/api/v2/auth/login");
    }

    #[tokio::test]
    async fn qbittorrent_handler_adds_torrent_url_without_login_when_no_credentials() {
        let (base_url, log) = spawn_qbt_mock(|req| match req.target.as_str() {
            "/api/v2/torrents/add" => (200, vec![], "Ok.".to_string()),
            _ => (404, vec![], "Not Found".to_string()),
        })
        .await;

        let handler = QBittorrentHandler::new(base_url, None, None);
        handler
            .handoff_torrent_file("https://nyaa.si/download/123.torrent", None)
            .await
            .unwrap();

        let recorded = log.lock().unwrap();
        assert_eq!(recorded.len(), 1);
        assert_eq!(recorded[0].target, "/api/v2/torrents/add");
        assert!(recorded[0]
            .body
            .contains("https://nyaa.si/download/123.torrent"));
        assert!(!recorded[0].body.contains("name=\"savepath\""));
    }

    #[tokio::test]
    async fn qbittorrent_lists_tracked_torrents_and_controls_with_v4_fallback() {
        let (base_url, log) = spawn_qbt_mock(|req| match req.target.as_str() {
            "/api/v2/torrents/info?tag=beryl" => (
                200,
                vec![("Content-Type", "application/json")],
                r#"[{
                    "hash": "abc123",
                    "name": "[SubsPlease] Frieren - 06 (1080p).mkv",
                    "size": 1400000000,
                    "progress": 0.625,
                    "dlspeed": 5242880,
                    "upspeed": 102400,
                    "eta": 180,
                    "state": "downloading",
                    "num_seeds": 42,
                    "num_leechs": 7,
                    "save_path": "D:\\Anime"
                }]"#
                .to_string(),
            ),
            // Simulate qBittorrent v4 returning 404 on v5 stop/start endpoints
            "/api/v2/torrents/stop" | "/api/v2/torrents/start" => {
                (404, vec![], "Not Found".to_string())
            }
            "/api/v2/torrents/pause"
            | "/api/v2/torrents/resume"
            | "/api/v2/torrents/delete" => (200, vec![], "Ok.".to_string()),
            _ => (404, vec![], "Not Found".to_string()),
        })
        .await;

        let handler = QBittorrentHandler::new(base_url, None, None);
        let list = handler.list_tracked_torrents().await.unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].hash, "abc123");
        assert_eq!(list[0].progress, 0.625);
        assert_eq!(list[0].dlspeed, 5_242_880);
        assert_eq!(list[0].num_seeds, 42);
        assert_eq!(list[0].state, "downloading");

        handler.control_torrent("abc123", "pause", false).await.unwrap();
        handler.control_torrent("abc123", "resume", false).await.unwrap();
        handler.control_torrent("abc123", "remove", true).await.unwrap();

        let recorded = log.lock().unwrap();
        assert!(recorded.iter().any(|r| r.target == "/api/v2/torrents/stop"));
        assert!(recorded
            .iter()
            .any(|r| r.target == "/api/v2/torrents/pause" && r.body.contains("hashes=abc123")));
        assert!(recorded
            .iter()
            .any(|r| r.target == "/api/v2/torrents/resume" && r.body.contains("hashes=abc123")));
        assert!(recorded.iter().any(|r| r.target == "/api/v2/torrents/delete"
            && r.body.contains("hashes=abc123")
            && r.body.contains("deleteFiles=true")));
    }
}
