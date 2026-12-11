use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use anyhow::{bail, Context, Result};
use async_trait::async_trait;
use url::Url;

use super::TorrentHandler;

const HTTP_TIMEOUT_SECS: u64 = 20;
const USER_AGENT: &str = "Beryl/1.0";
static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Launches magnet URIs and downloaded `.torrent` files using the operating system's default handler.
#[derive(Debug, Clone)]
pub struct SystemTorrentHandler {
    client: reqwest::Client,
}

impl Default for SystemTorrentHandler {
    fn default() -> Self {
        Self::new()
    }
}

impl SystemTorrentHandler {
    /// Creates a new `SystemTorrentHandler`.
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .user_agent(USER_AGENT)
            .timeout(Duration::from_secs(HTTP_TIMEOUT_SECS))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self { client }
    }

    async fn download_torrent_to_temp(&self, url: &str) -> Result<PathBuf> {
        let valid = validate_torrent_url(url)?;
        let resp = self
            .client
            .get(&valid)
            .send()
            .await
            .context("failed to download .torrent file")?;
        if !resp.status().is_success() {
            bail!(".torrent download failed with HTTP {}", resp.status());
        }
        let bytes = resp
            .bytes()
            .await
            .context("failed to read .torrent bytes")?;
        if bytes.is_empty() {
            bail!("downloaded .torrent file is empty");
        }

        let seq = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let temp_path = std::env::temp_dir().join(format!(
            "beryl-{}-{seq}.torrent",
            std::process::id()
        ));
        tokio::fs::write(&temp_path, &bytes)
            .await
            .context("failed to write temporary .torrent file")?;
        Ok(temp_path)
    }
}

/// Validates that `magnet` uses the `magnet:` scheme without control characters.
pub fn validate_magnet_uri(magnet: &str) -> Result<String> {
    let trimmed = magnet.trim();
    if trimmed.is_empty() || trimmed.chars().any(char::is_control) {
        bail!("invalid magnet URI");
    }
    let parsed = Url::parse(trimmed).context("malformed magnet URI")?;
    if !parsed.scheme().eq_ignore_ascii_case("magnet") {
        bail!("magnet URI must use the magnet: scheme");
    }
    Ok(trimmed.to_string())
}

/// Validates that `url` uses `http://` or `https://` without control characters.
pub fn validate_torrent_url(url: &str) -> Result<String> {
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed.chars().any(char::is_control) {
        bail!("invalid torrent URL");
    }
    let parsed = Url::parse(trimmed).context("malformed torrent URL")?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        bail!("torrent URL must use http:// or https://");
    }
    Ok(parsed.into())
}

#[async_trait]
impl TorrentHandler for SystemTorrentHandler {
    fn name(&self) -> &'static str {
        "System Default"
    }

    async fn handoff_magnet(&self, magnet: &str, _save_path: Option<&str>) -> Result<()> {
        let valid = validate_magnet_uri(magnet)?;
        tokio::task::spawn_blocking(move || open::that(&valid))
            .await
            .context("failed to join magnet handoff task")?
            .context("failed to open magnet URI with OS handler")?;
        Ok(())
    }

    async fn handoff_torrent_file(&self, url: &str, _save_path: Option<&str>) -> Result<()> {
        let temp_path = self.download_torrent_to_temp(url).await?;
        tokio::task::spawn_blocking(move || open::that(&temp_path))
            .await
            .context("failed to join .torrent handoff task")?
            .context("failed to open .torrent file with OS handler")?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn validates_magnet_and_torrent_url_schemes_strictly() {
        assert!(validate_magnet_uri("magnet:?xt=urn:btih:ABCDEF123456").is_ok());
        assert!(validate_magnet_uri("http://nyaa.si/test").is_err());
        assert!(validate_magnet_uri("file:///C:/Windows/calc.exe").is_err());
        assert!(validate_magnet_uri("magnet:?xt=urn:btih:ABC\n&calc").is_err());
        assert!(validate_magnet_uri("").is_err());

        assert!(validate_torrent_url("https://nyaa.si/download/123.torrent").is_ok());
        assert!(validate_torrent_url("http://127.0.0.1:8080/123.torrent").is_ok());
        assert!(validate_torrent_url("magnet:?xt=urn:btih:ABC").is_err());
        assert!(validate_torrent_url("file:///C:/test.torrent").is_err());
        assert!(validate_torrent_url("https://nyaa.si/a.torrent\0").is_err());
    }

    #[tokio::test]
    async fn downloads_torrent_file_to_temp_and_checks_capabilities() {
        let handler = SystemTorrentHandler::new();
        let caps = handler.capabilities();
        assert_eq!(caps.name, "System Default");
        assert!(!caps.supports_save_path);
        assert!(!caps.supports_embedded_progress);

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let payload = b"d8:announce19:http://tracker/annoe".to_vec();
        let payload_len = payload.len();
        tokio::spawn(async move {
            if let Ok((mut stream, _)) = listener.accept().await {
                let mut buf = [0u8; 1024];
                let _ = stream.read(&mut buf).await;
                let header = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/x-bittorrent\r\nContent-Length: {payload_len}\r\nConnection: close\r\n\r\n"
                );
                let _ = stream.write_all(header.as_bytes()).await;
                let _ = stream.write_all(&payload).await;
                let _ = stream.shutdown().await;
            }
        });

        let path = handler
            .download_torrent_to_temp(&format!("http://{addr}/test.torrent"))
            .await
            .unwrap();
        let saved = tokio::fs::read(&path).await.unwrap();
        assert_eq!(saved, b"d8:announce19:http://tracker/annoe");
        let _ = tokio::fs::remove_file(&path).await;
    }
}
