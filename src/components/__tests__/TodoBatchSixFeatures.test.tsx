import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AnimeCard } from "../AnimeCard";
import { AnimeCompactTable } from "../AnimeCompactTable";
import { CatalogPreviewModal } from "../CatalogPreviewModal";
import { WhatsNewModal } from "../WhatsNewModal";
import {
  formatEpisodeNyaaQuery,
  getPtwPremiereCountdownBadge,
  sanitizeAnimeNyaaQuery,
} from "../../lib/animeHelpers";
import type { AnimeEntry, AppSettings, CatalogAnime, RelatedMediaItem } from "../../lib/types";
import { TorrentsPage } from "../../pages/TorrentsPage";
import { useAppStore } from "../../store/appStore";

const mockTauriApi = vi.hoisted(() => ({
  getQbittorrentDownloads: vi.fn(),
  getQbittorrentTorrentFiles: vi.fn(),
  controlQbittorrentTorrent: vi.fn(),
  getRelatedTitles: vi.fn(),
  resolveCatalogSynopsis: vi.fn(),
  addAnimeToList: vi.fn(),
  openExternalUrl: vi.fn(),
  searchNyaaPaged: vi.fn(),
  searchNyaa: vi.fn(),
  rescanLibrary: vi.fn(),
  getPendingWhatsNew: vi.fn(),
  dismissPendingWhatsNew: vi.fn(),
}));

vi.mock("../../lib/tauri", () => ({
  tauriApi: mockTauriApi,
  convertFileSrc: (p: string) => p,
  TAURI_EVENTS: {},
  tauriEvents: {},
}));

function makeSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    activeService: "myAnimeList",
    autoSyncOnStartup: false,
    malClientId: null,
    anilistClientId: null,
    libraryFolders: [],
    liveWatchEnabled: false,
    videoExtensions: ["mkv", "mp4"],
    libraryIgnorePatterns: ["PV", "CM", "Menu", "Trailer"],
    recognitionEnabled: true,
    recognitionDelaySecs: 120,
    recognitionSilentUpdate: false,
    allowedPlayers: [],
    blockedProcesses: [],
    nyaaBaseUrl: "https://nyaa.si",
    torrentHandoffMode: "qbittorrent",
    qbittorrentUrl: "http://127.0.0.1:8080",
    qbittorrentUsername: null,
    qbittorrentPassword: null,
    qbittorrentSavePath: null,
    minimizeToTray: true,
    launchOnStartup: false,
    ...overrides,
  };
}

function makeAnime(overrides: Partial<AnimeEntry> = {}): AnimeEntry {
  return {
    id: 1,
    service: "myAnimeList",
    serviceId: "100",
    malId: 100,
    title: "Sousou no Frieren",
    titleEnglish: null,
    titleNative: null,
    synonyms: [],
    status: "planToWatch",
    episodesWatched: 0,
    episodesTotal: 12,
    score: 0,
    meanScore: 8.5,
    synopsis: null,
    genres: ["Adventure"],
    studio: "Madhouse",
    season: "fall",
    seasonYear: 2026,
    coverUrl: null,
    bannerUrl: null,
    localEpisodes: [],
    notes: null,
    updatedAt: 1_760_000_000,
    airingStatus: "notYetAired",
    startDate: null,
    endDate: null,
    nextAiringEpisode: null,
    nextAiringAt: null,
    isRewatching: false,
    numTimesRewatched: 0,
    userStartDate: null,
    userFinishDate: null,
    mediaType: "tv",
    broadcastDay: null,
    broadcastTime: null,
    customTags: [],
    ...overrides,
  };
}

function makeCatalogAnime(overrides: Partial<CatalogAnime> = {}): CatalogAnime {
  return {
    service: "myAnimeList",
    serviceId: "52991",
    malId: 52991,
    title: "Sousou no Frieren 2nd Season",
    titleEnglish: "Frieren: Beyond Journey's End Season 2",
    synopsis: "Second season adventure.",
    episodesTotal: 24,
    score: 9.1,
    genres: ["Adventure", "Fantasy"],
    studio: "Madhouse",
    season: "winter",
    seasonYear: 2026,
    coverUrl: null,
    bannerUrl: null,
    airingStatus: "notYetAired",
    startDate: "2026-01-16",
    endDate: null,
    ...overrides,
  };
}

describe("TODO batch 6 features", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({
      activeTab: "torrents",
      animeList: [],
      mangaList: [],
      settings: makeSettings(),
      previewCatalogAnime: null,
      previewCatalogManga: null,
      pendingNyaaQuery: null,
      pendingNyaaCategory: null,
      pendingTorrentsView: null,
      qbitDownloads: [],
      toasts: [],
    });
  });

  it("expands qBittorrent downloads to preview files and toggle sequential & first/last piece", async () => {
    mockTauriApi.getQbittorrentDownloads.mockResolvedValue([
      {
        hash: "batch-hash-1",
        name: "[SubsPlease] Frieren Batch (01-28)",
        size: 12_000_000_000,
        progress: 0.25,
        dlspeed: 2_000_000,
        upspeed: 0,
        eta: 3600,
        state: "downloading",
        numSeeds: 20,
        numLeechs: 4,
        savePath: "D:/Anime",
        category: "beryl-anime",
        tags: ["beryl"],
        isBerylManaged: true,
        sequentialDownload: false,
        firstLastPiecePrio: true,
      },
    ]);
    mockTauriApi.getQbittorrentTorrentFiles.mockResolvedValue([
      {
        index: 0,
        name: "Frieren/Episode 01.mkv",
        size: 500_000_000,
        progress: 1.0,
        priority: 1,
      },
      {
        index: 1,
        name: "Frieren/Episode 02.mkv",
        size: 500_000_000,
        progress: 0.35,
        priority: 1,
      },
    ]);
    mockTauriApi.controlQbittorrentTorrent.mockResolvedValue(undefined);

    useAppStore.setState({ pendingTorrentsView: "downloads" });
    render(<TorrentsPage />);

    await waitFor(() => {
      expect(screen.getByTestId("qbit-row-batch-hash-1")).toBeInTheDocument();
    });

    // Active First/Last badge is visible even while collapsed.
    expect(screen.getByText("First/Last")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("qbit-expand-batch-hash-1"));

    await waitFor(() => {
      expect(mockTauriApi.getQbittorrentTorrentFiles).toHaveBeenCalledWith("batch-hash-1");
      expect(screen.getByText("Frieren/Episode 01.mkv")).toBeInTheDocument();
      expect(screen.getByText("Frieren/Episode 02.mkv")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("qbit-seq-toggle-batch-hash-1"));
    await waitFor(() => {
      expect(mockTauriApi.controlQbittorrentTorrent).toHaveBeenCalledWith(
        "batch-hash-1",
        "toggleSequential",
        false,
      );
    });

    fireEvent.click(screen.getByTestId("qbit-fl-toggle-batch-hash-1"));
    await waitFor(() => {
      expect(mockTauriApi.controlQbittorrentTorrent).toHaveBeenCalledWith(
        "batch-hash-1",
        "toggleFirstLastPiece",
        false,
      );
    });
  });

  it("sanitizes verbose anime titles for Nyaa searches while preserving concise titles & manga", () => {
    expect(sanitizeAnimeNyaaQuery("Jujutsu Kaisen 2nd Season")).toBe("Jujutsu Kaisen S2");
    expect(sanitizeAnimeNyaaQuery("Boku no Hero Academia: Season 7")).toBe(
      "Boku no Hero Academia S7",
    );
    expect(
      sanitizeAnimeNyaaQuery(
        "Shangri-La Frontier: Kusoge Hunter, Kamige ni Idoman to su 3rd Season",
      ),
    ).toBe("Shangri-La Frontier S3");
    expect(sanitizeAnimeNyaaQuery("Re:Zero kara Hajimeru Isekai Seikatsu 2nd Season")).toBe(
      "Re:Zero kara Hajimeru Isekai Seikatsu S2",
    );
    expect(sanitizeAnimeNyaaQuery("Sousou no Frieren")).toBe("Sousou no Frieren");
    expect(sanitizeAnimeNyaaQuery("Sword Art Online: Alicization")).toBe(
      "Sword Art Online: Alicization",
    );
    expect(formatEpisodeNyaaQuery("Jujutsu Kaisen 2nd Season", 5)).toBe("Jujutsu Kaisen S2 05");

    // Store openTorrentsSearch sanitizes anime queries automatically and leaves manga intact.
    useAppStore
      .getState()
      .openTorrentsSearch(
        "Shangri-La Frontier: Kusoge Hunter, Kamige ni Idoman to su 2nd Season",
      );
    expect(useAppStore.getState().pendingNyaaQuery).toBe("Shangri-La Frontier S2");

    useAppStore.getState().openTorrentsSearch("Vagabond: Deluxe Collector Edition", "3_1");
    expect(useAppStore.getState().pendingNyaaQuery).toBe("Vagabond: Deluxe Collector Edition");
  });

  it("shows 'Requires prequel' warning chip for untracked prequel and jumps to it on click", async () => {
    const prequel: RelatedMediaItem = {
      malId: 1111,
      mediaType: "anime",
      title: "Sousou no Frieren",
      url: "https://myanimelist.net/anime/1111",
      relation: "Prequel",
      format: "TV",
      coverUrl: null,
    };
    mockTauriApi.getRelatedTitles.mockResolvedValue([prequel]);
    mockTauriApi.resolveCatalogSynopsis.mockResolvedValue(null);

    useAppStore.setState({
      animeList: [],
      previewCatalogAnime: makeCatalogAnime(),
    });

    render(<CatalogPreviewModal />);

    await waitFor(() => {
      expect(screen.getByTestId("requires-prequel-warning")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Sousou no Frieren" }));
    expect(useAppStore.getState().previewCatalogAnime?.malId).toBe(1111);
    expect(useAppStore.getState().previewCatalogAnime?.title).toBe("Sousou no Frieren");
  });

  it("hides 'Requires prequel' warning when the prequel is already tracked", async () => {
    mockTauriApi.getRelatedTitles.mockResolvedValue([
      {
        malId: 1111,
        mediaType: "anime",
        title: "Sousou no Frieren",
        url: "https://myanimelist.net/anime/1111",
        relation: "Prequel",
        format: "TV",
        coverUrl: null,
      },
    ]);

    useAppStore.setState({
      animeList: [makeAnime({ id: 55, malId: 1111, serviceId: "1111", status: "completed" })],
      previewCatalogAnime: makeCatalogAnime(),
    });

    render(<CatalogPreviewModal />);

    await waitFor(() => {
      expect(mockTauriApi.getRelatedTitles).toHaveBeenCalled();
    });
    expect(screen.queryByTestId("requires-prequel-warning")).not.toBeInTheDocument();
  });

  it("computes and renders premiere countdown badges on Plan to Watch Not Yet Aired shows", () => {
    const nowMs = Date.UTC(2026, 9, 1, 12, 0, 0); // Oct 1, 2026 12:00 UTC

    expect(
      getPtwPremiereCountdownBadge(
        makeAnime({ startDate: "2026-10-04" }),
        nowMs,
      ),
    ).toBe("Airs in 3d");

    expect(
      getPtwPremiereCountdownBadge(
        makeAnime({ startDate: "2026-10-01" }),
        nowMs,
      ),
    ).toBe("Airs today");

    expect(
      getPtwPremiereCountdownBadge(
        makeAnime({ startDate: "2026-10-25" }),
        nowMs,
      ),
    ).toBe("Starts Oct 25");

    expect(
      getPtwPremiereCountdownBadge(
        makeAnime({ startDate: "2027-01-10" }),
        nowMs,
      ),
    ).toBe("Starts Jan 10, 2027");

    expect(
      getPtwPremiereCountdownBadge(
        makeAnime({ status: "watching", startDate: "2026-10-04" }),
        nowMs,
      ),
    ).toBeNull();

    // Render on AnimeCard (grid + list) and AnimeCompactTable with a future date
    const futureDate = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const upcoming = makeAnime({
      id: 42,
      title: "Upcoming Premiere Show",
      status: "planToWatch",
      airingStatus: "notYetAired",
      startDate: futureDate,
    });

    const { unmount } = render(<AnimeCard entry={upcoming} variant="grid" />);
    expect(screen.getByTestId("ptw-premiere-badge")).toHaveTextContent(/^Airs in [23]d$/);
    unmount();

    const { unmount: unmountList } = render(<AnimeCard entry={upcoming} variant="list" />);
    expect(screen.getByTestId("ptw-premiere-badge")).toHaveTextContent(/^Airs in [23]d$/);
    unmountList();

    render(<AnimeCompactTable entries={[upcoming]} />);
    expect(screen.getByTestId("ptw-premiere-badge")).toHaveTextContent(/^Airs in [23]d$/);
  });

  it("renders What's New changelog modal and dismisses cleanly on button click or Escape", () => {
    const onDismiss = vi.fn();
    mockTauriApi.openExternalUrl.mockResolvedValue(undefined);

    render(
      <WhatsNewModal
        info={{
          version: "1.1.13",
          previousVersion: "1.1.12",
          releaseName: "Beryl v1.1.13",
          releaseNotes: "## Highlights\n- Added `Sequential download` toggle\n- **Smart Nyaa** sanitizer",
          releaseUrl: "https://github.com/ChradorV2/Beryl/releases/tag/v1.1.13",
          publishedAt: "2026-12-31T08:00:00Z",
        }}
        onDismiss={onDismiss}
      />,
    );

    expect(screen.getByTestId("whats-new-modal")).toBeInTheDocument();
    expect(screen.getByText("v1.1.13")).toBeInTheDocument();
    expect(screen.getByText("from v1.1.12")).toBeInTheDocument();
    expect(screen.getByText("Highlights")).toBeInTheDocument();
    expect(screen.getByText("Sequential download")).toBeInTheDocument();
    expect(screen.getByText("Smart Nyaa")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onDismiss).toHaveBeenCalledTimes(2);
  });
});
