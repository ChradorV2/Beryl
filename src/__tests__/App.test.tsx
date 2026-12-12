import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import type { AnimeEntry, AppSettings, AuthStatusMap, PlaybackState, SyncStatusPayload } from "../lib/types";
import { useAppStore } from "../store/appStore";

const invokeMock = vi.fn();
const eventHandlers = new Map<string, (event: { payload: unknown }) => void>();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((eventName: string, cb: (event: { payload: unknown }) => void) => {
    eventHandlers.set(eventName, cb);
    return Promise.resolve(() => {
      eventHandlers.delete(eventName);
    });
  }),
}));

const BASE_SETTINGS: AppSettings = {
  activeService: "myAnimeList",
  autoSyncOnStartup: true,
  malClientId: null,
  anilistClientId: null,
  libraryFolders: [],
  liveWatchEnabled: true,
  videoExtensions: [".mkv"],
  recognitionEnabled: true,
  recognitionDelaySecs: 120,
  recognitionSilentUpdate: true,
  allowedPlayers: [],
  blockedProcesses: [],
  nyaaBaseUrl: "https://nyaa.si",
  torrentHandoffMode: "system",
  qbittorrentUrl: null,
  qbittorrentUsername: null,
  qbittorrentPassword: null,
  qbittorrentSavePath: null,
  minimizeToTray: true,
  launchOnStartup: false,
};

const BASE_AUTH: AuthStatusMap = {
  myAnimeList: { authenticated: true, username: "Chrador" },
  aniList: { authenticated: false, username: null },
  kitsu: { authenticated: false, username: null },
  localOnly: { authenticated: true, username: null },
};

function makeEntry(overrides: Partial<AnimeEntry> = {}): AnimeEntry {
  return {
    id: 1,
    service: "myAnimeList",
    serviceId: "52991",
    malId: 52991,
    title: "Sousou no Frieren",
    titleEnglish: "Frieren: Beyond Journey's End",
    titleNative: null,
    synonyms: [],
    status: "watching",
    episodesWatched: 5,
    episodesTotal: 6,
    score: 9,
    synopsis: null,
    genres: ["Adventure"],
    studio: "Madhouse",
    season: "fall",
    seasonYear: 2023,
    coverUrl: null,
    bannerUrl: null,
    localEpisodes: [6],
    notes: null,
    updatedAt: 1000,
    ...overrides,
  };
}

function makePlayback(overrides: Partial<PlaybackState> = {}): PlaybackState {
  return {
    animeId: 1,
    animeTitle: "Sousou no Frieren",
    coverUrl: null,
    episode: 6,
    playerName: "MPC-HC",
    rawTitle: "Sousou no Frieren - 06.mkv",
    isPaused: false,
    remainingSecs: 120,
    totalDelaySecs: 120,
    committed: false,
    isRewatch: false,
    ...overrides,
  };
}

function resetStore() {
  useAppStore.setState({
    activeTab: "currentlyWatching",
    sidebarCollapsed: false,
    globalSearch: "",
    animeList: [],
    isLoadingAnimeList: false,
    initialLoadDone: false,
    playbackState: null,
    syncStatus: {
      state: "idle",
      service: "myAnimeList",
      message: null,
      lastSyncAt: null,
      summary: null,
    },
    settings: null,
    authStatus: null,
    selectedAnimeId: null,
    pendingNyaaQuery: null,
    pendingTorrentsView: null,
    qbitDownloads: [],
    updateInfo: null,
    updateBannerVisible: false,
    lastScanReport: null,
    toasts: [],
  });
}

function emitTauriEvent(name: string, payload: unknown) {
  const handler = eventHandlers.get(name);
  if (!handler) {
    throw new Error(`No handler registered for event ${name}`);
  }
  handler({ payload });
}

describe("App shell event handling", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    eventHandlers.clear();
    resetStore();
  });

  it("emits only a single error toast when manual sync fails with both event and IPC rejection", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_settings") return Promise.resolve(BASE_SETTINGS);
      if (cmd === "get_anime_list") return Promise.resolve([]);
      if (cmd === "get_auth_status") return Promise.resolve(BASE_AUTH);
      if (cmd === "get_playback_state") return Promise.resolve(null);
      if (cmd === "sync_now") {
        // Case A: event arrives before IPC rejection
        emitTauriEvent("sync-status-changed", {
          state: "error",
          service: "myAnimeList",
          message: "Token expired",
          lastSyncAt: null,
          summary: null,
        } satisfies SyncStatusPayload);
        return Promise.reject("Token expired");
      }
      return Promise.resolve(null);
    });

    render(<App />);
    await waitFor(() => expect(useAppStore.getState().initialLoadDone).toBe(true));
    await waitFor(() => expect(eventHandlers.has("sync-status-changed")).toBe(true));

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sync Now" }));
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getAllByRole("status")).toHaveLength(1);
    });
    expect(screen.getByText("Token expired")).toBeInTheDocument();

    // Case B: IPC rejects BEFORE sync-status-changed event arrives
    act(() => {
      useAppStore.getState().clearToasts();
    });
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "sync_now") {
        return Promise.reject("Network timeout");
      }
      return Promise.resolve(null);
    });

    await act(async () => {
      await useAppStore.getState().triggerSync();
    });

    act(() => {
      emitTauriEvent("sync-status-changed", {
        state: "error",
        service: "myAnimeList",
        message: "Network timeout",
        lastSyncAt: null,
        summary: null,
      } satisfies SyncStatusPayload);
    });

    await waitFor(() => {
      expect(screen.getAllByRole("status")).toHaveLength(1);
    });
    expect(screen.getByText("Network timeout")).toBeInTheDocument();

    // Case C: Background/tray sync error arrives after a new sync starts
    act(() => {
      useAppStore.getState().clearToasts();
    });
    act(() => {
      emitTauriEvent("sync-status-changed", {
        state: "syncing",
        service: "myAnimeList",
        message: null,
        lastSyncAt: null,
        summary: null,
      } satisfies SyncStatusPayload);
      emitTauriEvent("sync-status-changed", {
        state: "error",
        service: "myAnimeList",
        message: "Tray sync failed",
        lastSyncAt: null,
        summary: null,
      } satisfies SyncStatusPayload);
    });

    await waitFor(() => {
      expect(screen.getAllByRole("status")).toHaveLength(1);
    });
    expect(screen.getByText("Tray sync failed")).toBeInTheDocument();
  });

  it("preserves the pre-commit snapshot for Undo even if anime-list-updated refreshes first", async () => {
    const preCommitEntry = makeEntry({ episodesWatched: 5, status: "watching" });
    const postCommitEntry = makeEntry({ episodesWatched: 6, status: "completed" });
    let currentList = [preCommitEntry];

    invokeMock.mockImplementation((cmd: string, args?: unknown) => {
      if (cmd === "get_settings") return Promise.resolve(BASE_SETTINGS);
      if (cmd === "get_anime_list") return Promise.resolve(currentList);
      if (cmd === "get_auth_status") return Promise.resolve(BASE_AUTH);
      if (cmd === "get_playback_state") return Promise.resolve(null);
      if (cmd === "update_anime_entry") {
        const { animeId, patch } = args as { animeId: number; patch: Partial<AnimeEntry> };
        return Promise.resolve(
          makeEntry({
            id: animeId,
            episodesWatched: patch.episodesWatched ?? 5,
            status: patch.status ?? "watching",
          }),
        );
      }
      return Promise.resolve(null);
    });

    render(<App />);
    await waitFor(() => expect(useAppStore.getState().animeList).toHaveLength(1));
    await waitFor(() => expect(eventHandlers.has("playback-state-changed")).toBe(true));

    // 1. Playback is detected before commit -> snapshots episodesWatched: 5, status: "watching"
    act(() => {
      emitTauriEvent("playback-state-changed", makePlayback({ committed: false, remainingSecs: 120 }));
    });

    // 2. Race: anime-list-updated arrives and refreshes store BEFORE committed: true event
    currentList = [postCommitEntry];
    act(() => {
      emitTauriEvent("anime-list-updated", { service: "myAnimeList", reason: "playback_committed" });
    });

    await waitFor(() => {
      expect(useAppStore.getState().animeList[0]?.episodesWatched).toBe(6);
      expect(useAppStore.getState().animeList[0]?.status).toBe("completed");
    });

    // 3. Now playback-state-changed arrives with committed: true
    act(() => {
      emitTauriEvent(
        "playback-state-changed",
        makePlayback({ committed: true, remainingSecs: 0 }),
      );
    });

    const undoButton = await screen.findByRole("button", { name: "Undo" });
    await act(async () => {
      fireEvent.click(undoButton);
    });

    expect(invokeMock).toHaveBeenCalledWith("update_anime_entry", {
      animeId: 1,
      patch: {
        episodesWatched: 5,
        status: "watching",
      },
    });
  });

  it("falls back to episode - 1 for Undo when no pre-commit snapshot exists", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_settings") return Promise.resolve(BASE_SETTINGS);
      if (cmd === "get_anime_list") return Promise.resolve([]);
      if (cmd === "get_auth_status") return Promise.resolve(BASE_AUTH);
      if (cmd === "get_playback_state") return Promise.resolve(null);
      if (cmd === "update_anime_entry") return Promise.resolve(makeEntry({ episodesWatched: 5 }));
      return Promise.resolve(null);
    });

    render(<App />);
    await waitFor(() => expect(useAppStore.getState().initialLoadDone).toBe(true));
    await waitFor(() => expect(eventHandlers.has("playback-state-changed")).toBe(true));

    act(() => {
      emitTauriEvent(
        "playback-state-changed",
        makePlayback({ episode: 6, committed: true, remainingSecs: 0 }),
      );
    });

    const undoButton = await screen.findByRole("button", { name: "Undo" });
    await act(async () => {
      fireEvent.click(undoButton);
    });

    expect(invokeMock).toHaveBeenCalledWith("update_anime_entry", {
      animeId: 1,
      patch: {
        episodesWatched: 5,
      },
    });
  });

  it("pushes recognition notification respecting enable and mute settings", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_settings") {
        return Promise.resolve({
          ...BASE_SETTINGS,
          recognitionNotifyEnabled: true,
          recognitionNotifyMuted: true,
        });
      }
      if (cmd === "get_anime_list") return Promise.resolve([]);
      if (cmd === "get_manga_list") return Promise.resolve([]);
      if (cmd === "get_auth_status") return Promise.resolve(BASE_AUTH);
      if (cmd === "get_playback_state") return Promise.resolve(null);
      if (cmd === "send_recognition_notification") return Promise.resolve(null);
      return Promise.resolve(null);
    });

    render(<App />);
    await waitFor(() => expect(useAppStore.getState().initialLoadDone).toBe(true));
    await waitFor(() => expect(eventHandlers.has("playback-state-changed")).toBe(true));

    // Newly recognized episode -> triggers native notification (muted: true) + toast
    act(() => {
      emitTauriEvent("playback-state-changed", makePlayback({ episode: 6, remainingSecs: 120 }));
    });

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("send_recognition_notification", {
        title: "Now Watching · Sousou no Frieren",
        body: "Episode 6 recognized in MPC-HC",
        muted: true,
      });
    });
    expect(screen.getByText(/Recognized Sousou no Frieren · Ep 6/i)).toBeInTheDocument();

    // Countdown tick for same episode -> must NOT re-notify
    invokeMock.mockClear();
    act(() => {
      emitTauriEvent("playback-state-changed", makePlayback({ episode: 6, remainingSecs: 115 }));
    });
    expect(invokeMock).not.toHaveBeenCalledWith(
      "send_recognition_notification",
      expect.anything(),
    );

    // Disable notifications -> new episode does NOT notify
    act(() => {
      useAppStore.getState().setSettings({
        ...BASE_SETTINGS,
        recognitionNotifyEnabled: false,
        recognitionNotifyMuted: false,
      });
      emitTauriEvent("playback-state-changed", makePlayback({ episode: 7, remainingSecs: 120 }));
    });
    expect(invokeMock).not.toHaveBeenCalledWith(
      "send_recognition_notification",
      expect.anything(),
    );
  });

  it("renders sidebar download queue widget above Settings while downloading and opens Torrents Downloads on click", async () => {
    const activeDownloads = [
      {
        hash: "abc123",
        name: "[SubsPlease] Sousou no Frieren - 06 (1080p).mkv",
        size: 1_500_000_000,
        progress: 0.42,
        dlspeed: 5_242_880,
        upspeed: 0,
        eta: 180,
        state: "downloading",
        savePath: "D:\\Anime\\Downloads",
      },
    ];

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_settings") {
        return Promise.resolve({
          ...BASE_SETTINGS,
          torrentHandoffMode: "qbittorrent",
          qbittorrentUrl: "http://127.0.0.1:8080",
        });
      }
      if (cmd === "get_anime_list") return Promise.resolve([]);
      if (cmd === "get_manga_list") return Promise.resolve([]);
      if (cmd === "get_auth_status") return Promise.resolve(BASE_AUTH);
      if (cmd === "get_playback_state") return Promise.resolve(null);
      if (cmd === "get_qbittorrent_downloads") return Promise.resolve(activeDownloads);
      return Promise.resolve(null);
    });

    render(<App />);
    await waitFor(() => expect(useAppStore.getState().initialLoadDone).toBe(true));

    const widget = await screen.findByTestId("sidebar-downloads-widget");
    expect(widget).toHaveTextContent("Downloading");
    expect(widget).toHaveTextContent("42%");
    expect(widget).toHaveTextContent("5.0 MB/s");

    fireEvent.click(widget);
    await waitFor(() => {
      expect(useAppStore.getState().activeTab).toBe("torrents");
    });
  });

  it("checks for updates once on startup, shows sidebar update banner above Settings, and opens Settings with cached updateInfo", async () => {
    const updatePayload = {
      currentVersion: "1.1.1",
      latestVersion: "1.2.0",
      updateAvailable: true,
      releaseUrl: "https://github.com/ChradorV2/Beryl/releases/tag/v1.2.0",
      releaseNotes: "New features",
      assetName: "Beryl_1.2.0_x64-setup.exe",
      assetDownloadUrl: "https://github.com/ChradorV2/Beryl/releases/download/v1.2.0/Beryl_1.2.0_x64-setup.exe",
    };

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_settings") return Promise.resolve(BASE_SETTINGS);
      if (cmd === "get_anime_list") return Promise.resolve([]);
      if (cmd === "get_manga_list") return Promise.resolve([]);
      if (cmd === "get_auth_status") return Promise.resolve(BASE_AUTH);
      if (cmd === "get_playback_state") return Promise.resolve(null);
      if (cmd === "check_for_updates") return Promise.resolve(updatePayload);
      if (cmd === "get_app_version") return Promise.resolve("1.1.1");
      if (cmd === "get_cache_stats") return Promise.resolve({ fileCount: 0, totalBytes: 0 });
      return Promise.resolve(null);
    });

    render(<App />);
    await waitFor(() => expect(useAppStore.getState().initialLoadDone).toBe(true));

    const banner = await screen.findByTestId("sidebar-update-banner");
    expect(banner).toHaveTextContent("v1.2.0");
    expect(useAppStore.getState().updateInfo?.latestVersion).toBe("1.2.0");

    fireEvent.click(banner);
    await waitFor(() => {
      expect(useAppStore.getState().activeTab).toBe("settings");
    });
    expect(screen.queryByTestId("sidebar-update-banner")).not.toBeInTheDocument();
    expect(await screen.findByText("v1.2.0 available")).toBeInTheDocument();
  });
});
