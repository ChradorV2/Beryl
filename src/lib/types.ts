export type ServiceKind = "myAnimeList" | "aniList" | "kitsu" | "localOnly";

export type AnimeStatus =
  | "watching"
  | "completed"
  | "onHold"
  | "dropped"
  | "planToWatch";

export type AiringStatus =
  | "currentlyAiring"
  | "finishedAiring"
  | "notYetAired";

export const SERVICE_LABELS: Record<ServiceKind, string> = {
  myAnimeList: "MyAnimeList",
  aniList: "AniList",
  kitsu: "Kitsu",
  localOnly: "Local Only",
};

export const ANIME_STATUS_LABELS: Record<AnimeStatus, string> = {
  watching: "Currently Watching",
  completed: "Completed",
  onHold: "On Hold",
  dropped: "Dropped",
  planToWatch: "Plan to Watch",
};

export const AIRING_STATUS_LABELS: Record<AiringStatus, string> = {
  currentlyAiring: "Currently Airing",
  finishedAiring: "Finished Airing",
  notYetAired: "Not Aired Yet",
};

export type MangaStatus =
  | "reading"
  | "completed"
  | "onHold"
  | "dropped"
  | "planToRead";

export type PublishingStatus =
  | "currentlyPublishing"
  | "finished"
  | "notYetPublished"
  | "onHiatus"
  | "discontinued";

export const MANGA_STATUS_LABELS: Record<MangaStatus, string> = {
  reading: "Reading",
  completed: "Completed",
  onHold: "On Hold",
  dropped: "Dropped",
  planToRead: "Plan to Read",
};

export const PUBLISHING_STATUS_LABELS: Record<PublishingStatus, string> = {
  currentlyPublishing: "Publishing",
  finished: "Finished",
  notYetPublished: "Not Yet Published",
  onHiatus: "On Hiatus",
  discontinued: "Discontinued",
};

export interface MangaEntry {
  id: number;
  service: ServiceKind;
  serviceId: string;
  malId: number | null;
  title: string;
  titleEnglish: string | null;
  titleNative: string | null;
  synonyms: string[];
  status: MangaStatus;
  chaptersRead: number;
  chaptersTotal: number | null;
  volumesRead: number;
  volumesTotal: number | null;
  score: number;
  meanScore?: number | null;
  synopsis: string | null;
  genres: string[];
  authors: string[];
  mediaType: string | null;
  publishingStatus: PublishingStatus | null;
  startDate: string | null;
  endDate: string | null;
  coverUrl: string | null;
  notes: string | null;
  updatedAt: number;
  isRereading?: boolean;
  numTimesReread?: number;
  userStartDate?: string | null;
  userFinishDate?: string | null;
  readUrl?: string | null;
  customTags?: string[];
}

export interface CatalogManga {
  service: ServiceKind;
  serviceId: string;
  malId: number | null;
  title: string;
  titleEnglish: string | null;
  synopsis: string | null;
  chaptersTotal: number | null;
  volumesTotal: number | null;
  score: number | null;
  genres: string[];
  authors: string[];
  mediaType: string | null;
  publishingStatus: PublishingStatus | null;
  startDate: string | null;
  endDate: string | null;
  coverUrl: string | null;
}

export interface MangaPatch {
  status?: MangaStatus | null;
  chaptersRead?: number | null;
  volumesRead?: number | null;
  score?: number | null;
  notes?: string | null;
  isRereading?: boolean | null;
  numTimesReread?: number | null;
  readUrl?: string | null;
  userStartDate?: string | null;
  userFinishDate?: string | null;
  customTags?: string[] | null;
}

export interface AnimeEntry {
  id: number;
  service: ServiceKind;
  serviceId: string;
  malId: number | null;
  title: string;
  titleEnglish: string | null;
  titleNative: string | null;
  synonyms: string[];
  status: AnimeStatus;
  episodesWatched: number;
  episodesTotal: number | null;
  score: number;
  meanScore?: number | null;
  synopsis: string | null;
  genres: string[];
  studio: string | null;
  season: string | null;
  seasonYear: number | null;
  coverUrl: string | null;
  bannerUrl: string | null;
  localEpisodes: number[];
  notes: string | null;
  updatedAt: number;
  airingStatus?: AiringStatus | null;
  startDate?: string | null;
  endDate?: string | null;
  nextAiringEpisode?: number | null;
  nextAiringAt?: number | null;
  isRewatching?: boolean;
  numTimesRewatched?: number;
  userStartDate?: string | null;
  userFinishDate?: string | null;
  mediaType?: string | null;
  broadcastDay?: string | null;
  broadcastTime?: string | null;
  customTags?: string[];
}

export interface CatalogAnime {
  service: ServiceKind;
  serviceId: string;
  malId: number | null;
  title: string;
  titleEnglish: string | null;
  synopsis: string | null;
  episodesTotal: number | null;
  score: number | null;
  genres: string[];
  studio: string | null;
  season: string | null;
  seasonYear: number | null;
  coverUrl: string | null;
  bannerUrl: string | null;
  airingStatus?: AiringStatus | null;
  startDate?: string | null;
  endDate?: string | null;
  nextAiringEpisode?: number | null;
  nextAiringAt?: number | null;
  mediaType?: string | null;
}

export interface LocalEpisode {
  animeId: number;
  episodeNumber: number;
  filePath: string;
  fileSize: number;
}

export interface AnimeOverride {
  animeId: number;
  assignedFolder: string | null;
  customAliases: string[];
  episodeOffset?: number;
  ignorePatterns?: string[];
}

export interface AnimeDetailPayload {
  entry: AnimeEntry;
  override: AnimeOverride | null;
  localFiles: LocalEpisode[];
  cachedBannerPath: string | null;
}

export interface AnimePatch {
  status?: AnimeStatus | null;
  episodesWatched?: number | null;
  score?: number | null;
  notes?: string | null;
  isRewatching?: boolean | null;
  numTimesRewatched?: number | null;
  userStartDate?: string | null;
  userFinishDate?: string | null;
  mediaType?: string | null;
  customTags?: string[] | null;
}

export interface RelatedMediaItem {
  malId: number;
  mediaType: string;
  title: string;
  url: string;
  relation: string;
  format?: string | null;
  coverUrl?: string | null;
}

export interface AnimeCharacterItem {
  characterMalId: number;
  name: string;
  role: string;
  imageUrl: string | null;
  voiceActorName: string | null;
  voiceActorImageUrl: string | null;
  voiceActorMalId: number | null;
}

export interface MissingSequelItem {
  sourceAnimeId: number;
  sourceTitle: string;
  sequelMalId: number;
  sequelTitle: string;
  relation: string;
  format: string | null;
  coverUrl: string | null;
  url: string;
}

export interface HistoryEvent {
  id: number;
  service: ServiceKind;
  animeId: number | null;
  animeTitle: string;
  kind: string;
  source: string;
  details: string;
  timestamp: number;
}

export interface AppSettings {
  activeService: ServiceKind;
  autoSyncOnStartup: boolean;
  malClientId: string | null;
  anilistClientId: string | null;
  libraryFolders: string[];
  liveWatchEnabled: boolean;
  videoExtensions: string[];
  libraryIgnorePatterns?: string[];
  recognitionEnabled: boolean;
  recognitionDelaySecs: number;
  recognitionSilentUpdate: boolean;
  recognitionNotifyEnabled?: boolean;
  recognitionNotifyMuted?: boolean;
  allowedPlayers: string[];
  blockedProcesses: string[];
  nyaaBaseUrl: string;
  torrentHandoffMode: string;
  qbittorrentUrl: string | null;
  qbittorrentUsername: string | null;
  qbittorrentPassword: string | null;
  qbittorrentSavePath: string | null;
  qbittorrentAnimeCategory?: string | null;
  qbittorrentMangaCategory?: string | null;
  qbittorrentAnimeTag?: string | null;
  qbittorrentMangaTag?: string | null;
  minimizeToTray: boolean;
  launchOnStartup: boolean;
  startMinimized?: boolean;
  startupTab?: StartupTabOption;
  githubRepo?: string | null;
}

export type StartupTabOption = "last" | NavTab;

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseName: string | null;
  releaseNotes: string | null;
  releaseUrl: string;
  publishedAt: string | null;
  assetName: string | null;
  assetDownloadUrl: string | null;
  assetSize: number | null;
  repo: string;
}

export interface UpdateInstallResult {
  downloadedPath: string;
  assetName: string;
  launched: boolean;
}

export interface WhatsNewInfo {
  version: string;
  previousVersion: string | null;
  releaseName: string | null;
  releaseNotes: string;
  releaseUrl: string;
  publishedAt: string | null;
}

export interface PlaybackState {
  animeId: number;
  animeTitle: string;
  coverUrl: string | null;
  episode: number;
  playerName: string;
  rawTitle: string;
  parsedTitle?: string | null;
  parsedEpisode?: number | null;
  isPaused: boolean;
  remainingSecs: number;
  totalDelaySecs: number;
  committed: boolean;
  isRewatch: boolean;
}

export interface UnmatchedPlayback {
  rawTitle: string;
  parsedTitle: string;
  parsedEpisode: number | null;
  playerName: string;
  isPaused: boolean;
}

export interface TorrentItem {
  title: string;
  category: string;
  magnetUrl: string;
  torrentUrl: string;
  viewUrl?: string;
  size: string;
  seeders: number;
  leechers: number;
  downloads: number;
  publishedAt: string;
  isTrusted: boolean;
  isRemake: boolean;
}

export interface TorrentSearchResponse {
  items: TorrentItem[];
  totalPages: number;
}

export interface TorrentDetail {
  title: string;
  viewUrl: string;
  category: string;
  submitter: string | null;
  information: string | null;
  fileSize: string;
  publishedAt: string;
  seeders: number;
  leechers: number;
  downloads: number;
  infoHash: string | null;
  magnetUrl: string;
  torrentUrl: string;
  description: string | null;
  files: string[];
  isTrusted: boolean;
  isRemake: boolean;
}

export interface TorrentQuery {
  query: string;
  category: string;
  filter: string;
  sortBy: string;
  order: string;
  page?: number | null;
}

export interface QBitTorrentInfo {
  hash: string;
  name: string;
  size: number;
  progress: number;
  dlspeed: number;
  upspeed: number;
  eta: number;
  state: string;
  numSeeds: number;
  numLeechs: number;
  savePath: string;
  category?: string;
  tags?: string[];
  isBerylManaged?: boolean;
  sequentialDownload?: boolean;
  firstLastPiecePrio?: boolean;
}

export interface QBitTorrentFile {
  index: number;
  name: string;
  size: number;
  progress: number;
  priority: number;
}

export type QBitControlAction =
  | "pause"
  | "resume"
  | "remove"
  | "toggleSequential"
  | "toggleFirstLastPiece";

export interface SeasonQuery {
  year: number;
  season: string;
  page?: number | null;
}

export interface CatalogPage<T> {
  items: T[];
  currentPage: number;
  perPage: number;
  hasNextPage: boolean;
  lastPage: number | null;
}

export type DiscoverSubTab =
  | "search"
  | "top"
  | "mangaSearch"
  | "topManga"
  | "seasons";

export type TopAnimeCategory =
  | "topRated"
  | "mostPopular"
  | "topAiring"
  | "topUpcoming";

export type TopMangaCategory =
  | "topRated"
  | "mostPopular"
  | "topPublishing"
  | "topUpcoming";

export interface DiscoverQuery {
  query?: string | null;
  genres?: string[];
  format?: string | null;
  season?: string | null;
  year?: number | null;
  airingStatus?: AiringStatus | null;
  sort?: string | null;
  page?: number | null;
}

export interface DiscoverMangaQuery {
  query?: string | null;
  genres?: string[];
  format?: string | null;
  publishingStatus?: PublishingStatus | null;
  sort?: string | null;
  page?: number | null;
}

export interface RecommendedAnime {
  anime: CatalogAnime;
  matchPercent: number;
  reasons: string[];
}

export interface RecommendedManga {
  manga: CatalogManga;
  matchPercent: number;
  reasons: string[];
}

export interface ScanReport {
  filesScanned: number;
  matchedFiles: number;
  unmatchedFiles: number;
  animeUpdated: number;
}

export interface SyncSummary {
  service: ServiceKind;
  pushedOps: number;
  pulledEntries: number;
  conflictsResolved: number;
  skipped: boolean;
  syncedAt: number;
  changes?: string[];
}

// TEMPORARY TESTING HELPER — remove once official MAL OAuth Client ID is live.
export interface PublicMalImportSummary {
  username: string;
  importedCount: number;
  importedAt: number;
}

export interface ServiceAuthStatus {
  authenticated: boolean;
  username: string | null;
}

export interface AuthStatusMap {
  myAnimeList: ServiceAuthStatus;
  aniList: ServiceAuthStatus;
  kitsu: ServiceAuthStatus;
  localOnly: ServiceAuthStatus;
}

export interface GenreStat {
  genre: string;
  count: number;
}

export interface ScoreBucket {
  score: number;
  count: number;
}

export interface StatusCounts {
  watching: number;
  completed: number;
  onHold: number;
  dropped: number;
  planToWatch: number;
}

export interface LibraryStats {
  totalAnime: number;
  totalEpisodesWatched: number;
  estimatedDaysWatched: number;
  meanScore: number;
  scoredCount: number;
  statusCounts: StatusCounts;
  scoreDistribution: ScoreBucket[];
  topGenres: GenreStat[];
}

export interface MangaStatusCounts {
  reading: number;
  completed: number;
  onHold: number;
  dropped: number;
  planToRead: number;
}

export interface MangaStats {
  totalManga: number;
  totalChaptersRead: number;
  totalVolumesRead: number;
  meanScore: number;
  scoredCount: number;
  statusCounts: MangaStatusCounts;
  scoreDistribution: ScoreBucket[];
  topGenres: GenreStat[];
}

export interface CacheStats {
  fileCount: number;
  totalBytes: number;
  cacheDir: string;
}

export interface BackupExportSummary {
  path: string;
  format: string;
  animeCount: number;
  mangaCount: number;
  overrideCount: number;
  bytesWritten: number;
}

export type SyncPhase = "idle" | "syncing" | "error";

export interface SyncStatusPayload {
  state: SyncPhase;
  service: ServiceKind;
  message: string | null;
  lastSyncAt: number | null;
  summary: SyncSummary | null;
}

export interface AnimeListUpdatedPayload {
  service: ServiceKind;
  reason: string;
}

export type NavTab =
  | "currentlyWatching"
  | "animeList"
  | "currentlyReading"
  | "mangaList"
  | "history"
  | "statistics"
  | "discover"
  | "forYou"
  | "torrents"
  | "settings";

export type ToastVariant = "info" | "success" | "warning" | "error";

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  variant?: ToastVariant;
  durationMs?: number;
  action?: ToastAction;
  secondaryAction?: ToastAction;
}
