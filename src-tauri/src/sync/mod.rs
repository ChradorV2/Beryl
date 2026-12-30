pub mod anilist;
pub mod kitsu;
pub mod local;
pub mod mal;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use anyhow::{anyhow, bail, Context, Result};
use async_trait::async_trait;
use chrono::Utc;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::db::Database;
use crate::models::{
    AiringStatus, AnimeEntry, AnimeStatus, CatalogAnime, CatalogPage, HistoryEvent, PendingSyncOp,
    SeasonQuery, ServiceKind,
};

const KEYRING_SERVICE: &str = "Beryl";
const HTTP_TIMEOUT_SECS: u64 = 30;
const USER_AGENT: &str = "Beryl/1.0";

/// Secure per-service token storage backed by Windows DPAPI user-bound encrypted files
/// (avoiding Windows Credential Manager's 2,560-byte blob limit on long MAL OAuth JWTs),
/// keyring fallback on non-Windows platforms, or an isolated in-memory map during unit tests.
#[derive(Clone, Debug)]
pub struct TokenStore {
    backend: TokenBackend,
}

#[derive(Clone, Debug)]
enum TokenBackend {
    ProtectedFile { dir: PathBuf, legacy_service: String },
    #[allow(dead_code)]
    Keyring { service: String },
    Memory(Arc<Mutex<HashMap<String, String>>>),
}

impl Default for TokenStore {
    fn default() -> Self {
        Self::new()
    }
}

impl TokenStore {
    /// Creates the default persistent token store (DPAPI-encrypted files on Windows).
    pub fn new() -> Self {
        #[cfg(windows)]
        {
            if let Some(dir) = default_windows_token_dir() {
                return Self::with_dir(dir);
            }
        }
        Self {
            backend: TokenBackend::Keyring {
                service: KEYRING_SERVICE.to_string(),
            },
        }
    }

    /// Creates a DPAPI-encrypted file-backed token store in `dir`.
    pub fn with_dir(dir: PathBuf) -> Self {
        Self {
            backend: TokenBackend::ProtectedFile {
                dir,
                legacy_service: KEYRING_SERVICE.to_string(),
            },
        }
    }

    /// Creates an isolated in-memory token store for unit tests.
    pub fn in_memory() -> Self {
        Self {
            backend: TokenBackend::Memory(Arc::new(Mutex::new(HashMap::new()))),
        }
    }

    /// Serializes and persists token credentials for `service`.
    pub fn save_json<T: Serialize>(&self, service: ServiceKind, value: &T) -> Result<()> {
        let account = service.as_str();
        let json = serde_json::to_string(value)?;
        match &self.backend {
            TokenBackend::ProtectedFile { dir, .. } => {
                static TMP_SEQ: AtomicU64 = AtomicU64::new(0);
                std::fs::create_dir_all(dir)
                    .context("failed to create token storage directory")?;
                let protected = protect_bytes(json.as_bytes())
                    .context("failed to encrypt token with Windows DPAPI")?;
                let path = token_file_path(dir, account);
                let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
                let tmp_path = dir.join(format!("{account}.{}.{seq}.dpapi.tmp", std::process::id()));
                std::fs::write(&tmp_path, &protected)
                    .context("failed to write temporary encrypted token file")?;
                if let Err(err) = std::fs::rename(&tmp_path, &path) {
                    let _ = std::fs::remove_file(&tmp_path);
                    return Err(err).context("failed to finalize encrypted token file");
                }
            }
            TokenBackend::Keyring { service: svc } => {
                let entry = keyring::Entry::new(svc, account)
                    .context("failed to open credential manager entry")?;
                entry
                    .set_password(&json)
                    .context("failed to persist token in credential manager")?;
            }
            TokenBackend::Memory(map) => {
                let mut guard = map
                    .lock()
                    .map_err(|_| anyhow!("in-memory token store mutex poisoned"))?;
                guard.insert(account.to_string(), json);
            }
        }
        Ok(())
    }

    /// Loads and deserializes stored token credentials for `service`, if present.
    pub fn load_json<T: DeserializeOwned>(&self, service: ServiceKind) -> Result<Option<T>> {
        let account = service.as_str();
        let raw = match &self.backend {
            TokenBackend::ProtectedFile {
                dir,
                legacy_service,
            } => {
                let path = token_file_path(dir, account);
                if path.exists() {
                    let encrypted = std::fs::read(&path)
                        .context("failed to read encrypted token file")?;
                    let plaintext = unprotect_bytes(&encrypted)
                        .context("failed to decrypt stored token with Windows DPAPI")?;
                    Some(
                        String::from_utf8(plaintext)
                            .context("stored token payload is not valid UTF-8")?,
                    )
                } else {
                    // Graceful fallback for any legacy small keyring token.
                    keyring::Entry::new(legacy_service, account)
                        .ok()
                        .and_then(|entry| entry.get_password().ok())
                }
            }
            TokenBackend::Keyring { service: svc } => {
                let entry = keyring::Entry::new(svc, account)
                    .context("failed to open credential manager entry")?;
                match entry.get_password() {
                    Ok(pw) => Some(pw),
                    Err(keyring::Error::NoEntry) => None,
                    Err(err) => {
                        return Err(err).context("failed to read token from credential manager");
                    }
                }
            }
            TokenBackend::Memory(map) => {
                let guard = map
                    .lock()
                    .map_err(|_| anyhow!("in-memory token store mutex poisoned"))?;
                guard.get(account).cloned()
            }
        };

        raw.map(|json| serde_json::from_str(&json).context("failed to parse stored token JSON"))
            .transpose()
    }

    /// Removes any stored token credentials for `service`.
    pub fn clear(&self, service: ServiceKind) -> Result<()> {
        let account = service.as_str();
        match &self.backend {
            TokenBackend::ProtectedFile {
                dir,
                legacy_service,
            } => {
                let path = token_file_path(dir, account);
                if path.exists() {
                    std::fs::remove_file(&path)
                        .context("failed to remove encrypted token file")?;
                }
                if let Ok(entry) = keyring::Entry::new(legacy_service, account) {
                    let _ = entry.delete_credential();
                }
            }
            TokenBackend::Keyring { service: svc } => {
                let entry = keyring::Entry::new(svc, account)
                    .context("failed to open credential manager entry")?;
                match entry.delete_credential() {
                    Ok(()) | Err(keyring::Error::NoEntry) => {}
                    Err(err) => {
                        return Err(err).context("failed to clear token from credential manager");
                    }
                }
            }
            TokenBackend::Memory(map) => {
                let mut guard = map
                    .lock()
                    .map_err(|_| anyhow!("in-memory token store mutex poisoned"))?;
                guard.remove(account);
            }
        }
        Ok(())
    }
}

fn token_file_path(dir: &std::path::Path, account: &str) -> PathBuf {
    dir.join(format!("{account}.dpapi"))
}

#[cfg(windows)]
fn default_windows_token_dir() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA")
        .filter(|v| !v.is_empty())
        .map(|base| PathBuf::from(base).join("Beryl").join("tokens"))
}

#[cfg(windows)]
fn protect_bytes(plaintext: &[u8]) -> Result<Vec<u8>> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let input = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(plaintext.len()).context("token payload too large")?,
        pbData: plaintext.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB::default();

    // SAFETY: `input` points to `plaintext` for the duration of the Win32 call;
    // `output.pbData` is allocated by DPAPI and freed below via `LocalFree`.
    unsafe {
        CryptProtectData(
            &input,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
        .map_err(|err| anyhow!("CryptProtectData failed: {err}"))?;

        let slice = std::slice::from_raw_parts(output.pbData, output.cbData as usize);
        let result = slice.to_vec();
        let _ = LocalFree(Some(HLOCAL(output.pbData as *mut core::ffi::c_void)));
        Ok(result)
    }
}

#[cfg(windows)]
fn unprotect_bytes(ciphertext: &[u8]) -> Result<Vec<u8>> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let input = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(ciphertext.len()).context("encrypted token blob too large")?,
        pbData: ciphertext.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB::default();

    // SAFETY: `input` points to `ciphertext` for the duration of the Win32 call;
    // `output.pbData` is allocated by DPAPI and freed below via `LocalFree`.
    unsafe {
        CryptUnprotectData(
            &input,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
        .map_err(|err| anyhow!("CryptUnprotectData failed: {err}"))?;

        let slice = std::slice::from_raw_parts(output.pbData, output.cbData as usize);
        let result = slice.to_vec();
        let _ = LocalFree(Some(HLOCAL(output.pbData as *mut core::ffi::c_void)));
        Ok(result)
    }
}

#[cfg(not(windows))]
fn protect_bytes(plaintext: &[u8]) -> Result<Vec<u8>> {
    Ok(plaintext.to_vec())
}

#[cfg(not(windows))]
fn unprotect_bytes(ciphertext: &[u8]) -> Result<Vec<u8>> {
    Ok(ciphertext.to_vec())
}

/// Summary produced after running `SyncEngine::sync_now`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SyncSummary {
    pub service: ServiceKind,
    pub pushed_ops: usize,
    pub pulled_entries: usize,
    pub conflicts_resolved: usize,
    pub skipped: bool,
    pub synced_at: i64,
    #[serde(default)]
    pub changes: Vec<String>,
}

/// Unified interface implemented by every anime tracking service provider.
#[async_trait]
pub trait SyncProvider: Send + Sync {
    fn kind(&self) -> ServiceKind;
    fn is_authenticated(&self) -> bool;
    fn authenticated_username(&self) -> Option<String>;
    async fn fetch_user_list(&self) -> Result<Vec<AnimeEntry>>;
    async fn push_entry(&self, op: &PendingSyncOp) -> Result<()>;
    async fn delete_entry(&self, service_id: &str) -> Result<()>;
    async fn search_anime(&self, query: &str) -> Result<Vec<CatalogAnime>>;
    async fn fetch_season(&self, query: &SeasonQuery) -> Result<CatalogPage<CatalogAnime>>;
}

/// Push-before-pull offline conflict-reconciling sync orchestrator.
#[derive(Debug, Default, Clone, Copy)]
pub struct SyncEngine;

impl SyncEngine {
    /// Creates a stateless `SyncEngine`.
    pub fn new() -> Self {
        Self
    }

    /// Immediately pushes queued `pending_sync_ops` for `provider` without performing a full pull.
    ///
    /// Coalesces multiple queued ops targeting the same `service_id` in FIFO order, deletes each
    /// batch from SQLite only after `push_entry` succeeds, and stops on the first network/API
    /// error so failed and subsequent ops remain safely queued for retry.
    pub async fn push_pending_ops(
        &self,
        db: &Database,
        provider: &dyn SyncProvider,
    ) -> Result<usize> {
        let kind = provider.kind();
        if kind == ServiceKind::LocalOnly || !provider.is_authenticated() {
            return Ok(0);
        }

        let pending = db.list_pending_sync_ops(kind)?;
        if pending.is_empty() {
            return Ok(0);
        }

        let batches = coalesce_anime_sync_ops(pending);
        let mut drained = 0usize;

        for (merged, op_ids) in batches {
            provider.push_entry(&merged).await?;
            for id in op_ids {
                db.remove_sync_op(id)?;
                drained += 1;
            }
        }

        Ok(drained)
    }

    /// Synchronizes local pending operations and remote anime list entries for `provider`.
    ///
    /// For `ServiceKind::LocalOnly`, returns a clean no-op `SyncSummary` without touching the network.
    /// For remote services, pending local ops are pushed first with higher-progress conflict resolution
    /// (`max(local, remote)` for `episodes_watched` while keeping local `status`, `score`, and `notes`),
    /// then the remote list is pulled and upserted into SQLite.
    pub async fn sync_now(
        &self,
        db: &Database,
        provider: &dyn SyncProvider,
    ) -> Result<SyncSummary> {
        let kind = provider.kind();
        let synced_at = Utc::now().timestamp();

        if kind == ServiceKind::LocalOnly {
            return Ok(SyncSummary {
                service: kind,
                pushed_ops: 0,
                pulled_entries: 0,
                conflicts_resolved: 0,
                skipped: true,
                synced_at,
                changes: Vec::new(),
            });
        }

        if !provider.is_authenticated() {
            bail!("cannot sync {}: account is not authenticated", service_label(kind));
        }

        let pending = db.list_pending_sync_ops(kind)?;
        let mut pushed_ops = 0usize;
        let mut conflicts_resolved = 0usize;

        if !pending.is_empty() {
            let remote_before = provider.fetch_user_list().await?;
            let remote_progress: HashMap<&str, u32> = remote_before
                .iter()
                .map(|entry| (entry.service_id.as_str(), entry.episodes_watched))
                .collect();

            for (mut reconciled, op_ids) in coalesce_anime_sync_ops(pending) {
                if let (Some(local_ep), Some(&remote_ep)) = (
                    reconciled.episodes_watched,
                    remote_progress.get(reconciled.service_id.as_str()),
                ) {
                    if remote_ep > local_ep && reconciled.is_rewatching != Some(true) {
                        reconciled.episodes_watched = Some(remote_ep);
                        conflicts_resolved += 1;
                    }
                }
                provider.push_entry(&reconciled).await?;
                for id in op_ids {
                    db.remove_sync_op(id)?;
                    pushed_ops += 1;
                }
            }
        }

        let existing_before = db.list_anime(kind, None)?;
        let fresh_remote = provider.fetch_user_list().await?;
        let changes = compute_sync_diff(&existing_before, &fresh_remote);
        let pulled_entries = fresh_remote.len();
        for entry in &fresh_remote {
            db.upsert_anime(entry)?;
        }

        let finish_ts = Utc::now().timestamp();
        let mut details = format!(
            "Synced {pulled_entries} entries ({pushed_ops} pushed, {conflicts_resolved} conflicts resolved)"
        );
        if !changes.is_empty() {
            let preview = changes.iter().take(3).cloned().collect::<Vec<_>>().join("; ");
            if changes.len() > 3 {
                details.push_str(&format!(" — {preview} (+{} more)", changes.len() - 3));
            } else {
                details.push_str(&format!(" — {preview}"));
            }
        }
        db.append_history(&HistoryEvent {
            id: 0,
            service: kind,
            anime_id: None,
            anime_title: service_label(kind).to_string(),
            kind: "sync".to_string(),
            source: "sync".to_string(),
            details,
            timestamp: finish_ts,
        })?;

        Ok(SyncSummary {
            service: kind,
            pushed_ops,
            pulled_entries,
            conflicts_resolved,
            skipped: false,
            synced_at: finish_ts,
            changes,
        })
    }
}

fn sync_airing_label(status: AiringStatus) -> &'static str {
    match status {
        AiringStatus::CurrentlyAiring => "Currently Airing",
        AiringStatus::FinishedAiring => "Finished Airing",
        AiringStatus::NotYetAired => "Not Yet Aired",
    }
}

fn sync_anime_status_label(status: AnimeStatus) -> &'static str {
    match status {
        AnimeStatus::Watching => "Watching",
        AnimeStatus::Completed => "Completed",
        AnimeStatus::OnHold => "On Hold",
        AnimeStatus::Dropped => "Dropped",
        AnimeStatus::PlanToWatch => "Plan to Watch",
    }
}

/// Computes concise, human-readable notable changes between a local snapshot and freshly pulled remote entries.
pub(crate) fn compute_sync_diff(before: &[AnimeEntry], after: &[AnimeEntry]) -> Vec<String> {
    if before.is_empty() {
        return Vec::new();
    }

    let before_map: HashMap<&str, &AnimeEntry> = before
        .iter()
        .map(|entry| (entry.service_id.as_str(), entry))
        .collect();

    let mut high_priority: Vec<String> = Vec::new();
    let mut medium_priority: Vec<String> = Vec::new();
    let mut added_titles: Vec<&str> = Vec::new();

    for remote in after {
        let Some(prev) = before_map.get(remote.service_id.as_str()) else {
            added_titles.push(remote.title.as_str());
            continue;
        };

        if let Some(new_airing) = remote.airing_status {
            if prev.airing_status.is_some() && prev.airing_status != Some(new_airing) {
                let note = match (prev.airing_status, new_airing) {
                    (Some(AiringStatus::NotYetAired), AiringStatus::CurrentlyAiring) => {
                        format!("{} started airing", remote.title)
                    }
                    (Some(AiringStatus::CurrentlyAiring), AiringStatus::FinishedAiring) => {
                        format!("{} finished airing", remote.title)
                    }
                    _ => format!(
                        "{} is now {}",
                        remote.title,
                        sync_airing_label(new_airing)
                    ),
                };
                high_priority.push(note);
            }
        }

        if let Some(new_total) = remote.episodes_total {
            if prev.episodes_total != Some(new_total) {
                let note = match prev.episodes_total {
                    Some(old_total) => {
                        format!("{} total episodes {} -> {}", remote.title, old_total, new_total)
                    }
                    None => format!("{} episode count set to {}", remote.title, new_total),
                };
                high_priority.push(note);
            }
        }

        if remote.status != prev.status {
            medium_priority.push(format!(
                "{} moved to {}",
                remote.title,
                sync_anime_status_label(remote.status)
            ));
        } else if remote.episodes_watched != prev.episodes_watched {
            medium_priority.push(format!(
                "{} ep {} -> {}",
                remote.title, prev.episodes_watched, remote.episodes_watched
            ));
        }
    }

    let mut changes = high_priority;
    changes.extend(medium_priority);
    if added_titles.len() == 1 {
        changes.push(format!("Added {}", added_titles[0]));
    } else if added_titles.len() > 1 {
        changes.push(format!("{} new entries added", added_titles.len()));
    }
    changes.truncate(20);
    changes
}

fn coalesce_anime_sync_ops(ops: Vec<PendingSyncOp>) -> Vec<(PendingSyncOp, Vec<i64>)> {
    let mut batches: Vec<(PendingSyncOp, Vec<i64>)> = Vec::new();
    let mut index_by_service_id: HashMap<String, usize> = HashMap::new();

    for op in ops {
        if let Some(&idx) = index_by_service_id.get(&op.service_id) {
            let (ref mut merged, ref mut ids) = batches[idx];
            if op.episodes_watched.is_some() {
                merged.episodes_watched = op.episodes_watched;
            }
            if op.status.is_some() {
                merged.status = op.status;
            }
            if op.score.is_some() {
                merged.score = op.score;
            }
            if op.notes.is_some() {
                merged.notes = op.notes;
            }
            if op.is_rewatching.is_some() {
                merged.is_rewatching = op.is_rewatching;
            }
            if op.num_times_rewatched.is_some() {
                merged.num_times_rewatched = op.num_times_rewatched;
            }
            merged.queued_at = op.queued_at;
            ids.push(op.id);
        } else {
            let idx = batches.len();
            index_by_service_id.insert(op.service_id.clone(), idx);
            let op_id = op.id;
            batches.push((op, vec![op_id]));
        }
    }

    batches
}

fn service_label(kind: ServiceKind) -> &'static str {
    match kind {
        ServiceKind::MyAnimeList => "MyAnimeList",
        ServiceKind::AniList => "AniList",
        ServiceKind::Kitsu => "Kitsu",
        ServiceKind::LocalOnly => "Local Only",
    }
}

pub(crate) fn build_http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(HTTP_TIMEOUT_SECS))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

pub(crate) async fn ensure_success(
    resp: reqwest::Response,
    context: &str,
) -> Result<reqwest::Response> {
    let status = resp.status();
    if status.is_success() {
        return Ok(resp);
    }
    let body = resp.text().await.unwrap_or_default();
    let snippet: String = body.chars().take(300).collect();
    if snippet.is_empty() {
        bail!("{context} failed with HTTP {status}");
    }
    bail!("{context} failed with HTTP {status}: {snippet}");
}

pub(crate) fn non_empty(val: Option<String>) -> Option<String> {
    val.and_then(|s| {
        let trimmed = s.trim();
        (!trimmed.is_empty()).then(|| trimmed.to_string())
    })
}

pub(crate) fn derive_season_from_iso_date(iso: Option<&str>) -> (Option<i32>, Option<String>) {
    let Some(raw) = iso else {
        return (None, None);
    };
    let mut parts = raw.split('-');
    let year = parts.next().and_then(|y| y.parse::<i32>().ok());
    let season = parts
        .next()
        .and_then(|m| m.parse::<u32>().ok())
        .and_then(|month| match month {
            1..=3 => Some("winter".to_string()),
            4..=6 => Some("spring".to_string()),
            7..=9 => Some("summer".to_string()),
            10..=12 => Some("fall".to_string()),
            _ => None,
        });
    (year, season)
}

pub(crate) fn normalize_season_lower(raw: &str, provider_label: &str) -> Result<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "winter" => Ok("winter"),
        "spring" => Ok("spring"),
        "summer" => Ok("summer"),
        "fall" | "autumn" => Ok("fall"),
        other => bail!("unsupported {provider_label} season '{other}'"),
    }
}

#[cfg(test)]
pub(super) mod test_http {
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};

    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[derive(Debug, Clone)]
    pub struct CapturedRequest {
        pub method: String,
        pub target: String,
        pub headers: HashMap<String, String>,
        pub body: String,
    }

    #[derive(Debug, Clone)]
    pub struct MockResponse {
        pub status: u16,
        pub content_type: &'static str,
        pub body: String,
    }

    impl MockResponse {
        pub fn json(status: u16, body: impl Into<String>) -> Self {
            Self {
                status,
                content_type: "application/json",
                body: body.into(),
            }
        }
    }

    pub async fn spawn_mock_server<F>(handler: F) -> (String, Arc<Mutex<Vec<CapturedRequest>>>)
    where
        F: Fn(&CapturedRequest) -> MockResponse + Send + Sync + 'static,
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

                    let req = CapturedRequest {
                        method,
                        target,
                        headers,
                        body,
                    };
                    log_inner.lock().unwrap().push(req.clone());

                    let resp = handler_inner(&req);
                    let reason = match resp.status {
                        200 => "OK",
                        201 => "Created",
                        204 => "No Content",
                        400 => "Bad Request",
                        401 => "Unauthorized",
                        404 => "Not Found",
                        _ => "Error",
                    };
                    let raw = format!(
                        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        resp.status,
                        reason,
                        resp.content_type,
                        resp.body.len(),
                        resp.body
                    );
                    let _ = stream.write_all(raw.as_bytes()).await;
                    let _ = stream.shutdown().await;
                });
            }
        });

        (format!("http://{addr}"), log)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::AnimeStatus;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct MockSyncProvider {
        kind: ServiceKind,
        authenticated: bool,
        remote: Mutex<Vec<AnimeEntry>>,
        pushed: Mutex<Vec<PendingSyncOp>>,
        fetch_calls: AtomicUsize,
        fail_service_id: Mutex<Option<String>>,
    }

    impl MockSyncProvider {
        fn new(kind: ServiceKind, entries: Vec<AnimeEntry>) -> Self {
            Self {
                kind,
                authenticated: true,
                remote: Mutex::new(entries),
                pushed: Mutex::new(Vec::new()),
                fetch_calls: AtomicUsize::new(0),
                fail_service_id: Mutex::new(None),
            }
        }
    }

    #[async_trait]
    impl SyncProvider for MockSyncProvider {
        fn kind(&self) -> ServiceKind {
            self.kind
        }

        fn is_authenticated(&self) -> bool {
            self.authenticated
        }

        fn authenticated_username(&self) -> Option<String> {
            self.authenticated.then(|| "MockUser".into())
        }

        async fn fetch_user_list(&self) -> Result<Vec<AnimeEntry>> {
            self.fetch_calls.fetch_add(1, Ordering::SeqCst);
            Ok(self.remote.lock().unwrap().clone())
        }

        async fn push_entry(&self, op: &PendingSyncOp) -> Result<()> {
            if self
                .fail_service_id
                .lock()
                .unwrap()
                .as_deref()
                == Some(op.service_id.as_str())
            {
                bail!("simulated network failure for {}", op.service_id);
            }
            self.pushed.lock().unwrap().push(op.clone());
            let mut remote = self.remote.lock().unwrap();
            if let Some(entry) = remote.iter_mut().find(|e| e.service_id == op.service_id) {
                if let Some(ep) = op.episodes_watched {
                    entry.episodes_watched = ep;
                }
                if let Some(st) = op.status {
                    entry.status = st;
                }
                if let Some(sc) = op.score {
                    entry.score = sc;
                }
                if let Some(ref notes) = op.notes {
                    entry.notes = Some(notes.clone());
                }
            }
            Ok(())
        }

        async fn delete_entry(&self, _service_id: &str) -> Result<()> {
            Ok(())
        }

        async fn search_anime(&self, _query: &str) -> Result<Vec<CatalogAnime>> {
            Ok(vec![])
        }

        async fn fetch_season(&self, query: &SeasonQuery) -> Result<CatalogPage<CatalogAnime>> {
            Ok(CatalogPage {
                items: vec![],
                current_page: query.page.unwrap_or(1).max(1),
                per_page: 30,
                has_next_page: false,
                last_page: Some(1),
            })
        }
    }

    fn make_entry(service: ServiceKind, service_id: &str, watched: u32, score: f32) -> AnimeEntry {
        AnimeEntry {
            id: 0,
            service,
            service_id: service_id.to_string(),
            mal_id: Some(52991),
            title: "Sousou no Frieren".to_string(),
            title_english: Some("Frieren: Beyond Journey's End".to_string()),
            title_native: Some("葬送のフリーレン".to_string()),
            synonyms: vec![],
            status: AnimeStatus::Watching,
            episodes_watched: watched,
            episodes_total: Some(28),
            score,
            mean_score: None,
            synopsis: None,
            genres: vec!["Adventure".to_string()],
            studio: Some("Madhouse".to_string()),
            season: Some("fall".to_string()),
            season_year: Some(2023),
            cover_url: None,
            banner_url: None,
            local_episodes: vec![],
            notes: None,
            updated_at: 1_700_000_000,
            airing_status: None,
            start_date: None,
            end_date: None,
            next_airing_episode: None,
            next_airing_at: None,
            is_rewatching: false,
            num_times_rewatched: 0,
            user_start_date: None,
            user_finish_date: None,
            media_type: None,
            broadcast_day: None,
            broadcast_time: None,
            custom_tags: Vec::new(),
        }
    }

    #[tokio::test]
    async fn push_before_pull_keeps_higher_remote_progress_and_applies_local_score() {
        let db = Database::open_in_memory().unwrap();
        let local_id = db
            .upsert_anime(&make_entry(ServiceKind::MyAnimeList, "52991", 5, 9.0))
            .unwrap();
        db.enqueue_sync_op(&PendingSyncOp {
            id: 0,
            service: ServiceKind::MyAnimeList,
            service_id: "52991".into(),
            episodes_watched: Some(5),
            status: None,
            score: Some(9.0),
            notes: Some("Peak".into()),
            is_rewatching: None,
            num_times_rewatched: None,
            queued_at: 1_700_000_100,
        })
        .unwrap();

        let provider = MockSyncProvider::new(
            ServiceKind::MyAnimeList,
            vec![make_entry(ServiceKind::MyAnimeList, "52991", 7, 0.0)],
        );

        let summary = SyncEngine::new().sync_now(&db, &provider).await.unwrap();
        assert_eq!(summary.service, ServiceKind::MyAnimeList);
        assert_eq!(summary.pushed_ops, 1);
        assert_eq!(summary.pulled_entries, 1);
        assert_eq!(summary.conflicts_resolved, 1);
        assert!(!summary.skipped);

        let pushed = provider.pushed.lock().unwrap();
        assert_eq!(pushed.len(), 1);
        assert_eq!(pushed[0].episodes_watched, Some(7));
        assert_eq!(pushed[0].score, Some(9.0));
        assert_eq!(pushed[0].notes.as_deref(), Some("Peak"));

        assert!(db
            .list_pending_sync_ops(ServiceKind::MyAnimeList)
            .unwrap()
            .is_empty());
        let saved = db.get_anime(local_id).unwrap().unwrap();
        assert_eq!(saved.episodes_watched, 7);
        assert_eq!(saved.score, 9.0);
        assert_eq!(saved.notes.as_deref(), Some("Peak"));

        let hist = db.list_history(ServiceKind::MyAnimeList, None).unwrap();
        assert_eq!(hist.len(), 1);
        assert_eq!(hist[0].kind, "sync");
    }

    #[tokio::test]
    async fn push_before_pull_applies_higher_local_progress_and_status() {
        let db = Database::open_in_memory().unwrap();
        db.enqueue_sync_op(&PendingSyncOp {
            id: 0,
            service: ServiceKind::AniList,
            service_id: "154587".into(),
            episodes_watched: Some(28),
            status: Some(AnimeStatus::Completed),
            score: Some(9.5),
            notes: None,
            is_rewatching: None,
            num_times_rewatched: None,
            queued_at: 1_700_000_200,
        })
        .unwrap();

        let provider = MockSyncProvider::new(
            ServiceKind::AniList,
            vec![make_entry(ServiceKind::AniList, "154587", 10, 8.0)],
        );

        let summary = SyncEngine::new().sync_now(&db, &provider).await.unwrap();
        assert_eq!(summary.pushed_ops, 1);
        assert_eq!(summary.conflicts_resolved, 0);

        let list = db.list_anime(ServiceKind::AniList, None).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].episodes_watched, 28);
        assert_eq!(list[0].status, AnimeStatus::Completed);
        assert_eq!(list[0].score, 9.5);
    }

    #[tokio::test]
    async fn local_only_sync_now_is_clean_noop_without_network() {
        let db = Database::open_in_memory().unwrap();
        let provider = local::LocalOnlyProvider::new();
        let summary = SyncEngine::new().sync_now(&db, &provider).await.unwrap();
        assert_eq!(summary.service, ServiceKind::LocalOnly);
        assert!(summary.skipped);
        assert_eq!(summary.pushed_ops, 0);
        assert_eq!(summary.pulled_entries, 0);
    }

    #[tokio::test]
    async fn unauthenticated_remote_sync_returns_error_without_touching_network() {
        let db = Database::open_in_memory().unwrap();
        let mut provider = MockSyncProvider::new(ServiceKind::MyAnimeList, vec![]);
        provider.authenticated = false;
        let err = SyncEngine::new().sync_now(&db, &provider).await.unwrap_err();
        assert!(err.to_string().contains("not authenticated"));
        assert_eq!(provider.fetch_calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn empty_queue_pulls_once_and_upserts_entries() {
        let db = Database::open_in_memory().unwrap();
        let provider = MockSyncProvider::new(
            ServiceKind::Kitsu,
            vec![make_entry(ServiceKind::Kitsu, "46474", 12, 8.5)],
        );
        let summary = SyncEngine::new().sync_now(&db, &provider).await.unwrap();
        assert_eq!(provider.fetch_calls.load(Ordering::SeqCst), 1);
        assert_eq!(summary.pushed_ops, 0);
        assert_eq!(summary.pulled_entries, 1);
        let list = db.list_anime(ServiceKind::Kitsu, None).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].episodes_watched, 12);
    }

    #[test]
    fn token_store_in_memory_saves_loads_and_clears_per_service() {
        let store = TokenStore::in_memory();
        let tokens = mal::MalTokens {
            access_token: "acc".into(),
            refresh_token: "ref".into(),
            expires_at: 2_000_000_000,
            username: Some("Chrador".into()),
        };
        store.save_json(ServiceKind::MyAnimeList, &tokens).unwrap();
        let loaded: Option<mal::MalTokens> = store.load_json(ServiceKind::MyAnimeList).unwrap();
        assert_eq!(loaded, Some(tokens));
        let other: Option<anilist::AniListTokens> = store.load_json(ServiceKind::AniList).unwrap();
        assert_eq!(other, None);
        store.clear(ServiceKind::MyAnimeList).unwrap();
        let cleared: Option<mal::MalTokens> = store.load_json(ServiceKind::MyAnimeList).unwrap();
        assert_eq!(cleared, None);
    }

    #[test]
    fn token_store_protected_file_handles_large_mal_jwt_payloads() {
        let temp = tempfile::tempdir().unwrap();
        let store = TokenStore::with_dir(temp.path().to_path_buf());
        // Simulate real MyAnimeList v2 OAuth JWTs (~2.5KB each = >5KB total, exceeding CredWriteW's 2560B cap)
        let long_access = "eyJhbGciOiJSUzI1NiJ9.".to_string() + &"A".repeat(2400);
        let long_refresh = "def50200".to_string() + &"R".repeat(2400);
        let tokens = mal::MalTokens {
            access_token: long_access.clone(),
            refresh_token: long_refresh,
            expires_at: 2_000_000_000,
            username: Some("Chrador".into()),
        };

        store.save_json(ServiceKind::MyAnimeList, &tokens).unwrap();

        #[cfg(windows)]
        {
            let on_disk = std::fs::read(temp.path().join("my_anime_list.dpapi")).unwrap();
            assert!(!on_disk.is_empty());
            assert!(
                !String::from_utf8_lossy(&on_disk).contains(&long_access),
                "DPAPI file must not contain plaintext access token"
            );
        }

        let loaded: Option<mal::MalTokens> = store.load_json(ServiceKind::MyAnimeList).unwrap();
        assert_eq!(loaded, Some(tokens));

        store.clear(ServiceKind::MyAnimeList).unwrap();
        let after_clear: Option<mal::MalTokens> =
            store.load_json(ServiceKind::MyAnimeList).unwrap();
        assert_eq!(after_clear, None);
    }

    #[tokio::test]
    async fn push_pending_ops_coalesces_same_entry_and_clears_queue_without_pulling() {
        let db = Database::open_in_memory().unwrap();
        db.enqueue_sync_op(&PendingSyncOp {
            id: 0,
            service: ServiceKind::MyAnimeList,
            service_id: "52991".into(),
            episodes_watched: Some(6),
            status: Some(AnimeStatus::Watching),
            score: None,
            notes: None,
            is_rewatching: None,
            num_times_rewatched: None,
            queued_at: 100,
        })
        .unwrap();
        db.enqueue_sync_op(&PendingSyncOp {
            id: 0,
            service: ServiceKind::MyAnimeList,
            service_id: "52991".into(),
            episodes_watched: Some(7),
            status: None,
            score: Some(9.0),
            notes: Some("Peak".into()),
            is_rewatching: None,
            num_times_rewatched: None,
            queued_at: 101,
        })
        .unwrap();
        db.enqueue_sync_op(&PendingSyncOp {
            id: 0,
            service: ServiceKind::MyAnimeList,
            service_id: "11061".into(),
            episodes_watched: Some(12),
            status: Some(AnimeStatus::Watching),
            score: None,
            notes: None,
            is_rewatching: None,
            num_times_rewatched: None,
            queued_at: 102,
        })
        .unwrap();

        let provider = MockSyncProvider::new(ServiceKind::MyAnimeList, vec![]);
        let drained = SyncEngine::new()
            .push_pending_ops(&db, &provider)
            .await
            .unwrap();
        assert_eq!(drained, 3);
        assert_eq!(provider.fetch_calls.load(Ordering::SeqCst), 0);

        let pushed = provider.pushed.lock().unwrap();
        assert_eq!(pushed.len(), 2);
        assert_eq!(pushed[0].service_id, "52991");
        assert_eq!(pushed[0].episodes_watched, Some(7));
        assert_eq!(pushed[0].status, Some(AnimeStatus::Watching));
        assert_eq!(pushed[0].score, Some(9.0));
        assert_eq!(pushed[0].notes.as_deref(), Some("Peak"));
        assert_eq!(pushed[1].service_id, "11061");
        assert_eq!(pushed[1].episodes_watched, Some(12));

        assert!(db
            .list_pending_sync_ops(ServiceKind::MyAnimeList)
            .unwrap()
            .is_empty());
    }

    #[tokio::test]
    async fn push_pending_ops_keeps_failed_and_subsequent_ops_queued_until_retry_succeeds() {
        let db = Database::open_in_memory().unwrap();
        for (sid, ep, ts) in [("52991", 6, 100), ("11061", 12, 101), ("9253", 3, 102)] {
            db.enqueue_sync_op(&PendingSyncOp {
                id: 0,
                service: ServiceKind::MyAnimeList,
                service_id: sid.into(),
                episodes_watched: Some(ep),
                status: None,
                score: None,
                notes: None,
                is_rewatching: None,
                num_times_rewatched: None,
                queued_at: ts,
            })
            .unwrap();
        }

        let provider = MockSyncProvider::new(ServiceKind::MyAnimeList, vec![]);
        *provider.fail_service_id.lock().unwrap() = Some("11061".into());

        let err = SyncEngine::new()
            .push_pending_ops(&db, &provider)
            .await
            .unwrap_err();
        assert!(err.to_string().contains("11061"));

        // First op was removed after succeeding; failed + later ops stay queued for retry.
        let remaining = db.list_pending_sync_ops(ServiceKind::MyAnimeList).unwrap();
        assert_eq!(remaining.len(), 2);
        assert_eq!(remaining[0].service_id, "11061");
        assert_eq!(remaining[1].service_id, "9253");

        // Once back online, retry flushes remaining ops without duplicating the first one.
        *provider.fail_service_id.lock().unwrap() = None;
        let drained = SyncEngine::new()
            .push_pending_ops(&db, &provider)
            .await
            .unwrap();
        assert_eq!(drained, 2);
        assert!(db
            .list_pending_sync_ops(ServiceKind::MyAnimeList)
            .unwrap()
            .is_empty());
        let pushed_ids: Vec<String> = provider
            .pushed
            .lock()
            .unwrap()
            .iter()
            .map(|op| op.service_id.clone())
            .collect();
        assert_eq!(pushed_ids, vec!["52991", "11061", "9253"]);
    }

    #[tokio::test]
    async fn push_pending_ops_skips_unauthenticated_preserving_queue() {
        let db = Database::open_in_memory().unwrap();
        db.enqueue_sync_op(&PendingSyncOp {
            id: 0,
            service: ServiceKind::MyAnimeList,
            service_id: "52991".into(),
            episodes_watched: Some(6),
            status: None,
            score: None,
            notes: None,
            is_rewatching: None,
            num_times_rewatched: None,
            queued_at: 100,
        })
        .unwrap();

        let mut provider = MockSyncProvider::new(ServiceKind::MyAnimeList, vec![]);
        provider.authenticated = false;
        let drained = SyncEngine::new()
            .push_pending_ops(&db, &provider)
            .await
            .unwrap();
        assert_eq!(drained, 0);
        assert_eq!(
            db.list_pending_sync_ops(ServiceKind::MyAnimeList)
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn compute_sync_diff_surfaces_airing_flips_and_episode_total_updates() {
        let mut before_airing = make_entry(ServiceKind::MyAnimeList, "1", 4, 0.0);
        before_airing.title = "Frieren".into();
        before_airing.airing_status = Some(AiringStatus::CurrentlyAiring);
        before_airing.episodes_total = None;

        let mut after_airing = before_airing.clone();
        after_airing.airing_status = Some(AiringStatus::FinishedAiring);
        after_airing.episodes_total = Some(28);

        let mut before_upcoming = make_entry(ServiceKind::MyAnimeList, "2", 0, 0.0);
        before_upcoming.title = "Dandadan".into();
        before_upcoming.airing_status = Some(AiringStatus::NotYetAired);
        before_upcoming.episodes_total = Some(12);

        let mut after_upcoming = before_upcoming.clone();
        after_upcoming.airing_status = Some(AiringStatus::CurrentlyAiring);
        after_upcoming.episodes_total = Some(13);

        let mut added = make_entry(ServiceKind::MyAnimeList, "3", 1, 0.0);
        added.title = "Dungeon Meshi".into();

        let changes = compute_sync_diff(
            &[before_airing, before_upcoming],
            &[after_airing, after_upcoming, added],
        );

        assert!(changes.contains(&"Frieren finished airing".to_string()));
        assert!(changes.contains(&"Frieren episode count set to 28".to_string()));
        assert!(changes.contains(&"Dandadan started airing".to_string()));
        assert!(changes.contains(&"Dandadan total episodes 12 -> 13".to_string()));
        assert!(changes.contains(&"Added Dungeon Meshi".to_string()));

        // Initial sync from empty DB does not spam added diffs.
        assert!(compute_sync_diff(&[], &[make_entry(ServiceKind::MyAnimeList, "1", 1, 0.0)]).is_empty());
    }
}
