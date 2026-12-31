use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ServiceKind {
    MyAnimeList,
    AniList,
    Kitsu,
    LocalOnly,
}

impl ServiceKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::MyAnimeList => "my_anime_list",
            Self::AniList => "ani_list",
            Self::Kitsu => "kitsu",
            Self::LocalOnly => "local_only",
        }
    }

    pub fn parse(s: &str) -> anyhow::Result<Self> {
        match s {
            "my_anime_list" | "myAnimeList" | "mal" => Ok(Self::MyAnimeList),
            "ani_list" | "aniList" | "anilist" => Ok(Self::AniList),
            "kitsu" => Ok(Self::Kitsu),
            "local_only" | "localOnly" | "local" => Ok(Self::LocalOnly),
            other => anyhow::bail!("unknown service kind: {other}"),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AnimeStatus {
    Watching,
    Completed,
    OnHold,
    Dropped,
    PlanToWatch,
}

impl AnimeStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Watching => "watching",
            Self::Completed => "completed",
            Self::OnHold => "on_hold",
            Self::Dropped => "dropped",
            Self::PlanToWatch => "plan_to_watch",
        }
    }

    pub fn parse(s: &str) -> anyhow::Result<Self> {
        match s {
            "watching" => Ok(Self::Watching),
            "completed" => Ok(Self::Completed),
            "on_hold" | "onHold" => Ok(Self::OnHold),
            "dropped" => Ok(Self::Dropped),
            "plan_to_watch" | "planToWatch" => Ok(Self::PlanToWatch),
            other => anyhow::bail!("unknown anime status: {other}"),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AiringStatus {
    CurrentlyAiring,
    FinishedAiring,
    NotYetAired,
}

impl AiringStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::CurrentlyAiring => "currently_airing",
            Self::FinishedAiring => "finished_airing",
            Self::NotYetAired => "not_yet_aired",
        }
    }

    pub fn parse(s: &str) -> anyhow::Result<Self> {
        match s {
            "currently_airing" | "currentlyAiring" => Ok(Self::CurrentlyAiring),
            "finished_airing" | "finishedAiring" => Ok(Self::FinishedAiring),
            "not_yet_aired" | "notYetAired" => Ok(Self::NotYetAired),
            other => anyhow::bail!("unknown airing status: {other}"),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AnimeEntry {
    pub id: i64,
    pub service: ServiceKind,
    pub service_id: String,
    pub mal_id: Option<i64>,
    pub title: String,
    pub title_english: Option<String>,
    pub title_native: Option<String>,
    pub synonyms: Vec<String>,
    pub status: AnimeStatus,
    pub episodes_watched: u32,
    pub episodes_total: Option<u32>,
    pub score: f32,
    #[serde(default)]
    pub mean_score: Option<f32>,
    pub synopsis: Option<String>,
    pub genres: Vec<String>,
    pub studio: Option<String>,
    pub season: Option<String>,
    pub season_year: Option<i32>,
    pub cover_url: Option<String>,
    pub banner_url: Option<String>,
    pub local_episodes: Vec<u32>,
    pub notes: Option<String>,
    pub updated_at: i64,
    #[serde(default)]
    pub airing_status: Option<AiringStatus>,
    #[serde(default)]
    pub start_date: Option<String>,
    #[serde(default)]
    pub end_date: Option<String>,
    #[serde(default)]
    pub next_airing_episode: Option<u32>,
    #[serde(default)]
    pub next_airing_at: Option<i64>,
    #[serde(default)]
    pub is_rewatching: bool,
    #[serde(default)]
    pub num_times_rewatched: u32,
    #[serde(default)]
    pub user_start_date: Option<String>,
    #[serde(default)]
    pub user_finish_date: Option<String>,
    #[serde(default)]
    pub media_type: Option<String>,
    #[serde(default)]
    pub broadcast_day: Option<String>,
    #[serde(default)]
    pub broadcast_time: Option<String>,
    #[serde(default)]
    pub custom_tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CatalogAnime {
    pub service: ServiceKind,
    pub service_id: String,
    pub mal_id: Option<i64>,
    pub title: String,
    pub title_english: Option<String>,
    pub synopsis: Option<String>,
    pub episodes_total: Option<u32>,
    pub score: Option<f32>,
    pub genres: Vec<String>,
    pub studio: Option<String>,
    pub season: Option<String>,
    pub season_year: Option<i32>,
    pub cover_url: Option<String>,
    pub banner_url: Option<String>,
    #[serde(default)]
    pub airing_status: Option<AiringStatus>,
    #[serde(default)]
    pub start_date: Option<String>,
    #[serde(default)]
    pub end_date: Option<String>,
    #[serde(default)]
    pub next_airing_episode: Option<u32>,
    #[serde(default)]
    pub next_airing_at: Option<i64>,
    #[serde(default)]
    pub media_type: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalEpisode {
    pub anime_id: i64,
    pub episode_number: u32,
    pub file_path: String,
    pub file_size: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct AnimeOverride {
    pub anime_id: i64,
    pub assigned_folder: Option<String>,
    pub custom_aliases: Vec<String>,
    pub episode_offset: i32,
    pub ignore_patterns: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEvent {
    pub id: i64,
    pub service: ServiceKind,
    pub anime_id: Option<i64>,
    pub anime_title: String,
    pub kind: String,
    pub source: String,
    pub details: String,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PendingSyncOp {
    pub id: i64,
    pub service: ServiceKind,
    pub service_id: String,
    pub episodes_watched: Option<u32>,
    pub status: Option<AnimeStatus>,
    pub score: Option<f32>,
    pub notes: Option<String>,
    #[serde(default)]
    pub is_rewatching: Option<bool>,
    #[serde(default)]
    pub num_times_rewatched: Option<u32>,
    pub queued_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub active_service: ServiceKind,
    pub auto_sync_on_startup: bool,
    pub mal_client_id: Option<String>,
    pub anilist_client_id: Option<String>,
    pub library_folders: Vec<String>,
    pub live_watch_enabled: bool,
    pub video_extensions: Vec<String>,
    pub library_ignore_patterns: Vec<String>,
    pub recognition_enabled: bool,
    pub recognition_delay_secs: u64,
    pub recognition_silent_update: bool,
    pub recognition_notify_enabled: bool,
    pub recognition_notify_muted: bool,
    pub allowed_players: Vec<String>,
    pub blocked_processes: Vec<String>,
    pub nyaa_base_url: String,
    pub torrent_handoff_mode: String,
    pub qbittorrent_url: Option<String>,
    pub qbittorrent_username: Option<String>,
    pub qbittorrent_password: Option<String>,
    pub qbittorrent_save_path: Option<String>,
    pub qbittorrent_anime_category: Option<String>,
    pub qbittorrent_manga_category: Option<String>,
    pub qbittorrent_anime_tag: Option<String>,
    pub qbittorrent_manga_tag: Option<String>,
    pub minimize_to_tray: bool,
    pub launch_on_startup: bool,
    pub start_minimized: bool,
    pub startup_tab: String,
    pub github_repo: Option<String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            active_service: ServiceKind::MyAnimeList,
            auto_sync_on_startup: true,
            mal_client_id: None,
            anilist_client_id: None,
            library_folders: Vec::new(),
            live_watch_enabled: true,
            video_extensions: vec![
                ".mkv".into(),
                ".mp4".into(),
                ".avi".into(),
                ".webm".into(),
                ".mov".into(),
            ],
            library_ignore_patterns: vec![
                "PV".into(),
                "CM".into(),
                "Menu".into(),
                "Trailer".into(),
            ],
            recognition_enabled: true,
            recognition_delay_secs: 120,
            recognition_silent_update: true,
            recognition_notify_enabled: true,
            recognition_notify_muted: false,
            allowed_players: Vec::new(),
            blocked_processes: Vec::new(),
            nyaa_base_url: "https://nyaa.si".into(),
            torrent_handoff_mode: "system".into(),
            qbittorrent_url: None,
            qbittorrent_username: None,
            qbittorrent_password: None,
            qbittorrent_save_path: None,
            qbittorrent_anime_category: None,
            qbittorrent_manga_category: None,
            qbittorrent_anime_tag: None,
            qbittorrent_manga_tag: None,
            minimize_to_tray: true,
            launch_on_startup: false,
            start_minimized: false,
            startup_tab: "currentlyWatching".into(),
            github_repo: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_name: Option<String>,
    pub release_notes: Option<String>,
    pub release_url: String,
    pub published_at: Option<String>,
    pub asset_name: Option<String>,
    pub asset_download_url: Option<String>,
    pub asset_size: Option<u64>,
    pub repo: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInstallResult {
    pub downloaded_path: String,
    pub asset_name: String,
    pub launched: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackState {
    pub anime_id: i64,
    pub anime_title: String,
    pub cover_url: Option<String>,
    pub episode: u32,
    pub player_name: String,
    pub raw_title: String,
    #[serde(default)]
    pub parsed_title: Option<String>,
    #[serde(default)]
    pub parsed_episode: Option<u32>,
    pub is_paused: bool,
    pub remaining_secs: u64,
    pub total_delay_secs: u64,
    pub committed: bool,
    pub is_rewatch: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UnmatchedPlayback {
    pub raw_title: String,
    pub parsed_title: String,
    pub parsed_episode: Option<u32>,
    pub player_name: String,
    pub is_paused: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TorrentItem {
    pub title: String,
    pub category: String,
    pub magnet_url: String,
    pub torrent_url: String,
    #[serde(default)]
    pub view_url: String,
    pub size: String,
    pub seeders: u32,
    pub leechers: u32,
    pub downloads: u32,
    pub published_at: String,
    pub is_trusted: bool,
    pub is_remake: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TorrentSearchResponse {
    pub items: Vec<TorrentItem>,
    pub total_pages: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TorrentDetail {
    pub title: String,
    pub view_url: String,
    pub category: String,
    pub submitter: Option<String>,
    pub information: Option<String>,
    pub file_size: String,
    pub published_at: String,
    pub seeders: u32,
    pub leechers: u32,
    pub downloads: u32,
    pub info_hash: Option<String>,
    pub magnet_url: String,
    pub torrent_url: String,
    pub description: Option<String>,
    pub files: Vec<String>,
    pub is_trusted: bool,
    pub is_remake: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct TorrentQuery {
    pub query: String,
    pub category: String,
    pub filter: String,
    pub sort_by: String,
    pub order: String,
    pub page: Option<u32>,
}

impl Default for TorrentQuery {
    fn default() -> Self {
        Self {
            query: String::new(),
            category: "0_0".into(),
            filter: "0".into(),
            sort_by: "id".into(),
            order: "desc".into(),
            page: None,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct SeasonQuery {
    pub year: i32,
    pub season: String,
    pub page: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CatalogPage<T> {
    pub items: Vec<T>,
    pub current_page: u32,
    pub per_page: u32,
    pub has_next_page: bool,
    pub last_page: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QBitTorrentInfo {
    pub hash: String,
    pub name: String,
    pub size: u64,
    pub progress: f64,
    pub dlspeed: u64,
    pub upspeed: u64,
    pub eta: i64,
    pub state: String,
    pub num_seeds: i64,
    pub num_leechs: i64,
    pub save_path: String,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub is_beryl_managed: bool,
    #[serde(default)]
    pub sequential_download: bool,
    #[serde(default)]
    pub first_last_piece_prio: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QBitTorrentFile {
    pub index: usize,
    pub name: String,
    pub size: u64,
    pub progress: f64,
    pub priority: i32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct DiscoverQuery {
    pub query: Option<String>,
    pub genres: Vec<String>,
    pub format: Option<String>,
    pub season: Option<String>,
    pub year: Option<i32>,
    pub airing_status: Option<AiringStatus>,
    pub sort: Option<String>,
    pub page: Option<u32>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub enum TopAnimeCategory {
    TopRated,
    MostPopular,
    TopAiring,
    TopUpcoming,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecommendedAnime {
    pub anime: CatalogAnime,
    pub match_percent: u8,
    pub reasons: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MangaStatus {
    Reading,
    Completed,
    OnHold,
    Dropped,
    PlanToRead,
}

impl MangaStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Reading => "reading",
            Self::Completed => "completed",
            Self::OnHold => "on_hold",
            Self::Dropped => "dropped",
            Self::PlanToRead => "plan_to_read",
        }
    }

    pub fn parse(s: &str) -> anyhow::Result<Self> {
        match s {
            "reading" => Ok(Self::Reading),
            "completed" => Ok(Self::Completed),
            "on_hold" | "onHold" => Ok(Self::OnHold),
            "dropped" => Ok(Self::Dropped),
            "plan_to_read" | "planToRead" => Ok(Self::PlanToRead),
            other => anyhow::bail!("unknown manga status: {other}"),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PublishingStatus {
    CurrentlyPublishing,
    Finished,
    NotYetPublished,
    OnHiatus,
    Discontinued,
}

impl PublishingStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::CurrentlyPublishing => "currently_publishing",
            Self::Finished => "finished",
            Self::NotYetPublished => "not_yet_published",
            Self::OnHiatus => "on_hiatus",
            Self::Discontinued => "discontinued",
        }
    }

    pub fn parse(s: &str) -> anyhow::Result<Self> {
        match s {
            "currently_publishing" | "currentlyPublishing" => Ok(Self::CurrentlyPublishing),
            "finished" => Ok(Self::Finished),
            "not_yet_published" | "notYetPublished" => Ok(Self::NotYetPublished),
            "on_hiatus" | "onHiatus" => Ok(Self::OnHiatus),
            "discontinued" => Ok(Self::Discontinued),
            other => anyhow::bail!("unknown publishing status: {other}"),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MangaEntry {
    pub id: i64,
    pub service: ServiceKind,
    pub service_id: String,
    pub mal_id: Option<i64>,
    pub title: String,
    pub title_english: Option<String>,
    pub title_native: Option<String>,
    pub synonyms: Vec<String>,
    pub status: MangaStatus,
    pub chapters_read: u32,
    pub chapters_total: Option<u32>,
    pub volumes_read: u32,
    pub volumes_total: Option<u32>,
    pub score: f32,
    #[serde(default)]
    pub mean_score: Option<f32>,
    pub synopsis: Option<String>,
    pub genres: Vec<String>,
    pub authors: Vec<String>,
    pub media_type: Option<String>,
    pub publishing_status: Option<PublishingStatus>,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub cover_url: Option<String>,
    pub notes: Option<String>,
    pub updated_at: i64,
    #[serde(default)]
    pub is_rereading: bool,
    #[serde(default)]
    pub num_times_reread: u32,
    #[serde(default)]
    pub user_start_date: Option<String>,
    #[serde(default)]
    pub user_finish_date: Option<String>,
    #[serde(default)]
    pub read_url: Option<String>,
    #[serde(default)]
    pub custom_tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CatalogManga {
    pub service: ServiceKind,
    pub service_id: String,
    pub mal_id: Option<i64>,
    pub title: String,
    pub title_english: Option<String>,
    pub synopsis: Option<String>,
    pub chapters_total: Option<u32>,
    pub volumes_total: Option<u32>,
    pub score: Option<f32>,
    pub genres: Vec<String>,
    pub authors: Vec<String>,
    pub media_type: Option<String>,
    pub publishing_status: Option<PublishingStatus>,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub cover_url: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct MangaPatch {
    pub status: Option<MangaStatus>,
    pub chapters_read: Option<u32>,
    pub volumes_read: Option<u32>,
    pub score: Option<f32>,
    pub notes: Option<String>,
    pub is_rereading: Option<bool>,
    pub num_times_reread: Option<u32>,
    pub read_url: Option<String>,
    pub user_start_date: Option<String>,
    pub user_finish_date: Option<String>,
    #[serde(default)]
    pub custom_tags: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PendingMangaSyncOp {
    pub id: i64,
    pub service: ServiceKind,
    pub service_id: String,
    pub chapters_read: Option<u32>,
    pub volumes_read: Option<u32>,
    pub status: Option<MangaStatus>,
    pub score: Option<f32>,
    pub notes: Option<String>,
    #[serde(default)]
    pub is_rereading: Option<bool>,
    #[serde(default)]
    pub num_times_reread: Option<u32>,
    pub queued_at: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct DiscoverMangaQuery {
    pub query: Option<String>,
    pub genres: Vec<String>,
    pub format: Option<String>,
    pub publishing_status: Option<PublishingStatus>,
    pub sort: Option<String>,
    pub page: Option<u32>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub enum TopMangaCategory {
    TopRated,
    MostPopular,
    TopPublishing,
    TopUpcoming,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecommendedManga {
    pub manga: CatalogManga,
    pub match_percent: u8,
    pub reasons: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RelatedMediaItem {
    pub mal_id: i64,
    pub media_type: String,
    pub title: String,
    pub url: String,
    pub relation: String,
    #[serde(default)]
    pub format: Option<String>,
    #[serde(default)]
    pub cover_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AnimeCharacterItem {
    pub character_mal_id: i64,
    pub name: String,
    pub role: String,
    pub image_url: Option<String>,
    pub voice_actor_name: Option<String>,
    pub voice_actor_image_url: Option<String>,
    pub voice_actor_mal_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MissingSequelItem {
    pub source_anime_id: i64,
    pub source_title: String,
    pub sequel_mal_id: i64,
    pub sequel_title: String,
    pub relation: String,
    pub format: Option<String>,
    pub cover_url: Option<String>,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WhatsNewInfo {
    pub version: String,
    pub previous_version: Option<String>,
    pub release_name: Option<String>,
    pub release_notes: String,
    pub release_url: String,
    pub published_at: Option<String>,
}
