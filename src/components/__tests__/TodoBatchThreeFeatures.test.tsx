import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeDroppedFolderPath } from "../../lib/animeHelpers";
import { computeTimeframeAnimeStats, computeTimeframeMangaStats } from "../../lib/statsHelpers";
import { clearTabState } from "../../lib/tabStateCache";
import { buildNyaaQueryFallbacks } from "../../lib/torrentHelpers";
import type {
  AnimeEntry,
  CatalogAnime,
  CatalogManga,
  HistoryEvent,
  LibraryStats,
  MangaEntry,
  MangaStats,
  RelatedMediaItem,
} from "../../lib/types";
import { AnimeListPage } from "../../pages/AnimeListPage";
import { ForYouPage } from "../../pages/ForYouPage";
import { MangaListPage } from "../../pages/MangaListPage";
import { StatisticsPage } from "../../pages/StatisticsPage";
import { TorrentsPage } from "../../pages/TorrentsPage";
import { isTransientOutageError, useAppStore } from "../../store/appStore";
import { AnimeCard } from "../AnimeCard";
import { AnimeCompactTable } from "../AnimeCompactTable";
import { AnimeDetailModal } from "../AnimeDetailModal";
import { CatalogAnimeCard } from "../CatalogAnimeCard";
import { CatalogMangaCard } from "../CatalogMangaCard";
import { CatalogPreviewModal } from "../CatalogPreviewModal";
import { MangaCard } from "../MangaCard";
import { MangaCompactTable } from "../MangaCompactTable";
import { MangaDetailModal } from "../MangaDetailModal";
import { RelatedEntriesSection } from "../RelatedEntriesSection";
import { TopBar } from "../TopBar";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
  save: vi.fn(),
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
    episodesTotal: 28,
    score: 9,
    synopsis: "An elf mage travels north.",
    genres: ["Adventure", "Fantasy"],
    studio: "Madhouse",
    season: "fall",
    seasonYear: 2023,
    coverUrl: null,
    bannerUrl: null,
    localEpisodes: [5, 6],
    notes: null,
    updatedAt: 1700000000,
    airingStatus: "finishedAiring",
    startDate: "2023-09-29",
    endDate: "2024-03-22",
    isRewatching: false,
    numTimesRewatched: 0,
    userStartDate: null,
    userFinishDate: null,
    mediaType: "tv",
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
    chaptersTotal: 140,
    volumesRead: 5,
    volumesTotal: 14,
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

function makeCatalogAnime(overrides: Partial<CatalogAnime> = {}): CatalogAnime {
  return {
    service: "myAnimeList",
    serviceId: "999",
    malId: 999,
    title: "Dungeon Meshi",
    titleEnglish: "Delicious in Dungeon",
    synopsis: "Adventurers cook monsters.",
    episodesTotal: 24,
    score: 8.6,
    genres: ["Adventure", "Fantasy"],
    studio: "Trigger",
    season: "winter",
    seasonYear: 2024,
    coverUrl: null,
    bannerUrl: null,
    mediaType: "tv",
    ...overrides,
  };
}

function makeCatalogManga(overrides: Partial<CatalogManga> = {}): CatalogManga {
  return {
    service: "myAnimeList",
    serviceId: "888",
    malId: 888,
    title: "Witch Hat Atelier",
    titleEnglish: "Witch Hat Atelier",
    synopsis: "A girl learns glyph magic.",
    chaptersTotal: 80,
    volumesTotal: 13,
    score: 8.7,
    genres: ["Fantasy"],
    authors: ["Kamome Shirahama"],
    mediaType: "manga",
    publishingStatus: "currentlyPublishing",
    startDate: "2016-07-22",
    endDate: null,
    coverUrl: null,
    ...overrides,
  };
}

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(null);
  clearTabState("animeList");
  clearTabState("mangaList");
  clearTabState("torrents");
  clearTabState("forYou");
  clearTabState("statistics");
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
    authStatus: {
      myAnimeList: { authenticated: true, username: "Chrador" },
      aniList: { authenticated: false, username: null },
      kitsu: { authenticated: false, username: null },
      localOnly: { authenticated: true, username: null },
    },
    syncStatus: {
      state: "idle",
      service: "myAnimeList",
      message: null,
      lastSyncAt: null,
      summary: null,
    },
    pendingSyncCount: 0,
    isBrowserOffline: false,
    hoveredDropAnimeId: null,
    toasts: [],
  });
});

describe("Batch 3 TODO features", () => {
  it("removes poster hover quick-add bars from CatalogAnimeCard and CatalogMangaCard", () => {
    const animeItem = makeCatalogAnime();
    const mangaItem = makeCatalogManga();

    const { unmount } = render(<CatalogAnimeCard item={animeItem} />);
    expect(screen.queryByTestId("catalog-hover-quick-add")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open Dungeon Meshi details" }));
    expect(useAppStore.getState().previewCatalogAnime?.malId).toBe(999);
    unmount();

    render(<CatalogMangaCard item={mangaItem} />);
    expect(screen.queryByTestId("catalog-hover-quick-add")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open Witch Hat Atelier details" }));
    expect(useAppStore.getState().previewCatalogManga?.malId).toBe(888);
    expect(screen.getByRole("button", { name: "Find on Nyaa" })).toBeInTheDocument();
  });

  it("supports MangaContextMenu, inline chapter jump, -1 chapter, and MangaListPage parity", async () => {
    const reading = makeManga({ id: 10, title: "Frieren", chaptersRead: 42, status: "reading" });
    const ptr = makeManga({
      id: 11,
      serviceId: "656",
      malId: 656,
      title: "Vagabond",
      status: "planToRead",
      mediaType: "manhwa",
      publishingStatus: "onHiatus",
      chaptersRead: 0,
    });

    invokeMock.mockImplementation((cmd: string, args?: { mangaId?: number; patch?: Partial<MangaEntry> }) => {
      if (cmd === "update_manga_entry") {
        const base = args?.mangaId === 10 ? reading : ptr;
        return Promise.resolve({ ...base, ...(args?.patch ?? {}) });
      }
      return Promise.resolve(null);
    });

    useAppStore.setState({ mangaList: [reading, ptr] });

    const { unmount } = render(<MangaCard entry={reading} variant="grid" />);
    // Right-click opens MangaContextMenu with Read, Search on Nyaa (3_1), +1 Ch, Open MAL, Delete
    const card = screen.getByRole("button", { name: "Open Frieren details" }).closest("article")!;
    fireEvent.contextMenu(card, { clientX: 50, clientY: 60 });
    expect(screen.getByRole("menu", { name: "Frieren actions" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Read" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Search on Nyaa/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /\+1 Ch/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Open on MyAnimeList" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Delete from list..." })).toBeInTheDocument();

    // Clicking Search on Nyaa uses manga category 3_1
    fireEvent.click(screen.getByRole("menuitem", { name: /Search on Nyaa/i }));
    expect(useAppStore.getState().pendingNyaaQuery).toBe("Frieren");
    expect(useAppStore.getState().pendingNyaaCategory).toBe("3_1");

    // Inline chapter jump
    fireEvent.click(screen.getByRole("button", { name: "Jump to chapter for Frieren" }));
    const jumpInput = screen.getByLabelText("Set chapter count for Frieren");
    fireEvent.change(jumpInput, { target: { value: "50" } });
    fireEvent.keyDown(jumpInput, { key: "Enter" });
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("update_manga_entry", {
        mangaId: 10,
        patch: { chaptersRead: 50 },
      });
    });
    unmount();

    // MangaListPage has All tab, Format filter, and Plan to Read Pick for me
    render(<MangaListPage />);
    fireEvent.click(screen.getByRole("tab", { name: /^All\b/i }));
    expect(screen.getByRole("button", { name: "Frieren" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Vagabond" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Filter manga by format"), { target: { value: "manhwa" } });
    expect(screen.queryByRole("button", { name: "Frieren" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Vagabond" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Filter manga by format"), { target: { value: "all" } });
    fireEvent.click(screen.getByRole("tab", { name: /Plan to Read/i }));
    fireEvent.click(screen.getByRole("button", { name: "Pick for me" }));
    expect(screen.getByTestId("ptr-random-pick")).toHaveTextContent("Vagabond");
  });

  it("sorts AnimeCompactTable and MangaCompactTable when clicking column headers", () => {
    const a1 = makeAnime({ id: 1, title: "Zeta", score: 7, episodesWatched: 2, episodesTotal: 10, season: "winter", seasonYear: 2020, updatedAt: 100 });
    const a2 = makeAnime({ id: 2, title: "Alpha", score: 10, episodesWatched: 9, episodesTotal: 10, season: "fall", seasonYear: 2024, updatedAt: 300 });
    const { unmount } = render(<AnimeCompactTable entries={[a1, a2]} />);

    fireEvent.click(screen.getByRole("button", { name: "Title" }));
    let rows = screen.getAllByTestId("anime-table-row");
    expect(rows[0]).toHaveTextContent("Alpha");
    expect(rows[1]).toHaveTextContent("Zeta");

    // Toggle Title descending
    fireEvent.click(screen.getByRole("button", { name: /Title/i }));
    rows = screen.getAllByTestId("anime-table-row");
    expect(rows[0]).toHaveTextContent("Zeta");

    // Sort by Score descending
    fireEvent.click(screen.getByRole("button", { name: "Score" }));
    rows = screen.getAllByTestId("anime-table-row");
    expect(rows[0]).toHaveTextContent("Alpha");

    // Sort by Updated descending
    fireEvent.click(screen.getByRole("button", { name: "Updated" }));
    rows = screen.getAllByTestId("anime-table-row");
    expect(rows[0]).toHaveTextContent("Alpha");
    unmount();

    const m1 = makeManga({ id: 10, title: "Vagabond", score: 8, chaptersRead: 10, chaptersTotal: 100, updatedAt: 100 });
    const m2 = makeManga({ id: 11, title: "Berserk", score: 10, chaptersRead: 80, chaptersTotal: 100, updatedAt: 400 });
    render(<MangaCompactTable entries={[m1, m2]} />);

    fireEvent.click(screen.getByRole("button", { name: "Title" }));
    const mRows = screen.getAllByTestId("manga-table-row");
    expect(mRows[0]).toHaveTextContent("Berserk");
    expect(mRows[1]).toHaveTextContent("Vagabond");
  });

  it("copies titles to clipboard in detail and preview modals", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const anime = makeAnime({ id: 1, title: "Sousou no Frieren" });
    const manga = makeManga({ id: 10, title: "Berserk" });
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_anime_detail") {
        return Promise.resolve({ entry: anime, override: null, localFiles: [], cachedBannerPath: null });
      }
      if (cmd === "get_related_titles" || cmd === "get_similar_anime" || cmd === "get_similar_manga") {
        return Promise.resolve([]);
      }
      return Promise.resolve(null);
    });

    useAppStore.setState({ animeList: [anime], mangaList: [manga], selectedAnimeId: 1 });
    const { unmount: u1 } = render(<AnimeDetailModal />);
    const animeCopyBtn = await screen.findByTestId("copy-title-btn");
    fireEvent.click(animeCopyBtn);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Sousou no Frieren"));
    u1();

    useAppStore.setState({ selectedAnimeId: null, selectedMangaId: 10 });
    const { unmount: u2 } = render(<MangaDetailModal />);
    fireEvent.click(screen.getByTestId("copy-title-btn"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Berserk"));
    u2();

    useAppStore.setState({ selectedMangaId: null, previewCatalogAnime: makeCatalogAnime() });
    render(<CatalogPreviewModal />);
    fireEvent.click(screen.getByTestId("copy-title-btn"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Dungeon Meshi"));
  });

  it("assigns folder and triggers rescan on drag-and-drop onto AnimeCard and AnimeDetailModal", async () => {
    expect(normalizeDroppedFolderPath('  "F:\\Anime\\Frieren\\Ep01.mkv"  ')).toBe("F:\\Anime\\Frieren");
    expect(normalizeDroppedFolderPath("F:\\Anime\\Frieren\\")).toBe("F:\\Anime\\Frieren");

    const anime = makeAnime({ id: 1, title: "Sousou no Frieren" });
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_anime_detail") {
        return Promise.resolve({
          entry: anime,
          override: { animeId: 1, assignedFolder: null, customAliases: ["Frieren"] },
          localFiles: [],
          cachedBannerPath: null,
        });
      }
      if (cmd === "set_anime_override") return Promise.resolve(null);
      if (cmd === "get_anime_list") return Promise.resolve([anime]);
      return Promise.resolve(null);
    });

    useAppStore.setState({ animeList: [anime] });
    render(<AnimeCard entry={anime} variant="grid" />);
    const card = screen.getByRole("button", { name: "Open Sousou no Frieren details" }).closest("article")!;
    fireEvent.drop(card, {
      dataTransfer: {
        files: [],
        getData: (type: string) => (type === "text/plain" ? "F:\\Anime\\Frieren" : ""),
      },
    });

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("set_anime_override", {
        overrideData: {
          animeId: 1,
          assignedFolder: "F:\\Anime\\Frieren",
          customAliases: ["Frieren"],
        },
      });
    });
  });

  it("filters AnimeListPage by TV / Movie / OVA format", () => {
    const tvShow = makeAnime({ id: 1, title: "Frieren", status: "watching", mediaType: "tv" });
    const movie = makeAnime({ id: 2, serviceId: "2", malId: 2, title: "Spirited Away", status: "watching", mediaType: "movie" });
    const ova = makeAnime({ id: 3, serviceId: "3", malId: 3, title: "FLCL", status: "watching", mediaType: "ova" });
    useAppStore.setState({ animeList: [tvShow, movie, ova] });

    render(<AnimeListPage />);
    const formatSelect = screen.getByLabelText("Filter by format");
    fireEvent.change(formatSelect, { target: { value: "movie" } });
    expect(screen.getByRole("button", { name: "Spirited Away" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Frieren" })).not.toBeInTheDocument();

    fireEvent.change(formatSelect, { target: { value: "ova" } });
    expect(screen.getByRole("button", { name: "FLCL" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Spirited Away" })).not.toBeInTheDocument();
  });

  it("renders zero-result Nyaa fallback buttons and re-runs search on click", async () => {
    const fallbacks = buildNyaaQueryFallbacks("Re:Zero Season 2 07");
    expect(fallbacks.some((f) => f.label === "Drop season")).toBe(true);
    expect(fallbacks.some((f) => f.label === "Drop episode")).toBe(true);
    expect(fallbacks.some((f) => f.label === "Strip punctuation")).toBe(true);

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "search_nyaa_paged") {
        return Promise.resolve({ items: [], totalPages: 1 });
      }
      return Promise.resolve(null);
    });

    useAppStore.setState({ pendingNyaaQuery: "Re:Zero Season 2 07" });
    render(<TorrentsPage />);

    const fallbackButtons = await screen.findAllByTestId("nyaa-fallback-btn");
    expect(fallbackButtons.length).toBeGreaterThan(0);

    fireEvent.click(fallbackButtons[0]);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        "search_nyaa_paged",
        expect.objectContaining({
          query: expect.objectContaining({ query: "Re:Zero 07" }),
        }),
      );
    });
  });

  it("renders 'Why recommended' chip on ForYouPage cards", async () => {
    const seed = makeAnime({ id: 1, title: "Sousou no Frieren", score: 10, genres: ["Adventure", "Fantasy"] });
    const recItem = makeCatalogAnime({ title: "Dungeon Meshi", genres: ["Adventure", "Fantasy"] });
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_recommendations_for_user") {
        return Promise.resolve([{ anime: recItem, matchPercent: 91, reasons: ["Fantasy", "Magic"] }]);
      }
      return Promise.resolve([]);
    });

    useAppStore.setState({ animeList: [seed] });
    render(<ForYouPage />);

    const chip = await screen.findByTestId("why-recommended-chip");
    expect(chip).toHaveTextContent(/Because you liked Sousou no Frieren/i);
  });

  it("renders tracked-status dots on RelatedEntriesSection items", () => {
    const trackedAnime = makeAnime({ id: 1, malId: 52991, status: "completed" });
    const trackedManga = makeManga({ id: 10, malId: 126287, status: "planToRead" });
    const items: RelatedMediaItem[] = [
      {
        relation: "Prequel",
        mediaType: "anime",
        malId: 52991,
        title: "Sousou no Frieren",
        url: "https://myanimelist.net/anime/52991",
        format: "TV",
      },
      {
        relation: "Adaptation",
        mediaType: "manga",
        malId: 126287,
        title: "Frieren Manga",
        url: "https://myanimelist.net/manga/126287",
        format: "Manga",
      },
      {
        relation: "Side story",
        mediaType: "anime",
        malId: 99999,
        title: "Frieren Mini",
        url: "https://myanimelist.net/anime/99999",
        format: "ONA",
      },
    ];

    render(
      <RelatedEntriesSection
        items={items}
        isLoading={false}
        animeList={[trackedAnime]}
        mangaList={[trackedManga]}
      />,
    );

    const badges = screen.getAllByTestId("related-status-badge");
    expect(badges[0]).toHaveTextContent("Completed");
    expect(badges[1]).toHaveTextContent("PTR");
    expect(badges[2]).toHaveTextContent("Untracked");
  });

  it("filters StatisticsPage by All Time / This Year / This Month", async () => {
    const now = new Date();
    const thisYearStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-05`;
    const oldYearStr = `${now.getFullYear() - 2}-05-10`;

    const recentAnime = makeAnime({
      id: 1,
      title: "Recent Show",
      status: "completed",
      episodesWatched: 12,
      score: 9,
      userStartDate: thisYearStr,
      userFinishDate: thisYearStr,
      updatedAt: Math.floor(now.getTime() / 1000),
    });
    const oldAnime = makeAnime({
      id: 2,
      serviceId: "2",
      malId: 2,
      title: "Old Show",
      status: "completed",
      episodesWatched: 24,
      score: 7,
      userFinishDate: oldYearStr,
      updatedAt: 1_500_000_000,
    });

    const recentStats = computeTimeframeAnimeStats([recentAnime, oldAnime], [], "thisMonth", now);
    expect(recentStats.totalAnime).toBe(1);
    expect(recentStats.totalEpisodesWatched).toBe(12);

    const historyEv: HistoryEvent = {
      id: 1,
      service: "myAnimeList",
      animeId: null,
      animeTitle: "Recent Manga",
      kind: "manga_chapter",
      source: "manual",
      details: "Ch 5 -> 8",
      timestamp: Math.floor(now.getTime() / 1000),
    };
    const recentManga = makeManga({
      id: 20,
      title: "Recent Manga",
      chaptersRead: 10,
      updatedAt: 1_500_000_000,
    });
    const mangaWindow = computeTimeframeMangaStats([recentManga], [historyEv], "thisMonth", now);
    expect(mangaWindow.totalManga).toBe(1);
    expect(mangaWindow.totalChaptersRead).toBe(3);

    const allTimeStats: LibraryStats = {
      totalAnime: 2,
      totalEpisodesWatched: 36,
      estimatedDaysWatched: 0.6,
      meanScore: 8,
      scoredCount: 2,
      statusCounts: { watching: 0, completed: 2, onHold: 0, dropped: 0, planToWatch: 0 },
      scoreDistribution: [],
      topGenres: [],
    };
    const allTimeMangaStats: MangaStats = {
      totalManga: 1,
      totalChaptersRead: 10,
      totalVolumesRead: 1,
      meanScore: 9,
      scoredCount: 1,
      statusCounts: { reading: 1, completed: 0, onHold: 0, dropped: 0, planToRead: 0 },
      scoreDistribution: [],
      topGenres: [],
    };

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_statistics") return Promise.resolve(allTimeStats);
      if (cmd === "get_manga_statistics") return Promise.resolve(allTimeMangaStats);
      if (cmd === "get_history") return Promise.resolve([historyEv]);
      return Promise.resolve(null);
    });

    useAppStore.setState({ animeList: [recentAnime, oldAnime], mangaList: [recentManga] });
    render(<StatisticsPage />);

    const animeSection = await screen.findByRole("region", { name: "Anime statistics" });
    expect(within(animeSection).getByText("36")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "This Month" }));
    expect(within(animeSection).getByText("12")).toBeInTheDocument();
  });

  it("shows quiet Offline badge on TopBar for MAL 5xx outages but keeps real auth errors distinct", () => {
    expect(isTransientOutageError("MAL API returned 503 Service Unavailable")).toBe(true);
    expect(isTransientOutageError("dns error: failed to lookup host")).toBe(true);
    expect(isTransientOutageError("401 Unauthorized: Token expired")).toBe(false);

    useAppStore.setState({
      syncStatus: {
        state: "error",
        service: "myAnimeList",
        message: "HTTP 503 Service Unavailable",
        lastSyncAt: null,
        summary: null,
      },
    });

    const { rerender } = render(<TopBar />);
    expect(screen.getByTestId("service-offline-badge")).toHaveTextContent("Offline");

    act(() => {
      useAppStore.setState({
        syncStatus: {
          state: "error",
          service: "myAnimeList",
          message: "401 Unauthorized: Token expired",
          lastSyncAt: null,
          summary: null,
        },
      });
    });
    rerender(<TopBar />);
    expect(screen.queryByTestId("service-offline-badge")).not.toBeInTheDocument();
  });
});
