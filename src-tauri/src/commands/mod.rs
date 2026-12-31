use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use anyhow::{anyhow, bail, Context, Result};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::db::Database;
use crate::library::{self, LibraryWatcher, ScanReport};
use crate::media_cache::{CacheStats, MediaCache};
use crate::models::{
    AnimeCharacterItem, AnimeEntry, AnimeOverride, AnimeStatus, AppSettings, CatalogAnime,
    CatalogManga, CatalogPage, DiscoverMangaQuery, DiscoverQuery, HistoryEvent, LocalEpisode,
    MangaEntry, MangaPatch, MangaStatus, MissingSequelItem, PendingMangaSyncOp, PendingSyncOp,
    PlaybackState, QBitTorrentFile, QBitTorrentInfo, RecommendedAnime, RecommendedManga,
    RelatedMediaItem, SeasonQuery, ServiceKind, TopAnimeCategory, TopMangaCategory, TorrentDetail,
    TorrentItem, TorrentQuery, TorrentSearchResponse, UnmatchedPlayback, UpdateCheckResult,
    UpdateInstallResult, WhatsNewInfo,
};
use crate::recognition::relations::RelationTable;
use crate::recognition::PlaybackTracker;
use crate::recommendations::{self, RichMangaProfile, RichMediaProfile};
use crate::sync::anilist::{self, AniListProvider, AniListTokens};
use crate::sync::kitsu::{self, KitsuProvider, KitsuTokens};
use crate::sync::local::LocalOnlyProvider;
use crate::sync::mal::{self, MalProvider, MalTokens};
use crate::sync::{
    build_http_client, non_empty as clean_opt, SyncEngine, SyncProvider, SyncSummary, TokenStore,
};
use crate::torrents::nyaa::{NyaaClient, DEFAULT_NYAA_BASE_URL};
use crate::torrents::qbittorrent::QBittorrentHandler;
use crate::torrents::system::SystemTorrentHandler;
use crate::torrents::TorrentHandler;

pub const EVENT_PLAYBACK_STATE_CHANGED: &str = "playback-state-changed";
pub const EVENT_UNMATCHED_PLAYBACK_CHANGED: &str = "unmatched-playback-changed";
pub const EVENT_ANIME_LIST_UPDATED: &str = "anime-list-updated";
pub const EVENT_MANGA_LIST_UPDATED: &str = "manga-list-updated";
pub const EVENT_SYNC_STATUS_CHANGED: &str = "sync-status-changed";
pub const EVENT_PENDING_SYNC_CHANGED: &str = "pending-sync-changed";
pub const EVENT_LIBRARY_SCAN_COMPLETE: &str = "library-scan-complete";
pub const EVENT_SETTINGS_UPDATED: &str = "settings-updated";

const REC_CACHE_TTL_SECS: i64 = 1800;

#[derive(Default)]
pub struct RecommendationCache {
    profiles_by_mal: HashMap<(ServiceKind, i64), (i64, RichMediaProfile)>,
    candidates_by_key: HashMap<String, (i64, Vec<RichMediaProfile>)>,
    manga_profiles_by_mal: HashMap<(ServiceKind, i64), (i64, RichMangaProfile)>,
    manga_candidates_by_key: HashMap<String, (i64, Vec<RichMangaProfile>)>,
    relations_by_key: HashMap<String, (i64, Vec<RelatedMediaItem>)>,
    characters_by_mal_id: HashMap<i64, (i64, Vec<AnimeCharacterItem>)>,
}

/// Shared application state managed by Tauri and passed to IPC handlers and background tasks.
#[derive(Clone)]
pub struct AppState {
    pub db: Arc<Database>,
    pub media_cache: Arc<MediaCache>,
    pub relations: Arc<RelationTable>,
    pub token_store: TokenStore,
    pub tracker: Arc<Mutex<PlaybackTracker>>,
    pub watcher: Arc<Mutex<Option<LibraryWatcher>>>,
    pub sync_lock: Arc<tokio::sync::Mutex<()>>,
    pub full_sync_in_flight: Arc<AtomicBool>,
    pub push_in_flight: Arc<AtomicBool>,
    pub push_dirty: Arc<AtomicBool>,
    pub last_sync_at: Arc<Mutex<Option<i64>>>,
    pub scan_in_flight: Arc<AtomicBool>,
    pub rec_cache: Arc<Mutex<RecommendationCache>>,
}

impl AppState {
    pub fn with_token_store(
        db: Database,
        media_cache: MediaCache,
        relations: RelationTable,
        token_store: TokenStore,
    ) -> Self {
        Self {
            db: Arc::new(db),
            media_cache: Arc::new(media_cache),
            relations: Arc::new(relations),
            token_store,
            tracker: Arc::new(Mutex::new(PlaybackTracker::new())),
            watcher: Arc::new(Mutex::new(None)),
            sync_lock: Arc::new(tokio::sync::Mutex::new(())),
            full_sync_in_flight: Arc::new(AtomicBool::new(false)),
            push_in_flight: Arc::new(AtomicBool::new(false)),
            push_dirty: Arc::new(AtomicBool::new(false)),
            last_sync_at: Arc::new(Mutex::new(None)),
            scan_in_flight: Arc::new(AtomicBool::new(false)),
            rec_cache: Arc::new(Mutex::new(RecommendationCache::default())),
        }
    }
}

/// Detail payload returned for `get_anime_detail`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AnimeDetailPayload {
    pub entry: AnimeEntry,
    #[serde(rename = "override")]
    pub override_data: Option<AnimeOverride>,
    pub local_files: Vec<LocalEpisode>,
    pub cached_banner_path: Option<String>,
}

/// Partial update patch accepted by `update_anime_entry`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct AnimePatch {
    pub status: Option<AnimeStatus>,
    pub episodes_watched: Option<u32>,
    pub score: Option<f32>,
    pub notes: Option<String>,
    pub is_rewatching: Option<bool>,
    pub num_times_rewatched: Option<u32>,
    pub user_start_date: Option<String>,
    pub user_finish_date: Option<String>,
    #[serde(default)]
    pub custom_tags: Option<Vec<String>>,
}

fn normalize_custom_tags(raw: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in raw {
        let trimmed = item.trim();
        if trimmed.is_empty() {
            continue;
        }
        let key = trimmed.to_ascii_lowercase();
        if seen.insert(key) {
            out.push(trimmed.to_string());
        }
        if out.len() >= 25 {
            break;
        }
    }
    out
}

/// Summary returned after exporting a local backup (JSON or MAL XML).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BackupExportSummary {
    pub path: String,
    pub format: String,
    pub anime_count: usize,
    pub manga_count: usize,
    pub override_count: usize,
    pub bytes_written: usize,
}

/// Authentication state for a single tracking service.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ServiceAuthStatus {
    pub authenticated: bool,
    pub username: Option<String>,
}

/// Per-service authentication map keyed to match serialized `ServiceKind` values.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatusMap {
    pub my_anime_list: ServiceAuthStatus,
    pub ani_list: ServiceAuthStatus,
    pub kitsu: ServiceAuthStatus,
    pub local_only: ServiceAuthStatus,
}

/// Genre count entry in `LibraryStats`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GenreStat {
    pub genre: String,
    pub count: usize,
}

/// Score histogram bucket (`1..=10`) in `LibraryStats`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScoreBucket {
    pub score: u8,
    pub count: usize,
}

/// Count of entries per MAL-style status bucket.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StatusCounts {
    pub watching: usize,
    pub completed: usize,
    pub on_hold: usize,
    pub dropped: usize,
    pub plan_to_watch: usize,
}

/// Aggregated statistics for the active service's library.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LibraryStats {
    pub total_anime: usize,
    pub total_episodes_watched: u64,
    pub estimated_days_watched: f64,
    pub mean_score: f64,
    pub scored_count: usize,
    pub status_counts: StatusCounts,
    pub score_distribution: Vec<ScoreBucket>,
    pub top_genres: Vec<GenreStat>,
}

/// Per-status counts for the active service's manga library.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MangaStatusCounts {
    pub reading: usize,
    pub completed: usize,
    pub on_hold: usize,
    pub dropped: usize,
    pub plan_to_read: usize,
}

/// Aggregated statistics for the active service's manga library.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MangaStats {
    pub total_manga: usize,
    pub total_chapters_read: u64,
    pub total_volumes_read: u64,
    pub mean_score: f64,
    pub scored_count: usize,
    pub status_counts: MangaStatusCounts,
    pub score_distribution: Vec<ScoreBucket>,
    pub top_genres: Vec<GenreStat>,
}

/// Lifecycle state emitted via `sync-status-changed`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SyncPhase {
    Idle,
    Syncing,
    Error,
}

/// Event payload emitted on `sync-status-changed`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatusPayload {
    pub state: SyncPhase,
    pub service: ServiceKind,
    pub message: Option<String>,
    pub last_sync_at: Option<i64>,
    pub summary: Option<SyncSummary>,
}

/// Summary returned after importing a public MyAnimeList profile (temporary testing helper).
// TEMPORARY TESTING HELPER — remove once official MAL OAuth Client ID is live.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PublicMalImportSummary {
    pub username: String,
    pub imported_count: usize,
    pub imported_at: i64,
}

/// Event payload emitted on `anime-list-updated`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AnimeListUpdatedPayload {
    pub service: ServiceKind,
    pub reason: String,
}

#[tauri::command]
pub async fn get_anime_list(
    state: State<'_, AppState>,
    status: Option<AnimeStatus>,
) -> Result<Vec<AnimeEntry>, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    state
        .db
        .list_anime(settings.active_service, status)
        .map_err(err_str)
}

#[tauri::command]
pub async fn get_anime_detail(
    state: State<'_, AppState>,
    anime_id: i64,
) -> Result<AnimeDetailPayload, String> {
    let entry = state
        .db
        .get_anime(anime_id)
        .map_err(err_str)?
        .ok_or_else(|| format!("anime entry {anime_id} not found"))?;
    let override_data = state.db.get_override(anime_id).map_err(err_str)?;
    let local_files = state.db.list_local_episodes(anime_id).map_err(err_str)?;

    let banner_path = find_cached_detail_banner(&state.db, &state.media_cache, &entry).await;

    Ok(AnimeDetailPayload {
        entry,
        override_data,
        local_files,
        cached_banner_path: banner_path.map(|p| p.to_string_lossy().into_owned()),
    })
}

#[tauri::command]
pub async fn resolve_anime_banner(
    state: State<'_, AppState>,
    anime_id: i64,
) -> Result<Option<String>, String> {
    let entry = state
        .db
        .get_anime(anime_id)
        .map_err(err_str)?
        .ok_or_else(|| format!("anime entry {anime_id} not found"))?;
    let banner_path = resolve_detail_banner(&state.db, &state.media_cache, &entry).await;
    Ok(banner_path.map(|p| p.to_string_lossy().into_owned()))
}

async fn find_cached_detail_banner(
    db: &Database,
    media_cache: &MediaCache,
    entry: &AnimeEntry,
) -> Option<PathBuf> {
    if let Some(url) = entry
        .banner_url
        .as_deref()
        .map(str::trim)
        .filter(|u| !u.is_empty())
    {
        return media_cache.get_cached_path_if_present(url).await;
    }
    if let Some(mal_id) = entry.mal_id {
        return media_cache.get_cached_banner_for_mal(mal_id, db).await;
    }
    None
}

async fn resolve_detail_banner(
    db: &Database,
    media_cache: &MediaCache,
    entry: &AnimeEntry,
) -> Option<PathBuf> {
    if let Some(url) = entry
        .banner_url
        .as_deref()
        .map(str::trim)
        .filter(|u| !u.is_empty())
    {
        return media_cache.ensure_cached(url).await.ok();
    }
    if let Some(mal_id) = entry.mal_id {
        return media_cache
            .resolve_banner_for_mal(mal_id, db)
            .await
            .ok()
            .flatten();
    }
    None
}

#[tauri::command]
pub async fn update_anime_entry(
    app: AppHandle,
    state: State<'_, AppState>,
    anime_id: i64,
    patch: AnimePatch,
) -> Result<AnimeEntry, String> {
    let updated = update_anime_entry_in_db(&state.db, anime_id, patch).map_err(err_str)?;
    emit_anime_list_updated(&app, updated.service, "manual_update");
    spawn_background_push_sync(&app, &state, updated.service);
    Ok(updated)
}

#[tauri::command]
pub async fn add_anime_to_list(
    app: AppHandle,
    state: State<'_, AppState>,
    catalog_item: CatalogAnime,
    status: AnimeStatus,
) -> Result<AnimeEntry, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let entry = add_anime_to_list_in_db(&state.db, settings.active_service, catalog_item, status)
        .map_err(err_str)?;
    emit_anime_list_updated(&app, entry.service, "added");
    spawn_background_push_sync(&app, &state, entry.service);
    Ok(entry)
}

#[tauri::command]
pub async fn delete_anime_entry(
    app: AppHandle,
    state: State<'_, AppState>,
    anime_id: i64,
) -> Result<(), String> {
    let existing = state.db.get_anime(anime_id).map_err(err_str)?;
    state.db.delete_anime(anime_id).map_err(err_str)?;
    if let Some(entry) = existing {
        let now = Utc::now().timestamp();
        let _ = state.db.append_history(&HistoryEvent {
            id: 0,
            service: entry.service,
            anime_id: None,
            anime_title: entry.title.clone(),
            kind: "deleted".to_string(),
            source: "manual".to_string(),
            details: "Removed from list".to_string(),
            timestamp: now,
        });
        if entry.service != ServiceKind::LocalOnly
            && has_service_credentials(&state.token_store, entry.service)
        {
            if let Ok(settings) = state.db.load_settings() {
                let provider =
                    build_provider_for_service(entry.service, &settings, state.token_store.clone());
                let _ = provider.delete_entry(&entry.service_id).await;
            }
        }
        emit_anime_list_updated(&app, entry.service, "deleted");
    }
    Ok(())
}

#[tauri::command]
pub async fn open_anime_folder(
    state: State<'_, AppState>,
    anime_id: i64,
) -> Result<(), String> {
    let folder = resolve_anime_folder_path(&state.db, anime_id).map_err(err_str)?;
    tokio::task::spawn_blocking(move || open::that(&folder))
        .await
        .map_err(err_str)?
        .map_err(err_str)
}

pub fn resolve_anime_folder_path(db: &Database, anime_id: i64) -> Result<PathBuf> {
    if let Some(ov) = db.get_override(anime_id)? {
        if let Some(assigned) = ov.assigned_folder.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let path = PathBuf::from(assigned);
            if path.is_dir() {
                return Ok(path);
            }
        }
    }
    let locals = db.list_local_episodes(anime_id)?;
    for ep in &locals {
        let file = PathBuf::from(&ep.file_path);
        if let Some(parent) = file.parent() {
            if parent.is_dir() {
                return Ok(parent.to_path_buf());
            }
        }
    }
    bail!("No local folder found for this anime. Assign a folder in Manual Matching Overrides or scan your library.")
}

#[tauri::command]
pub async fn get_related_titles(
    state: State<'_, AppState>,
    media_type: String,
    mal_id: i64,
) -> Result<Vec<RelatedMediaItem>, String> {
    let normalized_type = match media_type.trim().to_ascii_lowercase().as_str() {
        "anime" => "anime",
        "manga" => "manga",
        other => return Err(format!("Unsupported media type: {other}")),
    };
    let cache_key = format!("{normalized_type}:{mal_id}");
    let now = Utc::now().timestamp();
    if let Ok(guard) = state.rec_cache.lock() {
        if let Some((ts, cached)) = guard.relations_by_key.get(&cache_key) {
            if now - *ts <= REC_CACHE_TTL_SECS {
                return Ok(cached.clone());
            }
        }
    }

    let client = build_http_client();
    let items = match anilist::fetch_public_relations_by_mal_id(
        &client,
        anilist::ANILIST_GRAPHQL_URL,
        normalized_type,
        mal_id,
    )
    .await
    {
        Ok(list) if !list.is_empty() => list,
        _ => mal::fetch_jikan_relations(normalized_type, mal_id)
            .await
            .unwrap_or_default(),
    };
    if let Ok(mut guard) = state.rec_cache.lock() {
        guard.relations_by_key.insert(cache_key, (now, items.clone()));
    }
    Ok(items)
}

#[tauri::command]
pub async fn get_anime_characters(
    state: State<'_, AppState>,
    mal_id: i64,
) -> Result<Vec<AnimeCharacterItem>, String> {
    let now = Utc::now().timestamp();
    if let Ok(guard) = state.rec_cache.lock() {
        if let Some((ts, cached)) = guard.characters_by_mal_id.get(&mal_id) {
            if now - *ts <= REC_CACHE_TTL_SECS {
                return Ok(cached.clone());
            }
        }
    }

    let client = build_http_client();
    let items = match anilist::fetch_public_anime_characters_by_mal_id(
        &client,
        anilist::ANILIST_GRAPHQL_URL,
        mal_id,
    )
    .await
    {
        Ok(list) if !list.is_empty() => list,
        anilist_res => match mal::fetch_jikan_anime_characters(mal_id).await {
            Ok(list) => list,
            Err(jikan_err) => match anilist_res {
                Ok(empty) => empty,
                Err(anilist_err) => {
                    return Err(format!(
                        "Failed to fetch characters (AniList: {anilist_err}; Jikan: {jikan_err})"
                    ));
                }
            },
        },
    };

    if let Ok(mut guard) = state.rec_cache.lock() {
        guard.characters_by_mal_id.insert(mal_id, (now, items.clone()));
    }
    Ok(items)
}

/// Scans `Completed` entries against `relations_by_mal` and returns direct anime sequels
/// not yet tracked anywhere in the user's anime list.
pub fn collect_missing_sequels(
    all_entries: &[AnimeEntry],
    relations_by_mal: &HashMap<i64, Vec<RelatedMediaItem>>,
) -> Vec<MissingSequelItem> {
    let tracked_mal_ids: HashSet<i64> = all_entries.iter().filter_map(|e| e.mal_id).collect();
    let mut seen_sequel_ids = HashSet::new();
    let mut missing = Vec::new();

    for entry in all_entries {
        if entry.status != AnimeStatus::Completed {
            continue;
        }
        let Some(mal_id) = entry.mal_id else {
            continue;
        };
        let Some(relations) = relations_by_mal.get(&mal_id) else {
            continue;
        };
        for rel in relations {
            if !rel.media_type.eq_ignore_ascii_case("anime") {
                continue;
            }
            if !rel.relation.eq_ignore_ascii_case("Sequel") {
                continue;
            }
            if rel.mal_id <= 0
                || tracked_mal_ids.contains(&rel.mal_id)
                || !seen_sequel_ids.insert(rel.mal_id)
            {
                continue;
            }
            missing.push(MissingSequelItem {
                source_anime_id: entry.id,
                source_title: entry.title.clone(),
                sequel_mal_id: rel.mal_id,
                sequel_title: rel.title.clone(),
                relation: rel.relation.clone(),
                format: rel.format.clone(),
                cover_url: rel.cover_url.clone(),
                url: rel.url.clone(),
            });
        }
    }

    missing.sort_by(|a, b| {
        a.source_title
            .to_ascii_lowercase()
            .cmp(&b.source_title.to_ascii_lowercase())
            .then_with(|| a.sequel_title.cmp(&b.sequel_title))
    });
    missing
}

#[tauri::command]
pub async fn audit_missing_sequels(
    state: State<'_, AppState>,
) -> Result<Vec<MissingSequelItem>, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let all_entries = state
        .db
        .list_anime(settings.active_service, None)
        .map_err(err_str)?;
    let completed_mal_ids: Vec<i64> = all_entries
        .iter()
        .filter(|e| e.status == AnimeStatus::Completed)
        .filter_map(|e| e.mal_id)
        .collect();

    let now = Utc::now().timestamp();
    let mut relations_by_mal: HashMap<i64, Vec<RelatedMediaItem>> = HashMap::new();
    let mut to_fetch = Vec::new();
    {
        if let Ok(guard) = state.rec_cache.lock() {
            for &mid in &completed_mal_ids {
                let key = format!("anime:{mid}");
                if let Some((ts, cached)) = guard.relations_by_key.get(&key) {
                    if now - *ts <= REC_CACHE_TTL_SECS {
                        relations_by_mal.insert(mid, cached.clone());
                        continue;
                    }
                }
                to_fetch.push(mid);
            }
        } else {
            to_fetch.extend(completed_mal_ids.iter().copied());
        }
    }

    if !to_fetch.is_empty() {
        let client = build_http_client();
        let fetched = anilist::fetch_public_relations_batch_by_mal_ids(
            &client,
            anilist::ANILIST_GRAPHQL_URL,
            &to_fetch,
        )
        .await
        .map_err(err_str)?;
        if let Ok(mut guard) = state.rec_cache.lock() {
            for (mid, rels) in &fetched {
                guard
                    .relations_by_key
                    .insert(format!("anime:{mid}"), (now, rels.clone()));
            }
        }
        relations_by_mal.extend(fetched);
    }

    Ok(collect_missing_sequels(&all_entries, &relations_by_mal))
}

#[tauri::command]
pub async fn resolve_catalog_synopsis(
    state: State<'_, AppState>,
    media_type: String,
    mal_id: i64,
) -> Result<Option<String>, String> {
    let normalized_type = match media_type.trim().to_ascii_lowercase().as_str() {
        "anime" => "anime",
        "manga" => "manga",
        other => return Err(format!("Unsupported media type: {other}")),
    };
    let settings = state.db.load_settings().map_err(err_str)?;
    let from_anilist = if normalized_type == "anime" {
        load_rich_profiles_cached(&state.rec_cache, &[mal_id], settings.active_service)
            .await
            .ok()
            .and_then(|mut map| map.remove(&mal_id))
            .and_then(|p| p.catalog.synopsis)
    } else {
        load_rich_manga_profiles_cached(&state.rec_cache, &[mal_id], settings.active_service)
            .await
            .ok()
            .and_then(|mut map| map.remove(&mal_id))
            .and_then(|p| p.catalog.synopsis)
    };
    if from_anilist.as_deref().is_some_and(|s| !s.trim().is_empty()) {
        return Ok(from_anilist);
    }
    mal::fetch_jikan_synopsis(normalized_type, mal_id)
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn set_anime_override(
    app: AppHandle,
    state: State<'_, AppState>,
    override_data: AnimeOverride,
) -> Result<(), String> {
    set_anime_override_in_db(&state.db, override_data).map_err(err_str)?;
    if let Ok(mut tracker) = state.tracker.lock() {
        tracker.invalidate_cache();
    }

    let state_clone = state.inner().clone();
    let app_clone = app.clone();
    let _ = restart_library_watcher_async(&app_clone, &state_clone).await;
    let _ = run_library_scan_with_events(&app, &state).await;
    Ok(())
}

#[tauri::command]
pub async fn create_and_assign_anime_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    anime_id: i64,
) -> Result<AnimeOverride, String> {
    let db = Arc::clone(&state.db);
    let updated = tokio::task::spawn_blocking(move || {
        create_and_assign_anime_folder_in_db(&db, anime_id)
    })
    .await
    .map_err(err_str)?
    .map_err(err_str)?;

    if let Ok(mut tracker) = state.tracker.lock() {
        tracker.invalidate_cache();
    }
    let state_clone = state.inner().clone();
    let app_clone = app.clone();
    let _ = restart_library_watcher_async(&app_clone, &state_clone).await;
    let _ = run_library_scan_with_events(&app, &state).await;
    Ok(updated)
}

#[tauri::command]
pub async fn play_local_episode(
    state: State<'_, AppState>,
    file_path: String,
) -> Result<(), String> {
    let validated = validate_local_episode_path(&state.db, &file_path).map_err(err_str)?;
    tokio::task::spawn_blocking(move || tauri_plugin_opener::open_path(&validated, None::<&str>))
        .await
        .map_err(err_str)?
        .map_err(err_str)
}

pub fn validate_local_episode_path(db: &Database, file_path: &str) -> Result<String> {
    let trimmed = file_path.trim();
    if trimmed.is_empty() {
        bail!("file path cannot be empty");
    }
    if !db.has_local_episode_path(trimmed)? {
        bail!("unrecognized local episode path — rescan your library to register episode files");
    }
    if !std::fs::metadata(trimmed).is_ok_and(|meta| meta.is_file()) {
        bail!("Episode file not found on disk — try rescanning your library");
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
pub async fn get_playback_state(state: State<'_, AppState>) -> Result<Option<PlaybackState>, String> {
    let tracker = state
        .tracker
        .lock()
        .map_err(|_| "playback tracker lock poisoned".to_string())?;
    Ok(tracker.current_state())
}

#[tauri::command]
pub async fn commit_playback_now(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<PlaybackState>, String> {
    let committed = {
        let mut tracker = state
            .tracker
            .lock()
            .map_err(|_| "playback tracker lock poisoned".to_string())?;
        tracker.manual_commit_now(&state.db).map_err(err_str)?
    };

    if let Some(ref pb) = committed {
        let _ = app.emit(EVENT_PLAYBACK_STATE_CHANGED, Some(pb));
        if !pb.is_rewatch {
            if let Ok(settings) = state.db.load_settings() {
                emit_anime_list_updated(&app, settings.active_service, "playback_committed");
                spawn_background_push_sync(&app, &state, settings.active_service);
            }
        }
    }
    Ok(committed)
}

#[tauri::command]
pub async fn dismiss_playback(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    {
        let mut tracker = state
            .tracker
            .lock()
            .map_err(|_| "playback tracker lock poisoned".to_string())?;
        tracker.dismiss_current();
    }
    let _ = app.emit(EVENT_PLAYBACK_STATE_CHANGED, Option::<PlaybackState>::None);
    Ok(())
}

#[tauri::command]
pub async fn get_unmatched_playback(
    state: State<'_, AppState>,
) -> Result<Option<UnmatchedPlayback>, String> {
    let tracker = state
        .tracker
        .lock()
        .map_err(|_| "playback tracker lock poisoned".to_string())?;
    Ok(tracker.current_unmatched())
}

#[tauri::command]
pub async fn dismiss_unmatched_playback(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    {
        let mut tracker = state
            .tracker
            .lock()
            .map_err(|_| "playback tracker lock poisoned".to_string())?;
        tracker.dismiss_unmatched();
    }
    let _ = app.emit(
        EVENT_UNMATCHED_PLAYBACK_CHANGED,
        Option::<UnmatchedPlayback>::None,
    );
    Ok(())
}

#[tauri::command]
pub async fn manual_match_playback(
    app: AppHandle,
    state: State<'_, AppState>,
    anime_id: i64,
    episode: u32,
    save_alias: bool,
    alias: Option<String>,
    save_episode_offset: Option<bool>,
    episode_offset: Option<i32>,
) -> Result<Option<PlaybackState>, String> {
    let entry = state
        .db
        .get_anime(anime_id)
        .map_err(err_str)?
        .ok_or_else(|| format!("anime entry {anime_id} not found"))?;

    let mut override_changed = false;
    let should_save_offset = save_episode_offset.unwrap_or(false);
    let trimmed_alias = alias.as_deref().map(str::trim).unwrap_or("");
    if (save_alias && !trimmed_alias.is_empty()) || should_save_offset {
        let mut override_data = state
            .db
            .get_override(anime_id)
            .map_err(err_str)?
            .unwrap_or(AnimeOverride {
                anime_id,
                ..Default::default()
            });
        if save_alias && !trimmed_alias.is_empty() {
            let exists = override_data
                .custom_aliases
                .iter()
                .any(|existing| existing.eq_ignore_ascii_case(trimmed_alias));
            if !exists {
                override_data.custom_aliases.push(trimmed_alias.to_string());
                override_changed = true;
            }
        }
        if should_save_offset {
            let next_offset = episode_offset.unwrap_or(0);
            if override_data.episode_offset != next_offset {
                override_data.episode_offset = next_offset;
                override_changed = true;
            }
        }
        if override_changed {
            state.db.set_override(&override_data).map_err(err_str)?;
        }
    }

    let matched = {
        let mut tracker = state
            .tracker
            .lock()
            .map_err(|_| "playback tracker lock poisoned".to_string())?;
        if override_changed {
            tracker.invalidate_cache();
        }
        tracker
            .manual_match(&entry, episode, &state.db)
            .map_err(err_str)?
    };

    if let Some(ref pb) = matched {
        let _ = app.emit(EVENT_PLAYBACK_STATE_CHANGED, Some(pb));
        let _ = app.emit(
            EVENT_UNMATCHED_PLAYBACK_CHANGED,
            Option::<UnmatchedPlayback>::None,
        );
    }

    if override_changed {
        let app_clone = app.clone();
        let state_clone = state.inner().clone();
        tauri::async_runtime::spawn(async move {
            let _ = run_library_scan_with_events(&app_clone, &state_clone).await;
        });
    }

    Ok(matched)
}

#[tauri::command]
pub async fn rescan_library(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ScanReport, String> {
    run_library_scan_with_events(&app, &state)
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn sync_now(app: AppHandle, state: State<'_, AppState>) -> Result<SyncSummary, String> {
    run_sync_with_events(&app, &state).await.map_err(err_str)
}

#[tauri::command]
pub async fn start_mal_auth(
    state: State<'_, AppState>,
    client_id: String,
) -> Result<ServiceAuthStatus, String> {
    let mut settings = state.db.load_settings().map_err(err_str)?;
    let supplied = client_id.trim().to_string();
    let effective_id = if !supplied.is_empty() {
        supplied.clone()
    } else {
        mal::resolve_client_id(settings.mal_client_id.as_deref()).ok_or_else(|| {
            "This build of Beryl does not include a MyAnimeList Client ID. Set DEFAULT_MAL_CLIENT_ID at build time or install an official release.".to_string()
        })?
    };

    let tokens = mal::start_pkce_oauth(&effective_id)
        .await
        .map_err(err_str)?;
    state
        .token_store
        .save_json(ServiceKind::MyAnimeList, &tokens)
        .map_err(err_str)?;

    if !supplied.is_empty() && settings.mal_client_id.as_deref() != Some(supplied.as_str()) {
        settings.mal_client_id = Some(supplied);
        let _ = state.db.save_settings(&settings);
    }

    Ok(ServiceAuthStatus {
        authenticated: true,
        username: tokens.username,
    })
}

#[tauri::command]
pub async fn get_anilist_auth_url(
    state: State<'_, AppState>,
    client_id: String,
) -> Result<String, String> {
    let supplied = client_id.trim();
    let effective_id = if !supplied.is_empty() {
        supplied.to_string()
    } else {
        let settings = state.db.load_settings().map_err(err_str)?;
        anilist::resolve_client_id(settings.anilist_client_id.as_deref())
            .ok_or_else(|| "AniList Client ID is required".to_string())?
    };
    Ok(anilist::authorize_url(&effective_id))
}

// TEMPORARY TESTING HELPER — remove once official MAL OAuth Client ID is live.
#[tauri::command]
pub async fn import_public_mal_profile(
    app: AppHandle,
    state: State<'_, AppState>,
    username: String,
) -> Result<PublicMalImportSummary, String> {
    let trimmed = username.trim().to_string();
    let entries = mal::fetch_public_profile_list(&trimmed)
        .await
        .map_err(err_str)?;
    let summary =
        import_public_mal_entries_into_db(&state.db, &trimmed, &entries).map_err(err_str)?;
    emit_anime_list_updated(&app, ServiceKind::MyAnimeList, "public_mal_import");
    Ok(summary)
}

#[tauri::command]
pub async fn save_anilist_token(
    state: State<'_, AppState>,
    token: String,
) -> Result<ServiceAuthStatus, String> {
    let tokens =
        anilist::verify_and_save_token(&token, anilist::ANILIST_GRAPHQL_URL, &state.token_store)
            .await
            .map_err(err_str)?;
    Ok(ServiceAuthStatus {
        authenticated: true,
        username: Some(tokens.username),
    })
}

#[tauri::command]
pub async fn login_kitsu(
    state: State<'_, AppState>,
    username: String,
    password: String,
) -> Result<ServiceAuthStatus, String> {
    let tokens = kitsu::login_with_password(&username, &password)
        .await
        .map_err(err_str)?;
    state
        .token_store
        .save_json(ServiceKind::Kitsu, &tokens)
        .map_err(err_str)?;
    Ok(ServiceAuthStatus {
        authenticated: true,
        username: Some(tokens.username),
    })
}

#[tauri::command]
pub async fn logout_service(
    state: State<'_, AppState>,
    service: ServiceKind,
) -> Result<AuthStatusMap, String> {
    if service != ServiceKind::LocalOnly {
        state.token_store.clear(service).map_err(err_str)?;
    }
    build_auth_status(&state.token_store).map_err(err_str)
}

#[tauri::command]
pub async fn get_auth_status(state: State<'_, AppState>) -> Result<AuthStatusMap, String> {
    build_auth_status(&state.token_store).map_err(err_str)
}

#[tauri::command]
pub async fn search_catalog(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<CatalogAnime>, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let provider = build_provider_for_service(
        settings.active_service,
        &settings,
        state.token_store.clone(),
    );
    provider.search_anime(&query).await.map_err(err_str)
}

#[tauri::command]
pub async fn fetch_season(
    state: State<'_, AppState>,
    query: SeasonQuery,
) -> Result<CatalogPage<CatalogAnime>, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let provider = build_provider_for_service(
        settings.active_service,
        &settings,
        state.token_store.clone(),
    );
    provider.fetch_season(&query).await.map_err(err_str)
}

#[tauri::command]
pub async fn discover_catalog(
    state: State<'_, AppState>,
    query: DiscoverQuery,
) -> Result<CatalogPage<CatalogAnime>, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let client = build_http_client();
    anilist::discover_public_catalog(
        &client,
        anilist::ANILIST_GRAPHQL_URL,
        &query,
        settings.active_service,
    )
    .await
    .map_err(err_str)
}

#[tauri::command]
pub async fn fetch_top_anime(
    state: State<'_, AppState>,
    category: TopAnimeCategory,
    page: Option<u32>,
) -> Result<CatalogPage<CatalogAnime>, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let client = build_http_client();
    anilist::fetch_public_top_anime(
        &client,
        anilist::ANILIST_GRAPHQL_URL,
        category,
        page.unwrap_or(1).max(1),
        settings.active_service,
    )
    .await
    .map_err(err_str)
}

#[tauri::command]
pub async fn get_recommendations_for_user(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<Vec<RecommendedAnime>, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let library = state
        .db
        .list_anime(settings.active_service, None)
        .map_err(err_str)?;
    if library.is_empty() {
        return Ok(Vec::new());
    }

    let (excluded_mal, excluded_svc, excluded_titles) = build_anime_rec_exclusions(&library);

    // Pick user's top-rated anime (score >= 7, or fallback to top completed/watching entries).
    let mut seed_entries: Vec<&AnimeEntry> = library
        .iter()
        .filter(|e| e.status != AnimeStatus::Dropped && e.score >= 7.0)
        .collect();
    if seed_entries.is_empty() {
        seed_entries = library
            .iter()
            .filter(|e| matches!(e.status, AnimeStatus::Completed | AnimeStatus::Watching))
            .collect();
    }
    seed_entries.sort_by(|a, b| {
        b.score
            .total_cmp(&a.score)
            .then_with(|| b.updated_at.cmp(&a.updated_at))
    });
    seed_entries.truncate(15);

    let seed_mal_ids: Vec<i64> = seed_entries.iter().filter_map(|e| e.mal_id).collect();
    let rich_map = load_rich_profiles_cached(
        &state.rec_cache,
        &seed_mal_ids,
        settings.active_service,
    )
    .await
    .map_err(err_str)?;

    let mut seeds: Vec<(RichMediaProfile, f64)> = Vec::new();
    let mut genre_counts: HashMap<String, usize> = HashMap::new();
    for entry in &seed_entries {
        let weight = if entry.score > 0.0 {
            (f64::from(entry.score) - 5.0).max(1.0)
        } else {
            2.0
        };
        let profile = entry
            .mal_id
            .and_then(|id| rich_map.get(&id).cloned())
            .unwrap_or_else(|| fallback_rich_profile(entry));
        for g in &profile.catalog.genres {
            *genre_counts.entry(g.clone()).or_insert(0) += 1;
        }
        seeds.push((profile, weight));
    }

    let mut top_genres: Vec<(String, usize)> = genre_counts.into_iter().collect();
    top_genres.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    let query_genres: Vec<String> = top_genres.into_iter().take(3).map(|(g, _)| g).collect();

    let raw_candidates = load_candidates_cached(
        &state.rec_cache,
        &query_genres,
        settings.active_service,
    )
    .await
    .map_err(err_str)?;
    let candidates: Vec<RichMediaProfile> = raw_candidates
        .into_iter()
        .filter(|c| !matches_excluded_title(&c.catalog.title, c.catalog.title_english.as_deref(), &excluded_titles))
        .collect();

    Ok(recommendations::recommend_for_user(
        &seeds,
        &candidates,
        &excluded_mal,
        &excluded_svc,
        limit.unwrap_or(18).clamp(1, 30),
    ))
}

#[tauri::command]
pub async fn get_similar_anime(
    state: State<'_, AppState>,
    anime_id: i64,
    limit: Option<usize>,
) -> Result<Vec<RecommendedAnime>, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let entry = state
        .db
        .get_anime(anime_id)
        .map_err(err_str)?
        .ok_or_else(|| format!("anime entry {anime_id} not found"))?;
    let library = state
        .db
        .list_anime(settings.active_service, None)
        .map_err(err_str)?;
    let (excluded_mal, excluded_svc, excluded_titles) = build_anime_rec_exclusions(&library);

    let target_profile = if let Some(mal_id) = entry.mal_id {
        load_rich_profiles_cached(&state.rec_cache, &[mal_id], settings.active_service)
            .await
            .map_err(err_str)?
            .remove(&mal_id)
            .unwrap_or_else(|| fallback_rich_profile(&entry))
    } else {
        fallback_rich_profile(&entry)
    };

    let query_genres: Vec<String> = target_profile.catalog.genres.iter().take(2).cloned().collect();
    let raw_candidates = load_candidates_cached(
        &state.rec_cache,
        &query_genres,
        settings.active_service,
    )
    .await
    .map_err(err_str)?;
    let candidates: Vec<RichMediaProfile> = raw_candidates
        .into_iter()
        .filter(|c| !matches_excluded_title(&c.catalog.title, c.catalog.title_english.as_deref(), &excluded_titles))
        .collect();

    Ok(recommendations::recommend_similar_to(
        &target_profile,
        &candidates,
        &excluded_mal,
        &excluded_svc,
        limit.unwrap_or(6).clamp(1, 20),
    ))
}

fn normalize_rec_title(raw: &str) -> String {
    raw.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn matches_excluded_title(
    title: &str,
    title_english: Option<&str>,
    excluded_titles: &HashSet<String>,
) -> bool {
    let t = normalize_rec_title(title);
    if !t.is_empty() && excluded_titles.contains(&t) {
        return true;
    }
    if let Some(en) = title_english {
        let te = normalize_rec_title(en);
        if !te.is_empty() && excluded_titles.contains(&te) {
            return true;
        }
    }
    false
}

/// Excludes Watching, Completed, OnHold, and Dropped anime from recommendations,
/// while allowing Plan to Watch entries to remain eligible.
pub fn build_anime_rec_exclusions(
    library: &[AnimeEntry],
) -> (HashSet<i64>, HashSet<String>, HashSet<String>) {
    let mut excluded_mal = HashSet::new();
    let mut excluded_svc = HashSet::new();
    let mut excluded_titles = HashSet::new();
    for e in library {
        if e.status == AnimeStatus::PlanToWatch {
            continue;
        }
        if let Some(id) = e.mal_id {
            excluded_mal.insert(id);
        }
        excluded_svc.insert(e.service_id.clone());
        let t = normalize_rec_title(&e.title);
        if !t.is_empty() {
            excluded_titles.insert(t);
        }
        if let Some(ref en) = e.title_english {
            let te = normalize_rec_title(en);
            if !te.is_empty() {
                excluded_titles.insert(te);
            }
        }
    }
    (excluded_mal, excluded_svc, excluded_titles)
}

/// Excludes Reading, Completed, OnHold, and Dropped manga from recommendations,
/// while allowing Plan to Read entries to remain eligible.
pub fn build_manga_rec_exclusions(
    library: &[MangaEntry],
) -> (HashSet<i64>, HashSet<String>, HashSet<String>) {
    let mut excluded_mal = HashSet::new();
    let mut excluded_svc = HashSet::new();
    let mut excluded_titles = HashSet::new();
    for e in library {
        if e.status == MangaStatus::PlanToRead {
            continue;
        }
        if let Some(id) = e.mal_id {
            excluded_mal.insert(id);
        }
        excluded_svc.insert(e.service_id.clone());
        let t = normalize_rec_title(&e.title);
        if !t.is_empty() {
            excluded_titles.insert(t);
        }
        if let Some(ref en) = e.title_english {
            let te = normalize_rec_title(en);
            if !te.is_empty() {
                excluded_titles.insert(te);
            }
        }
    }
    (excluded_mal, excluded_svc, excluded_titles)
}

fn fallback_rich_profile(entry: &AnimeEntry) -> RichMediaProfile {
    RichMediaProfile {
        catalog: CatalogAnime {
            service: entry.service,
            service_id: entry.service_id.clone(),
            mal_id: entry.mal_id,
            title: entry.title.clone(),
            title_english: entry.title_english.clone(),
            synopsis: entry.synopsis.clone(),
            episodes_total: entry.episodes_total,
            score: (entry.score > 0.0).then_some(entry.score),
            genres: entry.genres.clone(),
            studio: entry.studio.clone(),
            season: entry.season.clone(),
            season_year: entry.season_year,
            cover_url: entry.cover_url.clone(),
            banner_url: entry.banner_url.clone(),
            airing_status: entry.airing_status,
            start_date: entry.start_date.clone(),
            end_date: entry.end_date.clone(),
            next_airing_episode: entry.next_airing_episode,
            next_airing_at: entry.next_airing_at,
            media_type: entry.media_type.clone(),
        },
        tags: Vec::new(),
    }
}

async fn load_rich_profiles_cached(
    cache: &Arc<Mutex<RecommendationCache>>,
    mal_ids: &[i64],
    service: ServiceKind,
) -> Result<HashMap<i64, RichMediaProfile>> {
    let now = Utc::now().timestamp();
    let mut found = HashMap::new();
    let mut missing = Vec::new();

    if let Ok(guard) = cache.lock() {
        for &id in mal_ids {
            if let Some((ts, prof)) = guard.profiles_by_mal.get(&(service, id)) {
                if now - *ts <= REC_CACHE_TTL_SECS {
                    found.insert(id, prof.clone());
                    continue;
                }
            }
            missing.push(id);
        }
    } else {
        missing.extend_from_slice(mal_ids);
    }

    if !missing.is_empty() {
        let client = build_http_client();
        let fetched = anilist::fetch_rich_profiles_by_mal_ids(
            &client,
            anilist::ANILIST_GRAPHQL_URL,
            &missing,
            service,
        )
        .await?;
        if let Ok(mut guard) = cache.lock() {
            for prof in &fetched {
                if let Some(id) = prof.catalog.mal_id {
                    guard.profiles_by_mal.insert((service, id), (now, prof.clone()));
                }
            }
        }
        for prof in fetched {
            if let Some(id) = prof.catalog.mal_id {
                found.insert(id, prof);
            }
        }
    }

    Ok(found)
}

async fn load_candidates_cached(
    cache: &Arc<Mutex<RecommendationCache>>,
    top_genres: &[String],
    service: ServiceKind,
) -> Result<Vec<RichMediaProfile>> {
    let now = Utc::now().timestamp();
    let mut sorted_genres = top_genres.to_vec();
    sorted_genres.sort();
    let cache_key = format!("{}:{}", service.as_str(), sorted_genres.join(","));

    if let Ok(guard) = cache.lock() {
        if let Some((ts, list)) = guard.candidates_by_key.get(&cache_key) {
            if now - *ts <= REC_CACHE_TTL_SECS {
                return Ok(list.clone());
            }
        }
    }

    let client = build_http_client();
    let fetched = anilist::fetch_rich_recommendation_candidates(
        &client,
        anilist::ANILIST_GRAPHQL_URL,
        top_genres,
        service,
    )
    .await?;

    if let Ok(mut guard) = cache.lock() {
        guard
            .candidates_by_key
            .insert(cache_key, (now, fetched.clone()));
    }

    Ok(fetched)
}

#[tauri::command]
pub async fn search_nyaa(
    state: State<'_, AppState>,
    query: TorrentQuery,
) -> Result<Vec<TorrentItem>, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let client = NyaaClient::new(settings.nyaa_base_url);
    client.search(&query).await.map_err(err_str)
}

#[tauri::command]
pub async fn search_nyaa_paged(
    state: State<'_, AppState>,
    query: TorrentQuery,
) -> Result<TorrentSearchResponse, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let client = NyaaClient::new(settings.nyaa_base_url);
    client.search_paged(&query).await.map_err(err_str)
}

#[tauri::command]
pub async fn fetch_torrent_detail(
    state: State<'_, AppState>,
    view_url: String,
) -> Result<TorrentDetail, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let client = NyaaClient::new(settings.nyaa_base_url);
    client.fetch_detail(&view_url).await.map_err(err_str)
}

#[tauri::command]
pub async fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    let parsed = url::Url::parse(trimmed).map_err(|_| "Invalid URL".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Only http/https URLs can be opened externally".to_string());
    }
    let validated: String = parsed.into();
    tokio::task::spawn_blocking(move || open::that(validated))
        .await
        .map_err(err_str)?
        .map_err(err_str)
}

pub const BERYL_AUMID: &str = "com.beryl.desktop";
const BERYL_TOAST_ICON_PNG: &[u8] = include_bytes!("../../icons/128x128.png");

pub(crate) fn ensure_toast_icon(data_root: &std::path::Path) -> Option<std::path::PathBuf> {
    let icon_path = data_root.join("beryl-toast-icon.png");
    let already_valid = std::fs::metadata(&icon_path)
        .map(|meta| meta.len() == BERYL_TOAST_ICON_PNG.len() as u64)
        .unwrap_or(false);
    if !already_valid {
        std::fs::create_dir_all(data_root).ok()?;
        std::fs::write(&icon_path, BERYL_TOAST_ICON_PNG).ok()?;
    }
    Some(icon_path)
}

pub(crate) fn build_recognition_toast_xml(title: &str, body: &str, muted: bool) -> String {
    let safe_title = xml_escape(title);
    let safe_body = xml_escape(body);
    let audio_node = if muted {
        r#"<audio silent="true"/>"#
    } else {
        r#"<audio src="ms-winsoundevent:Notification.Default"/>"#
    };
    format!(
        "<toast><visual><binding template=\"ToastGeneric\"><text>{safe_title}</text><text>{safe_body}</text></binding></visual>{audio_node}</toast>"
    )
}

#[cfg(all(target_os = "windows", not(test)))]
pub(crate) fn register_windows_aumid(data_root: &std::path::Path) {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, KEY_SET_VALUE, REG_OPTION_NON_VOLATILE, REG_SZ, RegCloseKey,
        RegCreateKeyExW, RegSetValueExW,
    };
    use windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;

    let to_wide = |s: &str| -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() };
    let aumid_w = to_wide(BERYL_AUMID);
    unsafe {
        let _ = SetCurrentProcessExplicitAppUserModelID(PCWSTR(aumid_w.as_ptr()));
    }

    let subkey = format!("Software\\Classes\\AppUserModelId\\{BERYL_AUMID}");
    let subkey_w = to_wide(&subkey);
    let mut hkey = HKEY::default();
    let opened = unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey_w.as_ptr()),
            Some(0),
            PCWSTR::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_SET_VALUE,
            None,
            &mut hkey,
            None,
        )
    };
    if opened.is_err() {
        return;
    }

    let set_sz = |name: &str, value: &str| {
        let name_w = to_wide(name);
        let value_w = to_wide(value);
        let bytes = unsafe {
            std::slice::from_raw_parts(
                value_w.as_ptr() as *const u8,
                value_w.len() * std::mem::size_of::<u16>(),
            )
        };
        unsafe {
            let _ = RegSetValueExW(hkey, PCWSTR(name_w.as_ptr()), Some(0), REG_SZ, Some(bytes));
        }
    };

    set_sz("DisplayName", "Beryl");
    set_sz("IconBackgroundColor", "FF0F171D");
    if let Some(icon_path) = ensure_toast_icon(data_root) {
        set_sz("IconUri", &icon_path.to_string_lossy());
    }

    unsafe {
        let _ = RegCloseKey(hkey);
    }
}

#[cfg(not(all(target_os = "windows", not(test))))]
pub(crate) fn register_windows_aumid(_data_root: &std::path::Path) {}

#[tauri::command]
pub async fn send_recognition_notification(
    app: AppHandle,
    title: String,
    body: String,
    muted: bool,
) -> Result<(), String> {
    if let Ok(data_root) = crate::resolve_data_root(&app) {
        register_windows_aumid(&data_root);
    }
    let xml = build_recognition_toast_xml(&title, &body, muted);

    tokio::task::spawn_blocking(move || {
        #[cfg(target_os = "windows")]
        {
            use windows::core::HSTRING;
            use windows::Data::Xml::Dom::XmlDocument;
            use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};
            use windows::Win32::Foundation::{RPC_E_CHANGED_MODE, S_FALSE, S_OK};
            use windows::Win32::System::Com::{
                CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED,
            };

            let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            let should_uninit = hr == S_OK || hr == S_FALSE;
            if hr != S_OK && hr != S_FALSE && hr != RPC_E_CHANGED_MODE {
                return;
            }

            if let Ok(doc) = XmlDocument::new() {
                if doc.LoadXml(&HSTRING::from(&xml)).is_ok() {
                    if let Ok(toast) = ToastNotification::CreateToastNotification(&doc) {
                        if let Ok(notifier) =
                            ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(
                                BERYL_AUMID,
                            ))
                        {
                            let _ = notifier.Show(&toast);
                        }
                    }
                }
            }

            if should_uninit {
                unsafe {
                    CoUninitialize();
                }
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = xml;
        }
    })
    .await
    .map_err(err_str)?;

    Ok(())
}

fn xml_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

#[tauri::command]
pub async fn resolve_anime_synopsis(
    state: State<'_, AppState>,
    anime_id: i64,
) -> Result<Option<String>, String> {
    let Some(entry) = state.db.get_anime(anime_id).map_err(err_str)? else {
        return Ok(None);
    };
    if entry.synopsis.as_deref().is_some_and(|s| !s.trim().is_empty()) {
        return Ok(entry.synopsis);
    }
    let Some(mal_id) = entry.mal_id else {
        return Ok(None);
    };
    let from_anilist = load_rich_profiles_cached(&state.rec_cache, &[mal_id], entry.service)
        .await
        .ok()
        .and_then(|mut map| map.remove(&mal_id))
        .and_then(|p| p.catalog.synopsis)
        .filter(|s| !s.trim().is_empty());
    let synopsis = match from_anilist {
        Some(text) => Some(text),
        None => mal::fetch_jikan_synopsis("anime", mal_id).await.ok().flatten(),
    };
    if let Some(ref text) = synopsis {
        let _ = state.db.update_anime_synopsis(anime_id, text);
    }
    Ok(synopsis)
}

#[tauri::command]
pub async fn resolve_manga_synopsis(
    state: State<'_, AppState>,
    manga_id: i64,
) -> Result<Option<String>, String> {
    let Some(entry) = state.db.get_manga(manga_id).map_err(err_str)? else {
        return Ok(None);
    };
    if entry.synopsis.as_deref().is_some_and(|s| !s.trim().is_empty()) {
        return Ok(entry.synopsis);
    }
    let Some(mal_id) = entry.mal_id else {
        return Ok(None);
    };
    let from_anilist = load_rich_manga_profiles_cached(&state.rec_cache, &[mal_id], entry.service)
        .await
        .ok()
        .and_then(|mut map| map.remove(&mal_id))
        .and_then(|p| p.catalog.synopsis)
        .filter(|s| !s.trim().is_empty());
    let synopsis = match from_anilist {
        Some(text) => Some(text),
        None => mal::fetch_jikan_synopsis("manga", mal_id).await.ok().flatten(),
    };
    if let Some(ref text) = synopsis {
        let _ = state.db.update_manga_synopsis(manga_id, text);
    }
    Ok(synopsis)
}

#[tauri::command]
pub async fn discover_manga_catalog(
    state: State<'_, AppState>,
    query: DiscoverMangaQuery,
) -> Result<CatalogPage<CatalogManga>, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let client = build_http_client();
    anilist::discover_public_manga_catalog(
        &client,
        anilist::ANILIST_GRAPHQL_URL,
        &query,
        settings.active_service,
    )
    .await
    .map_err(err_str)
}

#[tauri::command]
pub async fn fetch_top_manga(
    state: State<'_, AppState>,
    category: TopMangaCategory,
    page: Option<u32>,
) -> Result<CatalogPage<CatalogManga>, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let client = build_http_client();
    anilist::fetch_public_top_manga(
        &client,
        anilist::ANILIST_GRAPHQL_URL,
        category,
        page.unwrap_or(1).max(1),
        settings.active_service,
    )
    .await
    .map_err(err_str)
}

#[tauri::command]
pub async fn get_manga_recommendations_for_user(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<Vec<RecommendedManga>, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let library = state
        .db
        .list_manga(settings.active_service, None)
        .map_err(err_str)?;
    if library.is_empty() {
        return Ok(Vec::new());
    }

    let (excluded_mal, excluded_svc, excluded_titles) = build_manga_rec_exclusions(&library);

    let mut seed_entries: Vec<&MangaEntry> = library
        .iter()
        .filter(|e| e.status != MangaStatus::Dropped && e.score >= 7.0)
        .collect();
    if seed_entries.is_empty() {
        seed_entries = library
            .iter()
            .filter(|e| matches!(e.status, MangaStatus::Completed | MangaStatus::Reading))
            .collect();
    }
    seed_entries.sort_by(|a, b| {
        b.score
            .total_cmp(&a.score)
            .then_with(|| b.updated_at.cmp(&a.updated_at))
    });
    seed_entries.truncate(15);

    let seed_mal_ids: Vec<i64> = seed_entries.iter().filter_map(|e| e.mal_id).collect();
    let rich_map = load_rich_manga_profiles_cached(
        &state.rec_cache,
        &seed_mal_ids,
        settings.active_service,
    )
    .await
    .map_err(err_str)?;

    let mut seeds: Vec<(RichMangaProfile, f64)> = Vec::new();
    let mut genre_counts: HashMap<String, usize> = HashMap::new();
    for entry in &seed_entries {
        let weight = if entry.score > 0.0 {
            (f64::from(entry.score) - 5.0).max(1.0)
        } else {
            2.0
        };
        let profile = entry
            .mal_id
            .and_then(|id| rich_map.get(&id).cloned())
            .unwrap_or_else(|| fallback_rich_manga_profile(entry));
        for g in &profile.catalog.genres {
            *genre_counts.entry(g.clone()).or_insert(0) += 1;
        }
        seeds.push((profile, weight));
    }

    let mut top_genres: Vec<(String, usize)> = genre_counts.into_iter().collect();
    top_genres.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    let query_genres: Vec<String> = top_genres.into_iter().take(3).map(|(g, _)| g).collect();

    let raw_candidates = load_manga_candidates_cached(
        &state.rec_cache,
        &query_genres,
        settings.active_service,
    )
    .await
    .map_err(err_str)?;
    let candidates: Vec<RichMangaProfile> = raw_candidates
        .into_iter()
        .filter(|c| !matches_excluded_title(&c.catalog.title, c.catalog.title_english.as_deref(), &excluded_titles))
        .collect();

    Ok(recommendations::recommend_manga_for_user(
        &seeds,
        &candidates,
        &excluded_mal,
        &excluded_svc,
        limit.unwrap_or(18).clamp(1, 30),
    ))
}

#[tauri::command]
pub async fn get_similar_manga(
    state: State<'_, AppState>,
    manga_id: i64,
    limit: Option<usize>,
) -> Result<Vec<RecommendedManga>, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let entry = state
        .db
        .get_manga(manga_id)
        .map_err(err_str)?
        .ok_or_else(|| format!("manga entry {manga_id} not found"))?;
    let library = state
        .db
        .list_manga(settings.active_service, None)
        .map_err(err_str)?;
    let (excluded_mal, excluded_svc, excluded_titles) = build_manga_rec_exclusions(&library);

    let target_profile = if let Some(mal_id) = entry.mal_id {
        load_rich_manga_profiles_cached(&state.rec_cache, &[mal_id], settings.active_service)
            .await
            .map_err(err_str)?
            .remove(&mal_id)
            .unwrap_or_else(|| fallback_rich_manga_profile(&entry))
    } else {
        fallback_rich_manga_profile(&entry)
    };

    let query_genres: Vec<String> = target_profile.catalog.genres.iter().take(2).cloned().collect();
    let raw_candidates = load_manga_candidates_cached(
        &state.rec_cache,
        &query_genres,
        settings.active_service,
    )
    .await
    .map_err(err_str)?;
    let candidates: Vec<RichMangaProfile> = raw_candidates
        .into_iter()
        .filter(|c| !matches_excluded_title(&c.catalog.title, c.catalog.title_english.as_deref(), &excluded_titles))
        .collect();

    Ok(recommendations::recommend_similar_manga_to(
        &target_profile,
        &candidates,
        &excluded_mal,
        &excluded_svc,
        limit.unwrap_or(6).clamp(1, 20),
    ))
}

fn fallback_rich_manga_profile(entry: &MangaEntry) -> RichMangaProfile {
    RichMangaProfile {
        catalog: CatalogManga {
            service: entry.service,
            service_id: entry.service_id.clone(),
            mal_id: entry.mal_id,
            title: entry.title.clone(),
            title_english: entry.title_english.clone(),
            synopsis: entry.synopsis.clone(),
            chapters_total: entry.chapters_total,
            volumes_total: entry.volumes_total,
            score: (entry.score > 0.0).then_some(entry.score),
            genres: entry.genres.clone(),
            authors: entry.authors.clone(),
            media_type: entry.media_type.clone(),
            publishing_status: entry.publishing_status,
            start_date: entry.start_date.clone(),
            end_date: entry.end_date.clone(),
            cover_url: entry.cover_url.clone(),
        },
        tags: Vec::new(),
    }
}

async fn load_rich_manga_profiles_cached(
    cache: &Arc<Mutex<RecommendationCache>>,
    mal_ids: &[i64],
    service: ServiceKind,
) -> Result<HashMap<i64, RichMangaProfile>> {
    let now = Utc::now().timestamp();
    let mut found = HashMap::new();
    let mut missing = Vec::new();

    if let Ok(guard) = cache.lock() {
        for &id in mal_ids {
            if let Some((ts, prof)) = guard.manga_profiles_by_mal.get(&(service, id)) {
                if now - *ts <= REC_CACHE_TTL_SECS {
                    found.insert(id, prof.clone());
                    continue;
                }
            }
            missing.push(id);
        }
    } else {
        missing.extend_from_slice(mal_ids);
    }

    if !missing.is_empty() {
        let client = build_http_client();
        let fetched = anilist::fetch_rich_manga_profiles_by_mal_ids(
            &client,
            anilist::ANILIST_GRAPHQL_URL,
            &missing,
            service,
        )
        .await?;
        if let Ok(mut guard) = cache.lock() {
            for prof in &fetched {
                if let Some(id) = prof.catalog.mal_id {
                    guard
                        .manga_profiles_by_mal
                        .insert((service, id), (now, prof.clone()));
                }
            }
        }
        for prof in fetched {
            if let Some(id) = prof.catalog.mal_id {
                found.insert(id, prof);
            }
        }
    }

    Ok(found)
}

async fn load_manga_candidates_cached(
    cache: &Arc<Mutex<RecommendationCache>>,
    top_genres: &[String],
    service: ServiceKind,
) -> Result<Vec<RichMangaProfile>> {
    let now = Utc::now().timestamp();
    let mut sorted_genres = top_genres.to_vec();
    sorted_genres.sort();
    let cache_key = format!("manga:{}:{}", service.as_str(), sorted_genres.join(","));

    if let Ok(guard) = cache.lock() {
        if let Some((ts, list)) = guard.manga_candidates_by_key.get(&cache_key) {
            if now - *ts <= REC_CACHE_TTL_SECS {
                return Ok(list.clone());
            }
        }
    }

    let client = build_http_client();
    let fetched = anilist::fetch_rich_manga_recommendation_candidates(
        &client,
        anilist::ANILIST_GRAPHQL_URL,
        top_genres,
        service,
    )
    .await?;

    if let Ok(mut guard) = cache.lock() {
        guard
            .manga_candidates_by_key
            .insert(cache_key, (now, fetched.clone()));
    }

    Ok(fetched)
}

#[tauri::command]
pub async fn handoff_torrent(
    state: State<'_, AppState>,
    kind: String,
    target: String,
    media_kind: Option<String>,
) -> Result<(), String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let save_path = settings
        .qbittorrent_save_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    if settings
        .torrent_handoff_mode
        .trim()
        .eq_ignore_ascii_case("qbittorrent")
    {
        let qbit = resolve_qbittorrent_handler(&settings)
            .map_err(err_str)?
            .with_auto_launch(true);
        let is_manga = media_kind
            .as_deref()
            .is_some_and(|m| m.trim().eq_ignore_ascii_case("manga"));
        let category = if is_manga {
            settings.qbittorrent_manga_category.as_deref()
        } else {
            settings.qbittorrent_anime_category.as_deref()
        };
        let extra_tags: Vec<String> = if is_manga {
            settings.qbittorrent_manga_tag.into_iter().collect()
        } else {
            settings.qbittorrent_anime_tag.into_iter().collect()
        };

        let validated = match kind.trim().to_ascii_lowercase().as_str() {
            "magnet" => crate::torrents::system::validate_magnet_uri(&target).map_err(err_str)?,
            "torrent" | "torrent_file" | "url" => {
                crate::torrents::system::validate_torrent_url(&target).map_err(err_str)?
            }
            other => return Err(format!("unsupported torrent handoff kind: {other}")),
        };
        return qbit
            .add_torrent_with_metadata(&validated, save_path, category, &extra_tags)
            .await
            .map_err(err_str);
    }

    let handler = resolve_torrent_handler(&settings).map_err(err_str)?;
    match kind.trim().to_ascii_lowercase().as_str() {
        "magnet" => handler
            .handoff_magnet(&target, save_path)
            .await
            .map_err(err_str),
        "torrent" | "torrent_file" | "url" => handler
            .handoff_torrent_file(&target, save_path)
            .await
            .map_err(err_str),
        other => Err(format!("unsupported torrent handoff kind: {other}")),
    }
}

#[tauri::command]
pub async fn get_qbittorrent_downloads(
    state: State<'_, AppState>,
    beryl_only: Option<bool>,
) -> Result<Vec<QBitTorrentInfo>, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let handler = resolve_qbittorrent_handler(&settings).map_err(err_str)?;
    let managed_categories: Vec<String> = [
        settings.qbittorrent_anime_category.clone(),
        settings.qbittorrent_manga_category.clone(),
    ]
    .into_iter()
    .flatten()
    .collect();
    let managed_tags: Vec<String> = [
        settings.qbittorrent_anime_tag.clone(),
        settings.qbittorrent_manga_tag.clone(),
    ]
    .into_iter()
    .flatten()
    .collect();
    handler
        .list_torrents(
            beryl_only.unwrap_or(true),
            &managed_categories,
            &managed_tags,
        )
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn get_qbittorrent_torrent_files(
    state: State<'_, AppState>,
    hash: String,
) -> Result<Vec<QBitTorrentFile>, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let handler = resolve_qbittorrent_handler(&settings).map_err(err_str)?;
    handler.list_torrent_files(&hash).await.map_err(err_str)
}

#[tauri::command]
pub async fn control_qbittorrent_torrent(
    state: State<'_, AppState>,
    hash: String,
    action: String,
    delete_files: Option<bool>,
) -> Result<(), String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let handler = resolve_qbittorrent_handler(&settings)
        .map_err(err_str)?
        .with_auto_launch(true);
    handler
        .control_torrent(&hash, &action, delete_files.unwrap_or(false))
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn get_history(
    state: State<'_, AppState>,
    limit: Option<usize>,
    category: Option<String>,
) -> Result<Vec<HistoryEvent>, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    state
        .db
        .list_history_by_category(settings.active_service, limit, category.as_deref())
        .map_err(err_str)
}

#[tauri::command]
pub async fn get_entity_history(
    state: State<'_, AppState>,
    media_type: String,
    anime_id: Option<i64>,
    title: String,
    limit: Option<usize>,
) -> Result<Vec<HistoryEvent>, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    state
        .db
        .list_entity_history(
            settings.active_service,
            &media_type,
            anime_id,
            &title,
            limit,
        )
        .map_err(err_str)
}

#[tauri::command]
pub async fn get_statistics(state: State<'_, AppState>) -> Result<LibraryStats, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let entries = state
        .db
        .list_anime(settings.active_service, None)
        .map_err(err_str)?;
    Ok(compute_statistics(&entries))
}

#[tauri::command]
pub async fn get_manga_statistics(state: State<'_, AppState>) -> Result<MangaStats, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let entries = state
        .db
        .list_manga(settings.active_service, None)
        .map_err(err_str)?;
    Ok(compute_manga_statistics(&entries))
}

#[tauri::command]
pub async fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    state.db.load_settings().map_err(err_str)
}

#[tauri::command]
pub async fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<(), String> {
    let prev = state.db.load_settings().map_err(err_str)?;
    let normalized = normalize_settings(settings);

    let startup_changed = prev.launch_on_startup != normalized.launch_on_startup
        || (normalized.launch_on_startup && prev.start_minimized != normalized.start_minimized);
    if startup_changed {
        sync_windows_startup_registry(normalized.launch_on_startup, normalized.start_minimized)
            .map_err(err_str)?;
    }

    state.db.save_settings(&normalized).map_err(err_str)?;

    if let Ok(mut tracker) = state.tracker.lock() {
        tracker.invalidate_cache();
    }

    if !normalized.recognition_enabled || prev.active_service != normalized.active_service {
        let cleared = {
            let mut tracker = state
                .tracker
                .lock()
                .map_err(|_| "playback tracker lock poisoned".to_string())?;
            let had_active = tracker.current_state().is_some();
            tracker.clear_all();
            had_active
        };
        if cleared {
            let _ = app.emit(EVENT_PLAYBACK_STATE_CHANGED, Option::<PlaybackState>::None);
        }
    }

    let watch_config_changed = prev.live_watch_enabled != normalized.live_watch_enabled
        || prev.library_folders != normalized.library_folders
        || prev.active_service != normalized.active_service;

    if watch_config_changed {
        let _ = restart_library_watcher_async(&app, &state).await;
    }

    if prev.active_service != normalized.active_service {
        emit_anime_list_updated(&app, normalized.active_service, "service_switched");
        emit_manga_list_updated(&app, normalized.active_service, "service_switched");
        emit_pending_sync_changed(&app, &state.db, normalized.active_service);
    }

    let _ = app.emit(EVENT_SETTINGS_UPDATED, &normalized);
    crate::refresh_tray_menu(&app, &state);

    Ok(())
}

pub fn format_windows_startup_command(exe_path: &std::path::Path, start_minimized: bool) -> String {
    if start_minimized {
        format!("\"{}\" --minimized", exe_path.display())
    } else {
        format!("\"{}\"", exe_path.display())
    }
}

pub fn refresh_windows_startup_if_enabled(settings: &AppSettings) -> Result<()> {
    if settings.launch_on_startup {
        sync_windows_startup_registry(true, settings.start_minimized)?;
    }
    Ok(())
}

#[cfg(all(target_os = "windows", not(test)))]
fn sync_windows_startup_registry(enabled: bool, start_minimized: bool) -> Result<()> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::ERROR_FILE_NOT_FOUND;
    use windows::Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, KEY_SET_VALUE, REG_OPTION_NON_VOLATILE, REG_SZ, RegCloseKey,
        RegCreateKeyExW, RegDeleteValueW, RegSetValueExW,
    };

    const RUN_SUBKEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
    const VALUE_NAME: &str = "Beryl";

    let to_wide = |s: &str| -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() };
    let subkey_w = to_wide(RUN_SUBKEY);
    let value_name_w = to_wide(VALUE_NAME);

    let mut hkey = HKEY::default();
    let open_status = unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey_w.as_ptr()),
            Some(0),
            PCWSTR::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_SET_VALUE,
            None,
            &mut hkey,
            None,
        )
    };
    if open_status.is_err() {
        anyhow::bail!(
            "Failed to open Windows startup registry key: {:?}",
            open_status
        );
    }

    let result = if enabled {
        let exe_path = std::env::current_exe()
            .map_err(|err| anyhow::anyhow!("Failed to locate Beryl executable: {err}"))?;
        let command = format_windows_startup_command(&exe_path, start_minimized);
        let data_w = to_wide(&command);
        let data_bytes = unsafe {
            std::slice::from_raw_parts(
                data_w.as_ptr() as *const u8,
                data_w.len() * std::mem::size_of::<u16>(),
            )
        };
        let set_status = unsafe {
            RegSetValueExW(
                hkey,
                PCWSTR(value_name_w.as_ptr()),
                Some(0),
                REG_SZ,
                Some(data_bytes),
            )
        };
        if set_status.is_err() {
            Err(anyhow::anyhow!(
                "Failed to write Windows startup entry: {:?}",
                set_status
            ))
        } else {
            Ok(())
        }
    } else {
        let del_status = unsafe { RegDeleteValueW(hkey, PCWSTR(value_name_w.as_ptr())) };
        if del_status.is_err() && del_status != ERROR_FILE_NOT_FOUND {
            Err(anyhow::anyhow!(
                "Failed to remove Windows startup entry: {:?}",
                del_status
            ))
        } else {
            Ok(())
        }
    };

    unsafe {
        let _ = RegCloseKey(hkey);
    }

    result
}

#[cfg(any(not(target_os = "windows"), test))]
fn sync_windows_startup_registry(_enabled: bool, _start_minimized: bool) -> Result<()> {
    Ok(())
}

#[tauri::command]
pub async fn get_cached_image(
    state: State<'_, AppState>,
    url: String,
) -> Result<Option<String>, String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    match state.media_cache.ensure_cached(trimmed).await {
        Ok(path) => Ok(Some(path.to_string_lossy().into_owned())),
        Err(_) => Ok(None),
    }
}

#[tauri::command]
pub async fn get_cache_stats(state: State<'_, AppState>) -> Result<CacheStats, String> {
    state.media_cache.cache_stats().await.map_err(err_str)
}

#[tauri::command]
pub async fn clear_image_cache(state: State<'_, AppState>) -> Result<(), String> {
    state.media_cache.clear().await.map_err(err_str)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct BackupOverrideRecord {
    anime_id: i64,
    mal_id: Option<i64>,
    service_id: String,
    title: String,
    assigned_folder: Option<String>,
    custom_aliases: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalJsonBackup {
    version: u32,
    exported_at: i64,
    service: ServiceKind,
    anime: Vec<AnimeEntry>,
    manga: Vec<MangaEntry>,
    overrides: Vec<BackupOverrideRecord>,
}

fn mal_xml_status(status: AnimeStatus) -> &'static str {
    match status {
        AnimeStatus::Watching => "Watching",
        AnimeStatus::Completed => "Completed",
        AnimeStatus::OnHold => "On-Hold",
        AnimeStatus::Dropped => "Dropped",
        AnimeStatus::PlanToWatch => "Plan to Watch",
    }
}

pub fn build_local_backup_payload(
    db: &Database,
    service: ServiceKind,
    format: &str,
) -> Result<(String, String, usize, usize, usize)> {
    let anime = db.list_anime(service, None)?;
    let manga = db.list_manga(service, None)?;
    let overrides_map = db.list_overrides(service)?;

    let mut overrides: Vec<BackupOverrideRecord> = anime
        .iter()
        .filter_map(|entry| {
            overrides_map.get(&entry.id).map(|ov| BackupOverrideRecord {
                anime_id: entry.id,
                mal_id: entry.mal_id,
                service_id: entry.service_id.clone(),
                title: entry.title.clone(),
                assigned_folder: ov.assigned_folder.clone(),
                custom_aliases: ov.custom_aliases.clone(),
            })
        })
        .collect();
    overrides.sort_by_key(|o| o.anime_id);

    let anime_count = anime.len();
    let manga_count = manga.len();
    let override_count = overrides.len();

    let fmt_lower = format.trim().to_ascii_lowercase();
    match fmt_lower.as_str() {
        "json" => {
            let payload = LocalJsonBackup {
                version: 1,
                exported_at: Utc::now().timestamp(),
                service,
                anime,
                manga,
                overrides,
            };
            let content = serde_json::to_string_pretty(&payload)?;
            Ok(("json".to_string(), content, anime_count, manga_count, override_count))
        }
        "malxml" | "mal_xml" | "xml" => {
            let mut xml = String::new();
            xml.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
            xml.push_str("<myanimelist>\n");
            xml.push_str("  <myinfo>\n");
            xml.push_str("    <user_export_type>1</user_export_type>\n");
            xml.push_str(&format!("    <user_total_anime>{anime_count}</user_total_anime>\n"));
            xml.push_str("  </myinfo>\n");
            for entry in &anime {
                let animedb_id = entry
                    .mal_id
                    .map(|id| id.to_string())
                    .unwrap_or_else(|| entry.service_id.clone());
                let total_eps = entry.episodes_total.unwrap_or(0);
                let start_date = entry.user_start_date.as_deref().unwrap_or("0000-00-00");
                let finish_date = entry.user_finish_date.as_deref().unwrap_or("0000-00-00");
                let score_int = entry.score.round().clamp(0.0, 10.0) as u32;
                let comments = entry.notes.as_deref().unwrap_or("");
                let rewatching = if entry.is_rewatching { 1 } else { 0 };
                xml.push_str("  <anime>\n");
                xml.push_str(&format!(
                    "    <series_animedb_id>{}</series_animedb_id>\n",
                    xml_escape(&animedb_id)
                ));
                xml.push_str(&format!(
                    "    <series_title><![CDATA[{}]]></series_title>\n",
                    entry.title.replace("]]>", "]]]]><![CDATA[>")
                ));
                xml.push_str(&format!("    <series_episodes>{total_eps}</series_episodes>\n"));
                xml.push_str(&format!(
                    "    <my_watched_episodes>{}</my_watched_episodes>\n",
                    entry.episodes_watched
                ));
                xml.push_str(&format!(
                    "    <my_start_date>{}</my_start_date>\n",
                    xml_escape(start_date)
                ));
                xml.push_str(&format!(
                    "    <my_finish_date>{}</my_finish_date>\n",
                    xml_escape(finish_date)
                ));
                xml.push_str(&format!("    <my_score>{score_int}</my_score>\n"));
                xml.push_str(&format!(
                    "    <my_status>{}</my_status>\n",
                    mal_xml_status(entry.status)
                ));
                xml.push_str(&format!(
                    "    <my_comments><![CDATA[{}]]></my_comments>\n",
                    comments.replace("]]>", "]]]]><![CDATA[>")
                ));
                xml.push_str(&format!(
                    "    <my_times_watched>{}</my_times_watched>\n",
                    entry.num_times_rewatched
                ));
                xml.push_str(&format!("    <my_rewatching>{rewatching}</my_rewatching>\n"));
                xml.push_str("    <update_on_import>1</update_on_import>\n");
                xml.push_str("  </anime>\n");
            }
            xml.push_str("</myanimelist>\n");
            Ok(("malXml".to_string(), xml, anime_count, manga_count, override_count))
        }
        other => bail!("unsupported backup format '{other}' (expected 'json' or 'malXml')"),
    }
}

#[tauri::command]
pub async fn export_local_backup(
    state: State<'_, AppState>,
    format: String,
    target_path: String,
) -> Result<BackupExportSummary, String> {
    let trimmed_path = target_path.trim();
    if trimmed_path.is_empty() {
        return Err("Backup destination path cannot be empty".to_string());
    }
    let settings = state.db.load_settings().map_err(err_str)?;
    let (canonical_format, content, anime_count, manga_count, override_count) =
        build_local_backup_payload(&state.db, settings.active_service, &format).map_err(err_str)?;
    let path = PathBuf::from(trimmed_path);
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).map_err(err_str)?;
        }
    }
    let bytes_written = content.len();
    std::fs::write(&path, content.as_bytes()).map_err(err_str)?;
    Ok(BackupExportSummary {
        path: path.to_string_lossy().into_owned(),
        format: canonical_format,
        anime_count,
        manga_count,
        override_count,
        bytes_written,
    })
}

fn normalize_optional_user_date(raw: &str) -> Result<Option<String>> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let parsed = chrono::NaiveDate::parse_from_str(trimmed, "%Y-%m-%d")
        .map_err(|_| anyhow!("Date must use YYYY-MM-DD format"))?;
    Ok(Some(parsed.format("%Y-%m-%d").to_string()))
}

#[tauri::command]
pub async fn get_manga_list(
    state: State<'_, AppState>,
    status: Option<MangaStatus>,
) -> Result<Vec<MangaEntry>, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    state
        .db
        .list_manga(settings.active_service, status)
        .map_err(err_str)
}

#[tauri::command]
pub async fn update_manga_entry(
    app: AppHandle,
    state: State<'_, AppState>,
    manga_id: i64,
    patch: MangaPatch,
) -> Result<MangaEntry, String> {
    let updated = update_manga_entry_in_db(&state.db, manga_id, patch).map_err(err_str)?;
    emit_manga_list_updated(&app, updated.service, "manual_update");
    spawn_background_push_sync(&app, &state, updated.service);
    Ok(updated)
}

#[tauri::command]
pub async fn add_manga_to_list(
    app: AppHandle,
    state: State<'_, AppState>,
    catalog_item: CatalogManga,
    status: MangaStatus,
) -> Result<MangaEntry, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let entry = add_manga_to_list_in_db(&state.db, settings.active_service, catalog_item, status)
        .map_err(err_str)?;
    emit_manga_list_updated(&app, entry.service, "added");
    spawn_background_push_sync(&app, &state, entry.service);
    Ok(entry)
}

#[tauri::command]
pub async fn delete_manga_entry(
    app: AppHandle,
    state: State<'_, AppState>,
    manga_id: i64,
) -> Result<(), String> {
    let existing = state.db.get_manga(manga_id).map_err(err_str)?;
    state.db.delete_manga(manga_id).map_err(err_str)?;
    if let Some(entry) = existing {
        let now = Utc::now().timestamp();
        let _ = state.db.append_history(&HistoryEvent {
            id: 0,
            service: entry.service,
            anime_id: None,
            anime_title: entry.title.clone(),
            kind: "deleted".to_string(),
            source: "manual".to_string(),
            details: "Removed manga from list".to_string(),
            timestamp: now,
        });
        if entry.service == ServiceKind::MyAnimeList
            && has_service_credentials(&state.token_store, entry.service)
        {
            if let Ok(settings) = state.db.load_settings() {
                let provider =
                    MalProvider::new(settings.mal_client_id.clone(), state.token_store.clone());
                let _ = provider.delete_manga_entry(&entry.service_id).await;
            }
        }
        emit_manga_list_updated(&app, entry.service, "deleted");
    }
    Ok(())
}

#[tauri::command]
pub async fn search_manga_catalog(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<CatalogManga>, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    let provider = MalProvider::new(settings.mal_client_id.clone(), state.token_store.clone());
    provider
        .search_manga(&query, settings.active_service)
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn sync_manga_now(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<SyncSummary, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    if settings.active_service == ServiceKind::LocalOnly {
        return Ok(SyncSummary {
            service: ServiceKind::LocalOnly,
            pushed_ops: 0,
            pulled_entries: 0,
            conflicts_resolved: 0,
            skipped: true,
            synced_at: Utc::now().timestamp(),
            changes: Vec::new(),
        });
    }
    if settings.active_service != ServiceKind::MyAnimeList {
        return Err("Manga sync is currently supported for MyAnimeList only".to_string());
    }
    let _sync_guard = state.sync_lock.lock().await;
    let provider = MalProvider::new(settings.mal_client_id.clone(), state.token_store.clone());
    let summary = provider
        .sync_manga_with_db(&state.db)
        .await
        .map_err(err_str)?;
    emit_manga_list_updated(&app, ServiceKind::MyAnimeList, "sync");
    emit_pending_sync_changed(&app, &state.db, ServiceKind::MyAnimeList);
    Ok(summary)
}

// TEMPORARY TESTING HELPER — remove once official MAL OAuth Client ID is live.
#[tauri::command]
pub async fn import_public_mal_manga_profile(
    app: AppHandle,
    state: State<'_, AppState>,
    username: String,
) -> Result<PublicMalImportSummary, String> {
    let trimmed = username.trim().to_string();
    if trimmed.is_empty() {
        return Err("MyAnimeList username cannot be empty".to_string());
    }
    let entries = mal::fetch_public_manga_list(&trimmed)
        .await
        .map_err(err_str)?;
    let summary =
        import_public_mal_manga_entries_into_db(&state.db, &trimmed, &entries).map_err(err_str)?;
    emit_manga_list_updated(&app, ServiceKind::MyAnimeList, "public_import");
    Ok(summary)
}

fn emit_manga_list_updated(app: &AppHandle, service: ServiceKind, reason: &str) {
    let _ = app.emit(
        EVENT_MANGA_LIST_UPDATED,
        &AnimeListUpdatedPayload {
            service,
            reason: reason.to_string(),
        },
    );
}

pub fn update_manga_entry_in_db(
    db: &Database,
    manga_id: i64,
    patch: MangaPatch,
) -> Result<MangaEntry> {
    let existing = db
        .get_manga(manga_id)?
        .ok_or_else(|| anyhow!("manga entry {manga_id} not found"))?;

    let mut updated = existing.clone();

    if let Some(ch) = patch.chapters_read {
        updated.chapters_read = match existing.chapters_total {
            Some(total) if total > 0 => ch.min(total),
            _ => ch,
        };
    }

    if let Some(vol) = patch.volumes_read {
        updated.volumes_read = match existing.volumes_total {
            Some(total) if total > 0 => vol.min(total),
            _ => vol,
        };
    }

    if let Some(explicit_status) = patch.status {
        updated.status = explicit_status;
    } else if patch.chapters_read.is_some() {
        if updated.chapters_read > 0
            && existing.chapters_total == Some(updated.chapters_read)
            && matches!(existing.status, MangaStatus::Reading | MangaStatus::PlanToRead)
        {
            updated.status = MangaStatus::Completed;
        } else if updated.chapters_read > 0 && existing.status == MangaStatus::PlanToRead {
            updated.status = MangaStatus::Reading;
        }
    }

    if let Some(score) = patch.score {
        if !score.is_finite() {
            bail!("score must be a finite number");
        }
        updated.score = score.clamp(0.0, 10.0);
    }

    let notes_for_sync = match patch.notes {
        Some(ref raw_notes) => {
            let trimmed = raw_notes.trim();
            let next_notes = (!trimmed.is_empty()).then(|| trimmed.to_string());
            if next_notes != existing.notes {
                updated.notes = next_notes;
                Some(trimmed.to_string())
            } else {
                None
            }
        }
        None => None,
    };

    if let Some(is_rereading) = patch.is_rereading {
        updated.is_rereading = is_rereading;
    }
    if let Some(num_times_reread) = patch.num_times_reread {
        updated.num_times_reread = num_times_reread;
    }

    if updated.is_rereading
        && patch.chapters_read.is_some()
        && updated.chapters_read > 0
        && existing.chapters_total == Some(updated.chapters_read)
        && patch.is_rereading != Some(true)
    {
        updated.is_rereading = false;
        if patch.num_times_reread.is_none() {
            updated.num_times_reread = updated.num_times_reread.saturating_add(1);
        }
        if patch.status.is_none() {
            updated.status = MangaStatus::Completed;
        }
    }

    let mut read_url_changed = false;
    if let Some(ref raw_url) = patch.read_url {
        let trimmed = raw_url.trim();
        let next_url = if trimmed.is_empty() {
            None
        } else {
            let parsed = url::Url::parse(trimmed)
                .map_err(|_| anyhow!("Reader URL must be a valid http:// or https:// URL"))?;
            if !matches!(parsed.scheme(), "http" | "https") {
                bail!("Reader URL must start with http:// or https://");
            }
            Some(parsed.to_string())
        };
        if next_url != existing.read_url {
            updated.read_url = next_url;
            read_url_changed = true;
        }
    }

    let mut dates_changed = false;
    if let Some(ref raw_start) = patch.user_start_date {
        let next = normalize_optional_user_date(raw_start)?;
        if next != existing.user_start_date {
            updated.user_start_date = next;
            dates_changed = true;
        }
    }
    if let Some(ref raw_finish) = patch.user_finish_date {
        let next = normalize_optional_user_date(raw_finish)?;
        if next != existing.user_finish_date {
            updated.user_finish_date = next;
            dates_changed = true;
        }
    }

    let mut tags_changed = false;
    if let Some(ref raw_tags) = patch.custom_tags {
        let next_tags = normalize_custom_tags(raw_tags);
        if next_tags != existing.custom_tags {
            updated.custom_tags = next_tags;
            tags_changed = true;
        }
    }

    let ch_changed = updated.chapters_read != existing.chapters_read;
    let vol_changed = updated.volumes_read != existing.volumes_read;
    let status_changed = updated.status != existing.status;
    let score_changed = (updated.score - existing.score).abs() > f32::EPSILON;
    let notes_changed = notes_for_sync.is_some();
    let rereading_changed = updated.is_rereading != existing.is_rereading;
    let reread_count_changed = updated.num_times_reread != existing.num_times_reread;

    let remote_fields_changed = ch_changed
        || vol_changed
        || status_changed
        || score_changed
        || notes_changed
        || rereading_changed
        || reread_count_changed;

    if !remote_fields_changed && !read_url_changed && !dates_changed && !tags_changed {
        return Ok(existing);
    }

    let now = Utc::now().timestamp();
    let today = Utc::now().format("%Y-%m-%d").to_string();
    if patch.user_start_date.is_none()
        && updated.user_start_date.is_none()
        && ((existing.status == MangaStatus::PlanToRead && updated.status == MangaStatus::Reading)
            || (updated.status == MangaStatus::Reading
                && existing.chapters_read == 0
                && updated.chapters_read > 0))
    {
        updated.user_start_date = Some(today.clone());
    }
    if patch.user_finish_date.is_none()
        && updated.status == MangaStatus::Completed
        && existing.status != MangaStatus::Completed
        && updated.user_finish_date.is_none()
    {
        updated.user_finish_date = Some(today);
    }
    updated.updated_at = now;
    db.upsert_manga(&updated)?;
    if read_url_changed {
        db.set_manga_read_url(updated.id, updated.read_url.as_deref())?;
    }
    if dates_changed {
        db.set_manga_user_dates(
            updated.id,
            updated.user_start_date.as_deref(),
            updated.user_finish_date.as_deref(),
        )?;
    }
    if tags_changed {
        db.set_manga_custom_tags(updated.id, &updated.custom_tags)?;
    }

    if ch_changed {
        db.append_history(&HistoryEvent {
            id: 0,
            service: updated.service,
            anime_id: None,
            anime_title: updated.title.clone(),
            kind: "manga_chapter".to_string(),
            source: "manual".to_string(),
            details: format!(
                "Chapter {} -> {}",
                existing.chapters_read, updated.chapters_read
            ),
            timestamp: now,
        })?;
    }

    if vol_changed {
        db.append_history(&HistoryEvent {
            id: 0,
            service: updated.service,
            anime_id: None,
            anime_title: updated.title.clone(),
            kind: "manga_volume".to_string(),
            source: "manual".to_string(),
            details: format!("Volume {} -> {}", existing.volumes_read, updated.volumes_read),
            timestamp: now,
        })?;
    }

    if status_changed {
        db.append_history(&HistoryEvent {
            id: 0,
            service: updated.service,
            anime_id: None,
            anime_title: updated.title.clone(),
            kind: "manga_status".to_string(),
            source: "manual".to_string(),
            details: format!(
                "{} -> {}",
                manga_status_label(existing.status),
                manga_status_label(updated.status)
            ),
            timestamp: now,
        })?;
    }

    if remote_fields_changed && updated.service != ServiceKind::LocalOnly {
        db.enqueue_manga_sync_op(&PendingMangaSyncOp {
            id: 0,
            service: updated.service,
            service_id: updated.service_id.clone(),
            chapters_read: ch_changed.then_some(updated.chapters_read),
            volumes_read: vol_changed.then_some(updated.volumes_read),
            status: status_changed.then_some(updated.status),
            score: score_changed.then_some(updated.score),
            notes: notes_for_sync,
            is_rereading: rereading_changed.then_some(updated.is_rereading),
            num_times_reread: reread_count_changed.then_some(updated.num_times_reread),
            queued_at: now,
        })?;
    }

    db.get_manga(manga_id)?
        .ok_or_else(|| anyhow!("manga entry {manga_id} vanished after update"))
}

pub fn add_manga_to_list_in_db(
    db: &Database,
    service: ServiceKind,
    catalog_item: CatalogManga,
    status: MangaStatus,
) -> Result<MangaEntry> {
    let service_id = if catalog_item.service != service && service == ServiceKind::MyAnimeList {
        catalog_item
            .mal_id
            .map(|id| id.to_string())
            .ok_or_else(|| anyhow!("cannot add manga without a MAL ID while MyAnimeList is active"))?
    } else {
        catalog_item.service_id.trim().to_string()
    };
    if service_id.is_empty() {
        bail!("catalog manga service_id cannot be empty");
    }

    let now = Utc::now().timestamp();
    let existing = db
        .list_manga(service, None)?
        .into_iter()
        .find(|entry| entry.service_id == service_id);

    if let Some(mut found) = existing {
        if found.status == status {
            return Ok(found);
        }
        found.status = status;
        found.updated_at = now;
        db.upsert_manga(&found)?;
        if service != ServiceKind::LocalOnly {
            db.enqueue_manga_sync_op(&PendingMangaSyncOp {
                id: 0,
                service,
                service_id,
                chapters_read: None,
                volumes_read: None,
                status: Some(status),
                score: None,
                notes: None,
                is_rereading: None,
                num_times_reread: None,
                queued_at: now,
            })?;
        }
        return db
            .get_manga(found.id)?
            .ok_or_else(|| anyhow!("manga entry {} vanished after update", found.id));
    }

    let new_entry = MangaEntry {
        id: 0,
        service,
        service_id: service_id.clone(),
        mal_id: catalog_item.mal_id,
        title: catalog_item.title,
        title_english: catalog_item.title_english,
        title_native: None,
        synonyms: Vec::new(),
        status,
        chapters_read: 0,
        chapters_total: catalog_item.chapters_total,
        volumes_read: 0,
        volumes_total: catalog_item.volumes_total,
        score: 0.0,
        mean_score: catalog_item.score.filter(|&s| s > 0.0),
        synopsis: catalog_item.synopsis,
        genres: catalog_item.genres,
        authors: catalog_item.authors,
        media_type: catalog_item.media_type,
        publishing_status: catalog_item.publishing_status,
        start_date: catalog_item.start_date,
        end_date: catalog_item.end_date,
        cover_url: catalog_item.cover_url,
        notes: None,
        updated_at: now,
        is_rereading: false,
        num_times_reread: 0,
        user_start_date: (status == MangaStatus::Reading)
            .then(|| Utc::now().format("%Y-%m-%d").to_string()),
        user_finish_date: (status == MangaStatus::Completed)
            .then(|| Utc::now().format("%Y-%m-%d").to_string()),
        read_url: None,
        custom_tags: Vec::new(),
    };

    let inserted_id = db.upsert_manga(&new_entry)?;
    let saved = db
        .get_manga(inserted_id)?
        .ok_or_else(|| anyhow!("failed to retrieve newly added manga {inserted_id}"))?;

    db.append_history(&HistoryEvent {
        id: 0,
        service,
        anime_id: None,
        anime_title: saved.title.clone(),
        kind: "manga_added".to_string(),
        source: "manual".to_string(),
        details: format!("Added manga to {}", manga_status_label(status)),
        timestamp: now,
    })?;

    if service != ServiceKind::LocalOnly {
        db.enqueue_manga_sync_op(&PendingMangaSyncOp {
            id: 0,
            service,
            service_id,
            chapters_read: Some(0),
            volumes_read: Some(0),
            status: Some(status),
            score: None,
            notes: None,
            is_rereading: None,
            num_times_reread: None,
            queued_at: now,
        })?;
    }

    Ok(saved)
}

// TEMPORARY TESTING HELPER — remove once official MAL OAuth Client ID is live.
pub fn import_public_mal_manga_entries_into_db(
    db: &Database,
    username: &str,
    entries: &[MangaEntry],
) -> Result<PublicMalImportSummary> {
    for entry in entries {
        db.upsert_manga(entry)?;
    }
    let imported_at = Utc::now().timestamp();
    db.append_history(&HistoryEvent {
        id: 0,
        service: ServiceKind::MyAnimeList,
        anime_id: None,
        anime_title: format!("MAL Public Manga Import ({username})"),
        kind: "sync".to_string(),
        source: "import".to_string(),
        details: format!(
            "Imported {} manga from public profile {username}",
            entries.len()
        ),
        timestamp: imported_at,
    })?;
    Ok(PublicMalImportSummary {
        username: username.to_string(),
        imported_count: entries.len(),
        imported_at,
    })
}

fn manga_status_label(status: MangaStatus) -> &'static str {
    match status {
        MangaStatus::Reading => "Reading",
        MangaStatus::Completed => "Completed",
        MangaStatus::OnHold => "On Hold",
        MangaStatus::Dropped => "Dropped",
        MangaStatus::PlanToRead => "Plan to Read",
    }
}

struct AtomicBoolResetGuard(Arc<AtomicBool>);

impl Drop for AtomicBoolResetGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

/// Emits the current pending sync op count for `service` to the frontend.
pub fn emit_pending_sync_changed(app: &AppHandle, db: &Database, service: ServiceKind) {
    let count = count_pending_sync_ops(db, service);
    let _ = app.emit(EVENT_PENDING_SYNC_CHANGED, count);
}

#[tauri::command]
pub async fn get_pending_sync_count(state: State<'_, AppState>) -> Result<usize, String> {
    let settings = state.db.load_settings().map_err(err_str)?;
    Ok(count_pending_sync_ops(&state.db, settings.active_service))
}

/// Triggers an immediate, non-blocking background push of queued anime and manga sync ops
/// for `service`. Concurrent calls coalesce via `push_dirty` so rapid updates flush cleanly
/// without spawning redundant tasks; network/API errors leave ops queued in SQLite for retry.
pub fn spawn_background_push_sync(app: &AppHandle, state: &AppState, service: ServiceKind) {
    emit_pending_sync_changed(app, &state.db, service);

    if service == ServiceKind::LocalOnly || !has_service_credentials(&state.token_store, service) {
        return;
    }

    state.push_dirty.store(true, Ordering::Release);
    if state
        .push_in_flight
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }

    let app = app.clone();
    let state = state.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let mut deferred_error = false;
            {
                let _in_flight_guard = AtomicBoolResetGuard(state.push_in_flight.clone());

                while state.push_dirty.swap(false, Ordering::AcqRel) {
                    let _sync_guard = state.sync_lock.lock().await;
                    let Ok(settings) = state.db.load_settings() else {
                        deferred_error = true;
                        break;
                    };
                    let active = settings.active_service;
                    if active == ServiceKind::LocalOnly
                        || !has_service_credentials(&state.token_store, active)
                    {
                        emit_pending_sync_changed(&app, &state.db, active);
                        break;
                    }

                    let provider =
                        build_provider_for_service(active, &settings, state.token_store.clone());
                    if let Err(err) = SyncEngine::new()
                        .push_pending_ops(&state.db, provider.as_ref())
                        .await
                    {
                        eprintln!("background anime push-sync deferred (kept in retry queue): {err}");
                        state.push_dirty.store(false, Ordering::Release);
                        deferred_error = true;
                        emit_pending_sync_changed(&app, &state.db, active);
                        break;
                    }

                    if active == ServiceKind::MyAnimeList {
                        let mal_provider = MalProvider::new(
                            settings.mal_client_id.clone(),
                            state.token_store.clone(),
                        );
                        if let Err(err) = mal_provider.push_pending_manga_ops(&state.db).await {
                            eprintln!(
                                "background manga push-sync deferred (kept in retry queue): {err}"
                            );
                            state.push_dirty.store(false, Ordering::Release);
                            deferred_error = true;
                            emit_pending_sync_changed(&app, &state.db, active);
                            break;
                        }
                    }

                    emit_pending_sync_changed(&app, &state.db, active);
                }
            }

            if !deferred_error
                && state.push_dirty.load(Ordering::Acquire)
                && state
                    .push_in_flight
                    .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
                    .is_ok()
            {
                continue;
            }
            break;
        }
    });
}

/// Counts anime and manga sync ops currently waiting in SQLite for `service`.
pub fn count_pending_sync_ops(db: &Database, service: ServiceKind) -> usize {
    if service == ServiceKind::LocalOnly {
        return 0;
    }
    let anime_count = db
        .list_pending_sync_ops(service)
        .map(|ops| ops.len())
        .unwrap_or(0);
    let manga_count = if service == ServiceKind::MyAnimeList {
        db.list_pending_manga_sync_ops(ServiceKind::MyAnimeList)
            .map(|ops| ops.len())
            .unwrap_or(0)
    } else {
        0
    };
    anime_count + manga_count
}

/// Returns true if any anime or manga sync ops are currently waiting in SQLite for `service`.
pub fn has_pending_sync_ops(db: &Database, service: ServiceKind) -> bool {
    count_pending_sync_ops(db, service) > 0
}

/// Runs a full `SyncEngine::sync_now` pass for the active service, emitting `sync-status-changed`
/// and `anime-list-updated` events.
pub async fn run_sync_with_events(app: &AppHandle, state: &AppState) -> Result<SyncSummary> {
    if state
        .full_sync_in_flight
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        bail!("a sync is already in progress");
    }
    let _full_sync_guard = AtomicBoolResetGuard(state.full_sync_in_flight.clone());
    let _guard = state.sync_lock.lock().await;

    let settings = state.db.load_settings()?;
    let service = settings.active_service;
    let last_sync_at = state.last_sync_at.lock().ok().and_then(|g| *g);

    let _ = app.emit(
        EVENT_SYNC_STATUS_CHANGED,
        &SyncStatusPayload {
            state: SyncPhase::Syncing,
            service,
            message: None,
            last_sync_at,
            summary: None,
        },
    );

    let provider = build_provider_for_service(service, &settings, state.token_store.clone());
    match SyncEngine::new().sync_now(&state.db, provider.as_ref()).await {
        Ok(summary) => {
            let new_last_sync = if !summary.skipped {
                if let Ok(mut guard) = state.last_sync_at.lock() {
                    *guard = Some(summary.synced_at);
                }
                Some(summary.synced_at)
            } else {
                last_sync_at
            };

            let _ = app.emit(
                EVENT_SYNC_STATUS_CHANGED,
                &SyncStatusPayload {
                    state: SyncPhase::Idle,
                    service: summary.service,
                    message: None,
                    last_sync_at: new_last_sync,
                    summary: Some(summary.clone()),
                },
            );

            if !summary.skipped {
                emit_anime_list_updated(app, summary.service, "sync");
                if summary.service == ServiceKind::MyAnimeList {
                    let mal_provider =
                        MalProvider::new(settings.mal_client_id.clone(), state.token_store.clone());
                    if mal_provider.sync_manga_with_db(&state.db).await.is_ok() {
                        emit_manga_list_updated(app, ServiceKind::MyAnimeList, "sync");
                    }
                }
            }
            emit_pending_sync_changed(app, &state.db, summary.service);
            Ok(summary)
        }
        Err(err) => {
            let _ = app.emit(
                EVENT_SYNC_STATUS_CHANGED,
                &SyncStatusPayload {
                    state: SyncPhase::Error,
                    service,
                    message: Some(err.to_string()),
                    last_sync_at,
                    summary: None,
                },
            );
            emit_pending_sync_changed(app, &state.db, service);
            Err(err)
        }
    }
}

/// Scans configured library folders on a blocking thread and emits `library-scan-complete`
/// (plus `anime-list-updated` if any entry's local episodes changed).
pub async fn run_library_scan_with_events(app: &AppHandle, state: &AppState) -> Result<ScanReport> {
    if state
        .scan_in_flight
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        bail!("a library scan is already in progress");
    }

    let db = Arc::clone(&state.db);
    let relations = Arc::clone(&state.relations);
    let scan_flag = Arc::clone(&state.scan_in_flight);

    let join_res = tokio::task::spawn_blocking(move || {
        let _reset = AtomicBoolResetGuard(scan_flag);
        let settings = db.load_settings()?;
        let report = library::scan_folders_with_ignore(
            &db,
            settings.active_service,
            &settings.library_folders,
            &settings.video_extensions,
            &settings.library_ignore_patterns,
            &relations,
        )?;
        Ok::<(ServiceKind, ScanReport), anyhow::Error>((settings.active_service, report))
    })
    .await;

    let (service, report) = match join_res {
        Ok(res) => res?,
        Err(join_err) => bail!("library scan worker panicked: {join_err}"),
    };

    let _ = app.emit(EVENT_LIBRARY_SCAN_COMPLETE, &report);
    if report.anime_updated > 0 {
        emit_anime_list_updated(app, service, "library_scan");
    }
    Ok(report)
}

/// Starts or replaces the live filesystem `LibraryWatcher` according to persisted settings.
pub fn configure_library_watcher(app: &AppHandle, state: &AppState) -> Result<()> {
    let settings = state.db.load_settings()?;
    let new_watcher = if settings.live_watch_enabled {
        let roots = collect_watch_roots(&state.db, &settings)?;
        if roots.is_empty() {
            None
        } else {
            let app_handle = app.clone();
            let state_clone = state.clone();
            Some(LibraryWatcher::start(roots, move || {
                run_watcher_triggered_scan(&app_handle, &state_clone);
            })?)
        }
    } else {
        None
    };

    let old_watcher = {
        let mut guard = state
            .watcher
            .lock()
            .map_err(|_| anyhow!("library watcher mutex poisoned"))?;
        std::mem::replace(&mut *guard, new_watcher)
    };
    drop(old_watcher);
    Ok(())
}

async fn restart_library_watcher_async(app: &AppHandle, state: &AppState) -> Result<()> {
    let app_clone = app.clone();
    let state_clone = state.clone();
    tokio::task::spawn_blocking(move || configure_library_watcher(&app_clone, &state_clone))
        .await
        .map_err(|e| anyhow!("watcher configuration task panicked: {e}"))?
}

fn run_watcher_triggered_scan(app: &AppHandle, state: &AppState) {
    if state
        .scan_in_flight
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return;
    }
    let _reset = AtomicBoolResetGuard(Arc::clone(&state.scan_in_flight));

    let Ok(settings) = state.db.load_settings() else {
        return;
    };
    let Ok(report) = library::scan_folders(
        &state.db,
        settings.active_service,
        &settings.library_folders,
        &settings.video_extensions,
        &state.relations,
    ) else {
        return;
    };

    let _ = app.emit(EVENT_LIBRARY_SCAN_COMPLETE, &report);
    if report.anime_updated > 0 {
        emit_anime_list_updated(app, settings.active_service, "library_watch");
    }
}

fn collect_watch_roots(db: &Database, settings: &AppSettings) -> Result<Vec<String>> {
    let mut roots = settings.library_folders.clone();
    let overrides = db.list_overrides(settings.active_service)?;
    for ov in overrides.into_values() {
        if let Some(folder) = ov.assigned_folder {
            let trimmed = folder.trim();
            if !trimmed.is_empty() {
                roots.push(trimmed.to_string());
            }
        }
    }
    Ok(roots)
}

/// Checks whether credentials exist for `service` so startup auto-sync skips unconfigured accounts cleanly.
pub fn has_service_credentials(token_store: &TokenStore, service: ServiceKind) -> bool {
    match service {
        ServiceKind::MyAnimeList => token_store
            .load_json::<MalTokens>(ServiceKind::MyAnimeList)
            .ok()
            .flatten()
            .is_some_and(|t| !t.access_token.trim().is_empty()),
        ServiceKind::AniList => token_store
            .load_json::<AniListTokens>(ServiceKind::AniList)
            .ok()
            .flatten()
            .is_some_and(|t| !t.access_token.trim().is_empty()),
        ServiceKind::Kitsu => token_store
            .load_json::<KitsuTokens>(ServiceKind::Kitsu)
            .ok()
            .flatten()
            .is_some_and(|t| !t.access_token.trim().is_empty()),
        ServiceKind::LocalOnly => false,
    }
}

pub fn build_provider_for_service(
    service: ServiceKind,
    settings: &AppSettings,
    token_store: TokenStore,
) -> Box<dyn SyncProvider> {
    match service {
        ServiceKind::MyAnimeList => {
            Box::new(MalProvider::new(settings.mal_client_id.clone(), token_store))
        }
        ServiceKind::AniList => Box::new(AniListProvider::new(token_store)),
        ServiceKind::Kitsu => Box::new(KitsuProvider::new(token_store)),
        ServiceKind::LocalOnly => Box::new(LocalOnlyProvider::new()),
    }
}

pub fn build_auth_status(token_store: &TokenStore) -> Result<AuthStatusMap> {
    let mal = token_store.load_json::<MalTokens>(ServiceKind::MyAnimeList)?;
    let anilist = token_store.load_json::<AniListTokens>(ServiceKind::AniList)?;
    let kitsu = token_store.load_json::<KitsuTokens>(ServiceKind::Kitsu)?;

    Ok(AuthStatusMap {
        my_anime_list: ServiceAuthStatus {
            authenticated: mal
                .as_ref()
                .is_some_and(|t| !t.access_token.trim().is_empty()),
            username: mal.and_then(|t| t.username),
        },
        ani_list: ServiceAuthStatus {
            authenticated: anilist
                .as_ref()
                .is_some_and(|t| !t.access_token.trim().is_empty()),
            username: anilist.map(|t| t.username),
        },
        kitsu: ServiceAuthStatus {
            authenticated: kitsu
                .as_ref()
                .is_some_and(|t| !t.access_token.trim().is_empty()),
            username: kitsu.map(|t| t.username),
        },
        local_only: ServiceAuthStatus {
            authenticated: true,
            username: None,
        },
    })
}

pub fn resolve_qbittorrent_handler(settings: &AppSettings) -> Result<QBittorrentHandler> {
    let base_url = settings
        .qbittorrent_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| anyhow!("qBittorrent WebUI URL is not configured in Settings"))?;
    Ok(QBittorrentHandler::new(
        base_url,
        settings.qbittorrent_username.clone(),
        settings.qbittorrent_password.clone(),
    ))
}

pub fn resolve_torrent_handler(settings: &AppSettings) -> Result<Box<dyn TorrentHandler>> {
    if settings
        .torrent_handoff_mode
        .trim()
        .eq_ignore_ascii_case("qbittorrent")
    {
        Ok(Box::new(
            resolve_qbittorrent_handler(settings)?.with_auto_launch(true),
        ))
    } else {
        Ok(Box::new(SystemTorrentHandler::new()))
    }
}

pub fn normalize_settings(mut settings: AppSettings) -> AppSettings {
    settings.mal_client_id = clean_opt(settings.mal_client_id);
    settings.anilist_client_id = clean_opt(settings.anilist_client_id);
    settings.qbittorrent_url = clean_opt(settings.qbittorrent_url);
    settings.qbittorrent_username = clean_opt(settings.qbittorrent_username);
    settings.qbittorrent_password = clean_opt(settings.qbittorrent_password);
    settings.qbittorrent_save_path = clean_opt(settings.qbittorrent_save_path);
    settings.qbittorrent_anime_category = clean_opt(settings.qbittorrent_anime_category);
    settings.qbittorrent_manga_category = clean_opt(settings.qbittorrent_manga_category);
    settings.qbittorrent_anime_tag = clean_opt(settings.qbittorrent_anime_tag);
    settings.qbittorrent_manga_tag = clean_opt(settings.qbittorrent_manga_tag);

    let trimmed_nyaa = settings.nyaa_base_url.trim().trim_end_matches('/').to_string();
    settings.nyaa_base_url = if trimmed_nyaa.is_empty() {
        DEFAULT_NYAA_BASE_URL.to_string()
    } else {
        trimmed_nyaa
    };

    settings.library_folders = settings
        .library_folders
        .into_iter()
        .map(|f| f.trim().to_string())
        .filter(|f| !f.is_empty())
        .collect();
    settings.video_extensions = settings
        .video_extensions
        .into_iter()
        .map(|e| e.trim().to_string())
        .filter(|e| !e.is_empty())
        .collect();
    settings.library_ignore_patterns = settings
        .library_ignore_patterns
        .into_iter()
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .collect();
    settings.allowed_players = settings
        .allowed_players
        .into_iter()
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .collect();
    settings.blocked_processes = settings
        .blocked_processes
        .into_iter()
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .collect();

    if settings.torrent_handoff_mode.trim().is_empty() {
        settings.torrent_handoff_mode = "system".to_string();
    }

    settings
}

pub fn update_anime_entry_in_db(
    db: &Database,
    anime_id: i64,
    patch: AnimePatch,
) -> Result<AnimeEntry> {
    let existing = db
        .get_anime(anime_id)?
        .ok_or_else(|| anyhow!("anime entry {anime_id} not found"))?;

    let mut updated = existing.clone();

    if let Some(ep) = patch.episodes_watched {
        updated.episodes_watched = match existing.episodes_total {
            Some(total) if total > 0 => ep.min(total),
            _ => ep,
        };
    }

    if let Some(explicit_status) = patch.status {
        updated.status = explicit_status;
    } else if patch.episodes_watched.is_some() {
        if let Some(next_status) = next_status_on_manual_progress(&existing, updated.episodes_watched)
        {
            updated.status = next_status;
        }
    }

    if let Some(score) = patch.score {
        if !score.is_finite() {
            bail!("score must be a finite number");
        }
        updated.score = score.clamp(0.0, 10.0);
    }

    let notes_for_sync = match patch.notes {
        Some(ref raw_notes) => {
            let trimmed = raw_notes.trim();
            let next_notes = (!trimmed.is_empty()).then(|| trimmed.to_string());
            if next_notes != existing.notes {
                updated.notes = next_notes;
                Some(trimmed.to_string())
            } else {
                None
            }
        }
        None => None,
    };

    if let Some(is_rewatching) = patch.is_rewatching {
        updated.is_rewatching = is_rewatching;
    }
    if let Some(num_times_rewatched) = patch.num_times_rewatched {
        updated.num_times_rewatched = num_times_rewatched;
    }

    if updated.is_rewatching
        && patch.episodes_watched.is_some()
        && updated.episodes_watched > 0
        && existing.episodes_total == Some(updated.episodes_watched)
        && patch.is_rewatching != Some(true)
    {
        updated.is_rewatching = false;
        if patch.num_times_rewatched.is_none() {
            updated.num_times_rewatched = updated.num_times_rewatched.saturating_add(1);
        }
        if patch.status.is_none() {
            updated.status = AnimeStatus::Completed;
        }
    }

    let mut dates_changed = false;
    if let Some(ref raw_start) = patch.user_start_date {
        let next = normalize_optional_user_date(raw_start)?;
        if next != existing.user_start_date {
            updated.user_start_date = next;
            dates_changed = true;
        }
    }
    if let Some(ref raw_finish) = patch.user_finish_date {
        let next = normalize_optional_user_date(raw_finish)?;
        if next != existing.user_finish_date {
            updated.user_finish_date = next;
            dates_changed = true;
        }
    }

    let mut tags_changed = false;
    if let Some(ref raw_tags) = patch.custom_tags {
        let next_tags = normalize_custom_tags(raw_tags);
        if next_tags != existing.custom_tags {
            updated.custom_tags = next_tags;
            tags_changed = true;
        }
    }

    let ep_changed = updated.episodes_watched != existing.episodes_watched;
    let status_changed = updated.status != existing.status;
    let score_changed = (updated.score - existing.score).abs() > f32::EPSILON;
    let notes_changed = notes_for_sync.is_some();
    let rewatching_changed = updated.is_rewatching != existing.is_rewatching;
    let rewatched_count_changed = updated.num_times_rewatched != existing.num_times_rewatched;

    let remote_fields_changed = ep_changed
        || status_changed
        || score_changed
        || notes_changed
        || rewatching_changed
        || rewatched_count_changed;

    if !remote_fields_changed && !dates_changed && !tags_changed {
        return Ok(existing);
    }

    let now = Utc::now().timestamp();
    let today = Utc::now().format("%Y-%m-%d").to_string();
    if patch.user_start_date.is_none()
        && updated.user_start_date.is_none()
        && ((existing.status == AnimeStatus::PlanToWatch && updated.status == AnimeStatus::Watching)
            || (updated.status == AnimeStatus::Watching
                && existing.episodes_watched == 0
                && updated.episodes_watched > 0))
    {
        updated.user_start_date = Some(today.clone());
    }
    if patch.user_finish_date.is_none()
        && updated.status == AnimeStatus::Completed
        && existing.status != AnimeStatus::Completed
        && updated.user_finish_date.is_none()
    {
        updated.user_finish_date = Some(today);
    }
    updated.updated_at = now;
    db.upsert_anime(&updated)?;
    if dates_changed {
        db.set_anime_user_dates(
            updated.id,
            updated.user_start_date.as_deref(),
            updated.user_finish_date.as_deref(),
        )?;
    }
    if tags_changed {
        db.set_anime_custom_tags(updated.id, &updated.custom_tags)?;
    }

    if ep_changed {
        db.append_history(&HistoryEvent {
            id: 0,
            service: updated.service,
            anime_id: Some(updated.id),
            anime_title: updated.title.clone(),
            kind: "episode".to_string(),
            source: "manual".to_string(),
            details: format!(
                "Episode {} -> {}",
                existing.episodes_watched, updated.episodes_watched
            ),
            timestamp: now,
        })?;
    }

    if status_changed {
        db.append_history(&HistoryEvent {
            id: 0,
            service: updated.service,
            anime_id: Some(updated.id),
            anime_title: updated.title.clone(),
            kind: "status".to_string(),
            source: "manual".to_string(),
            details: format!(
                "{} -> {}",
                status_label(existing.status),
                status_label(updated.status)
            ),
            timestamp: now,
        })?;
    }

    if score_changed {
        db.append_history(&HistoryEvent {
            id: 0,
            service: updated.service,
            anime_id: Some(updated.id),
            anime_title: updated.title.clone(),
            kind: "score".to_string(),
            source: "manual".to_string(),
            details: format!("Score {:.1} -> {:.1}", existing.score, updated.score),
            timestamp: now,
        })?;
    }

    if notes_changed {
        db.append_history(&HistoryEvent {
            id: 0,
            service: updated.service,
            anime_id: Some(updated.id),
            anime_title: updated.title.clone(),
            kind: "notes".to_string(),
            source: "manual".to_string(),
            details: "Updated notes".to_string(),
            timestamp: now,
        })?;
    }

    if rewatching_changed || rewatched_count_changed {
        let details = if rewatched_count_changed {
            format!(
                "Times rewatched {} -> {}",
                existing.num_times_rewatched, updated.num_times_rewatched
            )
        } else if updated.is_rewatching {
            "Started rewatching".to_string()
        } else {
            "Stopped rewatching".to_string()
        };
        db.append_history(&HistoryEvent {
            id: 0,
            service: updated.service,
            anime_id: Some(updated.id),
            anime_title: updated.title.clone(),
            kind: "rewatch".to_string(),
            source: "manual".to_string(),
            details,
            timestamp: now,
        })?;
    }

    if remote_fields_changed && updated.service != ServiceKind::LocalOnly {
        db.enqueue_sync_op(&PendingSyncOp {
            id: 0,
            service: updated.service,
            service_id: updated.service_id.clone(),
            episodes_watched: ep_changed.then_some(updated.episodes_watched),
            status: status_changed.then_some(updated.status),
            score: score_changed.then_some(updated.score),
            notes: notes_for_sync,
            is_rewatching: rewatching_changed.then_some(updated.is_rewatching),
            num_times_rewatched: rewatched_count_changed.then_some(updated.num_times_rewatched),
            queued_at: now,
        })?;
    }

    db.get_anime(anime_id)?
        .ok_or_else(|| anyhow!("anime entry {anime_id} vanished after update"))
}

pub fn add_anime_to_list_in_db(
    db: &Database,
    service: ServiceKind,
    catalog_item: CatalogAnime,
    status: AnimeStatus,
) -> Result<AnimeEntry> {
    let service_id = if catalog_item.service != service && service == ServiceKind::MyAnimeList {
        catalog_item
            .mal_id
            .map(|id| id.to_string())
            .ok_or_else(|| anyhow!("cannot add anime without a MAL ID while MyAnimeList is active"))?
    } else {
        catalog_item.service_id.trim().to_string()
    };
    if service_id.is_empty() {
        bail!("catalog item service_id cannot be empty");
    }

    let now = Utc::now().timestamp();
    let existing = db
        .list_anime(service, None)?
        .into_iter()
        .find(|entry| entry.service_id == service_id);

    if let Some(mut found) = existing {
        if found.status == status {
            return Ok(found);
        }
        let prev_status = found.status;
        found.status = status;
        found.updated_at = now;
        db.upsert_anime(&found)?;
        db.append_history(&HistoryEvent {
            id: 0,
            service,
            anime_id: Some(found.id),
            anime_title: found.title.clone(),
            kind: "status".to_string(),
            source: "manual".to_string(),
            details: format!("{} -> {}", status_label(prev_status), status_label(status)),
            timestamp: now,
        })?;
        if service != ServiceKind::LocalOnly {
            db.enqueue_sync_op(&PendingSyncOp {
                id: 0,
                service,
                service_id,
                episodes_watched: None,
                status: Some(status),
                score: None,
                notes: None,
                is_rewatching: None,
                num_times_rewatched: None,
                queued_at: now,
            })?;
        }
        return db
            .get_anime(found.id)?
            .ok_or_else(|| anyhow!("anime entry {} vanished after update", found.id));
    }

    let new_entry = AnimeEntry {
        id: 0,
        service,
        service_id: service_id.clone(),
        mal_id: catalog_item.mal_id,
        title: catalog_item.title,
        title_english: catalog_item.title_english,
        title_native: None,
        synonyms: Vec::new(),
        status,
        episodes_watched: 0,
        episodes_total: catalog_item.episodes_total,
        score: 0.0,
        mean_score: catalog_item.score.filter(|&s| s > 0.0),
        synopsis: catalog_item.synopsis,
        genres: catalog_item.genres,
        studio: catalog_item.studio,
        season: catalog_item.season,
        season_year: catalog_item.season_year,
        cover_url: catalog_item.cover_url,
        banner_url: catalog_item.banner_url,
        local_episodes: Vec::new(),
        notes: None,
        updated_at: now,
        airing_status: catalog_item.airing_status,
        start_date: catalog_item.start_date,
        end_date: catalog_item.end_date,
        next_airing_episode: catalog_item.next_airing_episode,
        next_airing_at: catalog_item.next_airing_at,
        is_rewatching: false,
        num_times_rewatched: 0,
        user_start_date: (status == AnimeStatus::Watching)
            .then(|| Utc::now().format("%Y-%m-%d").to_string()),
        user_finish_date: (status == AnimeStatus::Completed)
            .then(|| Utc::now().format("%Y-%m-%d").to_string()),
        media_type: catalog_item.media_type,
        broadcast_day: None,
        broadcast_time: None,
        custom_tags: Vec::new(),
    };

    let inserted_id = db.upsert_anime(&new_entry)?;
    let saved = db
        .get_anime(inserted_id)?
        .ok_or_else(|| anyhow!("failed to retrieve newly added anime {inserted_id}"))?;

    db.append_history(&HistoryEvent {
        id: 0,
        service,
        anime_id: Some(saved.id),
        anime_title: saved.title.clone(),
        kind: "added".to_string(),
        source: "manual".to_string(),
        details: format!("Added to {}", status_label(status)),
        timestamp: now,
    })?;

    if service != ServiceKind::LocalOnly {
        db.enqueue_sync_op(&PendingSyncOp {
            id: 0,
            service,
            service_id,
            episodes_watched: Some(saved.episodes_watched),
            status: Some(status),
            score: None,
            notes: None,
            is_rewatching: None,
            num_times_rewatched: None,
            queued_at: now,
        })?;
    }

    Ok(saved)
}

// TEMPORARY TESTING HELPER — remove once official MAL OAuth Client ID is live.
pub fn import_public_mal_entries_into_db(
    db: &Database,
    username: &str,
    entries: &[AnimeEntry],
) -> Result<PublicMalImportSummary> {
    for entry in entries {
        db.upsert_anime(entry)?;
    }
    let imported_at = Utc::now().timestamp();
    db.append_history(&HistoryEvent {
        id: 0,
        service: ServiceKind::MyAnimeList,
        anime_id: None,
        anime_title: format!("MAL Public Import ({username})"),
        kind: "sync".to_string(),
        source: "import".to_string(),
        details: format!("Imported {} entries from public profile {username}", entries.len()),
        timestamp: imported_at,
    })?;
    Ok(PublicMalImportSummary {
        username: username.to_string(),
        imported_count: entries.len(),
        imported_at,
    })
}

pub fn set_anime_override_in_db(db: &Database, override_data: AnimeOverride) -> Result<()> {
    if db.get_anime(override_data.anime_id)?.is_none() {
        bail!("anime entry {} not found", override_data.anime_id);
    }
    let normalized = AnimeOverride {
        anime_id: override_data.anime_id,
        assigned_folder: clean_opt(override_data.assigned_folder),
        custom_aliases: override_data
            .custom_aliases
            .into_iter()
            .map(|a| a.trim().to_string())
            .filter(|a| !a.is_empty())
            .collect(),
        episode_offset: override_data.episode_offset.clamp(-5000, 5000),
        ignore_patterns: override_data
            .ignore_patterns
            .into_iter()
            .map(|p| p.trim().to_string())
            .filter(|p| !p.is_empty())
            .collect(),
    };
    db.set_override(&normalized)
}

/// Sanitizes an anime title into a safe single-segment Windows folder name.
pub fn sanitize_windows_folder_name(title: &str) -> String {
    let replaced: String = title
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => ' ',
            c if c.is_control() => ' ',
            other => other,
        })
        .collect();
    let collapsed = replaced
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let mut trimmed = collapsed
        .trim_matches(|c: char| c == '.' || c.is_whitespace())
        .chars()
        .take(120)
        .collect::<String>()
        .trim_matches(|c: char| c == '.' || c.is_whitespace())
        .to_string();

    if trimmed.is_empty() {
        return "Anime".to_string();
    }

    let upper = trimmed.to_ascii_uppercase();
    let reserved = matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    );
    if reserved {
        trimmed.push_str(" (Anime)");
    }
    trimmed
}

/// Creates `<PrimaryLibraryFolder>/<Sanitized Title>` on disk and binds it as `assigned_folder`.
pub fn create_and_assign_anime_folder_in_db(db: &Database, anime_id: i64) -> Result<AnimeOverride> {
    let entry = db
        .get_anime(anime_id)?
        .ok_or_else(|| anyhow!("anime entry {anime_id} not found"))?;
    let settings = db.load_settings()?;
    let primary_root = settings
        .library_folders
        .iter()
        .map(|s| s.trim())
        .find(|s| !s.is_empty())
        .ok_or_else(|| {
            anyhow!("No library folder configured. Add a primary library folder in Settings first.")
        })?;

    let folder_name = sanitize_windows_folder_name(&entry.title);
    let target_dir = PathBuf::from(primary_root).join(folder_name);
    std::fs::create_dir_all(&target_dir)
        .with_context(|| format!("failed to create folder {}", target_dir.display()))?;

    let mut override_data = db.get_override(anime_id)?.unwrap_or(AnimeOverride {
        anime_id,
        ..Default::default()
    });
    override_data.assigned_folder = Some(target_dir.to_string_lossy().into_owned());
    db.set_override(&override_data)?;
    Ok(override_data)
}

pub fn compute_statistics(entries: &[AnimeEntry]) -> LibraryStats {
    let mut total_episodes_watched = 0u64;
    let mut scored_count = 0usize;
    let mut score_sum = 0.0f64;
    let mut status_counts = StatusCounts::default();
    let mut score_buckets = [0usize; 10];
    let mut genre_counts: HashMap<String, usize> = HashMap::new();

    for entry in entries {
        total_episodes_watched = total_episodes_watched.saturating_add(u64::from(entry.episodes_watched));
        match entry.status {
            AnimeStatus::Watching => status_counts.watching += 1,
            AnimeStatus::Completed => status_counts.completed += 1,
            AnimeStatus::OnHold => status_counts.on_hold += 1,
            AnimeStatus::Dropped => status_counts.dropped += 1,
            AnimeStatus::PlanToWatch => status_counts.plan_to_watch += 1,
        }

        if entry.score > 0.0 && entry.score.is_finite() {
            scored_count += 1;
            score_sum += f64::from(entry.score);
            let bucket = (entry.score.round() as i32).clamp(1, 10) as usize;
            score_buckets[bucket - 1] += 1;
        }

        for genre in &entry.genres {
            let trimmed = genre.trim();
            if !trimmed.is_empty() {
                *genre_counts.entry(trimmed.to_string()).or_default() += 1;
            }
        }
    }

    let estimated_days_watched = (total_episodes_watched as f64 * 24.0) / 1440.0;
    let mean_score = if scored_count > 0 {
        score_sum / scored_count as f64
    } else {
        0.0
    };

    let score_distribution = (1..=10u8)
        .map(|score| ScoreBucket {
            score,
            count: score_buckets[usize::from(score - 1)],
        })
        .collect();

    let mut top_genres: Vec<GenreStat> = genre_counts
        .into_iter()
        .map(|(genre, count)| GenreStat { genre, count })
        .collect();
    top_genres.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.genre.cmp(&b.genre)));
    top_genres.truncate(10);

    LibraryStats {
        total_anime: entries.len(),
        total_episodes_watched,
        estimated_days_watched,
        mean_score,
        scored_count,
        status_counts,
        score_distribution,
        top_genres,
    }
}

pub fn compute_manga_statistics(entries: &[MangaEntry]) -> MangaStats {
    let mut total_chapters_read = 0u64;
    let mut total_volumes_read = 0u64;
    let mut scored_count = 0usize;
    let mut score_sum = 0.0f64;
    let mut status_counts = MangaStatusCounts::default();
    let mut score_buckets = [0usize; 10];
    let mut genre_counts: HashMap<String, usize> = HashMap::new();

    for entry in entries {
        total_chapters_read = total_chapters_read.saturating_add(u64::from(entry.chapters_read));
        total_volumes_read = total_volumes_read.saturating_add(u64::from(entry.volumes_read));
        match entry.status {
            MangaStatus::Reading => status_counts.reading += 1,
            MangaStatus::Completed => status_counts.completed += 1,
            MangaStatus::OnHold => status_counts.on_hold += 1,
            MangaStatus::Dropped => status_counts.dropped += 1,
            MangaStatus::PlanToRead => status_counts.plan_to_read += 1,
        }

        if entry.score > 0.0 && entry.score.is_finite() {
            scored_count += 1;
            score_sum += f64::from(entry.score);
            let bucket = (entry.score.round() as i32).clamp(1, 10) as usize;
            score_buckets[bucket - 1] += 1;
        }

        for genre in &entry.genres {
            let trimmed = genre.trim();
            if !trimmed.is_empty() {
                *genre_counts.entry(trimmed.to_string()).or_default() += 1;
            }
        }
    }

    let mean_score = if scored_count > 0 {
        score_sum / scored_count as f64
    } else {
        0.0
    };

    let score_distribution = (1..=10u8)
        .map(|score| ScoreBucket {
            score,
            count: score_buckets[usize::from(score - 1)],
        })
        .collect();

    let mut top_genres: Vec<GenreStat> = genre_counts
        .into_iter()
        .map(|(genre, count)| GenreStat { genre, count })
        .collect();
    top_genres.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.genre.cmp(&b.genre)));
    top_genres.truncate(10);

    MangaStats {
        total_manga: entries.len(),
        total_chapters_read,
        total_volumes_read,
        mean_score,
        scored_count,
        status_counts,
        score_distribution,
        top_genres,
    }
}

fn next_status_on_manual_progress(entry: &AnimeEntry, new_episode: u32) -> Option<AnimeStatus> {
    if new_episode > 0
        && entry.episodes_total == Some(new_episode)
        && matches!(entry.status, AnimeStatus::Watching | AnimeStatus::PlanToWatch)
    {
        Some(AnimeStatus::Completed)
    } else if new_episode > 0 && entry.status == AnimeStatus::PlanToWatch {
        Some(AnimeStatus::Watching)
    } else {
        None
    }
}

fn status_label(status: AnimeStatus) -> &'static str {
    match status {
        AnimeStatus::Watching => "Currently Watching",
        AnimeStatus::Completed => "Completed",
        AnimeStatus::OnHold => "On Hold",
        AnimeStatus::Dropped => "Dropped",
        AnimeStatus::PlanToWatch => "Plan to Watch",
    }
}

fn emit_anime_list_updated(app: &AppHandle, service: ServiceKind, reason: &str) {
    let _ = app.emit(
        EVENT_ANIME_LIST_UPDATED,
        &AnimeListUpdatedPayload {
            service,
            reason: reason.to_string(),
        },
    );
    if let Some(state) = app.try_state::<AppState>() {
        crate::refresh_tray_menu(app, state.inner());
        crate::jump_list::refresh_jump_list_async(state.db.clone());
    }
}

/// Default GitHub repository (`owner/repo`) used for checking releases when no custom override is set.
pub const DEFAULT_GITHUB_REPO: &str = "ChradorV2/Beryl";

#[derive(Debug, Clone, Deserialize)]
struct GitHubReleaseAsset {
    name: String,
    browser_download_url: String,
    #[serde(default)]
    size: u64,
}

#[derive(Debug, Clone, Deserialize)]
struct GitHubReleaseResponse {
    tag_name: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    body: Option<String>,
    html_url: String,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    assets: Vec<GitHubReleaseAsset>,
}

/// Returns the current application version compiled into the binary (`Cargo.toml`).
#[tauri::command]
pub fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Checks the latest published GitHub Release for the configured repository.
#[tauri::command]
pub async fn check_for_updates(
    state: State<'_, AppState>,
    repo_override: Option<String>,
) -> Result<UpdateCheckResult, String> {
    let configured_repo = if let Some(override_val) = repo_override
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
    {
        override_val
    } else {
        let from_settings = state
            .db
            .load_settings()
            .ok()
            .and_then(|s| s.github_repo)
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());
        from_settings.unwrap_or_else(|| DEFAULT_GITHUB_REPO.to_string())
    };

    let normalized_repo = normalize_github_repo(&configured_repo).map_err(err_str)?;
    let api_url = format!("https://api.github.com/repos/{normalized_repo}/releases/latest");

    let client = reqwest::Client::builder()
        .user_agent(concat!("Beryl/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(err_str)?;

    let response = client
        .get(&api_url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|err| format!("Failed to reach GitHub: {err}"))?;

    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Err(format!(
            "No published GitHub release found for {normalized_repo}."
        ));
    }
    if response.status() == reqwest::StatusCode::FORBIDDEN {
        return Err("GitHub API rate limit reached. Try again later.".to_string());
    }
    if !response.status().is_success() {
        return Err(format!(
            "GitHub returned HTTP {} while checking {normalized_repo}.",
            response.status().as_u16()
        ));
    }

    let release: GitHubReleaseResponse = response
        .json()
        .await
        .map_err(|err| format!("Failed to parse GitHub release response: {err}"))?;

    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let latest_version = release
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    let update_available = is_newer_version(&current_version, &latest_version);
    let selected_asset =
        select_windows_release_asset_for_mode(&release.assets, crate::is_running_portable());

    Ok(UpdateCheckResult {
        current_version,
        latest_version,
        update_available,
        release_name: release
            .name
            .map(|n| n.trim().to_string())
            .filter(|n| !n.is_empty()),
        release_notes: release
            .body
            .map(|b| b.trim().to_string())
            .filter(|b| !b.is_empty()),
        release_url: release.html_url,
        published_at: release.published_at,
        asset_name: selected_asset.as_ref().map(|a| a.name.clone()),
        asset_download_url: selected_asset
            .as_ref()
            .map(|a| a.browser_download_url.clone()),
        asset_size: selected_asset.as_ref().map(|a| a.size),
        repo: normalized_repo,
    })
}

/// Downloads a verified GitHub release installer/executable to temp and launches it,
/// exiting Beryl cleanly so Windows installers can replace the running binary.
#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    download_url: String,
    asset_name: String,
) -> Result<UpdateInstallResult, String> {
    let valid_url = validate_github_download_url(&download_url).map_err(err_str)?;
    let safe_name = sanitize_update_asset_name(&asset_name).map_err(err_str)?;

    let client = reqwest::Client::builder()
        .user_agent(concat!("Beryl/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(err_str)?;

    let response = client
        .get(&valid_url)
        .send()
        .await
        .map_err(|err| format!("Failed to download update: {err}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "Update download failed with HTTP {}.",
            response.status().as_u16()
        ));
    }

    let bytes = response
        .bytes()
        .await
        .map_err(|err| format!("Failed to read downloaded update: {err}"))?;
    if bytes.is_empty() {
        return Err("Downloaded update file was empty.".to_string());
    }

    let dest_path = std::env::temp_dir().join(format!("beryl-update-{safe_name}"));
    tokio::fs::write(&dest_path, &bytes)
        .await
        .map_err(|err| format!("Failed to save downloaded update: {err}"))?;

    if let Ok(data_root) = crate::resolve_data_root(&app) {
        let _ = crate::write_pending_update_focus_marker(&data_root);
        let _ = crate::write_pending_whats_new_marker(&data_root, env!("CARGO_PKG_VERSION"));
    }

    launch_windows_update(&dest_path, &safe_name)
        .map_err(|err| format!("Downloaded update, but failed to launch updater: {err}"))?;

    let app_for_exit = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(350)).await;
        app_for_exit.exit(0);
    });

    Ok(UpdateInstallResult {
        downloaded_path: dest_path.to_string_lossy().to_string(),
        asset_name: safe_name,
        launched: true,
    })
}

/// Returns one-time GitHub Release notes if Beryl just launched after an in-app update.
#[tauri::command]
pub async fn get_pending_whats_new(
    app: AppHandle,
    state: State<'_, AppState>,
    repo_override: Option<String>,
) -> Result<Option<WhatsNewInfo>, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let Ok(data_root) = crate::resolve_data_root(&app) else {
        return Ok(None);
    };
    let Some(marker) = crate::read_pending_whats_new_marker(
        &data_root,
        &current_version,
        Utc::now().timestamp(),
    ) else {
        return Ok(None);
    };

    let configured_repo = if let Some(override_val) = repo_override
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
    {
        override_val
    } else {
        state
            .db
            .load_settings()
            .ok()
            .and_then(|s| s.github_repo)
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| DEFAULT_GITHUB_REPO.to_string())
    };
    let normalized_repo = normalize_github_repo(&configured_repo).map_err(err_str)?;

    let client = reqwest::Client::builder()
        .user_agent(concat!("Beryl/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(err_str)?;

    let candidate_urls = [
        format!("https://api.github.com/repos/{normalized_repo}/releases/tags/v{current_version}"),
        format!("https://api.github.com/repos/{normalized_repo}/releases/tags/{current_version}"),
        format!("https://api.github.com/repos/{normalized_repo}/releases/latest"),
    ];

    let mut matched_release: Option<GitHubReleaseResponse> = None;
    for url in &candidate_urls {
        let resp = match client
            .get(url)
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
        {
            Ok(r) => r,
            Err(_) => continue,
        };
        if !resp.status().is_success() {
            continue;
        }
        if let Ok(parsed) = resp.json::<GitHubReleaseResponse>().await {
            matched_release = Some(parsed);
            break;
        }
    }

    let previous_version = Some(marker.previous_version).filter(|s| !s.trim().is_empty());

    if let Some(release) = matched_release {
        let notes = release
            .body
            .map(|b| b.trim().to_string())
            .filter(|b| !b.is_empty())
            .unwrap_or_else(|| format!("Updated Beryl to v{current_version}."));
        return Ok(Some(WhatsNewInfo {
            version: current_version,
            previous_version,
            release_name: release
                .name
                .map(|n| n.trim().to_string())
                .filter(|n| !n.is_empty()),
            release_notes: notes,
            release_url: release.html_url,
            published_at: release.published_at,
        }));
    }

    Ok(Some(WhatsNewInfo {
        version: current_version.clone(),
        previous_version,
        release_name: Some(format!("Beryl v{current_version}")),
        release_notes: format!(
            "Beryl has been updated to v{current_version}. Open the GitHub release page to view the full changelog."
        ),
        release_url: format!(
            "https://github.com/{normalized_repo}/releases/tag/v{current_version}"
        ),
        published_at: None,
    }))
}

/// Clears the one-time post-update What's New marker so the recap does not reopen.
#[tauri::command]
pub fn dismiss_pending_whats_new(app: AppHandle) -> Result<(), String> {
    if let Ok(data_root) = crate::resolve_data_root(&app) {
        crate::clear_pending_whats_new_marker(&data_root);
    }
    Ok(())
}

fn normalize_github_repo(raw: &str) -> Result<String, anyhow::Error> {
    let trimmed = raw.trim().trim_end_matches('/');
    let stripped = trimmed
        .strip_prefix("https://github.com/")
        .or_else(|| trimmed.strip_prefix("http://github.com/"))
        .or_else(|| trimmed.strip_prefix("github.com/"))
        .unwrap_or(trimmed);
    let cleaned = stripped.strip_suffix(".git").unwrap_or(stripped).trim_matches('/');
    let parts: Vec<&str> = cleaned.split('/').collect();
    if parts.len() != 2 || parts[0].is_empty() || parts[1].is_empty() {
        anyhow::bail!("Expected GitHub repository in owner/repo format.");
    }
    let valid_seg = |s: &str| {
        !s.is_empty()
            && s != "."
            && s != ".."
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    };
    if !valid_seg(parts[0]) || !valid_seg(parts[1]) {
        anyhow::bail!("GitHub repository contains invalid characters.");
    }
    Ok(format!("{}/{}", parts[0], parts[1]))
}

fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let core = trimmed.split(['-', '+']).next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch))
}

fn is_newer_version(current: &str, latest: &str) -> bool {
    match (parse_semver(current), parse_semver(latest)) {
        (Some(cur), Some(lat)) => lat > cur,
        _ => !latest.trim().is_empty() && latest.trim() != current.trim(),
    }
}

fn select_windows_release_asset_for_mode(
    assets: &[GitHubReleaseAsset],
    portable: bool,
) -> Option<GitHubReleaseAsset> {
    let mut best: Option<(u8, &GitHubReleaseAsset)> = None;
    for asset in assets {
        let lower = asset.name.to_ascii_lowercase();
        let rank = if portable {
            if lower.ends_with("-portable.zip") || lower.ends_with("_portable.zip") {
                Some(4)
            } else if lower.ends_with("-setup.exe") || lower.ends_with("_setup.exe") {
                Some(3)
            } else if lower.ends_with(".msi") {
                Some(2)
            } else if lower.ends_with(".exe") {
                Some(1)
            } else {
                None
            }
        } else if lower.ends_with("-setup.exe") || lower.ends_with("_setup.exe") {
            Some(3)
        } else if lower.ends_with(".msi") {
            Some(2)
        } else if lower.ends_with(".exe") {
            Some(1)
        } else {
            None
        };
        if let Some(score) = rank {
            if best.map(|(b, _)| score > b).unwrap_or(true) {
                best = Some((score, asset));
            }
        }
    }
    best.map(|(_, a)| a.clone())
}

#[cfg(test)]
fn select_windows_release_asset(assets: &[GitHubReleaseAsset]) -> Option<GitHubReleaseAsset> {
    select_windows_release_asset_for_mode(assets, false)
}

fn build_windows_installer_launch_args(
    dest_path: &std::path::Path,
    safe_name: &str,
) -> (String, Vec<String>) {
    let lower = safe_name.to_ascii_lowercase();
    if lower.ends_with("-setup.exe") || lower.ends_with("_setup.exe") {
        // Tauri NSIS passive in-place update: skips wizard/uninstall prompts and relaunches Beryl.
        (
            dest_path.to_string_lossy().to_string(),
            vec![
                "/P".to_string(),
                "/R".to_string(),
                "/UPDATE".to_string(),
            ],
        )
    } else if lower.ends_with(".msi") {
        (
            "msiexec.exe".to_string(),
            vec![
                "/i".to_string(),
                dest_path.to_string_lossy().to_string(),
                "/qb".to_string(),
            ],
        )
    } else {
        (dest_path.to_string_lossy().to_string(), Vec::new())
    }
}

fn launch_windows_update(dest_path: &std::path::Path, safe_name: &str) -> Result<(), anyhow::Error> {
    let lower = safe_name.to_ascii_lowercase();
    if lower.ends_with("-portable.zip") || lower.ends_with("_portable.zip") {
        return launch_portable_zip_self_update(dest_path);
    }

    let (program, args) = build_windows_installer_launch_args(dest_path, safe_name);
    let mut cmd = std::process::Command::new(&program);
    cmd.args(&args);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        cmd.creation_flags(DETACHED_PROCESS);
    }
    cmd.spawn()
        .with_context(|| format!("Failed to spawn updater `{program}`"))?;
    Ok(())
}

fn launch_portable_zip_self_update(zip_path: &std::path::Path) -> Result<(), anyhow::Error> {
    let exe_path = std::env::current_exe().context("Failed to locate running Beryl executable")?;
    let target_dir = exe_path
        .parent()
        .ok_or_else(|| anyhow::anyhow!("Failed to determine Beryl install directory"))?;
    let current_pid = std::process::id();

    let script_path = std::env::temp_dir().join(format!("beryl-portable-update-{current_pid}.ps1"));
    let script = r#"param(
  [Parameter(Mandatory=$true)][string]$ZipPath,
  [Parameter(Mandatory=$true)][string]$TargetDir,
  [Parameter(Mandatory=$true)][string]$ExePath,
  [Parameter(Mandatory=$true)][int]$WaitPid
)
for ($i = 0; $i -lt 60; $i++) {
  if (-not (Get-Process -Id $WaitPid -ErrorAction SilentlyContinue)) { break }
  Start-Sleep -Milliseconds 250
}
$extractDir = Join-Path ([System.IO.Path]::GetTempPath()) ("beryl-extract-" + [System.Guid]::NewGuid().ToString("N"))
try {
  Expand-Archive -LiteralPath $ZipPath -DestinationPath $extractDir -Force
  $newExe = Get-ChildItem -Path $extractDir -Recurse -Filter "beryl.exe" -File | Select-Object -First 1
  if ($newExe) {
    Copy-Item -LiteralPath $newExe.FullName -Destination $ExePath -Force
    $newReadme = Join-Path $newExe.DirectoryName "README.txt"
    if (Test-Path -LiteralPath $newReadme) {
      Copy-Item -LiteralPath $newReadme -Destination (Join-Path $TargetDir "README.txt") -Force
    }
  }
} finally {
  Remove-Item -LiteralPath $extractDir -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $ZipPath -Force -ErrorAction SilentlyContinue
}
if (Test-Path -LiteralPath $ExePath) {
  Start-Process -FilePath $ExePath -ArgumentList "--focus"
}
Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue
"#;
    std::fs::write(&script_path, script)
        .context("Failed to write temporary portable updater script")?;

    let mut cmd = std::process::Command::new("powershell.exe");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-WindowStyle",
        "Hidden",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        &script_path.to_string_lossy(),
        "-ZipPath",
        &zip_path.to_string_lossy(),
        "-TargetDir",
        &target_dir.to_string_lossy(),
        "-ExePath",
        &exe_path.to_string_lossy(),
        "-WaitPid",
        &current_pid.to_string(),
    ]);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.spawn()
        .context("Failed to launch portable updater helper")?;
    Ok(())
}

fn validate_github_download_url(raw: &str) -> Result<String, anyhow::Error> {
    let parsed = url::Url::parse(raw.trim()).context("Invalid update download URL")?;
    if parsed.scheme() != "https" {
        anyhow::bail!("Update download URL must use HTTPS.");
    }
    let host = parsed
        .host_str()
        .map(|h| h.to_ascii_lowercase())
        .unwrap_or_default();
    let allowed = host == "github.com"
        || host.ends_with(".github.com")
        || host == "githubusercontent.com"
        || host.ends_with(".githubusercontent.com");
    if !allowed {
        anyhow::bail!("Update download URL must be hosted on GitHub.");
    }
    Ok(parsed.to_string())
}

fn sanitize_update_asset_name(raw: &str) -> Result<String, anyhow::Error> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
    {
        anyhow::bail!("Invalid update filename.");
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.ends_with(".exe")
        && !lower.ends_with(".msi")
        && !lower.ends_with("-portable.zip")
        && !lower.ends_with("_portable.zip")
    {
        anyhow::bail!("Update asset must be a Windows .exe, .msi, or portable .zip package.");
    }
    let sanitized: String = trimmed
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' ') {
                c
            } else {
                '_'
            }
        })
        .collect();
    Ok(sanitized)
}

fn err_str(err: impl std::fmt::Display) -> String {
    err.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn assert_send_sync<T: Send + Sync>() {}

    fn sample_catalog(service: ServiceKind, service_id: &str, title: &str) -> CatalogAnime {
        CatalogAnime {
            service,
            service_id: service_id.to_string(),
            mal_id: Some(52991),
            title: title.to_string(),
            title_english: Some(format!("{title} EN")),
            synopsis: Some("Travel north.".to_string()),
            episodes_total: Some(12),
            score: Some(9.2),
            genres: vec!["Adventure".to_string(), "Drama".to_string()],
            studio: Some("Madhouse".to_string()),
            season: Some("fall".to_string()),
            season_year: Some(2023),
            cover_url: Some("https://example.com/cover.jpg".to_string()),
            banner_url: None,
            airing_status: None,
            start_date: None,
            end_date: None,
            next_airing_episode: None,
            next_airing_at: None,
            media_type: Some("tv".to_string()),
        }
    }

    #[test]
    fn app_state_is_send_and_sync_and_dtos_serialize_camel_case() {
        assert_send_sync::<AppState>();

        let auth = AuthStatusMap {
            my_anime_list: ServiceAuthStatus {
                authenticated: true,
                username: Some("Chrador".into()),
            },
            ani_list: ServiceAuthStatus {
                authenticated: false,
                username: None,
            },
            kitsu: ServiceAuthStatus {
                authenticated: false,
                username: None,
            },
            local_only: ServiceAuthStatus {
                authenticated: true,
                username: None,
            },
        };
        let auth_json = serde_json::to_value(&auth).unwrap();
        assert_eq!(auth_json["myAnimeList"]["authenticated"], true);
        assert_eq!(auth_json["aniList"]["authenticated"], false);
        assert_eq!(auth_json["localOnly"]["authenticated"], true);

        let stats = compute_statistics(&[]);
        let stats_json = serde_json::to_value(&stats).unwrap();
        assert_eq!(stats_json["totalAnime"], 0);
        assert_eq!(stats_json["statusCounts"]["planToWatch"], 0);
        assert_eq!(stats_json["scoreDistribution"].as_array().unwrap().len(), 10);
    }

    #[test]
    fn add_anime_and_update_entry_handle_auto_status_history_and_sync_queue() {
        let db = Database::open_in_memory().unwrap();

        let added = add_anime_to_list_in_db(
            &db,
            ServiceKind::MyAnimeList,
            sample_catalog(ServiceKind::MyAnimeList, "52991", "Sousou no Frieren"),
            AnimeStatus::PlanToWatch,
        )
        .unwrap();

        assert_eq!(added.status, AnimeStatus::PlanToWatch);
        assert_eq!(added.episodes_watched, 0);
        assert_eq!(added.score, 0.0);

        let initial_ops = db.list_pending_sync_ops(ServiceKind::MyAnimeList).unwrap();
        assert_eq!(initial_ops.len(), 1);
        assert_eq!(initial_ops[0].status, Some(AnimeStatus::PlanToWatch));
        assert_eq!(initial_ops[0].episodes_watched, Some(0));

        // Progress from 0 -> 1 auto-transitions PlanToWatch -> Watching.
        let after_ep1 = update_anime_entry_in_db(
            &db,
            added.id,
            AnimePatch {
                episodes_watched: Some(1),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(after_ep1.episodes_watched, 1);
        assert_eq!(after_ep1.status, AnimeStatus::Watching);

        // Reaching episodes_total (12) auto-transitions Watching -> Completed, plus score/notes.
        let after_ep12 = update_anime_entry_in_db(
            &db,
            added.id,
            AnimePatch {
                episodes_watched: Some(99), // clamped to episodes_total = 12
                score: Some(9.5),
                notes: Some("  Masterpiece  ".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(after_ep12.episodes_watched, 12);
        assert_eq!(after_ep12.status, AnimeStatus::Completed);
        assert_eq!(after_ep12.score, 9.5);
        assert_eq!(after_ep12.notes.as_deref(), Some("Masterpiece"));

        let ops = db.list_pending_sync_ops(ServiceKind::MyAnimeList).unwrap();
        assert_eq!(ops.len(), 3);
        assert_eq!(ops[1].episodes_watched, Some(1));
        assert_eq!(ops[1].status, Some(AnimeStatus::Watching));
        assert_eq!(ops[2].episodes_watched, Some(12));
        assert_eq!(ops[2].status, Some(AnimeStatus::Completed));
        assert_eq!(ops[2].score, Some(9.5));
        assert_eq!(ops[2].notes.as_deref(), Some("Masterpiece"));

        let history = db.list_history(ServiceKind::MyAnimeList, None).unwrap();
        assert!(history.iter().any(|h| h.kind == "added"));
        assert!(history.iter().any(|h| h.kind == "episode"));
        assert!(history.iter().any(|h| h.kind == "status"));
        assert!(history.iter().any(|h| h.kind == "score"));
        assert!(history.iter().any(|h| h.kind == "notes"));
    }

    #[test]
    fn local_only_add_and_update_never_enqueue_pending_sync_ops() {
        let db = Database::open_in_memory().unwrap();
        let added = add_anime_to_list_in_db(
            &db,
            ServiceKind::LocalOnly,
            sample_catalog(ServiceKind::LocalOnly, "154587", "Frieren"),
            AnimeStatus::Watching,
        )
        .unwrap();
        let updated = update_anime_entry_in_db(
            &db,
            added.id,
            AnimePatch {
                episodes_watched: Some(4),
                score: Some(8.0),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(updated.episodes_watched, 4);
        assert!(db
            .list_pending_sync_ops(ServiceKind::LocalOnly)
            .unwrap()
            .is_empty());

        // Adding a LocalOnly catalog item to MyAnimeList uses mal_id as service_id and preserves
        // existing progress if the entry is already present with a different status.
        let mal_added = add_anime_to_list_in_db(
            &db,
            ServiceKind::MyAnimeList,
            sample_catalog(ServiceKind::LocalOnly, "154587", "Frieren"),
            AnimeStatus::PlanToWatch,
        )
        .unwrap();
        assert_eq!(mal_added.service, ServiceKind::MyAnimeList);
        assert_eq!(mal_added.service_id, "52991");

        update_anime_entry_in_db(
            &db,
            mal_added.id,
            AnimePatch {
                episodes_watched: Some(3),
                ..Default::default()
            },
        )
        .unwrap();

        let readded = add_anime_to_list_in_db(
            &db,
            ServiceKind::MyAnimeList,
            sample_catalog(ServiceKind::MyAnimeList, "52991", "Frieren"),
            AnimeStatus::OnHold,
        )
        .unwrap();
        assert_eq!(readded.id, mal_added.id);
        assert_eq!(readded.episodes_watched, 3);
        assert_eq!(readded.status, AnimeStatus::OnHold);
    }

    #[test]
    fn compute_statistics_aggregates_kpis_scores_statuses_and_top_genres() {
        let db = Database::open_in_memory().unwrap();

        let entries = vec![
            AnimeEntry {
                id: 1,
                service: ServiceKind::MyAnimeList,
                service_id: "1".into(),
                mal_id: Some(1),
                title: "Show A".into(),
                title_english: None,
                title_native: None,
                synonyms: vec![],
                status: AnimeStatus::Completed,
                episodes_watched: 24,
                episodes_total: Some(24),
                score: 9.0,
                mean_score: None,
                synopsis: None,
                genres: vec!["Action".into(), "Drama".into()],
                studio: None,
                season: None,
                season_year: None,
                cover_url: None,
                banner_url: None,
                local_episodes: vec![],
                notes: None,
                updated_at: 1,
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
            },
            AnimeEntry {
                id: 2,
                service: ServiceKind::MyAnimeList,
                service_id: "2".into(),
                mal_id: Some(2),
                title: "Show B".into(),
                title_english: None,
                title_native: None,
                synonyms: vec![],
                status: AnimeStatus::Watching,
                episodes_watched: 36,
                episodes_total: Some(50),
                score: 8.0,
                mean_score: None,
                synopsis: None,
                genres: vec!["Drama".into(), "Fantasy".into()],
                studio: None,
                season: None,
                season_year: None,
                cover_url: None,
                banner_url: None,
                local_episodes: vec![],
                notes: None,
                updated_at: 2,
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
            },
            AnimeEntry {
                id: 3,
                service: ServiceKind::MyAnimeList,
                service_id: "3".into(),
                mal_id: Some(3),
                title: "Show C".into(),
                title_english: None,
                title_native: None,
                synonyms: vec![],
                status: AnimeStatus::PlanToWatch,
                episodes_watched: 0,
                episodes_total: Some(12),
                score: 0.0,
                mean_score: None,
                synopsis: None,
                genres: vec!["Comedy".into()],
                studio: None,
                season: None,
                season_year: None,
                cover_url: None,
                banner_url: None,
                local_episodes: vec![],
                notes: None,
                updated_at: 3,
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
            },
        ];

        for e in &entries {
            db.upsert_anime(e).unwrap();
        }
        let stored = db.list_anime(ServiceKind::MyAnimeList, None).unwrap();
        let stats = compute_statistics(&stored);

        assert_eq!(stats.total_anime, 3);
        assert_eq!(stats.total_episodes_watched, 60);
        assert!((stats.estimated_days_watched - 1.0).abs() < 1e-6);
        assert_eq!(stats.scored_count, 2);
        assert!((stats.mean_score - 8.5).abs() < 1e-6);
        assert_eq!(stats.status_counts.completed, 1);
        assert_eq!(stats.status_counts.watching, 1);
        assert_eq!(stats.status_counts.plan_to_watch, 1);
        assert_eq!(stats.status_counts.on_hold, 0);
        assert_eq!(stats.status_counts.dropped, 0);

        assert_eq!(stats.score_distribution[7].score, 8);
        assert_eq!(stats.score_distribution[7].count, 1);
        assert_eq!(stats.score_distribution[8].score, 9);
        assert_eq!(stats.score_distribution[8].count, 1);
        assert_eq!(stats.top_genres[0], GenreStat { genre: "Drama".into(), count: 2 });
    }

    #[test]
    fn validate_local_episode_path_checks_db_membership_and_regular_file_on_disk() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open_in_memory().unwrap();
        let entry = add_anime_to_list_in_db(
            &db,
            ServiceKind::MyAnimeList,
            sample_catalog(ServiceKind::MyAnimeList, "52991", "Sousou no Frieren"),
            AnimeStatus::Watching,
        )
        .unwrap();

        let tracked_file = dir.path().join("Frieren - 06.mkv");
        std::fs::write(&tracked_file, b"video").unwrap();
        let untracked_file = dir.path().join("untracked.mkv");
        std::fs::write(&untracked_file, b"video").unwrap();
        let tracked_dir = dir.path().join("SomeFolder");
        std::fs::create_dir_all(&tracked_dir).unwrap();
        let missing_file = dir.path().join("deleted.mkv");

        db.replace_local_episodes(
            entry.id,
            &[
                LocalEpisode {
                    anime_id: entry.id,
                    episode_number: 6,
                    file_path: tracked_file.to_string_lossy().into_owned(),
                    file_size: 5,
                },
                LocalEpisode {
                    anime_id: entry.id,
                    episode_number: 7,
                    file_path: missing_file.to_string_lossy().into_owned(),
                    file_size: 5,
                },
                LocalEpisode {
                    anime_id: entry.id,
                    episode_number: 8,
                    file_path: tracked_dir.to_string_lossy().into_owned(),
                    file_size: 0,
                },
            ],
        )
        .unwrap();

        assert!(validate_local_episode_path(&db, "").is_err());
        assert!(validate_local_episode_path(&db, &untracked_file.to_string_lossy())
            .unwrap_err()
            .to_string()
            .contains("unrecognized"));

        let missing_err = validate_local_episode_path(&db, &missing_file.to_string_lossy())
            .unwrap_err()
            .to_string();
        assert_eq!(
            missing_err,
            "Episode file not found on disk — try rescanning your library"
        );

        let dir_err = validate_local_episode_path(&db, &tracked_dir.to_string_lossy())
            .unwrap_err()
            .to_string();
        assert_eq!(
            dir_err,
            "Episode file not found on disk — try rescanning your library"
        );

        let ok = validate_local_episode_path(&db, &tracked_file.to_string_lossy()).unwrap();
        assert_eq!(ok, tracked_file.to_string_lossy());
        let forward = tracked_file.to_string_lossy().replace('\\', "/");
        assert!(validate_local_episode_path(&db, &forward).is_ok());
    }

    #[tokio::test]
    async fn cached_detail_banner_never_hits_network_until_resolve_detail_banner_runs() {
        use std::sync::atomic::AtomicUsize;
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let hits = Arc::new(AtomicUsize::new(0));
        let hits_srv = Arc::clone(&hits);
        let base_url = format!("http://{addr}");
        let base_srv = base_url.clone();

        tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else {
                    break;
                };
                hits_srv.fetch_add(1, Ordering::SeqCst);
                let origin = base_srv.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = stream.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let (content_type, body) = if req.starts_with("POST ") {
                        let json = serde_json::json!({
                            "data": { "Media": { "bannerImage": format!("{origin}/b.png") } }
                        })
                        .to_string();
                        ("application/json", json.into_bytes())
                    } else {
                        (
                            "image/png",
                            vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 1, 2],
                        )
                    };
                    let head = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    );
                    let _ = stream.write_all(head.as_bytes()).await;
                    let _ = stream.write_all(&body).await;
                    let _ = stream.shutdown().await;
                });
            }
        });

        let tmp = tempfile::tempdir().unwrap();
        let db = Database::open_in_memory().unwrap();
        let cache = MediaCache::with_anilist_url(
            tmp.path().join("cache"),
            4,
            format!("{base_url}/graphql"),
        );

        let entry = add_anime_to_list_in_db(
            &db,
            ServiceKind::MyAnimeList,
            sample_catalog(ServiceKind::MyAnimeList, "52991", "Sousou no Frieren"),
            AnimeStatus::Watching,
        )
        .unwrap();

        // Disk-only lookup used by get_anime_detail must return None with 0 network requests.
        assert_eq!(find_cached_detail_banner(&db, &cache, &entry).await, None);
        assert_eq!(hits.load(Ordering::SeqCst), 0);

        // Background resolve_anime_banner helper performs lookup + download and caches on disk.
        let resolved = resolve_detail_banner(&db, &cache, &entry)
            .await
            .expect("banner should resolve");
        assert!(resolved.exists());
        assert_eq!(hits.load(Ordering::SeqCst), 2);

        // Subsequent get_anime_detail lookup serves from disk immediately with 0 extra HTTP calls.
        let cached = find_cached_detail_banner(&db, &cache, &entry)
            .await
            .expect("banner should now hit disk cache");
        assert_eq!(cached, resolved);
        assert_eq!(hits.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn import_public_mal_entries_upserts_without_duplicating_and_logs_history() {
        let db = Database::open_in_memory().unwrap();
        let entry = AnimeEntry {
            id: 0,
            service: ServiceKind::MyAnimeList,
            service_id: "52991".into(),
            mal_id: Some(52991),
            title: "Sousou no Frieren".into(),
            title_english: Some("Frieren".into()),
            title_native: None,
            synonyms: vec![],
            status: AnimeStatus::Watching,
            episodes_watched: 12,
            episodes_total: Some(28),
            score: 9.0,
            mean_score: None,
            synopsis: None,
            genres: vec!["Adventure".into()],
            studio: Some("Madhouse".into()),
            season: Some("fall".into()),
            season_year: Some(2023),
            cover_url: Some("https://cdn.myanimelist.net/images/anime/1015/138006.jpg".into()),
            banner_url: None,
            local_episodes: vec![],
            notes: None,
            updated_at: 1_700_000_000,
            airing_status: Some(crate::models::AiringStatus::CurrentlyAiring),
            start_date: Some("2023-09-29".into()),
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

        let first =
            import_public_mal_entries_into_db(&db, "Chrador", std::slice::from_ref(&entry))
                .unwrap();
        assert_eq!(first.username, "Chrador");
        assert_eq!(first.imported_count, 1);

        let mut updated = entry.clone();
        updated.episodes_watched = 14;
        let second = import_public_mal_entries_into_db(&db, "Chrador", &[updated]).unwrap();
        assert_eq!(second.imported_count, 1);

        let list = db.list_anime(ServiceKind::MyAnimeList, None).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].episodes_watched, 14);
        assert_eq!(list[0].airing_status, Some(crate::models::AiringStatus::CurrentlyAiring));

        let history = db.list_history(ServiceKind::MyAnimeList, None).unwrap();
        assert_eq!(history.len(), 2);
        assert_eq!(history[0].source, "import");
    }

    #[test]
    fn anime_rec_exclusions_allow_plan_to_watch_and_exclude_other_statuses() {
        let mut completed = sample_catalog(ServiceKind::MyAnimeList, "1", "Done Show");
        completed.mal_id = Some(1);
        let mut ptw = sample_catalog(ServiceKind::MyAnimeList, "2", "Planned Show");
        ptw.mal_id = Some(2);
        let mut dropped = sample_catalog(ServiceKind::MyAnimeList, "3", "Dropped Show");
        dropped.mal_id = Some(3);

        let db = Database::open_in_memory().unwrap();
        add_anime_to_list_in_db(&db, ServiceKind::MyAnimeList, completed, AnimeStatus::Completed).unwrap();
        add_anime_to_list_in_db(&db, ServiceKind::MyAnimeList, ptw, AnimeStatus::PlanToWatch).unwrap();
        add_anime_to_list_in_db(&db, ServiceKind::MyAnimeList, dropped, AnimeStatus::Dropped).unwrap();

        let library = db.list_anime(ServiceKind::MyAnimeList, None).unwrap();
        let (ex_mal, ex_svc, ex_titles) = build_anime_rec_exclusions(&library);
        assert!(ex_mal.contains(&1));
        assert!(ex_mal.contains(&3));
        assert!(!ex_mal.contains(&2));
        assert!(!ex_svc.contains("2"));
        assert!(ex_titles.contains("doneshow"));
        assert!(!ex_titles.contains("plannedshow"));
    }

    #[test]
    fn rewatch_lifecycle_persists_auto_increments_and_enqueues_mal_sync() {
        let db = Database::open_in_memory().unwrap();
        let mut cat = sample_catalog(ServiceKind::MyAnimeList, "52991", "Sousou no Frieren");
        cat.episodes_total = Some(12);
        let entry = add_anime_to_list_in_db(&db, ServiceKind::MyAnimeList, cat, AnimeStatus::Completed)
            .unwrap();

        // Start rewatch: watching again from episode 0 with is_rewatching = true.
        let started = update_anime_entry_in_db(
            &db,
            entry.id,
            AnimePatch {
                status: Some(AnimeStatus::Watching),
                episodes_watched: Some(0),
                is_rewatching: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(started.is_rewatching);
        assert_eq!(started.num_times_rewatched, 0);

        // Finishing the final episode completes the rewatch and increments times rewatched.
        let finished = update_anime_entry_in_db(
            &db,
            entry.id,
            AnimePatch {
                episodes_watched: Some(12),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(!finished.is_rewatching);
        assert_eq!(finished.num_times_rewatched, 1);
        assert_eq!(finished.status, AnimeStatus::Completed);

        let ops = db.list_pending_sync_ops(ServiceKind::MyAnimeList).unwrap();
        let last = ops.last().unwrap();
        assert_eq!(last.is_rewatching, Some(false));
        assert_eq!(last.num_times_rewatched, Some(1));
    }

    #[test]
    fn resolve_anime_folder_path_prefers_override_then_local_episode_parent() {
        let dir = tempfile::tempdir().unwrap();
        let assigned = dir.path().join("AssignedDir");
        let ep_dir = dir.path().join("EpDir");
        std::fs::create_dir_all(&assigned).unwrap();
        std::fs::create_dir_all(&ep_dir).unwrap();
        let ep_file = ep_dir.join("Frieren - 01.mkv");
        std::fs::write(&ep_file, b"vid").unwrap();

        let db = Database::open_in_memory().unwrap();
        let entry = add_anime_to_list_in_db(
            &db,
            ServiceKind::MyAnimeList,
            sample_catalog(ServiceKind::MyAnimeList, "52991", "Frieren"),
            AnimeStatus::Watching,
        )
        .unwrap();

        assert!(resolve_anime_folder_path(&db, entry.id).is_err());

        db.replace_local_episodes(
            entry.id,
            &[LocalEpisode {
                anime_id: entry.id,
                episode_number: 1,
                file_path: ep_file.to_string_lossy().into_owned(),
                file_size: 3,
            }],
        )
        .unwrap();
        assert_eq!(resolve_anime_folder_path(&db, entry.id).unwrap(), ep_dir);

        set_anime_override_in_db(
            &db,
            AnimeOverride {
                anime_id: entry.id,
                assigned_folder: Some(assigned.to_string_lossy().into_owned()),
                custom_aliases: vec![],
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(resolve_anime_folder_path(&db, entry.id).unwrap(), assigned);
    }

    #[test]
    fn updater_helpers_validate_github_repos_semver_assets_and_urls() {
        assert_eq!(
            normalize_github_repo("bugra/beryl").unwrap(),
            "bugra/beryl"
        );
        assert_eq!(
            normalize_github_repo("https://github.com/bugra/beryl.git").unwrap(),
            "bugra/beryl"
        );
        assert!(normalize_github_repo("not-a-repo").is_err());
        assert!(normalize_github_repo("../bad/repo").is_err());

        assert!(is_newer_version("0.1.0", "0.2.0"));
        assert!(is_newer_version("0.1.0", "v0.1.1"));
        assert!(is_newer_version("0.9.9", "1.0.0"));
        assert!(!is_newer_version("0.1.0", "0.1.0"));
        assert!(!is_newer_version("0.2.0", "0.1.9"));

        let assets = vec![
            GitHubReleaseAsset {
                name: "Beryl_0.2.0.dmg".into(),
                browser_download_url: "https://github.com/bugra/beryl/releases/download/v0.2.0/Beryl_0.2.0.dmg".into(),
                size: 100,
            },
            GitHubReleaseAsset {
                name: "beryl.exe".into(),
                browser_download_url: "https://github.com/bugra/beryl/releases/download/v0.2.0/beryl.exe".into(),
                size: 200,
            },
            GitHubReleaseAsset {
                name: "Beryl_0.2.0_x64_en-US.msi".into(),
                browser_download_url: "https://github.com/bugra/beryl/releases/download/v0.2.0/Beryl_0.2.0_x64_en-US.msi".into(),
                size: 300,
            },
            GitHubReleaseAsset {
                name: "Beryl_0.2.0_x64-setup.exe".into(),
                browser_download_url: "https://github.com/bugra/beryl/releases/download/v0.2.0/Beryl_0.2.0_x64-setup.exe".into(),
                size: 400,
            },
        ];
        assert_eq!(
            select_windows_release_asset(&assets).unwrap().name,
            "Beryl_0.2.0_x64-setup.exe"
        );

        assert!(validate_github_download_url(
            "https://github.com/bugra/beryl/releases/download/v0.2.0/Beryl_0.2.0_x64-setup.exe"
        )
        .is_ok());
        assert!(validate_github_download_url(
            "https://objects.githubusercontent.com/github-production-release-asset-123/setup.exe"
        )
        .is_ok());
        assert!(validate_github_download_url("http://github.com/bugra/beryl/setup.exe").is_err());
        assert!(validate_github_download_url("https://evil.example.com/setup.exe").is_err());

        assert_eq!(
            sanitize_update_asset_name("Beryl_0.2.0_x64-setup.exe").unwrap(),
            "Beryl_0.2.0_x64-setup.exe"
        );
        assert_eq!(
            sanitize_update_asset_name("Beryl_0.2.0_x64-portable.zip").unwrap(),
            "Beryl_0.2.0_x64-portable.zip"
        );
        assert!(sanitize_update_asset_name("../setup.exe").is_err());
        assert!(sanitize_update_asset_name("Beryl.zip").is_err());

        // Portable mode prefers -portable.zip over installers
        let mut portable_assets = assets.clone();
        portable_assets.push(GitHubReleaseAsset {
            name: "Beryl_0.2.0_x64-portable.zip".into(),
            browser_download_url:
                "https://github.com/bugra/beryl/releases/download/v0.2.0/Beryl_0.2.0_x64-portable.zip"
                    .into(),
            size: 500,
        });
        assert_eq!(
            select_windows_release_asset_for_mode(&portable_assets, false)
                .unwrap()
                .name,
            "Beryl_0.2.0_x64-setup.exe"
        );
        assert_eq!(
            select_windows_release_asset_for_mode(&portable_assets, true)
                .unwrap()
                .name,
            "Beryl_0.2.0_x64-portable.zip"
        );

        let (nsis_prog, nsis_args) = build_windows_installer_launch_args(
            std::path::Path::new(r"C:\Temp\beryl-update-Beryl_0.2.0_x64-setup.exe"),
            "Beryl_0.2.0_x64-setup.exe",
        );
        assert_eq!(nsis_prog, r"C:\Temp\beryl-update-Beryl_0.2.0_x64-setup.exe");
        assert_eq!(nsis_args, vec!["/P", "/R", "/UPDATE"]);

        let (msi_prog, msi_args) = build_windows_installer_launch_args(
            std::path::Path::new(r"C:\Temp\beryl-update-Beryl_0.2.0_x64_en-US.msi"),
            "Beryl_0.2.0_x64_en-US.msi",
        );
        assert_eq!(msi_prog, "msiexec.exe");
        assert_eq!(
            msi_args,
            vec!["/i", r"C:\Temp\beryl-update-Beryl_0.2.0_x64_en-US.msi", "/qb"]
        );
    }

    #[test]
    fn windows_startup_command_formats_normal_and_minimized_args() {
        let exe = std::path::Path::new(r"C:\Program Files\Beryl\beryl.exe");
        assert_eq!(
            format_windows_startup_command(exe, false),
            r#""C:\Program Files\Beryl\beryl.exe""#
        );
        assert_eq!(
            format_windows_startup_command(exe, true),
            r#""C:\Program Files\Beryl\beryl.exe" --minimized"#
        );

        let legacy: AppSettings = serde_json::from_str(r#"{"launchOnStartup":true}"#).unwrap();
        assert!(legacy.launch_on_startup);
        assert!(!legacy.start_minimized);
    }

    #[test]
    fn recognition_toast_xml_and_icon_asset_are_well_formed() {
        let dir = tempfile::tempdir().unwrap();
        let icon_path = ensure_toast_icon(dir.path()).expect("should write embedded Beryl icon");
        assert!(icon_path.is_file());
        assert!(std::fs::metadata(&icon_path).unwrap().len() > 100);

        let xml_sound = build_recognition_toast_xml("Now Watching & <Test>", "Ep 1 \"Sub\"", false);
        assert!(xml_sound.contains("Now Watching &amp; &lt;Test&gt;"));
        assert!(xml_sound.contains("Ep 1 &quot;Sub&quot;"));
        assert!(xml_sound.contains("ms-winsoundevent:Notification.Default"));

        let xml_muted = build_recognition_toast_xml("Title", "Body", true);
        assert!(xml_muted.contains(r#"<audio silent="true"/>"#));
    }

    #[test]
    fn manga_read_url_persists_validates_clears_and_skips_remote_sync_queue() {
        let db = Database::open_in_memory().unwrap();
        let added = add_manga_to_list_in_db(
            &db,
            ServiceKind::MyAnimeList,
            CatalogManga {
                service: ServiceKind::MyAnimeList,
                service_id: "90125".into(),
                mal_id: Some(90125),
                title: "Kaguya-sama".into(),
                title_english: None,
                synopsis: None,
                chapters_total: Some(281),
                volumes_total: Some(28),
                score: Some(8.9),
                genres: vec![],
                authors: vec![],
                media_type: Some("manga".into()),
                publishing_status: None,
                start_date: None,
                end_date: None,
                cover_url: None,
            },
            MangaStatus::Reading,
        )
        .unwrap();

        // Drain initial add op so we can assert read_url updates do not enqueue remote sync ops.
        for op in db.list_pending_manga_sync_ops(ServiceKind::MyAnimeList).unwrap() {
            db.remove_manga_sync_op(op.id).unwrap();
        }

        // Reject invalid schemes
        assert!(update_manga_entry_in_db(
            &db,
            added.id,
            MangaPatch {
                read_url: Some("javascript:alert(1)".into()),
                ..Default::default()
            }
        )
        .is_err());

        // Save valid https URL
        let saved = update_manga_entry_in_db(
            &db,
            added.id,
            MangaPatch {
                read_url: Some("https://mangadex.org/title/kaguya".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(
            saved.read_url.as_deref(),
            Some("https://mangadex.org/title/kaguya")
        );
        assert!(db
            .list_pending_manga_sync_ops(ServiceKind::MyAnimeList)
            .unwrap()
            .is_empty());

        // Remote upsert without read_url preserves custom read_url
        let mut remote = saved.clone();
        remote.read_url = None;
        remote.chapters_read = 12;
        db.upsert_manga(&remote).unwrap();
        let after_sync = db.get_manga(added.id).unwrap().unwrap();
        assert_eq!(after_sync.chapters_read, 12);
        assert_eq!(
            after_sync.read_url.as_deref(),
            Some("https://mangadex.org/title/kaguya")
        );

        // Clearing read_url removes it from SQLite
        let cleared = update_manga_entry_in_db(
            &db,
            added.id,
            MangaPatch {
                read_url: Some("   ".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(cleared.read_url, None);
    }

    #[test]
    fn count_pending_sync_ops_tracks_anime_and_mal_manga_queues() {
        let db = Database::open_in_memory().unwrap();
        assert_eq!(count_pending_sync_ops(&db, ServiceKind::MyAnimeList), 0);
        assert!(!has_pending_sync_ops(&db, ServiceKind::MyAnimeList));

        let _anime = add_anime_to_list_in_db(
            &db,
            ServiceKind::MyAnimeList,
            CatalogAnime {
                service: ServiceKind::MyAnimeList,
                service_id: "52991".into(),
                mal_id: Some(52991),
                title: "Frieren".into(),
                title_english: None,
                synopsis: None,
                episodes_total: Some(28),
                score: Some(9.3),
                genres: vec![],
                studio: None,
                season: None,
                season_year: None,
                cover_url: None,
                banner_url: None,
                airing_status: None,
                start_date: None,
                end_date: None,
                next_airing_episode: None,
                next_airing_at: None,
                media_type: None,
            },
            AnimeStatus::Watching,
        )
        .unwrap();
        assert_eq!(count_pending_sync_ops(&db, ServiceKind::MyAnimeList), 1);
        assert!(has_pending_sync_ops(&db, ServiceKind::MyAnimeList));

        let _manga = add_manga_to_list_in_db(
            &db,
            ServiceKind::MyAnimeList,
            CatalogManga {
                service: ServiceKind::MyAnimeList,
                service_id: "126287".into(),
                mal_id: Some(126287),
                title: "Frieren Manga".into(),
                title_english: None,
                synopsis: None,
                chapters_total: None,
                volumes_total: None,
                score: Some(8.9),
                genres: vec![],
                authors: vec![],
                media_type: Some("manga".into()),
                publishing_status: None,
                start_date: None,
                end_date: None,
                cover_url: None,
            },
            MangaStatus::Reading,
        )
        .unwrap();
        assert_eq!(count_pending_sync_ops(&db, ServiceKind::MyAnimeList), 2);
        assert_eq!(count_pending_sync_ops(&db, ServiceKind::LocalOnly), 0);
        assert!(!has_pending_sync_ops(&db, ServiceKind::LocalOnly));
    }

    #[test]
    fn auto_fill_and_editable_user_dates_for_anime_and_manga() {
        let db = Database::open_in_memory().unwrap();
        let added = add_anime_to_list_in_db(
            &db,
            ServiceKind::MyAnimeList,
            CatalogAnime {
                service: ServiceKind::MyAnimeList,
                service_id: "52991".into(),
                mal_id: Some(52991),
                title: "Sousou no Frieren".into(),
                title_english: None,
                synopsis: None,
                episodes_total: Some(28),
                score: Some(9.3),
                genres: vec![],
                studio: None,
                season: Some("fall".into()),
                season_year: Some(2023),
                cover_url: None,
                banner_url: None,
                airing_status: None,
                start_date: None,
                end_date: None,
                next_airing_episode: None,
                next_airing_at: None,
                media_type: None,
            },
            AnimeStatus::PlanToWatch,
        )
        .unwrap();
        assert_eq!(added.user_start_date, None);
        assert_eq!(added.user_finish_date, None);

        // Plan to Watch -> Watching auto-stamps user_start_date
        let started = update_anime_entry_in_db(
            &db,
            added.id,
            AnimePatch {
                status: Some(AnimeStatus::Watching),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(started.user_start_date.is_some());
        assert_eq!(started.user_finish_date, None);

        // Watching -> Completed auto-stamps user_finish_date
        let finished = update_anime_entry_in_db(
            &db,
            added.id,
            AnimePatch {
                status: Some(AnimeStatus::Completed),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(finished.user_finish_date.is_some());

        // Drain sync ops and verify editing dates manually persists without enqueuing empty sync op
        for op in db.list_pending_sync_ops(ServiceKind::MyAnimeList).unwrap() {
            db.remove_sync_op(op.id).unwrap();
        }
        let edited = update_anime_entry_in_db(
            &db,
            added.id,
            AnimePatch {
                user_start_date: Some("2024-01-15".into()),
                user_finish_date: Some("2024-03-22".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(edited.user_start_date.as_deref(), Some("2024-01-15"));
        assert_eq!(edited.user_finish_date.as_deref(), Some("2024-03-22"));
        assert!(db
            .list_pending_sync_ops(ServiceKind::MyAnimeList)
            .unwrap()
            .is_empty());

        // Clearing date removes it
        let cleared = update_anime_entry_in_db(
            &db,
            added.id,
            AnimePatch {
                user_finish_date: Some("".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(cleared.user_finish_date, None);
    }

    #[test]
    fn build_local_backup_payload_exports_json_and_mal_xml() {
        let db = Database::open_in_memory().unwrap();
        let anime = add_anime_to_list_in_db(
            &db,
            ServiceKind::MyAnimeList,
            CatalogAnime {
                service: ServiceKind::MyAnimeList,
                service_id: "52991".into(),
                mal_id: Some(52991),
                title: "Frieren & Fern".into(),
                title_english: None,
                synopsis: None,
                episodes_total: Some(28),
                score: Some(9.3),
                genres: vec![],
                studio: None,
                season: Some("fall".into()),
                season_year: Some(2023),
                cover_url: None,
                banner_url: None,
                airing_status: None,
                start_date: None,
                end_date: None,
                next_airing_episode: None,
                next_airing_at: None,
                media_type: None,
            },
            AnimeStatus::Watching,
        )
        .unwrap();
        let _ = update_anime_entry_in_db(
            &db,
            anime.id,
            AnimePatch {
                episodes_watched: Some(12),
                score: Some(9.0),
                notes: Some("Masterpiece".into()),
                user_start_date: Some("2025-01-01".into()),
                ..Default::default()
            },
        )
        .unwrap();
        db.set_override(&AnimeOverride {
            anime_id: anime.id,
            assigned_folder: Some(r"D:\Anime\Frieren".into()),
            custom_aliases: vec!["Sousou".into()],
            ..Default::default()
        })
        .unwrap();

        let manga = add_manga_to_list_in_db(
            &db,
            ServiceKind::MyAnimeList,
            CatalogManga {
                service: ServiceKind::MyAnimeList,
                service_id: "126287".into(),
                mal_id: Some(126287),
                title: "Frieren Manga".into(),
                title_english: None,
                synopsis: None,
                chapters_total: None,
                volumes_total: None,
                score: Some(8.9),
                genres: vec![],
                authors: vec![],
                media_type: Some("manga".into()),
                publishing_status: None,
                start_date: None,
                end_date: None,
                cover_url: None,
            },
            MangaStatus::Reading,
        )
        .unwrap();
        let _ = update_manga_entry_in_db(
            &db,
            manga.id,
            MangaPatch {
                read_url: Some("https://mangadex.org/title/frieren".into()),
                ..Default::default()
            },
        )
        .unwrap();

        let (fmt_json, json_str, a_count, m_count, o_count) =
            build_local_backup_payload(&db, ServiceKind::MyAnimeList, "json").unwrap();
        assert_eq!(fmt_json, "json");
        assert_eq!((a_count, m_count, o_count), (1, 1, 1));
        assert!(json_str.contains("D:\\\\Anime\\\\Frieren"));
        assert!(json_str.contains("https://mangadex.org/title/frieren"));
        assert!(json_str.contains("Masterpiece"));

        let (fmt_xml, xml_str, _, _, _) =
            build_local_backup_payload(&db, ServiceKind::MyAnimeList, "malXml").unwrap();
        assert_eq!(fmt_xml, "malXml");
        assert!(xml_str.contains("<myanimelist>"));
        assert!(xml_str.contains("<series_animedb_id>52991</series_animedb_id>"));
        assert!(xml_str.contains("<my_watched_episodes>12</my_watched_episodes>"));
        assert!(xml_str.contains("<my_start_date>2025-01-01</my_start_date>"));
        assert!(xml_str.contains("<my_status>Watching</my_status>"));
    }

    #[test]
    fn local_custom_tags_and_broadcast_metadata_persist_without_sync_ops() {
        let db = Database::open_in_memory().unwrap();
        let anime = add_anime_to_list_in_db(
            &db,
            ServiceKind::MyAnimeList,
            sample_catalog(ServiceKind::MyAnimeList, "52991", "Sousou no Frieren"),
            AnimeStatus::Watching,
        )
        .unwrap();
        for op in db.list_pending_sync_ops(ServiceKind::MyAnimeList).unwrap() {
            db.remove_sync_op(op.id).unwrap();
        }

        let tagged = update_anime_entry_in_db(
            &db,
            anime.id,
            AnimePatch {
                custom_tags: Some(vec![
                    " Watch next ".into(),
                    "comfort".into(),
                    "Watch Next".into(),
                    "".into(),
                ]),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(tagged.custom_tags, vec!["Watch next", "comfort"]);
        assert!(db
            .list_pending_sync_ops(ServiceKind::MyAnimeList)
            .unwrap()
            .is_empty());

        // Remote upsert with empty tags + broadcast metadata preserves local tags and stores broadcast
        let mut synced = tagged.clone();
        synced.custom_tags = Vec::new();
        synced.broadcast_day = Some("friday".into());
        synced.broadcast_time = Some("23:00".into());
        db.upsert_anime(&synced).unwrap();

        let reloaded = db.get_anime(anime.id).unwrap().unwrap();
        assert_eq!(reloaded.custom_tags, vec!["Watch next", "comfort"]);
        assert_eq!(reloaded.broadcast_day.as_deref(), Some("friday"));
        assert_eq!(reloaded.broadcast_time.as_deref(), Some("23:00"));

        // Explicitly clearing custom tags persists empty list
        let cleared = update_anime_entry_in_db(
            &db,
            anime.id,
            AnimePatch {
                custom_tags: Some(vec![]),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(cleared.custom_tags.is_empty());

        // Manga custom tags also persist locally
        let manga = add_manga_to_list_in_db(
            &db,
            ServiceKind::MyAnimeList,
            CatalogManga {
                service: ServiceKind::MyAnimeList,
                service_id: "126287".into(),
                mal_id: Some(126287),
                title: "Sousou no Frieren".into(),
                title_english: None,
                synopsis: None,
                chapters_total: Some(200),
                volumes_total: Some(15),
                score: Some(8.85),
                genres: vec!["Fantasy".into()],
                authors: vec![],
                media_type: Some("manga".into()),
                publishing_status: Some(crate::models::PublishingStatus::CurrentlyPublishing),
                start_date: None,
                end_date: None,
                cover_url: None,
            },
            MangaStatus::Reading,
        )
        .unwrap();
        let tagged_manga = update_manga_entry_in_db(
            &db,
            manga.id,
            MangaPatch {
                custom_tags: Some(vec!["Read next".into(), "Comfort".into()]),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(tagged_manga.custom_tags, vec!["Read next", "Comfort"]);
    }

    #[test]
    fn create_and_assign_anime_folder_sanitizes_title_and_persists_override() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open_in_memory().unwrap();
        let settings = AppSettings {
            active_service: ServiceKind::MyAnimeList,
            library_folders: vec![dir.path().to_string_lossy().into_owned()],
            ..Default::default()
        };
        db.save_settings(&settings).unwrap();

        let entry = add_anime_to_list_in_db(
            &db,
            ServiceKind::MyAnimeList,
            CatalogAnime {
                service: ServiceKind::MyAnimeList,
                service_id: "52991".into(),
                mal_id: Some(52991),
                title: "Re:Zero / Starting: Life?".into(),
                title_english: None,
                synopsis: None,
                episodes_total: Some(25),
                score: None,
                genres: vec![],
                studio: None,
                season: None,
                season_year: None,
                cover_url: None,
                banner_url: None,
                airing_status: None,
                start_date: None,
                end_date: None,
                next_airing_episode: None,
                next_airing_at: None,
                media_type: Some("tv".into()),
            },
            AnimeStatus::Watching,
        )
        .unwrap();

        assert_eq!(
            sanitize_windows_folder_name("Re:Zero / Starting: Life?"),
            "Re Zero Starting Life"
        );
        assert_eq!(sanitize_windows_folder_name("CON"), "CON (Anime)");

        let ov = create_and_assign_anime_folder_in_db(&db, entry.id).unwrap();
        let expected_path = dir.path().join("Re Zero Starting Life");
        assert!(expected_path.is_dir());
        assert_eq!(
            ov.assigned_folder.as_deref(),
            Some(expected_path.to_string_lossy().as_ref())
        );
    }

    #[test]
    fn collect_missing_sequels_filters_completed_and_excludes_tracked_titles() {
        let mut s1 = AnimeEntry {
            id: 1,
            service: ServiceKind::MyAnimeList,
            service_id: "100".into(),
            mal_id: Some(100),
            title: "Completed Show S1".into(),
            title_english: None,
            title_native: None,
            synonyms: vec![],
            status: AnimeStatus::Completed,
            episodes_watched: 12,
            episodes_total: Some(12),
            score: 9.0,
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
            updated_at: 100,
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
            custom_tags: vec![],
        };
        let mut s2_tracked = s1.clone();
        s2_tracked.id = 2;
        s2_tracked.service_id = "200".into();
        s2_tracked.mal_id = Some(200);
        s2_tracked.title = "Tracked Show S1".into();

        let mut s2_sequel = s1.clone();
        s2_sequel.id = 3;
        s2_sequel.service_id = "201".into();
        s2_sequel.mal_id = Some(201);
        s2_sequel.title = "Tracked Show S2".into();
        s2_sequel.status = AnimeStatus::PlanToWatch;

        let mut watching_only = s1.clone();
        watching_only.id = 4;
        watching_only.service_id = "300".into();
        watching_only.mal_id = Some(300);
        watching_only.status = AnimeStatus::Watching;
        s1.title = "Completed Show S1".into();

        let mut rels: HashMap<i64, Vec<RelatedMediaItem>> = HashMap::new();
        rels.insert(
            100,
            vec![
                RelatedMediaItem {
                    mal_id: 101,
                    media_type: "anime".into(),
                    title: "Completed Show S2".into(),
                    url: "https://myanimelist.net/anime/101".into(),
                    relation: "Sequel".into(),
                    format: Some("TV".into()),
                    cover_url: None,
                },
                RelatedMediaItem {
                    mal_id: 102,
                    media_type: "manga".into(),
                    title: "Completed Show Manga".into(),
                    url: "https://myanimelist.net/manga/102".into(),
                    relation: "Adaptation".into(),
                    format: None,
                    cover_url: None,
                },
            ],
        );
        rels.insert(
            200,
            vec![RelatedMediaItem {
                mal_id: 201,
                media_type: "anime".into(),
                title: "Tracked Show S2".into(),
                url: "https://myanimelist.net/anime/201".into(),
                relation: "Sequel".into(),
                format: Some("TV".into()),
                cover_url: None,
            }],
        );
        rels.insert(
            300,
            vec![RelatedMediaItem {
                mal_id: 301,
                media_type: "anime".into(),
                title: "Watching Show S2".into(),
                url: "https://myanimelist.net/anime/301".into(),
                relation: "Sequel".into(),
                format: Some("TV".into()),
                cover_url: None,
            }],
        );

        let missing = collect_missing_sequels(&[s1, s2_tracked, s2_sequel, watching_only], &rels);
        assert_eq!(missing.len(), 1);
        assert_eq!(missing[0].sequel_mal_id, 101);
        assert_eq!(missing[0].sequel_title, "Completed Show S2");
    }

    #[test]
    fn entity_history_separates_anime_and_manga_events_cleanly() {
        let db = Database::open_in_memory().unwrap();
        let anime = add_anime_to_list_in_db(
            &db,
            ServiceKind::MyAnimeList,
            CatalogAnime {
                service: ServiceKind::MyAnimeList,
                service_id: "1".into(),
                mal_id: Some(1),
                title: "Frieren".into(),
                title_english: None,
                synopsis: None,
                episodes_total: Some(28),
                score: None,
                genres: vec![],
                studio: None,
                season: None,
                season_year: None,
                cover_url: None,
                banner_url: None,
                airing_status: None,
                start_date: None,
                end_date: None,
                next_airing_episode: None,
                next_airing_at: None,
                media_type: None,
            },
            AnimeStatus::Watching,
        )
        .unwrap();
        let _manga = add_manga_to_list_in_db(
            &db,
            ServiceKind::MyAnimeList,
            CatalogManga {
                service: ServiceKind::MyAnimeList,
                service_id: "10".into(),
                mal_id: Some(10),
                title: "Frieren".into(),
                title_english: None,
                synopsis: None,
                chapters_total: None,
                volumes_total: None,
                score: None,
                genres: vec![],
                authors: vec![],
                media_type: None,
                publishing_status: None,
                start_date: None,
                end_date: None,
                cover_url: None,
            },
            MangaStatus::Reading,
        )
        .unwrap();

        let anime_events = db
            .list_entity_history(ServiceKind::MyAnimeList, "anime", Some(anime.id), "Frieren", Some(50))
            .unwrap();
        let manga_events = db
            .list_entity_history(ServiceKind::MyAnimeList, "manga", None, "Frieren", Some(50))
            .unwrap();
        assert_eq!(anime_events.len(), 1);
        assert_eq!(anime_events[0].kind, "added");
        assert_eq!(manga_events.len(), 1);
        assert_eq!(manga_events[0].kind, "manga_added");
    }
}
