pub mod matcher;
pub mod parser;
pub mod relations;
pub mod windows;

use anyhow::Result;
use async_trait::async_trait;
use chrono::Utc;

use crate::db::Database;
use crate::models::{
    AnimeEntry, AnimeStatus, HistoryEvent, PendingSyncOp, PlaybackState, ServiceKind,
    UnmatchedPlayback,
};
use crate::recognition::relations::RelationTable;

/// Active media playback observed from an OS media detector.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DetectedMedia {
    pub raw_title: String,
    pub player_name: String,
    pub is_paused: bool,
}

/// Platform abstraction for detecting the currently playing media item.
#[async_trait]
pub trait MediaDetector: Send + Sync {
    async fn detect_active(&self) -> Option<DetectedMedia>;
}

/// Outcome of a single `PlaybackTracker::tick` evaluation.
#[derive(Debug, Clone, PartialEq)]
pub enum TrackerAction {
    None,
    Updated(PlaybackState),
    Committed(PlaybackState),
    Cleared,
}

const UNMATCHED_CACHE_TTL_SECS: u64 = 30;

#[derive(Debug, Clone)]
struct ActiveSession {
    state: PlaybackState,
    elapsed_secs: u64,
    last_tick_secs: u64,
}

#[derive(Debug, Clone)]
struct UnmatchedMediaCache {
    player_name: String,
    raw_title: String,
    parsed_title: String,
    parsed_episode: Option<u32>,
    is_paused: bool,
    checked_at_secs: u64,
}

/// Pause-aware playback countdown and progress-commit state machine.
#[derive(Debug, Default)]
pub struct PlaybackTracker {
    active: Option<ActiveSession>,
    dismissed: Option<(i64, u32)>,
    dismissed_media: Option<(String, String)>,
    dismissed_unmatched: Option<(String, String)>,
    last_unmatched: Option<UnmatchedMediaCache>,
    last_tick_now_secs: u64,
}

impl PlaybackTracker {
    /// Creates an empty playback tracker with no active session.
    pub fn new() -> Self {
        Self::default()
    }

    /// Returns a snapshot of the active playback session, if any.
    pub fn current_state(&self) -> Option<PlaybackState> {
        self.active.as_ref().map(|s| s.state.clone())
    }

    /// Returns the currently detected unmatched media if active and not dismissed.
    pub fn current_unmatched(&self) -> Option<UnmatchedPlayback> {
        if self.active.is_some() {
            return None;
        }
        let u = self.last_unmatched.as_ref()?;
        if self
            .dismissed_unmatched
            .as_ref()
            .is_some_and(|(p, t)| p == &u.player_name && t == &u.raw_title)
        {
            return None;
        }
        Some(UnmatchedPlayback {
            raw_title: u.raw_title.clone(),
            parsed_title: u.parsed_title.clone(),
            parsed_episode: u.parsed_episode,
            player_name: u.player_name.clone(),
            is_paused: u.is_paused,
        })
    }

    /// Clears cached unmatched/dismissed title lookups (e.g. after library or override edits).
    pub fn invalidate_cache(&mut self) {
        self.last_unmatched = None;
        self.dismissed_media = None;
        self.dismissed_unmatched = None;
    }

    /// Advances or initializes the active playback session from a detector snapshot at `now_secs`.
    pub fn tick(
        &mut self,
        detected: Option<DetectedMedia>,
        now_secs: u64,
        db: &Database,
        relations: &RelationTable,
    ) -> TrackerAction {
        self.last_tick_now_secs = now_secs;
        let Some(media) = detected else {
            return self.clear_all();
        };

        let Ok(settings) = db.load_settings() else {
            return TrackerAction::None;
        };
        if !settings.recognition_enabled {
            return self.clear_all();
        }

        // Fast path: same active media keeps ticking with a single PK lookup instead of full library scan.
        if self.active.as_ref().is_some_and(|s| {
            s.state.raw_title == media.raw_title && s.state.player_name == media.player_name
        }) {
            let active_anime_id = self.active.as_ref().expect("checked above").state.anime_id;
            match db.get_anime(active_anime_id) {
                Ok(Some(entry)) if entry.service == settings.active_service => {
                    return self.advance_existing_session(
                        &entry,
                        media,
                        now_secs,
                        settings.recognition_delay_secs,
                        settings.recognition_silent_update,
                        db,
                    );
                }
                Ok(_) => {
                    self.active = None;
                }
                Err(_) => return TrackerAction::None,
            }
        }

        // Fast path: same dismissed title stays ignored without re-scanning library.
        if self.dismissed.is_some()
            && self
                .dismissed_media
                .as_ref()
                .is_some_and(|(p, t)| p == &media.player_name && t == &media.raw_title)
        {
            return TrackerAction::None;
        }

        // Fast path: recently unmatched (player, title) stays cached until TTL expires or invalidated.
        if let Some(u) = self.last_unmatched.as_mut() {
            if u.player_name == media.player_name
                && u.raw_title == media.raw_title
                && now_secs.saturating_sub(u.checked_at_secs) < UNMATCHED_CACHE_TTL_SECS
            {
                u.is_paused = media.is_paused;
                return self.clear_active_and_dismissed();
            }
        }

        let parsed = parser::parse_media_title_with_extensions(
            &media.raw_title,
            &settings.video_extensions,
        );
        let parsed_title = parsed.title.clone();
        let parsed_episode = parsed.episode;
        let Ok(entries) = db.list_anime(settings.active_service, None) else {
            return TrackerAction::None;
        };
        let Ok(overrides) = db.list_overrides(settings.active_service) else {
            return TrackerAction::None;
        };
        let Some(matched) = matcher::match_media(&parsed, &entries, &overrides, relations) else {
            self.last_unmatched = Some(UnmatchedMediaCache {
                player_name: media.player_name,
                raw_title: media.raw_title,
                parsed_title,
                parsed_episode,
                is_paused: media.is_paused,
                checked_at_secs: now_secs,
            });
            return self.clear_active_and_dismissed();
        };
        let Some(entry) = entries.iter().find(|e| e.id == matched.anime_id) else {
            self.last_unmatched = Some(UnmatchedMediaCache {
                player_name: media.player_name,
                raw_title: media.raw_title,
                parsed_title,
                parsed_episode,
                is_paused: media.is_paused,
                checked_at_secs: now_secs,
            });
            return self.clear_active_and_dismissed();
        };

        self.last_unmatched = None;
        self.dismissed_unmatched = None;

        let session_key = (entry.id, matched.episode);
        if self.dismissed == Some(session_key) {
            self.dismissed_media = Some((media.player_name, media.raw_title));
            return TrackerAction::None;
        }
        self.dismissed = None;
        self.dismissed_media = None;

        let is_same_session = self
            .active
            .as_ref()
            .is_some_and(|s| s.state.anime_id == entry.id && s.state.episode == matched.episode);

        if is_same_session {
            return self.advance_existing_session(
                entry,
                media,
                now_secs,
                settings.recognition_delay_secs,
                settings.recognition_silent_update,
                db,
            );
        }

        let delay = settings.recognition_delay_secs;
        self.active = Some(ActiveSession {
            state: PlaybackState {
                anime_id: entry.id,
                anime_title: entry.title.clone(),
                cover_url: entry.cover_url.clone(),
                episode: matched.episode,
                player_name: media.player_name,
                raw_title: media.raw_title,
                parsed_title: Some(parsed_title),
                parsed_episode,
                is_paused: media.is_paused,
                remaining_secs: delay,
                total_delay_secs: delay,
                committed: false,
                is_rewatch: matched.episode <= entry.episodes_watched,
            },
            elapsed_secs: 0,
            last_tick_secs: now_secs,
        });

        self.maybe_auto_commit(settings.recognition_silent_update, db, true, None)
    }

    fn advance_existing_session(
        &mut self,
        entry: &AnimeEntry,
        media: DetectedMedia,
        now_secs: u64,
        delay_secs: u64,
        silent_update: bool,
        db: &Database,
    ) -> TrackerAction {
        let session = self.active.as_mut().expect("active session exists");
        let prev = session.state.clone();
        session.state.anime_title = entry.title.clone();
        session.state.cover_url = entry.cover_url.clone();
        session.state.player_name = media.player_name;
        session.state.raw_title = media.raw_title;
        session.state.total_delay_secs = delay_secs;

        if session.state.committed {
            session.state.is_paused = media.is_paused;
            session.last_tick_secs = now_secs;
            return if session.state != prev {
                TrackerAction::Updated(session.state.clone())
            } else {
                TrackerAction::None
            };
        }

        let delta = now_secs.saturating_sub(session.last_tick_secs);
        session.last_tick_secs = now_secs;
        if !media.is_paused {
            session.elapsed_secs = session.elapsed_secs.saturating_add(delta);
        }
        session.state.is_paused = media.is_paused;
        session.state.remaining_secs = session
            .state
            .total_delay_secs
            .saturating_sub(session.elapsed_secs);
        session.state.is_rewatch = session.state.episode <= entry.episodes_watched;

        self.maybe_auto_commit(silent_update, db, false, Some(prev))
    }

    fn maybe_auto_commit(
        &mut self,
        silent_update: bool,
        db: &Database,
        is_new_session: bool,
        prev_state: Option<PlaybackState>,
    ) -> TrackerAction {
        let should_auto_commit = self.active.as_ref().is_some_and(|s| {
            !s.state.committed
                && s.state.remaining_secs == 0
                && silent_update
                && !s.state.is_paused
        });

        if should_auto_commit {
            let session = self.active.as_mut().expect("active session exists");
            match commit_session(&mut session.state, db, "auto") {
                Ok(true) => return TrackerAction::Committed(session.state.clone()),
                Ok(false) => {
                    self.active = None;
                    return TrackerAction::Cleared;
                }
                Err(_) => {}
            }
        }

        let current = self.active.as_ref().expect("active session exists");
        if is_new_session || prev_state.as_ref() != Some(&current.state) {
            TrackerAction::Updated(current.state.clone())
        } else {
            TrackerAction::None
        }
    }

    /// Commits the current session immediately, updating progress unless it is a rewatch.
    pub fn manual_commit_now(&mut self, db: &Database) -> Result<Option<PlaybackState>> {
        let Some(session) = self.active.as_mut() else {
            return Ok(None);
        };
        if session.state.committed {
            return Ok(Some(session.state.clone()));
        }
        if commit_session(&mut session.state, db, "manual")? {
            Ok(Some(session.state.clone()))
        } else {
            self.active = None;
            Ok(None)
        }
    }

    /// Hides and ignores the current `(anime_id, episode)` session until playback stops or switches.
    pub fn dismiss_current(&mut self) {
        if let Some(session) = self.active.take() {
            self.dismissed = Some((session.state.anime_id, session.state.episode));
            self.dismissed_media = Some((session.state.player_name, session.state.raw_title));
        }
    }

    /// Hides the current unmatched playback title until the player switches titles or stops.
    pub fn dismiss_unmatched(&mut self) {
        if let Some(u) = self.last_unmatched.as_ref() {
            self.dismissed_unmatched = Some((u.player_name.clone(), u.raw_title.clone()));
        }
    }

    /// Manually binds the currently playing (active or unmatched) media to a chosen anime & episode.
    pub fn manual_match(
        &mut self,
        entry: &AnimeEntry,
        episode: u32,
        db: &Database,
    ) -> Result<Option<PlaybackState>> {
        let (player_name, raw_title, parsed_title, parsed_episode, is_paused) =
            if let Some(active) = self.active.as_ref() {
                (
                    active.state.player_name.clone(),
                    active.state.raw_title.clone(),
                    active.state.parsed_title.clone(),
                    active.state.parsed_episode,
                    active.state.is_paused,
                )
            } else if let Some(u) = self.last_unmatched.as_ref() {
                (
                    u.player_name.clone(),
                    u.raw_title.clone(),
                    Some(u.parsed_title.clone()),
                    u.parsed_episode,
                    u.is_paused,
                )
            } else {
                return Ok(None);
            };

        let delay = db.load_settings()?.recognition_delay_secs;
        let ep = episode.max(1);
        let state = PlaybackState {
            anime_id: entry.id,
            anime_title: entry.title.clone(),
            cover_url: entry.cover_url.clone(),
            episode: ep,
            player_name,
            raw_title,
            parsed_title,
            parsed_episode,
            is_paused,
            remaining_secs: delay,
            total_delay_secs: delay,
            committed: false,
            is_rewatch: ep <= entry.episodes_watched,
        };

        self.last_unmatched = None;
        self.dismissed = None;
        self.dismissed_media = None;
        self.dismissed_unmatched = None;
        self.active = Some(ActiveSession {
            state: state.clone(),
            elapsed_secs: 0,
            last_tick_secs: self.last_tick_now_secs,
        });
        Ok(Some(state))
    }

    fn clear_active_and_dismissed(&mut self) -> TrackerAction {
        self.dismissed = None;
        self.dismissed_media = None;
        if self.active.take().is_some() {
            TrackerAction::Cleared
        } else {
            TrackerAction::None
        }
    }

    pub fn clear_all(&mut self) -> TrackerAction {
        self.last_unmatched = None;
        self.dismissed_unmatched = None;
        self.clear_active_and_dismissed()
    }
}

fn commit_session(state: &mut PlaybackState, db: &Database, source: &str) -> Result<bool> {
    let Some(entry) = db.get_anime(state.anime_id)? else {
        return Ok(false);
    };

    let is_rewatch = state.episode <= entry.episodes_watched;
    if !is_rewatch {
        let new_status = next_status_on_progress(&entry, state.episode);
        db.update_progress(entry.id, state.episode, new_status)?;

        let now = Utc::now().timestamp();
        db.append_history(&HistoryEvent {
            id: 0,
            service: entry.service,
            anime_id: Some(entry.id),
            anime_title: entry.title.clone(),
            kind: "episode".to_string(),
            source: source.to_string(),
            details: format!("Episode {} -> {}", entry.episodes_watched, state.episode),
            timestamp: now,
        })?;
        if entry.service != ServiceKind::LocalOnly {
            db.enqueue_sync_op(&PendingSyncOp {
                id: 0,
                service: entry.service,
                service_id: entry.service_id.clone(),
                episodes_watched: Some(state.episode),
                status: new_status,
                score: None,
                notes: None,
                is_rewatching: None,
                num_times_rewatched: None,
                queued_at: now,
            })?;
        }
    }

    state.anime_title = entry.title;
    state.cover_url = entry.cover_url;
    state.remaining_secs = 0;
    state.committed = true;
    state.is_rewatch = is_rewatch;
    Ok(true)
}

fn next_status_on_progress(entry: &AnimeEntry, episode: u32) -> Option<AnimeStatus> {
    if entry.episodes_total == Some(episode)
        && matches!(entry.status, AnimeStatus::Watching | AnimeStatus::PlanToWatch)
    {
        Some(AnimeStatus::Completed)
    } else if entry.status == AnimeStatus::PlanToWatch {
        Some(AnimeStatus::Watching)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{AnimeEntry, AnimeStatus, ServiceKind};

    fn seed_anime(
        db: &Database,
        service_id: &str,
        mal_id: Option<i64>,
        title: &str,
        status: AnimeStatus,
        watched: u32,
        total: Option<u32>,
    ) -> i64 {
        db.upsert_anime(&AnimeEntry {
            id: 0,
            service: ServiceKind::MyAnimeList,
            service_id: service_id.to_string(),
            mal_id,
            title: title.to_string(),
            title_english: None,
            title_native: None,
            synonyms: Vec::new(),
            status,
            episodes_watched: watched,
            episodes_total: total,
            score: 0.0,
            mean_score: None,
            synopsis: None,
            genres: Vec::new(),
            studio: None,
            season: None,
            season_year: None,
            cover_url: Some("https://example.com/cover.jpg".to_string()),
            banner_url: None,
            local_episodes: Vec::new(),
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
        })
        .unwrap()
    }

    fn media(raw_title: &str, is_paused: bool) -> DetectedMedia {
        DetectedMedia {
            raw_title: raw_title.to_string(),
            player_name: "MPC-HC".to_string(),
            is_paused,
        }
    }

    #[test]
    fn countdown_pauses_when_media_is_paused_and_commits_at_delay() {
        let db = Database::open_in_memory().unwrap();
        let mut settings = db.load_settings().unwrap();
        settings.recognition_delay_secs = 120;
        settings.recognition_silent_update = true;
        db.save_settings(&settings).unwrap();

        let id = seed_anime(
            &db,
            "52991",
            Some(52991),
            "Sousou no Frieren",
            AnimeStatus::Watching,
            5,
            Some(28),
        );
        let relations = RelationTable::bundled();
        let mut tracker = PlaybackTracker::new();

        let ep6 = "[SubsPlease] Sousou no Frieren - 06 (1080p).mkv - MPC-HC";

        match tracker.tick(Some(media(ep6, false)), 0, &db, &relations) {
            TrackerAction::Updated(st) => {
                assert_eq!(st.anime_id, id);
                assert_eq!(st.episode, 6);
                assert_eq!(st.remaining_secs, 120);
                assert!(!st.is_paused);
                assert!(!st.committed);
                assert!(!st.is_rewatch);
            }
            other => panic!("expected Updated at t=0, got {other:?}"),
        }

        match tracker.tick(Some(media(ep6, false)), 60, &db, &relations) {
            TrackerAction::Updated(st) => {
                assert_eq!(st.remaining_secs, 60);
                assert!(!st.is_paused);
                assert!(!st.committed);
            }
            other => panic!("expected Updated at t=60, got {other:?}"),
        }

        match tracker.tick(Some(media(ep6, true)), 110, &db, &relations) {
            TrackerAction::Updated(st) => {
                assert_eq!(st.remaining_secs, 60);
                assert!(st.is_paused);
                assert!(!st.committed);
            }
            other => panic!("expected Updated (paused) at t=110, got {other:?}"),
        }

        // Resuming after a 50s pause at t=170 completes the remaining 60s.
        match tracker.tick(Some(media(ep6, false)), 170, &db, &relations) {
            TrackerAction::Committed(st) => {
                assert_eq!(st.episode, 6);
                assert_eq!(st.remaining_secs, 0);
                assert!(st.committed);
                assert!(!st.is_paused);
                assert!(!st.is_rewatch);
            }
            other => panic!("expected Committed at t=170, got {other:?}"),
        }

        // Subsequent ticks while still watching the committed episode do not duplicate commits.
        assert_eq!(
            tracker.tick(Some(media(ep6, false)), 180, &db, &relations),
            TrackerAction::None
        );

        let updated = db.get_anime(id).unwrap().unwrap();
        assert_eq!(updated.episodes_watched, 6);
        assert_eq!(updated.status, AnimeStatus::Watching);

        let ops = db.list_pending_sync_ops(ServiceKind::MyAnimeList).unwrap();
        assert_eq!(ops.len(), 1);
        assert_eq!(ops[0].service_id, "52991");
        assert_eq!(ops[0].episodes_watched, Some(6));

        let history = db.list_history(ServiceKind::MyAnimeList, None).unwrap();
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].kind, "episode");
        assert_eq!(history[0].source, "auto");
        assert_eq!(history[0].anime_id, Some(id));
    }

    #[test]
    fn rewatching_older_episode_does_not_regress_watched_count() {
        let db = Database::open_in_memory().unwrap();
        let mut settings = db.load_settings().unwrap();
        settings.recognition_delay_secs = 120;
        settings.recognition_silent_update = true;
        db.save_settings(&settings).unwrap();

        let id = seed_anime(
            &db,
            "52991",
            Some(52991),
            "Sousou no Frieren",
            AnimeStatus::Watching,
            10,
            Some(28),
        );
        let relations = RelationTable::bundled();
        let mut tracker = PlaybackTracker::new();

        let ep3 = "[SubsPlease] Sousou no Frieren - 03 (1080p).mkv";
        match tracker.tick(Some(media(ep3, false)), 0, &db, &relations) {
            TrackerAction::Updated(st) => {
                assert!(st.is_rewatch);
                assert_eq!(st.remaining_secs, 120);
            }
            other => panic!("expected Updated at t=0, got {other:?}"),
        }

        match tracker.tick(Some(media(ep3, false)), 130, &db, &relations) {
            TrackerAction::Committed(st) => {
                assert!(st.is_rewatch);
                assert!(st.committed);
                assert_eq!(st.remaining_secs, 0);
            }
            other => panic!("expected Committed at t=130, got {other:?}"),
        }

        let entry = db.get_anime(id).unwrap().unwrap();
        assert_eq!(entry.episodes_watched, 10);
        assert!(db
            .list_pending_sync_ops(ServiceKind::MyAnimeList)
            .unwrap()
            .is_empty());
        assert!(db
            .list_history(ServiceKind::MyAnimeList, None)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn manual_commit_now_and_dismiss_current_control_active_session() {
        let db = Database::open_in_memory().unwrap();
        let id = seed_anime(
            &db,
            "52991",
            Some(52991),
            "Sousou no Frieren",
            AnimeStatus::PlanToWatch,
            0,
            Some(28),
        );
        let relations = RelationTable::bundled();
        let mut tracker = PlaybackTracker::new();

        assert_eq!(tracker.manual_commit_now(&db).unwrap(), None);

        let ep1 = "[SubsPlease] Sousou no Frieren - 01.mkv";
        assert!(matches!(
            tracker.tick(Some(media(ep1, false)), 0, &db, &relations),
            TrackerAction::Updated(_)
        ));

        let committed = tracker.manual_commit_now(&db).unwrap().unwrap();
        assert!(committed.committed);
        assert_eq!(committed.remaining_secs, 0);
        assert!(!committed.is_rewatch);

        // Calling manual_commit_now again must be idempotent.
        let again = tracker.manual_commit_now(&db).unwrap().unwrap();
        assert_eq!(again, committed);

        let entry = db.get_anime(id).unwrap().unwrap();
        assert_eq!(entry.episodes_watched, 1);
        assert_eq!(entry.status, AnimeStatus::Watching);
        assert_eq!(
            db.list_pending_sync_ops(ServiceKind::MyAnimeList)
                .unwrap()
                .len(),
            1
        );
        let history = db.list_history(ServiceKind::MyAnimeList, None).unwrap();
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].source, "manual");

        // Switch to Ep 2, then dismiss it; Ep 2 must stay hidden until cleared or changed.
        let ep2 = "[SubsPlease] Sousou no Frieren - 02.mkv";
        assert!(matches!(
            tracker.tick(Some(media(ep2, false)), 10, &db, &relations),
            TrackerAction::Updated(_)
        ));
        tracker.dismiss_current();
        assert_eq!(tracker.current_state(), None);
        assert_eq!(
            tracker.tick(Some(media(ep2, false)), 20, &db, &relations),
            TrackerAction::None
        );
        assert_eq!(tracker.current_state(), None);

        // Once player closes (None), re-opening Ep 2 starts tracking again.
        assert_eq!(tracker.tick(None, 25, &db, &relations), TrackerAction::None);
        assert!(matches!(
            tracker.tick(Some(media(ep2, false)), 30, &db, &relations),
            TrackerAction::Updated(_)
        ));
    }

    #[test]
    fn confirm_mode_holds_at_zero_until_manual_commit_or_dismiss() {
        let db = Database::open_in_memory().unwrap();
        let mut settings = db.load_settings().unwrap();
        settings.recognition_delay_secs = 60;
        settings.recognition_silent_update = false;
        db.save_settings(&settings).unwrap();

        let id = seed_anime(
            &db,
            "52991",
            Some(52991),
            "Sousou no Frieren",
            AnimeStatus::Watching,
            2,
            Some(28),
        );
        let relations = RelationTable::bundled();
        let mut tracker = PlaybackTracker::new();

        let ep3 = "Sousou no Frieren - 03.mkv";
        assert!(matches!(
            tracker.tick(Some(media(ep3, false)), 0, &db, &relations),
            TrackerAction::Updated(st) if st.remaining_secs == 60 && !st.committed
        ));

        // Repeated identical paused ticks do not emit duplicate updates.
        assert!(matches!(
            tracker.tick(Some(media(ep3, true)), 10, &db, &relations),
            TrackerAction::Updated(st) if st.remaining_secs == 60 && st.is_paused
        ));
        assert_eq!(
            tracker.tick(Some(media(ep3, true)), 20, &db, &relations),
            TrackerAction::None
        );

        match tracker.tick(Some(media(ep3, false)), 80, &db, &relations) {
            TrackerAction::Updated(st) => {
                assert_eq!(st.remaining_secs, 0);
                assert!(!st.committed);
            }
            other => panic!("expected Updated holding at 0 in confirm mode, got {other:?}"),
        }

        // Does not auto-commit on subsequent ticks while silent update is disabled.
        assert_eq!(
            tracker.tick(Some(media(ep3, false)), 95, &db, &relations),
            TrackerAction::None
        );
        assert_eq!(db.get_anime(id).unwrap().unwrap().episodes_watched, 2);
        assert!(db
            .list_pending_sync_ops(ServiceKind::MyAnimeList)
            .unwrap()
            .is_empty());

        let state = tracker.manual_commit_now(&db).unwrap().unwrap();
        assert!(state.committed);
        assert_eq!(db.get_anime(id).unwrap().unwrap().episodes_watched, 3);
        assert_eq!(
            db.list_pending_sync_ops(ServiceKind::MyAnimeList)
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn episode_switch_resets_countdown_completes_final_episode_and_clears_on_stop() {
        let db = Database::open_in_memory().unwrap();
        let mut settings = db.load_settings().unwrap();
        settings.recognition_delay_secs = 100;
        settings.recognition_silent_update = true;
        db.save_settings(&settings).unwrap();

        let s1_id = seed_anime(
            &db,
            "41457",
            Some(41457),
            "86",
            AnimeStatus::Watching,
            11,
            Some(11),
        );
        let s2_id = seed_anime(
            &db,
            "48569",
            Some(48569),
            "86 Part 2",
            AnimeStatus::Watching,
            1,
            Some(12),
        );
        let movie_id = seed_anime(
            &db,
            "99900",
            Some(99900),
            "Short Anime",
            AnimeStatus::Watching,
            1,
            Some(2),
        );

        let relations = RelationTable::bundled();
        let mut tracker = PlaybackTracker::new();

        // Redirects 86 - 14.mkv to 86 Part 2 Ep 3, ticks halfway, then switches to Short Anime Ep 2.
        let ep14 = "[SubsPlease] 86 - 14.mkv";
        match tracker.tick(Some(media(ep14, false)), 0, &db, &relations) {
            TrackerAction::Updated(st) => {
                assert_eq!(st.anime_id, s2_id);
                assert_eq!(st.episode, 3);
                assert_eq!(st.remaining_secs, 100);
            }
            other => panic!("expected Updated for 86 Part 2 Ep 3, got {other:?}"),
        }
        assert!(matches!(
            tracker.tick(Some(media(ep14, false)), 50, &db, &relations),
            TrackerAction::Updated(st) if st.remaining_secs == 50
        ));

        // Switching episode/anime resets countdown back to 100s.
        let final_ep = "Short Anime - 02.mkv";
        match tracker.tick(Some(media(final_ep, false)), 60, &db, &relations) {
            TrackerAction::Updated(st) => {
                assert_eq!(st.anime_id, movie_id);
                assert_eq!(st.episode, 2);
                assert_eq!(st.remaining_secs, 100);
            }
            other => panic!("expected reset Updated for Short Anime Ep 2, got {other:?}"),
        }

        // Final episode completes Watching -> Completed.
        match tracker.tick(Some(media(final_ep, false)), 160, &db, &relations) {
            TrackerAction::Committed(st) => {
                assert_eq!(st.anime_id, movie_id);
                assert!(st.committed);
            }
            other => panic!("expected Committed at t=160, got {other:?}"),
        }
        let completed_entry = db.get_anime(movie_id).unwrap().unwrap();
        assert_eq!(completed_entry.episodes_watched, 2);
        assert_eq!(completed_entry.status, AnimeStatus::Completed);
        assert_eq!(db.get_anime(s1_id).unwrap().unwrap().episodes_watched, 11);

        // Closing media clears state and returns Cleared once, then None.
        assert_eq!(
            tracker.tick(None, 170, &db, &relations),
            TrackerAction::Cleared
        );
        assert_eq!(tracker.current_state(), None);
        assert_eq!(tracker.tick(None, 175, &db, &relations), TrackerAction::None);
    }

    #[test]
    fn local_only_commit_updates_progress_and_history_without_enqueuing_sync_ops_and_strips_custom_exts() {
        let db = Database::open_in_memory().unwrap();
        let mut settings = db.load_settings().unwrap();
        settings.active_service = ServiceKind::LocalOnly;
        settings.recognition_delay_secs = 30;
        settings.recognition_silent_update = true;
        settings.video_extensions.push(".m4v".to_string());
        settings.video_extensions.push(".ts".to_string());
        db.save_settings(&settings).unwrap();

        let id = db
            .upsert_anime(&AnimeEntry {
                id: 0,
                service: ServiceKind::LocalOnly,
                service_id: "local-52991".to_string(),
                mal_id: Some(52991),
                title: "Sousou no Frieren".to_string(),
                title_english: None,
                title_native: None,
                synonyms: Vec::new(),
                status: AnimeStatus::Watching,
                episodes_watched: 5,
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
            })
            .unwrap();

        let relations = RelationTable::bundled();
        let mut tracker = PlaybackTracker::new();
        let raw = "Sousou no Frieren - 06.m4v - MPC-HC";

        assert!(matches!(
            tracker.tick(Some(media(raw, false)), 0, &db, &relations),
            TrackerAction::Updated(st) if st.anime_id == id && st.episode == 6
        ));
        assert!(matches!(
            tracker.tick(Some(media(raw, false)), 30, &db, &relations),
            TrackerAction::Committed(st) if st.committed && st.episode == 6
        ));

        let updated = db.get_anime(id).unwrap().unwrap();
        assert_eq!(updated.episodes_watched, 6);

        let history = db.list_history(ServiceKind::LocalOnly, None).unwrap();
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].kind, "episode");
        assert_eq!(history[0].source, "auto");
        assert_eq!(history[0].anime_id, Some(id));

        assert!(db
            .list_pending_sync_ops(ServiceKind::LocalOnly)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn caches_unmatched_media_until_title_changes_ttl_expires_or_invalidated() {
        let db = Database::open_in_memory().unwrap();
        let relations = RelationTable::bundled();
        let mut tracker = PlaybackTracker::new();

        let title = "[SubsPlease] Sousou no Frieren - 06.mkv - VLC media player";
        // Initially anime is not in DB -> unmatched and cached.
        assert_eq!(
            tracker.tick(Some(media(title, false)), 0, &db, &relations),
            TrackerAction::None
        );

        // Seed anime right after the miss; within TTL, same title must stay cached as miss
        // instead of re-querying SQLite and re-running fuzzy matching every 3s.
        let id = seed_anime(
            &db,
            "52991",
            Some(52991),
            "Sousou no Frieren",
            AnimeStatus::Watching,
            5,
            Some(28),
        );
        assert_eq!(
            tracker.tick(Some(media(title, false)), 3, &db, &relations),
            TrackerAction::None
        );

        // Explicit cache invalidation (e.g. after library/override change) immediately re-evaluates.
        tracker.invalidate_cache();
        assert!(matches!(
            tracker.tick(Some(media(title, false)), 6, &db, &relations),
            TrackerAction::Updated(st) if st.anime_id == id && st.episode == 6
        ));

        // Test TTL expiry path with a different unmatched title.
        let other = "[SubsPlease] Bocchi the Rock - 01.mkv - VLC media player";
        assert_eq!(
            tracker.tick(Some(media(other, false)), 10, &db, &relations),
            TrackerAction::Cleared
        );
        let bocchi_id = seed_anime(
            &db,
            "47917",
            Some(47917),
            "Bocchi the Rock!",
            AnimeStatus::Watching,
            0,
            Some(12),
        );
        // Still cached within 30s TTL.
        assert_eq!(
            tracker.tick(Some(media(other, false)), 25, &db, &relations),
            TrackerAction::None
        );
        // Past 30s TTL -> re-evaluates and matches.
        assert!(matches!(
            tracker.tick(Some(media(other, false)), 45, &db, &relations),
            TrackerAction::Updated(st) if st.anime_id == bocchi_id && st.episode == 1
        ));
    }

    #[test]
    fn manual_match_binds_unmatched_playback_and_continues_countdown() {
        let db = Database::open_in_memory().unwrap();
        let mut settings = db.load_settings().unwrap();
        settings.recognition_delay_secs = 60;
        db.save_settings(&settings).unwrap();

        let id = seed_anime(
            &db,
            "52991",
            Some(52991),
            "Sousou no Frieren",
            AnimeStatus::Watching,
            5,
            Some(28),
        );
        let relations = RelationTable::bundled();
        let mut tracker = PlaybackTracker::new();

        let mystery = "[SubsPlease] Completely Unrelated Alias - 06.mkv";
        assert_eq!(
            tracker.tick(Some(media(mystery, false)), 10, &db, &relations),
            TrackerAction::None
        );

        let unmatched = tracker
            .current_unmatched()
            .expect("unmatched media should be reported");
        assert_eq!(unmatched.parsed_episode, Some(6));
        assert_eq!(unmatched.raw_title, mystery);

        let entry = db.get_anime(id).unwrap().unwrap();
        let bound = tracker
            .manual_match(&entry, 6, &db)
            .unwrap()
            .expect("manual_match should bind session");
        assert_eq!(bound.anime_id, id);
        assert_eq!(bound.episode, 6);
        assert_eq!(bound.remaining_secs, 60);
        assert!(tracker.current_unmatched().is_none());

        // Subsequent poll with the same raw title advances the manually bound session.
        match tracker.tick(Some(media(mystery, false)), 25, &db, &relations) {
            TrackerAction::Updated(st) => {
                assert_eq!(st.anime_id, id);
                assert_eq!(st.remaining_secs, 45);
            }
            other => panic!("expected Updated advancing manual session, got {other:?}"),
        }
    }
}
