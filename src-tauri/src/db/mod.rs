pub mod migrations;

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use anyhow::{anyhow, bail, Result};
use chrono::Utc;
use rusqlite::{params, types::Type, Connection, OptionalExtension, Row};

use crate::models::{
    AiringStatus, AnimeEntry, AnimeOverride, AnimeStatus, AppSettings, HistoryEvent, LocalEpisode,
    MangaEntry, MangaStatus, PendingMangaSyncOp, PendingSyncOp, PublishingStatus, ServiceKind,
};

/// Thread-safe SQLite repository backing all anime lists, overrides, history, sync queue, and settings.
pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    /// Opens an isolated in-memory SQLite database with schema migrations applied.
    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        Self::configure_connection(&conn, false)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    /// Opens or creates a file-backed SQLite database at `path` with schema migrations applied.
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)?;
            }
        }
        let conn = Connection::open(path)?;
        Self::configure_connection(&conn, true)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    fn configure_connection(conn: &Connection, is_file_backed: bool) -> Result<()> {
        conn.execute_batch("PRAGMA foreign_keys = ON;")?;
        if is_file_backed {
            conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;")?;
        }
        migrations::run(conn)?;
        Ok(())
    }

    fn lock_conn(&self) -> Result<MutexGuard<'_, Connection>> {
        self.conn
            .lock()
            .map_err(|_| anyhow!("database mutex poisoned"))
    }

    /// Inserts or updates an anime entry within its `(service, service_id)` namespace, preserving `id`
    /// and dependent local episode/override rows on conflict.
    pub fn upsert_anime(&self, entry: &AnimeEntry) -> Result<i64> {
        let conn = self.lock_conn()?;
        let synonyms_json = serde_json::to_string(&entry.synonyms)?;
        let genres_json = serde_json::to_string(&entry.genres)?;
        let custom_tags_json = serde_json::to_string(&entry.custom_tags)?;

        let id: i64 = conn.query_row(
            r#"
            INSERT INTO anime_entries (
                service, service_id, mal_id, title, title_english, title_native,
                synonyms_json, status, episodes_watched, episodes_total, score, mean_score,
                synopsis, genres_json, studio, season, season_year,
                cover_url, banner_url, notes, updated_at,
                airing_status, start_date, end_date, next_airing_episode, next_airing_at,
                is_rewatching, num_times_rewatched, user_finish_date, user_start_date, media_type,
                broadcast_day, broadcast_time, custom_tags_json
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31, ?32, ?33, ?34)
            ON CONFLICT(service, service_id) DO UPDATE SET
                mal_id = COALESCE(excluded.mal_id, anime_entries.mal_id),
                title = excluded.title,
                title_english = COALESCE(excluded.title_english, anime_entries.title_english),
                title_native = COALESCE(excluded.title_native, anime_entries.title_native),
                synonyms_json = CASE WHEN excluded.synonyms_json = '[]' THEN anime_entries.synonyms_json ELSE excluded.synonyms_json END,
                status = excluded.status,
                episodes_watched = excluded.episodes_watched,
                episodes_total = COALESCE(excluded.episodes_total, anime_entries.episodes_total),
                score = excluded.score,
                mean_score = COALESCE(excluded.mean_score, anime_entries.mean_score),
                synopsis = COALESCE(excluded.synopsis, anime_entries.synopsis),
                genres_json = CASE WHEN excluded.genres_json = '[]' THEN anime_entries.genres_json ELSE excluded.genres_json END,
                studio = COALESCE(excluded.studio, anime_entries.studio),
                season = COALESCE(excluded.season, anime_entries.season),
                season_year = COALESCE(excluded.season_year, anime_entries.season_year),
                cover_url = COALESCE(excluded.cover_url, anime_entries.cover_url),
                banner_url = COALESCE(excluded.banner_url, anime_entries.banner_url),
                notes = excluded.notes,
                updated_at = excluded.updated_at,
                airing_status = COALESCE(excluded.airing_status, anime_entries.airing_status),
                start_date = COALESCE(excluded.start_date, anime_entries.start_date),
                end_date = COALESCE(excluded.end_date, anime_entries.end_date),
                next_airing_episode = CASE WHEN excluded.airing_status = 'finished_airing' THEN NULL ELSE COALESCE(excluded.next_airing_episode, anime_entries.next_airing_episode) END,
                next_airing_at = CASE WHEN excluded.airing_status = 'finished_airing' THEN NULL ELSE COALESCE(excluded.next_airing_at, anime_entries.next_airing_at) END,
                is_rewatching = excluded.is_rewatching,
                num_times_rewatched = excluded.num_times_rewatched,
                user_finish_date = COALESCE(excluded.user_finish_date, anime_entries.user_finish_date),
                user_start_date = COALESCE(excluded.user_start_date, anime_entries.user_start_date),
                media_type = COALESCE(excluded.media_type, anime_entries.media_type),
                broadcast_day = COALESCE(excluded.broadcast_day, anime_entries.broadcast_day),
                broadcast_time = COALESCE(excluded.broadcast_time, anime_entries.broadcast_time),
                custom_tags_json = CASE WHEN excluded.custom_tags_json = '[]' THEN anime_entries.custom_tags_json ELSE excluded.custom_tags_json END
            RETURNING id
            "#,
            params![
                entry.service.as_str(),
                entry.service_id,
                entry.mal_id,
                entry.title,
                entry.title_english,
                entry.title_native,
                synonyms_json,
                entry.status.as_str(),
                i64::from(entry.episodes_watched),
                entry.episodes_total.map(i64::from),
                f64::from(entry.score),
                entry.mean_score.map(f64::from),
                entry.synopsis,
                genres_json,
                entry.studio,
                entry.season,
                entry.season_year,
                entry.cover_url,
                entry.banner_url,
                entry.notes,
                entry.updated_at,
                entry.airing_status.map(AiringStatus::as_str),
                entry.start_date,
                entry.end_date,
                entry.next_airing_episode.map(i64::from),
                entry.next_airing_at,
                i64::from(entry.is_rewatching),
                i64::from(entry.num_times_rewatched),
                entry.user_finish_date,
                entry.user_start_date,
                entry.media_type,
                entry.broadcast_day,
                entry.broadcast_time,
                custom_tags_json,
            ],
            |row| row.get(0),
        )?;

        Ok(id)
    }

    pub fn list_anime(
        &self,
        service: ServiceKind,
        status: Option<AnimeStatus>,
    ) -> Result<Vec<AnimeEntry>> {
        let conn = self.lock_conn()?;
        let mut entries = match status {
            Some(st) => {
                let mut stmt = conn.prepare(
                    r#"
                    SELECT id, service, service_id, mal_id, title, title_english, title_native,
                           synonyms_json, status, episodes_watched, episodes_total, score,
                           synopsis, genres_json, studio, season, season_year,
                           cover_url, banner_url, notes, updated_at,
                           airing_status, start_date, end_date, next_airing_episode, next_airing_at,
                           is_rewatching, num_times_rewatched, user_finish_date, mean_score, user_start_date, media_type,
                           broadcast_day, broadcast_time, custom_tags_json
                    FROM anime_entries
                    WHERE service = ?1 AND status = ?2
                    ORDER BY updated_at DESC, title ASC, id ASC
                    "#,
                )?;
                let rows = stmt.query_map(params![service.as_str(), st.as_str()], row_to_anime_entry)?;
                rows.collect::<rusqlite::Result<Vec<_>>>()?
            }
            None => {
                let mut stmt = conn.prepare(
                    r#"
                    SELECT id, service, service_id, mal_id, title, title_english, title_native,
                           synonyms_json, status, episodes_watched, episodes_total, score,
                           synopsis, genres_json, studio, season, season_year,
                           cover_url, banner_url, notes, updated_at,
                           airing_status, start_date, end_date, next_airing_episode, next_airing_at,
                           is_rewatching, num_times_rewatched, user_finish_date, mean_score, user_start_date, media_type,
                           broadcast_day, broadcast_time, custom_tags_json
                    FROM anime_entries
                    WHERE service = ?1
                    ORDER BY updated_at DESC, title ASC, id ASC
                    "#,
                )?;
                let rows = stmt.query_map(params![service.as_str()], row_to_anime_entry)?;
                rows.collect::<rusqlite::Result<Vec<_>>>()?
            }
        };

        if entries.is_empty() {
            return Ok(entries);
        }

        let mut ep_stmt = conn.prepare(
            r#"
            SELECT DISTINCT le.anime_id, le.episode_number
            FROM local_episodes le
            INNER JOIN anime_entries ae ON ae.id = le.anime_id
            WHERE ae.service = ?1
            ORDER BY le.anime_id ASC, le.episode_number ASC
            "#,
        )?;
        let mut ep_map: HashMap<i64, Vec<u32>> = HashMap::new();
        let ep_rows = ep_stmt.query_map(params![service.as_str()], |row| {
            let anime_id: i64 = row.get(0)?;
            let ep_num: i64 = row.get(1)?;
            let ep_u32 = u32::try_from(ep_num).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(1, Type::Integer, Box::new(e))
            })?;
            Ok((anime_id, ep_u32))
        })?;
        for pair in ep_rows {
            let (anime_id, ep_num) = pair?;
            ep_map.entry(anime_id).or_default().push(ep_num);
        }

        for entry in &mut entries {
            if let Some(eps) = ep_map.remove(&entry.id) {
                entry.local_episodes = eps;
            }
        }

        Ok(entries)
    }

    pub fn get_anime(&self, id: i64) -> Result<Option<AnimeEntry>> {
        let conn = self.lock_conn()?;
        let mut entry = conn
            .query_row(
                r#"
                SELECT id, service, service_id, mal_id, title, title_english, title_native,
                       synonyms_json, status, episodes_watched, episodes_total, score,
                       synopsis, genres_json, studio, season, season_year,
                       cover_url, banner_url, notes, updated_at,
                       airing_status, start_date, end_date, next_airing_episode, next_airing_at,
                       is_rewatching, num_times_rewatched, user_finish_date, mean_score, user_start_date, media_type,
                       broadcast_day, broadcast_time, custom_tags_json
                FROM anime_entries
                WHERE id = ?1
                "#,
                params![id],
                row_to_anime_entry,
            )
            .optional()?;

        if let Some(ref mut anime) = entry {
            let mut stmt = conn.prepare(
                "SELECT DISTINCT episode_number FROM local_episodes WHERE anime_id = ?1 ORDER BY episode_number ASC",
            )?;
            let rows = stmt.query_map(params![id], |row| {
                let ep: i64 = row.get(0)?;
                u32::try_from(ep).map_err(|e| {
                    rusqlite::Error::FromSqlConversionFailure(0, Type::Integer, Box::new(e))
                })
            })?;
            anime.local_episodes = rows.collect::<rusqlite::Result<Vec<_>>>()?;
        }

        Ok(entry)
    }

    pub fn set_anime_user_dates(
        &self,
        id: i64,
        user_start_date: Option<&str>,
        user_finish_date: Option<&str>,
    ) -> Result<()> {
        let conn = self.lock_conn()?;
        conn.execute(
            "UPDATE anime_entries SET user_start_date = ?2, user_finish_date = ?3 WHERE id = ?1",
            params![id, user_start_date, user_finish_date],
        )?;
        Ok(())
    }

    pub fn set_anime_custom_tags(&self, id: i64, tags: &[String]) -> Result<()> {
        let conn = self.lock_conn()?;
        let tags_json = serde_json::to_string(tags)?;
        conn.execute(
            "UPDATE anime_entries SET custom_tags_json = ?2 WHERE id = ?1",
            params![id, tags_json],
        )?;
        Ok(())
    }

    pub fn delete_anime(&self, id: i64) -> Result<()> {
        let conn = self.lock_conn()?;
        conn.execute("DELETE FROM anime_entries WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn update_anime_synopsis(&self, id: i64, synopsis: &str) -> Result<()> {
        let conn = self.lock_conn()?;
        conn.execute(
            "UPDATE anime_entries SET synopsis = ?1 WHERE id = ?2",
            params![synopsis, id],
        )?;
        Ok(())
    }

    pub fn update_manga_synopsis(&self, id: i64, synopsis: &str) -> Result<()> {
        let conn = self.lock_conn()?;
        conn.execute(
            "UPDATE manga_entries SET synopsis = ?1 WHERE id = ?2",
            params![synopsis, id],
        )?;
        Ok(())
    }

    pub fn update_progress(
        &self,
        id: i64,
        episodes_watched: u32,
        status: Option<AnimeStatus>,
    ) -> Result<()> {
        let conn = self.lock_conn()?;
        let now = Utc::now().timestamp();
        let affected = match status {
            Some(st) => conn.execute(
                "UPDATE anime_entries SET episodes_watched = ?1, status = ?2, updated_at = ?3 WHERE id = ?4",
                params![i64::from(episodes_watched), st.as_str(), now, id],
            )?,
            None => conn.execute(
                "UPDATE anime_entries SET episodes_watched = ?1, updated_at = ?2 WHERE id = ?3",
                params![i64::from(episodes_watched), now, id],
            )?,
        };
        if affected == 0 {
            bail!("anime entry {id} not found");
        }
        Ok(())
    }

    pub fn set_override(&self, override_data: &AnimeOverride) -> Result<()> {
        let conn = self.lock_conn()?;
        let aliases_json = serde_json::to_string(&override_data.custom_aliases)?;
        let ignore_json = serde_json::to_string(&override_data.ignore_patterns)?;
        conn.execute(
            r#"
            INSERT INTO anime_overrides (
                anime_id, assigned_folder, custom_aliases_json, episode_offset, ignore_patterns_json
            )
            VALUES (?1, ?2, ?3, ?4, ?5)
            ON CONFLICT(anime_id) DO UPDATE SET
                assigned_folder = excluded.assigned_folder,
                custom_aliases_json = excluded.custom_aliases_json,
                episode_offset = excluded.episode_offset,
                ignore_patterns_json = excluded.ignore_patterns_json
            "#,
            params![
                override_data.anime_id,
                override_data.assigned_folder,
                aliases_json,
                override_data.episode_offset,
                ignore_json,
            ],
        )?;
        Ok(())
    }

    pub fn get_override(&self, anime_id: i64) -> Result<Option<AnimeOverride>> {
        let conn = self.lock_conn()?;
        let ov = conn
            .query_row(
                "SELECT anime_id, assigned_folder, custom_aliases_json, episode_offset, ignore_patterns_json FROM anime_overrides WHERE anime_id = ?1",
                params![anime_id],
                row_to_override,
            )
            .optional()?;
        Ok(ov)
    }

    pub fn list_overrides(&self, service: ServiceKind) -> Result<HashMap<i64, AnimeOverride>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            r#"
            SELECT ao.anime_id, ao.assigned_folder, ao.custom_aliases_json, ao.episode_offset, ao.ignore_patterns_json
            FROM anime_overrides ao
            INNER JOIN anime_entries ae ON ae.id = ao.anime_id
            WHERE ae.service = ?1
            "#,
        )?;
        let rows = stmt.query_map(params![service.as_str()], row_to_override)?;
        let mut map = HashMap::new();
        for row in rows {
            let ov = row?;
            map.insert(ov.anime_id, ov);
        }
        Ok(map)
    }

    pub fn replace_local_episodes(&self, anime_id: i64, episodes: &[LocalEpisode]) -> Result<()> {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction()?;
        tx.execute(
            "DELETE FROM local_episodes WHERE anime_id = ?1",
            params![anime_id],
        )?;
        {
            let mut stmt = tx.prepare(
                r#"
                INSERT INTO local_episodes (anime_id, episode_number, file_path, file_size)
                VALUES (?1, ?2, ?3, ?4)
                ON CONFLICT(anime_id, file_path) DO UPDATE SET
                    episode_number = excluded.episode_number,
                    file_size = excluded.file_size
                "#,
            )?;
            for ep in episodes {
                let file_size = i64::try_from(ep.file_size)
                    .map_err(|_| anyhow!("file_size overflows SQLite INTEGER"))?;
                stmt.execute(params![
                    anime_id,
                    i64::from(ep.episode_number),
                    ep.file_path,
                    file_size,
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn list_local_episodes(&self, anime_id: i64) -> Result<Vec<LocalEpisode>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            r#"
            SELECT anime_id, episode_number, file_path, file_size
            FROM local_episodes
            WHERE anime_id = ?1
            ORDER BY episode_number ASC, file_path ASC
            "#,
        )?;
        let rows = stmt.query_map(params![anime_id], |row| {
            let ep_num: i64 = row.get(1)?;
            let size_i64: i64 = row.get(3)?;
            Ok(LocalEpisode {
                anime_id: row.get(0)?,
                episode_number: u32::try_from(ep_num).map_err(|e| {
                    rusqlite::Error::FromSqlConversionFailure(1, Type::Integer, Box::new(e))
                })?,
                file_path: row.get(2)?,
                file_size: u64::try_from(size_i64).map_err(|e| {
                    rusqlite::Error::FromSqlConversionFailure(3, Type::Integer, Box::new(e))
                })?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    /// Returns true if `file_path` matches a tracked row in `local_episodes` using normalized path comparison.
    pub fn has_local_episode_path(&self, file_path: &str) -> Result<bool> {
        let trimmed = file_path.trim();
        if trimmed.is_empty() {
            return Ok(false);
        }
        let target_key = crate::library::normalize_path_key(Path::new(trimmed));
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare("SELECT file_path FROM local_episodes")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        for row in rows {
            let stored = row?;
            if stored == trimmed
                || crate::library::normalize_path_key(Path::new(&stored)) == target_key
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    pub fn append_history(&self, event: &HistoryEvent) -> Result<i64> {
        let conn = self.lock_conn()?;
        conn.execute(
            r#"
            INSERT INTO history_events (service, anime_id, anime_title, kind, source, details, timestamp)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
            "#,
            params![
                event.service.as_str(),
                event.anime_id,
                event.anime_title,
                event.kind,
                event.source,
                event.details,
                event.timestamp,
            ],
        )?;
        Ok(conn.last_insert_rowid())
    }

    pub fn list_history(
        &self,
        service: ServiceKind,
        limit: Option<usize>,
    ) -> Result<Vec<HistoryEvent>> {
        self.list_history_by_category(service, limit, None)
    }

    pub fn list_history_by_category(
        &self,
        service: ServiceKind,
        limit: Option<usize>,
        category: Option<&str>,
    ) -> Result<Vec<HistoryEvent>> {
        let conn = self.lock_conn()?;
        let filter_clause = match category.map(str::trim).map(str::to_ascii_lowercase).as_deref() {
            Some("activity") | Some("sync") => {
                " AND (LOWER(kind) = 'sync' OR LOWER(source) IN ('sync', 'import', 'system'))"
            }
            Some("media") | Some("updates") => {
                " AND NOT (LOWER(kind) = 'sync' OR LOWER(source) IN ('sync', 'import', 'system'))"
            }
            _ => "",
        };

        let events = match limit {
            Some(lim) => {
                let lim_i64 = i64::try_from(lim).unwrap_or(i64::MAX);
                let sql = format!(
                    "SELECT id, service, anime_id, anime_title, kind, source, details, timestamp \
                     FROM history_events \
                     WHERE service = ?1{filter_clause} \
                     ORDER BY timestamp DESC, id DESC \
                     LIMIT ?2"
                );
                let mut stmt = conn.prepare(&sql)?;
                let rows = stmt.query_map(params![service.as_str(), lim_i64], row_to_history)?;
                rows.collect::<rusqlite::Result<Vec<_>>>()?
            }
            None => {
                let sql = format!(
                    "SELECT id, service, anime_id, anime_title, kind, source, details, timestamp \
                     FROM history_events \
                     WHERE service = ?1{filter_clause} \
                     ORDER BY timestamp DESC, id DESC"
                );
                let mut stmt = conn.prepare(&sql)?;
                let rows = stmt.query_map(params![service.as_str()], row_to_history)?;
                rows.collect::<rusqlite::Result<Vec<_>>>()?
            }
        };
        Ok(events)
    }

    pub fn list_entity_history(
        &self,
        service: ServiceKind,
        media_type: &str,
        anime_id: Option<i64>,
        title: &str,
        limit: Option<usize>,
    ) -> Result<Vec<HistoryEvent>> {
        let conn = self.lock_conn()?;
        let lim_i64 = i64::try_from(limit.unwrap_or(200)).unwrap_or(200);
        let normalized_kind = media_type.trim().to_ascii_lowercase();
        if normalized_kind == "manga" {
            let mut stmt = conn.prepare(
                "SELECT id, service, anime_id, anime_title, kind, source, details, timestamp \
                 FROM history_events \
                 WHERE service = ?1 \
                   AND (LOWER(kind) LIKE 'manga_%' OR (LOWER(kind) = 'deleted' AND LOWER(details) LIKE '%manga%')) \
                   AND LOWER(anime_title) = LOWER(?2) \
                 ORDER BY timestamp DESC, id DESC \
                 LIMIT ?3",
            )?;
            let rows = stmt.query_map(params![service.as_str(), title.trim(), lim_i64], row_to_history)?;
            return Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?);
        }

        let mut stmt = conn.prepare(
            "SELECT id, service, anime_id, anime_title, kind, source, details, timestamp \
             FROM history_events \
             WHERE service = ?1 \
               AND NOT (LOWER(kind) = 'sync' OR LOWER(source) IN ('sync', 'import', 'system')) \
               AND NOT LOWER(kind) LIKE 'manga_%' \
               AND ((?2 IS NOT NULL AND anime_id = ?2) OR LOWER(anime_title) = LOWER(?3)) \
             ORDER BY timestamp DESC, id DESC \
             LIMIT ?4",
        )?;
        let rows = stmt.query_map(
            params![service.as_str(), anime_id, title.trim(), lim_i64],
            row_to_history,
        )?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn enqueue_sync_op(&self, op: &PendingSyncOp) -> Result<i64> {
        let conn = self.lock_conn()?;
        conn.execute(
            r#"
            INSERT INTO pending_sync_ops (service, service_id, episodes_watched, status, score, notes, is_rewatching, num_times_rewatched, queued_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
            "#,
            params![
                op.service.as_str(),
                op.service_id,
                op.episodes_watched.map(i64::from),
                op.status.map(AnimeStatus::as_str),
                op.score.map(f64::from),
                op.notes,
                op.is_rewatching.map(i64::from),
                op.num_times_rewatched.map(i64::from),
                op.queued_at,
            ],
        )?;
        Ok(conn.last_insert_rowid())
    }

    pub fn list_pending_sync_ops(&self, service: ServiceKind) -> Result<Vec<PendingSyncOp>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            r#"
            SELECT id, service, service_id, episodes_watched, status, score, notes, is_rewatching, num_times_rewatched, queued_at
            FROM pending_sync_ops
            WHERE service = ?1
            ORDER BY queued_at ASC, id ASC
            "#,
        )?;
        let rows = stmt.query_map(params![service.as_str()], |row| {
            let service_str: String = row.get(1)?;
            let ep_opt: Option<i64> = row.get(3)?;
            let status_opt: Option<String> = row.get(4)?;
            let score_opt: Option<f64> = row.get(5)?;
            let rewatching_opt: Option<i64> = row.get(7)?;
            let rewatched_opt: Option<i64> = row.get(8)?;

            let service = ServiceKind::parse(&service_str).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(1, Type::Text, e.into())
            })?;
            let episodes_watched = ep_opt
                .map(|v| {
                    u32::try_from(v).map_err(|e| {
                        rusqlite::Error::FromSqlConversionFailure(3, Type::Integer, Box::new(e))
                    })
                })
                .transpose()?;
            let status = status_opt
                .as_deref()
                .map(|s| {
                    AnimeStatus::parse(s).map_err(|e| {
                        rusqlite::Error::FromSqlConversionFailure(4, Type::Text, e.into())
                    })
                })
                .transpose()?;
            let num_times_rewatched = rewatched_opt
                .map(|v| {
                    u32::try_from(v).map_err(|e| {
                        rusqlite::Error::FromSqlConversionFailure(8, Type::Integer, Box::new(e))
                    })
                })
                .transpose()?;

            Ok(PendingSyncOp {
                id: row.get(0)?,
                service,
                service_id: row.get(2)?,
                episodes_watched,
                status,
                score: score_opt.map(|v| v as f32),
                notes: row.get(6)?,
                is_rewatching: rewatching_opt.map(|v| v != 0),
                num_times_rewatched,
                queued_at: row.get(9)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn remove_sync_op(&self, id: i64) -> Result<()> {
        let conn = self.lock_conn()?;
        conn.execute("DELETE FROM pending_sync_ops WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn load_settings(&self) -> Result<AppSettings> {
        let conn = self.lock_conn()?;
        let json_opt: Option<String> = conn
            .query_row(
                "SELECT settings_json FROM app_settings WHERE id = 1",
                [],
                |row| row.get(0),
            )
            .optional()?;
        match json_opt {
            Some(json) => Ok(serde_json::from_str(&json)?),
            None => Ok(AppSettings::default()),
        }
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<()> {
        let conn = self.lock_conn()?;
        let json = serde_json::to_string(settings)?;
        conn.execute(
            r#"
            INSERT INTO app_settings (id, settings_json)
            VALUES (1, ?1)
            ON CONFLICT(id) DO UPDATE SET settings_json = excluded.settings_json
            "#,
            params![json],
        )?;
        Ok(())
    }

    pub fn get_banner_cache(&self, mal_id: i64) -> Result<Option<(Option<String>, i64)>> {
        let conn = self.lock_conn()?;
        let row = conn
            .query_row(
                "SELECT banner_url, checked_at FROM banner_cache_meta WHERE mal_id = ?1",
                params![mal_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        Ok(row)
    }

    pub fn set_banner_cache(
        &self,
        mal_id: i64,
        banner_url: Option<&str>,
        checked_at: i64,
    ) -> Result<()> {
        let conn = self.lock_conn()?;
        conn.execute(
            r#"
            INSERT INTO banner_cache_meta (mal_id, banner_url, checked_at)
            VALUES (?1, ?2, ?3)
            ON CONFLICT(mal_id) DO UPDATE SET
                banner_url = excluded.banner_url,
                checked_at = excluded.checked_at
            "#,
            params![mal_id, banner_url, checked_at],
        )?;
        Ok(())
    }

    pub fn upsert_manga(&self, entry: &MangaEntry) -> Result<i64> {
        let conn = self.lock_conn()?;
        let synonyms_json = serde_json::to_string(&entry.synonyms)?;
        let genres_json = serde_json::to_string(&entry.genres)?;
        let authors_json = serde_json::to_string(&entry.authors)?;
        let custom_tags_json = serde_json::to_string(&entry.custom_tags)?;

        let id: i64 = conn.query_row(
            r#"
            INSERT INTO manga_entries (
                service, service_id, mal_id, title, title_english, title_native,
                synonyms_json, status, chapters_read, chapters_total,
                volumes_read, volumes_total, score, synopsis, genres_json,
                authors_json, media_type, publishing_status, start_date, end_date,
                cover_url, notes, updated_at, is_rereading, num_times_reread, user_finish_date, mean_score, read_url, user_start_date, custom_tags_json
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30)
            ON CONFLICT(service, service_id) DO UPDATE SET
                mal_id = COALESCE(excluded.mal_id, manga_entries.mal_id),
                title = excluded.title,
                title_english = COALESCE(excluded.title_english, manga_entries.title_english),
                title_native = COALESCE(excluded.title_native, manga_entries.title_native),
                synonyms_json = excluded.synonyms_json,
                status = excluded.status,
                chapters_read = excluded.chapters_read,
                chapters_total = COALESCE(excluded.chapters_total, manga_entries.chapters_total),
                volumes_read = excluded.volumes_read,
                volumes_total = COALESCE(excluded.volumes_total, manga_entries.volumes_total),
                score = excluded.score,
                synopsis = COALESCE(excluded.synopsis, manga_entries.synopsis),
                genres_json = CASE WHEN excluded.genres_json = '[]' THEN manga_entries.genres_json ELSE excluded.genres_json END,
                authors_json = CASE WHEN excluded.authors_json = '[]' THEN manga_entries.authors_json ELSE excluded.authors_json END,
                media_type = COALESCE(excluded.media_type, manga_entries.media_type),
                publishing_status = COALESCE(excluded.publishing_status, manga_entries.publishing_status),
                start_date = COALESCE(excluded.start_date, manga_entries.start_date),
                end_date = COALESCE(excluded.end_date, manga_entries.end_date),
                cover_url = COALESCE(excluded.cover_url, manga_entries.cover_url),
                notes = excluded.notes,
                updated_at = excluded.updated_at,
                is_rereading = excluded.is_rereading,
                num_times_reread = excluded.num_times_reread,
                user_finish_date = COALESCE(excluded.user_finish_date, manga_entries.user_finish_date),
                mean_score = COALESCE(excluded.mean_score, manga_entries.mean_score),
                read_url = COALESCE(excluded.read_url, manga_entries.read_url),
                user_start_date = COALESCE(excluded.user_start_date, manga_entries.user_start_date),
                custom_tags_json = CASE WHEN excluded.custom_tags_json = '[]' THEN manga_entries.custom_tags_json ELSE excluded.custom_tags_json END
            RETURNING id
            "#,
            params![
                entry.service.as_str(),
                entry.service_id,
                entry.mal_id,
                entry.title,
                entry.title_english,
                entry.title_native,
                synonyms_json,
                entry.status.as_str(),
                i64::from(entry.chapters_read),
                entry.chapters_total.map(i64::from),
                i64::from(entry.volumes_read),
                entry.volumes_total.map(i64::from),
                f64::from(entry.score),
                entry.synopsis,
                genres_json,
                authors_json,
                entry.media_type,
                entry.publishing_status.map(PublishingStatus::as_str),
                entry.start_date,
                entry.end_date,
                entry.cover_url,
                entry.notes,
                entry.updated_at,
                i64::from(entry.is_rereading),
                i64::from(entry.num_times_reread),
                entry.user_finish_date,
                entry.mean_score.map(f64::from),
                entry.read_url,
                entry.user_start_date,
                custom_tags_json,
            ],
            |row| row.get(0),
        )?;

        Ok(id)
    }

    pub fn list_manga(
        &self,
        service: ServiceKind,
        status: Option<MangaStatus>,
    ) -> Result<Vec<MangaEntry>> {
        let conn = self.lock_conn()?;
        let entries = match status {
            Some(st) => {
                let mut stmt = conn.prepare(
                    r#"
                    SELECT id, service, service_id, mal_id, title, title_english, title_native,
                           synonyms_json, status, chapters_read, chapters_total,
                           volumes_read, volumes_total, score, synopsis, genres_json,
                           authors_json, media_type, publishing_status, start_date, end_date,
                           cover_url, notes, updated_at, is_rereading, num_times_reread, user_finish_date, mean_score, read_url, user_start_date, custom_tags_json
                    FROM manga_entries
                    WHERE service = ?1 AND status = ?2
                    ORDER BY updated_at DESC, title ASC, id ASC
                    "#,
                )?;
                let rows =
                    stmt.query_map(params![service.as_str(), st.as_str()], row_to_manga_entry)?;
                rows.collect::<rusqlite::Result<Vec<_>>>()?
            }
            None => {
                let mut stmt = conn.prepare(
                    r#"
                    SELECT id, service, service_id, mal_id, title, title_english, title_native,
                           synonyms_json, status, chapters_read, chapters_total,
                           volumes_read, volumes_total, score, synopsis, genres_json,
                           authors_json, media_type, publishing_status, start_date, end_date,
                           cover_url, notes, updated_at, is_rereading, num_times_reread, user_finish_date, mean_score, read_url, user_start_date, custom_tags_json
                    FROM manga_entries
                    WHERE service = ?1
                    ORDER BY updated_at DESC, title ASC, id ASC
                    "#,
                )?;
                let rows = stmt.query_map(params![service.as_str()], row_to_manga_entry)?;
                rows.collect::<rusqlite::Result<Vec<_>>>()?
            }
        };
        Ok(entries)
    }

    pub fn get_manga(&self, id: i64) -> Result<Option<MangaEntry>> {
        let conn = self.lock_conn()?;
        let entry = conn
            .query_row(
                r#"
                SELECT id, service, service_id, mal_id, title, title_english, title_native,
                       synonyms_json, status, chapters_read, chapters_total,
                       volumes_read, volumes_total, score, synopsis, genres_json,
                       authors_json, media_type, publishing_status, start_date, end_date,
                       cover_url, notes, updated_at, is_rereading, num_times_reread, user_finish_date, mean_score, read_url, user_start_date, custom_tags_json
                FROM manga_entries
                WHERE id = ?1
                "#,
                params![id],
                row_to_manga_entry,
            )
            .optional()?;
        Ok(entry)
    }

    pub fn set_manga_read_url(&self, id: i64, read_url: Option<&str>) -> Result<()> {
        let conn = self.lock_conn()?;
        conn.execute(
            "UPDATE manga_entries SET read_url = ?2 WHERE id = ?1",
            params![id, read_url],
        )?;
        Ok(())
    }

    pub fn set_manga_user_dates(
        &self,
        id: i64,
        user_start_date: Option<&str>,
        user_finish_date: Option<&str>,
    ) -> Result<()> {
        let conn = self.lock_conn()?;
        conn.execute(
            "UPDATE manga_entries SET user_start_date = ?2, user_finish_date = ?3 WHERE id = ?1",
            params![id, user_start_date, user_finish_date],
        )?;
        Ok(())
    }

    pub fn set_manga_custom_tags(&self, id: i64, tags: &[String]) -> Result<()> {
        let conn = self.lock_conn()?;
        let tags_json = serde_json::to_string(tags)?;
        conn.execute(
            "UPDATE manga_entries SET custom_tags_json = ?2 WHERE id = ?1",
            params![id, tags_json],
        )?;
        Ok(())
    }

    pub fn delete_manga(&self, id: i64) -> Result<()> {
        let conn = self.lock_conn()?;
        conn.execute("DELETE FROM manga_entries WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn enqueue_manga_sync_op(&self, op: &PendingMangaSyncOp) -> Result<i64> {
        let conn = self.lock_conn()?;
        conn.execute(
            r#"
            INSERT INTO pending_manga_sync_ops (
                service, service_id, chapters_read, volumes_read, status, score, notes, is_rereading, num_times_reread, queued_at
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
            "#,
            params![
                op.service.as_str(),
                op.service_id,
                op.chapters_read.map(i64::from),
                op.volumes_read.map(i64::from),
                op.status.map(MangaStatus::as_str),
                op.score.map(f64::from),
                op.notes,
                op.is_rereading.map(i64::from),
                op.num_times_reread.map(i64::from),
                op.queued_at,
            ],
        )?;
        Ok(conn.last_insert_rowid())
    }

    pub fn list_pending_manga_sync_ops(
        &self,
        service: ServiceKind,
    ) -> Result<Vec<PendingMangaSyncOp>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            r#"
            SELECT id, service, service_id, chapters_read, volumes_read, status, score, notes, is_rereading, num_times_reread, queued_at
            FROM pending_manga_sync_ops
            WHERE service = ?1
            ORDER BY queued_at ASC, id ASC
            "#,
        )?;
        let rows = stmt.query_map(params![service.as_str()], |row| {
            let service_str: String = row.get(1)?;
            let ch_opt: Option<i64> = row.get(3)?;
            let vol_opt: Option<i64> = row.get(4)?;
            let status_opt: Option<String> = row.get(5)?;
            let score_opt: Option<f64> = row.get(6)?;
            let rereading_opt: Option<i64> = row.get(8)?;
            let reread_opt: Option<i64> = row.get(9)?;

            let service = ServiceKind::parse(&service_str).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(1, Type::Text, e.into())
            })?;
            let chapters_read = ch_opt
                .map(|v| {
                    u32::try_from(v).map_err(|e| {
                        rusqlite::Error::FromSqlConversionFailure(3, Type::Integer, Box::new(e))
                    })
                })
                .transpose()?;
            let volumes_read = vol_opt
                .map(|v| {
                    u32::try_from(v).map_err(|e| {
                        rusqlite::Error::FromSqlConversionFailure(4, Type::Integer, Box::new(e))
                    })
                })
                .transpose()?;
            let status = status_opt
                .as_deref()
                .map(|s| {
                    MangaStatus::parse(s).map_err(|e| {
                        rusqlite::Error::FromSqlConversionFailure(5, Type::Text, e.into())
                    })
                })
                .transpose()?;
            let num_times_reread = reread_opt
                .map(|v| {
                    u32::try_from(v).map_err(|e| {
                        rusqlite::Error::FromSqlConversionFailure(9, Type::Integer, Box::new(e))
                    })
                })
                .transpose()?;

            Ok(PendingMangaSyncOp {
                id: row.get(0)?,
                service,
                service_id: row.get(2)?,
                chapters_read,
                volumes_read,
                status,
                score: score_opt.map(|v| v as f32),
                notes: row.get(7)?,
                is_rereading: rereading_opt.map(|v| v != 0),
                num_times_reread,
                queued_at: row.get(10)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn remove_manga_sync_op(&self, id: i64) -> Result<()> {
        let conn = self.lock_conn()?;
        conn.execute(
            "DELETE FROM pending_manga_sync_ops WHERE id = ?1",
            params![id],
        )?;
        Ok(())
    }
}

fn row_to_manga_entry(row: &Row<'_>) -> rusqlite::Result<MangaEntry> {
    let service_str: String = row.get(1)?;
    let synonyms_raw: String = row.get(7)?;
    let status_str: String = row.get(8)?;
    let ch_read: i64 = row.get(9)?;
    let ch_total: Option<i64> = row.get(10)?;
    let vol_read: i64 = row.get(11)?;
    let vol_total: Option<i64> = row.get(12)?;
    let score: f64 = row.get(13)?;
    let mean_score: Option<f64> = row.get(27)?;
    let genres_raw: String = row.get(15)?;
    let authors_raw: String = row.get(16)?;
    let pub_status_opt: Option<String> = row.get(18)?;

    let service = ServiceKind::parse(&service_str)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(1, Type::Text, e.into()))?;
    let status = MangaStatus::parse(&status_str)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(8, Type::Text, e.into()))?;
    let chapters_read = u32::try_from(ch_read)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(9, Type::Integer, Box::new(e)))?;
    let chapters_total = ch_total
        .map(|v| {
            u32::try_from(v).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(10, Type::Integer, Box::new(e))
            })
        })
        .transpose()?;
    let volumes_read = u32::try_from(vol_read)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(11, Type::Integer, Box::new(e)))?;
    let volumes_total = vol_total
        .map(|v| {
            u32::try_from(v).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(12, Type::Integer, Box::new(e))
            })
        })
        .transpose()?;
    let publishing_status = pub_status_opt
        .as_deref()
        .map(|s| {
            PublishingStatus::parse(s).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(18, Type::Text, e.into())
            })
        })
        .transpose()?;

    Ok(MangaEntry {
        id: row.get(0)?,
        service,
        service_id: row.get(2)?,
        mal_id: row.get(3)?,
        title: row.get(4)?,
        title_english: row.get(5)?,
        title_native: row.get(6)?,
        synonyms: parse_json_vec(&synonyms_raw, 7)?,
        status,
        chapters_read,
        chapters_total,
        volumes_read,
        volumes_total,
        score: score as f32,
        mean_score: mean_score.map(|v| v as f32),
        synopsis: row.get(14)?,
        genres: parse_json_vec(&genres_raw, 15)?,
        authors: parse_json_vec(&authors_raw, 16)?,
        media_type: row.get(17)?,
        publishing_status,
        start_date: row.get(19)?,
        end_date: row.get(20)?,
        cover_url: row.get(21)?,
        notes: row.get(22)?,
        updated_at: row.get(23)?,
        is_rereading: row.get::<_, i64>(24)? != 0,
        num_times_reread: u32::try_from(row.get::<_, i64>(25)?).map_err(|e| {
            rusqlite::Error::FromSqlConversionFailure(25, Type::Integer, Box::new(e))
        })?,
        user_start_date: row.get(29)?,
        user_finish_date: row.get(26)?,
        read_url: row.get(28)?,
        custom_tags: parse_json_vec(&row.get::<_, String>(30)?, 30)?,
    })
}

fn parse_json_vec(raw: &str, col_idx: usize) -> rusqlite::Result<Vec<String>> {
    serde_json::from_str(raw)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(col_idx, Type::Text, Box::new(e)))
}

fn row_to_anime_entry(row: &Row<'_>) -> rusqlite::Result<AnimeEntry> {
    let service_str: String = row.get(1)?;
    let synonyms_raw: String = row.get(7)?;
    let status_str: String = row.get(8)?;
    let ep_watched: i64 = row.get(9)?;
    let ep_total: Option<i64> = row.get(10)?;
    let score: f64 = row.get(11)?;
    let mean_score: Option<f64> = row.get(29)?;
    let genres_raw: String = row.get(13)?;

    let service = ServiceKind::parse(&service_str)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(1, Type::Text, e.into()))?;
    let status = AnimeStatus::parse(&status_str)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(8, Type::Text, e.into()))?;
    let episodes_watched = u32::try_from(ep_watched)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(9, Type::Integer, Box::new(e)))?;
    let episodes_total = ep_total
        .map(|v| {
            u32::try_from(v).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(10, Type::Integer, Box::new(e))
            })
        })
        .transpose()?;

    let airing_status_raw: Option<String> = row.get(21)?;
    let next_airing_ep_raw: Option<i64> = row.get(24)?;

    let airing_status = airing_status_raw
        .as_deref()
        .map(|s| {
            AiringStatus::parse(s)
                .map_err(|e| rusqlite::Error::FromSqlConversionFailure(21, Type::Text, e.into()))
        })
        .transpose()?;
    let next_airing_episode = next_airing_ep_raw
        .map(|v| {
            u32::try_from(v).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(24, Type::Integer, Box::new(e))
            })
        })
        .transpose()?;

    Ok(AnimeEntry {
        id: row.get(0)?,
        service,
        service_id: row.get(2)?,
        mal_id: row.get(3)?,
        title: row.get(4)?,
        title_english: row.get(5)?,
        title_native: row.get(6)?,
        synonyms: parse_json_vec(&synonyms_raw, 7)?,
        status,
        episodes_watched,
        episodes_total,
        score: score as f32,
        mean_score: mean_score.map(|v| v as f32),
        synopsis: row.get(12)?,
        genres: parse_json_vec(&genres_raw, 13)?,
        studio: row.get(14)?,
        season: row.get(15)?,
        season_year: row.get(16)?,
        cover_url: row.get(17)?,
        banner_url: row.get(18)?,
        local_episodes: Vec::new(),
        notes: row.get(19)?,
        updated_at: row.get(20)?,
        airing_status,
        start_date: row.get(22)?,
        end_date: row.get(23)?,
        next_airing_episode,
        next_airing_at: row.get(25)?,
        is_rewatching: row.get::<_, i64>(26)? != 0,
        num_times_rewatched: u32::try_from(row.get::<_, i64>(27)?).map_err(|e| {
            rusqlite::Error::FromSqlConversionFailure(27, Type::Integer, Box::new(e))
        })?,
        user_start_date: row.get(30)?,
        user_finish_date: row.get(28)?,
        media_type: row.get(31)?,
        broadcast_day: row.get(32)?,
        broadcast_time: row.get(33)?,
        custom_tags: parse_json_vec(&row.get::<_, String>(34)?, 34)?,
    })
}

fn row_to_override(row: &Row<'_>) -> rusqlite::Result<AnimeOverride> {
    let aliases_raw: String = row.get(2)?;
    let ignore_raw: String = row.get(4)?;
    Ok(AnimeOverride {
        anime_id: row.get(0)?,
        assigned_folder: row.get(1)?,
        custom_aliases: parse_json_vec(&aliases_raw, 2)?,
        episode_offset: row.get(3)?,
        ignore_patterns: parse_json_vec(&ignore_raw, 4)?,
    })
}

fn row_to_history(row: &Row<'_>) -> rusqlite::Result<HistoryEvent> {
    let service_str: String = row.get(1)?;
    let service = ServiceKind::parse(&service_str)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(1, Type::Text, e.into()))?;
    Ok(HistoryEvent {
        id: row.get(0)?,
        service,
        anime_id: row.get(2)?,
        anime_title: row.get(3)?,
        kind: row.get(4)?,
        source: row.get(5)?,
        details: row.get(6)?,
        timestamp: row.get(7)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{CatalogAnime, PlaybackState, SeasonQuery, TorrentItem, TorrentQuery};

    fn assert_send_sync<T: Send + Sync>() {}

    fn sample_entry(service: ServiceKind, service_id: &str, title: &str, watched: u32) -> AnimeEntry {
        AnimeEntry {
            id: 0,
            service,
            service_id: service_id.to_string(),
            mal_id: Some(52991),
            title: title.to_string(),
            title_english: Some(format!("{title} EN")),
            title_native: Some("葬送のフリーレン".to_string()),
            synonyms: vec!["Sousou no Frieren".to_string()],
            status: AnimeStatus::Watching,
            episodes_watched: watched,
            episodes_total: Some(28),
            score: 9.0,
            mean_score: Some(9.31),
            synopsis: Some("An elf mage travels north.".to_string()),
            genres: vec!["Adventure".to_string(), "Drama".to_string()],
            studio: Some("Madhouse".to_string()),
            season: Some("fall".to_string()),
            season_year: Some(2023),
            cover_url: Some("https://example.com/cover.jpg".to_string()),
            banner_url: Some("https://example.com/banner.jpg".to_string()),
            local_episodes: vec![],
            notes: Some("Peak".to_string()),
            updated_at: 1_700_000_000,
            airing_status: Some(AiringStatus::FinishedAiring),
            start_date: Some("2023-09-29".to_string()),
            end_date: Some("2024-03-22".to_string()),
            next_airing_episode: None,
            next_airing_at: None,
            is_rewatching: false,
            num_times_rewatched: 0,
            user_start_date: None,
            user_finish_date: None,
            media_type: Some("tv".to_string()),
            broadcast_day: None,
            broadcast_time: None,
            custom_tags: Vec::new(),
        }
    }

    fn sample_op(service: ServiceKind, service_id: &str, ep: Option<u32>) -> PendingSyncOp {
        PendingSyncOp {
            id: 0,
            service,
            service_id: service_id.to_string(),
            episodes_watched: ep,
            status: None,
            score: None,
            notes: None,
            is_rewatching: None,
            num_times_rewatched: None,
            queued_at: 1_700_000_100,
        }
    }

    #[test]
    fn database_is_send_and_sync() {
        assert_send_sync::<Database>();
    }

    #[test]
    fn models_serialize_to_camel_case() {
        let catalog = CatalogAnime {
            service: ServiceKind::MyAnimeList,
            service_id: "52991".into(),
            mal_id: Some(52991),
            title: "Frieren".into(),
            title_english: Some("Frieren: Beyond Journey's End".into()),
            synopsis: None,
            episodes_total: Some(28),
            score: Some(9.3),
            genres: vec!["Adventure".into()],
            studio: Some("Madhouse".into()),
            season: Some("fall".into()),
            season_year: Some(2023),
            cover_url: None,
            banner_url: None,
            airing_status: Some(AiringStatus::CurrentlyAiring),
            start_date: Some("2026-04-04".into()),
            end_date: None,
            next_airing_episode: Some(5),
            next_airing_at: Some(1_776_000_000),
            media_type: Some("tv".into()),
        };
        let json = serde_json::to_value(&catalog).unwrap();
        assert_eq!(json["service"], "myAnimeList");
        assert_eq!(json["serviceId"], "52991");
        assert_eq!(json["malId"], 52991);
        assert_eq!(json["episodesTotal"], 28);
        assert_eq!(json["seasonYear"], 2023);
        assert_eq!(json["airingStatus"], "currentlyAiring");
        assert_eq!(json["startDate"], "2026-04-04");
        assert_eq!(json["nextAiringEpisode"], 5);
        assert_eq!(json["nextAiringAt"], 1_776_000_000);

        let playback = PlaybackState {
            anime_id: 1,
            anime_title: "Frieren".into(),
            cover_url: None,
            episode: 6,
            player_name: "MPC-HC".into(),
            raw_title: "Frieren - 06.mkv".into(),
            parsed_title: Some("Frieren".into()),
            parsed_episode: Some(6),
            is_paused: false,
            remaining_secs: 120,
            total_delay_secs: 120,
            committed: false,
            is_rewatch: false,
        };
        let pb_json = serde_json::to_value(&playback).unwrap();
        assert_eq!(pb_json["animeId"], 1);
        assert_eq!(pb_json["isPaused"], false);

        let torrent = TorrentItem {
            title: "Frieren 06".into(),
            category: "Anime - English".into(),
            magnet_url: "magnet:?xt=urn:btih:abc".into(),
            torrent_url: "https://nyaa.si/download/1.torrent".into(),
            view_url: "https://nyaa.si/view/1".into(),
            size: "1.4 GiB".into(),
            seeders: 100,
            leechers: 5,
            downloads: 2500,
            published_at: "2026-01-01".into(),
            is_trusted: true,
            is_remake: false,
        };
        let t_json = serde_json::to_value(&torrent).unwrap();
        assert_eq!(t_json["magnetUrl"], "magnet:?xt=urn:btih:abc");
        assert_eq!(t_json["isTrusted"], true);

        let tq = TorrentQuery::default();
        assert_eq!(tq.category, "0_0");
        let sq = SeasonQuery {
            year: 2026,
            season: "spring".into(),
            page: None,
        };
        assert_eq!(sq.year, 2026);
    }

    #[test]
    fn service_namespaces_are_strictly_isolated() {
        let db = Database::open_in_memory().unwrap();
        db.upsert_anime(&sample_entry(ServiceKind::MyAnimeList, "52991", "Frieren", 5))
            .unwrap();
        db.upsert_anime(&sample_entry(ServiceKind::AniList, "154587", "Frieren", 8))
            .unwrap();
        db.enqueue_sync_op(&sample_op(ServiceKind::MyAnimeList, "52991", Some(6)))
            .unwrap();

        let mal_list = db.list_anime(ServiceKind::MyAnimeList, None).unwrap();
        let al_list = db.list_anime(ServiceKind::AniList, None).unwrap();
        let local_list = db.list_anime(ServiceKind::LocalOnly, None).unwrap();

        assert_eq!(mal_list.len(), 1);
        assert_eq!(mal_list[0].episodes_watched, 5);
        assert_eq!(al_list.len(), 1);
        assert_eq!(al_list[0].episodes_watched, 8);
        assert!(local_list.is_empty());
        assert_eq!(db.list_pending_sync_ops(ServiceKind::AniList).unwrap().len(), 0);
        assert_eq!(
            db.list_pending_sync_ops(ServiceKind::MyAnimeList)
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn local_episodes_and_overrides_round_trip_sorted() {
        let db = Database::open_in_memory().unwrap();
        let id = db
            .upsert_anime(&sample_entry(ServiceKind::MyAnimeList, "52991", "Frieren", 5))
            .unwrap();
        db.replace_local_episodes(
            id,
            &[
                LocalEpisode {
                    anime_id: id,
                    episode_number: 8,
                    file_path: "D:\\ep8.mkv".into(),
                    file_size: 100,
                },
                LocalEpisode {
                    anime_id: id,
                    episode_number: 6,
                    file_path: "D:\\ep6.mkv".into(),
                    file_size: 100,
                },
            ],
        )
        .unwrap();
        db.set_override(&AnimeOverride {
            anime_id: id,
            assigned_folder: Some("D:\\Anime\\Frieren".into()),
            custom_aliases: vec!["Sousou no Frieren".into()],
            ..Default::default()
        })
        .unwrap();

        let fetched = db.get_anime(id).unwrap().unwrap();
        assert_eq!(fetched.local_episodes, vec![6, 8]);
        let list = db.list_anime(ServiceKind::MyAnimeList, None).unwrap();
        assert_eq!(list[0].local_episodes, vec![6, 8]);

        let ov = db.get_override(id).unwrap().unwrap();
        assert_eq!(ov.assigned_folder.as_deref(), Some("D:\\Anime\\Frieren"));
        assert_eq!(ov.custom_aliases, vec!["Sousou no Frieren"]);

        let local_eps = db.list_local_episodes(id).unwrap();
        assert_eq!(local_eps.len(), 2);
        assert_eq!(local_eps[0].episode_number, 6);
        assert_eq!(local_eps[1].episode_number, 8);

        let overrides = db.list_overrides(ServiceKind::MyAnimeList).unwrap();
        assert_eq!(overrides.len(), 1);
        assert_eq!(overrides[&id], ov);
    }

    #[test]
    fn upsert_preserves_id_and_related_records_and_delete_cascades() {
        let db = Database::open_in_memory().unwrap();
        let mut entry = sample_entry(ServiceKind::MyAnimeList, "52991", "Frieren", 5);
        let id1 = db.upsert_anime(&entry).unwrap();

        db.replace_local_episodes(
            id1,
            &[LocalEpisode {
                anime_id: id1,
                episode_number: 1,
                file_path: "D:\\ep1.mkv".into(),
                file_size: 42,
            }],
        )
        .unwrap();
        db.set_override(&AnimeOverride {
            anime_id: id1,
            assigned_folder: Some("D:\\Frieren".into()),
            custom_aliases: vec!["Frieren".into()],
            ..Default::default()
        })
        .unwrap();

        entry.episodes_watched = 10;
        entry.status = AnimeStatus::Completed;
        let id2 = db.upsert_anime(&entry).unwrap();
        assert_eq!(id1, id2);

        let updated = db.get_anime(id1).unwrap().unwrap();
        assert_eq!(updated.episodes_watched, 10);
        assert_eq!(updated.status, AnimeStatus::Completed);
        assert_eq!(updated.local_episodes, vec![1]);
        assert!(db.get_override(id1).unwrap().is_some());

        db.delete_anime(id1).unwrap();
        assert!(db.get_anime(id1).unwrap().is_none());
        assert!(db.list_local_episodes(id1).unwrap().is_empty());
        assert!(db.get_override(id1).unwrap().is_none());
    }

    #[test]
    fn update_progress_and_status_filtering_work() {
        let db = Database::open_in_memory().unwrap();
        let id1 = db
            .upsert_anime(&sample_entry(ServiceKind::Kitsu, "1", "Show A", 1))
            .unwrap();
        let mut b = sample_entry(ServiceKind::Kitsu, "2", "Show B", 12);
        b.status = AnimeStatus::Completed;
        db.upsert_anime(&b).unwrap();

        assert_eq!(
            db.list_anime(ServiceKind::Kitsu, Some(AnimeStatus::Watching))
                .unwrap()
                .len(),
            1
        );

        db.update_progress(id1, 12, Some(AnimeStatus::Completed))
            .unwrap();
        let fetched = db.get_anime(id1).unwrap().unwrap();
        assert_eq!(fetched.episodes_watched, 12);
        assert_eq!(fetched.status, AnimeStatus::Completed);
        assert_eq!(
            db.list_anime(ServiceKind::Kitsu, Some(AnimeStatus::Completed))
                .unwrap()
                .len(),
            2
        );
        assert!(db.update_progress(999_999, 1, None).is_err());
    }

    #[test]
    fn history_and_sync_ops_and_settings_and_banner_cache_round_trip() {
        let db = Database::open_in_memory().unwrap();
        let mal_id = db
            .upsert_anime(&sample_entry(ServiceKind::MyAnimeList, "52991", "Frieren", 5))
            .unwrap();
        let al_id = db
            .upsert_anime(&sample_entry(ServiceKind::AniList, "154587", "Other", 1))
            .unwrap();

        db.append_history(&HistoryEvent {
            id: 0,
            service: ServiceKind::MyAnimeList,
            anime_id: Some(mal_id),
            anime_title: "Frieren".into(),
            kind: "episode".into(),
            source: "auto".into(),
            details: "Episode 5 -> 6".into(),
            timestamp: 100,
        })
        .unwrap();
        db.append_history(&HistoryEvent {
            id: 0,
            service: ServiceKind::MyAnimeList,
            anime_id: Some(mal_id),
            anime_title: "Frieren".into(),
            kind: "episode".into(),
            source: "manual".into(),
            details: "Episode 6 -> 7".into(),
            timestamp: 200,
        })
        .unwrap();
        db.append_history(&HistoryEvent {
            id: 0,
            service: ServiceKind::AniList,
            anime_id: Some(al_id),
            anime_title: "Other".into(),
            kind: "sync".into(),
            source: "sync".into(),
            details: "Synced".into(),
            timestamp: 300,
        })
        .unwrap();

        let mal_hist = db.list_history(ServiceKind::MyAnimeList, Some(1)).unwrap();
        assert_eq!(mal_hist.len(), 1);
        assert_eq!(mal_hist[0].timestamp, 200);
        assert_eq!(db.list_history(ServiceKind::MyAnimeList, None).unwrap().len(), 2);

        // Deleting an anime clears history_events.anime_id via ON DELETE SET NULL without losing the log.
        db.delete_anime(mal_id).unwrap();
        let mal_hist_after_delete = db.list_history(ServiceKind::MyAnimeList, None).unwrap();
        assert_eq!(mal_hist_after_delete.len(), 2);
        assert!(mal_hist_after_delete.iter().all(|e| e.anime_id.is_none()));

        let op1_id = db
            .enqueue_sync_op(&sample_op(ServiceKind::MyAnimeList, "52991", Some(6)))
            .unwrap();
        let mut op2 = sample_op(ServiceKind::MyAnimeList, "52991", Some(7));
        op2.queued_at = 1_700_000_200;
        let op2_id = db.enqueue_sync_op(&op2).unwrap();
        let ops = db.list_pending_sync_ops(ServiceKind::MyAnimeList).unwrap();
        assert_eq!(ops.len(), 2);
        assert_eq!(ops[0].id, op1_id);
        db.remove_sync_op(op1_id).unwrap();
        let ops_after = db.list_pending_sync_ops(ServiceKind::MyAnimeList).unwrap();
        assert_eq!(ops_after.len(), 1);
        assert_eq!(ops_after[0].id, op2_id);

        let defaults = db.load_settings().unwrap();
        assert_eq!(defaults, AppSettings::default());
        let mut custom = defaults;
        custom.active_service = ServiceKind::AniList;
        custom.recognition_delay_secs = 90;
        custom.library_folders = vec!["D:\\Anime".into()];
        db.save_settings(&custom).unwrap();
        assert_eq!(db.load_settings().unwrap(), custom);

        assert_eq!(db.get_banner_cache(52991).unwrap(), None);
        db.set_banner_cache(52991, None, 1_700_000_000).unwrap();
        assert_eq!(
            db.get_banner_cache(52991).unwrap(),
            Some((None, 1_700_000_000))
        );
        db.set_banner_cache(52991, Some("https://cdn.anilist.co/b.jpg"), 1_700_000_500)
            .unwrap();
        assert_eq!(
            db.get_banner_cache(52991).unwrap(),
            Some((Some("https://cdn.anilist.co/b.jpg".into()), 1_700_000_500))
        );
    }

    #[test]
    fn file_backed_database_persists_across_reopen() {
        let dir = std::env::temp_dir().join(format!(
            "anime_tracker_db_test_{}",
            std::process::id()
        ));
        let db_path = dir.join("nested").join("data.db");
        let _ = std::fs::remove_dir_all(&dir);

        {
            let db = Database::open(&db_path).unwrap();
            db.upsert_anime(&sample_entry(ServiceKind::LocalOnly, "local-1", "Mushishi", 3))
                .unwrap();
        }
        {
            let db = Database::open(&db_path).unwrap();
            let list = db.list_anime(ServiceKind::LocalOnly, None).unwrap();
            assert_eq!(list.len(), 1);
            assert_eq!(list[0].title, "Mushishi");
            assert_eq!(list[0].episodes_watched, 3);
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn has_local_episode_path_matches_normalized_paths_only() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open_in_memory().unwrap();
        let id = db
            .upsert_anime(&sample_entry(ServiceKind::MyAnimeList, "52991", "Frieren", 1))
            .unwrap();

        let existing_file = dir.path().join("Frieren - 06.mkv");
        std::fs::write(&existing_file, b"video").unwrap();
        let stored_path = existing_file.to_string_lossy().into_owned();

        db.replace_local_episodes(
            id,
            &[LocalEpisode {
                anime_id: id,
                episode_number: 6,
                file_path: stored_path.clone(),
                file_size: 5,
            }],
        )
        .unwrap();

        assert!(db.has_local_episode_path(&stored_path).unwrap());
        let forward_variant = stored_path.replace('\\', "/");
        assert!(db.has_local_episode_path(&forward_variant).unwrap());
        assert!(!db.has_local_episode_path("").unwrap());
        assert!(!db.has_local_episode_path("   ").unwrap());
        assert!(!db
            .has_local_episode_path(&dir.path().join("untracked.mkv").to_string_lossy())
            .unwrap());
    }

    #[test]
    fn migration_v1_to_v2_preserves_existing_rows() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("v1.db");

        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                r#"
                CREATE TABLE anime_entries (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    service TEXT NOT NULL,
                    service_id TEXT NOT NULL,
                    mal_id INTEGER,
                    title TEXT NOT NULL,
                    title_english TEXT,
                    title_native TEXT,
                    synonyms_json TEXT NOT NULL DEFAULT '[]',
                    status TEXT NOT NULL,
                    episodes_watched INTEGER NOT NULL DEFAULT 0,
                    episodes_total INTEGER,
                    score REAL NOT NULL DEFAULT 0.0,
                    synopsis TEXT,
                    genres_json TEXT NOT NULL DEFAULT '[]',
                    studio TEXT,
                    season TEXT,
                    season_year INTEGER,
                    cover_url TEXT,
                    banner_url TEXT,
                    notes TEXT,
                    updated_at INTEGER NOT NULL,
                    UNIQUE(service, service_id)
                );
                CREATE TABLE local_episodes (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    anime_id INTEGER NOT NULL,
                    episode_number INTEGER NOT NULL,
                    file_path TEXT NOT NULL,
                    file_size INTEGER NOT NULL,
                    UNIQUE(anime_id, file_path)
                );
                CREATE TABLE pending_sync_ops (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    service TEXT NOT NULL,
                    service_id TEXT NOT NULL,
                    episodes_watched INTEGER,
                    status TEXT,
                    score REAL,
                    notes TEXT,
                    queued_at INTEGER NOT NULL
                );
                INSERT INTO anime_entries (service, service_id, mal_id, title, status, episodes_watched, updated_at)
                VALUES ('my_anime_list', '1', 1, 'Cowboy Bebop', 'completed', 26, 1700000000);
                PRAGMA user_version = 1;
                "#,
            )
            .unwrap();
        }

        let db = Database::open(&db_path).unwrap();
        let rows = db.list_anime(ServiceKind::MyAnimeList, None).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].title, "Cowboy Bebop");
        assert_eq!(rows[0].airing_status, None);
        assert_eq!(rows[0].start_date, None);
        assert_eq!(rows[0].end_date, None);
        assert_eq!(rows[0].next_airing_episode, None);
        assert_eq!(rows[0].next_airing_at, None);

        // Reopening is idempotent.
        drop(db);
        let db2 = Database::open(&db_path).unwrap();
        assert_eq!(db2.list_anime(ServiceKind::MyAnimeList, None).unwrap().len(), 1);
    }

    #[test]
    fn upsert_persists_airing_fields_and_preserves_on_partial_update() {
        let db = Database::open_in_memory().unwrap();
        let mut entry = sample_entry(ServiceKind::MyAnimeList, "52991", "Frieren", 10);
        entry.airing_status = Some(AiringStatus::CurrentlyAiring);
        entry.start_date = Some("2026-04-04".into());
        entry.end_date = Some("2026-06-20".into());
        entry.next_airing_episode = Some(11);
        entry.next_airing_at = Some(1_776_500_000);

        let id = db.upsert_anime(&entry).unwrap();
        let loaded = db.get_anime(id).unwrap().unwrap();
        assert_eq!(loaded.airing_status, Some(AiringStatus::CurrentlyAiring));
        assert_eq!(loaded.start_date.as_deref(), Some("2026-04-04"));
        assert_eq!(loaded.end_date.as_deref(), Some("2026-06-20"));
        assert_eq!(loaded.next_airing_episode, Some(11));
        assert_eq!(loaded.next_airing_at, Some(1_776_500_000));

        // Upsert with None airing/date fields should preserve previously stored metadata.
        let mut partial = entry.clone();
        partial.episodes_watched = 11;
        partial.airing_status = None;
        partial.start_date = None;
        partial.end_date = None;
        partial.next_airing_episode = None;
        partial.next_airing_at = None;
        db.upsert_anime(&partial).unwrap();

        let reloaded = db.get_anime(id).unwrap().unwrap();
        assert_eq!(reloaded.episodes_watched, 11);
        assert_eq!(reloaded.airing_status, Some(AiringStatus::CurrentlyAiring));
        assert_eq!(reloaded.start_date.as_deref(), Some("2026-04-04"));
        assert_eq!(reloaded.end_date.as_deref(), Some("2026-06-20"));
        assert_eq!(reloaded.next_airing_episode, Some(11));
        assert_eq!(reloaded.next_airing_at, Some(1_776_500_000));
    }

    #[test]
    fn upsert_persists_rewatch_fields_and_sync_op() {
        let db = Database::open_in_memory().unwrap();
        let mut entry = sample_entry(ServiceKind::MyAnimeList, "52991", "Frieren", 28);
        entry.is_rewatching = true;
        entry.num_times_rewatched = 2;
        let id = db.upsert_anime(&entry).unwrap();
        let loaded = db.get_anime(id).unwrap().unwrap();
        assert!(loaded.is_rewatching);
        assert_eq!(loaded.num_times_rewatched, 2);

        let mut op = sample_op(ServiceKind::MyAnimeList, "52991", Some(1));
        op.is_rewatching = Some(true);
        op.num_times_rewatched = Some(2);
        db.enqueue_sync_op(&op).unwrap();
        let ops = db.list_pending_sync_ops(ServiceKind::MyAnimeList).unwrap();
        assert_eq!(ops.len(), 1);
        assert_eq!(ops[0].is_rewatching, Some(true));
        assert_eq!(ops[0].num_times_rewatched, Some(2));
    }

    #[test]
    fn list_history_by_category_prevents_sync_logs_from_evicting_media_updates() {
        let db = Database::open_in_memory().unwrap();
        db.append_history(&HistoryEvent {
            id: 0,
            service: ServiceKind::MyAnimeList,
            anime_id: None,
            anime_title: "Sousou no Frieren".into(),
            kind: "episode".into(),
            source: "auto".into(),
            details: "Episode 5 -> 6".into(),
            timestamp: 100,
        })
        .unwrap();

        for i in 0..5 {
            db.append_history(&HistoryEvent {
                id: 0,
                service: ServiceKind::MyAnimeList,
                anime_id: None,
                anime_title: "MyAnimeList".into(),
                kind: "sync".into(),
                source: "sync".into(),
                details: format!("Sync #{i}"),
                timestamp: 200 + i,
            })
            .unwrap();
        }

        let all_limited = db.list_history(ServiceKind::MyAnimeList, Some(2)).unwrap();
        assert!(all_limited.iter().all(|e| e.kind == "sync"));

        let media = db
            .list_history_by_category(ServiceKind::MyAnimeList, Some(2), Some("media"))
            .unwrap();
        assert_eq!(media.len(), 1);
        assert_eq!(media[0].anime_title, "Sousou no Frieren");

        let activity = db
            .list_history_by_category(ServiceKind::MyAnimeList, Some(2), Some("activity"))
            .unwrap();
        assert_eq!(activity.len(), 2);
        assert!(activity.iter().all(|e| e.kind == "sync"));
    }
}
