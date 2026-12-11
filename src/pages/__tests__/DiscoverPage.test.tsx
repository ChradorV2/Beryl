import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CatalogAnime, CatalogManga } from "../../lib/types";
import { useAppStore } from "../../store/appStore";
import { DiscoverPage } from "../DiscoverPage";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));

function makeCatalog(overrides: Partial<CatalogAnime> = {}): CatalogAnime {
  return {
    service: "myAnimeList",
    serviceId: "52991",
    malId: 52991,
    title: "Sousou no Frieren",
    titleEnglish: "Frieren: Beyond Journey's End",
    synopsis: "An elven mage reflects on mortality while traveling north.",
    episodesTotal: 28,
    score: 9.3,
    genres: ["Adventure", "Drama", "Fantasy"],
    studio: "Madhouse",
    season: "fall",
    seasonYear: 2023,
    coverUrl: null,
    bannerUrl: null,
    airingStatus: "finishedAiring",
    startDate: "2023-09-29",
    endDate: "2024-03-22",
    nextAiringEpisode: null,
    nextAiringAt: null,
    ...overrides,
  };
}

function makeCatalogManga(overrides: Partial<CatalogManga> = {}): CatalogManga {
  return {
    service: "myAnimeList",
    serviceId: "2",
    malId: 2,
    title: "Berserk",
    titleEnglish: "Berserk",
    synopsis: "Guts wanders a dark medieval world.",
    chaptersTotal: null,
    volumesTotal: 42,
    score: 9.5,
    genres: ["Action", "Fantasy"],
    authors: ["Kentaro Miura"],
    mediaType: "manga",
    publishingStatus: "currentlyPublishing",
    startDate: "1989-08-25",
    endDate: null,
    coverUrl: null,
    ...overrides,
  };
}

function resetStore(overrides: Partial<ReturnType<typeof useAppStore.getState>> = {}) {
  useAppStore.setState({
    activeTab: "discover",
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
    settings: null,
    authStatus: null,
    selectedAnimeId: null,
    selectedMangaId: null,
    pendingNyaaQuery: null,
    torrentCache: null,
    lastScanReport: null,
    toasts: [],
    ...overrides,
  });
}

describe("DiscoverPage", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    resetStore();
  });

  it("queries discover_catalog with genres, format, sort, and keyword on Search & Filters", async () => {
    const frieren = makeCatalog();
    const violet = makeCatalog({
      serviceId: "33352",
      malId: 33352,
      title: "Violet Evergarden",
      titleEnglish: "Violet Evergarden",
      score: 8.7,
    });

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "discover_catalog") {
        return Promise.resolve([frieren, violet]);
      }
      return Promise.resolve([]);
    });

    render(<DiscoverPage />);

    await screen.findByRole("heading", { name: "Violet Evergarden" });

    fireEvent.click(screen.getByRole("button", { name: "Fantasy" }));
    fireEvent.change(screen.getByLabelText("Format filter"), {
      target: { value: "TV" },
    });
    fireEvent.change(screen.getByLabelText("Sort catalog"), {
      target: { value: "score" },
    });
    fireEvent.change(screen.getByLabelText("Search anime catalog"), {
      target: { value: "Violet" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("discover_catalog", {
        query: {
          query: "Violet",
          genres: ["Fantasy"],
          format: "TV",
          season: null,
          year: null,
          airingStatus: null,
          sort: "score",
          page: 1,
        },
      });
    });
  });

  it("loads Top Anime rankings with rank badges and switches categories", async () => {
    const topShow = makeCatalog({
      serviceId: "5114",
      malId: 5114,
      title: "Fullmetal Alchemist: Brotherhood",
      titleEnglish: "Fullmetal Alchemist: Brotherhood",
      score: 9.1,
    });

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "fetch_top_anime") {
        return Promise.resolve([topShow]);
      }
      return Promise.resolve([]);
    });

    resetStore({ discoverSubTab: "top" });
    render(<DiscoverPage />);

    await screen.findByRole("heading", { name: "Fullmetal Alchemist: Brotherhood" });
    expect(screen.getByText("#1")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("fetch_top_anime", {
      category: "topRated",
    });

    fireEvent.click(screen.getByRole("button", { name: "Top Airing" }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("fetch_top_anime", {
        category: "topAiring",
      });
    });
  });

  it("supports Manga Search and Top Manga sub-tabs in Discover", async () => {
    const berserk = makeCatalogManga();
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "discover_manga_catalog") return Promise.resolve([berserk]);
      if (cmd === "fetch_top_manga") return Promise.resolve([berserk]);
      return Promise.resolve([]);
    });

    resetStore({ discoverSubTab: "mangaSearch" });
    render(<DiscoverPage />);

    await screen.findByRole("heading", { name: "Berserk" });
    fireEvent.change(screen.getByLabelText("Search manga catalog"), {
      target: { value: "Berserk" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search Manga" }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("discover_manga_catalog", {
        query: expect.objectContaining({ query: "Berserk" }),
      });
    });

    fireEvent.click(screen.getByRole("tab", { name: "Top Manga" }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("fetch_top_manga", {
        category: "topRated",
      });
    });
    expect(screen.getByText("#1")).toBeInTheDocument();
  });

  it("loads seasonal anime in the Seasons sub-tab", async () => {
    const seasonal = makeCatalog({
      serviceId: "55888",
      malId: 55888,
      title: "Dungeon Meshi",
      titleEnglish: "Delicious in Dungeon",
    });

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "fetch_season") {
        return Promise.resolve([seasonal]);
      }
      return Promise.resolve([]);
    });

    resetStore({ discoverSubTab: "seasons" });
    render(<DiscoverPage />);

    await screen.findByRole("heading", { name: "Dungeon Meshi" });
    fireEvent.click(screen.getByRole("button", { name: "Winter" }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        "fetch_season",
        expect.objectContaining({
          query: expect.objectContaining({ season: "winter" }),
        }),
      );
    });
  });
});
