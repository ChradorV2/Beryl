import { create } from "zustand";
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
  ToastItem,
  TorrentItem,
  UpdateCheckResult,
} from "../lib/types";

export const TORRENT_CACHE_TTL_MS = 5 * 60 * 1000;
export const UPDATE_BANNER_TTL_MS = 3 * 60 * 1000;

export interface TorrentSearchCache {
  query: string;
  category: string;
  filter: string;
  sortBy: "size" | "seeders" | "leechers" | "downloads" | "id";
  order: "asc" | "desc";
  fansubFilter: string;
  resolutionFilter: string;
  sourceFilter?: string;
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
  syncStatus: SyncStatusPayload;
  syncErrorNotified: boolean;
  settings: AppSettings | null;
  authStatus: AuthStatusMap | null;
  selectedAnimeId: number | null;
  selectedMangaId: number | null;
  previewCatalogAnime: CatalogAnime | null;
  previewCatalogManga: CatalogManga | null;
  pendingNyaaQuery: string | null;
  pendingTorrentsView: "search" | "downloads" | null;
  qbitDownloads: QBitTorrentInfo[];
  torrentCache: TorrentSearchCache | null;
  updateInfo: UpdateCheckResult | null;
  updateBannerVisible: boolean;
  lastScanReport: ScanReport | null;
  toasts: ToastItem[];

  setActiveTab: (tab: NavTab) => void;
  setDiscoverSubTab: (subTab: DiscoverSubTab) => void;
  openDiscover: (subTab: DiscoverSubTab) => void;
  toggleSidebar: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setGlobalSearch: (query: string) => void;
  setAnimeList: (entries: AnimeEntry[]) => void;
  upsertAnimeEntry: (entry: AnimeEntry) => void;
  removeAnimeEntry: (animeId: number) => void;
  setMangaList: (entries: MangaEntry[]) => void;
  upsertMangaEntry: (entry: MangaEntry) => void;
  removeMangaEntry: (mangaId: number) => void;
  setPlaybackState: (state: PlaybackState | null) => void;
  setSyncStatus: (status: SyncStatusPayload) => void;
  notifySyncError: (message: string) => void;
  setSettings: (settings: AppSettings | null) => void;
  setAuthStatus: (authStatus: AuthStatusMap | null) => void;
  setSelectedAnimeId: (animeId: number | null) => void;
  setSelectedMangaId: (mangaId: number | null) => void;
  setPreviewCatalogAnime: (item: CatalogAnime | null) => void;
  setPreviewCatalogManga: (item: CatalogManga | null) => void;
  setPendingNyaaQuery: (query: string | null) => void;
  setPendingTorrentsView: (view: "search" | "downloads" | null) => void;
  setQbitDownloads: (downloads: QBitTorrentInfo[]) => void;
  setTorrentCache: (cache: TorrentSearchCache | null) => void;
  setUpdateInfo: (info: UpdateCheckResult | null, showBanner?: boolean) => void;
  dismissUpdateBanner: () => void;
  openTorrentsSearch: (query: string) => void;
  openTorrentsDownloads: () => void;
  setLastScanReport: (report: ScanReport | null) => void;
  addToast: (toast: Omit<ToastItem, "id"> & { id?: string }) => string;
  dismissToast: (id: string) => void;
  clearToasts: () => void;

  loadInitialData: () => Promise<void>;
  refreshAnimeList: () => Promise<void>;
  refreshMangaList: () => Promise<void>;
  refreshAuthStatus: () => Promise<void>;
  triggerSync: () => Promise<void>;
  updateAnimeProgress: (animeId: number, patch: AnimePatch) => Promise<AnimeEntry>;
  updateMangaProgress: (mangaId: number, patch: MangaPatch) => Promise<MangaEntry>;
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
  syncStatus: {
    state: "idle",
    service: "myAnimeList",
    message: null,
    lastSyncAt: null,
    summary: null,
  },
  syncErrorNotified: false,
  settings: null,
  authStatus: null,
  selectedAnimeId: null,
  selectedMangaId: null,
  previewCatalogAnime: null,
  previewCatalogManga: null,
  pendingNyaaQuery: null,
  pendingTorrentsView: null,
  qbitDownloads: [],
  torrentCache: null,
  updateInfo: null,
  updateBannerVisible: false,
  lastScanReport: null,
  toasts: [],

  setActiveTab: (activeTab) => set({ activeTab }),
  setDiscoverSubTab: (discoverSubTab) => set({ discoverSubTab }),
  openDiscover: (discoverSubTab) => set({ activeTab: "discover", discoverSubTab }),
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  setGlobalSearch: (globalSearch) => set({ globalSearch }),
  setAnimeList: (animeList) => set({ animeList }),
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
  setMangaList: (mangaList) => set({ mangaList }),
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
  setSyncStatus: (syncStatus) =>
    set((state) => ({
      syncStatus,
      syncErrorNotified:
        syncStatus.state === "error" ? state.syncErrorNotified : false,
    })),
  notifySyncError: (message) => {
    if (get().syncErrorNotified) return;
    set({ syncErrorNotified: true });
    get().addToast({
      title: "Sync error",
      description: message,
      variant: "error",
    });
  },
  setSettings: (settings) =>
    set((state) => ({
      settings,
      syncStatus: settings
        ? { ...state.syncStatus, service: settings.activeService }
        : state.syncStatus,
    })),
  setAuthStatus: (authStatus) => set({ authStatus }),
  setSelectedAnimeId: (selectedAnimeId) => set({ selectedAnimeId }),
  setSelectedMangaId: (selectedMangaId) => set({ selectedMangaId }),
  setPreviewCatalogAnime: (previewCatalogAnime) =>
    set({ previewCatalogAnime, previewCatalogManga: null }),
  setPreviewCatalogManga: (previewCatalogManga) =>
    set({ previewCatalogManga, previewCatalogAnime: null }),
  setPendingNyaaQuery: (pendingNyaaQuery) => set({ pendingNyaaQuery }),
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
  openTorrentsSearch: (query) =>
    set({
      pendingNyaaQuery: query,
      activeTab: "torrents",
    }),
  openTorrentsDownloads: () =>
    set({
      pendingTorrentsView: "downloads",
      activeTab: "torrents",
    }),
  setLastScanReport: (lastScanReport) => set({ lastScanReport }),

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
    const [settingsRes, listRes, mangaRes, authRes, playbackRes] = await Promise.allSettled([
      tauriApi.getSettings(),
      tauriApi.getAnimeList(),
      tauriApi.getMangaList(),
      tauriApi.getAuthStatus(),
      tauriApi.getPlaybackState(),
    ]);

    set((state) => {
      const nextSettings =
        settingsRes.status === "fulfilled" ? settingsRes.value : state.settings;
      const nextManga =
        mangaRes.status === "fulfilled" && Array.isArray(mangaRes.value)
          ? mangaRes.value
          : state.mangaList;
      return {
        settings: nextSettings,
        animeList: listRes.status === "fulfilled" ? listRes.value : state.animeList,
        mangaList: nextManga,
        authStatus: authRes.status === "fulfilled" ? authRes.value : state.authStatus,
        playbackState:
          playbackRes.status === "fulfilled" ? playbackRes.value : state.playbackState,
        syncStatus: nextSettings
          ? { ...state.syncStatus, service: nextSettings.activeService }
          : state.syncStatus,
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

  triggerSync: async () => {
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
        get().addToast({
          title: "Local Only mode active",
          description: "Remote sync is skipped when using Local Only.",
          variant: "info",
        });
      } else {
        await Promise.all([get().refreshAnimeList(), get().refreshMangaList()]);
        get().addToast({
          title: "Sync complete",
          description: `${summary.pulledEntries} entries synced (${summary.pushedOps} pushed)`,
          variant: "success",
        });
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
      get().notifySyncError(message);
    }
  },

  updateAnimeProgress: async (animeId, patch) => {
    const updated = await tauriApi.updateAnimeEntry(animeId, patch);
    get().upsertAnimeEntry(updated);
    return updated;
  },

  updateMangaProgress: async (mangaId, patch) => {
    const updated = await tauriApi.updateMangaEntry(mangaId, patch);
    get().upsertMangaEntry(updated);
    return updated;
  },
}));
