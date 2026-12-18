import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSettings, AuthStatusMap, CacheStats, ScanReport } from "../../lib/types";
import { useAppStore } from "../../store/appStore";
import { SettingsPage } from "../SettingsPage";

const invokeMock = vi.fn();
const openDialogMock = vi.fn();
const openUrlMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: (...args: unknown[]) => openDialogMock(...args),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: (...args: unknown[]) => openUrlMock(...args),
}));

function makeSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    activeService: "myAnimeList",
    autoSyncOnStartup: true,
    malClientId: "mal-client-123",
    anilistClientId: "anilist-client-456",
    libraryFolders: ["D:\\Anime"],
    liveWatchEnabled: true,
    videoExtensions: [".mkv", ".mp4"],
    recognitionEnabled: true,
    recognitionDelaySecs: 120,
    recognitionSilentUpdate: true,
    allowedPlayers: ["mpv", "mpc-hc64"],
    blockedProcesses: [],
    nyaaBaseUrl: "https://nyaa.si",
    torrentHandoffMode: "system",
    qbittorrentUrl: null,
    qbittorrentUsername: null,
    qbittorrentPassword: null,
    qbittorrentSavePath: null,
    minimizeToTray: true,
    launchOnStartup: false,
    ...overrides,
  };
}

function makeAuth(overrides: Partial<AuthStatusMap> = {}): AuthStatusMap {
  return {
    myAnimeList: { authenticated: true, username: "Chrador" },
    aniList: { authenticated: false, username: null },
    kitsu: { authenticated: false, username: null },
    localOnly: { authenticated: true, username: null },
    ...overrides,
  };
}

function resetStore(
  settings: AppSettings | null = makeSettings(),
  authStatus: AuthStatusMap | null = makeAuth(),
) {
  useAppStore.setState({
    activeTab: "settings",
    sidebarCollapsed: false,
    globalSearch: "",
    animeList: [],
    isLoadingAnimeList: false,
    initialLoadDone: true,
    playbackState: null,
    syncStatus: {
      state: "idle",
      service: settings?.activeService ?? "myAnimeList",
      message: null,
      lastSyncAt: null,
      summary: null,
    },
    syncErrorNotified: false,
    settings,
    authStatus,
    selectedAnimeId: null,
    pendingNyaaQuery: null,
    lastScanReport: null,
    toasts: [],
  });
}

describe("SettingsPage", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    openDialogMock.mockReset();
    openUrlMock.mockReset();
    resetStore();
  });

  it("lets user pick Active Service (MAL, AniList, Kitsu, Local Only) and configure per-service auth tabs", async () => {
    const baseSettings = makeSettings();
    const baseAuth = makeAuth();

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "save_settings") return Promise.resolve(null);
      if (cmd === "get_anime_list") return Promise.resolve([]);
      if (cmd === "get_auth_status") return Promise.resolve(baseAuth);
      if (cmd === "start_mal_auth") {
        return Promise.resolve({ authenticated: true, username: "MalUser" });
      }
      if (cmd === "import_public_mal_profile") {
        return Promise.resolve({
          username: "Chrador",
          importedCount: 42,
          importedAt: 1_700_000_000,
        });
      }
      if (cmd === "get_anilist_auth_url") {
        return Promise.resolve("https://anilist.co/api/v2/oauth/authorize?client_id=anilist-client-456");
      }
      if (cmd === "save_anilist_token") {
        return Promise.resolve({ authenticated: true, username: "AniUser" });
      }
      if (cmd === "login_kitsu") {
        return Promise.resolve({ authenticated: true, username: "KitsuUser" });
      }
      if (cmd === "logout_service") {
        return Promise.resolve({
          ...baseAuth,
          myAnimeList: { authenticated: false, username: null },
        });
      }
      return Promise.resolve(null);
    });
    openUrlMock.mockResolvedValue(undefined);

    render(<SettingsPage />);

    const serviceSelect = screen.getByLabelText(/Active service and metadata provider/i);
    const options = within(serviceSelect).getAllByRole("option") as HTMLOptionElement[];
    expect(options.map((opt) => opt.value)).toEqual([
      "myAnimeList",
      "aniList",
      "kitsu",
      "localOnly",
    ]);
    // AniList & Kitsu paused with "Coming soon"
    expect(options[1].disabled).toBe(true);
    expect(options[1].textContent).toMatch(/Coming soon/i);
    expect(options[2].disabled).toBe(true);
    expect(options[2].textContent).toMatch(/Coming soon/i);

    // Switch Active Service to Local Only -> saves settings and refreshes anime list + auth status
    fireEvent.change(serviceSelect, { target: { value: "localOnly" } });

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("save_settings", {
        settings: expect.objectContaining({ activeService: "localOnly" }),
      });
    });
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("get_anime_list", { status: null });
      expect(invokeMock).toHaveBeenCalledWith("get_auth_status");
    });
    expect(useAppStore.getState().settings?.activeService).toBe("localOnly");

    // Toggle startup auto-sync
    const autoSyncCheckbox = screen.getByLabelText(/Synchronize automatically at startup/i);
    fireEvent.click(autoSyncCheckbox);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("save_settings", {
        settings: expect.objectContaining({ autoSyncOnStartup: false }),
      });
    });

    // MAL tab -> clean Taiga-style OAuth view without user-editable Client ID or temporary public importer
    fireEvent.click(screen.getByRole("tab", { name: "MyAnimeList" }));
    expect(screen.queryByLabelText(/MAL Client ID/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Advanced \(Custom Client ID\)/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Import Public Profile/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Re-authorize\.\.\./i }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("start_mal_auth", {
        clientId: "",
      });
    });

    // AniList & Kitsu tabs are grayed out / disabled with Coming soon
    const anilistTab = screen.getByRole("tab", { name: /AniList.*Coming soon/i });
    const kitsuTab = screen.getByRole("tab", { name: /Kitsu.*Coming soon/i });
    expect(anilistTab).toBeDisabled();
    expect(kitsuTab).toBeDisabled();

    // Verify baseSettings didn't break any expectation
    expect(baseSettings.activeService).toBe("myAnimeList");
  });

  it("manages Library folders, Torrents handoff modes including disabled Built-in Rust Client, and Application cache", async () => {
    const scanReport: ScanReport = {
      filesScanned: 24,
      matchedFiles: 22,
      unmatchedFiles: 2,
      animeUpdated: 1,
    };
    const cacheStats: CacheStats = {
      fileCount: 42,
      totalBytes: 5_242_880,
      cacheDir: "C:\\Users\\test\\AppData\\Local\\AnimeTracker\\cache",
    };

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "save_settings") return Promise.resolve(null);
      if (cmd === "rescan_library") return Promise.resolve(scanReport);
      if (cmd === "get_anime_list") return Promise.resolve([]);
      if (cmd === "get_cache_stats") return Promise.resolve(cacheStats);
      if (cmd === "clear_image_cache") return Promise.resolve(null);
      return Promise.resolve(null);
    });
    openDialogMock.mockResolvedValue("E:\\Media\\Anime");

    render(<SettingsPage />);

    // Library sub-nav
    fireEvent.click(screen.getByRole("button", { name: "Library" }));
    expect(screen.getByText("D:\\Anime")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Add Folder/i }));
    await waitFor(() => {
      expect(openDialogMock).toHaveBeenCalledWith(
        expect.objectContaining({ directory: true }),
      );
      expect(invokeMock).toHaveBeenCalledWith("save_settings", {
        settings: expect.objectContaining({
          libraryFolders: ["D:\\Anime", "E:\\Media\\Anime"],
        }),
      });
    });

    fireEvent.click(screen.getByRole("button", { name: /Rescan Library Now/i }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("rescan_library");
    });
    expect(await screen.findByText(/24 files scanned/i)).toBeInTheDocument();

    // Torrents sub-nav (auto-saves without Save button)
    fireEvent.click(screen.getByRole("button", { name: "Torrents" }));
    expect(screen.queryByRole("button", { name: /Save Torrent Settings/i })).not.toBeInTheDocument();
    const builtInOption = screen.getByLabelText(/Built-in Rust Client \(Coming later\)/i);
    expect(builtInOption).toBeDisabled();

    fireEvent.click(screen.getByLabelText(/qBittorrent WebUI API/i));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("save_settings", {
        settings: expect.objectContaining({ torrentHandoffMode: "qbittorrent" }),
      });
    });

    const qbitUrlInput = screen.getByLabelText(/qBittorrent WebUI URL/i);
    fireEvent.change(qbitUrlInput, {
      target: { value: "http://127.0.0.1:8080" },
    });
    fireEvent.blur(qbitUrlInput);
    openDialogMock.mockResolvedValueOnce("F:\\Torrents\\Anime");
    fireEvent.click(screen.getByRole("button", { name: /Browse torrent save folder/i }));
    await waitFor(() => {
      expect(screen.getByLabelText(/Save Path \(optional\)/i)).toHaveValue("F:\\Torrents\\Anime");
      expect(invokeMock).toHaveBeenCalledWith("save_settings", {
        settings: expect.objectContaining({
          torrentHandoffMode: "qbittorrent",
          qbittorrentUrl: "http://127.0.0.1:8080",
          qbittorrentSavePath: "F:\\Torrents\\Anime",
        }),
      });
    });

    // Application sub-nav
    fireEvent.click(screen.getByRole("button", { name: "Application" }));
    const launchOnStartupCheckbox = screen.getByLabelText(/Launch on Windows startup/i);
    const startMinimizedCheckbox = screen.getByLabelText(/Start minimized to system tray/i);
    expect(launchOnStartupCheckbox).not.toBeDisabled();
    expect(launchOnStartupCheckbox).not.toBeChecked();
    expect(startMinimizedCheckbox).not.toBeDisabled();
    expect(startMinimizedCheckbox).not.toBeChecked();

    fireEvent.click(launchOnStartupCheckbox);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("save_settings", {
        settings: expect.objectContaining({ launchOnStartup: true }),
      });
    });

    fireEvent.click(startMinimizedCheckbox);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("save_settings", {
        settings: expect.objectContaining({ startMinimized: true }),
      });
    });

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("get_cache_stats");
    });
    expect(await screen.findByText(/42 cached files/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Clear Image Cache/i }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("clear_image_cache");
    });
  });

  it("auto-saves text inputs such as nyaa.si Base URL and qBittorrent URL without clobbering on toggles", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "save_settings") return Promise.resolve(null);
      return Promise.resolve(null);
    });

    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Torrents" }));

    const nyaaInput = screen.getByLabelText(/nyaa\.si Base URL/i);
    fireEvent.change(nyaaInput, { target: { value: "https://nyaa.land" } });
    expect(nyaaInput).toHaveValue("https://nyaa.land");

    fireEvent.click(screen.getByLabelText(/qBittorrent WebUI API/i));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("save_settings", {
        settings: expect.objectContaining({
          nyaaBaseUrl: "https://nyaa.land",
          torrentHandoffMode: "qbittorrent",
        }),
      });
    });

    expect(screen.getByLabelText(/nyaa\.si Base URL/i)).toHaveValue("https://nyaa.land");

    const qbitUrlInput = screen.getByLabelText(/qBittorrent WebUI URL/i);
    fireEvent.change(qbitUrlInput, {
      target: { value: "http://127.0.0.1:8080" },
    });
    fireEvent.blur(qbitUrlInput);

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("save_settings", {
        settings: expect.objectContaining({
          nyaaBaseUrl: "https://nyaa.land",
          torrentHandoffMode: "qbittorrent",
          qbittorrentUrl: "http://127.0.0.1:8080",
        }),
      });
    });
  });

  it("lets user toggle and mute episode recognition notifications", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "save_settings") return Promise.resolve(null);
      return Promise.resolve(null);
    });

    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Recognition" }));

    const notifyCheckbox = screen.getByLabelText(
      /Show notification when an episode is recognized/i,
    );
    const muteCheckbox = screen.getByLabelText(/Mute recognition notification sound/i);

    expect(notifyCheckbox).toBeChecked();
    expect(muteCheckbox).not.toBeChecked();
    expect(muteCheckbox).not.toBeDisabled();

    // Mute sound
    fireEvent.click(muteCheckbox);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("save_settings", {
        settings: expect.objectContaining({ recognitionNotifyMuted: true }),
      });
    });

    // Disable notifications -> disables mute toggle
    fireEvent.click(notifyCheckbox);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("save_settings", {
        settings: expect.objectContaining({ recognitionNotifyEnabled: false }),
      });
    });
    expect(muteCheckbox).toBeDisabled();
  });

  it("lets user toggle video players (default on) and web browsers (default off) in a scrollable recognition list", async () => {
    resetStore(makeSettings({ allowedPlayers: [], blockedProcesses: [] }));
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "save_settings") return Promise.resolve(null);
      return Promise.resolve(null);
    });

    render(<SettingsPage />);
    fireEvent.click(screen.getByRole("button", { name: "Recognition" }));

    const listBox = screen.getByTestId("recognition-sources-list");
    expect(listBox.className).toContain("overflow-y-auto");

    const vlcCheckbox = within(listBox).getByLabelText(/^VLC\b/i);
    const chromeCheckbox = within(listBox).getByLabelText(/Google Chrome/i);

    expect(vlcCheckbox).toBeChecked();
    expect(chromeCheckbox).not.toBeChecked();

    // Disable built-in VLC -> adds vlc.exe to blockedProcesses
    fireEvent.click(vlcCheckbox);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("save_settings", {
        settings: expect.objectContaining({
          blockedProcesses: expect.arrayContaining(["vlc.exe"]),
        }),
      });
    });

    // Enable Google Chrome -> adds chrome.exe to allowedPlayers
    fireEvent.click(chromeCheckbox);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("save_settings", {
        settings: expect.objectContaining({
          allowedPlayers: expect.arrayContaining(["chrome.exe"]),
        }),
      });
    });

    // Re-enable VLC -> removes vlc.exe from blockedProcesses
    fireEvent.click(vlcCheckbox);
    await waitFor(() => {
      const lastCall = invokeMock.mock.calls.filter(([cmd]) => cmd === "save_settings").at(-1);
      expect(lastCall?.[1]?.settings?.blockedProcesses).not.toContain("vlc.exe");
    });
  });

  it("shows app version and supports checking and installing updates from GitHub Releases", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_app_version") return Promise.resolve("0.1.0");
      if (cmd === "get_cache_stats") {
        return Promise.resolve({
          fileCount: 0,
          totalBytes: 0,
          cacheDir: "C:\\Users\\test\\AppData\\Local\\Beryl\\cache",
        });
      }
      if (cmd === "save_settings") return Promise.resolve(null);
      if (cmd === "check_for_updates") {
        return Promise.resolve({
          currentVersion: "0.1.0",
          latestVersion: "0.2.0",
          updateAvailable: true,
          releaseName: "Beryl v0.2.0",
          releaseNotes: "Added updater and polish.",
          releaseUrl: "https://github.com/bugra/beryl/releases/tag/v0.2.0",
          publishedAt: "2026-12-12T00:00:00Z",
          assetName: "Beryl_0.2.0_x64-setup.exe",
          assetDownloadUrl:
            "https://github.com/bugra/beryl/releases/download/v0.2.0/Beryl_0.2.0_x64-setup.exe",
          assetSize: 5_242_880,
          repo: "bugra/beryl",
        });
      }
      if (cmd === "install_update") {
        return Promise.resolve({
          downloadedPath: "C:\\Temp\\beryl-update-Beryl_0.2.0_x64-setup.exe",
          assetName: "Beryl_0.2.0_x64-setup.exe",
          launched: true,
        });
      }
      return Promise.resolve(null);
    });

    render(<SettingsPage />);

    // Version badge and updater buttons live directly in Settings (no sub-tab click needed)
    expect(await screen.findByTestId("settings-app-version")).toHaveTextContent("v0.1.0");

    const updateBtn = screen.getByRole("button", { name: /Update Client/i });
    expect(updateBtn).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /Check for Updates/i }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("check_for_updates", {
        repoOverride: null,
      });
    });

    expect(await screen.findByText(/v0\.2\.0 available/i)).toBeInTheDocument();
    expect(screen.getByText(/Added updater and polish\./i)).toBeInTheDocument();

    const readyUpdateBtn = screen.getByRole("button", { name: /Update Client \(v0\.2\.0\)/i });
    expect(readyUpdateBtn).not.toBeDisabled();
    fireEvent.click(readyUpdateBtn);

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("install_update", {
        downloadUrl:
          "https://github.com/bugra/beryl/releases/download/v0.2.0/Beryl_0.2.0_x64-setup.exe",
        assetName: "Beryl_0.2.0_x64-setup.exe",
      });
    });
  });
});
