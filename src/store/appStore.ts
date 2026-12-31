import { create } from "zustand";
import { normalizeDroppedFolderPath, sanitizeAnimeNyaaQuery } from "../lib/animeHelpers";
import { tauriApi } from "../lib/tauri";
import type {
  AnimeEntry,
  AnimePatch,
  AppSettings,
  AuthStatusMap,
  CatalogAnime,
  CatalogManga,
  DiscoverSubTab,
  MangaEntry,
  MangaPatch,
  NavTab,
  PlaybackState,
  QBitTorrentInfo,
  ScanReport,
  SyncStatusPayload,
  SyncSummary,
  ToastItem,
  TorrentItem,
  UnmatchedPlayback,
  UpdateCheckResult,
} from "../lib/types";

export const TORRENT_CACHE_TTL_MS = 5 * 60 * 1000;
export const UPDATE_BANNER_TTL_MS = 3 * 60 * 1000;
export const LAST_ACTIVE_TAB_STORAGE_KEY = "beryl:lastActiveTab";
const MAX_NAV_HISTORY = 50;

const VALID_NAV_TABS = new Set<NavTab>([
  "currentlyWatching",
  "animeList",
  "currentlyReading",
  "mangaList",
  "history",
  "statistics",
  "discover",
  "forYou",
  "torrents",
  "settings",
]);

function isValidNavTab(value: unknown): value is NavTab {
  return typeof value === "string" && VALID_NAV_TABS.has(value as NavTab);
}

function persistLastActiveTab(tab: NavTab): void {
  try {
    window.localStorage.setItem(LAST_ACTIVE_TAB_STORAGE_KEY, tab);
  } catch {
    // Ignore storage quota or restricted-context failures
  }
}

function readLastActiveTab(): NavTab | null {
  try {
    const stored = window.localStorage.getItem(LAST_ACTIVE_TAB_STORAGE_KEY);
    return isValidNavTab(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function resolveStartupTab(startupTab: string | undefined | null): NavTab | null {
  if (!startupTab) return null;
  if (startupTab === "last") {
    return readLastActiveTab();
  }
  return isValidNavTab(startupTab) ? startupTab : null;
}

export interface NavSnapshot {
  activeTab: NavTab;
  discoverSubTab: DiscoverSubTab;
  selectedAnimeId: number | null;
  selectedMangaId: number | null;
  previewCatalogAnime: CatalogAnime | null;
  previewCatalogManga: CatalogManga | null;
}

function captureNavSnapshot(state: AppStoreState): NavSnapshot {
  return {
    activeTab: state.activeTab,
    discoverSubTab: state.discoverSubTab,
    selectedAnimeId: state.selectedAnimeId,
    selectedMangaId: state.selectedMangaId,
    previewCatalogAnime: state.previewCatalogAnime,
    previewCatalogManga: state.previewCatalogManga,
  };
}

function navSnapshotsEqual(a: NavSnapshot, b: NavSnapshot): boolean {
  return (
    a.activeTab === b.activeTab &&
    a.discoverSubTab === b.discoverSubTab &&
    a.selectedAnimeId === b.selectedAnimeId &&
    a.selectedMangaId === b.selectedMangaId &&
    a.previewCatalogAnime?.serviceId === b.previewCatalogAnime?.serviceId &&
    a.previewCatalogManga?.serviceId === b.previewCatalogManga?.serviceId
  );
}

export function formatSyncSummaryDescription(summary: SyncSummary): string {
  const base = `${summary.pulledEntries} entries synced (${summary.pushedOps} pushed)`;
  const changes = summary.changes ?? [];
  if (changes.length === 0) {
    return base;
  }
  const preview = changes.slice(0, 2).join(" · ");
  const extra = changes.length > 2 ? ` (+${changes.length - 2} more)` : "";
  return `${base} — ${preview}${extra}`;
}

export interface TorrentSearchCache {
  query: string;
  category: string;
  filter: string;
  sortBy: "size" | "seeders" | "leechers" | "downloads" | "id";
  order: "asc" | "desc";
  fansubFilter: string;
  resolutionFilter: string;
  sourceFilter?: string;
  tagFilters?: Array<"hevc" | "dualAudio" | "batch">;
  page: number;
  totalPages: number;
  hasNextPage: boolean;
  results: TorrentItem[];
  baseFansubOptions: Array<{ value: string; label: string; count: number }>;
  baseResolutionOptions: Array<{ value: string; label: string; count: number }>;
  cachedAt: number;
}

let toastSeq = 0;

function formatError(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  return "Unexpected error";
}

const AUTH_OR_CLIENT_ERROR_RE =
  /\b(?:400|401|403|404|unauthorized|forbidden|token expired|invalid_grant|invalid token|not signed in|not authenticated|client id)\b/i;

const TRANSIENT_OUTAGE_RE =
  /\b(?:500|502|503|504|5xx|bad gateway|service unavailable|gateway timeout|temporarily unavailable|offline|no internet|network|dns|failed to lookup|name or service not known|connection refused|connection reset|connection aborted|timed out|timeout|error sending request|unreachable|econnrefused|enotfound|etimedout)\b/i;

/**
 * Returns true when a sync error represents a transient connectivity loss or upstream 5xx outage
 * rather than an authentication or client configuration failure.
 */
export function isTransientOutageError(
  message: string | null | undefined,
  browserOffline = false,
): boolean {
  if (browserOffline) return true;
  if (!message || !message.trim()) return false;
  if (AUTH_OR_CLIENT_ERROR_RE.test(message)) return false;
  return TRANSIENT_OUTAGE_RE.test(message);
}

export interface AppStoreState {
  activeTab: NavTab;
  discoverSubTab: DiscoverSubTab;
  sidebarCollapsed: boolean;
  globalSearch: string;
  animeList: AnimeEntry[];
  isLoadingAnimeList: boolean;
  mangaList: MangaEntry[];
  isLoadingMangaList: boolean;
  initialLoadDone: boolean;
  playbackState: PlaybackState | null;
  unmatchedPlayback: UnmatchedPlayback | null;
  syncStatus: SyncStatusPayload;
  pendingSyncCount: number;
  isBrowserOffline: boolean;
  syncErrorNotified: boolean;
  lastNotifiedSyncAt: number | null;
  settings: AppSettings | null;
  authStatus: AuthStatusMap | null;
  selectedAnimeId: number | null;
  selectedMangaId: number | null;
  visibleAnimeIds: number[] | null;
  visibleMangaIds: number[] | null;
  previewCatalogAnime: CatalogAnime | null;
  previewCatalogManga: CatalogManga | null;
  navBackStack: NavSnapshot[];
  navForwardStack: NavSnapshot[];
  pendingNyaaQuery: string | null;
  pendingNyaaCategory: string | null;
  pendingTorrentsView: "search" | "downloads" | null;
  qbitDownloads: QBitTorrentInfo[];
  torrentCache: TorrentSearchCache | null;
  updateInfo: UpdateCheckResult | null;
  updateBannerVisible: boolean;
  lastScanReport: ScanReport | null;
  hoveredDropAnimeId: number | null;
  toasts: ToastItem[];

  setActiveTab: (tab: NavTab) => void;
  setDiscoverSubTab: (subTab: DiscoverSubTab) => void;
  openDiscover: (subTab: DiscoverSubTab) => void;
  toggleSidebar: () => void;
  setGlobalSearch: (query: string) => void;
  upsertAnimeEntry: (entry: AnimeEntry) => void;
  removeAnimeEntry: (animeId: number) => void;
  upsertMangaEntry: (entry: MangaEntry) => void;
  removeMangaEntry: (mangaId: number) => void;
  setPlaybackState: (state: PlaybackState | null) => void;
  setUnmatchedPlayback: (state: UnmatchedPlayback | null) => void;
  setSyncStatus: (status: SyncStatusPayload) => void;
  setPendingSyncCount: (count: number) => void;
  setBrowserOffline: (offline: boolean) => void;
  notifySyncError: (message: string, options?: { quietOutage?: boolean }) => void;
  notifySyncComplete: (summary: SyncSummary, onlyIfNotable?: boolean) => void;
  setSettings: (settings: AppSettings | null) => void;
  setAuthStatus: (authStatus: AuthStatusMap | null) => void;
  setSelectedAnimeId: (animeId: number | null) => void;
  setSelectedMangaId: (mangaId: number | null) => void;
  setVisibleAnimeIds: (ids: number[] | null) => void;
  setVisibleMangaIds: (ids: number[] | null) => void;
  setPreviewCatalogAnime: (item: CatalogAnime | null) => void;
  setPreviewCatalogManga: (item: CatalogManga | null) => void;
  navigateBack: () => boolean;
  navigateForward: () => boolean;
  setPendingNyaaQuery: (query: string | null) => void;
  setPendingNyaaCategory: (category: string | null) => void;
  setPendingTorrentsView: (view: "search" | "downloads" | null) => void;
  setQbitDownloads: (downloads: QBitTorrentInfo[]) => void;
  setTorrentCache: (cache: TorrentSearchCache | null) => void;
  setUpdateInfo: (info: UpdateCheckResult | null, showBanner?: boolean) => void;
  dismissUpdateBanner: () => void;
  openTorrentsSearch: (query: string, category?: string | null) => void;
  openTorrentsDownloads: () => void;
  setLastScanReport: (report: ScanReport | null) => void;
  setHoveredDropAnimeId: (animeId: number | null) => void;
  assignAnimeFolderFromDrop: (animeId: number, rawPath: string) => Promise<void>;
  addToast: (toast: Omit<ToastItem, "id"> & { id?: string }) => string;
  dismissToast: (id: string) => void;
  clearToasts: () => void;

  loadInitialData: () => Promise<void>;
  refreshAnimeList: () => Promise<void>;
  refreshMangaList: () => Promise<void>;
  refreshAuthStatus: () => Promise<void>;
  refreshPendingSyncCount: () => Promise<void>;
  triggerSync: (options?: { quiet?: boolean }) => Promise<void>;
  updateAnimeProgress: (animeId: number, patch: AnimePatch) => Promise<AnimeEntry>;
  updateMangaProgress: (mangaId: number, patch: MangaPatch) => Promise<MangaEntry>;
  checkSequelNudge: (completedEntry: AnimeEntry) => Promise<void>;
  checkMangaSequelNudge: (completedEntry: MangaEntry) => Promise<void>;
}

export const useAppStore = create<AppStoreState>((set, get) => ({
  activeTab: "currentlyWatching",
  discoverSubTab: "search",
  sidebarCollapsed: false,
  globalSearch: "",
  animeList: [],
  isLoadingAnimeList: false,
  mangaList: [],
  isLoadingMangaList: false,
  initialLoadDone: false,
  playbackState: null,
  unmatchedPlayback: null,
  syncStatus: {
    state: "idle",
    service: "myAnimeList",
    message: null,
    lastSyncAt: null,
    summary: null,
  },
  pendingSyncCount: 0,
  isBrowserOffline:
    typeof navigator !== "undefined" && navigator.onLine === false,
  syncErrorNotified: false,
  lastNotifiedSyncAt: null,
  settings: null,
  authStatus: null,
  selectedAnimeId: null,
  selectedMangaId: null,
  visibleAnimeIds: null,
  visibleMangaIds: null,
  previewCatalogAnime: null,
  previewCatalogManga: null,
  navBackStack: [],
  navForwardStack: [],
  pendingNyaaQuery: null,
  pendingNyaaCategory: null,
  pendingTorrentsView: null,
  qbitDownloads: [],
  torrentCache: null,
  updateInfo: null,
  updateBannerVisible: false,
  lastScanReport: null,
  hoveredDropAnimeId: null,
  toasts: [],

  setActiveTab: (activeTab) =>
    set((state) => {
      const prev = captureNavSnapshot(state);
      const next: NavSnapshot = { ...prev, activeTab };
      if (navSnapshotsEqual(prev, next)) return state;
      persistLastActiveTab(activeTab);
      return {
        activeTab,
        navBackStack: [...state.navBackStack, prev].slice(-MAX_NAV_HISTORY),
        navForwardStack: [],
      };
    }),
  setDiscoverSubTab: (discoverSubTab) =>
    set((state) => {
      const prev = captureNavSnapshot(state);
      const next: NavSnapshot = { ...prev, discoverSubTab };
      if (navSnapshotsEqual(prev, next)) return state;
      return {
        discoverSubTab,
        navBackStack: [...state.navBackStack, prev].slice(-MAX_NAV_HISTORY),
        navForwardStack: [],
      };
    }),
  openDiscover: (discoverSubTab) =>
    set((state) => {
      const prev = captureNavSnapshot(state);
      const next: NavSnapshot = { ...prev, activeTab: "discover", discoverSubTab };
      if (navSnapshotsEqual(prev, next)) return state;
      persistLastActiveTab("discover");
      return {
        activeTab: "discover",
        discoverSubTab,
        navBackStack: [...state.navBackStack, prev].slice(-MAX_NAV_HISTORY),
        navForwardStack: [],
      };
    }),
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setGlobalSearch: (globalSearch) => set({ globalSearch }),
  upsertAnimeEntry: (entry) =>
    set((state) => {
      const idx = state.animeList.findIndex((item) => item.id === entry.id);
      if (idx === -1) {
        return { animeList: [entry, ...state.animeList] };
      }
      const next = [...state.animeList];
      next[idx] = entry;
      return { animeList: next };
    }),
  removeAnimeEntry: (animeId) =>
    set((state) => ({
      animeList: state.animeList.filter((item) => item.id !== animeId),
      selectedAnimeId: state.selectedAnimeId === animeId ? null : state.selectedAnimeId,
    })),
  upsertMangaEntry: (entry) =>
    set((state) => {
      const idx = state.mangaList.findIndex((item) => item.id === entry.id);
      if (idx === -1) {
        return { mangaList: [entry, ...state.mangaList] };
      }
      const next = [...state.mangaList];
      next[idx] = entry;
      return { mangaList: next };
    }),
  removeMangaEntry: (mangaId) =>
    set((state) => ({
      mangaList: state.mangaList.filter((item) => item.id !== mangaId),
      selectedMangaId: state.selectedMangaId === mangaId ? null : state.selectedMangaId,
    })),
  setPlaybackState: (playbackState) => set({ playbackState }),
  setUnmatchedPlayback: (unmatchedPlayback) => set({ unmatchedPlayback }),
  setSyncStatus: (syncStatus) =>
    set((state) => ({
      syncStatus,
      syncErrorNotified:
        syncStatus.state === "error" ? state.syncErrorNotified : false,
    })),
  setPendingSyncCount: (count) =>
    set({
      pendingSyncCount:
        typeof count === "number" && Number.isFinite(count)
          ? Math.max(0, Math.floor(count))
          : 0,
    }),
  setBrowserOffline: (isBrowserOffline) => set({ isBrowserOffline }),
  notifySyncError: (message, options) => {
    if (get().syncErrorNotified) return;
    set({ syncErrorNotified: true });
    if (options?.quietOutage && isTransientOutageError(message, get().isBrowserOffline)) {
      return;
    }
    get().addToast({
      title: "Sync error",
      description: message,
      variant: "error",
    });
  },
  notifySyncComplete: (summary, onlyIfNotable = false) => {
    if (summary.skipped) return;
    const state = get();
    if (state.lastNotifiedSyncAt === summary.syncedAt) return;
    const hasNotableChanges = (summary.changes?.length ?? 0) > 0;
    if (onlyIfNotable && !hasNotableChanges) return;
    set({ lastNotifiedSyncAt: summary.syncedAt });
    state.addToast({
      title: "Sync complete",
      description: formatSyncSummaryDescription(summary),
      variant: "success",
      durationMs: hasNotableChanges ? 7500 : 5000,
    });
  },
  setSettings: (settings) =>
    set((state) => ({
      settings,
      syncStatus: settings
        ? { ...state.syncStatus, service: settings.activeService }
        : state.syncStatus,
      pendingSyncCount:
        settings?.activeService === "localOnly" ? 0 : state.pendingSyncCount,
    })),
  setAuthStatus: (authStatus) => set({ authStatus }),
  setSelectedAnimeId: (selectedAnimeId) =>
    set((state) => {
      const prev = captureNavSnapshot(state);
      const next: NavSnapshot = { ...prev, selectedAnimeId };
      if (navSnapshotsEqual(prev, next)) return state;
      return {
        selectedAnimeId,
        navBackStack: [...state.navBackStack, prev].slice(-MAX_NAV_HISTORY),
        navForwardStack: [],
      };
    }),
  setSelectedMangaId: (selectedMangaId) =>
    set((state) => {
      const prev = captureNavSnapshot(state);
      const next: NavSnapshot = { ...prev, selectedMangaId };
      if (navSnapshotsEqual(prev, next)) return state;
      return {
        selectedMangaId,
        navBackStack: [...state.navBackStack, prev].slice(-MAX_NAV_HISTORY),
        navForwardStack: [],
      };
    }),
  setVisibleAnimeIds: (visibleAnimeIds) =>
    set((state) => {
      if (state.visibleAnimeIds === visibleAnimeIds) return state;
      if (
        state.visibleAnimeIds !== null &&
        visibleAnimeIds !== null &&
        state.visibleAnimeIds.length === visibleAnimeIds.length &&
        state.visibleAnimeIds.every((id, idx) => id === visibleAnimeIds[idx])
      ) {
        return state;
      }
      return { visibleAnimeIds };
    }),
  setVisibleMangaIds: (visibleMangaIds) =>
    set((state) => {
      if (state.visibleMangaIds === visibleMangaIds) return state;
      if (
        state.visibleMangaIds !== null &&
        visibleMangaIds !== null &&
        state.visibleMangaIds.length === visibleMangaIds.length &&
        state.visibleMangaIds.every((id, idx) => id === visibleMangaIds[idx])
      ) {
        return state;
      }
      return { visibleMangaIds };
    }),
  setPreviewCatalogAnime: (previewCatalogAnime) =>
    set((state) => {
      const prev = captureNavSnapshot(state);
      const next: NavSnapshot = { ...prev, previewCatalogAnime, previewCatalogManga: null };
      if (navSnapshotsEqual(prev, next)) return state;
      return {
        previewCatalogAnime,
        previewCatalogManga: null,
        navBackStack: [...state.navBackStack, prev].slice(-MAX_NAV_HISTORY),
        navForwardStack: [],
      };
    }),
  setPreviewCatalogManga: (previewCatalogManga) =>
    set((state) => {
      const prev = captureNavSnapshot(state);
      const next: NavSnapshot = { ...prev, previewCatalogManga, previewCatalogAnime: null };
      if (navSnapshotsEqual(prev, next)) return state;
      return {
        previewCatalogManga,
        previewCatalogAnime: null,
        navBackStack: [...state.navBackStack, prev].slice(-MAX_NAV_HISTORY),
        navForwardStack: [],
      };
    }),
  navigateBack: () => {
    const state = get();
    if (state.navBackStack.length === 0) return false;
    const target = state.navBackStack[state.navBackStack.length - 1];
    const current = captureNavSnapshot(state);
    const validAnimeId =
      target.selectedAnimeId !== null &&
      state.animeList.some((a) => a.id === target.selectedAnimeId)
        ? target.selectedAnimeId
        : null;
    const validMangaId =
      target.selectedMangaId !== null &&
      state.mangaList.some((m) => m.id === target.selectedMangaId)
        ? target.selectedMangaId
        : null;
    set({
      activeTab: target.activeTab,
      discoverSubTab: target.discoverSubTab,
      selectedAnimeId: validAnimeId,
      selectedMangaId: validMangaId,
      previewCatalogAnime: target.previewCatalogAnime,
      previewCatalogManga: target.previewCatalogManga,
      navBackStack: state.navBackStack.slice(0, -1),
      navForwardStack: [...state.navForwardStack, current].slice(-MAX_NAV_HISTORY),
    });
    return true;
  },
  navigateForward: () => {
    const state = get();
    if (state.navForwardStack.length === 0) return false;
    const target = state.navForwardStack[state.navForwardStack.length - 1];
    const current = captureNavSnapshot(state);
    const validAnimeId =
      target.selectedAnimeId !== null &&
      state.animeList.some((a) => a.id === target.selectedAnimeId)
        ? target.selectedAnimeId
        : null;
    const validMangaId =
      target.selectedMangaId !== null &&
      state.mangaList.some((m) => m.id === target.selectedMangaId)
        ? target.selectedMangaId
        : null;
    set({
      activeTab: target.activeTab,
      discoverSubTab: target.discoverSubTab,
      selectedAnimeId: validAnimeId,
      selectedMangaId: validMangaId,
      previewCatalogAnime: target.previewCatalogAnime,
      previewCatalogManga: target.previewCatalogManga,
      navForwardStack: state.navForwardStack.slice(0, -1),
      navBackStack: [...state.navBackStack, current].slice(-MAX_NAV_HISTORY),
    });
    return true;
  },
  setPendingNyaaQuery: (pendingNyaaQuery) => set({ pendingNyaaQuery }),
  setPendingNyaaCategory: (pendingNyaaCategory) => set({ pendingNyaaCategory }),
  setPendingTorrentsView: (pendingTorrentsView) => set({ pendingTorrentsView }),
  setQbitDownloads: (qbitDownloads) => set({ qbitDownloads }),
  setTorrentCache: (torrentCache) => set({ torrentCache }),
  setUpdateInfo: (updateInfo, showBanner) =>
    set((state) => ({
      updateInfo,
      updateBannerVisible:
        !updateInfo?.updateAvailable
          ? false
          : showBanner !== undefined
            ? showBanner
            : state.updateBannerVisible,
    })),
  dismissUpdateBanner: () => set({ updateBannerVisible: false }),
  openTorrentsSearch: (query, category = null) =>
    set((state) => {
      const sanitizedQuery =
        category === "3_1" ? query.trim() : sanitizeAnimeNyaaQuery(query);
      const prev = captureNavSnapshot(state);
      const next: NavSnapshot = {
        ...prev,
        activeTab: "torrents",
        selectedAnimeId: null,
        selectedMangaId: null,
        previewCatalogAnime: null,
        previewCatalogManga: null,
      };
      const pushHistory = !navSnapshotsEqual(prev, next);
      return {
        pendingNyaaQuery: sanitizedQuery,
        pendingNyaaCategory: category,
        activeTab: "torrents",
        selectedAnimeId: null,
        selectedMangaId: null,
        previewCatalogAnime: null,
        previewCatalogManga: null,
        ...(pushHistory
          ? {
              navBackStack: [...state.navBackStack, prev].slice(-MAX_NAV_HISTORY),
              navForwardStack: [],
            }
          : {}),
      };
    }),
  openTorrentsDownloads: () =>
    set((state) => {
      const prev = captureNavSnapshot(state);
      const next: NavSnapshot = { ...prev, activeTab: "torrents" };
      const pushHistory = !navSnapshotsEqual(prev, next);
      return {
        pendingTorrentsView: "downloads",
        activeTab: "torrents",
        ...(pushHistory
          ? {
              navBackStack: [...state.navBackStack, prev].slice(-MAX_NAV_HISTORY),
              navForwardStack: [],
            }
          : {}),
      };
    }),
  setLastScanReport: (lastScanReport) => set({ lastScanReport }),
  setHoveredDropAnimeId: (hoveredDropAnimeId) =>
    set((state) =>
      state.hoveredDropAnimeId === hoveredDropAnimeId ? state : { hoveredDropAnimeId },
    ),

  assignAnimeFolderFromDrop: async (animeId, rawPath) => {
    const folderPath = normalizeDroppedFolderPath(rawPath);
    if (!folderPath) return;

    const entryTitle =
      get().animeList.find((a) => a.id === animeId)?.title ?? `Anime #${animeId}`;
    try {
      let existingAliases: string[] = [];
      try {
        const detail = await tauriApi.getAnimeDetail(animeId);
        existingAliases = detail?.override?.customAliases ?? [];
      } catch {
        // Proceed with empty aliases if detail fetch fails
      }

      await tauriApi.setAnimeOverride({
        animeId,
        assignedFolder: folderPath,
        customAliases: existingAliases,
      });
      await get().refreshAnimeList();
      get().addToast({
        title: `Assigned folder to ${entryTitle}`,
        description: `${folderPath} — library rescanned`,
        variant: "success",
      });
    } catch (err) {
      get().addToast({
        title: `Failed to assign folder to ${entryTitle}`,
        description: formatError(err),
        variant: "error",
      });
    }
  },

  addToast: (toast) => {
    const id = toast.id ?? `toast-${++toastSeq}`;
    set((state) => ({
      toasts: [...state.toasts, { ...toast, id }],
    }));
    return id;
  },

  dismissToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    })),

  clearToasts: () => set({ toasts: [] }),

  loadInitialData: async () => {
    set({ isLoadingAnimeList: true, isLoadingMangaList: true });
    const [settingsRes, listRes, mangaRes, authRes, playbackRes, unmatchedRes, pendingRes] =
      await Promise.allSettled([
        tauriApi.getSettings(),
        tauriApi.getAnimeList(),
        tauriApi.getMangaList(),
        tauriApi.getAuthStatus(),
        tauriApi.getPlaybackState(),
        tauriApi.getUnmatchedPlayback(),
        tauriApi.getPendingSyncCount(),
      ]);

    set((state) => {
      const nextSettings =
        settingsRes.status === "fulfilled" ? settingsRes.value : state.settings;
      const nextManga =
        mangaRes.status === "fulfilled" && Array.isArray(mangaRes.value)
          ? mangaRes.value
          : state.mangaList;
      const nextPending =
        pendingRes.status === "fulfilled" &&
        typeof pendingRes.value === "number" &&
        Number.isFinite(pendingRes.value)
          ? Math.max(0, Math.floor(pendingRes.value))
          : state.pendingSyncCount;
      const shouldApplyStartupTab =
        !state.initialLoadDone && state.navBackStack.length === 0;
      const startupTabTarget = shouldApplyStartupTab
        ? resolveStartupTab(nextSettings?.startupTab)
        : null;
      return {
        activeTab: startupTabTarget ?? state.activeTab,
        settings: nextSettings,
        animeList: listRes.status === "fulfilled" ? listRes.value : state.animeList,
        mangaList: nextManga,
        authStatus: authRes.status === "fulfilled" ? authRes.value : state.authStatus,
        playbackState:
          playbackRes.status === "fulfilled" ? playbackRes.value : state.playbackState,
        unmatchedPlayback:
          unmatchedRes.status === "fulfilled" ? unmatchedRes.value : state.unmatchedPlayback,
        syncStatus: nextSettings
          ? { ...state.syncStatus, service: nextSettings.activeService }
          : state.syncStatus,
        pendingSyncCount:
          nextSettings?.activeService === "localOnly" ? 0 : nextPending,
        isLoadingAnimeList: false,
        isLoadingMangaList: false,
        initialLoadDone: true,
      };
    });
  },

  refreshAnimeList: async () => {
    set({ isLoadingAnimeList: true });
    try {
      const animeList = await tauriApi.getAnimeList();
      set({ animeList, isLoadingAnimeList: false });
    } catch (err) {
      set({ isLoadingAnimeList: false });
      get().addToast({
        title: "Failed to load anime list",
        description: formatError(err),
        variant: "error",
      });
    }
  },

  refreshMangaList: async () => {
    set({ isLoadingMangaList: true });
    try {
      const mangaList = await tauriApi.getMangaList();
      set({ mangaList: Array.isArray(mangaList) ? mangaList : [], isLoadingMangaList: false });
    } catch (err) {
      set({ isLoadingMangaList: false });
      get().addToast({
        title: "Failed to load manga list",
        description: formatError(err),
        variant: "error",
      });
    }
  },

  refreshAuthStatus: async () => {
    try {
      const authStatus = await tauriApi.getAuthStatus();
      set({ authStatus });
    } catch {
      // Ignore silent refresh failures in browser preview
    }
  },

  refreshPendingSyncCount: async () => {
    try {
      const count = await tauriApi.getPendingSyncCount();
      if (typeof count === "number" && Number.isFinite(count)) {
        set({ pendingSyncCount: Math.max(0, Math.floor(count)) });
      }
    } catch {
      // Ignore silent refresh failures in browser preview
    }
  },

  triggerSync: async (options) => {
    const quiet = Boolean(options?.quiet);
    const { syncStatus, settings } = get();
    if (syncStatus.state === "syncing") {
      return;
    }

    const activeService = settings?.activeService ?? syncStatus.service;
    set({
      syncStatus: {
        ...syncStatus,
        state: "syncing",
        service: activeService,
        message: null,
      },
      syncErrorNotified: false,
    });

    try {
      const summary = await tauriApi.syncNow();
      set({
        syncStatus: {
          state: "idle",
          service: summary.service,
          message: null,
          lastSyncAt: summary.syncedAt,
          summary,
        },
        syncErrorNotified: false,
      });
      if (summary.skipped) {
        if (!quiet) {
          get().addToast({
            title: "Local Only mode active",
            description: "Remote sync is skipped when using Local Only.",
            variant: "info",
          });
        }
      } else {
        await Promise.all([
          get().refreshAnimeList(),
          get().refreshMangaList(),
          get().refreshPendingSyncCount(),
        ]);
        get().notifySyncComplete(summary, quiet);
      }
    } catch (err) {
      const message = formatError(err);
      set((state) => ({
        syncStatus: {
          ...state.syncStatus,
          state: "error",
          message,
        },
      }));
      void get().refreshPendingSyncCount();
      if (!quiet) {
        get().notifySyncError(message);
      } else {
        set({ syncErrorNotified: true });
      }
    }
  },

  updateAnimeProgress: async (animeId, patch) => {
    const prevStatus = get().animeList.find((a) => a.id === animeId)?.status ?? null;
    const updated = await tauriApi.updateAnimeEntry(animeId, patch);
    get().upsertAnimeEntry(updated);
    if (prevStatus !== null && prevStatus !== "completed" && updated.status === "completed") {
      void get().checkSequelNudge(updated);
    }
    return updated;
  },

  updateMangaProgress: async (mangaId, patch) => {
    const prevStatus = get().mangaList.find((m) => m.id === mangaId)?.status ?? null;
    const updated = await tauriApi.updateMangaEntry(mangaId, patch);
    get().upsertMangaEntry(updated);
    if (prevStatus !== null && prevStatus !== "completed" && updated.status === "completed") {
      void get().checkMangaSequelNudge(updated);
    }
    return updated;
  },

  checkSequelNudge: async (completedEntry) => {
    if (!completedEntry.malId) return;
    try {
      const related = await tauriApi.getRelatedTitles("anime", completedEntry.malId);
      if (!Array.isArray(related) || related.length === 0) return;

      const sequel = related.find(
        (item) =>
          item.mediaType.toLowerCase() === "anime" &&
          item.relation.trim().toLowerCase() === "sequel",
      );
      if (!sequel) return;

      const state = get();
      const existing = state.animeList.find(
        (entry) =>
          entry.malId === sequel.malId || entry.serviceId === String(sequel.malId),
      );
      if (existing && (existing.status === "watching" || existing.status === "completed")) {
        return;
      }

      const toastId = `sequel-nudge-${completedEntry.id}-${sequel.malId}`;
      if (state.toasts.some((t) => t.id === toastId)) {
        return;
      }

      if (existing) {
        state.addToast({
          id: toastId,
          title: `Sequel available: ${sequel.title}`,
          description: `You finished ${completedEntry.title}. Move its sequel to Currently Watching?`,
          variant: "info",
          durationMs: 10000,
          action: {
            label: "Start Watching",
            onClick: async () => {
              try {
                await get().updateAnimeProgress(existing.id, { status: "watching" });
                get().addToast({
                  title: `Started ${existing.title}`,
                  description: "Moved to Currently Watching",
                  variant: "success",
                });
              } catch (err) {
                get().addToast({
                  title: `Failed to update ${existing.title}`,
                  description: formatError(err),
                  variant: "error",
                });
              }
            },
          },
        });
        return;
      }

      const activeService = state.settings?.activeService ?? state.syncStatus.service;
      const catalogSequel: CatalogAnime = {
        service: activeService,
        serviceId: String(sequel.malId),
        malId: sequel.malId,
        title: sequel.title,
        titleEnglish: null,
        synopsis: null,
        episodesTotal: null,
        score: null,
        genres: [],
        studio: null,
        season: null,
        seasonYear: null,
        coverUrl: sequel.coverUrl ?? null,
        bannerUrl: null,
        airingStatus: null,
        startDate: null,
        endDate: null,
      };

      const addSequelAs = async (targetStatus: "watching" | "planToWatch") => {
        try {
          const saved = await tauriApi.addAnimeToList(catalogSequel, targetStatus);
          get().upsertAnimeEntry(saved);
          get().addToast({
            title: `Added ${saved.title}`,
            description:
              targetStatus === "watching"
                ? "Added to Currently Watching"
                : "Added to Plan to Watch",
            variant: "success",
          });
        } catch (err) {
          get().addToast({
            title: `Failed to add ${sequel.title}`,
            description: formatError(err),
            variant: "error",
          });
        }
      };

      state.addToast({
        id: toastId,
        title: `Sequel available: ${sequel.title}`,
        description: `Finished ${completedEntry.title}. Add its sequel to your list?`,
        variant: "info",
        durationMs: 10000,
        action: {
          label: "Add to Watching",
          onClick: () => addSequelAs("watching"),
        },
        secondaryAction: {
          label: "Plan to Watch",
          onClick: () => addSequelAs("planToWatch"),
        },
      });
    } catch {
      // Silently ignore related-title fetch errors when offline or rate-limited
    }
  },

  checkMangaSequelNudge: async (completedEntry) => {
    if (!completedEntry.malId) return;
    try {
      const related = await tauriApi.getRelatedTitles("manga", completedEntry.malId);
      if (!Array.isArray(related) || related.length === 0) return;

      const sequel = related.find(
        (item) =>
          item.mediaType.toLowerCase() === "manga" &&
          item.relation.trim().toLowerCase() === "sequel",
      );
      if (!sequel) return;

      const state = get();
      const existing = state.mangaList.find(
        (entry) =>
          entry.malId === sequel.malId || entry.serviceId === String(sequel.malId),
      );
      if (existing && (existing.status === "reading" || existing.status === "completed")) {
        return;
      }

      const toastId = `manga-sequel-nudge-${completedEntry.id}-${sequel.malId}`;
      if (state.toasts.some((t) => t.id === toastId)) {
        return;
      }

      if (existing) {
        state.addToast({
          id: toastId,
          title: `Sequel available: ${sequel.title}`,
          description: `You finished ${completedEntry.title}. Move its sequel to Currently Reading?`,
          variant: "info",
          durationMs: 10000,
          action: {
            label: "Start Reading",
            onClick: async () => {
              try {
                await get().updateMangaProgress(existing.id, { status: "reading" });
                get().addToast({
                  title: `Started ${existing.title}`,
                  description: "Moved to Currently Reading",
                  variant: "success",
                });
              } catch (err) {
                get().addToast({
                  title: `Failed to update ${existing.title}`,
                  description: formatError(err),
                  variant: "error",
                });
              }
            },
          },
        });
        return;
      }

      const activeService = state.settings?.activeService ?? state.syncStatus.service;
      const catalogSequel: CatalogManga = {
        service: activeService,
        serviceId: String(sequel.malId),
        malId: sequel.malId,
        title: sequel.title,
        titleEnglish: null,
        synopsis: null,
        chaptersTotal: null,
        volumesTotal: null,
        score: null,
        genres: [],
        authors: [],
        mediaType: sequel.format ?? null,
        publishingStatus: null,
        startDate: null,
        endDate: null,
        coverUrl: sequel.coverUrl ?? null,
      };

      const addSequelAs = async (targetStatus: "reading" | "planToRead") => {
        try {
          const saved = await tauriApi.addMangaToList(catalogSequel, targetStatus);
          get().upsertMangaEntry(saved);
          get().addToast({
            title: `Added ${saved.title}`,
            description:
              targetStatus === "reading"
                ? "Added to Currently Reading"
                : "Added to Plan to Read",
            variant: "success",
          });
        } catch (err) {
          get().addToast({
            title: `Failed to add ${sequel.title}`,
            description: formatError(err),
            variant: "error",
          });
        }
      };

      state.addToast({
        id: toastId,
        title: `Sequel available: ${sequel.title}`,
        description: `Finished ${completedEntry.title}. Add its sequel to your list?`,
        variant: "info",
        durationMs: 10000,
        action: {
          label: "Add to Reading",
          onClick: () => addSequelAs("reading"),
        },
        secondaryAction: {
          label: "Plan to Read",
          onClick: () => addSequelAs("planToRead"),
        },
      });
    } catch {
      // Silently ignore related-title fetch errors when offline or rate-limited
    }
  },
}));
