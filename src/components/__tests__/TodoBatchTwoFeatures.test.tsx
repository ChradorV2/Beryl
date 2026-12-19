import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { formatRemainingWatchTime } from "../../lib/animeHelpers";
import { clearTabState } from "../../lib/tabStateCache";
import {
  extractTorrentEpisodeNumber,
  extractTorrentTags,
  matchTorrentLocalStatus,
} from "../../lib/torrentHelpers";
import type { AnimeEntry, CatalogAnime, MangaEntry, TorrentItem } from "../../lib/types";
import { AnimeListPage } from "../../pages/AnimeListPage";
import { MangaListPage } from "../../pages/MangaListPage";
import { SettingsPage } from "../../pages/SettingsPage";
import { TorrentsPage } from "../../pages/TorrentsPage";
import {
  LAST_ACTIVE_TAB_STORAGE_KEY,
  resolveStartupTab,
  useAppStore,
} from "../../store/appStore";
import { AnimeDetailModal } from "../AnimeDetailModal";
import { CatalogPreviewModal } from "../CatalogPreviewModal";

const invokeMock = vi.fn();
const saveDialogMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
  save: (...args: unknown[]) => saveDialogMock(...args),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));

function makeAnime(overrides: Partial<AnimeEntry> = {}): AnimeEntry {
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
    episodesWatched: 6,
    episodesTotal: 12,
    score: 9,
    synopsis: "An elf mage travels north.",
    genres: ["Adventure", "Fantasy"],
    studio: "Madhouse",
    season: "fall",
    seasonYear: 2023,
    coverUrl: null,
    bannerUrl: null,
    localEpisodes: [5, 6, 7],
    notes: null,
    updatedAt: 1700000000,
    airingStatus: "finishedAiring",
    startDate: "2023-09-29",
    endDate: "2024-03-22",
    isRewatching: false,
    numTimesRewatched: 0,
    userStartDate: "2024-01-10",
    userFinishDate: null,
    ...overrides,
  };
}

function makeManga(overrides: Partial<MangaEntry> = {}): MangaEntry {
  return {
    id: 10,
    service: "myAnimeList",
    serviceId: "126287",
    malId: 126287,
    title: "Sousou no Frieren",
    titleEnglish: "Frieren: Beyond Journey's End",
    titleNative: null,
    synonyms: [],
    status: "reading",
    chaptersRead: 42,
    chaptersTotal: null,
    volumesRead: 5,
    volumesTotal: null,
    score: 9,
    synopsis: "After the hero's party defeats the Demon King.",
    genres: ["Adventure", "Fantasy"],
    authors: ["Kanehito Yamada"],
    mediaType: "manga",
    publishingStatus: "currentlyPublishing",
    startDate: "2020-04-28",
    endDate: null,
    coverUrl: null,
    notes: null,
    updatedAt: 1700000000,
    isRereading: false,
    numTimesReread: 0,
    userStartDate: null,
    userFinishDate: null,
    readUrl: "https://mangadex.org/title/frieren",
    ...overrides,
  };
}

function makeTorrent(overrides: Partial<TorrentItem> = {}): TorrentItem {
  return {
    title: "[SubsPlease] Sousou no Frieren - 07 (1080p) [HEVC].mkv",
    category: "Anime - English-translated",
    magnetUrl: "magnet:?xt=urn:btih:abc123",
    torrentUrl: "https://nyaa.si/download/123.torrent",
    viewUrl: "https://nyaa.si/view/123",
    size: "1.2 GiB",
    seeders: 120,
    leechers: 5,
    downloads: 1500,
    publishedAt: "2025-11-01 12:00",
    isTrusted: true,
    isRemake: false,
    ...overrides,
  };
}

beforeEach(() => {
  invokeMock.mockReset();
  saveDialogMock.mockReset();
  invokeMock.mockResolvedValue(null);
  clearTabState("animeList");
  clearTabState("mangaList");
  clearTabState("torrents");
  clearTabState("settings");
  window.localStorage.clear();
  useAppStore.setState({
    activeTab: "currentlyWatching",
    animeList: [],
    mangaList: [],
    initialLoadDone: true,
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
    torrentCache: null,
    settings: null,
    authStatus: null,
    pendingSyncCount: 0,
    toasts: [],
  });
});

describe("Second batch TODO features", () => {
  it("renders compact table mode in AnimeListPage and MangaListPage", () => {
    const anime = makeAnime({ id: 1, title: "Frieren", episodesWatched: 6, episodesTotal: 12 });
    const manga = makeManga({ id: 10, title: "Berserk", chaptersRead: 20 });
    useAppStore.setState({ animeList: [anime], mangaList: [manga] });

    const { unmount } = render(<AnimeListPage />);
    fireEvent.click(screen.getByRole("button", { name: "Table view" }));
    expect(screen.getByTestId("anime-compact-table")).toBeInTheDocument();
    expect(screen.getByText("~2.4h left")).toBeInTheDocument();
    unmount();

    render(<MangaListPage />);
    fireEvent.click(screen.getByRole("button", { name: "Table view" }));
    expect(screen.getByTestId("manga-compact-table")).toBeInTheDocument();
    expect(screen.getByText("Berserk")).toBeInTheDocument();
  });

  it("resolves startup tab choice for explicit tabs and last-active tab", () => {
    expect(resolveStartupTab("discover")).toBe("discover");
    expect(resolveStartupTab("last")).toBeNull();
    window.localStorage.setItem(LAST_ACTIVE_TAB_STORAGE_KEY, "torrents");
    expect(resolveStartupTab("last")).toBe("torrents");
  });

  it("detects extra torrent tags, on-disk/watched status, and opens detail on row double-click", async () => {
    const anime = makeAnime({
      id: 1,
      title: "Sousou no Frieren",
      episodesWatched: 5,
      localEpisodes: [5, 7],
    });

    expect(extractTorrentTags("[Judas] Frieren (01-28) [1080p][HEVC x265][Dual-Audio][Batch]")).toEqual([
      "hevc",
      "dualAudio",
      "batch",
    ]);
    expect(extractTorrentEpisodeNumber("[SubsPlease] Sousou no Frieren - 07 (1080p).mkv")).toBe(7);
    expect(extractTorrentEpisodeNumber("[Judas] Frieren (01-28) [Batch]")).toBeNull();

    const onDiskMatch = matchTorrentLocalStatus(
      "[SubsPlease] Sousou no Frieren - 07 (1080p).mkv",
      [anime],
    );
    expect(onDiskMatch).toMatchObject({ episode: 7, onDisk: true, watched: false });

    const watchedMatch = matchTorrentLocalStatus(
      "[SubsPlease] Sousou no Frieren - 04 (1080p).mkv",
      [anime],
    );
    expect(watchedMatch).toMatchObject({ episode: 4, onDisk: false, watched: true });

    const t1 = makeTorrent({
      title: "[SubsPlease] Sousou no Frieren - 07 (1080p) [HEVC].mkv",
      viewUrl: "https://nyaa.si/view/777",
      publishedAt: "2025-11-02 12:00",
    });
    const t2 = makeTorrent({
      title: "[Judas] Sousou no Frieren (01-28) [Dual-Audio] [Batch]",
      magnetUrl: "magnet:?xt=urn:btih:def456",
      viewUrl: "https://nyaa.si/view/888",
      publishedAt: "2025-11-01 12:00",
    });

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "search_nyaa_paged") {
        return Promise.resolve({ items: [t1, t2], totalPages: 1 });
      }
      if (cmd === "fetch_torrent_detail") {
        return Promise.resolve({
          title: t1.title,
          viewUrl: t1.viewUrl,
          category: t1.category,
          submitter: "SubsPlease",
          information: null,
          fileSize: t1.size,
          publishedAt: t1.publishedAt,
          seeders: t1.seeders,
          leechers: t1.leechers,
          downloads: t1.downloads,
          infoHash: "abc123",
          magnetUrl: t1.magnetUrl,
          torrentUrl: t1.torrentUrl,
          description: "Test release",
          files: ["ep07.mkv"],
          isTrusted: true,
          isRemake: false,
        });
      }
      return Promise.resolve(null);
    });

    useAppStore.setState({ animeList: [anime], pendingNyaaQuery: "Frieren" });
    render(<TorrentsPage />);

    await screen.findByTestId("torrent-on-disk-badge");
    expect(screen.getByTestId("torrent-on-disk-badge")).toHaveTextContent("On disk · Ep 7");

    // Filter with Batch chip -> keeps only t2
    const tagGroup = screen.getByRole("group", { name: "Torrent release tags" });
    fireEvent.click(within(tagGroup).getByRole("button", { name: /Batch/i }));
    expect(screen.getAllByTestId("torrent-row")).toHaveLength(1);
    fireEvent.click(within(tagGroup).getByRole("button", { name: /Batch/i }));
    expect(screen.getAllByTestId("torrent-row")).toHaveLength(2);

    // Double-click first row opens detail modal
    fireEvent.doubleClick(screen.getAllByTestId("torrent-row")[0]);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("fetch_torrent_detail", {
        viewUrl: "https://nyaa.si/view/777",
      });
    });
  });

  it("formats remaining watch time and allows editing Start/Finish dates in AnimeDetailModal", async () => {
    expect(formatRemainingWatchTime(6, 12)).toBe("~2.4h left");
    expect(formatRemainingWatchTime(11, 12)).toBe("~24m left");
    expect(formatRemainingWatchTime(12, 12)).toBeNull();

    const anime = makeAnime({
      id: 1,
      episodesWatched: 6,
      episodesTotal: 12,
      userStartDate: "2024-01-10",
      userFinishDate: null,
    });

    invokeMock.mockImplementation((cmd: string, args?: { patch?: Partial<AnimeEntry> }) => {
      if (cmd === "get_anime_detail") {
        return Promise.resolve({ entry: anime, override: null, localFiles: [], cachedBannerPath: null });
      }
      if (cmd === "update_anime_entry") {
        return Promise.resolve({ ...anime, ...(args?.patch ?? {}) });
      }
      if (cmd === "get_related_titles" || cmd === "get_similar_anime") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    useAppStore.setState({ animeList: [anime], selectedAnimeId: 1 });
    render(<AnimeDetailModal />);

    await screen.findByTestId("detail-remaining-watch-time");
    expect(screen.getByTestId("detail-remaining-watch-time")).toHaveTextContent("~2.4h left");

    const finishInput = screen.getByLabelText("Finish Date");
    fireEvent.change(finishInput, { target: { value: "2024-03-22" } });
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("update_anime_entry", {
        animeId: 1,
        patch: { userFinishDate: "2024-03-22" },
      });
    });
  });

  it("filters Completed & On Hold buckets by Year and Season in AnimeListPage", () => {
    const show2023Fall = makeAnime({
      id: 1,
      title: "Frieren",
      status: "completed",
      season: "fall",
      seasonYear: 2023,
    });
    const show2011Spring = makeAnime({
      id: 2,
      title: "Steins;Gate",
      serviceId: "9253",
      malId: 9253,
      status: "completed",
      season: "spring",
      seasonYear: 2011,
    });

    useAppStore.setState({ animeList: [show2023Fall, show2011Spring] });
    render(<AnimeListPage />);

    fireEvent.click(screen.getByRole("tab", { name: /Completed/i }));
    expect(screen.getByRole("button", { name: "Frieren" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Steins;Gate" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Filter by year"), { target: { value: "2011" } });
    expect(screen.queryByRole("button", { name: "Frieren" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Steins;Gate" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Filter by season"), { target: { value: "fall" } });
    expect(screen.queryByRole("button", { name: "Steins;Gate" })).not.toBeInTheDocument();
  });

  it("opens YouTube Trailer/PV search from CatalogPreviewModal and exports backup from SettingsPage", async () => {
    const catalogItem: CatalogAnime = {
      service: "myAnimeList",
      serviceId: "52991",
      malId: 52991,
      title: "Sousou no Frieren",
      titleEnglish: "Frieren",
      synopsis: "Test",
      episodesTotal: 28,
      score: 9.3,
      genres: ["Fantasy"],
      studio: "Madhouse",
      season: "fall",
      seasonYear: 2023,
      coverUrl: null,
      bannerUrl: null,
    };

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_related_titles") return Promise.resolve([]);
      if (cmd === "open_external_url") return Promise.resolve(null);
      if (cmd === "export_local_backup") {
        return Promise.resolve({
          path: "C:\\Backups\\beryl.json",
          format: "json",
          animeCount: 12,
          mangaCount: 3,
          overrideCount: 2,
          bytesWritten: 2048,
        });
      }
      if (cmd === "get_settings") return Promise.resolve(null);
      if (cmd === "get_auth_status") return Promise.resolve(null);
      if (cmd === "get_cache_stats") return Promise.resolve(null);
      if (cmd === "get_app_version") return Promise.resolve("1.1.7");
      return Promise.resolve(null);
    });

    useAppStore.setState({ previewCatalogAnime: catalogItem });
    const { unmount } = render(<CatalogPreviewModal />);
    fireEvent.click(screen.getByRole("button", { name: "Watch Sousou no Frieren trailer on YouTube" }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("open_external_url", {
        url: expect.stringContaining("youtube.com/results?search_query="),
      });
    });
    unmount();

    // SettingsPage backup export
    saveDialogMock.mockResolvedValue("C:\\Backups\\beryl.json");
    render(<SettingsPage />);
    const appNavBtn = await screen.findByRole("button", { name: "Application" });
    fireEvent.click(appNavBtn);
    const exportBtn = await screen.findByRole("button", { name: "Export JSON" });
    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("export_local_backup", {
        format: "json",
        targetPath: "C:\\Backups\\beryl.json",
      });
    });
  });
});
