import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getLocalBroadcastSchedule } from "../../lib/animeHelpers";
import { formatRemainingChapters } from "../../lib/mangaHelpers";
import { buildActivityHeatmap } from "../../lib/statsHelpers";
import { clearTabState } from "../../lib/tabStateCache";
import type {
  AnimeEntry,
  CatalogAnime,
  HistoryEvent,
  LibraryStats,
  MangaEntry,
  MangaStats,
  PlaybackState,
  UnmatchedPlayback,
} from "../../lib/types";
import { AnimeListPage } from "../../pages/AnimeListPage";
import { CurrentlyWatchingPage } from "../../pages/CurrentlyWatchingPage";
import { DiscoverPage } from "../../pages/DiscoverPage";
import { MangaListPage } from "../../pages/MangaListPage";
import { StatisticsPage } from "../../pages/StatisticsPage";
import { useAppStore } from "../../store/appStore";
import { AnimeCard } from "../AnimeCard";
import { AnimeCompactTable } from "../AnimeCompactTable";
import { MangaCard } from "../MangaCard";
import { MangaCompactTable } from "../MangaCompactTable";
import { NowPlayingBanner } from "../NowPlayingBanner";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
  save: vi.fn(),
}));

function makeAnime(overrides: Partial<AnimeEntry> = {}): AnimeEntry {
  return {
    id: 1,
    service: "myAnimeList",
    serviceId: "52991",
    malId: 52991,
    title: "Sousou no Frieren",
    titleEnglish: "Frieren: Beyond Journey's End",
    titleNative: "葬送のフリーレン",
    synonyms: [],
    status: "watching",
    episodesWatched: 5,
    episodesTotal: 28,
    score: 9,
    meanScore: 9.31,
    synopsis: "An elf mage travels north.",
    genres: ["Adventure", "Fantasy"],
    studio: "Madhouse",
    season: "fall",
    seasonYear: 2023,
    coverUrl: null,
    bannerUrl: null,
    localEpisodes: [],
    notes: null,
    updatedAt: 1_700_000_000,
    airingStatus: "currentlyAiring",
    startDate: "2023-09-29",
    endDate: null,
    nextAiringEpisode: null,
    nextAiringAt: null,
    isRewatching: false,
    numTimesRewatched: 0,
    mediaType: "tv",
    broadcastDay: null,
    broadcastTime: null,
    customTags: [],
    ...overrides,
  };
}

function makeManga(overrides: Partial<MangaEntry> = {}): MangaEntry {
  return {
    id: 101,
    service: "myAnimeList",
    serviceId: "126287",
    malId: 126287,
    title: "Sousou no Frieren",
    titleEnglish: "Frieren: Beyond Journey's End",
    titleNative: "葬送のフリーレン",
    synonyms: [],
    status: "reading",
    chaptersRead: 152,
    chaptersTotal: 202,
    volumesRead: 12,
    volumesTotal: 15,
    score: 9,
    meanScore: 8.85,
    synopsis: "An elf mage travels north.",
    genres: ["Adventure", "Fantasy"],
    authors: ["Yamada, Kanehito"],
    mediaType: "manga",
    publishingStatus: "currentlyPublishing",
    startDate: "2020-04-28",
    endDate: null,
    coverUrl: null,
    notes: null,
    updatedAt: 1_700_000_000,
    readUrl: "https://mangadex.org/title/frieren",
    customTags: [],
    ...overrides,
  };
}

function makePlayback(overrides: Partial<PlaybackState> = {}): PlaybackState {
  return {
    animeId: 1,
    animeTitle: "Sousou no Frieren",
    coverUrl: null,
    episode: 6,
    playerName: "mpv",
    rawTitle: "[SubsPlease] Sousou no Frieren - 06 (1080p).mkv",
    parsedTitle: "Sousou no Frieren",
    isPaused: false,
    remainingSecs: 120,
    totalDelaySecs: 120,
    committed: false,
    isRewatch: false,
    ...overrides,
  };
}

describe("TodoBatchFourFeatures", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    clearTabState();
    useAppStore.setState({
      activeTab: "currentlyWatching",
      discoverSubTab: "seasons",
      globalSearch: "",
      animeList: [],
      mangaList: [],
      playbackState: null,
      unmatchedPlayback: null,
      selectedAnimeId: null,
      selectedMangaId: null,
      toasts: [],
      initialLoadDone: true,
      isLoadingAnimeList: false,
      isLoadingMangaList: false,
      settings: {
        activeService: "myAnimeList",
        autoSyncOnStartup: false,
        malClientId: null,
        anilistClientId: null,
        libraryFolders: [],
        liveWatchEnabled: false,
        videoExtensions: [".mkv"],
        recognitionEnabled: true,
        recognitionDelaySecs: 120,
        recognitionSilentUpdate: false,
        allowedPlayers: [],
        blockedProcesses: [],
        nyaaBaseUrl: "https://nyaa.si",
        torrentHandoffMode: "default",
        qbittorrentUrl: null,
        qbittorrentUsername: null,
        qbittorrentPassword: null,
        qbittorrentSavePath: null,
        minimizeToTray: true,
        launchOnStartup: false,
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("ticks NowPlaying countdown smoothly every second and freezes while paused", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-30T12:00:00Z"));

    const pb = makePlayback({ remainingSecs: 120, totalDelaySecs: 120, isPaused: false });
    useAppStore.setState({ animeList: [makeAnime()], playbackState: pb });

    const { rerender } = render(<NowPlayingBanner />);
    expect(screen.getByTestId("now-playing-countdown")).toHaveTextContent("02:00");
    expect(screen.getByTestId("now-playing-progress-bar")).toHaveClass("transition-[width]");

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByTestId("now-playing-countdown")).toHaveTextContent("01:59");

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByTestId("now-playing-countdown")).toHaveTextContent("01:58");

    // Pausing stops the local countdown from ticking further
    act(() => {
      useAppStore.setState({
        playbackState: { ...pb, remainingSecs: 118, isPaused: true },
      });
    });
    rerender(<NowPlayingBanner />);
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByTestId("now-playing-countdown")).toHaveTextContent("01:58");
  });

  it("places MAL score + Nyaa above chapter/volume steppers and displays remaining chapters hint", () => {
    expect(formatRemainingChapters(152, 202)).toBe("50 ch left");
    expect(formatRemainingChapters(202, 202)).toBeNull();
    expect(formatRemainingChapters(15, null)).toBeNull();

    const manga = makeManga({ chaptersRead: 152, chaptersTotal: 202 });
    useAppStore.setState({ mangaList: [manga] });

    const { unmount } = render(<MangaCard entry={manga} variant="grid" />);
    const metaRow = screen.getByTestId("manga-footer-meta-row");
    const stepperRow = screen.getByTestId("manga-footer-stepper-row");
    expect(metaRow.compareDocumentPosition(stepperRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId("remaining-chapters-hint")).toHaveTextContent("- 50 ch left");
    unmount();

    render(<MangaCompactTable entries={[manga]} />);
    expect(screen.getByTestId("table-remaining-chapters-hint")).toHaveTextContent("- 50 ch left");
  });

  it("shows Rewatch #N badge on anime cards and compact table rows when isRewatching is enabled", () => {
    const rewatch = makeAnime({ isRewatching: true, numTimesRewatched: 1 });
    const firstWatch = makeAnime({ id: 2, title: "Dandadan", isRewatching: false });
    useAppStore.setState({ animeList: [rewatch, firstWatch] });

    const { unmount: unmountGrid } = render(<AnimeCard entry={rewatch} variant="grid" />);
    expect(screen.getByTestId("rewatch-badge")).toHaveTextContent("Rewatch #2");
    unmountGrid();

    const { unmount: unmountList } = render(<AnimeCard entry={rewatch} variant="list" />);
    expect(screen.getByTestId("rewatch-badge")).toHaveTextContent("Rewatch #2");
    unmountList();

    render(<AnimeCompactTable entries={[rewatch, firstWatch]} />);
    const badges = screen.getAllByTestId("rewatch-badge");
    expect(badges).toHaveLength(1);
    expect(badges[0]).toHaveTextContent("Rewatch #2");
  });

  it("filters Discover Seasons down to tracked shows with My Season Lineup toggle", async () => {
    const trackedShow = makeAnime({ id: 1, serviceId: "52991", malId: 52991, title: "Sousou no Frieren" });
    useAppStore.setState({ animeList: [trackedShow], discoverSubTab: "seasons" });

    const seasonItems: CatalogAnime[] = [
      {
        service: "myAnimeList",
        serviceId: "52991",
        malId: 52991,
        title: "Sousou no Frieren",
        titleEnglish: null,
        synopsis: null,
        episodesTotal: 28,
        score: 9.3,
        genres: ["Fantasy"],
        studio: "Madhouse",
        season: "fall",
        seasonYear: 2026,
        coverUrl: null,
        bannerUrl: null,
      },
      {
        service: "myAnimeList",
        serviceId: "99999",
        malId: 99999,
        title: "Untracked Seasonal Show",
        titleEnglish: null,
        synopsis: null,
        episodesTotal: 12,
        score: 7.5,
        genres: ["Comedy"],
        studio: "CloverWorks",
        season: "fall",
        seasonYear: 2026,
        coverUrl: null,
        bannerUrl: null,
      },
    ];

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "fetch_season") {
        return Promise.resolve({
          items: seasonItems,
          currentPage: 1,
          perPage: 30,
          hasNextPage: false,
          lastPage: 1,
        });
      }
      return Promise.resolve([]);
    });

    render(<DiscoverPage />);

    expect(await screen.findByRole("button", { name: "Sousou no Frieren" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Untracked Seasonal Show" })).toBeInTheDocument();

    const toggle = screen.getByTestId("my-season-lineup-toggle");
    expect(toggle).toHaveTextContent("(1)");
    fireEvent.click(toggle);

    expect(screen.getByRole("button", { name: "Sousou no Frieren" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Untracked Seasonal Show" }),
    ).not.toBeInTheDocument();
  });

  it("appends one-line episode notes and supports manual playback matching with custom alias", async () => {
    const frieren = makeAnime({ id: 1, title: "Sousou no Frieren", notes: "Great OP" });
    const dandadan = makeAnime({ id: 2, serviceId: "57334", malId: 57334, title: "Dandadan" });
    const pb = makePlayback({ animeId: 1, episode: 6, parsedTitle: "Dan Da Dan" });

    useAppStore.setState({ animeList: [frieren, dandadan], playbackState: pb });

    invokeMock.mockImplementation((cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "update_anime_entry") {
        const patch = (args?.patch ?? {}) as { notes?: string };
        return Promise.resolve({ ...frieren, notes: patch.notes ?? frieren.notes });
      }
      if (cmd === "manual_match_playback") {
        return Promise.resolve({
          ...pb,
          animeId: 2,
          animeTitle: "Dandadan",
          episode: 4,
        });
      }
      return Promise.resolve(null);
    });

    const { unmount } = render(<NowPlayingBanner />);

    // Append one-line episode note
    const noteInput = screen.getByLabelText("Add note for Episode 6");
    fireEvent.change(noteInput, { target: { value: "Aura scene was incredible" } });
    fireEvent.submit(screen.getByTestId("now-playing-note-form"));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("update_anime_entry", {
        animeId: 1,
        patch: { notes: "Great OP\nEp 6: Aura scene was incredible" },
      });
    });

    // Reassign mismatched playback with custom alias
    fireEvent.click(screen.getByRole("button", { name: "Fix playback match" }));
    const panel = screen.getByTestId("manual-match-panel");
    fireEvent.change(within(panel).getByLabelText("Select anime to match"), {
      target: { value: "2" },
    });
    fireEvent.change(within(panel).getByLabelText("Matched episode number"), {
      target: { value: "4" },
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Match" }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("manual_match_playback", {
        animeId: 2,
        episode: 4,
        saveAlias: true,
        alias: "Dan Da Dan",
      });
    });
    unmount();

    // Unrecognized playback state
    const unmatched: UnmatchedPlayback = {
      rawTitle: "[SubsPlease] Mysterious Show - 03 (1080p).mkv",
      parsedTitle: "Mysterious Show",
      parsedEpisode: 3,
      playerName: "VLC",
      isPaused: false,
    };
    useAppStore.setState({ playbackState: null, unmatchedPlayback: unmatched });

    render(<NowPlayingBanner />);
    expect(screen.getByTestId("now-playing-unmatched")).toHaveTextContent("Mysterious Show");
    fireEvent.click(screen.getByRole("button", { name: "Match Anime" }));
    expect(screen.getByTestId("manual-match-panel")).toBeInTheDocument();
  });

  it("renders 12-month Watch & Read Activity Heatmap in StatisticsPage with hover tooltip", async () => {
    const today = new Date();
    const todayTs = Math.floor(today.getTime() / 1000);
    const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

    const events: HistoryEvent[] = [
      {
        id: 1,
        service: "myAnimeList",
        animeId: 1,
        animeTitle: "Sousou no Frieren",
        kind: "episode",
        source: "auto",
        details: "Episode 3 -> 5",
        timestamp: todayTs,
      },
      {
        id: 2,
        service: "myAnimeList",
        animeId: null,
        animeTitle: "Berserk",
        kind: "manga_chapter",
        source: "manual",
        details: "Chapter 10 -> 14",
        timestamp: todayTs,
      },
    ];

    const summary = buildActivityHeatmap(events, today);
    expect(summary.totalEpisodes).toBe(2);
    expect(summary.totalChapters).toBe(4);
    expect(summary.activeDays).toBe(1);

    const stats: LibraryStats = {
      totalAnime: 1,
      totalEpisodesWatched: 5,
      estimatedDaysWatched: 0.1,
      meanScore: 9,
      scoredCount: 1,
      statusCounts: { watching: 1, completed: 0, onHold: 0, dropped: 0, planToWatch: 0 },
      scoreDistribution: [{ score: 9, count: 1 }],
      topGenres: [{ genre: "Fantasy", count: 1 }],
    };
    const mangaStats: MangaStats = {
      totalManga: 1,
      totalChaptersRead: 14,
      totalVolumesRead: 1,
      meanScore: 9,
      scoredCount: 1,
      statusCounts: { reading: 1, completed: 0, onHold: 0, dropped: 0, planToRead: 0 },
      scoreDistribution: [{ score: 9, count: 1 }],
      topGenres: [],
    };

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_statistics") return Promise.resolve(stats);
      if (cmd === "get_manga_statistics") return Promise.resolve(mangaStats);
      if (cmd === "get_history") return Promise.resolve(events);
      return Promise.resolve([]);
    });

    render(<StatisticsPage />);

    const heatmap = await screen.findByTestId("activity-heatmap");
    expect(within(heatmap).getByText("2 ep")).toBeInTheDocument();
    expect(within(heatmap).getByText("4 ch")).toBeInTheDocument();

    const cell = screen.getByTestId(`heatmap-cell-${todayKey}`);
    fireEvent.mouseEnter(cell);
    expect(screen.getByTestId("heatmap-hover-readout")).toHaveTextContent(
      /2 episodes watched · 4 chapters read/,
    );
  });

  it("displays local airing badges, airing day strip filter, and Group by day on Currently Watching", () => {
    const now = Date.now();
    const todayScheduleShow = makeAnime({
      id: 1,
      title: "Airing Today Show",
      airingStatus: "currentlyAiring",
      nextAiringAt: Math.floor((now + 2 * 3600 * 1000) / 1000),
    });
    const tomorrowScheduleShow = makeAnime({
      id: 2,
      serviceId: "2",
      malId: 2,
      title: "Airing Tomorrow Show",
      airingStatus: "currentlyAiring",
      nextAiringAt: Math.floor((now + 26 * 3600 * 1000) / 1000),
    });
    const malBroadcastSample = getLocalBroadcastSchedule(
      {
        airingStatus: "currentlyAiring",
        broadcastDay: "friday",
        broadcastTime: "23:00",
        nextAiringAt: null,
      },
      now,
    );
    expect(malBroadcastSample).not.toBeNull();
    expect(malBroadcastSample?.localTime).toMatch(/^\d{2}:\d{2}$/);

    useAppStore.setState({ animeList: [todayScheduleShow, tomorrowScheduleShow] });
    render(<CurrentlyWatchingPage />);

    const strip = screen.getByTestId("airing-day-strip");
    expect(within(strip).getByRole("button", { name: /Today/ })).toBeInTheDocument();
    expect(within(strip).getByRole("button", { name: /Tomorrow/ })).toBeInTheDocument();

    // Filter to Today only
    fireEvent.click(within(strip).getByRole("button", { name: /Today/ }));
    expect(screen.getByRole("button", { name: "Airing Today Show" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Airing Tomorrow Show" }),
    ).not.toBeInTheDocument();

    // Reset to All and toggle Group by day
    fireEvent.click(within(strip).getByRole("button", { name: /All/ }));
    fireEvent.click(screen.getByTestId("group-by-airing-day-toggle"));
    expect(screen.getByRole("heading", { name: "Today" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Tomorrow" })).toBeInTheDocument();
  });

  it("filters Anime List and Manga List by local custom tags", () => {
    const animeA = makeAnime({ id: 1, title: "Comfort Show", customTags: ["Comfort", "Watch next"] });
    const animeB = makeAnime({ id: 2, serviceId: "2", malId: 2, title: "Action Show", customTags: ["With friends"] });
    useAppStore.setState({ animeList: [animeA, animeB] });

    const { unmount: unmountAnime } = render(<AnimeListPage />);
    const animeTagBar = screen.getByTestId("anime-tag-filter-bar");
    fireEvent.click(within(animeTagBar).getByRole("button", { name: /Comfort/ }));
    expect(screen.getByRole("button", { name: "Comfort Show" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Action Show" })).not.toBeInTheDocument();
    unmountAnime();

    const mangaA = makeManga({ id: 101, title: "Cozy Manga", customTags: ["Comfort"] });
    const mangaB = makeManga({ id: 102, serviceId: "102", malId: 102, title: "Dark Manga", customTags: ["Binge"] });
    useAppStore.setState({ mangaList: [mangaA, mangaB] });

    render(<MangaListPage />);
    const mangaTagBar = screen.getByTestId("manga-tag-filter-bar");
    fireEvent.click(within(mangaTagBar).getByRole("button", { name: /Binge/ }));
    expect(screen.getByRole("button", { name: "Dark Manga" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cozy Manga" })).not.toBeInTheDocument();
  });
});
