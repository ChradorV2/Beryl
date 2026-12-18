use async_trait::async_trait;

use crate::models::AppSettings;
use crate::recognition::{DetectedMedia, MediaDetector};

#[cfg(any(target_os = "windows", test))]
const KNOWN_VIDEO_PLAYERS: &[&str] = &[
    "mpc-hc64.exe",
    "mpc-hc.exe",
    "mpc-be64.exe",
    "mpc-be.exe",
    "mpv.exe",
    "mpvnet.exe",
    "vlc.exe",
    "potplayermini64.exe",
    "potplayermini.exe",
    "microsoft.media.player.exe",
    "wmplayer.exe",
    "smplayer.exe",
    "mpc-qt.exe",
    "kmplayer.exe",
    "kmplayer64.exe",
    "gom.exe",
    "gom64.exe",
    "kodi.exe",
    "screenbox.exe",
    "haruna.exe",
    "jellyfinmediaplayer.exe",
    "plex.exe",
];

#[cfg(any(target_os = "windows", test))]
const KNOWN_BROWSERS: &[&str] = &[
    "chrome.exe",
    "msedge.exe",
    "firefox.exe",
    "brave.exe",
    "opera.exe",
    "vivaldi.exe",
    "zen.exe",
    "floorp.exe",
];

#[cfg(any(target_os = "windows", test))]
const IDLE_PLAYER_TITLES: &[&str] = &[
    "media player",
    "windows media player",
    "media player classic",
    "media player classic - home cinema",
    "media player classic home cinema",
    "mpc-hc",
    "mpc-hc64",
    "mpc-be",
    "mpc-be64",
    "mpc-qt",
    "vlc",
    "vlc media player",
    "mpv",
    "mpv.net",
    "potplayer",
    "daum potplayer",
    "smplayer",
    "kmplayer",
    "gom player",
    "kodi",
    "screenbox",
    "haruna",
    "jellyfin media player",
    "plex",
    "no file opened",
];

/// Player-agnostic Windows media detector combining Win32 top-level window
/// inspection with Windows SMTC playback status and title fallback.
#[derive(Debug, Clone)]
pub struct WindowsMediaDetector {
    allowed_players: Vec<String>,
    blocked_processes: Vec<String>,
    video_extensions: Vec<String>,
}

impl WindowsMediaDetector {
    /// Creates a detector configured with player allow/block lists and supported video extensions.
    pub fn new(
        allowed_players: Vec<String>,
        blocked_processes: Vec<String>,
        video_extensions: Vec<String>,
    ) -> Self {
        Self {
            allowed_players,
            blocked_processes,
            video_extensions,
        }
    }

    /// Creates a detector configured from persisted `AppSettings`.
    pub fn from_settings(settings: &AppSettings) -> Self {
        Self::new(
            settings.allowed_players.clone(),
            settings.blocked_processes.clone(),
            settings.video_extensions.clone(),
        )
    }
}

impl Default for WindowsMediaDetector {
    fn default() -> Self {
        Self::from_settings(&AppSettings::default())
    }
}

#[async_trait]
impl MediaDetector for WindowsMediaDetector {
    async fn detect_active(&self) -> Option<DetectedMedia> {
        #[cfg(target_os = "windows")]
        {
            let (windows, smtc) = capture_windows_snapshot(
                &self.allowed_players,
                &self.blocked_processes,
                &self.video_extensions,
            )
            .await;
            select_active_media(
                &windows,
                &smtc,
                &self.allowed_players,
                &self.blocked_processes,
                &self.video_extensions,
            )
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = (
                &self.allowed_players,
                &self.blocked_processes,
                &self.video_extensions,
            );
            None
        }
    }
}

#[cfg(any(target_os = "windows", test))]
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct WindowInfo {
    pub title: String,
    pub process_name: String,
}

#[cfg(any(target_os = "windows", test))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SmtcStatus {
    Playing,
    Paused,
    Other,
}

#[cfg(any(target_os = "windows", test))]
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SmtcSessionInfo {
    pub app_id: String,
    pub title: String,
    pub status: SmtcStatus,
    pub is_current: bool,
}

#[cfg(any(target_os = "windows", test))]
pub(crate) fn should_query_smtc(
    windows: &[WindowInfo],
    allowed_players: &[String],
    blocked_processes: &[String],
    video_extensions: &[String],
) -> bool {
    let normalized_exts = normalize_extensions(video_extensions);

    windows.iter().any(|win| {
        let proc_norm = normalize_process_name(&win.process_name);
        if proc_norm.is_empty() || is_process_blocked(&proc_norm, blocked_processes) {
            return false;
        }
        let is_explicitly_allowed = is_process_in_list(&proc_norm, allowed_players);
        if is_known_browser(&proc_norm) {
            return is_explicitly_allowed;
        }
        is_known_player(&proc_norm)
            || is_explicitly_allowed
            || title_has_video_extension(&win.title, &normalized_exts)
    })
}

#[cfg(any(target_os = "windows", test))]
pub(crate) fn select_active_media(
    windows: &[WindowInfo],
    smtc: &[SmtcSessionInfo],
    allowed_players: &[String],
    blocked_processes: &[String],
    video_extensions: &[String],
) -> Option<DetectedMedia> {
    let normalized_exts = normalize_extensions(video_extensions);
    let mut known_candidates: Vec<DetectedMedia> = Vec::new();
    let mut extension_candidates: Vec<DetectedMedia> = Vec::new();

    for win in windows {
        let proc_norm = normalize_process_name(&win.process_name);
        if proc_norm.is_empty() || is_process_blocked(&proc_norm, blocked_processes) {
            continue;
        }

        let is_browser = is_known_browser(&proc_norm);
        let is_explicitly_allowed = is_process_in_list(&proc_norm, allowed_players);
        let is_known_video = is_known_player(&proc_norm);
        let has_ext = title_has_video_extension(&win.title, &normalized_exts);

        if is_browser {
            if !is_explicitly_allowed {
                continue;
            }
            let matched_smtc = find_matching_smtc(smtc, &proc_norm, &win.title);
            let (raw_title, is_paused) = if let Some(session) =
                matched_smtc.filter(|s| !s.title.trim().is_empty())
            {
                (
                    session.title.trim().to_string(),
                    session.status == SmtcStatus::Paused,
                )
            } else if has_ext {
                (win.title.trim().to_string(), false)
            } else {
                // Opted-in browser with no active media session: skip scanning regular tabs.
                continue;
            };

            if !raw_title.is_empty() {
                known_candidates.push(DetectedMedia {
                    raw_title,
                    player_name: friendly_player_name(&proc_norm),
                    is_paused,
                });
            }
            continue;
        }

        let is_known_or_allowed = is_known_video || is_explicitly_allowed;
        if !is_known_or_allowed && !has_ext {
            continue;
        }

        let matched_smtc = find_matching_smtc(smtc, &proc_norm, &win.title);
        let idle = is_idle_player_title(&win.title);

        let (raw_title, is_paused) = if idle {
            let Some(session) = matched_smtc.filter(|s| !s.title.trim().is_empty()) else {
                continue;
            };
            (
                session.title.trim().to_string(),
                session.status == SmtcStatus::Paused,
            )
        } else {
            let is_paused = matched_smtc.is_some_and(|s| s.status == SmtcStatus::Paused);
            (win.title.trim().to_string(), is_paused)
        };

        if raw_title.is_empty() {
            continue;
        }

        let candidate = DetectedMedia {
            raw_title,
            player_name: friendly_player_name(&proc_norm),
            is_paused,
        };

        if is_known_or_allowed {
            known_candidates.push(candidate);
        } else {
            extension_candidates.push(candidate);
        }
    }

    if let Some(best) = pick_preferred_candidate(known_candidates) {
        return Some(best);
    }
    if let Some(best) = pick_preferred_candidate(extension_candidates) {
        return Some(best);
    }

    select_allowed_smtc_fallback(smtc, allowed_players, blocked_processes)
}

#[cfg(any(target_os = "windows", test))]
fn pick_preferred_candidate(candidates: Vec<DetectedMedia>) -> Option<DetectedMedia> {
    if candidates.is_empty() {
        return None;
    }
    // Prefer actively playing over paused while preserving Win32 Z-order within each group.
    if let Some(idx) = candidates.iter().position(|c| !c.is_paused) {
        return candidates.into_iter().nth(idx);
    }
    candidates.into_iter().next()
}

#[cfg(any(target_os = "windows", test))]
fn select_allowed_smtc_fallback(
    smtc: &[SmtcSessionInfo],
    allowed_players: &[String],
    blocked_processes: &[String],
) -> Option<DetectedMedia> {
    if allowed_players.is_empty() {
        return None;
    }

    let mut active: Vec<&SmtcSessionInfo> = smtc
        .iter()
        .filter(|s| {
            matches!(s.status, SmtcStatus::Playing | SmtcStatus::Paused)
                && !s.title.trim().is_empty()
                && is_smtc_app_in_list(&s.app_id, allowed_players)
                && !is_smtc_app_in_list(&s.app_id, blocked_processes)
        })
        .collect();

    if active.is_empty() {
        return None;
    }

    active.sort_by_key(|s| {
        let current_rank = u8::from(!s.is_current);
        let playing_rank = u8::from(s.status == SmtcStatus::Paused);
        (current_rank, playing_rank)
    });

    let chosen = active[0];
    Some(DetectedMedia {
        raw_title: chosen.title.trim().to_string(),
        player_name: friendly_smtc_player_name(&chosen.app_id),
        is_paused: chosen.status == SmtcStatus::Paused,
    })
}

#[cfg(any(target_os = "windows", test))]
fn find_matching_smtc<'a>(
    smtc: &'a [SmtcSessionInfo],
    proc_norm: &str,
    window_title: &str,
) -> Option<&'a SmtcSessionInfo> {
    let mut matches: Vec<&SmtcSessionInfo> = smtc
        .iter()
        .filter(|s| {
            matches!(s.status, SmtcStatus::Playing | SmtcStatus::Paused)
                && smtc_matches_window(s, proc_norm, window_title)
        })
        .collect();

    matches.sort_by_key(|s| {
        let current_rank = u8::from(!s.is_current);
        let playing_rank = u8::from(s.status == SmtcStatus::Paused);
        (current_rank, playing_rank)
    });

    matches.into_iter().next()
}

#[cfg(any(target_os = "windows", test))]
fn smtc_matches_window(session: &SmtcSessionInfo, proc_norm: &str, window_title: &str) -> bool {
    let app_lower = session.app_id.to_ascii_lowercase();
    let proc_stem = proc_norm.strip_suffix(".exe").unwrap_or(proc_norm);

    if !app_lower.is_empty() {
        if app_lower == proc_norm
            || contains_token(&app_lower, proc_norm)
            || (proc_stem.len() >= 3 && contains_token(&app_lower, proc_stem))
        {
            return true;
        }

        let special_match = match proc_norm {
            "microsoft.media.player.exe" => {
                app_lower.contains("zunemusic") || app_lower.contains("media.player")
            }
            "wmplayer.exe" => {
                app_lower.contains("wmplayer") || app_lower.contains("windowsmediaplayer")
            }
            "potplayermini64.exe" | "potplayermini.exe" => app_lower.contains("potplayer"),
            "mpc-hc64.exe" | "mpc-hc.exe" => app_lower.contains("mpc-hc"),
            "mpc-be64.exe" | "mpc-be.exe" => app_lower.contains("mpc-be"),
            _ => false,
        };
        if special_match {
            return true;
        }
    }

    let smtc_title = session.title.trim();
    if smtc_title.len() >= 4 {
        let win_lower = window_title.to_ascii_lowercase();
        let title_lower = smtc_title.to_ascii_lowercase();
        if win_lower.contains(&title_lower) {
            return true;
        }
    }

    false
}

#[cfg(any(target_os = "windows", test))]
fn is_known_player(proc_norm: &str) -> bool {
    KNOWN_VIDEO_PLAYERS.contains(&proc_norm)
}

#[cfg(any(target_os = "windows", test))]
fn is_known_browser(proc_norm: &str) -> bool {
    KNOWN_BROWSERS.contains(&proc_norm)
}

#[cfg(any(target_os = "windows", test))]
fn is_process_blocked(proc_norm: &str, blocked_processes: &[String]) -> bool {
    is_process_in_list(proc_norm, blocked_processes)
}

#[cfg(any(target_os = "windows", test))]
fn is_process_in_list(proc_norm: &str, list: &[String]) -> bool {
    let proc_stem = proc_norm.strip_suffix(".exe").unwrap_or(proc_norm);
    list.iter().any(|item| {
        let norm = normalize_process_name(item);
        if norm.is_empty() {
            return false;
        }
        let item_stem = norm.strip_suffix(".exe").unwrap_or(&norm);
        norm == proc_norm || item_stem == proc_stem
    })
}

#[cfg(any(target_os = "windows", test))]
fn is_smtc_app_in_list(app_id: &str, list: &[String]) -> bool {
    let app_lower = app_id.to_ascii_lowercase();
    if app_lower.is_empty() {
        return false;
    }
    let app_base = normalize_process_name(&app_lower);
    let app_base_stem = app_base.strip_suffix(".exe").unwrap_or(&app_base);

    list.iter().any(|item| {
        let norm = normalize_process_name(item);
        if norm.is_empty() {
            return false;
        }
        let stem = norm.strip_suffix(".exe").unwrap_or(&norm);
        norm == app_base
            || stem == app_base_stem
            || contains_token(&app_lower, &norm)
            || (stem.len() >= 3 && contains_token(&app_lower, stem))
    })
}

#[cfg(any(target_os = "windows", test))]
fn normalize_process_name(raw: &str) -> String {
    let trimmed = raw.trim();
    let base = trimmed.rsplit(['\\', '/']).next().unwrap_or(trimmed).trim();
    base.to_ascii_lowercase()
}

#[cfg(any(target_os = "windows", test))]
fn normalize_extensions(extensions: &[String]) -> Vec<String> {
    extensions
        .iter()
        .filter_map(|ext| {
            let trimmed = ext.trim().trim_start_matches('.').to_ascii_lowercase();
            if trimmed.is_empty() {
                None
            } else {
                Some(format!(".{trimmed}"))
            }
        })
        .collect()
}

#[cfg(any(target_os = "windows", test))]
fn title_has_video_extension(title: &str, normalized_exts: &[String]) -> bool {
    let lower = title.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    normalized_exts.iter().any(|ext| {
        let mut search_from = 0;
        while let Some(rel) = lower[search_from..].find(ext.as_str()) {
            let start = search_from + rel;
            let end = start + ext.len();
            let boundary_after = end == bytes.len() || !bytes[end].is_ascii_alphanumeric();
            if boundary_after {
                return true;
            }
            search_from = start + lower[start..].chars().next().map_or(1, char::len_utf8);
        }
        false
    })
}

#[cfg(any(target_os = "windows", test))]
fn is_idle_player_title(title: &str) -> bool {
    let lower = title.trim().to_ascii_lowercase();
    lower.is_empty() || IDLE_PLAYER_TITLES.contains(&lower.as_str())
}

#[cfg(any(target_os = "windows", test))]
fn contains_token(haystack: &str, needle: &str) -> bool {
    if needle.is_empty() {
        return false;
    }
    let mut from = 0;
    while let Some(rel) = haystack[from..].find(needle) {
        let start = from + rel;
        let end = start + needle.len();
        let before_ok = haystack[..start]
            .chars()
            .next_back()
            .is_none_or(|c| !c.is_alphanumeric());
        let after_ok = haystack[end..]
            .chars()
            .next()
            .is_none_or(|c| !c.is_alphanumeric());
        if before_ok && after_ok {
            return true;
        }
        from = start + haystack[start..].chars().next().map_or(1, char::len_utf8);
    }
    false
}

#[cfg(any(target_os = "windows", test))]
fn friendly_player_name(proc_norm: &str) -> String {
    match proc_norm {
        "mpc-hc64.exe" | "mpc-hc.exe" => "MPC-HC".to_string(),
        "mpc-be64.exe" | "mpc-be.exe" => "MPC-BE".to_string(),
        "mpc-qt.exe" => "MPC-QT".to_string(),
        "mpv.exe" => "mpv".to_string(),
        "mpvnet.exe" => "mpv.net".to_string(),
        "vlc.exe" => "VLC".to_string(),
        "potplayermini64.exe" | "potplayermini.exe" => "PotPlayer".to_string(),
        "microsoft.media.player.exe" => "Media Player".to_string(),
        "wmplayer.exe" => "Windows Media Player".to_string(),
        "smplayer.exe" => "SMPlayer".to_string(),
        "kmplayer.exe" | "kmplayer64.exe" => "KMPlayer".to_string(),
        "gom.exe" | "gom64.exe" => "GOM Player".to_string(),
        "kodi.exe" => "Kodi".to_string(),
        "screenbox.exe" => "Screenbox".to_string(),
        "haruna.exe" => "Haruna".to_string(),
        "jellyfinmediaplayer.exe" => "Jellyfin Media Player".to_string(),
        "plex.exe" => "Plex".to_string(),
        "chrome.exe" => "Chrome".to_string(),
        "msedge.exe" => "Microsoft Edge".to_string(),
        "firefox.exe" => "Firefox".to_string(),
        "brave.exe" => "Brave".to_string(),
        "opera.exe" => "Opera".to_string(),
        "vivaldi.exe" => "Vivaldi".to_string(),
        "zen.exe" => "Zen Browser".to_string(),
        "floorp.exe" => "Floorp".to_string(),
        other => other
            .strip_suffix(".exe")
            .unwrap_or(other)
            .to_string(),
    }
}

#[cfg(any(target_os = "windows", test))]
fn friendly_smtc_player_name(app_id: &str) -> String {
    let lower = app_id.to_ascii_lowercase();
    if lower.contains("zunemusic") || lower.contains("media.player") {
        return "Media Player".to_string();
    }
    if contains_token(&lower, "chrome") {
        return "Chrome".to_string();
    }
    if contains_token(&lower, "msedge") {
        return "Microsoft Edge".to_string();
    }
    if contains_token(&lower, "firefox") {
        return "Firefox".to_string();
    }
    if contains_token(&lower, "brave") {
        return "Brave".to_string();
    }
    if contains_token(&lower, "opera") {
        return "Opera".to_string();
    }
    if contains_token(&lower, "vivaldi") {
        return "Vivaldi".to_string();
    }
    if contains_token(&lower, "zen") {
        return "Zen Browser".to_string();
    }
    if contains_token(&lower, "floorp") {
        return "Floorp".to_string();
    }
    let norm = normalize_process_name(&lower);
    let known = friendly_player_name(&norm);
    if known.is_empty() {
        "Media Session".to_string()
    } else {
        known
    }
}

#[cfg(target_os = "windows")]
async fn capture_windows_snapshot(
    allowed_players: &[String],
    blocked_processes: &[String],
    video_extensions: &[String],
) -> (Vec<WindowInfo>, Vec<SmtcSessionInfo>) {
    let windows = tokio::task::spawn_blocking(platform::enumerate_visible_windows)
        .await
        .unwrap_or_default();

    if !should_query_smtc(&windows, allowed_players, blocked_processes, video_extensions) {
        return (windows, Vec::new());
    }

    let smtc = match tokio::time::timeout(
        std::time::Duration::from_millis(1500),
        tokio::task::spawn_blocking(platform::query_smtc_sessions),
    )
    .await
    {
        Ok(Ok(list)) => list,
        _ => Vec::new(),
    };
    (windows, smtc)
}

#[cfg(target_os = "windows")]
mod platform {
    use windows::core::{BOOL, PWSTR};
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession,
        GlobalSystemMediaTransportControlsSessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus,
    };
    use windows::Win32::Foundation::{
        CloseHandle, HANDLE, HWND, LPARAM, RPC_E_CHANGED_MODE, S_FALSE, S_OK,
    };
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
        IsWindowVisible,
    };

    use super::{normalize_process_name, SmtcSessionInfo, SmtcStatus, WindowInfo};

    struct OwnedHandle(HANDLE);

    impl Drop for OwnedHandle {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }

    pub(super) fn enumerate_visible_windows() -> Vec<WindowInfo> {
        let mut collected: Vec<WindowInfo> = Vec::new();
        let lparam = LPARAM((&mut collected as *mut Vec<WindowInfo>) as isize);
        unsafe {
            let _ = EnumWindows(Some(enum_windows_proc), lparam);
        }
        collected
    }

    unsafe extern "system" fn enum_windows_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if !unsafe { IsWindowVisible(hwnd) }.as_bool() {
            return BOOL(1);
        }

        let len = unsafe { GetWindowTextLengthW(hwnd) };
        if len <= 0 {
            return BOOL(1);
        }

        let mut buf = vec![0u16; (len as usize) + 1];
        let copied = unsafe { GetWindowTextW(hwnd, &mut buf) };
        if copied <= 0 {
            return BOOL(1);
        }

        let copied_len = (copied as usize).min(buf.len());
        let title = String::from_utf16_lossy(&buf[..copied_len])
            .trim()
            .to_string();
        if title.is_empty() {
            return BOOL(1);
        }

        let mut pid: u32 = 0;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        if pid == 0 || pid == std::process::id() {
            return BOOL(1);
        }

        let Some(process_name) = query_process_basename(pid) else {
            return BOOL(1);
        };

        let out = unsafe { &mut *(lparam.0 as *mut Vec<WindowInfo>) };
        out.push(WindowInfo {
            title,
            process_name,
        });
        BOOL(1)
    }

    fn query_process_basename(pid: u32) -> Option<String> {
        let handle =
            unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
        let owned = OwnedHandle(handle);
        let mut buf = vec![0u16; 1024];
        let mut size = u32::try_from(buf.len()).ok()?;
        unsafe {
            QueryFullProcessImageNameW(
                owned.0,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut size,
            )
        }
        .ok()?;
        let full_len = (size as usize).min(buf.len());
        let full = String::from_utf16_lossy(&buf[..full_len]);
        let name = normalize_process_name(&full);
        if name.is_empty() {
            None
        } else {
            Some(name)
        }
    }

    pub(super) struct ComApartmentGuard {
        pub(super) should_uninitialize: bool,
    }

    impl ComApartmentGuard {
        pub(super) fn init_mta() -> Result<Self, windows::core::Error> {
            let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            if hr == S_OK || hr == S_FALSE {
                Ok(Self {
                    should_uninitialize: true,
                })
            } else if hr == RPC_E_CHANGED_MODE {
                Ok(Self {
                    should_uninitialize: false,
                })
            } else {
                Err(windows::core::Error::from_hresult(hr))
            }
        }
    }

    impl Drop for ComApartmentGuard {
        fn drop(&mut self) {
            if self.should_uninitialize {
                unsafe {
                    CoUninitialize();
                }
            }
        }
    }

    pub(super) fn query_smtc_sessions() -> Vec<SmtcSessionInfo> {
        let Ok(_com_guard) = ComApartmentGuard::init_mta() else {
            return Vec::new();
        };
        let Ok(op) = GlobalSystemMediaTransportControlsSessionManager::RequestAsync() else {
            return Vec::new();
        };
        let Ok(manager) = op.join() else {
            return Vec::new();
        };

        let current = manager.GetCurrentSession().ok();
        let mut results = Vec::new();

        if let Ok(sessions) = manager.GetSessions() {
            let count = sessions.Size().unwrap_or(0);
            for idx in 0..count {
                if let Ok(session) = sessions.GetAt(idx) {
                    results.push(read_smtc_session(&session, current.as_ref()));
                }
            }
        }

        if results.is_empty() {
            if let Some(ref cur) = current {
                results.push(read_smtc_session(cur, Some(cur)));
            }
        }

        results
    }

    fn read_smtc_session(
        session: &GlobalSystemMediaTransportControlsSession,
        current: Option<&GlobalSystemMediaTransportControlsSession>,
    ) -> SmtcSessionInfo {
        let app_id = session
            .SourceAppUserModelId()
            .map(|s| s.to_string_lossy())
            .unwrap_or_default();

        let status = session
            .GetPlaybackInfo()
            .and_then(|info| info.PlaybackStatus())
            .map(map_smtc_status)
            .unwrap_or(SmtcStatus::Other);

        let title = if matches!(status, SmtcStatus::Playing | SmtcStatus::Paused) {
            session
                .TryGetMediaPropertiesAsync()
                .and_then(|op| op.join())
                .map(|props| {
                    let main = props
                        .Title()
                        .map(|s| s.to_string_lossy().trim().to_string())
                        .unwrap_or_default();
                    if !main.is_empty() {
                        main
                    } else {
                        props
                            .Subtitle()
                            .map(|s| s.to_string_lossy().trim().to_string())
                            .unwrap_or_default()
                    }
                })
                .unwrap_or_default()
        } else {
            String::new()
        };

        let is_current = current.is_some_and(|cur| cur == session);

        SmtcSessionInfo {
            app_id,
            title,
            status,
            is_current,
        }
    }

    fn map_smtc_status(
        status: GlobalSystemMediaTransportControlsSessionPlaybackStatus,
    ) -> SmtcStatus {
        match status {
            GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing => SmtcStatus::Playing,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus::Paused => SmtcStatus::Paused,
            _ => SmtcStatus::Other,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn default_exts() -> Vec<String> {
        AppSettings::default().video_extensions
    }

    #[test]
    fn prioritizes_known_players_and_respects_blocklist_and_allowlist() {
        let windows = vec![
            WindowInfo {
                title: "VLC media player".into(),
                process_name: "vlc.exe".into(),
            },
            WindowInfo {
                title: "[SubsPlease] Sousou no Frieren - 06.mkv - Notepad".into(),
                process_name: "notepad.exe".into(),
            },
            WindowInfo {
                title: "[SubsPlease] Sousou no Frieren - 06 (1080p).mkv - MPC-HC".into(),
                process_name: "mpc-hc64.exe".into(),
            },
        ];

        // Idle VLC is skipped; known MPC-HC wins over generic notepad.exe with .mkv.
        let detected = select_active_media(&windows, &[], &[], &[], &default_exts()).unwrap();
        assert_eq!(detected.player_name, "MPC-HC");
        assert_eq!(
            detected.raw_title,
            "[SubsPlease] Sousou no Frieren - 06 (1080p).mkv - MPC-HC"
        );
        assert!(!detected.is_paused);

        // Blocking mpc-hc64.exe and notepad.exe suppresses both.
        let blocked = vec!["mpc-hc64.exe".to_string(), "notepad".to_string()];
        assert_eq!(
            select_active_media(&windows, &[], &[], &blocked, &default_exts()),
            None
        );

        // Custom allowlisted player without extension in title is accepted.
        let custom_windows = vec![WindowInfo {
            title: "Sousou no Frieren - 07".into(),
            process_name: "CustomPlayer.exe".into(),
        }];
        let allowed = vec!["customplayer".to_string()];
        let custom = select_active_media(&custom_windows, &[], &allowed, &[], &default_exts())
            .expect("allowlisted player should match");
        assert_eq!(custom.player_name, "customplayer");
        assert_eq!(custom.raw_title, "Sousou no Frieren - 07");
    }

    #[test]
    fn correlates_smtc_pause_and_windows_11_media_player_title() {
        let windows = vec![WindowInfo {
            title: "Media Player".into(),
            process_name: "microsoft.media.player.exe".into(),
        }];
        let smtc = vec![
            SmtcSessionInfo {
                app_id: "Spotify.exe".into(),
                title: "Some Song".into(),
                status: SmtcStatus::Playing,
                is_current: false,
            },
            SmtcSessionInfo {
                app_id: "Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic".into(),
                title: "[SubsPlease] Sousou no Frieren - 08.mkv".into(),
                status: SmtcStatus::Paused,
                is_current: true,
            },
        ];

        let detected = select_active_media(&windows, &smtc, &[], &[], &default_exts()).unwrap();
        assert_eq!(detected.player_name, "Media Player");
        assert_eq!(
            detected.raw_title,
            "[SubsPlease] Sousou no Frieren - 08.mkv"
        );
        assert!(detected.is_paused);

        // Unrelated paused SMTC session (Spotify) must NOT pause MPC-HC.
        let mpc_windows = vec![WindowInfo {
            title: "[SubsPlease] Sousou no Frieren - 06.mkv - MPC-HC".into(),
            process_name: "mpc-hc64.exe".into(),
        }];
        let spotify_paused = vec![SmtcSessionInfo {
            app_id: "Spotify.exe".into(),
            title: "Paused Track".into(),
            status: SmtcStatus::Paused,
            is_current: true,
        }];
        let mpc =
            select_active_media(&mpc_windows, &spotify_paused, &[], &[], &default_exts()).unwrap();
        assert_eq!(mpc.player_name, "MPC-HC");
        assert!(!mpc.is_paused);
    }

    #[test]
    fn handles_video_extension_fallback_and_browser_smtc() {
        let ext_window = vec![WindowInfo {
            title: "[Judas] Mob Psycho 100 II - 03.mkv - UnknownPlayer".into(),
            process_name: "unknownplayer.exe".into(),
        }];
        let ext_detected =
            select_active_media(&ext_window, &[], &[], &[], &["mkv".into()]).unwrap();
        assert_eq!(ext_detected.player_name, "unknownplayer");
        assert_eq!(
            ext_detected.raw_title,
            "[Judas] Mob Psycho 100 II - 03.mkv - UnknownPlayer"
        );

        // Unselected browser and music SMTC sessions must be ignored by default.
        let browser_and_music_smtc = vec![
            SmtcSessionInfo {
                app_id: "Chrome".into(),
                title: "Sousou no Frieren Episode 09".into(),
                status: SmtcStatus::Playing,
                is_current: true,
            },
            SmtcSessionInfo {
                app_id: "AppleInc.AppleMusicWin_nzyj5cx40ttqa!App".into(),
                title: "Some Track".into(),
                status: SmtcStatus::Playing,
                is_current: false,
            },
            SmtcSessionInfo {
                app_id: "Spotify.exe".into(),
                title: "Another Song".into(),
                status: SmtcStatus::Playing,
                is_current: false,
            },
        ];
        assert_eq!(
            select_active_media(&[], &browser_and_music_smtc, &[], &[], &default_exts()),
            None
        );

        // Even a browser window title containing a video extension is ignored unless opted in.
        let youtube_mp4_window = vec![WindowInfo {
            title: "My Test Video.mp4 - YouTube - Google Chrome".into(),
            process_name: "chrome.exe".into(),
        }];
        assert_eq!(
            select_active_media(
                &youtube_mp4_window,
                &browser_and_music_smtc,
                &[],
                &[],
                &default_exts()
            ),
            None
        );

        // Opting Chrome in via allowed_players enables browser SMTC detection.
        let chrome_allowed = vec!["chrome.exe".to_string()];
        let browser_detected = select_active_media(
            &[WindowInfo {
                title: "Inbox - Gmail - Google Chrome".into(),
                process_name: "chrome.exe".into(),
            }],
            &browser_and_music_smtc,
            &chrome_allowed,
            &[],
            &default_exts(),
        )
        .expect("opted-in Chrome SMTC should match");
        assert_eq!(browser_detected.player_name, "Chrome");
        assert_eq!(browser_detected.raw_title, "Sousou no Frieren Episode 09");
        assert!(!browser_detected.is_paused);

        // Opted-in Chrome with NO active SMTC and no video extension must NOT scan random tab titles.
        assert_eq!(
            select_active_media(
                &[WindowInfo {
                    title: "Inbox - Gmail - Google Chrome".into(),
                    process_name: "chrome.exe".into(),
                }],
                &[],
                &chrome_allowed,
                &[],
                &default_exts(),
            ),
            None
        );

        // Blocking chrome.exe overrides allowed_players and suppresses detection.
        assert_eq!(
            select_active_media(
                &[],
                &browser_and_music_smtc,
                &chrome_allowed,
                &["chrome.exe".into()],
                &default_exts()
            ),
            None
        );
    }

    #[test]
    fn recognizes_expanded_known_video_players_and_skips_smtc_when_none_open() {
        let idle_desktop = vec![
            WindowInfo {
                title: "Lo-fi Beats - YouTube - Google Chrome".into(),
                process_name: "chrome.exe".into(),
            },
            WindowInfo {
                title: "Apple Music".into(),
                process_name: "AppleMusic.exe".into(),
            },
            WindowInfo {
                title: "notes.txt - Notepad".into(),
                process_name: "notepad.exe".into(),
            },
        ];
        assert!(!should_query_smtc(
            &idle_desktop,
            &[],
            &[],
            &default_exts()
        ));

        // Opting Chrome in enables SMTC polling when Chrome is open.
        assert!(should_query_smtc(
            &idle_desktop,
            &["chrome.exe".into()],
            &[],
            &default_exts()
        ));

        // Known video player triggers SMTC check (unless blocked).
        let mpvnet_win = vec![WindowInfo {
            title: "[SubsPlease] Sousou no Frieren - 10.mkv - mpv.net".into(),
            process_name: "mpvnet.exe".into(),
        }];
        assert!(should_query_smtc(&mpvnet_win, &[], &[], &default_exts()));
        assert!(!should_query_smtc(
            &mpvnet_win,
            &[],
            &["mpvnet.exe".into()],
            &default_exts()
        ));

        let detected = select_active_media(&mpvnet_win, &[], &[], &[], &default_exts()).unwrap();
        assert_eq!(detected.player_name, "mpv.net");
    }

    #[tokio::test]
    async fn windows_detector_smoke_test_does_not_panic() {
        let detector = WindowsMediaDetector::default();
        let _ = detector.detect_active().await;
    }

    #[test]
    fn contains_token_handles_multibyte_utf8_without_panicking() {
        assert!(!contains_token("aアニメb", "アニメ"));
        assert!(contains_token("aアニメ アニメ", "アニメ"));
        assert!(!contains_token("xé1", "é"));
        assert!(contains_token("アニメ.exe", "アニメ"));

        let smtc = vec![SmtcSessionInfo {
            app_id: "xアニメ_player".into(),
            title: "Sousou no Frieren - 01".into(),
            status: SmtcStatus::Playing,
            is_current: true,
        }];
        assert_eq!(
            select_active_media(
                &[],
                &smtc,
                &["xアニメ_player".to_string()],
                &["アニメ.exe".to_string()],
                &default_exts()
            )
            .map(|m| m.raw_title),
            Some("Sousou no Frieren - 01".to_string())
        );
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn com_apartment_guard_handles_mta_reentry_and_sta_changed_mode() {
        use windows::Win32::System::Com::{
            CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED,
        };

        std::thread::spawn(|| {
            let first = platform::ComApartmentGuard::init_mta().unwrap();
            assert!(first.should_uninitialize);
            let second = platform::ComApartmentGuard::init_mta().unwrap();
            assert!(second.should_uninitialize);
            drop(second);
            drop(first);
        })
        .join()
        .unwrap();

        std::thread::spawn(|| {
            let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
            let guard = platform::ComApartmentGuard::init_mta().unwrap();
            assert!(!guard.should_uninitialize);
            drop(guard);
            if hr.is_ok() {
                unsafe { CoUninitialize() };
            }
        })
        .join()
        .unwrap();
    }
}
