import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../App";
import { findLocalEpisodeGaps, formatEpisodeNyaaQuery } from "../../lib/animeHelpers";
import type { AnimeEntry, MangaEntry, RelatedMediaItem, SyncSummary } from "../../lib/types";
import { windowControls } from "../../lib/windowControls";
import { AnimeListPage } from "../../pages/AnimeListPage";
import { TorrentsPage } from "../../pages/TorrentsPage";
import { formatSyncSummaryDescription, useAppStore } from "../../store/appStore";
import { AnimeCard } from "../AnimeCard";
import { AnimeDetailModal } from "../AnimeDetailModal";
import { MangaCard } from "../MangaCard";
import { MangaDetailModal } from "../MangaDetailModal";
import { ToastHost } from "../ToastHost";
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
    meanScore: 9.28,
    synopsis: "An elf mage reflects on her journey.",
    genres: ["Adventure", "Fantasy"],
    studio: "Madhouse",
    season: "fall",
    seasonYear: 2023,
    coverUrl: null,
    bannerUrl: null,
    localEpisodes: [],
    notes: null,
    updatedAt: 1000,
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
    meanScore: 8.85,
    synopsis: "Manga synopsis.",
    genres: ["Adventure"],
    authors: ["Yamada, Kanehito"],
    mediaType: "manga",
    publishingStatus: "currentlyPublishing",
    startDate: "2020-04-28",
    endDate: null,
    coverUrl: null,
    notes: null,
    updatedAt: 1000,
    readUrl: null,
    ...overrides,
  };
}

function resetStore() {
  useAppStore.setState({
    activeTab: "currentlyWatching",
    discoverSubTab: "search",
    sidebarCollapsed: false,
    globalSearch: "",
    animeList: [],
    isLoadingAnimeList: false,
    mangaList: [],
    isLoadingMangaList: false,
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
    lastNotifiedSyncAt: null,
    settings: null,
    authStatus: null,
    selectedAnimeId: null,
    selectedMangaId: null,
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
    toasts: [],
  });
}

describe("TODO features", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    resetStore();
  });

  it("detects internal local episode gaps without false positives for deleted earlier episodes", () => {
    expect(findLocalEpisodeGaps([1, 2, 4, 5])).toEqual([3]);
    expect(findLocalEpisodeGaps([5, 6, 7])).toEqual([]);
    expect(findLocalEpisodeGaps([2, 5])).toEqual([3, 4]);
    expect(formatEpisodeNyaaQuery("Sousou no Frieren", 3)).toBe("Sousou no Frieren 03");
  });

  it("supports inline episode jump, smart Grab Ep X button, and missing-episode gap button on AnimeCard", async () => {
    const entry = makeAnime({
      episodesWatched: 6,
      episodesTotal: 12,
      localEpisodes: [1, 2, 4, 5],
    });
    useAppStore.setState({ animeList: [entry] });
    invokeMock.mockImplementation((cmd: string, args: { patch?: { episodesWatched?: number } }) => {
      if (cmd === "update_anime_entry") {
        return Promise.resolve({
          ...entry,
          episodesWatched: args.patch?.episodesWatched ?? entry.episodesWatched,
        });
      }
      return Promise.resolve(null);
    });

    render(<AnimeCard entry={entry} variant="grid" />);

    // Smart primary button swaps to Grab Ep 7 when ep 7 is not on disk
    const grabBtn = screen.getByRole("button", { name: "Grab Ep 7" });
    fireEvent.click(grabBtn);
    expect(useAppStore.getState().activeTab).toBe("torrents");
    expect(useAppStore.getState().pendingNyaaQuery).toBe("Sousou no Frieren 07");

    // Missing episode gap indicator opens Nyaa for Ep 3
    useAppStore.setState({ activeTab: "currentlyWatching", pendingNyaaQuery: null });
    const gapBtn = screen.getByTestId("missing-episode-gap-btn");
    expect(gapBtn).toHaveTextContent("Missing Ep 3");
    fireEvent.click(gapBtn);
    expect(useAppStore.getState().pendingNyaaQuery).toBe("Sousou no Frieren 03");

    // Inline episode jump: click 6 / 12, type 9, press Enter
    fireEvent.click(screen.getByRole("button", { name: /Jump to episode for Sousou no Frieren/i }));
    const input = screen.getByLabelText(/Set episode count for Sousou no Frieren/i);
    fireEvent.change(input, { target: { value: "9" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("update_anime_entry", {
        animeId: 1,
        patch: { episodesWatched: 9 },
      });
    });
  });

  it("shows missing-episode gap banner in AnimeDetailModal with one-click Nyaa search", async () => {
    const entry = makeAnime({ localEpisodes: [1, 2, 4, 5] });
    useAppStore.setState({ animeList: [entry], selectedAnimeId: entry.id });
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_anime_detail") {
        return Promise.resolve({
          entry,
          override: null,
          localFiles: [],
          cachedBannerPath: null,
        });
      }
      if (cmd === "get_related_titles" || cmd === "get_similar_anime") {
        return Promise.resolve([]);
      }
      return Promise.resolve(null);
    });

    render(<AnimeDetailModal />);
    const banner = await screen.findByTestId("detail-missing-episodes");
    expect(banner).toHaveTextContent("Ep 3");
    fireEvent.click(screen.getByRole("button", { name: "Grab Ep 3" }));
    expect(useAppStore.getState().activeTab).toBe("torrents");
    expect(useAppStore.getState().pendingNyaaQuery).toBe("Sousou no Frieren 03");
  });

  it("nudges untracked sequel on anime completion with Watching and Plan to Watch actions", async () => {
    const entry = makeAnime({
      id: 1,
      malId: 52991,
      status: "watching",
      episodesWatched: 11,
      episodesTotal: 12,
    });
    const completedEntry = { ...entry, status: "completed" as const, episodesWatched: 12 };
    const sequel: RelatedMediaItem = {
      malId: 59978,
      mediaType: "anime",
      title: "Sousou no Frieren 2nd Season",
      url: "https://myanimelist.net/anime/59978",
      relation: "Sequel",
      format: "TV",
      coverUrl: null,
    };

    useAppStore.setState({ animeList: [entry] });
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "update_anime_entry") return Promise.resolve(completedEntry);
      if (cmd === "get_related_titles") return Promise.resolve([sequel]);
      if (cmd === "add_anime_to_list") {
        return Promise.resolve(
          makeAnime({
            id: 2,
            serviceId: "59978",
            malId: 59978,
            title: sequel.title,
            status: "watching",
            episodesWatched: 0,
          }),
        );
      }
      return Promise.resolve(null);
    });

    render(<ToastHost />);
    await act(async () => {
      await useAppStore.getState().updateAnimeProgress(1, { episodesWatched: 12 });
    });

    expect(await screen.findByText(/Sequel available: Sousou no Frieren 2nd Season/i)).toBeInTheDocument();
    const watchBtn = screen.getByRole("button", { name: "Add to Watching" });
    expect(screen.getByRole("button", { name: "Plan to Watch" })).toBeInTheDocument();

    fireEvent.click(watchBtn);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        "add_anime_to_list",
        expect.objectContaining({ status: "watching" }),
      );
    });
  });

  it("supports Plan to Watch Pick for me randomizer and re-roll", () => {
    const ptw1 = makeAnime({ id: 101, title: "Bocchi the Rock!", status: "planToWatch", airingStatus: "finishedAiring" });
    const ptw2 = makeAnime({ id: 102, title: "Dungeon Meshi", status: "planToWatch", airingStatus: "finishedAiring" });
    useAppStore.setState({ animeList: [ptw1, ptw2] });

    render(<AnimeListPage />);
    fireEvent.click(screen.getByRole("tab", { name: /Plan to Watch/i }));

    const pickBtn = screen.getByRole("button", { name: /Pick for me/i });
    fireEvent.click(pickBtn);

    const pickCard = screen.getByTestId("ptw-random-pick");
    const firstPickedTitle = pickCard.textContent?.includes("Bocchi the Rock!")
      ? "Bocchi the Rock!"
      : "Dungeon Meshi";

    fireEvent.click(screen.getByRole("button", { name: /Re-roll random pick/i }));
    const secondPickedTitle = screen.getByTestId("ptw-random-pick").textContent?.includes("Bocchi the Rock!")
      ? "Bocchi the Rock!"
      : "Dungeon Meshi";

    expect(secondPickedTitle).not.toBe(firstPickedTitle);
  });

  it("supports custom manga Reader URL, one-click Read button, and 3_1 Nyaa shortcut", async () => {
    const manga = makeManga({ readUrl: "https://mangadex.org/title/frieren" });
    useAppStore.setState({ mangaList: [manga], selectedMangaId: manga.id });
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "open_external_url") return Promise.resolve();
      if (cmd === "get_related_titles") return Promise.resolve([]);
      if (cmd === "update_manga_entry") {
        return Promise.resolve({ ...manga, readUrl: "https://example.com/read/frieren" });
      }
      if (cmd === "search_nyaa") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    const { unmount } = render(<MangaCard entry={manga} variant="grid" />);
    fireEvent.click(screen.getByRole("button", { name: /Read Sousou no Frieren/i }));
    expect(invokeMock).toHaveBeenCalledWith("open_external_url", {
      url: "https://mangadex.org/title/frieren",
    });

    fireEvent.click(screen.getByRole("button", { name: "Search manga on Nyaa" }));
    expect(useAppStore.getState().activeTab).toBe("torrents");
    expect(useAppStore.getState().pendingNyaaQuery).toBe("Sousou no Frieren");
    expect(useAppStore.getState().pendingNyaaCategory).toBe("3_1");
    unmount();

    // TorrentsPage applies category 3_1 from pendingNyaaCategory
    const { unmount: unmountTorrents } = render(<TorrentsPage />);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("search_nyaa", {
        query: expect.objectContaining({
          query: "Sousou no Frieren",
          category: "3_1",
        }),
      });
    });
    unmountTorrents();

    // MangaDetailModal edits Reader URL and persists on blur
    useAppStore.setState({ selectedMangaId: manga.id });
    render(<MangaDetailModal />);
    const readerInput = screen.getByLabelText("Reader URL");
    expect(readerInput).toHaveValue("https://mangadex.org/title/frieren");
    fireEvent.change(readerInput, { target: { value: "https://example.com/read/frieren" } });
    fireEvent.blur(readerInput);

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("update_manga_entry", {
        mangaId: 10,
        patch: { readUrl: "https://example.com/read/frieren" },
      });
    });
  });

  it("wires frameless TopBar drag region, custom window controls, and Back/Forward history navigation", async () => {
    const minSpy = vi.spyOn(windowControls, "minimize").mockResolvedValue();
    const maxSpy = vi.spyOn(windowControls, "toggleMaximize").mockResolvedValue(true);
    const closeSpy = vi.spyOn(windowControls, "close").mockResolvedValue();

    const { unmount } = render(<TopBar />);
    expect(document.querySelector("header[data-tauri-drag-region]")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Minimize window" }));
    fireEvent.click(screen.getByRole("button", { name: "Maximize window" }));
    fireEvent.click(screen.getByRole("button", { name: "Close window" }));
    await waitFor(() => {
      expect(minSpy).toHaveBeenCalledTimes(1);
      expect(maxSpy).toHaveBeenCalledTimes(1);
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });
    minSpy.mockRestore();
    maxSpy.mockRestore();
    closeSpy.mockRestore();
    unmount();

    // Full App back/forward navigation with Alt+Arrow and mouse side buttons
    const entry = makeAnime();
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_anime_list") return Promise.resolve([entry]);
      if (cmd === "get_manga_list") return Promise.resolve([]);
      if (cmd === "get_settings") return Promise.resolve(null);
      if (cmd === "get_auth_status") return Promise.resolve(null);
      if (cmd === "get_playback_state") return Promise.resolve(null);
      if (cmd === "get_anime_detail") {
        return Promise.resolve({ entry, override: null, localFiles: [], cachedBannerPath: null });
      }
      if (cmd === "get_related_titles" || cmd === "get_similar_anime") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<App />);
    await waitFor(() => expect(useAppStore.getState().initialLoadDone).toBe(true));

    act(() => {
      useAppStore.getState().setActiveTab("animeList");
      useAppStore.getState().setSelectedAnimeId(entry.id);
    });
    expect(useAppStore.getState().activeTab).toBe("animeList");
    expect(useAppStore.getState().selectedAnimeId).toBe(entry.id);

    // Alt+ArrowLeft closes modal back to animeList
    fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });
    expect(useAppStore.getState().selectedAnimeId).toBeNull();
    expect(useAppStore.getState().activeTab).toBe("animeList");

    // Mouse button 3 (Back) returns to currentlyWatching
    fireEvent.mouseUp(window, { button: 3 });
    expect(useAppStore.getState().activeTab).toBe("currentlyWatching");

    // Mouse button 4 (Forward) goes forward to animeList
    fireEvent.mouseUp(window, { button: 4 });
    expect(useAppStore.getState().activeTab).toBe("animeList");
  });

  it("formats and surfaces meaningful sync-diff changes in sync toast", () => {
    const summary: SyncSummary = {
      service: "myAnimeList",
      pushedOps: 1,
      pulledEntries: 42,
      conflictsResolved: 0,
      skipped: false,
      syncedAt: 999999,
      changes: [
        "Frieren finished airing",
        "Dandadan total episodes 12 -> 13",
        "Added Dungeon Meshi",
      ],
    };

    expect(formatSyncSummaryDescription(summary)).toBe(
      "42 entries synced (1 pushed) — Frieren finished airing · Dandadan total episodes 12 -> 13 (+1 more)",
    );

    useAppStore.getState().notifySyncComplete(summary, true);
    const toasts = useAppStore.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0].description).toContain("Frieren finished airing");
  });

  it("supports Prev/Next entry navigation with buttons and arrow keys in AnimeDetailModal and MangaDetailModal", async () => {
    const animeA = makeAnime({ id: 1, title: "Alpha Anime", serviceId: "101", malId: 101 });
    const animeB = makeAnime({ id: 2, title: "Beta Anime", serviceId: "102", malId: 102 });
    const animeC = makeAnime({ id: 3, title: "Gamma Anime", serviceId: "103", malId: 103 });
    const byId = new Map<number, AnimeEntry>([
      [1, animeA],
      [2, animeB],
      [3, animeC],
    ]);

    invokeMock.mockImplementation((cmd: string, args?: { animeId?: number }) => {
      if (cmd === "get_anime_detail") {
        const entry = byId.get(args?.animeId ?? 1) ?? animeA;
        return Promise.resolve({ entry, override: null, localFiles: [], cachedBannerPath: null });
      }
      if (cmd === "get_related_titles" || cmd === "get_similar_anime") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    useAppStore.setState({
      animeList: [animeA, animeB, animeC],
      visibleAnimeIds: [1, 2, 3],
      selectedAnimeId: 1,
    });

    const { unmount } = render(<AnimeDetailModal />);
    await screen.findByRole("heading", { name: "Alpha Anime" });
    expect(screen.getByTestId("anime-modal-nav-position")).toHaveTextContent("1 / 3");
    expect(screen.getByRole("button", { name: "Previous anime" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next anime" })).toBeEnabled();

    // Button navigation
    fireEvent.click(screen.getByRole("button", { name: "Next anime" }));
    await screen.findByRole("heading", { name: "Beta Anime" });
    expect(screen.getByTestId("anime-modal-nav-position")).toHaveTextContent("2 / 3");

    // Keyboard ArrowRight advances to Gamma
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await screen.findByRole("heading", { name: "Gamma Anime" });
    expect(screen.getByTestId("anime-modal-nav-position")).toHaveTextContent("3 / 3");
    expect(screen.getByRole("button", { name: "Next anime" })).toBeDisabled();

    // ArrowLeft while focused inside notes textarea does NOT switch entry
    const notesBox = screen.getByLabelText(/Notes/i);
    fireEvent.keyDown(notesBox, { key: "ArrowLeft" });
    expect(useAppStore.getState().selectedAnimeId).toBe(3);

    // ArrowLeft on window steps back to Beta
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    await screen.findByRole("heading", { name: "Beta Anime" });
    unmount();

    // MangaDetailModal prev/next navigation
    const mangaA = makeManga({ id: 10, title: "Berserk" });
    const mangaB = makeManga({ id: 11, title: "Vagabond", serviceId: "656", malId: 656 });
    useAppStore.setState({
      selectedAnimeId: null,
      mangaList: [mangaA, mangaB],
      visibleMangaIds: [10, 11],
      selectedMangaId: 10,
    });

    render(<MangaDetailModal />);
    expect(screen.getByRole("heading", { name: "Berserk" })).toBeInTheDocument();
    expect(screen.getByTestId("manga-modal-nav-position")).toHaveTextContent("1 / 2");

    fireEvent.keyDown(window, { key: "ArrowRight" });
    await screen.findByRole("heading", { name: "Vagabond" });
    expect(screen.getByTestId("manga-modal-nav-position")).toHaveTextContent("2 / 2");

    fireEvent.click(screen.getByRole("button", { name: "Previous manga" }));
    await screen.findByRole("heading", { name: "Berserk" });
  });

  it("displays a pending-sync count badge on TopBar Sync Now when unsent local edits are queued", () => {
    useAppStore.setState({
      pendingSyncCount: 3,
      syncStatus: {
        state: "idle",
        service: "myAnimeList",
        message: null,
        lastSyncAt: null,
        summary: null,
      },
      settings: null,
    });

    const { rerender } = render(<TopBar />);
    const badge = screen.getByTestId("pending-sync-badge");
    expect(badge).toHaveTextContent("3");
    expect(screen.getByRole("button", { name: "Sync Now (3 pending edits)" })).toBeInTheDocument();

    // Hidden while syncing
    act(() => {
      useAppStore.setState({
        syncStatus: {
          state: "syncing",
          service: "myAnimeList",
          message: null,
          lastSyncAt: null,
          summary: null,
        },
      });
    });
    rerender(<TopBar />);
    expect(screen.queryByTestId("pending-sync-badge")).not.toBeInTheDocument();

    // Hidden when pendingSyncCount returns to 0
    act(() => {
      useAppStore.setState({
        pendingSyncCount: 0,
        syncStatus: {
          state: "idle",
          service: "myAnimeList",
          message: null,
          lastSyncAt: null,
          summary: null,
        },
      });
    });
    rerender(<TopBar />);
    expect(screen.queryByTestId("pending-sync-badge")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sync Now" })).toBeInTheDocument();
  });
});
