use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use anyhow::{anyhow, bail, Context, Result};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;
use tokio::sync::Semaphore;

use crate::db::Database;

pub const DEFAULT_ANILIST_GRAPHQL_URL: &str = "https://graphql.anilist.co";
const DEFAULT_MAX_CONCURRENCY: usize = 6;
const MAX_ATTEMPTS: usize = 3;
const DEFAULT_BASE_RETRY_DELAY_MS: u64 = 200;
const NEGATIVE_BANNER_TTL_SECS: i64 = 7 * 86_400;
const HTTP_TIMEOUT_SECS: u64 = 20;
const USER_AGENT: &str = "Beryl/1.0";
const KNOWN_EXTENSIONS: [&str; 4] = ["jpg", "jpeg", "png", "webp"];
const BANNER_BY_MAL_QUERY: &str =
    "query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { bannerImage } }";

static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Summary statistics for the local artwork disk cache.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CacheStats {
    pub file_count: usize,
    pub total_bytes: u64,
    pub cache_dir: String,
}

/// Content-addressed local disk cache for anime covers and banners with bounded concurrency,
/// transient HTTP retries, atomic writes, and lazy AniList banner enrichment.
#[derive(Debug, Clone)]
pub struct MediaCache {
    cache_dir: PathBuf,
    client: reqwest::Client,
    semaphore: Arc<Semaphore>,
    anilist_url: String,
    base_retry_delay: Duration,
}

#[derive(Deserialize)]
struct AniListBannerResponse {
    data: Option<AniListBannerData>,
    errors: Option<Vec<serde_json::Value>>,
}

#[derive(Deserialize)]
struct AniListBannerData {
    #[serde(rename = "Media")]
    media: Option<AniListBannerMedia>,
}

#[derive(Deserialize)]
struct AniListBannerMedia {
    #[serde(rename = "bannerImage")]
    banner_image: Option<String>,
}

impl MediaCache {
    /// Creates a cache rooted at `cache_dir` bounded to `max_concurrency` concurrent HTTP fetches.
    pub fn new(cache_dir: PathBuf, max_concurrency: usize) -> Self {
        Self::with_anilist_url(cache_dir, max_concurrency, DEFAULT_ANILIST_GRAPHQL_URL)
    }

    /// Creates a cache with a custom AniList GraphQL endpoint (used for testing).
    pub fn with_anilist_url(
        cache_dir: PathBuf,
        max_concurrency: usize,
        anilist_url: impl Into<String>,
    ) -> Self {
        let permits = if max_concurrency == 0 {
            DEFAULT_MAX_CONCURRENCY
        } else {
            max_concurrency
        };
        let client = reqwest::Client::builder()
            .user_agent(USER_AGENT)
            .timeout(Duration::from_secs(HTTP_TIMEOUT_SECS))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            cache_dir,
            client,
            semaphore: Arc::new(Semaphore::new(permits)),
            anilist_url: anilist_url.into(),
            base_retry_delay: Duration::from_millis(DEFAULT_BASE_RETRY_DELAY_MS),
        }
    }

    /// Overrides the base exponential backoff delay between retry attempts.
    pub fn with_retry_delay(mut self, delay: Duration) -> Self {
        self.base_retry_delay = delay;
        self
    }

    /// Returns the root directory used by this cache.
    pub fn cache_dir(&self) -> &Path {
        &self.cache_dir
    }

    /// Returns the cached disk path for `url` if already present and non-empty, without performing HTTP I/O.
    pub async fn get_cached_path_if_present(&self, url: &str) -> Option<PathBuf> {
        let trimmed = url.trim();
        if trimmed.is_empty() {
            return None;
        }
        let hex = sha256_hex(trimmed);
        let url_ext = infer_ext_from_url(trimmed);
        self.find_cached_file(&hex, url_ext).await
    }

    /// Returns the cached banner disk path for `mal_id` if already recorded in `banner_cache_meta`
    /// and present on disk, without performing any HTTP requests.
    pub async fn get_cached_banner_for_mal(&self, mal_id: i64, db: &Database) -> Option<PathBuf> {
        let (cached_url, _) = db.get_banner_cache(mal_id).ok().flatten()?;
        let url = cached_url
            .as_deref()
            .map(str::trim)
            .filter(|u| !u.is_empty())?;
        self.get_cached_path_if_present(url).await
    }

    /// Ensures `url` is cached on disk under `<cache_dir>/<sha256>.<ext>` and returns its path.
    pub async fn ensure_cached(&self, url: &str) -> Result<PathBuf> {
        let trimmed = url.trim();
        if trimmed.is_empty() {
            bail!("artwork URL cannot be empty");
        }

        let hex = sha256_hex(trimmed);
        let url_ext = infer_ext_from_url(trimmed);

        if let Some(existing) = self.find_cached_file(&hex, url_ext).await {
            return Ok(existing);
        }

        let _permit = self
            .semaphore
            .acquire()
            .await
            .context("media cache semaphore closed")?;

        // Re-check after acquiring a permit in case another task completed the same download.
        if let Some(existing) = self.find_cached_file(&hex, url_ext).await {
            return Ok(existing);
        }

        let (bytes, ct_ext) = self.fetch_image_bytes_with_retry(trimmed).await?;
        let ext = url_ext.or(ct_ext).unwrap_or("jpg");
        let target_path = self.cache_dir.join(format!("{hex}.{ext}"));

        write_atomic(&target_path, &bytes).await?;
        Ok(target_path)
    }

    /// Lazily resolves and caches an AniList banner image for `mal_id`, honoring a 7-day negative cache.
    pub async fn resolve_banner_for_mal(
        &self,
        mal_id: i64,
        db: &Database,
    ) -> Result<Option<PathBuf>> {
        if let Some((cached_url, checked_at)) = db.get_banner_cache(mal_id)? {
            if let Some(url) = cached_url.filter(|u| !u.trim().is_empty()) {
                return self.ensure_cached(&url).await.map(Some);
            }
            let now = Utc::now().timestamp();
            if now - checked_at < NEGATIVE_BANNER_TTL_SECS {
                return Ok(None);
            }
        }

        let banner_url = {
            let _permit = self
                .semaphore
                .acquire()
                .await
                .context("media cache semaphore closed")?;
            self.query_anilist_banner(mal_id).await?
        };

        let now = Utc::now().timestamp();
        db.set_banner_cache(mal_id, banner_url.as_deref(), now)?;

        match banner_url {
            Some(url) => self.ensure_cached(&url).await.map(Some),
            None => Ok(None),
        }
    }

    /// Returns file count and byte size of cached artwork files currently stored in `cache_dir`.
    pub async fn cache_stats(&self) -> Result<CacheStats> {
        let mut dir = match tokio::fs::read_dir(&self.cache_dir).await {
            Ok(dir) => dir,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                return Ok(CacheStats {
                    file_count: 0,
                    total_bytes: 0,
                    cache_dir: self.cache_dir.to_string_lossy().into_owned(),
                });
            }
            Err(err) => return Err(err).context("failed to read media cache directory"),
        };

        let mut file_count = 0usize;
        let mut total_bytes = 0u64;

        while let Some(entry) = dir.next_entry().await? {
            let name = entry.file_name();
            if name.to_string_lossy().contains(".tmp.") {
                continue;
            }
            let meta = match entry.metadata().await {
                Ok(m) => m,
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => continue,
                Err(err) => return Err(err.into()),
            };
            if meta.is_file() {
                file_count += 1;
                total_bytes += meta.len();
            }
        }

        Ok(CacheStats {
            file_count,
            total_bytes,
            cache_dir: self.cache_dir.to_string_lossy().into_owned(),
        })
    }

    /// Removes all cached artwork files in `cache_dir`, succeeding even if the directory does not exist.
    pub async fn clear(&self) -> Result<()> {
        let mut dir = match tokio::fs::read_dir(&self.cache_dir).await {
            Ok(dir) => dir,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(err) => return Err(err).context("failed to read media cache directory"),
        };

        while let Some(entry) = dir.next_entry().await? {
            let meta = match entry.metadata().await {
                Ok(m) => m,
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => continue,
                Err(err) => return Err(err.into()),
            };
            if meta.is_file() {
                match tokio::fs::remove_file(entry.path()).await {
                    Ok(()) => {}
                    Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
                    Err(err) => {
                        return Err(err).with_context(|| {
                            format!("failed to remove cached file {}", entry.path().display())
                        });
                    }
                }
            }
        }

        Ok(())
    }

    async fn find_cached_file(
        &self,
        hex: &str,
        preferred_ext: Option<&'static str>,
    ) -> Option<PathBuf> {
        if let Some(ext) = preferred_ext {
            let candidate = self.cache_dir.join(format!("{hex}.{ext}"));
            if is_nonempty_file(&candidate).await {
                return Some(candidate);
            }
        }

        for ext in KNOWN_EXTENSIONS {
            if Some(ext) == preferred_ext {
                continue;
            }
            let candidate = self.cache_dir.join(format!("{hex}.{ext}"));
            if is_nonempty_file(&candidate).await {
                return Some(candidate);
            }
        }

        None
    }

    async fn fetch_image_bytes_with_retry(
        &self,
        url: &str,
    ) -> Result<(Vec<u8>, Option<&'static str>)> {
        let mut last_err: Option<anyhow::Error> = None;

        for attempt in 1..=MAX_ATTEMPTS {
            match self.client.get(url).send().await {
                Ok(resp) => {
                    let status = resp.status();
                    if status.is_success() {
                        let ct_ext = infer_ext_from_content_type(
                            resp.headers()
                                .get(reqwest::header::CONTENT_TYPE)
                                .and_then(|v| v.to_str().ok()),
                        );
                        match resp.bytes().await {
                            Ok(bytes) => {
                                if bytes.is_empty() {
                                    bail!("downloaded empty image payload from {url}");
                                }
                                return Ok((bytes.to_vec(), ct_ext));
                            }
                            Err(err) => {
                                last_err = Some(
                                    anyhow!(err).context("failed reading artwork response body"),
                                );
                            }
                        }
                    } else if is_retryable_status(status) {
                        last_err = Some(anyhow!("artwork request to {url} returned HTTP {status}"));
                    } else {
                        bail!("artwork request to {url} failed with HTTP {status}");
                    }
                }
                Err(err) => {
                    last_err = Some(anyhow!(err).context("artwork HTTP request failed"));
                }
            }

            if attempt < MAX_ATTEMPTS {
                tokio::time::sleep(self.retry_delay_for_attempt(attempt)).await;
            }
        }

        Err(last_err.unwrap_or_else(|| anyhow!("artwork download failed after {MAX_ATTEMPTS} attempts")))
    }

    async fn query_anilist_banner(&self, mal_id: i64) -> Result<Option<String>> {
        let payload = serde_json::json!({
            "query": BANNER_BY_MAL_QUERY,
            "variables": { "idMal": mal_id }
        });

        let mut last_err: Option<anyhow::Error> = None;

        for attempt in 1..=MAX_ATTEMPTS {
            match self.client.post(&self.anilist_url).json(&payload).send().await {
                Ok(resp) => {
                    let status = resp.status();
                    if status == reqwest::StatusCode::NOT_FOUND {
                        return Ok(None);
                    }
                    if status.is_success() {
                        let parsed: AniListBannerResponse = resp
                            .json()
                            .await
                            .context("failed to parse AniList banner GraphQL response")?;
                        let has_errors = parsed.errors.as_ref().is_some_and(|e| !e.is_empty());
                        let media = parsed.data.and_then(|d| d.media);
                        if has_errors && media.is_none() {
                            last_err = Some(anyhow!(
                                "AniList banner GraphQL returned errors without media payload"
                            ));
                        } else {
                            let banner = media
                                .and_then(|m| m.banner_image)
                                .map(|s| s.trim().to_string())
                                .filter(|s| !s.is_empty());
                            return Ok(banner);
                        }
                    } else if is_retryable_status(status) {
                        last_err = Some(anyhow!("AniList banner lookup returned HTTP {status}"));
                    } else {
                        bail!("AniList banner lookup failed with HTTP {status}");
                    }
                }
                Err(err) => {
                    last_err = Some(anyhow!(err).context("AniList banner lookup request failed"));
                }
            }

            if attempt < MAX_ATTEMPTS {
                tokio::time::sleep(self.retry_delay_for_attempt(attempt)).await;
            }
        }

        Err(last_err
            .unwrap_or_else(|| anyhow!("AniList banner lookup failed after {MAX_ATTEMPTS} attempts")))
    }

    fn retry_delay_for_attempt(&self, attempt: usize) -> Duration {
        let shift = u32::try_from(attempt.saturating_sub(1)).unwrap_or(0).min(10);
        self.base_retry_delay.saturating_mul(1u32 << shift)
    }
}

fn is_retryable_status(status: reqwest::StatusCode) -> bool {
    status == reqwest::StatusCode::TOO_MANY_REQUESTS || status.is_server_error()
}

fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn infer_ext_from_url(raw_url: &str) -> Option<&'static str> {
    let parsed = url::Url::parse(raw_url).ok()?;
    let last_segment = parsed.path_segments()?.next_back()?;
    let (_, ext) = last_segment.rsplit_once('.')?;
    match ext.to_ascii_lowercase().as_str() {
        "jpg" => Some("jpg"),
        "jpeg" => Some("jpeg"),
        "png" => Some("png"),
        "webp" => Some("webp"),
        _ => None,
    }
}

fn infer_ext_from_content_type(content_type: Option<&str>) -> Option<&'static str> {
    let mime = content_type?.split(';').next()?.trim().to_ascii_lowercase();
    match mime.as_str() {
        "image/jpeg" | "image/jpg" => Some("jpg"),
        "image/png" => Some("png"),
        "image/webp" => Some("webp"),
        _ => None,
    }
}

async fn is_nonempty_file(path: &Path) -> bool {
    tokio::fs::metadata(path)
        .await
        .map(|m| m.is_file() && m.len() > 0)
        .unwrap_or(false)
}

async fn write_atomic(target: &Path, bytes: &[u8]) -> Result<()> {
    let parent = target
        .parent()
        .context("cache target path has no parent directory")?;
    tokio::fs::create_dir_all(parent)
        .await
        .context("failed to create media cache directory")?;

    let filename = target
        .file_name()
        .and_then(|n| n.to_str())
        .context("invalid cache target filename")?;
    let seq = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp_path = parent.join(format!("{filename}.tmp.{}.{seq}", std::process::id()));

    {
        let mut file = tokio::fs::File::create(&tmp_path)
            .await
            .with_context(|| format!("failed to create temp cache file {}", tmp_path.display()))?;
        if let Err(err) = file.write_all(bytes).await {
            drop(file);
            let _ = tokio::fs::remove_file(&tmp_path).await;
            return Err(err).context("failed to write temp cache file");
        }
        if let Err(err) = file.flush().await {
            drop(file);
            let _ = tokio::fs::remove_file(&tmp_path).await;
            return Err(err).context("failed to flush temp cache file");
        }
    }

    if let Err(rename_err) = tokio::fs::rename(&tmp_path, target).await {
        if is_nonempty_file(target).await {
            let _ = tokio::fs::remove_file(&tmp_path).await;
            return Ok(());
        }
        let _ = tokio::fs::remove_file(target).await;
        if let Err(retry_err) = tokio::fs::rename(&tmp_path, target).await {
            let _ = tokio::fs::remove_file(&tmp_path).await;
            return Err(retry_err).with_context(|| {
                format!(
                    "failed to atomically move temp file {} into {} (initial error: {rename_err})",
                    tmp_path.display(),
                    target.display()
                )
            });
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use chrono::Utc;
    use tempfile::TempDir;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;

    #[derive(Clone, Debug)]
    struct MockRequest {
        method: String,
        target: String,
        body: String,
    }

    struct MockHttpResponse {
        status: u16,
        content_type: &'static str,
        body: Vec<u8>,
    }

    impl MockHttpResponse {
        fn bytes(status: u16, content_type: &'static str, body: Vec<u8>) -> Self {
            Self {
                status,
                content_type,
                body,
            }
        }

        fn json(status: u16, body: impl Into<String>) -> Self {
            Self {
                status,
                content_type: "application/json",
                body: body.into().into_bytes(),
            }
        }
    }

    async fn spawn_mock_server<F>(handler: F) -> (String, Arc<Mutex<Vec<MockRequest>>>)
    where
        F: Fn(&MockRequest, usize) -> MockHttpResponse + Send + Sync + 'static,
    {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let log = Arc::new(Mutex::new(Vec::new()));
        let log_clone = Arc::clone(&log);
        let counter = Arc::new(AtomicUsize::new(0));
        let handler = Arc::new(handler);

        tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else {
                    break;
                };
                let log_inner = Arc::clone(&log_clone);
                let counter_inner = Arc::clone(&counter);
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

                    let req = MockRequest {
                        method,
                        target,
                        body,
                    };
                    let idx = counter_inner.fetch_add(1, Ordering::SeqCst);
                    log_inner.lock().unwrap().push(req.clone());

                    let resp = handler_inner(&req, idx);
                    let reason = match resp.status {
                        200 => "OK",
                        404 => "Not Found",
                        429 => "Too Many Requests",
                        500 => "Internal Server Error",
                        503 => "Service Unavailable",
                        _ => "Error",
                    };
                    let head = format!(
                        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        resp.status,
                        reason,
                        resp.content_type,
                        resp.body.len()
                    );
                    let _ = stream.write_all(head.as_bytes()).await;
                    let _ = stream.write_all(&resp.body).await;
                    let _ = stream.shutdown().await;
                });
            }
        });

        (format!("http://{addr}"), log)
    }

    #[tokio::test]
    async fn retries_transient_failure_and_serves_subsequent_calls_from_disk() {
        let tmp = TempDir::new().unwrap();
        let png_bytes = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4];
        let png_clone = png_bytes.clone();

        let (base_url, requests) = spawn_mock_server(move |_req, idx| {
            if idx == 0 {
                MockHttpResponse::bytes(503, "text/plain", b"try again".to_vec())
            } else {
                MockHttpResponse::bytes(200, "image/png", png_clone.clone())
            }
        })
        .await;

        let cache = MediaCache::new(tmp.path().join("cache"), 6)
            .with_retry_delay(Duration::from_millis(5));
        let url = format!("{base_url}/artwork/cover.png");

        let first_path = cache.ensure_cached(&url).await.unwrap();
        assert!(first_path.exists());
        assert_eq!(first_path.extension().and_then(|e| e.to_str()), Some("png"));
        assert_eq!(std::fs::read(&first_path).unwrap(), png_bytes);
        assert_eq!(requests.lock().unwrap().len(), 2);

        let second_path = cache.ensure_cached(&url).await.unwrap();
        assert_eq!(second_path, first_path);
        assert_eq!(requests.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn negative_banner_cache_prevents_repeated_anilist_lookups() {
        let tmp = TempDir::new().unwrap();
        let db = Database::open_in_memory().unwrap();
        let (base_url, requests) = spawn_mock_server(|req, _idx| {
            assert_eq!(req.method, "POST");
            let parsed: serde_json::Value = serde_json::from_str(&req.body).unwrap();
            assert_eq!(parsed["variables"]["idMal"].as_i64(), Some(52991));
            MockHttpResponse::json(200, r#"{"data":{"Media":{"bannerImage":null}}}"#)
        })
        .await;

        let cache = MediaCache::with_anilist_url(
            tmp.path().join("cache"),
            6,
            format!("{base_url}/graphql"),
        )
        .with_retry_delay(Duration::from_millis(5));

        let first = cache.resolve_banner_for_mal(52991, &db).await.unwrap();
        assert_eq!(first, None);
        assert_eq!(requests.lock().unwrap().len(), 1);

        let second = cache.resolve_banner_for_mal(52991, &db).await.unwrap();
        assert_eq!(second, None);
        assert_eq!(requests.lock().unwrap().len(), 1);

        // Simulate expired negative cache (> 7 days old) triggering a fresh lookup.
        let eight_days_ago = Utc::now().timestamp() - (8 * 86_400);
        db.set_banner_cache(52991, None, eight_days_ago).unwrap();
        let third = cache.resolve_banner_for_mal(52991, &db).await.unwrap();
        assert_eq!(third, None);
        assert_eq!(requests.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn positive_banner_resolution_caches_banner_and_uses_db_cache() {
        let tmp = TempDir::new().unwrap();
        let db = Database::open_in_memory().unwrap();
        let webp_bytes = b"RIFF\x12\x00\x00\x00WEBPVP8 ".to_vec();
        let webp_clone = webp_bytes.clone();

        let base_url_holder: Arc<Mutex<String>> = Arc::new(Mutex::new(String::new()));
        let holder_for_srv = Arc::clone(&base_url_holder);

        let (base_url, requests) = spawn_mock_server(move |req, _idx| {
            if req.target == "/graphql" {
                let parsed: serde_json::Value = serde_json::from_str(&req.body).unwrap();
                assert_eq!(parsed["variables"]["idMal"].as_i64(), Some(1535));
                let origin = holder_for_srv.lock().unwrap().clone();
                let payload = serde_json::json!({
                    "data": {
                        "Media": {
                            "bannerImage": format!("{origin}/banners/1535.webp")
                        }
                    }
                });
                MockHttpResponse::json(200, payload.to_string())
            } else if req.target == "/banners/1535.webp" {
                MockHttpResponse::bytes(200, "image/webp", webp_clone.clone())
            } else {
                MockHttpResponse::bytes(404, "text/plain", b"not found".to_vec())
            }
        })
        .await;
        *base_url_holder.lock().unwrap() = base_url.clone();

        let cache = MediaCache::with_anilist_url(
            tmp.path().join("cache"),
            6,
            format!("{base_url}/graphql"),
        )
        .with_retry_delay(Duration::from_millis(5));

        let path = cache.resolve_banner_for_mal(1535, &db).await.unwrap().unwrap();
        assert_eq!(path.extension().and_then(|e| e.to_str()), Some("webp"));
        assert_eq!(std::fs::read(&path).unwrap(), webp_bytes);
        assert_eq!(requests.lock().unwrap().len(), 2);

        let cached_again = cache.resolve_banner_for_mal(1535, &db).await.unwrap().unwrap();
        assert_eq!(cached_again, path);
        assert_eq!(requests.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn cache_stats_and_clear_handle_missing_and_populated_dirs() {
        let tmp = TempDir::new().unwrap();
        let cache_dir = tmp.path().join("artwork-cache");
        let img_a = vec![1u8; 64];
        let img_b = vec![2u8; 128];
        let a_clone = img_a.clone();
        let b_clone = img_b.clone();

        let (base_url, requests) = spawn_mock_server(move |req, _idx| {
            if req.target == "/a.jpg" {
                MockHttpResponse::bytes(200, "image/jpeg", a_clone.clone())
            } else {
                MockHttpResponse::bytes(200, "image/png", b_clone.clone())
            }
        })
        .await;

        let cache = MediaCache::new(cache_dir.clone(), 6)
            .with_retry_delay(Duration::from_millis(5));

        // Directory does not exist yet: stats returns 0 and clear is a no-op.
        let initial_stats = cache.cache_stats().await.unwrap();
        assert_eq!(
            initial_stats,
            CacheStats {
                file_count: 0,
                total_bytes: 0,
                cache_dir: cache_dir.to_string_lossy().into_owned(),
            }
        );
        cache.clear().await.unwrap();

        let path_a = cache.ensure_cached(&format!("{base_url}/a.jpg")).await.unwrap();
        let path_b = cache
            .ensure_cached(&format!("{base_url}/no-ext?id=2"))
            .await
            .unwrap();
        assert_eq!(path_a.extension().and_then(|e| e.to_str()), Some("jpg"));
        assert_eq!(path_b.extension().and_then(|e| e.to_str()), Some("png"));

        // Re-fetching extensionless URL still hits disk cache via content-addressed lookup.
        let path_b_hit = cache
            .ensure_cached(&format!("{base_url}/no-ext?id=2"))
            .await
            .unwrap();
        assert_eq!(path_b_hit, path_b);
        assert_eq!(requests.lock().unwrap().len(), 2);

        let stats = cache.cache_stats().await.unwrap();
        assert_eq!(stats.file_count, 2);
        assert_eq!(stats.total_bytes, (img_a.len() + img_b.len()) as u64);

        cache.clear().await.unwrap();
        let after_clear = cache.cache_stats().await.unwrap();
        assert_eq!(after_clear.file_count, 0);
        assert_eq!(after_clear.total_bytes, 0);
    }

    #[tokio::test]
    async fn fails_after_max_retries_without_leaving_temp_files() {
        let tmp = TempDir::new().unwrap();
        let (base_url, requests) = spawn_mock_server(|_req, _idx| {
            MockHttpResponse::bytes(500, "text/plain", b"server error".to_vec())
        })
        .await;

        let cache = MediaCache::new(tmp.path().join("cache"), 6)
            .with_retry_delay(Duration::from_millis(5));
        let err = cache
            .ensure_cached(&format!("{base_url}/fail.jpg"))
            .await
            .unwrap_err();
        assert!(err.to_string().contains("500"));
        assert_eq!(requests.lock().unwrap().len(), 3);

        let stats = cache.cache_stats().await.unwrap();
        assert_eq!(stats.file_count, 0);
        assert_eq!(stats.total_bytes, 0);
        assert!(!cache.cache_dir().exists());
    }

    #[tokio::test]
    async fn anilist_transient_error_does_not_poison_negative_cache() {
        let tmp = TempDir::new().unwrap();
        let db = Database::open_in_memory().unwrap();
        let (base_url, requests) = spawn_mock_server(|_req, idx| {
            if idx < 3 {
                MockHttpResponse::json(503, r#"{"errors":[{"message":"busy"}]}"#)
            } else {
                MockHttpResponse::json(200, r#"{"data":{"Media":{"bannerImage":null}}}"#)
            }
        })
        .await;

        let cache = MediaCache::with_anilist_url(
            tmp.path().join("cache"),
            6,
            format!("{base_url}/graphql"),
        )
        .with_retry_delay(Duration::from_millis(5));

        assert!(cache.resolve_banner_for_mal(999, &db).await.is_err());
        assert_eq!(requests.lock().unwrap().len(), 3);
        assert_eq!(db.get_banner_cache(999).unwrap(), None);

        // Next lookup succeeds and caches negative result.
        assert_eq!(cache.resolve_banner_for_mal(999, &db).await.unwrap(), None);
        assert_eq!(requests.lock().unwrap().len(), 4);
        assert!(db.get_banner_cache(999).unwrap().is_some());
    }

    #[tokio::test]
    async fn non_blocking_disk_cache_lookups_never_make_http_requests() {
        let tmp = TempDir::new().unwrap();
        let db = Database::open_in_memory().unwrap();
        let img_bytes = b"RIFF\x12\x00\x00\x00WEBPVP8 ".to_vec();
        let img_clone = img_bytes.clone();

        let base_url_holder: Arc<Mutex<String>> = Arc::new(Mutex::new(String::new()));
        let holder_for_srv = Arc::clone(&base_url_holder);

        let (base_url, requests) = spawn_mock_server(move |req, _idx| {
            if req.target == "/graphql" {
                let origin = holder_for_srv.lock().unwrap().clone();
                MockHttpResponse::json(
                    200,
                    serde_json::json!({
                        "data": { "Media": { "bannerImage": format!("{origin}/banner.webp") } }
                    })
                    .to_string(),
                )
            } else {
                MockHttpResponse::bytes(200, "image/webp", img_clone.clone())
            }
        })
        .await;
        *base_url_holder.lock().unwrap() = base_url.clone();

        let cache = MediaCache::with_anilist_url(
            tmp.path().join("cache"),
            6,
            format!("{base_url}/graphql"),
        )
        .with_retry_delay(Duration::from_millis(5));

        let banner_url = format!("{base_url}/banner.webp");
        // Cache miss on both URL and MAL ID performs zero HTTP requests.
        assert_eq!(cache.get_cached_path_if_present(&banner_url).await, None);
        assert_eq!(cache.get_cached_banner_for_mal(52991, &db).await, None);
        assert_eq!(requests.lock().unwrap().len(), 0);

        // Negative cache entry also returns None with zero HTTP requests.
        db.set_banner_cache(52991, None, Utc::now().timestamp()).unwrap();
        assert_eq!(cache.get_cached_banner_for_mal(52991, &db).await, None);
        assert_eq!(requests.lock().unwrap().len(), 0);

        // Positive DB metadata without a disk file returns None with zero HTTP requests.
        db.set_banner_cache(52991, Some(&banner_url), Utc::now().timestamp())
            .unwrap();
        assert_eq!(cache.get_cached_banner_for_mal(52991, &db).await, None);
        assert_eq!(requests.lock().unwrap().len(), 0);

        // Once cached on disk, both helpers hit disk immediately with zero extra HTTP requests.
        let resolved = cache.resolve_banner_for_mal(52991, &db).await.unwrap().unwrap();
        let reqs_after_resolve = requests.lock().unwrap().len();
        assert_eq!(reqs_after_resolve, 1);

        assert_eq!(
            cache.get_cached_path_if_present(&banner_url).await.as_ref(),
            Some(&resolved)
        );
        assert_eq!(
            cache.get_cached_banner_for_mal(52991, &db).await.as_ref(),
            Some(&resolved)
        );
        assert_eq!(requests.lock().unwrap().len(), reqs_after_resolve);

        // Deleting the disk file makes disk-only lookup return None again without network I/O.
        std::fs::remove_file(&resolved).unwrap();
        assert_eq!(cache.get_cached_banner_for_mal(52991, &db).await, None);
        assert_eq!(requests.lock().unwrap().len(), reqs_after_resolve);
    }
}
