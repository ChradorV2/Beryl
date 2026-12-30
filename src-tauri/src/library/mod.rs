use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use anyhow::Result;
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use walkdir::WalkDir;

use crate::db::Database;
use crate::models::{AnimeEntry, AnimeOverride, LocalEpisode, ServiceKind};
use crate::recognition::matcher::{apply_episode_offset, match_media};
use crate::recognition::parser::{
    parse_episode_token, parse_media_title, parse_media_title_with_extensions,
};
use crate::recognition::relations::RelationTable;

const WATCH_DEBOUNCE: Duration = Duration::from_millis(500);

/// Summary of a completed local library folder scan.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
    pub files_scanned: usize,
    pub matched_files: usize,
    pub unmatched_files: usize,
    pub anime_updated: usize,
}

/// Returns `true` when `filename` matches any global or per-show ignore pattern
/// (such as `PV`, `CM`, `Menu`, `Trailer`) using case-insensitive alphabetic boundaries.
pub fn should_ignore_filename(
    filename: &str,
    global_patterns: &[String],
    per_show_patterns: &[String],
) -> bool {
    let stem = Path::new(filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(filename);
    let stem_lower = stem.to_ascii_lowercase();
    if stem_lower.is_empty() {
        return false;
    }

    global_patterns
        .iter()
        .chain(per_show_patterns.iter())
        .any(|raw| pattern_matches_stem(&stem_lower, raw))
}

fn pattern_matches_stem(stem_lower: &str, raw_pattern: &str) -> bool {
    let pattern = raw_pattern.trim().to_ascii_lowercase();
    if pattern.is_empty() {
        return false;
    }
    let bytes = stem_lower.as_bytes();
    let pat_len = pattern.len();
    let mut start = 0usize;
    while let Some(rel) = stem_lower[start..].find(&pattern) {
        let idx = start + rel;
        let end = idx + pat_len;
        let before_ok = idx == 0 || !bytes[idx - 1].is_ascii_alphabetic();
        let after_ok = end == bytes.len() || !bytes[end].is_ascii_alphabetic();
        if before_ok && after_ok {
            return true;
        }
        start = idx + 1;
        if start >= stem_lower.len() {
            break;
        }
    }
    false
}

/// Scans configured library folders and per-anime override folders for video files,
/// maps them to anime entries in `service`, and syncs `local_episodes` in SQLite.
pub fn scan_folders(
    db: &Database,
    service: ServiceKind,
    folders: &[String],
    extensions: &[String],
    relations: &RelationTable,
) -> Result<ScanReport> {
    scan_folders_with_ignore(db, service, folders, extensions, &[], relations)
}

/// Scans configured library folders while skipping filenames matching global or per-show ignore patterns.
pub fn scan_folders_with_ignore(
    db: &Database,
    service: ServiceKind,
    folders: &[String],
    extensions: &[String],
    ignore_patterns: &[String],
    relations: &RelationTable,
) -> Result<ScanReport> {
    let entries = db.list_anime(service, None)?;
    let overrides = db.list_overrides(service)?;

    let normalized_exts = normalize_extensions(extensions);
    let scan_roots = collect_scan_roots(folders, &overrides);
    let discovered_files = collect_video_files(&scan_roots, &normalized_exts);

    let entries_by_id: HashMap<i64, &AnimeEntry> = entries.iter().map(|e| (e.id, e)).collect();
    let sorted_overrides = build_sorted_folder_overrides(&overrides);

    let files_scanned = discovered_files.len();
    let mut matched_files = 0usize;
    let mut unmatched_files = 0usize;
    let mut grouped: HashMap<i64, Vec<LocalEpisode>> = HashMap::new();

    for file_path in discovered_files {
        let Some(filename) = file_path.file_name().and_then(|n| n.to_str()) else {
            unmatched_files += 1;
            continue;
        };

        if should_ignore_filename(filename, ignore_patterns, &[]) {
            unmatched_files += 1;
            continue;
        }

        let resolved = if let Some(anime_id) = find_assigned_anime(&file_path, &sorted_overrides) {
            let ov = overrides.get(&anime_id);
            if ov.is_some_and(|o| should_ignore_filename(filename, &[], &o.ignore_patterns)) {
                None
            } else {
                extract_episode_for_assigned(
                    filename,
                    entries_by_id.get(&anime_id).copied(),
                    extensions,
                )
                .and_then(|ep| {
                    let offset = ov.map_or(0, |o| o.episode_offset);
                    if offset != 0 {
                        apply_episode_offset(ep, offset)
                    } else {
                        Some(ep)
                    }
                })
                .map(|ep| (anime_id, ep))
            }
        } else {
            match_unassigned_file(
                &file_path,
                filename,
                &entries,
                &overrides,
                relations,
                extensions,
            )
            .filter(|(anime_id, _)| {
                !overrides
                    .get(anime_id)
                    .is_some_and(|o| should_ignore_filename(filename, &[], &o.ignore_patterns))
            })
        };

        if let Some((anime_id, episode_number)) = resolved {
            let file_size = std::fs::metadata(&file_path).map(|m| m.len()).unwrap_or(0);
            grouped.entry(anime_id).or_default().push(LocalEpisode {
                anime_id,
                episode_number,
                file_path: file_path.to_string_lossy().into_owned(),
                file_size,
            });
            matched_files += 1;
        } else {
            unmatched_files += 1;
        }
    }

    let mut anime_updated = 0usize;
    for entry in &entries {
        let mut new_eps = grouped.remove(&entry.id).unwrap_or_default();
        new_eps.sort_by(|a, b| {
            a.episode_number
                .cmp(&b.episode_number)
                .then_with(|| a.file_path.cmp(&b.file_path))
        });

        let existing = db.list_local_episodes(entry.id)?;
        if existing != new_eps {
            db.replace_local_episodes(entry.id, &new_eps)?;
            anime_updated += 1;
        }
    }

    Ok(ScanReport {
        files_scanned,
        matched_files,
        unmatched_files,
        anime_updated,
    })
}

enum WatchMsg {
    Changed,
    Stop,
}

/// Watches library folders for filesystem changes and triggers a debounced callback.
pub struct LibraryWatcher {
    _watcher: RecommendedWatcher,
    stop_tx: Sender<WatchMsg>,
    worker: Option<JoinHandle<()>>,
}

impl LibraryWatcher {
    /// Starts watching `folders` recursively and invokes `on_change` after a 500ms quiet period.
    pub fn start(folders: Vec<String>, on_change: impl Fn() + Send + 'static) -> Result<Self> {
        let (tx, rx) = mpsc::channel::<WatchMsg>();
        let event_tx = tx.clone();

        let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
            if let Ok(event) = res {
                if !matches!(event.kind, EventKind::Access(_)) {
                    let _ = event_tx.send(WatchMsg::Changed);
                }
            }
        })?;

        let mut watched_keys = HashSet::new();
        for raw in folders {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                continue;
            }
            let path = Path::new(trimmed);
            if !path.is_dir() {
                continue;
            }
            let key = normalize_path_key(path);
            if watched_keys.insert(key) {
                if let Err(err) = watcher.watch(path, RecursiveMode::Recursive) {
                    eprintln!("library watcher skipped {}: {err}", path.display());
                }
            }
        }

        let worker = thread::spawn(move || {
            while let Ok(msg) = rx.recv() {
                match msg {
                    WatchMsg::Stop => break,
                    WatchMsg::Changed => {
                        let mut deadline = Instant::now() + WATCH_DEBOUNCE;
                        let mut should_stop = false;
                        loop {
                            let wait = deadline.saturating_duration_since(Instant::now());
                            match rx.recv_timeout(wait) {
                                Ok(WatchMsg::Changed) => {
                                    deadline = Instant::now() + WATCH_DEBOUNCE;
                                }
                                Ok(WatchMsg::Stop) | Err(RecvTimeoutError::Disconnected) => {
                                    should_stop = true;
                                    break;
                                }
                                Err(RecvTimeoutError::Timeout) => break,
                            }
                        }
                        if should_stop {
                            break;
                        }
                        on_change();
                    }
                }
            }
        });

        Ok(Self {
            _watcher: watcher,
            stop_tx: tx,
            worker: Some(worker),
        })
    }
}

impl Drop for LibraryWatcher {
    fn drop(&mut self) {
        let _ = self.stop_tx.send(WatchMsg::Stop);
        if let Some(handle) = self.worker.take() {
            let _ = handle.join();
        }
    }
}

fn normalize_extensions(extensions: &[String]) -> HashSet<String> {
    extensions
        .iter()
        .map(|ext| ext.trim().trim_start_matches('.').to_ascii_lowercase())
        .filter(|ext| !ext.is_empty())
        .collect()
}

fn collect_scan_roots(
    folders: &[String],
    overrides: &HashMap<i64, AnimeOverride>,
) -> Vec<PathBuf> {
    let mut seen = HashSet::new();
    let mut roots = Vec::new();

    let override_folders = overrides
        .values()
        .filter_map(|ov| ov.assigned_folder.as_deref());

    for raw in folders.iter().map(String::as_str).chain(override_folders) {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let path = PathBuf::from(trimmed);
        if !path.is_dir() {
            continue;
        }
        let key = normalize_path_key(&path);
        if seen.insert(key) {
            roots.push(path);
        }
    }

    roots
}

fn collect_video_files(roots: &[PathBuf], extensions: &HashSet<String>) -> Vec<PathBuf> {
    if extensions.is_empty() {
        return Vec::new();
    }

    let mut seen_files = HashSet::new();
    let mut files = Vec::new();

    for root in roots {
        for entry in WalkDir::new(root).into_iter().filter_map(Result::ok) {
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
                continue;
            };
            if !extensions.contains(&ext.to_ascii_lowercase()) {
                continue;
            }
            let key = normalize_path_key(path);
            if seen_files.insert(key) {
                files.push(path.to_path_buf());
            }
        }
    }

    files.sort();
    files
}

fn build_sorted_folder_overrides(overrides: &HashMap<i64, AnimeOverride>) -> Vec<(String, i64)> {
    let mut list: Vec<(String, i64)> = overrides
        .values()
        .filter_map(|ov| {
            let folder = ov.assigned_folder.as_deref()?.trim();
            if folder.is_empty() {
                return None;
            }
            Some((normalize_path_key(Path::new(folder)), ov.anime_id))
        })
        .collect();

    // Longest (most specific) folder path wins when overrides are nested.
    list.sort_by(|a, b| b.0.len().cmp(&a.0.len()).then_with(|| a.1.cmp(&b.1)));
    list
}

fn find_assigned_anime(file_path: &Path, sorted_overrides: &[(String, i64)]) -> Option<i64> {
    let parent = file_path.parent()?;
    let parent_key = normalize_path_key(parent);

    sorted_overrides
        .iter()
        .find(|(folder_key, _)| is_same_or_descendant(&parent_key, folder_key))
        .map(|(_, anime_id)| *anime_id)
}

fn is_same_or_descendant(candidate: &str, ancestor: &str) -> bool {
    if candidate == ancestor {
        return true;
    }
    if ancestor.ends_with('/') {
        candidate.starts_with(ancestor)
    } else {
        candidate
            .strip_prefix(ancestor)
            .is_some_and(|rest| rest.starts_with('/'))
    }
}

pub(crate) fn normalize_path_key(path: &Path) -> String {
    let resolved = std::fs::canonicalize(path).unwrap_or_else(|_| lexical_normalize(path));
    let raw = resolved.to_string_lossy();
    let stripped = if let Some(unc) = raw.strip_prefix(r"\\?\UNC\") {
        format!("//{unc}")
    } else if let Some(verbatim) = raw.strip_prefix(r"\\?\") {
        verbatim.to_string()
    } else {
        raw.into_owned()
    };

    let mut forward = stripped.replace('\\', "/");
    while forward.len() > 1 && forward.ends_with('/') && !is_windows_drive_root(&forward) {
        forward.pop();
    }

    if cfg!(windows) {
        forward.to_lowercase()
    } else {
        forward
    }
}

fn is_windows_drive_root(path: &str) -> bool {
    let bytes = path.as_bytes();
    bytes.len() == 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'/'
}

fn lexical_normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                if !matches!(
                    out.components().next_back(),
                    None | Some(Component::RootDir | Component::Prefix(_))
                ) {
                    out.pop();
                }
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn extract_episode_for_assigned(
    filename: &str,
    entry: Option<&AnimeEntry>,
    extensions: &[String],
) -> Option<u32> {
    let parsed = parse_media_title_with_extensions(filename, extensions);
    if let Some(ep) = parsed.episode {
        return Some(ep);
    }
    if let Some(ep) = parse_episode_token(parsed.title.trim()) {
        return Some(ep);
    }
    if entry.and_then(|e| e.episodes_total) == Some(1) {
        return Some(1);
    }
    None
}

fn match_unassigned_file(
    file_path: &Path,
    filename: &str,
    entries: &[AnimeEntry],
    overrides: &HashMap<i64, AnimeOverride>,
    relations: &RelationTable,
    extensions: &[String],
) -> Option<(i64, u32)> {
    let parsed = parse_media_title_with_extensions(filename, extensions);

    let matched = if !parsed.title.is_empty() {
        if parsed.episode.is_none() {
            if let Some(ep) = parse_episode_token(parsed.title.trim()) {
                synthesize_parent_media(file_path, Some(ep), parsed.season, parsed.is_special)
                    .and_then(|synth| match_media(&synth, entries, overrides, relations))
            } else {
                match_media(&parsed, entries, overrides, relations)
            }
        } else {
            match_media(&parsed, entries, overrides, relations)
        }
    } else {
        synthesize_parent_media(file_path, parsed.episode, parsed.season, parsed.is_special)
            .and_then(|synth| match_media(&synth, entries, overrides, relations))
    };

    matched.map(|m| (m.anime_id, m.episode))
}

fn synthesize_parent_media(
    file_path: &Path,
    episode: Option<u32>,
    season: Option<u32>,
    is_special: bool,
) -> Option<crate::recognition::parser::ParsedMedia> {
    let parent_name = file_path.parent()?.file_name()?.to_str()?;
    let synthetic = match (season, episode) {
        (Some(s), Some(ep)) => format!("{parent_name} S{s:02}E{ep:02}"),
        (None, Some(ep)) => format!("{parent_name} - {ep}"),
        (_, None) if is_special => format!("{parent_name} - OVA"),
        _ => return None,
    };
    Some(parse_media_title(&synthetic))
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    use super::*;
    use crate::models::{AnimeEntry, AnimeOverride, AnimeStatus, ServiceKind};

    fn make_entry(
        service: ServiceKind,
        service_id: &str,
        mal_id: Option<i64>,
        title: &str,
    ) -> AnimeEntry {
        AnimeEntry {
            id: 0,
            service,
            service_id: service_id.to_string(),
            mal_id,
            title: title.to_string(),
            title_english: None,
            title_native: None,
            synonyms: Vec::new(),
            status: AnimeStatus::Watching,
            episodes_watched: 0,
            episodes_total: Some(28),
            score: 0.0,
            mean_score: None,
            synopsis: None,
            genres: Vec::new(),
            studio: None,
            season: None,
            season_year: None,
            cover_url: None,
            banner_url: None,
            local_episodes: Vec::new(),
            notes: None,
            updated_at: 0,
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

    fn write_dummy_video(path: &Path, bytes: &[u8]) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, bytes).unwrap();
    }

    #[test]
    fn scans_folders_with_manual_binding_and_parent_folder_fallback() {
        let library_dir = tempfile::tempdir().unwrap();
        let custom_dir = tempfile::tempdir().unwrap();

        let db = Database::open_in_memory().unwrap();
        let frieren_id = db
            .upsert_anime(&make_entry(
                ServiceKind::MyAnimeList,
                "52991",
                Some(52991),
                "Sousou no Frieren",
            ))
            .unwrap();
        let custom_id = db
            .upsert_anime(&make_entry(
                ServiceKind::MyAnimeList,
                "99999",
                Some(99999),
                "Completely Different Title",
            ))
            .unwrap();

        let custom_folder = custom_dir.path().join("CustomFolder");
        fs::create_dir_all(&custom_folder).unwrap();
        db.set_override(&AnimeOverride {
            anime_id: custom_id,
            assigned_folder: Some(custom_folder.to_string_lossy().into_owned()),
            custom_aliases: Vec::new(),
            ..Default::default()
        })
        .unwrap();

        let ep4_path = library_dir
            .path()
            .join("Sousou no Frieren")
            .join("Episode 04.mkv");
        let ep5_path = library_dir.path().join("Sousou no Frieren").join("05.mkv");
        let ep7_path = custom_folder.join("07.mkv");
        let ep8_path = custom_folder.join("Episode 08.MP4");
        let ignored_txt = library_dir
            .path()
            .join("Sousou no Frieren")
            .join("notes.txt");
        let unmatched_vid = library_dir
            .path()
            .join("Unknown Show")
            .join("Mystery Anime - 01.mkv");

        write_dummy_video(&ep4_path, b"ep4-data");
        write_dummy_video(&ep5_path, b"ep5-data-longer");
        write_dummy_video(&ep7_path, b"ep7");
        write_dummy_video(&ep8_path, b"ep8");
        write_dummy_video(&ignored_txt, b"ignore me");
        write_dummy_video(&unmatched_vid, b"unmatched");

        let folders = vec![library_dir.path().to_string_lossy().into_owned()];
        let extensions = vec![".mkv".to_string(), ".mp4".to_string()];
        let relations = RelationTable::bundled();

        let report = scan_folders(
            &db,
            ServiceKind::MyAnimeList,
            &folders,
            &extensions,
            &relations,
        )
        .unwrap();

        assert_eq!(report.files_scanned, 5);
        assert_eq!(report.matched_files, 4);
        assert_eq!(report.unmatched_files, 1);
        assert_eq!(report.anime_updated, 2);

        let report_json = serde_json::to_value(&report).unwrap();
        assert_eq!(report_json["filesScanned"], 5);
        assert_eq!(report_json["matchedFiles"], 4);
        assert_eq!(report_json["unmatchedFiles"], 1);
        assert_eq!(report_json["animeUpdated"], 2);

        let frieren_eps = db.list_local_episodes(frieren_id).unwrap();
        assert_eq!(frieren_eps.len(), 2);
        assert_eq!(frieren_eps[0].episode_number, 4);
        assert_eq!(frieren_eps[0].file_size, 8);
        assert_eq!(frieren_eps[1].episode_number, 5);
        assert_eq!(frieren_eps[1].file_size, 15);

        let custom_eps = db.list_local_episodes(custom_id).unwrap();
        assert_eq!(custom_eps.len(), 2);
        assert_eq!(custom_eps[0].episode_number, 7);
        assert_eq!(custom_eps[1].episode_number, 8);

        assert_eq!(
            db.get_anime(frieren_id).unwrap().unwrap().local_episodes,
            vec![4, 5]
        );

        // Delete episodes from both shows and rescan; stale rows must be removed.
        fs::remove_file(&ep5_path).unwrap();
        fs::remove_file(&ep7_path).unwrap();
        fs::remove_file(&ep8_path).unwrap();

        let rescan = scan_folders(
            &db,
            ServiceKind::MyAnimeList,
            &folders,
            &extensions,
            &relations,
        )
        .unwrap();

        assert_eq!(rescan.files_scanned, 2);
        assert_eq!(rescan.matched_files, 1);
        assert_eq!(rescan.unmatched_files, 1);
        assert_eq!(rescan.anime_updated, 2);

        let frieren_after = db.list_local_episodes(frieren_id).unwrap();
        assert_eq!(frieren_after.len(), 1);
        assert_eq!(frieren_after[0].episode_number, 4);

        let custom_after = db.list_local_episodes(custom_id).unwrap();
        assert!(custom_after.is_empty());
    }

    #[test]
    fn applies_anime_relations_offset_during_scan() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open_in_memory().unwrap();

        let s1_id = db
            .upsert_anime(&make_entry(
                ServiceKind::MyAnimeList,
                "41457",
                Some(41457),
                "86",
            ))
            .unwrap();
        let s2_id = db
            .upsert_anime(&make_entry(
                ServiceKind::MyAnimeList,
                "48569",
                Some(48569),
                "86 Part 2",
            ))
            .unwrap();

        let show_dir = dir.path().join("86");
        write_dummy_video(&show_dir.join("[SubsPlease] 86 - 14.mkv"), b"ep14");
        write_dummy_video(&show_dir.join("15.mkv"), b"ep15");

        let report = scan_folders(
            &db,
            ServiceKind::MyAnimeList,
            &[dir.path().to_string_lossy().into_owned()],
            &[".mkv".to_string()],
            &RelationTable::bundled(),
        )
        .unwrap();

        assert_eq!(report.files_scanned, 2);
        assert_eq!(report.matched_files, 2);
        assert_eq!(report.unmatched_files, 0);
        assert_eq!(report.anime_updated, 1);

        assert!(db.list_local_episodes(s1_id).unwrap().is_empty());
        let s2_eps = db.list_local_episodes(s2_id).unwrap();
        assert_eq!(s2_eps.len(), 2);
        assert_eq!(s2_eps[0].episode_number, 3);
        assert_eq!(s2_eps[1].episode_number, 4);
    }

    #[test]
    fn assigned_folder_handles_subfolders_case_insensitive_paths_and_missing_dirs() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open_in_memory().unwrap();

        let anime_id = db
            .upsert_anime(&make_entry(
                ServiceKind::AniList,
                "154587",
                Some(52991),
                "Unrelated Library Name",
            ))
            .unwrap();
        let missing_anime_id = db
            .upsert_anime(&make_entry(
                ServiceKind::AniList,
                "999999",
                None,
                "Missing Folder Anime",
            ))
            .unwrap();

        let assigned = dir.path().join("MyBoundFolder");
        let nested_ep = assigned.join("Season 1").join("09.mkv");
        write_dummy_video(&nested_ep, b"ep9");

        // Store with forward slashes, trailing slash, and altered ASCII case on Windows.
        let raw_assigned = format!("{}/", assigned.to_string_lossy().replace('\\', "/"));
        let stored_assigned = if cfg!(windows) {
            raw_assigned.to_ascii_lowercase()
        } else {
            raw_assigned
        };

        db.set_override(&AnimeOverride {
            anime_id,
            assigned_folder: Some(stored_assigned),
            custom_aliases: Vec::new(),
            ..Default::default()
        })
        .unwrap();

        let nonexistent_dir = dir.path().join("DoesNotExist");
        db.set_override(&AnimeOverride {
            anime_id: missing_anime_id,
            assigned_folder: Some(nonexistent_dir.to_string_lossy().into_owned()),
            custom_aliases: Vec::new(),
            ..Default::default()
        })
        .unwrap();

        // Include both nonexistent folder and root folder (which overlaps assigned_folder).
        let folders = vec![
            nonexistent_dir.to_string_lossy().into_owned(),
            dir.path().to_string_lossy().into_owned(),
        ];

        let report = scan_folders(
            &db,
            ServiceKind::AniList,
            &folders,
            &["mkv".to_string()],
            &RelationTable::bundled(),
        )
        .unwrap();

        assert_eq!(report.files_scanned, 1);
        assert_eq!(report.matched_files, 1);
        assert_eq!(report.unmatched_files, 0);
        assert_eq!(report.anime_updated, 1);

        let eps = db.list_local_episodes(anime_id).unwrap();
        assert_eq!(eps.len(), 1);
        assert_eq!(eps[0].episode_number, 9);
    }

    #[test]
    fn library_watcher_debounces_and_triggers_on_change() {
        let dir = tempfile::tempdir().unwrap();
        let hits = Arc::new(AtomicUsize::new(0));
        let hits_clone = Arc::clone(&hits);

        let watcher = LibraryWatcher::start(
            vec![dir.path().to_string_lossy().into_owned()],
            move || {
                hits_clone.fetch_add(1, Ordering::SeqCst);
            },
        )
        .unwrap();

        std::thread::sleep(Duration::from_millis(100));
        write_dummy_video(&dir.path().join("a.mkv"), b"a");
        std::thread::sleep(Duration::from_millis(50));
        write_dummy_video(&dir.path().join("b.mkv"), b"b");

        std::thread::sleep(Duration::from_millis(900));
        assert_eq!(hits.load(Ordering::SeqCst), 1);

        drop(watcher);
    }

    #[test]
    fn scan_folders_matches_custom_m4v_and_ts_extensions() {
        let library_dir = tempfile::tempdir().unwrap();
        let db = Database::open_in_memory().unwrap();
        let show_id = db
            .upsert_anime(&make_entry(
                ServiceKind::MyAnimeList,
                "52991",
                Some(52991),
                "Sousou no Frieren",
            ))
            .unwrap();
        let assigned_id = db
            .upsert_anime(&make_entry(
                ServiceKind::MyAnimeList,
                "99999",
                Some(99999),
                "Assigned Custom Ext Show",
            ))
            .unwrap();

        let assigned_dir = library_dir.path().join("BoundCustom");
        fs::create_dir_all(&assigned_dir).unwrap();
        db.set_override(&AnimeOverride {
            anime_id: assigned_id,
            assigned_folder: Some(assigned_dir.to_string_lossy().into_owned()),
            custom_aliases: Vec::new(),
            ..Default::default()
        })
        .unwrap();

        let show_dir = library_dir.path().join("Sousou no Frieren");
        write_dummy_video(&show_dir.join("Sousou no Frieren - 06.m4v"), b"m4v-data");
        write_dummy_video(&show_dir.join("07.ts"), b"ts-data");
        write_dummy_video(&assigned_dir.join("08.ts"), b"assigned-ts");

        let extensions = vec![".m4v".to_string(), ".ts".to_string()];
        let report = scan_folders(
            &db,
            ServiceKind::MyAnimeList,
            &[library_dir.path().to_string_lossy().into_owned()],
            &extensions,
            &RelationTable::bundled(),
        )
        .unwrap();

        assert_eq!(report.files_scanned, 3);
        assert_eq!(report.matched_files, 3);
        assert_eq!(report.unmatched_files, 0);

        let show_eps = db.list_local_episodes(show_id).unwrap();
        assert_eq!(
            show_eps.iter().map(|e| e.episode_number).collect::<Vec<_>>(),
            vec![6, 7]
        );
        let assigned_eps = db.list_local_episodes(assigned_id).unwrap();
        assert_eq!(
            assigned_eps
                .iter()
                .map(|e| e.episode_number)
                .collect::<Vec<_>>(),
            vec![8]
        );
    }

    #[test]
    fn ignore_patterns_and_persistent_episode_offset_apply_during_scan() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open_in_memory().unwrap();

        let s2_id = db
            .upsert_anime(&make_entry(
                ServiceKind::MyAnimeList,
                "55001",
                Some(55001),
                "Demo Show Season 2",
            ))
            .unwrap();

        let show_dir = dir.path().join("Demo Show S2");
        write_dummy_video(&show_dir.join("[Subs] Demo Show - 13.mkv"), b"ep13");
        write_dummy_video(&show_dir.join("[Subs] Demo Show - 14.mkv"), b"ep14");
        write_dummy_video(&show_dir.join("[Subs] Demo Show - PV01.mkv"), b"pv");
        write_dummy_video(&show_dir.join("[Subs] Demo Show - CM 2.mkv"), b"cm");
        write_dummy_video(&show_dir.join("[Subs] Demo Show - Recap 15.mkv"), b"recap");

        // Ensure alphabetic boundary prevents false positives like PVC/Comment.
        assert!(should_ignore_filename("Show - PV01.mkv", &["PV".into()], &[]));
        assert!(!should_ignore_filename("Show PVC Figure - 01.mkv", &["PV".into()], &[]));
        assert!(!should_ignore_filename("Show Comment - 01.mkv", &["CM".into()], &[]));

        db.set_override(&AnimeOverride {
            anime_id: s2_id,
            assigned_folder: Some(show_dir.to_string_lossy().into_owned()),
            custom_aliases: vec!["Demo Show".into()],
            episode_offset: -12,
            ignore_patterns: vec!["Recap".into()],
        })
        .unwrap();

        let report = scan_folders_with_ignore(
            &db,
            ServiceKind::MyAnimeList,
            &[dir.path().to_string_lossy().into_owned()],
            &[".mkv".into()],
            &["PV".into(), "CM".into(), "Menu".into(), "Trailer".into()],
            &RelationTable::bundled(),
        )
        .unwrap();

        assert_eq!(report.files_scanned, 5);
        assert_eq!(report.matched_files, 2);
        assert_eq!(report.unmatched_files, 3);
        let eps = db.list_local_episodes(s2_id).unwrap();
        assert_eq!(
            eps.iter().map(|e| e.episode_number).collect::<Vec<_>>(),
            vec![1, 2]
        );
    }
}
