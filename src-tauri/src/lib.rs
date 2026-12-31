pub mod commands;
pub mod db;
pub mod jump_list;
pub mod library;
pub mod media_cache;
pub mod models;
pub mod recognition;
pub mod recommendations;
pub mod sync;
pub mod torrents;

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WindowEvent};

use crate::commands::{
    AnimeListUpdatedPayload, AppState, EVENT_ANIME_LIST_UPDATED, EVENT_PLAYBACK_STATE_CHANGED,
    EVENT_SETTINGS_UPDATED, EVENT_UNMATCHED_PLAYBACK_CHANGED,
};
use crate::models::{AnimeStatus, PlaybackState, UnmatchedPlayback};
use crate::recognition::windows::WindowsMediaDetector;
use crate::recognition::{MediaDetector, TrackerAction};

const PLAYBACK_POLL_INTERVAL: Duration = Duration::from_secs(3);
const PENDING_SYNC_RETRY_INTERVAL: Duration = Duration::from_secs(60);
const PENDING_UPDATE_FOCUS_FILE: &str = "pending-update-focus";
const PENDING_UPDATE_FOCUS_MAX_AGE_SECS: i64 = 600;
const PENDING_WHATS_NEW_FILE: &str = "pending-whats-new.json";
const PENDING_WHATS_NEW_MAX_AGE_SECS: i64 = 7 * 24 * 60 * 60;
const WINDOW_STATE_FILE: &str = "window-state.json";
const MIN_WINDOW_WIDTH: u32 = 960;
const MIN_WINDOW_HEIGHT: u32 = 640;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WindowGeometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MonitorRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

struct WindowGeometryTracker {
    path: PathBuf,
    inner: Mutex<WindowGeometryTrackerInner>,
}

struct WindowGeometryTrackerInner {
    last_geometry: Option<WindowGeometry>,
    last_saved: Option<Instant>,
}

impl WindowGeometryTracker {
    fn new(data_root: &Path, initial: Option<WindowGeometry>) -> Self {
        Self {
            path: data_root.join(WINDOW_STATE_FILE),
            inner: Mutex::new(WindowGeometryTrackerInner {
                last_geometry: initial,
                last_saved: None,
            }),
        }
    }

    fn record(&self, window: &tauri::Window, force_flush: bool) {
        if window.is_minimized().unwrap_or(false) {
            return;
        }
        let maximized = window.is_maximized().unwrap_or(false);
        let Ok(mut guard) = self.inner.lock() else {
            return;
        };

        if maximized {
            if let Some(prev) = guard.last_geometry.as_mut() {
                prev.maximized = true;
            } else if let (Ok(pos), Ok(size)) = (window.outer_position(), window.inner_size()) {
                if size.width >= 400 && size.height >= 300 {
                    guard.last_geometry = Some(WindowGeometry {
                        x: pos.x,
                        y: pos.y,
                        width: size.width,
                        height: size.height,
                        maximized: true,
                    });
                }
            }
        } else if let (Ok(pos), Ok(size)) = (window.outer_position(), window.inner_size()) {
            if size.width >= 400 && size.height >= 300 {
                guard.last_geometry = Some(WindowGeometry {
                    x: pos.x,
                    y: pos.y,
                    width: size.width,
                    height: size.height,
                    maximized: false,
                });
            }
        }

        let should_flush = force_flush
            || guard
                .last_saved
                .map(|t| t.elapsed() >= Duration::from_millis(500))
                .unwrap_or(true);
        if should_flush {
            if let Some(ref geo) = guard.last_geometry {
                if save_window_geometry(&self.path, geo).is_ok() {
                    guard.last_saved = Some(Instant::now());
                }
            }
        }
    }
}

pub fn load_window_geometry(path: &Path) -> Option<WindowGeometry> {
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str::<WindowGeometry>(&raw).ok()
}

pub fn save_window_geometry(path: &Path, geo: &WindowGeometry) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(geo).unwrap_or_default();
    std::fs::write(path, json)
}

pub fn clamp_window_geometry(
    saved: &WindowGeometry,
    monitors: &[MonitorRect],
) -> WindowGeometry {
    if monitors.is_empty() {
        return WindowGeometry {
            x: saved.x,
            y: saved.y,
            width: saved.width.max(MIN_WINDOW_WIDTH),
            height: saved.height.max(MIN_WINDOW_HEIGHT),
            maximized: saved.maximized,
        };
    }

    let saved_x1 = saved.x as i64;
    let saved_y1 = saved.y as i64;
    let saved_x2 = saved_x1 + (saved.width.max(1) as i64);
    let saved_y2 = saved_y1 + (saved.height.max(1) as i64);

    let mut best_monitor = monitors[0];
    let mut best_overlap: i64 = 0;

    for &mon in monitors {
        let mx1 = mon.x as i64;
        let my1 = mon.y as i64;
        let mx2 = mx1 + (mon.width as i64);
        let my2 = my1 + (mon.height as i64);

        let ox = (saved_x2.min(mx2) - saved_x1.max(mx1)).max(0);
        let oy = (saved_y2.min(my2) - saved_y1.max(my1)).max(0);
        let area = ox * oy;
        if area > best_overlap {
            best_overlap = area;
            best_monitor = mon;
        }
    }

    let min_w = MIN_WINDOW_WIDTH.min(best_monitor.width.max(1));
    let min_h = MIN_WINDOW_HEIGHT.min(best_monitor.height.max(1));
    let width = saved.width.clamp(min_w, best_monitor.width.max(1));
    let height = saved.height.clamp(min_h, best_monitor.height.max(1));

    let max_x = best_monitor
        .x
        .saturating_add(best_monitor.width.saturating_sub(width) as i32);
    let max_y = best_monitor
        .y
        .saturating_add(best_monitor.height.saturating_sub(height) as i32);

    let x = saved.x.clamp(best_monitor.x, max_x.max(best_monitor.x));
    let y = saved.y.clamp(best_monitor.y, max_y.max(best_monitor.y));

    WindowGeometry {
        x,
        y,
        width,
        height,
        maximized: saved.maximized,
    }
}

fn restore_main_window_geometry(app: &AppHandle, saved: Option<&WindowGeometry>) {
    let Some(saved) = saved else {
        return;
    };
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let monitors: Vec<MonitorRect> = window
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .map(|m| MonitorRect {
            x: m.position().x,
            y: m.position().y,
            width: m.size().width,
            height: m.size().height,
        })
        .collect();

    let clamped = clamp_window_geometry(saved, &monitors);
    let _ = window.set_size(PhysicalSize::new(clamped.width, clamped.height));
    let _ = window.set_position(PhysicalPosition::new(clamped.x, clamped.y));
    if clamped.maximized {
        let _ = window.maximize();
    }
}
#[cfg(target_os = "windows")]
const SINGLE_INSTANCE_PIPE_NAME: &str = r"\\.\pipe\com.beryl.desktop.single_instance";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let app_handle = app.handle();
            if !acquire_single_instance(app_handle) {
                app_handle.exit(0);
                return Ok(());
            }

            let data_root = resolve_data_root(app_handle)?;
            std::fs::create_dir_all(&data_root)?;
            commands::register_windows_aumid(&data_root);
            let db_path = data_root.join("data.db");
            let cache_dir = data_root.join("cache").join("images");
            std::fs::create_dir_all(&cache_dir)?;

            let _ = app.asset_protocol_scope().allow_directory(&cache_dir, true);

            let db = db::Database::open(&db_path)?;
            let media_cache = media_cache::MediaCache::new(cache_dir, 6);
            let relations = recognition::relations::RelationTable::bundled();
            let token_store = sync::TokenStore::with_dir(data_root.join("tokens"));
            let state = AppState::with_token_store(db, media_cache, relations, token_store);

            app.manage(state.clone());

            let saved_geometry = load_window_geometry(&data_root.join(WINDOW_STATE_FILE));
            restore_main_window_geometry(app_handle, saved_geometry.as_ref());
            app.manage(WindowGeometryTracker::new(&data_root, saved_geometry));

            if let Err(err) = commands::configure_library_watcher(app_handle, &state) {
                eprintln!("failed to start initial library watcher: {err}");
            }

            setup_tray(app_handle, &state)?;

            let initial_settings = state.db.load_settings().unwrap_or_default();
            let _ = commands::refresh_windows_startup_if_enabled(&initial_settings);
            let startup_args: Vec<String> = std::env::args().collect();
            let pending_update_focus =
                consume_pending_update_focus_marker(&data_root, chrono::Utc::now().timestamp());
            if let Some((anime_id, episode)) = jump_list::parse_play_episode_arg(&startup_args) {
                let db_for_play = state.db.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    if let Err(err) = jump_list::play_episode_by_id(&db_for_play, anime_id, episode)
                    {
                        eprintln!("jump list play failed: {err}");
                    }
                });
            }
            if should_show_window_on_startup(
                initial_settings.start_minimized,
                &startup_args,
                pending_update_focus,
            ) {
                show_main_window(app_handle);
            }

            jump_list::refresh_jump_list_async(state.db.clone());
            spawn_playback_poller(app_handle.clone(), state.clone());
            spawn_pending_sync_retry_loop(app_handle.clone(), state.clone());
            spawn_startup_tasks(app_handle.clone(), state);

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                match event {
                    WindowEvent::Resized(_) | WindowEvent::Moved(_) => {
                        if let Some(tracker) = window.try_state::<WindowGeometryTracker>() {
                            tracker.record(window, false);
                        }
                    }
                    WindowEvent::CloseRequested { api, .. } => {
                        if let Some(tracker) = window.try_state::<WindowGeometryTracker>() {
                            tracker.record(window, true);
                        }
                        let minimize_to_tray = window
                            .state::<AppState>()
                            .db
                            .load_settings()
                            .map(|s| s.minimize_to_tray)
                            .unwrap_or(true);
                        if minimize_to_tray {
                            api.prevent_close();
                            let _ = window.hide();
                        }
                    }
                    WindowEvent::Destroyed => {
                        if let Some(tracker) = window.try_state::<WindowGeometryTracker>() {
                            tracker.record(window, true);
                        }
                    }
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_anime_list,
            commands::get_anime_detail,
            commands::resolve_anime_banner,
            commands::update_anime_entry,
            commands::add_anime_to_list,
            commands::delete_anime_entry,
            commands::open_anime_folder,
            commands::get_related_titles,
            commands::get_anime_characters,
            commands::audit_missing_sequels,
            commands::resolve_catalog_synopsis,
            commands::set_anime_override,
            commands::create_and_assign_anime_folder,
            commands::play_local_episode,
            commands::get_playback_state,
            commands::commit_playback_now,
            commands::dismiss_playback,
            commands::get_unmatched_playback,
            commands::dismiss_unmatched_playback,
            commands::manual_match_playback,
            commands::rescan_library,
            commands::sync_now,
            commands::get_pending_sync_count,
            commands::start_mal_auth,
            commands::import_public_mal_profile,
            commands::get_anilist_auth_url,
            commands::save_anilist_token,
            commands::login_kitsu,
            commands::logout_service,
            commands::get_auth_status,
            commands::search_catalog,
            commands::fetch_season,
            commands::discover_catalog,
            commands::fetch_top_anime,
            commands::get_recommendations_for_user,
            commands::get_similar_anime,
            commands::search_nyaa,
            commands::search_nyaa_paged,
            commands::handoff_torrent,
            commands::get_qbittorrent_downloads,
            commands::get_qbittorrent_torrent_files,
            commands::control_qbittorrent_torrent,
            commands::get_history,
            commands::get_entity_history,
            commands::get_statistics,
            commands::get_manga_statistics,
            commands::get_settings,
            commands::save_settings,
            commands::get_cached_image,
            commands::get_cache_stats,
            commands::clear_image_cache,
            commands::export_local_backup,
            commands::get_manga_list,
            commands::update_manga_entry,
            commands::add_manga_to_list,
            commands::delete_manga_entry,
            commands::search_manga_catalog,
            commands::sync_manga_now,
            commands::import_public_mal_manga_profile,
            commands::fetch_torrent_detail,
            commands::open_external_url,
            commands::send_recognition_notification,
            commands::get_app_version,
            commands::check_for_updates,
            commands::install_update,
            commands::get_pending_whats_new,
            commands::dismiss_pending_whats_new,
            commands::resolve_anime_synopsis,
            commands::resolve_manga_synopsis,
            commands::discover_manga_catalog,
            commands::fetch_top_manga,
            commands::get_manga_recommendations_for_user,
            commands::get_similar_manga,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

pub fn resolve_portable_data_dir(exe_dir: &std::path::Path) -> Option<PathBuf> {
    let portable_data = exe_dir.join("data");
    if portable_data.is_dir() || exe_dir.join("portable.txt").is_file() {
        return Some(portable_data);
    }
    None
}

pub fn is_running_portable() -> bool {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(resolve_portable_data_dir))
        .flatten()
        .is_some()
}

pub(crate) fn write_pending_update_focus_marker(data_root: &std::path::Path) -> std::io::Result<()> {
    write_pending_update_focus_marker_at(data_root, chrono::Utc::now().timestamp())
}

fn write_pending_update_focus_marker_at(
    data_root: &std::path::Path,
    now_secs: i64,
) -> std::io::Result<()> {
    std::fs::create_dir_all(data_root)?;
    std::fs::write(
        data_root.join(PENDING_UPDATE_FOCUS_FILE),
        now_secs.to_string(),
    )
}

pub(crate) fn consume_pending_update_focus_marker(
    data_root: &std::path::Path,
    now_secs: i64,
) -> bool {
    let marker_path = data_root.join(PENDING_UPDATE_FOCUS_FILE);
    let Ok(raw) = std::fs::read_to_string(&marker_path) else {
        return false;
    };
    let _ = std::fs::remove_file(&marker_path);
    raw.trim()
        .parse::<i64>()
        .ok()
        .is_some_and(|ts| now_secs.saturating_sub(ts) <= PENDING_UPDATE_FOCUS_MAX_AGE_SECS)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PendingWhatsNewMarker {
    pub previous_version: String,
    pub created_at: i64,
}

pub(crate) fn write_pending_whats_new_marker(
    data_root: &std::path::Path,
    previous_version: &str,
) -> std::io::Result<()> {
    write_pending_whats_new_marker_at(data_root, previous_version, chrono::Utc::now().timestamp())
}

fn write_pending_whats_new_marker_at(
    data_root: &std::path::Path,
    previous_version: &str,
    now_secs: i64,
) -> std::io::Result<()> {
    std::fs::create_dir_all(data_root)?;
    let marker = PendingWhatsNewMarker {
        previous_version: previous_version.trim().to_string(),
        created_at: now_secs,
    };
    let serialized = serde_json::to_string(&marker)
        .map_err(|err| std::io::Error::new(std::io::ErrorKind::InvalidData, err))?;
    std::fs::write(data_root.join(PENDING_WHATS_NEW_FILE), serialized)
}

pub(crate) fn read_pending_whats_new_marker(
    data_root: &std::path::Path,
    current_version: &str,
    now_secs: i64,
) -> Option<PendingWhatsNewMarker> {
    let marker_path = data_root.join(PENDING_WHATS_NEW_FILE);
    let Ok(raw) = std::fs::read_to_string(&marker_path) else {
        return None;
    };
    let Ok(marker) = serde_json::from_str::<PendingWhatsNewMarker>(&raw) else {
        let _ = std::fs::remove_file(&marker_path);
        return None;
    };
    if now_secs.saturating_sub(marker.created_at) > PENDING_WHATS_NEW_MAX_AGE_SECS {
        let _ = std::fs::remove_file(&marker_path);
        return None;
    }
    if marker
        .previous_version
        .trim()
        .trim_start_matches(['v', 'V'])
        .eq_ignore_ascii_case(current_version.trim().trim_start_matches(['v', 'V']))
    {
        let _ = std::fs::remove_file(&marker_path);
        return None;
    }
    Some(marker)
}

pub(crate) fn clear_pending_whats_new_marker(data_root: &std::path::Path) {
    let _ = std::fs::remove_file(data_root.join(PENDING_WHATS_NEW_FILE));
}

/// Determines whether the main window should be shown on startup.
/// Manual launches (`beryl.exe` without `--minimized`) and post-update relaunches
/// always open on screen. Windows autostart launches with `--minimized` when
/// "Start minimized to system tray" is enabled, keeping the window hidden in tray.
pub(crate) fn should_show_window_on_startup(
    _start_minimized: bool,
    args: &[String],
    pending_update_focus: bool,
) -> bool {
    if jump_list::parse_play_episode_arg(args).is_some() {
        return false;
    }
    if pending_update_focus || args.iter().any(|arg| arg == "--focus") {
        return true;
    }
    !args.iter().any(|arg| arg == "--minimized")
}

fn acquire_single_instance(app: &AppHandle) -> bool {
    #[cfg(target_os = "windows")]
    {
        let app_handle = app.clone();
        let rt_handle = tauri::async_runtime::handle();
        let _guard = rt_handle.inner().enter();
        acquire_single_instance_on_pipe(SINGLE_INSTANCE_PIPE_NAME, move |payload| {
            if let Some((anime_id, episode)) = jump_list::parse_pipe_play_episode_payload(&payload)
            {
                if let Some(state) = app_handle.try_state::<AppState>() {
                    let db = state.db.clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        if let Err(err) = jump_list::play_episode_by_id(&db, anime_id, episode) {
                            eprintln!("jump list play failed: {err}");
                        }
                    });
                }
            } else {
                show_main_window(&app_handle);
            }
        })
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        true
    }
}

#[cfg(target_os = "windows")]
fn acquire_single_instance_on_pipe<F>(pipe_name: &str, on_message: F) -> bool
where
    F: Fn(String) + Send + Sync + 'static,
{
    use std::io::Write;
    use tokio::io::AsyncReadExt;
    use tokio::net::windows::named_pipe::ServerOptions;
    use windows::Win32::UI::WindowsAndMessaging::{AllowSetForegroundWindow, ASFW_ANY};

    match ServerOptions::new()
        .first_pipe_instance(true)
        .create(pipe_name)
    {
        Ok(mut server) => {
            let owned_pipe_name = pipe_name.to_string();
            tokio::spawn(async move {
                loop {
                    if server.connect().await.is_err() {
                        break;
                    }
                    // Create the replacement pipe instance BEFORE dropping the connected one
                    // so there is never an unprotected gap where a second instance could win.
                    let next = ServerOptions::new().create(&owned_pipe_name);
                    let mut buf = [0u8; 256];
                    let payload = match tokio::time::timeout(
                        Duration::from_millis(250),
                        server.read(&mut buf),
                    )
                    .await
                    {
                        Ok(Ok(n)) if n > 0 => String::from_utf8_lossy(&buf[..n]).into_owned(),
                        _ => String::from("ACTIVATE"),
                    };
                    on_message(payload);
                    match next {
                        Ok(next_server) => server = next_server,
                        Err(_) => break,
                    }
                }
            });
            true
        }
        Err(_) => {
            let args: Vec<String> = std::env::args().collect();
            let outbound = if let Some((anime_id, episode)) =
                jump_list::parse_play_episode_arg(&args)
            {
                jump_list::format_pipe_play_episode_payload(anime_id, episode)
            } else {
                unsafe {
                    let _ = AllowSetForegroundWindow(ASFW_ANY);
                }
                "ACTIVATE".to_string()
            };
            for _ in 0..10 {
                if let Ok(mut client) = std::fs::OpenOptions::new().write(true).open(pipe_name) {
                    let _ = client.write_all(outbound.as_bytes());
                    let _ = client.flush();
                    break;
                }
                std::thread::sleep(Duration::from_millis(30));
            }
            false
        }
    }
}

pub(crate) fn resolve_data_root(app: &AppHandle) -> anyhow::Result<PathBuf> {
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            if let Some(portable_dir) = resolve_portable_data_dir(exe_dir) {
                return Ok(portable_dir);
            }
        }
    }

    let base = if let Ok(local_data) = app.path().local_data_dir() {
        Some(local_data)
    } else if let Some(env_local) = std::env::var_os("LOCALAPPDATA") {
        if !env_local.is_empty() {
            Some(PathBuf::from(env_local))
        } else {
            None
        }
    } else {
        None
    };

    if let Some(local_base) = base {
        let beryl_dir = local_base.join("Beryl");
        let legacy_dir = local_base.join("AnimeTracker");
        if !beryl_dir.exists() && legacy_dir.exists() {
            if std::fs::rename(&legacy_dir, &beryl_dir).is_ok() {
                return Ok(beryl_dir);
            }
            return Ok(legacy_dir);
        }
        return Ok(beryl_dir);
    }
    Ok(app.path().app_local_data_dir()?)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TrayPlayNextTarget {
    pub anime_id: i64,
    pub title: String,
    pub episode: u32,
    pub file_path: String,
}

pub(crate) fn truncate_tray_title(title: &str, max_chars: usize) -> String {
    let count = title.chars().count();
    if count <= max_chars {
        title.to_string()
    } else {
        let clipped: String = title.chars().take(max_chars.saturating_sub(1)).collect();
        format!("{}…", clipped.trim_end())
    }
}

pub(crate) fn resolve_tray_play_next(db: &db::Database) -> Option<TrayPlayNextTarget> {
    let settings = db.load_settings().ok()?;
    let watching = db
        .list_anime(settings.active_service, Some(AnimeStatus::Watching))
        .ok()?;
    for entry in watching {
        let next_ep = entry.episodes_watched.saturating_add(1);
        if let Some(total) = entry.episodes_total {
            if total > 0 && next_ep > total {
                continue;
            }
        }
        let Ok(files) = db.list_local_episodes(entry.id) else {
            continue;
        };
        if let Some(file) = files.into_iter().find(|f| f.episode_number == next_ep) {
            return Some(TrayPlayNextTarget {
                anime_id: entry.id,
                title: entry.title,
                episode: next_ep,
                file_path: file.file_path,
            });
        }
    }
    None
}

fn build_tray_menu(app: &AppHandle, state: &AppState) -> tauri::Result<Menu<tauri::Wry>> {
    let recognition_enabled = state
        .db
        .load_settings()
        .map(|s| s.recognition_enabled)
        .unwrap_or(true);
    let play_next = resolve_tray_play_next(&state.db);

    let show_item = MenuItem::with_id(app, "tray_show", "Show", true, None::<&str>)?;
    let play_next_item = match play_next {
        Some(target) => {
            let label = format!(
                "Play next: {} Ep {}",
                truncate_tray_title(&target.title, 28),
                target.episode
            );
            MenuItem::with_id(app, "tray_play_next", label, true, None::<&str>)?
        }
        None => MenuItem::with_id(
            app,
            "tray_play_next",
            "Play next: No local episode ready",
            false,
            None::<&str>,
        )?,
    };
    let detection_label = if recognition_enabled {
        "Pause Detection"
    } else {
        "Resume Detection"
    };
    let detection_item = MenuItem::with_id(
        app,
        "tray_toggle_detection",
        detection_label,
        true,
        None::<&str>,
    )?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sync_item = MenuItem::with_id(app, "tray_sync", "Sync Now", true, None::<&str>)?;
    let rescan_item = MenuItem::with_id(app, "tray_rescan", "Rescan Library", true, None::<&str>)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "tray_quit", "Quit", true, None::<&str>)?;

    Menu::with_items(
        app,
        &[
            &show_item,
            &play_next_item,
            &detection_item,
            &sep1,
            &sync_item,
            &rescan_item,
            &sep2,
            &quit_item,
        ],
    )
}

pub(crate) fn refresh_tray_menu(app: &AppHandle, state: &AppState) {
    let Some(tray) = app.tray_by_id("main-tray") else {
        return;
    };
    if let Ok(menu) = build_tray_menu(app, state) {
        let _ = tray.set_menu(Some(menu));
    }
}

fn setup_tray(app: &AppHandle, state: &AppState) -> tauri::Result<()> {
    let menu = build_tray_menu(app, state)?;

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("Beryl")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray_show" => show_main_window(app),
            "tray_play_next" => {
                let state = app.state::<AppState>().inner().clone();
                tauri::async_runtime::spawn(async move {
                    if let Some(target) = resolve_tray_play_next(&state.db) {
                        if let Ok(validated) =
                            commands::validate_local_episode_path(&state.db, &target.file_path)
                        {
                            let _ = tokio::task::spawn_blocking(move || {
                                tauri_plugin_opener::open_path(&validated, None::<&str>)
                            })
                            .await;
                        }
                    }
                });
            }
            "tray_toggle_detection" => {
                let app_handle = app.clone();
                let state = app.state::<AppState>().inner().clone();
                if let Ok(mut settings) = state.db.load_settings() {
                    settings.recognition_enabled = !settings.recognition_enabled;
                    if state.db.save_settings(&settings).is_ok() {
                        if !settings.recognition_enabled {
                            if let Ok(mut tracker) = state.tracker.lock() {
                                let had_active = tracker.current_state().is_some();
                                tracker.clear_all();
                                if had_active {
                                    let _ = app_handle.emit(
                                        EVENT_PLAYBACK_STATE_CHANGED,
                                        Option::<PlaybackState>::None,
                                    );
                                }
                            }
                        }
                        let _ = app_handle.emit(EVENT_SETTINGS_UPDATED, &settings);
                        refresh_tray_menu(&app_handle, &state);
                    }
                }
            }
            "tray_sync" => {
                let app_handle = app.clone();
                let state = app.state::<AppState>().inner().clone();
                tauri::async_runtime::spawn(async move {
                    let _ = commands::run_sync_with_events(&app_handle, &state).await;
                });
            }
            "tray_rescan" => {
                let app_handle = app.clone();
                let state = app.state::<AppState>().inner().clone();
                tauri::async_runtime::spawn(async move {
                    let _ = commands::run_library_scan_with_events(&app_handle, &state).await;
                });
            }
            "tray_quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            }
            | TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app)?;
    Ok(())
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn spawn_playback_poller(app: AppHandle, state: AppState) {
    tauri::async_runtime::spawn(async move {
        let start = Instant::now();
        let mut interval = tokio::time::interval(PLAYBACK_POLL_INTERVAL);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut last_emitted_unmatched: Option<UnmatchedPlayback> = None;

        loop {
            interval.tick().await;

            let Ok(settings) = state.db.load_settings() else {
                continue;
            };
            let detected = if settings.recognition_enabled {
                let detector = WindowsMediaDetector::from_settings(&settings);
                detector.detect_active().await
            } else {
                None
            };

            let now_secs = start.elapsed().as_secs();
            let (action, current_unmatched) = {
                let Ok(mut tracker) = state.tracker.lock() else {
                    continue;
                };
                let act = tracker.tick(detected, now_secs, &state.db, &state.relations);
                let unmatched = tracker.current_unmatched();
                (act, unmatched)
            };

            if current_unmatched != last_emitted_unmatched {
                last_emitted_unmatched = current_unmatched.clone();
                let _ = app.emit(EVENT_UNMATCHED_PLAYBACK_CHANGED, current_unmatched.as_ref());
            }

            match action {
                TrackerAction::None => {}
                TrackerAction::Updated(pb) => {
                    let _ = app.emit(EVENT_PLAYBACK_STATE_CHANGED, Some(&pb));
                }
                TrackerAction::Committed(pb) => {
                    let _ = app.emit(EVENT_PLAYBACK_STATE_CHANGED, Some(&pb));
                    if !pb.is_rewatch {
                        let _ = app.emit(
                            EVENT_ANIME_LIST_UPDATED,
                            &AnimeListUpdatedPayload {
                                service: settings.active_service,
                                reason: "playback_committed".to_string(),
                            },
                        );
                        refresh_tray_menu(&app, &state);
                        commands::spawn_background_push_sync(&app, &state, settings.active_service);
                    }
                }
                TrackerAction::Cleared => {
                    let _ = app.emit(EVENT_PLAYBACK_STATE_CHANGED, Option::<PlaybackState>::None);
                }
            }
        }
    });
}

fn spawn_pending_sync_retry_loop(app: AppHandle, state: AppState) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(PENDING_SYNC_RETRY_INTERVAL);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        // Skip immediate tick; startup tasks handle initial sync/flush.
        interval.tick().await;

        loop {
            interval.tick().await;
            let Ok(settings) = state.db.load_settings() else {
                continue;
            };
            if commands::has_pending_sync_ops(&state.db, settings.active_service) {
                commands::spawn_background_push_sync(&app, &state, settings.active_service);
            }
        }
    });
}

fn spawn_startup_tasks(app: AppHandle, state: AppState) {
    tauri::async_runtime::spawn(async move {
        let Ok(settings) = state.db.load_settings() else {
            return;
        };

        if settings.auto_sync_on_startup
            && commands::has_service_credentials(&state.token_store, settings.active_service)
        {
            let _ = commands::run_sync_with_events(&app, &state).await;
        } else if commands::has_pending_sync_ops(&state.db, settings.active_service) {
            commands::spawn_background_push_sync(&app, &state, settings.active_service);
        }

        if settings.live_watch_enabled || !settings.library_folders.is_empty() {
            let _ = commands::run_library_scan_with_events(&app, &state).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_portable_data_dir_triggers_on_data_folder_or_marker_file() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(resolve_portable_data_dir(dir.path()), None);

        std::fs::write(dir.path().join("portable.txt"), "portable").unwrap();
        assert_eq!(
            resolve_portable_data_dir(dir.path()),
            Some(dir.path().join("data"))
        );

        std::fs::remove_file(dir.path().join("portable.txt")).unwrap();
        assert_eq!(resolve_portable_data_dir(dir.path()), None);

        std::fs::create_dir(dir.path().join("data")).unwrap();
        assert_eq!(
            resolve_portable_data_dir(dir.path()),
            Some(dir.path().join("data"))
        );
    }

    #[test]
    fn pending_update_focus_marker_is_one_shot_and_expires() {
        let dir = tempfile::tempdir().unwrap();
        let now = 1_800_000_000i64;

        assert!(!consume_pending_update_focus_marker(dir.path(), now));

        write_pending_update_focus_marker_at(dir.path(), now).unwrap();
        // First read consumes marker and returns true.
        assert!(consume_pending_update_focus_marker(dir.path(), now + 30));
        // Second read sees marker already deleted.
        assert!(!consume_pending_update_focus_marker(dir.path(), now + 31));

        // Stale marker (> 600s) is deleted and ignored.
        write_pending_update_focus_marker_at(dir.path(), now).unwrap();
        assert!(!consume_pending_update_focus_marker(dir.path(), now + 601));
        assert!(!dir.path().join(PENDING_UPDATE_FOCUS_FILE).exists());
    }

    #[test]
    fn pending_whats_new_marker_triggers_only_after_version_change_and_clears() {
        let dir = tempfile::tempdir().unwrap();
        let now = 1_800_000_000i64;

        assert!(read_pending_whats_new_marker(dir.path(), "1.1.13", now).is_none());

        write_pending_whats_new_marker_at(dir.path(), "1.1.12", now).unwrap();
        let marker = read_pending_whats_new_marker(dir.path(), "1.1.13", now + 120).unwrap();
        assert_eq!(marker.previous_version, "1.1.12");

        // Reading is non-destructive until explicitly dismissed.
        assert!(read_pending_whats_new_marker(dir.path(), "1.1.13", now + 121).is_some());

        clear_pending_whats_new_marker(dir.path());
        assert!(read_pending_whats_new_marker(dir.path(), "1.1.13", now + 122).is_none());

        // Same version relaunch (e.g. cancelled installer) clears marker and returns None.
        write_pending_whats_new_marker_at(dir.path(), "1.1.12", now).unwrap();
        assert!(read_pending_whats_new_marker(dir.path(), "1.1.12", now + 60).is_none());
        assert!(!dir.path().join(PENDING_WHATS_NEW_FILE).exists());

        // Expired marker (> 7 days) is removed and ignored.
        write_pending_whats_new_marker_at(dir.path(), "1.1.12", now).unwrap();
        assert!(read_pending_whats_new_marker(
            dir.path(),
            "1.1.13",
            now + PENDING_WHATS_NEW_MAX_AGE_SECS + 1
        )
        .is_none());
        assert!(!dir.path().join(PENDING_WHATS_NEW_FILE).exists());
    }

    #[test]
    fn startup_focus_shows_manual_launches_and_hides_autostart_minimized() {
        let plain: Vec<String> = vec!["beryl.exe".into()];
        let minimized: Vec<String> = vec!["beryl.exe".into(), "--minimized".into()];
        let focused: Vec<String> = vec!["beryl.exe".into(), "--focus".into()];
        let minimized_and_focused: Vec<String> =
            vec!["beryl.exe".into(), "--minimized".into(), "--focus".into()];

        // Manual launches from exe always open on screen, even when start_minimized is enabled.
        assert!(should_show_window_on_startup(false, &plain, false));
        assert!(should_show_window_on_startup(true, &plain, false));

        // Windows autostart passes --minimized when start_minimized is enabled -> stay in tray.
        assert!(!should_show_window_on_startup(true, &minimized, false));
        assert!(!should_show_window_on_startup(false, &minimized, false));

        // Post-update relaunch or explicit --focus always opens on screen.
        assert!(should_show_window_on_startup(true, &minimized, true));
        assert!(should_show_window_on_startup(true, &focused, false));
        assert!(should_show_window_on_startup(true, &minimized_and_focused, false));
    }

    #[cfg(target_os = "windows")]
    #[tokio::test]
    async fn single_instance_pipe_allows_first_and_signals_second() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;

        let pipe_name = format!(
            r"\\.\pipe\com.beryl.desktop.test_single_instance.{}",
            std::process::id()
        );
        let activations = Arc::new(AtomicUsize::new(0));
        let counter = activations.clone();

        let is_primary = acquire_single_instance_on_pipe(&pipe_name, move |_payload| {
            counter.fetch_add(1, Ordering::SeqCst);
        });
        assert!(is_primary);

        let second_is_primary = acquire_single_instance_on_pipe(&pipe_name, |_payload| {});
        assert!(!second_is_primary);

        tokio::time::sleep(Duration::from_millis(80)).await;
        assert_eq!(activations.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn resolve_tray_play_next_picks_most_recent_watching_show_with_next_local_file() {
        use crate::models::{AnimeEntry, LocalEpisode, ServiceKind};

        let db = db::Database::open_in_memory().unwrap();
        let settings = crate::models::AppSettings {
            active_service: ServiceKind::LocalOnly,
            ..Default::default()
        };
        db.save_settings(&settings).unwrap();

        let make_entry = |sid: &str, title: &str, watched: u32, total: Option<u32>, updated_at: i64| AnimeEntry {
            id: 0,
            service: ServiceKind::LocalOnly,
            service_id: sid.into(),
            mal_id: None,
            title: title.into(),
            title_english: None,
            title_native: None,
            synonyms: vec![],
            status: AnimeStatus::Watching,
            episodes_watched: watched,
            episodes_total: total,
            score: 0.0,
            mean_score: None,
            synopsis: None,
            genres: vec![],
            studio: None,
            season: None,
            season_year: None,
            cover_url: None,
            banner_url: None,
            local_episodes: vec![],
            notes: None,
            updated_at,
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
        };

        let newer_no_file_id = db
            .upsert_anime(&make_entry("1", "Newer Without File", 3, Some(12), 200))
            .unwrap();
        let older_with_file_id = db
            .upsert_anime(&make_entry("2", "Frieren: Beyond Journey's End", 4, Some(28), 100))
            .unwrap();
        let _ = newer_no_file_id;
        db.replace_local_episodes(
            older_with_file_id,
            &[LocalEpisode {
                anime_id: older_with_file_id,
                episode_number: 5,
                file_path: r"C:\Anime\Frieren\Frieren - 05.mkv".into(),
                file_size: 1024,
            }],
        )
        .unwrap();

        let target = resolve_tray_play_next(&db).expect("should find next playable episode");
        assert_eq!(target.anime_id, older_with_file_id);
        assert_eq!(target.episode, 5);
        assert_eq!(target.file_path, r"C:\Anime\Frieren\Frieren - 05.mkv");
        assert_eq!(
            truncate_tray_title(&target.title, 20),
            "Frieren: Beyond Jou…"
        );
    }

    #[test]
    fn clamp_window_geometry_handles_disconnected_monitor_and_round_trips() {
        let primary = MonitorRect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        };
        // Saved on a disconnected secondary monitor to the right (x=2100) with oversized width
        let saved = WindowGeometry {
            x: 2100,
            y: 120,
            width: 2400,
            height: 500,
            maximized: false,
        };
        let clamped = clamp_window_geometry(&saved, &[primary]);
        assert_eq!(clamped.x, 0);
        assert_eq!(clamped.y, 120);
        assert_eq!(clamped.width, 1920);
        assert_eq!(clamped.height, 640);
        assert!(!clamped.maximized);

        // Persists and reloads cleanly from disk
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("window-state.json");
        save_window_geometry(&path, &clamped).unwrap();
        let loaded = load_window_geometry(&path).unwrap();
        assert_eq!(loaded, clamped);
    }
}
