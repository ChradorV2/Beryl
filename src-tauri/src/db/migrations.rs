use anyhow::Result;
use rusqlite::Connection;

const SCHEMA_V1: &str = r#"
CREATE TABLE IF NOT EXISTS anime_entries (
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

CREATE INDEX IF NOT EXISTS idx_anime_entries_service_status
    ON anime_entries(service, status);

CREATE TABLE IF NOT EXISTS local_episodes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    anime_id INTEGER NOT NULL,
    episode_number INTEGER NOT NULL,
    file_path TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    UNIQUE(anime_id, file_path),
    FOREIGN KEY(anime_id) REFERENCES anime_entries(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_local_episodes_anime_ep
    ON local_episodes(anime_id, episode_number);

CREATE TABLE IF NOT EXISTS anime_overrides (
    anime_id INTEGER PRIMARY KEY,
    assigned_folder TEXT,
    custom_aliases_json TEXT NOT NULL DEFAULT '[]',
    FOREIGN KEY(anime_id) REFERENCES anime_entries(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS history_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service TEXT NOT NULL,
    anime_id INTEGER,
    anime_title TEXT NOT NULL,
    kind TEXT NOT NULL,
    source TEXT NOT NULL,
    details TEXT NOT NULL,
    timestamp INTEGER NOT NULL,
    FOREIGN KEY(anime_id) REFERENCES anime_entries(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_history_events_service_ts
    ON history_events(service, timestamp DESC, id DESC);

CREATE TABLE IF NOT EXISTS pending_sync_ops (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service TEXT NOT NULL,
    service_id TEXT NOT NULL,
    episodes_watched INTEGER,
    status TEXT,
    score REAL,
    notes TEXT,
    queued_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pending_sync_ops_service_queued
    ON pending_sync_ops(service, queued_at ASC, id ASC);

CREATE TABLE IF NOT EXISTS app_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    settings_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS banner_cache_meta (
    mal_id INTEGER PRIMARY KEY,
    banner_url TEXT,
    checked_at INTEGER NOT NULL
);
"#;

const SCHEMA_V2: &str = r#"
ALTER TABLE anime_entries ADD COLUMN airing_status TEXT;
ALTER TABLE anime_entries ADD COLUMN start_date TEXT;
ALTER TABLE anime_entries ADD COLUMN end_date TEXT;
ALTER TABLE anime_entries ADD COLUMN next_airing_episode INTEGER;
ALTER TABLE anime_entries ADD COLUMN next_airing_at INTEGER;
"#;

const SCHEMA_V3: &str = r#"
CREATE TABLE IF NOT EXISTS manga_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service TEXT NOT NULL,
    service_id TEXT NOT NULL,
    mal_id INTEGER,
    title TEXT NOT NULL,
    title_english TEXT,
    title_native TEXT,
    synonyms_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL,
    chapters_read INTEGER NOT NULL DEFAULT 0,
    chapters_total INTEGER,
    volumes_read INTEGER NOT NULL DEFAULT 0,
    volumes_total INTEGER,
    score REAL NOT NULL DEFAULT 0.0,
    synopsis TEXT,
    genres_json TEXT NOT NULL DEFAULT '[]',
    authors_json TEXT NOT NULL DEFAULT '[]',
    media_type TEXT,
    publishing_status TEXT,
    start_date TEXT,
    end_date TEXT,
    cover_url TEXT,
    notes TEXT,
    updated_at INTEGER NOT NULL,
    UNIQUE(service, service_id)
);

CREATE INDEX IF NOT EXISTS idx_manga_entries_service_status
    ON manga_entries(service, status);

CREATE TABLE IF NOT EXISTS pending_manga_sync_ops (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service TEXT NOT NULL,
    service_id TEXT NOT NULL,
    chapters_read INTEGER,
    volumes_read INTEGER,
    status TEXT,
    score REAL,
    notes TEXT,
    queued_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pending_manga_sync_ops_service_queued
    ON pending_manga_sync_ops(service, queued_at ASC, id ASC);
"#;

const SCHEMA_V4: &str = r#"
ALTER TABLE anime_entries ADD COLUMN is_rewatching INTEGER NOT NULL DEFAULT 0;
ALTER TABLE anime_entries ADD COLUMN num_times_rewatched INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pending_sync_ops ADD COLUMN is_rewatching INTEGER;
ALTER TABLE pending_sync_ops ADD COLUMN num_times_rewatched INTEGER;
ALTER TABLE manga_entries ADD COLUMN is_rereading INTEGER NOT NULL DEFAULT 0;
ALTER TABLE manga_entries ADD COLUMN num_times_reread INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pending_manga_sync_ops ADD COLUMN is_rereading INTEGER;
ALTER TABLE pending_manga_sync_ops ADD COLUMN num_times_reread INTEGER;
"#;

const SCHEMA_V5: &str = r#"
ALTER TABLE anime_entries ADD COLUMN user_finish_date TEXT;
ALTER TABLE manga_entries ADD COLUMN user_finish_date TEXT;
"#;

const SCHEMA_V6: &str = r#"
ALTER TABLE anime_entries ADD COLUMN mean_score REAL;
"#;

const SCHEMA_V7: &str = r#"
ALTER TABLE manga_entries ADD COLUMN mean_score REAL;
"#;

/// Applies pending SQLite schema migrations to `conn`.
pub fn run(conn: &Connection) -> Result<()> {
    let current_version: u32 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if current_version < 1 {
        conn.execute_batch(SCHEMA_V1)?;
        conn.execute_batch("PRAGMA user_version = 1;")?;
    }
    if current_version < 2 {
        conn.execute_batch(SCHEMA_V2)?;
        conn.execute_batch("PRAGMA user_version = 2;")?;
    }
    if current_version < 3 {
        conn.execute_batch(SCHEMA_V3)?;
        conn.execute_batch("PRAGMA user_version = 3;")?;
    }
    if current_version < 4 {
        conn.execute_batch(SCHEMA_V4)?;
        conn.execute_batch("PRAGMA user_version = 4;")?;
    }
    if current_version < 5 {
        conn.execute_batch(SCHEMA_V5)?;
        conn.execute_batch("PRAGMA user_version = 5;")?;
    }
    if current_version < 6 {
        conn.execute_batch(SCHEMA_V6)?;
        conn.execute_batch("PRAGMA user_version = 6;")?;
    }
    if current_version < 7 {
        conn.execute_batch(SCHEMA_V7)?;
        conn.execute_batch("PRAGMA user_version = 7;")?;
    }
    Ok(())
}
