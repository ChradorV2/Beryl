import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AnimeCharactersSection } from "../AnimeCharactersSection";
import { EntityHistorySection } from "../EntityHistorySection";
import { NowPlayingBanner } from "../NowPlayingBanner";
import { groupByScoreTier, matchesEpisodeRange } from "../../lib/animeHelpers";
import { computeYearInReview, getAvailableReviewYears } from "../../lib/statsHelpers";
import type { AnimeEntry, HistoryEvent, MangaEntry } from "../../lib/types";
import { AnimeListPage } from "../../pages/AnimeListPage";
import { MangaListPage } from "../../pages/MangaListPage";
import { StatisticsPage } from "../../pages/StatisticsPage";
import { TorrentsPage } from "../../pages/TorrentsPage";
import { useAppStore } from "../../store/appStore";

const mockTauriApi = vi.hoisted(() => ({
  manualMatchPlayback: vi.fn(),
  getEntityHistory: vi.fn(),
  getAnimeCharacters: vi.fn(),
  auditMissingSequels: vi.fn(),
  addAnimeToList: vi.fn(),
  getQbittorrentDownloads: vi.fn(),
  handoffTorrent: vi.fn(),
  getStatistics: vi.fn(),
  getMangaStatistics: vi.fn(),
  getHistory: vi.fn(),
  searchNyaaPaged: vi.fn(),
  searchNyaa: vi.fn(),
  rescanLibrary: vi.fn(),
  openExternalUrl: vi.fn(),
  createAndAssignAnimeFolder: vi.fn(),
}));

vi.mock("../../lib/tauri", () => ({
  tauriApi: mockTauriApi,
  convertFileSrc: (p: string) => p,
  TAURI_EVENTS: {},
  tauriEvents: {},
}));

function makeAnime(overrides: Partial<AnimeEntry> = {}): AnimeEntry {
  return {
    id: 1,
    service: "myAnimeList",
    serviceId: "100",
    malId: 100,
    title: "Frieren: Beyond Journey's End",
    titleEnglish: null,
    titleNative: null,
    synonyms: [],
    status: "completed",
    episodesWatched: 28,
    episodesTotal: 28,
    score: 10,
    meanScore: 9.3,
    synopsis: null,
    genres: ["Adventure", "Fantasy"],
    studio: "Madhouse",
    season: "fall",
    seasonYear: 2023,
    coverUrl: null,
    bannerUrl: null,
    localEpisodes: [],
    notes: null,
    updatedAt: 1_760_000_000,
    airingStatus: "finishedAiring",
    startDate: "2023-09-29",
    endDate: "2024-03-22",
    nextAiringEpisode: null,
    nextAiringAt: null,
    isRewatching: false,
    numTimesRewatched: 0,
    userStartDate: "2026-01-10",
    userFinishDate: "2026-02-15",
    mediaType: "tv",
    broadcastDay: null,
    broadcastTime: null,
    customTags: [],
    ...overrides,
  };
}

function makeManga(overrides: Partial<MangaEntry> = {}): MangaEntry {
  return {
    id: 10,
    service: "myAnimeList",
    serviceId: "200",
    malId: 200,
    title: "Vagabond",
    titleEnglish: null,
    titleNative: null,
    synonyms: [],
    status: "completed",
    chaptersRead: 327,
    chaptersTotal: 327,
    volumesRead: 37,
    volumesTotal: 37,
    score: 10,
    meanScore: 9.2,
    synopsis: null,
    genres: ["Action", "Adventure"],
    authors: ["Takehiko Inoue"],
    mediaType: "manga",
    publishingStatus: "onHiatus",
    startDate: "1998-09-03",
    endDate: null,
    coverUrl: null,
    notes: null,
    updatedAt: 1_760_000_000,
    isRereading: false,
    numTimesReread: 0,
    userStartDate: "2026-01-05",
    userFinishDate: "2026-03-01",
    readUrl: null,
    customTags: [],
    ...overrides,
  };
}

describe("Todo Batch Five Features", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({
      animeList: [],
      mangaList: [],
      globalSearch: "",
      playbackState: null,
      unmatchedPlayback: null,
      selectedAnimeId: null,
      selectedMangaId: null,
      settings: {
        activeService: "myAnimeList",
        autoSyncOnStartup: true,
        malClientId: null,
        anilistClientId: null,
        libraryFolders: ["D:\\Anime"],
        liveWatchEnabled: true,
        videoExtensions: [".mkv"],
        libraryIgnorePatterns: ["PV", "CM", "Menu", "Trailer"],
        recognitionEnabled: true,
        recognitionDelaySecs: 120,
        recognitionSilentUpdate: true,
        allowedPlayers: [],
        blockedProcesses: [],
        nyaaBaseUrl: "https://nyaa.si",
        torrentHandoffMode: "qbittorrent",
        qbittorrentUrl: "http://127.0.0.1:8080",
        qbittorrentUsername: null,
        qbittorrentPassword: null,
        qbittorrentSavePath: null,
        qbittorrentAnimeCategory: "beryl-anime",
        qbittorrentMangaCategory: "beryl-manga",
        qbittorrentAnimeTag: "beryl-anime",
        qbittorrentMangaTag: "beryl-manga",
        minimizeToTray: true,
        launchOnStartup: false,
      },
      toasts: [],
    });
  });

  it("filters episode ranges and groups entries into score tiers accurately", () => {
    const shortShow = makeAnime({ id: 1, title: "Short", episodesTotal: 12, mediaType: "tv", score: 8 });
    const mediumShow = makeAnime({ id: 2, title: "Medium", episodesTotal: 24, mediaType: "tv", score: 10 });
    const longShow = makeAnime({ id: 3, title: "Long", episodesTotal: 64, mediaType: "tv", score: 10 });
    const movie = makeAnime({ id: 4, title: "Movie", episodesTotal: 1, mediaType: "movie", score: 0 });

    expect(matchesEpisodeRange(shortShow, "short")).toBe(true);
    expect(matchesEpisodeRange(movie, "short")).toBe(false);
    expect(matchesEpisodeRange(movie, "movie")).toBe(true);
    expect(matchesEpisodeRange(mediumShow, "medium")).toBe(true);
    expect(matchesEpisodeRange(longShow, "long")).toBe(true);

    const tiers = groupByScoreTier([shortShow, mediumShow, longShow, movie]);
    expect(tiers.map((t) => t.tier)).toEqual([10, 8, 0]);
    expect(tiers[0].entries).toHaveLength(2);
    expect(tiers[2].label).toBe("Unscored");
  });

  it("computes Year in Review recap with busiest day, top picks, genres, and studios", () => {
    const a1 = makeAnime({
      id: 1,
      title: "Frieren",
      score: 10,
      episodesWatched: 28,
      studio: "Madhouse",
      genres: ["Fantasy", "Drama"],
      userFinishDate: "2026-04-10",
    });
    const m1 = makeManga({
      id: 2,
      title: "Vagabond",
      score: 9,
      chaptersRead: 40,
      genres: ["Action"],
      userFinishDate: "2026-05-01",
    });
    const events: HistoryEvent[] = [
      {
        id: 1,
        service: "myAnimeList",
        animeId: 1,
        animeTitle: "Frieren",
        kind: "episode",
        source: "auto",
        details: "Episode 1 -> 5",
        timestamp: Math.floor(new Date(2026, 3, 2, 18, 0, 0).getTime() / 1000),
      },
      {
        id: 2,
        service: "myAnimeList",
        animeId: null,
        animeTitle: "Vagabond",
        kind: "manga_chapter",
        source: "manual",
        details: "Chapter 10 -> 16",
        timestamp: Math.floor(new Date(2026, 3, 2, 20, 0, 0).getTime() / 1000),
      },
    ];

    const years = getAvailableReviewYears([a1], [m1], events, new Date(2026, 11, 1));
    expect(years).toContain(2026);

    const recap = computeYearInReview(2026, [a1], [m1], events);
    expect(recap.animeFinished).toHaveLength(1);
    expect(recap.mangaFinished).toHaveLength(1);
    expect(recap.episodesWatched).toBe(4);
    expect(recap.chaptersRead).toBe(6);
    expect(recap.busiestDay?.total).toBe(10);
    expect(recap.topAnimePicks[0].title).toBe("Frieren");
    expect(recap.topStudios[0]).toEqual({ studio: "Madhouse", count: 1 });
  });

  it("offers and submits persistent episode offset in NowPlayingBanner Wrong match?", async () => {
    const s2 = makeAnime({ id: 22, title: "Show Season 2", status: "watching" });
    useAppStore.setState({
      animeList: [s2],
      unmatchedPlayback: {
        rawTitle: "[Subs] Show - 13.mkv",
        parsedTitle: "Show",
        parsedEpisode: 13,
        playerName: "MPC-HC",
        isPaused: false,
      },
    });
    mockTauriApi.manualMatchPlayback.mockResolvedValue({
      animeId: 22,
      animeTitle: "Show Season 2",
      coverUrl: null,
      episode: 1,
      playerName: "MPC-HC",
      rawTitle: "[Subs] Show - 13.mkv",
      parsedTitle: "Show",
      parsedEpisode: 13,
      isPaused: false,
      remainingSecs: 120,
      totalDelaySecs: 120,
      committed: false,
      isRewatch: false,
    });

    render(<NowPlayingBanner />);
    fireEvent.click(screen.getByRole("button", { name: /Match Anime/i }));

    const epInput = screen.getByLabelText(/Matched episode number/i);
    fireEvent.change(epInput, { target: { value: "1" } });

    const offsetCheckbox = screen.getByLabelText(/Save episode offset \(-12: Ep 13 → 1\)/i);
    fireEvent.click(offsetCheckbox);
    fireEvent.click(screen.getByRole("button", { name: /^Match$/i }));

    await waitFor(() => {
      expect(mockTauriApi.manualMatchPlayback).toHaveBeenCalledWith({
        animeId: 22,
        episode: 1,
        saveAlias: true,
        alias: "Show",
        saveEpisodeOffset: true,
        episodeOffset: -12,
      });
    });
  });

  it("renders per-title history timeline and on-demand Seiyuu characters", async () => {
    mockTauriApi.getEntityHistory.mockResolvedValue([
      {
        id: 1,
        service: "myAnimeList",
        animeId: 1,
        animeTitle: "Frieren",
        kind: "episode",
        source: "auto",
        details: "Episode 1 -> 4",
        timestamp: 1_760_000_000,
      },
    ]);
    mockTauriApi.getAnimeCharacters.mockResolvedValue([
      {
        characterMalId: 100,
        name: "Frieren",
        role: "Main",
        imageUrl: null,
        voiceActorName: "Tanezaki, Atsumi",
        voiceActorImageUrl: null,
        voiceActorMalId: 11,
      },
    ]);

    render(
      <>
        <EntityHistorySection
          mediaType="anime"
          animeId={1}
          title="Frieren"
          userStartDate="2026-01-01"
          userFinishDate="2026-01-20"
          rewatchCount={1}
        />
        <AnimeCharactersSection malId={52991} />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Your History/i }));
    await waitFor(() => {
      expect(screen.getByText(/Episode 1 -> 4/i)).toBeInTheDocument();
      expect(screen.getByText(/1 binge session/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Characters & Voice Actors/i }));
    await waitFor(() => {
      expect(screen.getByText("Tanezaki, Atsumi")).toBeInTheDocument();
    });
  });

  it("clears Seiyuu loading state when collapsing or switching malId mid-fetch", async () => {
    let resolveFirst!: (items: Array<{
      characterMalId: number;
      name: string;
      role: string;
      imageUrl: string | null;
      voiceActorName: string | null;
      voiceActorImageUrl: string | null;
      voiceActorMalId: number | null;
    }>) => void;
    mockTauriApi.getAnimeCharacters.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    );

    const { rerender } = render(<AnimeCharactersSection malId={52991} />);

    fireEvent.click(screen.getByRole("button", { name: /Characters & Voice Actors/i }));
    expect(screen.getByText(/Fetching characters & Japanese voice actors/i)).toBeInTheDocument();

    // Switching to another title while in flight must reset loading state without a wasted fetch.
    mockTauriApi.getAnimeCharacters.mockResolvedValueOnce([]);
    rerender(<AnimeCharactersSection malId={5114} />);
    expect(mockTauriApi.getAnimeCharacters).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Characters & Voice Actors/i }));
    await waitFor(() => {
      expect(screen.getByText(/No character information found/i)).toBeInTheDocument();
    });
    expect(mockTauriApi.getAnimeCharacters).toHaveBeenCalledTimes(2);

    // Late resolution of the superseded first request must not overwrite or hang state.
    resolveFirst([
      {
        characterMalId: 999,
        name: "Stale Character",
        role: "Main",
        imageUrl: null,
        voiceActorName: null,
        voiceActorImageUrl: null,
        voiceActorMalId: null,
      },
    ]);
    await waitFor(() => {
      expect(screen.queryByText("Stale Character")).not.toBeInTheDocument();
    });
  });

  it("supports episode-length filter, Completed score-tier view, and Missing Sequels audit", async () => {
    const completed10 = makeAnime({
      id: 1,
      title: "Masterpiece Show",
      status: "completed",
      score: 10,
      episodesTotal: 12,
    });
    const completed8 = makeAnime({
      id: 2,
      title: "Long Show",
      status: "completed",
      score: 8,
      episodesTotal: 50,
    });
    useAppStore.setState({ animeList: [completed10, completed8] });
    mockTauriApi.auditMissingSequels.mockResolvedValue([
      {
        sourceAnimeId: 1,
        sourceTitle: "Masterpiece Show",
        sequelMalId: 999,
        sequelTitle: "Masterpiece Show Season 2",
        relation: "Sequel",
        format: "TV",
        coverUrl: null,
        url: "https://myanimelist.net/anime/999",
      },
    ]);

    render(<AnimeListPage />);
    fireEvent.click(screen.getByRole("tab", { name: /Completed/i }));

    fireEvent.click(screen.getByTestId("anime-score-tier-toggle"));
    expect(screen.getByTestId("anime-score-tier-10")).toBeInTheDocument();
    expect(screen.getByTestId("anime-score-tier-8")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Filter by episode length/i), {
      target: { value: "short" },
    });
    expect(screen.getAllByText("Masterpiece Show").length).toBeGreaterThan(0);
    expect(screen.queryByText("Long Show")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("open-missing-sequels-btn"));
    await waitFor(() => {
      expect(screen.getAllByText("Masterpiece Show Season 2").length).toBeGreaterThan(0);
    });
  });

  it("supports score-tier grouping on MangaListPage Completed tab", () => {
    useAppStore.setState({
      mangaList: [
        makeManga({ id: 10, title: "Peak Manga", status: "completed", score: 10 }),
        makeManga({ id: 11, title: "Good Manga", status: "completed", score: 8 }),
      ],
    });

    render(<MangaListPage />);
    fireEvent.click(screen.getByRole("tab", { name: /Completed/i }));
    fireEvent.click(screen.getByTestId("manga-score-tier-toggle"));
    expect(screen.getByTestId("manga-score-tier-10")).toBeInTheDocument();
    expect(screen.getByTestId("manga-score-tier-8")).toBeInTheDocument();
  });

  it("toggles Beryl-managed qBittorrent download scoping on TorrentsPage", async () => {
    mockTauriApi.getQbittorrentDownloads.mockResolvedValue([
      {
        hash: "abc",
        name: "Frieren - 01.mkv",
        size: 1000,
        progress: 0.5,
        dlspeed: 100,
        upspeed: 0,
        eta: 10,
        state: "downloading",
        numSeeds: 5,
        numLeechs: 1,
        savePath: "D:\\Anime",
        category: "beryl-anime",
        tags: ["beryl", "beryl-anime"],
        isBerylManaged: true,
      },
    ]);
    useAppStore.setState({ pendingTorrentsView: "downloads" });

    render(<TorrentsPage />);
    await waitFor(() => {
      expect(mockTauriApi.getQbittorrentDownloads).toHaveBeenCalledWith(true);
    });

    fireEvent.click(screen.getByTestId("qbit-beryl-only-toggle"));
    await waitFor(() => {
      expect(mockTauriApi.getQbittorrentDownloads).toHaveBeenCalledWith(false);
    });
  });

  it("renders Year in Review recap section on StatisticsPage", async () => {
    useAppStore.setState({
      animeList: [makeAnime({ userFinishDate: "2026-06-01", score: 10 })],
      mangaList: [makeManga({ userFinishDate: "2026-07-01", score: 9 })],
    });
    mockTauriApi.getStatistics.mockResolvedValue({
      totalAnime: 1,
      totalEpisodesWatched: 28,
      estimatedDaysWatched: 0.46,
      meanScore: 10,
      scoredCount: 1,
      statusCounts: { watching: 0, completed: 1, onHold: 0, dropped: 0, planToWatch: 0 },
      scoreDistribution: [{ score: 10, count: 1 }],
      topGenres: [{ genre: "Fantasy", count: 1 }],
    });
    mockTauriApi.getMangaStatistics.mockResolvedValue({
      totalManga: 1,
      totalChaptersRead: 327,
      totalVolumesRead: 37,
      meanScore: 9,
      scoredCount: 1,
      statusCounts: { reading: 0, completed: 1, onHold: 0, dropped: 0, planToRead: 0 },
      scoreDistribution: [{ score: 9, count: 1 }],
      topGenres: [{ genre: "Action", count: 1 }],
    });
    mockTauriApi.getHistory.mockResolvedValue([]);

    render(<StatisticsPage />);
    await waitFor(() => {
      expect(screen.getByTestId("year-in-review")).toBeInTheDocument();
      expect(screen.getByLabelText(/Select Year in Review/i)).toBeInTheDocument();
    });
  });
});
