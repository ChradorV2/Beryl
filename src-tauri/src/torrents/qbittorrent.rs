use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};
use async_trait::async_trait;
use reqwest::multipart::Form;
use serde::Deserialize;

use crate::models::{QBitTorrentFile, QBitTorrentInfo};

use super::system::{validate_magnet_uri, validate_torrent_url};
use super::{TorrentCapabilities, TorrentHandler};

pub const QBIT_TRACKER_TAG: &str = "beryl";
const HTTP_TIMEOUT_SECS: u64 = 20;
const USER_AGENT: &str = "Beryl/1.0";
const AUTOLAUNCH_WAIT_TIMEOUT: Duration = Duration::from_secs(12);
const AUTOLAUNCH_POLL_INTERVAL: Duration = Duration::from_millis(300);

type AutoLauncher = Arc<dyn Fn() -> Result<()> + Send + Sync>;

static QBIT_LAUNCH_LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();

fn qbit_launch_lock() -> &'static tokio::sync::Mutex<()> {
    QBIT_LAUNCH_LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

/// Returns `true` when `base_url` points at a local loopback qBittorrent WebUI instance.
pub fn is_local_qbittorrent_url(base_url: &str) -> bool {
    let Ok(parsed) = url::Url::parse(base_url.trim()) else {
        return false;
    };
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let trimmed = host.trim_matches(|c| c == '[' || c == ']');
    if trimmed.eq_ignore_ascii_case("localhost") {
        return true;
    }
    trimmed
        .parse::<IpAddr>()
        .map(|ip| ip.is_loopback())
        .unwrap_or(false)
}

fn is_connect_error(err: &anyhow::Error) -> bool {
    err.chain().any(|cause| {
        cause
            .downcast_ref::<reqwest::Error>()
            .is_some_and(|e| e.is_connect())
    })
}

/// Handoff handler that pushes magnets and `.torrent` URLs to a qBittorrent WebUI v2 instance.
#[derive(Clone)]
pub struct QBittorrentHandler {
    base_url: String,
    username: Option<String>,
    password: Option<String>,
    client: reqwest::Client,
    auto_launch: Option<AutoLauncher>,
}

impl std::fmt::Debug for QBittorrentHandler {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("QBittorrentHandler")
            .field("base_url", &self.base_url)
            .field("has_username", &self.username.is_some())
            .field("has_password", &self.password.is_some())
            .field("auto_launch", &self.auto_launch.is_some())
            .finish()
    }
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
            auto_launch: None,
        }
    }

    /// Enables or disables automatic launch of local `qbittorrent.exe` on connection refusal
    /// during explicit user torrent actions (handoff / control).
    pub fn with_auto_launch(mut self, enabled: bool) -> Self {
        self.auto_launch = enabled.then(|| Arc::new(launch_local_qbittorrent) as AutoLauncher);
        self
    }

    #[cfg(test)]
    pub(crate) fn with_auto_launch_for_test(mut self, launcher: AutoLauncher) -> Self {
        self.auto_launch = Some(launcher);
        self
    }

    async fn probe_webui_reachable(&self) -> bool {
        let probe_url = format!("{}/api/v2/app/webapiVersion", self.base_url);
        self.client
            .get(&probe_url)
            .timeout(Duration::from_secs(2))
            .send()
            .await
            .is_ok()
    }

    async fn ensure_local_webui_started(&self) -> Result<()> {
        let Some(ref launcher) = self.auto_launch else {
            bail!("qBittorrent auto-launch is disabled");
        };
        if !is_local_qbittorrent_url(&self.base_url) {
            bail!("qBittorrent auto-launch is only supported for local WebUI URLs");
        }

        let _guard = qbit_launch_lock().lock().await;
        if self.probe_webui_reachable().await {
            return Ok(());
        }

        launcher()?;

        let deadline = Instant::now() + AUTOLAUNCH_WAIT_TIMEOUT;
        while Instant::now() < deadline {
            if self.probe_webui_reachable().await {
                return Ok(());
            }
            tokio::time::sleep(AUTOLAUNCH_POLL_INTERVAL).await;
        }

        bail!(
            "Launched qBittorrent, but its WebUI did not become reachable at {} within {}s (ensure WebUI is enabled in qBittorrent settings)",
            self.base_url,
            AUTOLAUNCH_WAIT_TIMEOUT.as_secs()
        )
    }

    fn should_attempt_autolaunch(&self, err: &anyhow::Error) -> bool {
        self.auto_launch.is_some()
            && is_local_qbittorrent_url(&self.base_url)
            && is_connect_error(err)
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
        self.add_torrent_with_metadata(url, save_path, None, &[])
            .await
    }

    /// Adds a magnet or `.torrent` URL to qBittorrent with optional save path, category, and tags.
    pub async fn add_torrent_with_metadata(
        &self,
        url: &str,
        save_path: Option<&str>,
        category: Option<&str>,
        extra_tags: &[String],
    ) -> Result<()> {
        match self
            .add_torrent_urls_once(url, save_path, category, extra_tags)
            .await
        {
            Ok(()) => Ok(()),
            Err(err) if self.should_attempt_autolaunch(&err) => {
                self.ensure_local_webui_started().await?;
                self.add_torrent_urls_once(url, save_path, category, extra_tags)
                    .await
            }
            Err(err) => Err(err),
        }
    }

    async fn add_torrent_urls_once(
        &self,
        url: &str,
        save_path: Option<&str>,
        category: Option<&str>,
        extra_tags: &[String],
    ) -> Result<()> {
        if self.base_url.is_empty() {
            bail!("qBittorrent base URL is not configured");
        }
        self.authenticate().await?;

        let mut tags = vec![QBIT_TRACKER_TAG.to_string()];
        for raw in extra_tags {
            for part in raw.split(',') {
                let clean = part.trim();
                if !clean.is_empty() && !tags.iter().any(|t| t.eq_ignore_ascii_case(clean)) {
                    tags.push(clean.to_string());
                }
            }
        }

        let mut form = Form::new()
            .text("urls", url.to_string())
            .text("tags", tags.join(","));
        if let Some(path) = save_path.map(str::trim).filter(|s| !s.is_empty()) {
            form = form.text("savepath", path.to_string());
        }
        if let Some(cat) = category.map(str::trim).filter(|s| !s.is_empty()) {
            form = form.text("category", cat.to_string());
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
        self.fetch_torrents_internal(
            &format!("{}/api/v2/torrents/info?tag={QBIT_TRACKER_TAG}", self.base_url),
            false,
            &[],
            &[],
        )
        .await
    }

    /// Lists qBittorrent torrents, optionally scoped to Beryl-managed categories/tags.
    pub async fn list_torrents(
        &self,
        beryl_only: bool,
        managed_categories: &[String],
        managed_tags: &[String],
    ) -> Result<Vec<QBitTorrentInfo>> {
        self.fetch_torrents_internal(
            &format!("{}/api/v2/torrents/info", self.base_url),
            beryl_only,
            managed_categories,
            managed_tags,
        )
        .await
    }

    async fn fetch_torrents_internal(
        &self,
        url: &str,
        beryl_only: bool,
        managed_categories: &[String],
        managed_tags: &[String],
    ) -> Result<Vec<QBitTorrentInfo>> {
        if self.base_url.is_empty() {
            bail!("qBittorrent base URL is not configured");
        }
        self.authenticate().await?;

        let resp = self
            .client
            .get(url)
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
            .map(|t| {
                let parsed_tags: Vec<String> = t
                    .tags
                    .split(',')
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect();
                let is_managed = is_beryl_managed_torrent(
                    &t.category,
                    &parsed_tags,
                    managed_categories,
                    managed_tags,
                );
                QBitTorrentInfo {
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
                    category: t.category,
                    tags: parsed_tags,
                    is_beryl_managed: is_managed,
                    sequential_download: t.seq_dl,
                    first_last_piece_prio: t.f_l_piece_prio,
                }
            })
            .filter(|t| !beryl_only || t.is_beryl_managed)
            .collect())
    }

    /// Lists individual files inside a qBittorrent torrent (`/api/v2/torrents/files`).
    pub async fn list_torrent_files(&self, hash: &str) -> Result<Vec<QBitTorrentFile>> {
        if self.base_url.is_empty() {
            bail!("qBittorrent base URL is not configured");
        }
        let clean_hash = hash.trim();
        if clean_hash.is_empty() {
            bail!("torrent hash cannot be empty");
        }
        self.authenticate().await?;

        let url = format!("{}/api/v2/torrents/files", self.base_url);
        let resp = self
            .client
            .get(&url)
            .query(&[("hash", clean_hash)])
            .send()
            .await
            .context("qBittorrent torrents/files request failed")?;

        let status = resp.status();
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            bail!(
                "qBittorrent torrents/files failed with HTTP {status}: {}",
                body.trim()
            );
        }

        let raw: Vec<RawQBitTorrentFile> = resp
            .json()
            .await
            .context("failed to parse qBittorrent torrents/files JSON")?;

        Ok(raw
            .into_iter()
            .enumerate()
            .map(|(fallback_idx, f)| QBitTorrentFile {
                index: f
                    .index
                    .and_then(|idx| usize::try_from(idx).ok())
                    .unwrap_or(fallback_idx),
                name: f.name,
                size: f.size.max(0) as u64,
                progress: f.progress.clamp(0.0, 1.0),
                priority: f.priority,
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
        match self.control_torrent_once(hash, action, delete_files).await {
            Ok(()) => Ok(()),
            Err(err) if self.should_attempt_autolaunch(&err) => {
                self.ensure_local_webui_started().await?;
                self.control_torrent_once(hash, action, delete_files).await
            }
            Err(err) => Err(err),
        }
    }

    async fn control_torrent_once(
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
            "togglesequential" | "toggle_sequential" | "togglesequentialdownload" => {
                self.post_simple("toggleSequentialDownload", &[("hashes", clean_hash)])
                    .await
            }
            "togglefirstlastpiece"
            | "toggle_first_last_piece"
            | "togglefirstlastpieceprio" => {
                self.post_simple("toggleFirstLastPiecePrio", &[("hashes", clean_hash)])
                    .await
            }
            other => bail!("unsupported qBittorrent action: {other}"),
        }
    }

    async fn post_simple(&self, endpoint: &str, form: &[(&str, &str)]) -> Result<()> {
        let url = format!("{}/api/v2/torrents/{endpoint}", self.base_url);
        let resp = self
            .client
            .post(&url)
            .form(form)
            .send()
            .await
            .with_context(|| format!("qBittorrent torrents/{endpoint} request failed"))?;
        let status = resp.status();
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            bail!(
                "qBittorrent torrents/{endpoint} failed with HTTP {status}: {}",
                body.trim()
            );
        }
        Ok(())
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
    #[serde(default)]
    category: String,
    #[serde(default)]
    tags: String,
    #[serde(default)]
    seq_dl: bool,
    #[serde(default)]
    f_l_piece_prio: bool,
}

#[derive(Debug, Deserialize)]
struct RawQBitTorrentFile {
    #[serde(default)]
    index: Option<i64>,
    #[serde(default)]
    name: String,
    #[serde(default)]
    size: i64,
    #[serde(default)]
    progress: f64,
    #[serde(default)]
    priority: i32,
}

/// Returns `true` if a torrent belongs to Beryl via the `beryl` tag or any configured category/tag.
pub fn is_beryl_managed_torrent(
    category: &str,
    tags: &[String],
    managed_categories: &[String],
    managed_tags: &[String],
) -> bool {
    if tags.iter().any(|t| t.eq_ignore_ascii_case(QBIT_TRACKER_TAG)) {
        return true;
    }
    let cat = category.trim();
    if !cat.is_empty()
        && managed_categories
            .iter()
            .map(|c| c.trim())
            .any(|c| !c.is_empty() && c.eq_ignore_ascii_case(cat))
    {
        return true;
    }
    managed_tags.iter().any(|mt| {
        let trimmed = mt.trim();
        !trimmed.is_empty() && tags.iter().any(|t| t.eq_ignore_ascii_case(trimmed))
    })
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

    fn supports_embedded_progress(&self) -> bool {
        true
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

fn launch_local_qbittorrent() -> Result<()> {
    let exe = find_qbittorrent_executable().ok_or_else(|| {
        anyhow::anyhow!(
            "qBittorrent WebUI is unreachable and qbittorrent.exe could not be located automatically"
        )
    })?;
    std::process::Command::new(&exe)
        .spawn()
        .with_context(|| format!("failed to launch qBittorrent at {}", exe.display()))?;
    Ok(())
}

pub fn find_qbittorrent_executable() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        let mut candidates: Vec<PathBuf> = Vec::new();
        for env_key in ["ProgramFiles", "ProgramFiles(x86)"] {
            if let Some(dir) = std::env::var_os(env_key) {
                candidates.push(PathBuf::from(dir).join("qBittorrent").join("qbittorrent.exe"));
            }
        }
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
            let base = PathBuf::from(local_app_data);
            candidates.push(base.join("Programs").join("qBittorrent").join("qbittorrent.exe"));
            candidates.push(base.join("qBittorrent").join("qbittorrent.exe"));
        }
        for path in candidates {
            if path.is_file() {
                return Some(path);
            }
        }

        if let Some(reg_path) = find_qbittorrent_in_windows_registry() {
            return Some(reg_path);
        }

        if let Some(path_var) = std::env::var_os("PATH") {
            for dir in std::env::split_paths(&path_var) {
                let candidate = dir.join("qbittorrent.exe");
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
        None
    }

    #[cfg(not(windows))]
    {
        if let Some(path_var) = std::env::var_os("PATH") {
            for dir in std::env::split_paths(&path_var) {
                let candidate = dir.join("qbittorrent");
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
        None
    }
}

#[cfg(windows)]
fn read_reg_string(
    root: windows::Win32::System::Registry::HKEY,
    subkey: &str,
    value_name: Option<&str>,
) -> Option<String> {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{RegGetValueW, RRF_RT_REG_SZ};

    let subkey_w: Vec<u16> = subkey.encode_utf16().chain(std::iter::once(0)).collect();
    let value_w: Option<Vec<u16>> =
        value_name.map(|v| v.encode_utf16().chain(std::iter::once(0)).collect());
    let value_ptr = value_w
        .as_ref()
        .map_or(PCWSTR::null(), |buf| PCWSTR(buf.as_ptr()));

    let mut size_bytes: u32 = 0;
    let status = unsafe {
        RegGetValueW(
            root,
            PCWSTR(subkey_w.as_ptr()),
            value_ptr,
            RRF_RT_REG_SZ,
            None,
            None,
            Some(&mut size_bytes),
        )
    };
    if status.is_err() || size_bytes < 2 {
        return None;
    }

    let mut buf = vec![0u16; (size_bytes as usize).div_ceil(2)];
    let status = unsafe {
        RegGetValueW(
            root,
            PCWSTR(subkey_w.as_ptr()),
            value_ptr,
            RRF_RT_REG_SZ,
            None,
            Some(buf.as_mut_ptr() as *mut std::ffi::c_void),
            Some(&mut size_bytes),
        )
    };
    if status.is_err() {
        return None;
    }

    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    let parsed = String::from_utf16_lossy(&buf[..end]).trim().to_string();
    (!parsed.is_empty()).then_some(parsed)
}

#[cfg(windows)]
fn normalize_registry_exe_path(raw: &str) -> Option<PathBuf> {
    let trimmed = raw.trim().trim_matches('"');
    let without_icon_idx = trimmed.split(',').next().unwrap_or(trimmed).trim().trim_matches('"');
    if without_icon_idx.is_empty() {
        return None;
    }
    let path = Path::new(without_icon_idx);
    if path.is_file() {
        return Some(path.to_path_buf());
    }
    let joined = path.join("qbittorrent.exe");
    joined.is_file().then_some(joined)
}

#[cfg(windows)]
fn find_qbittorrent_in_windows_registry() -> Option<PathBuf> {
    use windows::Win32::System::Registry::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};

    let app_paths = [
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\qbittorrent.exe",
        ),
        (
            HKEY_CURRENT_USER,
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\qbittorrent.exe",
        ),
    ];
    for (root, subkey) in app_paths {
        if let Some(raw) = read_reg_string(root, subkey, None) {
            if let Some(path) = normalize_registry_exe_path(&raw) {
                return Some(path);
            }
        }
    }

    let uninstall_keys = [
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\qBittorrent",
        ),
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\qBittorrent",
        ),
        (
            HKEY_CURRENT_USER,
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\qBittorrent",
        ),
    ];
    for (root, subkey) in uninstall_keys {
        for value_name in ["InstallLocation", "DisplayIcon"] {
            if let Some(raw) = read_reg_string(root, subkey, Some(value_name)) {
                if let Some(path) = normalize_registry_exe_path(&raw) {
                    return Some(path);
                }
            }
        }
    }

    None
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
        handler
            .control_torrent("done1|done2", "remove", false)
            .await
            .unwrap();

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
        assert!(recorded.iter().any(|r| r.target == "/api/v2/torrents/delete"
            && r.body.contains("hashes=done1%7Cdone2")
            && r.body.contains("deleteFiles=false")));
    }

    #[test]
    fn identifies_local_qbittorrent_urls_strictly() {
        assert!(is_local_qbittorrent_url("http://127.0.0.1:8080"));
        assert!(is_local_qbittorrent_url("http://localhost:8080"));
        assert!(is_local_qbittorrent_url("http://[::1]:8080"));
        assert!(!is_local_qbittorrent_url("http://192.168.1.50:8080"));
        assert!(!is_local_qbittorrent_url("https://seedbox.example.com"));
        assert!(!is_local_qbittorrent_url(""));
    }

    #[tokio::test]
    async fn autolaunch_spawns_and_retries_handoff_when_local_webui_is_unreachable() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        // Reserve a free localhost port, then drop listener so initial connect fails.
        let probe = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = probe.local_addr().unwrap();
        drop(probe);

        let base_url = format!("http://{addr}");
        let launches = Arc::new(AtomicUsize::new(0));
        let launches_clone = launches.clone();
        let requests = Arc::new(Mutex::new(Vec::<RecordedReq>::new()));
        let requests_clone = requests.clone();

        let handler = QBittorrentHandler::new(base_url, None, None)
            .with_auto_launch_for_test(Arc::new(move || {
                launches_clone.fetch_add(1, Ordering::SeqCst);
                let reqs = requests_clone.clone();
                tokio::spawn(async move {
                    let listener = TcpListener::bind(addr).await.unwrap();
                    loop {
                        let Ok((mut stream, _)) = listener.accept().await else {
                            break;
                        };
                        let reqs = reqs.clone();
                        tokio::spawn(async move {
                            let mut buf = vec![0u8; 32768];
                            let n = stream.read(&mut buf).await.unwrap_or(0);
                            if n == 0 {
                                return;
                            }
                            let raw = String::from_utf8_lossy(&buf[..n]);
                            let mut lines = raw.lines();
                            let first = lines.next().unwrap_or("");
                            let mut parts = first.split_whitespace();
                            let method = parts.next().unwrap_or("").to_string();
                            let target = parts.next().unwrap_or("").to_string();
                            let body = raw
                                .split("\r\n\r\n")
                                .nth(1)
                                .unwrap_or("")
                                .to_string();
                            reqs.lock().unwrap().push(RecordedReq {
                                method,
                                target: target.clone(),
                                headers: HashMap::new(),
                                body,
                            });
                            let (status, resp_body) = match target.as_str() {
                                "/api/v2/app/webapiVersion" => (200, "2.9.3"),
                                "/api/v2/torrents/add" => (200, "Ok."),
                                _ => (404, "Not Found"),
                            };
                            let resp = format!(
                                "HTTP/1.1 {status} OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{resp_body}",
                                resp_body.len()
                            );
                            let _ = stream.write_all(resp.as_bytes()).await;
                        });
                    }
                });
                Ok(())
            }));

        handler
            .handoff_magnet("magnet:?xt=urn:btih:0123456789abcdef", None)
            .await
            .unwrap();

        assert_eq!(launches.load(Ordering::SeqCst), 1);
        assert!(requests
            .lock()
            .unwrap()
            .iter()
            .any(|r| r.target == "/api/v2/torrents/add"));
    }

    #[tokio::test]
    async fn list_tracked_torrents_never_autolaunches_when_webui_is_unreachable() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        let probe = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = probe.local_addr().unwrap();
        drop(probe);

        let launches = Arc::new(AtomicUsize::new(0));
        let launches_clone = launches.clone();
        let handler = QBittorrentHandler::new(format!("http://{addr}"), None, None)
            .with_auto_launch_for_test(Arc::new(move || {
                launches_clone.fetch_add(1, Ordering::SeqCst);
                Ok(())
            }));

        assert!(handler.list_tracked_torrents().await.is_err());
        assert_eq!(launches.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn is_beryl_managed_torrent_checks_default_tag_custom_categories_and_tags() {
        assert!(is_beryl_managed_torrent("", &["beryl".into()], &[], &[]));
        assert!(is_beryl_managed_torrent(
            "beryl-anime",
            &[],
            &["beryl-anime".into()],
            &[]
        ));
        assert!(is_beryl_managed_torrent(
            "",
            &["beryl-manga".into()],
            &[],
            &["beryl-manga".into()]
        ));
        assert!(!is_beryl_managed_torrent(
            "linux-isos",
            &["other".into()],
            &["beryl-anime".into()],
            &["beryl-manga".into()]
        ));
    }

    #[tokio::test]
    async fn lists_torrent_files_and_toggles_sequential_and_first_last_piece() {
        let (base_url, log) = spawn_qbt_mock(|req| match (req.method.as_str(), req.target.as_str()) {
            ("GET", "/api/v2/torrents/info") => (
                200,
                vec![("Content-Type", "application/json")],
                r#"[{"hash":"batch01","name":"[SubsPlease] Frieren Batch","size":12000000000,"progress":0.25,"dlspeed":2048000,"upspeed":0,"eta":3600,"state":"downloading","num_seeds":15,"num_leechs":3,"save_path":"D:/Anime","category":"beryl-anime","tags":"beryl","seq_dl":true,"f_l_piece_prio":true}]"#.to_string(),
            ),
            ("GET", "/api/v2/torrents/files?hash=batch01") => (
                200,
                vec![("Content-Type", "application/json")],
                r#"[{"index":0,"name":"Frieren/Episode 01.mkv","size":500000000,"progress":1.0,"priority":1},{"index":1,"name":"Frieren/Episode 02.mkv","size":500000000,"progress":0.42,"priority":1}]"#.to_string(),
            ),
            ("POST", "/api/v2/torrents/toggleSequentialDownload") => (200, vec![], String::new()),
            ("POST", "/api/v2/torrents/toggleFirstLastPiecePrio") => (200, vec![], String::new()),
            _ => (404, vec![], "Not Found".to_string()),
        })
        .await;

        let handler = QBittorrentHandler::new(base_url, None, None);
        let list = handler.list_torrents(true, &[], &[]).await.unwrap();
        assert_eq!(list.len(), 1);
        assert!(list[0].sequential_download);
        assert!(list[0].first_last_piece_prio);

        let files = handler.list_torrent_files("batch01").await.unwrap();
        assert_eq!(files.len(), 2);
        assert_eq!(files[0].index, 0);
        assert_eq!(files[0].name, "Frieren/Episode 01.mkv");
        assert_eq!(files[0].progress, 1.0);
        assert_eq!(files[1].progress, 0.42);

        handler
            .control_torrent("batch01", "toggleSequential", false)
            .await
            .unwrap();
        handler
            .control_torrent("batch01", "toggleFirstLastPiece", false)
            .await
            .unwrap();

        let recorded = log.lock().unwrap();
        assert!(recorded.iter().any(|r| r.target == "/api/v2/torrents/toggleSequentialDownload"
            && r.body.contains("hashes=batch01")));
        assert!(recorded.iter().any(|r| r.target == "/api/v2/torrents/toggleFirstLastPiecePrio"
            && r.body.contains("hashes=batch01")));
    }
}
