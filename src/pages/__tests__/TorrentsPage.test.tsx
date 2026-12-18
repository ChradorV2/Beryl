import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSettings, QBitTorrentInfo, TorrentItem } from "../../lib/types";
import { useAppStore } from "../../store/appStore";
import { TorrentsPage } from "../TorrentsPage";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));

function makeTorrent(overrides: Partial<TorrentItem> = {}): TorrentItem {
  return {
    title: "[SubsPlease] Sousou no Frieren - 06 (1080p) [ABC123].mkv",
    category: "Anime - English-translated",
    magnetUrl: "magnet:?xt=urn:btih:0123456789abcdef",
    torrentUrl: "https://nyaa.si/download/123456.torrent",
    viewUrl: "https://nyaa.si/view/123456",
    size: "1.4 GiB",
    seeders: 185,
    leechers: 12,
    downloads: 4320,
    publishedAt: "2024-02-09 15:30",
    isTrusted: true,
    isRemake: false,
    ...overrides,
  };
}

function makeQBitSettings(): AppSettings {
  return {
    activeService: "myAnimeList",
    autoSyncOnStartup: true,
    malClientId: null,
    anilistClientId: null,
    libraryFolders: ["D:\\Anime"],
    liveWatchEnabled: true,
    videoExtensions: [".mkv"],
    recognitionEnabled: true,
    recognitionDelaySecs: 120,
    recognitionSilentUpdate: true,
    allowedPlayers: [],
    blockedProcesses: [],
    nyaaBaseUrl: "https://nyaa.si",
    torrentHandoffMode: "qbittorrent",
    qbittorrentUrl: "http://127.0.0.1:8080",
    qbittorrentUsername: "admin",
    qbittorrentPassword: "secret",
    qbittorrentSavePath: "D:\\Anime",
    minimizeToTray: true,
    launchOnStartup: false,
  };
}

function resetStore(pendingNyaaQuery: string | null = null, settings: AppSettings | null = null) {
  useAppStore.setState({
    activeTab: "torrents",
    sidebarCollapsed: false,
    globalSearch: "",
    animeList: [],
    isLoadingAnimeList: false,
    initialLoadDone: true,
    playbackState: null,
    syncStatus: {
      state: "idle",
      service: "myAnimeList",
      message: null,
      lastSyncAt: null,
      summary: null,
    },
    syncErrorNotified: false,
    settings,
    authStatus: null,
    selectedAnimeId: null,
    pendingNyaaQuery,
    torrentCache: null,
    lastScanReport: null,
    toasts: [],
  });
}

describe("TorrentsPage", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    resetStore(null, null);
  });

  it("pre-fills query, shows left-side Trusted badge, filters dynamically by Fansub & Resolution, sorts via clickable headers, and hands off links", async () => {
    const trustedItem = makeTorrent({
      title: "[SubsPlease] Sousou no Frieren - 06 (1080p) [ABC123].mkv",
      size: "1.4 GiB",
      seeders: 185,
      leechers: 12,
      downloads: 4320,
      isTrusted: true,
      isRemake: false,
    });
    const remakeItem = makeTorrent({
      title: "[Erai-raws] Sousou no Frieren - 06 [720p][Remake].mkv",
      magnetUrl: "magnet:?xt=urn:btih:fedcba9876543210",
      torrentUrl: "https://nyaa.si/download/654321.torrent",
      size: "680 MiB",
      seeders: 15,
      leechers: 48,
      downloads: 120,
      publishedAt: "2024-02-10 15:30",
      isTrusted: false,
      isRemake: true,
    });

    resetStore("Frieren 06");

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "search_nyaa") return Promise.resolve([trustedItem, remakeItem]);
      if (cmd === "handoff_torrent") return Promise.resolve(null);
      return Promise.resolve(null);
    });

    render(<TorrentsPage />);

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("search_nyaa", {
        query: expect.objectContaining({
          query: "Frieren 06",
          category: "0_0",
          filter: "0",
          sortBy: "id",
        }),
      });
    });
    expect(useAppStore.getState().pendingNyaaQuery).toBeNull();
    expect(screen.getByLabelText(/Search Nyaa torrents/i)).toHaveValue("Frieren 06");

    // Verify left-side Trusted & Remake badges render inside dedicated trust cells
    expect(await screen.findByText(trustedItem.title)).toBeInTheDocument();
    const trustCells = screen.getAllByTestId("torrent-trust-cell");
    expect(within(trustCells[0]).getByText("Remake")).toBeInTheDocument(); // newer date first (default sort=Date desc)
    expect(within(trustCells[1]).getByText("Trusted")).toBeInTheDocument();

    // Sort by clickable Seeders column header (desc -> trustedItem 185 first, click again -> asc -> remakeItem 15 first)
    const seedersHeader = screen.getByRole("button", { name: /Seeders/i });
    fireEvent.click(seedersHeader);
    expect(seedersHeader).toHaveAttribute("aria-sort", "descending");
    let rows = screen.getAllByTestId("torrent-row");
    expect(within(rows[0]).getByText(trustedItem.title)).toBeInTheDocument();

    fireEvent.click(seedersHeader);
    expect(seedersHeader).toHaveAttribute("aria-sort", "ascending");
    rows = screen.getAllByTestId("torrent-row");
    expect(within(rows[0]).getByText(remakeItem.title)).toBeInTheDocument();

    // Sort by Leechers column header -> remakeItem (48) first
    const leechersHeader = screen.getByRole("button", { name: /Leechers/i });
    fireEvent.click(leechersHeader);
    rows = screen.getAllByTestId("torrent-row");
    expect(within(rows[0]).getByText(remakeItem.title)).toBeInTheDocument();

    // Dynamic cross-page Fansub filter (pushes fansub into Nyaa query)
    const fansubSelect = screen.getByLabelText(/^Fansub$/i);
    fireEvent.change(fansubSelect, { target: { value: "SubsPlease" } });
    expect(await screen.findByText(trustedItem.title)).toBeInTheDocument();
    expect(screen.queryByText(remakeItem.title)).not.toBeInTheDocument();

    // Reset Fansub and filter by Resolution = 720p
    fireEvent.change(fansubSelect, { target: { value: "all" } });
    await screen.findByText(remakeItem.title);
    const resSelect = screen.getByLabelText(/^Resolution$/i);
    fireEvent.change(resSelect, { target: { value: "720p" } });
    expect(await screen.findByText(remakeItem.title)).toBeInTheDocument();
    expect(screen.queryByText(trustedItem.title)).not.toBeInTheDocument();

    // Clear resolution filter and test Magnet & .torrent handoff
    fireEvent.change(resSelect, { target: { value: "all" } });
    await screen.findByText(trustedItem.title);
    fireEvent.click(screen.getByRole("button", { name: /Seeders/i })); // desc -> trustedItem first
    fireEvent.click(screen.getAllByRole("button", { name: /^Magnet$/i })[0]);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("handoff_torrent", {
        kind: "magnet",
        target: trustedItem.magnetUrl,
      });
    });

    fireEvent.click(screen.getAllByRole("button", { name: /^\.torrent$/i })[0]);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("handoff_torrent", {
        kind: "torrent",
        target: trustedItem.torrentUrl,
      });
    });
  });

  it("supports Anime & Literature/Manga categories and Nyaa filters without legacy Sort/Order dropdowns", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "search_nyaa") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<TorrentsPage />);

    expect(screen.queryByLabelText(/^Sort$/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Sort order/i)).not.toBeInTheDocument();

    const categorySelect = screen.getByLabelText(/Category/i);
    const categoryValues = within(categorySelect)
      .getAllByRole("option")
      .map((opt) => (opt as HTMLOptionElement).value);
    expect(categoryValues).toEqual(["0_0", "1_2", "1_4", "1_3", "3_1", "3_3", "3_2"]);

    fireEvent.change(screen.getByLabelText(/Search Nyaa torrents/i), {
      target: { value: "Dungeon Meshi" },
    });
    fireEvent.change(categorySelect, { target: { value: "1_2" } });
    fireEvent.change(screen.getByLabelText(/^Filter$/i), { target: { value: "2" } });

    fireEvent.click(screen.getByRole("button", { name: /^Search$/i }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("search_nyaa", {
        query: {
          query: "Dungeon Meshi",
          category: "1_2",
          filter: "2",
          sortBy: "id",
          order: "desc",
        },
      });
    });
  });

  it("tracks live qBittorrent downloads, handles Pause/Remove controls, and auto-rescans on 100% completion", async () => {
    resetStore(null, makeQBitSettings());

    let pollCount = 0;
    const inProgress: QBitTorrentInfo = {
      hash: "h-frieren-06",
      name: "[SubsPlease] Sousou no Frieren - 06 (1080p).mkv",
      size: 1_400_000_000,
      progress: 0.65,
      dlspeed: 4_500_000,
      upspeed: 120_000,
      eta: 95,
      state: "downloading",
      numSeeds: 32,
      numLeechs: 4,
      savePath: "D:\\Anime",
    };
    const finished: QBitTorrentInfo = {
      ...inProgress,
      progress: 1.0,
      dlspeed: 0,
      eta: 8_640_000,
      state: "uploading",
    };

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_qbittorrent_downloads") {
        pollCount += 1;
        return Promise.resolve(pollCount >= 2 ? [finished] : [inProgress]);
      }
      if (cmd === "control_qbittorrent_torrent") return Promise.resolve(null);
      if (cmd === "rescan_library") {
        return Promise.resolve({
          filesScanned: 10,
          matchedFiles: 10,
          unmatchedFiles: 0,
          animeUpdated: 1,
        });
      }
      if (cmd === "get_anime_list") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<TorrentsPage />);

    fireEvent.click(screen.getByRole("tab", { name: /Downloads/i }));

    expect(await screen.findByText(inProgress.name)).toBeInTheDocument();
    expect(screen.getByText("65.0%")).toBeInTheDocument();
    expect(screen.getByText("Downloading")).toBeInTheDocument();

    // Pause triggers control_qbittorrent_torrent and refreshes (2nd poll returns 100% -> triggers rescan_library!)
    fireEvent.click(screen.getByRole("button", { name: /^Pause$/i }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("control_qbittorrent_torrent", {
        hash: "h-frieren-06",
        action: "pause",
        deleteFiles: false,
      });
    });

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("rescan_library");
      expect(screen.getByText("100.0%")).toBeInTheDocument();
      expect(screen.getByText("Seeding")).toBeInTheDocument();
    });

    // Remove button invokes remove action
    fireEvent.click(screen.getByRole("button", { name: /Remove/i }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("control_qbittorrent_torrent", {
        hash: "h-frieren-06",
        action: "remove",
        deleteFiles: false,
      });
    });
  });

  it("filters Trusted only immediately, remembers search results in 5-min cache, and opens built-in torrent detail modal", async () => {
    const trustedItem = makeTorrent({
      title: "[SubsPlease] Apothecary Diaries - 01 (1080p).mkv",
      viewUrl: "https://nyaa.si/view/999001",
      isTrusted: true,
      isRemake: false,
    });
    const remakeItem = makeTorrent({
      title: "[Anon] Apothecary Diaries - 01 [Remake].mkv",
      viewUrl: "https://nyaa.si/view/999002",
      isTrusted: false,
      isRemake: true,
    });

    invokeMock.mockImplementation((cmd: string, args?: unknown) => {
      if (cmd === "search_nyaa_paged") {
        const q = (args as { query: { filter: string; query: string } }).query;
        if (q.filter === "2") return Promise.resolve({ items: [trustedItem], totalPages: 15 });
        return Promise.resolve({ items: [trustedItem, remakeItem], totalPages: 15 });
      }
      if (cmd === "search_nyaa") {
        const q = (args as { query: { filter: string } }).query;
        if (q.filter === "2") return Promise.resolve([trustedItem]);
        return Promise.resolve([trustedItem, remakeItem]);
      }
      if (cmd === "fetch_torrent_detail") {
        return Promise.resolve({
          title: trustedItem.title,
          viewUrl: trustedItem.viewUrl,
          category: trustedItem.category,
          submitter: "SubsPlease",
          information: "https://subsplease.org",
          fileSize: "1.4 GiB",
          publishedAt: "2026-10-02 15:00",
          seeders: 300,
          leechers: 12,
          downloads: 5000,
          infoHash: "abcdef123456",
          magnetUrl: trustedItem.magnetUrl,
          torrentUrl: trustedItem.torrentUrl,
          description: "Official English release.",
          files: ["[SubsPlease] Apothecary Diaries - 01 (1080p).mkv (1.4 GiB)"],
          isTrusted: true,
          isRemake: false,
        });
      }
      return Promise.resolve(null);
    });

    resetStore("Apothecary Diaries");
    const { unmount } = render(<TorrentsPage />);

    await screen.findByText(remakeItem.title);

    // Switching Filter -> Trusted only re-searches AND hides remakeItem; top & bottom pagination shown
    fireEvent.change(screen.getByLabelText(/^Filter$/i), { target: { value: "2" } });
    await waitFor(() => {
      expect(screen.queryByText(remakeItem.title)).not.toBeInTheDocument();
      expect(screen.getByText(trustedItem.title)).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Top pagination")).toBeInTheDocument();
    expect(screen.getByLabelText("Bottom pagination")).toBeInTheDocument();

    // Click torrent title -> built-in detail modal fetches & shows submitter, description, files
    fireEvent.click(screen.getByRole("button", { name: trustedItem.title }));
    await screen.findByText("Official English release.");
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("SubsPlease")).toBeInTheDocument();
    expect(within(dialog).getByText("abcdef123456")).toBeInTheDocument();

    // Unmount and remount -> restores cached search results without new search_nyaa call
    unmount();
    invokeMock.mockClear();
    render(<TorrentsPage />);
    expect(screen.getByLabelText(/Search Nyaa torrents/i)).toHaveValue("Apothecary Diaries");
    expect(screen.getByText(trustedItem.title)).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("search_nyaa", expect.anything());
  });

  it("supports Taiga-style multiselect and batch magnet handoff", async () => {
    const ep1 = makeTorrent({
      title: "[SubsPlease] Shingeki no Kyojin - 01 (1080p).mkv",
      magnetUrl: "magnet:?xt=urn:btih:1111111111111111",
      torrentUrl: "https://nyaa.si/download/1.torrent",
    });
    const ep2 = makeTorrent({
      title: "[SubsPlease] Shingeki no Kyojin - 02 (1080p).mkv",
      magnetUrl: "magnet:?xt=urn:btih:2222222222222222",
      torrentUrl: "https://nyaa.si/download/2.torrent",
    });

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "search_nyaa_paged") {
        return Promise.resolve({ items: [ep1, ep2], totalPages: 1 });
      }
      if (cmd === "handoff_torrent") return Promise.resolve(null);
      return Promise.resolve(null);
    });

    resetStore("Shingeki no Kyojin");
    render(<TorrentsPage />);

    await screen.findByText(ep1.title);
    fireEvent.click(screen.getByLabelText("Select all torrents on page"));

    const batchBar = screen.getByTestId("torrent-batch-bar");
    expect(batchBar).toHaveTextContent("2 selected");

    fireEvent.click(screen.getByRole("button", { name: /Download selected \(Magnet\)/i }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("handoff_torrent", {
        kind: "magnet",
        target: ep1.magnetUrl,
      });
      expect(invokeMock).toHaveBeenCalledWith("handoff_torrent", {
        kind: "magnet",
        target: ep2.magnetUrl,
      });
    });
  });

  it("filters search results by Source dropdown (All / WEB-DL / WEBRip)", async () => {
    const webDl = makeTorrent({
      title: "[SubsPlease] Frieren - 01 (1080p WEB-DL).mkv",
      magnetUrl: "magnet:?xt=urn:btih:aaaa",
    });
    const webDlVariant = makeTorrent({
      title: "[GroupA] Frieren - 01 (1080p WEBDL).mkv",
      magnetUrl: "magnet:?xt=urn:btih:bbbb",
    });
    const webRip = makeTorrent({
      title: "[Judas] Frieren - 01 (1080p WEB-Rip HEVC).mkv",
      magnetUrl: "magnet:?xt=urn:btih:cccc",
    });
    const bdRip = makeTorrent({
      title: "[GroupB] Frieren - 01 (1080p BDRip).mkv",
      magnetUrl: "magnet:?xt=urn:btih:dddd",
    });

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "search_nyaa_paged") {
        return Promise.resolve({ items: [webDl, webDlVariant, webRip, bdRip], totalPages: 1 });
      }
      return Promise.resolve(null);
    });

    resetStore("Frieren");
    render(<TorrentsPage />);

    await screen.findByText(webDl.title);
    expect(screen.getByText(webRip.title)).toBeInTheDocument();
    expect(screen.getByText(bdRip.title)).toBeInTheDocument();

    const sourceSelect = screen.getByLabelText("Source");
    fireEvent.change(sourceSelect, { target: { value: "WEB-DL" } });
    expect(screen.getByText(webDl.title)).toBeInTheDocument();
    expect(screen.getByText(webDlVariant.title)).toBeInTheDocument();
    expect(screen.queryByText(webRip.title)).not.toBeInTheDocument();
    expect(screen.queryByText(bdRip.title)).not.toBeInTheDocument();

    fireEvent.change(sourceSelect, { target: { value: "WEBRip" } });
    expect(screen.getByText(webRip.title)).toBeInTheDocument();
    expect(screen.queryByText(webDl.title)).not.toBeInTheDocument();
    expect(screen.queryByText(bdRip.title)).not.toBeInTheDocument();

    fireEvent.change(sourceSelect, { target: { value: "all" } });
    expect(screen.getByText(webDl.title)).toBeInTheDocument();
    expect(screen.getByText(webRip.title)).toBeInTheDocument();
    expect(screen.getByText(bdRip.title)).toBeInTheDocument();
  });

  it("clears only completed torrents from Downloads without affecting ongoing or paused downloads", async () => {
    resetStore(null, makeQBitSettings());

    const activeDl: QBitTorrentInfo = {
      hash: "h-active-1",
      name: "[SubsPlease] Active Episode - 01 (1080p).mkv",
      size: 1_200_000_000,
      progress: 0.42,
      dlspeed: 3_000_000,
      upspeed: 0,
      eta: 200,
      state: "downloading",
      numSeeds: 18,
      numLeechs: 5,
      savePath: "D:\\Anime",
    };
    const pausedDl: QBitTorrentInfo = {
      hash: "h-paused-1",
      name: "[SubsPlease] Paused Episode - 02 (1080p).mkv",
      size: 1_100_000_000,
      progress: 0.15,
      dlspeed: 0,
      upspeed: 0,
      eta: 8_640_000,
      state: "pausedDL",
      numSeeds: 10,
      numLeechs: 2,
      savePath: "D:\\Anime",
    };
    const doneSeeding: QBitTorrentInfo = {
      hash: "h-done-1",
      name: "[SubsPlease] Completed Episode - 03 (1080p).mkv",
      size: 1_400_000_000,
      progress: 1.0,
      dlspeed: 0,
      upspeed: 50_000,
      eta: 8_640_000,
      state: "uploading",
      numSeeds: 40,
      numLeechs: 3,
      savePath: "D:\\Anime",
    };
    const doneStalled: QBitTorrentInfo = {
      hash: "h-done-2",
      name: "[SubsPlease] Completed Episode - 04 (1080p).mkv",
      size: 1_350_000_000,
      progress: 1.0,
      dlspeed: 0,
      upspeed: 0,
      eta: 8_640_000,
      state: "stalledUP",
      numSeeds: 25,
      numLeechs: 0,
      savePath: "D:\\Anime",
    };

    let cleared = false;
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_qbittorrent_downloads") {
        return Promise.resolve(
          cleared ? [activeDl, pausedDl] : [activeDl, pausedDl, doneSeeding, doneStalled],
        );
      }
      if (cmd === "control_qbittorrent_torrent") {
        cleared = true;
        return Promise.resolve(null);
      }
      return Promise.resolve(null);
    });

    render(<TorrentsPage />);
    fireEvent.click(screen.getByRole("tab", { name: /Downloads/i }));

    expect(await screen.findByText(doneSeeding.name)).toBeInTheDocument();
    const clearBtn = screen.getByRole("button", { name: /Clear Completed \(2\)/i });
    expect(clearBtn).toBeEnabled();

    fireEvent.click(clearBtn);

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("control_qbittorrent_torrent", {
        hash: "h-done-1|h-done-2",
        action: "remove",
        deleteFiles: false,
      });
    });

    await waitFor(() => {
      expect(screen.queryByText(doneSeeding.name)).not.toBeInTheDocument();
      expect(screen.queryByText(doneStalled.name)).not.toBeInTheDocument();
    });
    expect(screen.getByText(activeDl.name)).toBeInTheDocument();
    expect(screen.getByText(pausedDl.name)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Clear Completed$/i })).toBeDisabled();
  });
});
