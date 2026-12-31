import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AnimeCharacterItem,
  AnimeDetailPayload,
  AnimeEntry,
  AnimeListUpdatedPayload,
  AnimeOverride,
  AnimePatch,
  AnimeStatus,
  AppSettings,
  AuthStatusMap,
  BackupExportSummary,
  CacheStats,
  CatalogAnime,
  CatalogManga,
  CatalogPage,
  DiscoverMangaQuery,
  DiscoverQuery,
  HistoryEvent,
  LibraryStats,
  MangaEntry,
  MangaPatch,
  MangaStats,
  MangaStatus,
  MissingSequelItem,
  PlaybackState,
  PublicMalImportSummary,
  QBitControlAction,
  QBitTorrentFile,
  QBitTorrentInfo,
  RecommendedAnime,
  RecommendedManga,
  RelatedMediaItem,
  ScanReport,
  SeasonQuery,
  ServiceAuthStatus,
  ServiceKind,
  SyncStatusPayload,
  SyncSummary,
  TopAnimeCategory,
  TopMangaCategory,
  TorrentDetail,
  TorrentItem,
  TorrentQuery,
  TorrentSearchResponse,
  UnmatchedPlayback,
  UpdateCheckResult,
  UpdateInstallResult,
  WhatsNewInfo,
} from "./types";

export const TAURI_EVENTS = {
  PLAYBACK_STATE_CHANGED: "playback-state-changed",
  UNMATCHED_PLAYBACK_CHANGED: "unmatched-playback-changed",
  ANIME_LIST_UPDATED: "anime-list-updated",
  MANGA_LIST_UPDATED: "manga-list-updated",
  SYNC_STATUS_CHANGED: "sync-status-changed",
  PENDING_SYNC_CHANGED: "pending-sync-changed",
  LIBRARY_SCAN_COMPLETE: "library-scan-complete",
  SETTINGS_UPDATED: "settings-updated",
} as const;

export { convertFileSrc };

export const tauriApi = {
  getAnimeList(status?: AnimeStatus | null): Promise<AnimeEntry[]> {
    return invoke<AnimeEntry[]>("get_anime_list", { status: status ?? null });
  },

  getAnimeDetail(animeId: number): Promise<AnimeDetailPayload> {
    return invoke<AnimeDetailPayload>("get_anime_detail", { animeId });
  },

  resolveAnimeBanner(animeId: number): Promise<string | null> {
    return invoke<string | null>("resolve_anime_banner", { animeId });
  },

  updateAnimeEntry(animeId: number, patch: AnimePatch): Promise<AnimeEntry> {
    return invoke<AnimeEntry>("update_anime_entry", { animeId, patch });
  },

  addAnimeToList(catalogItem: CatalogAnime, status: AnimeStatus): Promise<AnimeEntry> {
    return invoke<AnimeEntry>("add_anime_to_list", { catalogItem, status });
  },

  deleteAnimeEntry(animeId: number): Promise<void> {
    return invoke<void>("delete_anime_entry", { animeId });
  },

  openAnimeFolder(animeId: number): Promise<void> {
    return invoke<void>("open_anime_folder", { animeId });
  },

  getRelatedTitles(
    mediaType: "anime" | "manga",
    malId: number,
  ): Promise<RelatedMediaItem[]> {
    return invoke<RelatedMediaItem[]>("get_related_titles", { mediaType, malId });
  },

  getAnimeCharacters(malId: number): Promise<AnimeCharacterItem[]> {
    return invoke<AnimeCharacterItem[]>("get_anime_characters", { malId });
  },

  auditMissingSequels(): Promise<MissingSequelItem[]> {
    return invoke<MissingSequelItem[]>("audit_missing_sequels");
  },

  resolveCatalogSynopsis(
    mediaType: "anime" | "manga",
    malId: number,
  ): Promise<string | null> {
    return invoke<string | null>("resolve_catalog_synopsis", { mediaType, malId });
  },

  setAnimeOverride(overrideData: AnimeOverride): Promise<void> {
    return invoke<void>("set_anime_override", { overrideData });
  },

  createAndAssignAnimeFolder(animeId: number): Promise<AnimeOverride> {
    return invoke<AnimeOverride>("create_and_assign_anime_folder", { animeId });
  },

  playLocalEpisode(filePath: string): Promise<void> {
    return invoke<void>("play_local_episode", { filePath });
  },

  getPlaybackState(): Promise<PlaybackState | null> {
    return invoke<PlaybackState | null>("get_playback_state");
  },

  commitPlaybackNow(): Promise<PlaybackState | null> {
    return invoke<PlaybackState | null>("commit_playback_now");
  },

  dismissPlayback(): Promise<void> {
    return invoke<void>("dismiss_playback");
  },

  getUnmatchedPlayback(): Promise<UnmatchedPlayback | null> {
    return invoke<UnmatchedPlayback | null>("get_unmatched_playback");
  },

  dismissUnmatchedPlayback(): Promise<void> {
    return invoke<void>("dismiss_unmatched_playback");
  },

  manualMatchPlayback(params: {
    animeId: number;
    episode: number;
    saveAlias: boolean;
    alias?: string | null;
    saveEpisodeOffset?: boolean;
    episodeOffset?: number | null;
  }): Promise<PlaybackState | null> {
    const payload: Record<string, unknown> = {
      animeId: params.animeId,
      episode: params.episode,
      saveAlias: params.saveAlias,
      alias: params.alias ?? null,
    };
    if (params.saveEpisodeOffset) {
      payload.saveEpisodeOffset = true;
      payload.episodeOffset = params.episodeOffset ?? 0;
    }
    return invoke<PlaybackState | null>("manual_match_playback", payload);
  },

  rescanLibrary(): Promise<ScanReport> {
    return invoke<ScanReport>("rescan_library");
  },

  syncNow(): Promise<SyncSummary> {
    return invoke<SyncSummary>("sync_now");
  },

  getPendingSyncCount(): Promise<number> {
    return invoke<number>("get_pending_sync_count");
  },

  startMalAuth(clientId: string): Promise<ServiceAuthStatus> {
    return invoke<ServiceAuthStatus>("start_mal_auth", { clientId });
  },

  // TEMPORARY TESTING HELPER — remove once official MAL OAuth Client ID is live.
  importPublicMalProfile(username: string): Promise<PublicMalImportSummary> {
    return invoke<PublicMalImportSummary>("import_public_mal_profile", { username });
  },

  getAnilistAuthUrl(clientId: string): Promise<string> {
    return invoke<string>("get_anilist_auth_url", { clientId });
  },

  saveAnilistToken(token: string): Promise<ServiceAuthStatus> {
    return invoke<ServiceAuthStatus>("save_anilist_token", { token });
  },

  loginKitsu(username: string, password: string): Promise<ServiceAuthStatus> {
    return invoke<ServiceAuthStatus>("login_kitsu", { username, password });
  },

  logoutService(service: ServiceKind): Promise<AuthStatusMap> {
    return invoke<AuthStatusMap>("logout_service", { service });
  },

  getAuthStatus(): Promise<AuthStatusMap> {
    return invoke<AuthStatusMap>("get_auth_status");
  },

  searchCatalog(query: string): Promise<CatalogAnime[]> {
    return invoke<CatalogAnime[]>("search_catalog", { query });
  },

  fetchSeason(query: SeasonQuery): Promise<CatalogPage<CatalogAnime>> {
    return invoke<CatalogPage<CatalogAnime>>("fetch_season", { query });
  },

  discoverCatalog(query: DiscoverQuery): Promise<CatalogPage<CatalogAnime>> {
    return invoke<CatalogPage<CatalogAnime>>("discover_catalog", { query });
  },

  fetchTopAnime(category: TopAnimeCategory, page = 1): Promise<CatalogPage<CatalogAnime>> {
    return invoke<CatalogPage<CatalogAnime>>("fetch_top_anime", { category, page });
  },

  getRecommendationsForUser(limit?: number | null): Promise<RecommendedAnime[]> {
    return invoke<RecommendedAnime[]>("get_recommendations_for_user", {
      limit: limit ?? null,
    });
  },

  getSimilarAnime(animeId: number, limit?: number | null): Promise<RecommendedAnime[]> {
    return invoke<RecommendedAnime[]>("get_similar_anime", {
      animeId,
      limit: limit ?? null,
    });
  },

  searchNyaa(query: TorrentQuery): Promise<TorrentItem[]> {
    return invoke<TorrentItem[]>("search_nyaa", { query });
  },

  searchNyaaPaged(query: TorrentQuery): Promise<TorrentSearchResponse> {
    return invoke<TorrentSearchResponse>("search_nyaa_paged", { query });
  },

  handoffTorrent(
    kind: string,
    target: string,
    mediaKind?: "anime" | "manga",
  ): Promise<void> {
    return invoke<void>(
      "handoff_torrent",
      mediaKind === "manga" ? { kind, target, mediaKind } : { kind, target },
    );
  },

  getQbittorrentDownloads(berylOnly?: boolean): Promise<QBitTorrentInfo[]> {
    return invoke<QBitTorrentInfo[]>(
      "get_qbittorrent_downloads",
      typeof berylOnly === "boolean" ? { berylOnly } : {},
    );
  },

  getQbittorrentTorrentFiles(hash: string): Promise<QBitTorrentFile[]> {
    return invoke<QBitTorrentFile[]>("get_qbittorrent_torrent_files", { hash });
  },

  controlQbittorrentTorrent(
    hash: string,
    action: QBitControlAction,
    deleteFiles = false,
  ): Promise<void> {
    return invoke<void>("control_qbittorrent_torrent", { hash, action, deleteFiles });
  },

  getHistory(
    limit?: number | null,
    category?: "media" | "activity",
  ): Promise<HistoryEvent[]> {
    return invoke<HistoryEvent[]>(
      "get_history",
      category ? { limit: limit ?? null, category } : { limit: limit ?? null },
    );
  },

  getEntityHistory(params: {
    mediaType: "anime" | "manga";
    animeId?: number | null;
    title: string;
    limit?: number | null;
  }): Promise<HistoryEvent[]> {
    return invoke<HistoryEvent[]>("get_entity_history", {
      mediaType: params.mediaType,
      animeId: params.animeId ?? null,
      title: params.title,
      limit: params.limit ?? 150,
    });
  },

  getStatistics(): Promise<LibraryStats> {
    return invoke<LibraryStats>("get_statistics");
  },

  getMangaStatistics(): Promise<MangaStats> {
    return invoke<MangaStats>("get_manga_statistics");
  },

  getSettings(): Promise<AppSettings> {
    return invoke<AppSettings>("get_settings");
  },

  saveSettings(settings: AppSettings): Promise<void> {
    return invoke<void>("save_settings", { settings });
  },

  getCachedImage(url: string): Promise<string | null> {
    return invoke<string | null>("get_cached_image", { url });
  },

  getCacheStats(): Promise<CacheStats> {
    return invoke<CacheStats>("get_cache_stats");
  },

  clearImageCache(): Promise<void> {
    return invoke<void>("clear_image_cache");
  },

  exportLocalBackup(
    format: "json" | "malXml",
    targetPath: string,
  ): Promise<BackupExportSummary> {
    return invoke<BackupExportSummary>("export_local_backup", { format, targetPath });
  },

  getMangaList(status?: MangaStatus | null): Promise<MangaEntry[]> {
    return invoke<MangaEntry[]>("get_manga_list", { status: status ?? null });
  },

  updateMangaEntry(mangaId: number, patch: MangaPatch): Promise<MangaEntry> {
    return invoke<MangaEntry>("update_manga_entry", { mangaId, patch });
  },

  addMangaToList(catalogItem: CatalogManga, status: MangaStatus): Promise<MangaEntry> {
    return invoke<MangaEntry>("add_manga_to_list", { catalogItem, status });
  },

  deleteMangaEntry(mangaId: number): Promise<void> {
    return invoke<void>("delete_manga_entry", { mangaId });
  },

  searchMangaCatalog(query: string): Promise<CatalogManga[]> {
    return invoke<CatalogManga[]>("search_manga_catalog", { query });
  },

  syncMangaNow(): Promise<SyncSummary> {
    return invoke<SyncSummary>("sync_manga_now");
  },

  // TEMPORARY TESTING HELPER — remove once official MAL OAuth Client ID is live.
  importPublicMalMangaProfile(username: string): Promise<PublicMalImportSummary> {
    return invoke<PublicMalImportSummary>("import_public_mal_manga_profile", { username });
  },

  fetchTorrentDetail(viewUrl: string): Promise<TorrentDetail> {
    return invoke<TorrentDetail>("fetch_torrent_detail", { viewUrl });
  },

  openExternalUrl(url: string): Promise<void> {
    return invoke<void>("open_external_url", { url });
  },

  sendRecognitionNotification(title: string, body: string, muted: boolean): Promise<void> {
    return invoke<void>("send_recognition_notification", { title, body, muted });
  },

  getAppVersion(): Promise<string> {
    return invoke<string>("get_app_version");
  },

  checkForUpdates(repoOverride?: string | null): Promise<UpdateCheckResult> {
    return invoke<UpdateCheckResult>("check_for_updates", {
      repoOverride: repoOverride ?? null,
    });
  },

  installUpdate(downloadUrl: string, assetName: string): Promise<UpdateInstallResult> {
    return invoke<UpdateInstallResult>("install_update", {
      downloadUrl,
      assetName,
    });
  },

  getPendingWhatsNew(repoOverride?: string | null): Promise<WhatsNewInfo | null> {
    return invoke<WhatsNewInfo | null>("get_pending_whats_new", {
      repoOverride: repoOverride ?? null,
    });
  },

  dismissPendingWhatsNew(): Promise<void> {
    return invoke<void>("dismiss_pending_whats_new");
  },

  resolveAnimeSynopsis(animeId: number): Promise<string | null> {
    return invoke<string | null>("resolve_anime_synopsis", { animeId });
  },

  resolveMangaSynopsis(mangaId: number): Promise<string | null> {
    return invoke<string | null>("resolve_manga_synopsis", { mangaId });
  },

  discoverMangaCatalog(query: DiscoverMangaQuery): Promise<CatalogPage<CatalogManga>> {
    return invoke<CatalogPage<CatalogManga>>("discover_manga_catalog", { query });
  },

  fetchTopManga(category: TopMangaCategory, page = 1): Promise<CatalogPage<CatalogManga>> {
    return invoke<CatalogPage<CatalogManga>>("fetch_top_manga", { category, page });
  },

  getMangaRecommendationsForUser(limit?: number | null): Promise<RecommendedManga[]> {
    return invoke<RecommendedManga[]>("get_manga_recommendations_for_user", {
      limit: limit ?? null,
    });
  },

  getSimilarManga(mangaId: number, limit?: number | null): Promise<RecommendedManga[]> {
    return invoke<RecommendedManga[]>("get_similar_manga", {
      mangaId,
      limit: limit ?? null,
    });
  },
};

export const tauriEvents = {
  onPlaybackStateChanged(
    handler: (payload: PlaybackState | null) => void,
  ): Promise<UnlistenFn> {
    return listen<PlaybackState | null>(TAURI_EVENTS.PLAYBACK_STATE_CHANGED, (event) => {
      handler(event.payload);
    });
  },

  onUnmatchedPlaybackChanged(
    handler: (payload: UnmatchedPlayback | null) => void,
  ): Promise<UnlistenFn> {
    return listen<UnmatchedPlayback | null>(
      TAURI_EVENTS.UNMATCHED_PLAYBACK_CHANGED,
      (event) => {
        handler(event.payload);
      },
    );
  },

  onAnimeListUpdated(
    handler: (payload: AnimeListUpdatedPayload) => void,
  ): Promise<UnlistenFn> {
    return listen<AnimeListUpdatedPayload>(TAURI_EVENTS.ANIME_LIST_UPDATED, (event) => {
      handler(event.payload);
    });
  },

  onMangaListUpdated(
    handler: (payload: AnimeListUpdatedPayload) => void,
  ): Promise<UnlistenFn> {
    return listen<AnimeListUpdatedPayload>(TAURI_EVENTS.MANGA_LIST_UPDATED, (event) => {
      handler(event.payload);
    });
  },

  onSyncStatusChanged(handler: (payload: SyncStatusPayload) => void): Promise<UnlistenFn> {
    return listen<SyncStatusPayload>(TAURI_EVENTS.SYNC_STATUS_CHANGED, (event) => {
      handler(event.payload);
    });
  },

  onPendingSyncChanged(handler: (count: number) => void): Promise<UnlistenFn> {
    return listen<number>(TAURI_EVENTS.PENDING_SYNC_CHANGED, (event) => {
      handler(event.payload);
    });
  },

  onLibraryScanComplete(handler: (payload: ScanReport) => void): Promise<UnlistenFn> {
    return listen<ScanReport>(TAURI_EVENTS.LIBRARY_SCAN_COMPLETE, (event) => {
      handler(event.payload);
    });
  },

  onSettingsUpdated(handler: (payload: AppSettings) => void): Promise<UnlistenFn> {
    return listen<AppSettings>(TAURI_EVENTS.SETTINGS_UPDATED, (event) => {
      handler(event.payload);
    });
  },
};
