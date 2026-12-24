import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearTabState } from "../../lib/tabStateCache";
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

function makePage<T>(
  items: T[],
  overrides: Partial<{
    currentPage: number;
    perPage: number;
    hasNextPage: boolean;
    lastPage: number | null;
  }> = {},
) {
  return {
    items,
    currentPage: 1,
    perPage: 30,
    hasNextPage: false,
    lastPage: 1,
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
    clearTabState("discover");
    resetStore();
  });

  it("queries discover_catalog with genres, format, sort, keyword, and paginates Search & Filters", async () => {
    const frieren = makeCatalog();
    const violet = makeCatalog({
      serviceId: "33352",
      malId: 33352,
      title: "Violet Evergarden",
      titleEnglish: "Violet Evergarden",
      score: 8.7,
    });
    const pageTwoShow = makeCatalog({
      serviceId: "9253",
      malId: 9253,
      title: "Steins;Gate",
      titleEnglish: "Steins;Gate",
      score: 9.1,
    });

    invokeMock.mockImplementation((cmd: string, args?: { query?: { page?: number } }) => {
      if (cmd === "discover_catalog") {
        const page = args?.query?.page ?? 1;
        return Promise.resolve(
          page === 2
            ? makePage([pageTwoShow], { currentPage: 2, hasNextPage: true, lastPage: 4 })
            : makePage([frieren, violet], { currentPage: 1, hasNextPage: true, lastPage: 4 }),
        );
      }
      return Promise.resolve(makePage([]));
    });

    render(<DiscoverPage />);

    await screen.findByRole("heading", { name: "Violet Evergarden" });

    // Navigate to page 2
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("heading", { name: "Steins;Gate" });
    expect(invokeMock).toHaveBeenCalledWith("discover_catalog", {
      query: expect.objectContaining({ page: 2 }),
    });

    // Applying a filter resets back to page 1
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

  it("loads Top Anime rankings with continuous rank badges across pages and resets page on category switch", async () => {
    const topShow = makeCatalog({
      serviceId: "5114",
      malId: 5114,
      title: "Fullmetal Alchemist: Brotherhood",
      titleEnglish: "Fullmetal Alchemist: Brotherhood",
      score: 9.1,
    });
    const page2TopShow = makeCatalog({
      serviceId: "11061",
      malId: 11061,
      title: "Hunter x Hunter",
      titleEnglish: "Hunter x Hunter",
      score: 9.0,
    });

    invokeMock.mockImplementation((cmd: string, args?: { page?: number }) => {
      if (cmd === "fetch_top_anime") {
        const page = args?.page ?? 1;
        return Promise.resolve(
          page === 2
            ? makePage([page2TopShow], { currentPage: 2, perPage: 30, hasNextPage: true, lastPage: 5 })
            : makePage([topShow], { currentPage: 1, perPage: 30, hasNextPage: true, lastPage: 5 }),
        );
      }
      return Promise.resolve(makePage([]));
    });

    resetStore({ discoverSubTab: "top" });
    render(<DiscoverPage />);

    await screen.findByRole("heading", { name: "Fullmetal Alchemist: Brotherhood" });
    expect(screen.getByText("#1")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("fetch_top_anime", {
      category: "topRated",
      page: 1,
    });

    // Click page 2 -> rank continues from #31
    fireEvent.click(screen.getByRole("button", { name: "2" }));
    await screen.findByRole("heading", { name: "Hunter x Hunter" });
    expect(screen.getByText("#31")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("fetch_top_anime", {
      category: "topRated",
      page: 2,
    });

    // Switching category resets page back to 1
    fireEvent.click(screen.getByRole("button", { name: "Top Airing" }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("fetch_top_anime", {
        category: "topAiring",
        page: 1,
      });
    });
  });

  it("supports Manga Search and Top Manga pagination in Discover", async () => {
    const berserk = makeCatalogManga();
    const vagabond = makeCatalogManga({
      serviceId: "656",
      malId: 656,
      title: "Vagabond",
      titleEnglish: "Vagabond",
      score: 9.2,
    });

    invokeMock.mockImplementation((cmd: string, args?: { page?: number; query?: { page?: number } }) => {
      if (cmd === "discover_manga_catalog") {
        const page = args?.query?.page ?? 1;
        return Promise.resolve(
          page === 2
            ? makePage([vagabond], { currentPage: 2, perPage: 30, hasNextPage: false, lastPage: 2 })
            : makePage([berserk], { currentPage: 1, perPage: 30, hasNextPage: true, lastPage: 2 }),
        );
      }
      if (cmd === "fetch_top_manga") {
        const page = args?.page ?? 1;
        return Promise.resolve(
          page === 2
            ? makePage([vagabond], { currentPage: 2, perPage: 30, hasNextPage: true, lastPage: 3 })
            : makePage([berserk], { currentPage: 1, perPage: 30, hasNextPage: true, lastPage: 3 }),
        );
      }
      return Promise.resolve(makePage([]));
    });

    resetStore({ discoverSubTab: "mangaSearch" });
    render(<DiscoverPage />);

    await screen.findByRole("heading", { name: "Berserk" });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("heading", { name: "Vagabond" });
    expect(invokeMock).toHaveBeenCalledWith("discover_manga_catalog", {
      query: expect.objectContaining({ page: 2 }),
    });

    fireEvent.change(screen.getByLabelText("Search manga catalog"), {
      target: { value: "Berserk" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search Manga" }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("discover_manga_catalog", {
        query: expect.objectContaining({ query: "Berserk", page: 1 }),
      });
    });

    fireEvent.click(screen.getByRole("tab", { name: "Top Manga" }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("fetch_top_manga", {
        category: "topRated",
        page: 1,
      });
    });
    expect(screen.getByText("#1")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("heading", { name: "Vagabond" });
    expect(screen.getByText("#31")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("fetch_top_manga", {
      category: "topRated",
      page: 2,
    });
  });

  it("paginates seasonal anime in Seasons sub-tab including unknown lastPage providers", async () => {
    const seasonal1 = makeCatalog({
      serviceId: "55888",
      malId: 55888,
      title: "Dungeon Meshi",
      titleEnglish: "Delicious in Dungeon",
    });
    const seasonal2 = makeCatalog({
      serviceId: "52299",
      malId: 52299,
      title: "Solo Leveling",
      titleEnglish: "Solo Leveling",
    });

    invokeMock.mockImplementation((cmd: string, args?: { query?: { page?: number } }) => {
      if (cmd === "fetch_season") {
        const page = args?.query?.page ?? 1;
        return Promise.resolve(
          page === 2
            ? makePage([seasonal2], { currentPage: 2, perPage: 30, hasNextPage: false, lastPage: 2 })
            : makePage([seasonal1], { currentPage: 1, perPage: 30, hasNextPage: true, lastPage: null }),
        );
      }
      return Promise.resolve(makePage([]));
    });

    resetStore({ discoverSubTab: "seasons" });
    render(<DiscoverPage />);

    await screen.findByRole("heading", { name: "Dungeon Meshi" });
    const nav = screen.getByRole("navigation", { name: "Seasonal anime pagination" });
    expect(nav.className).toContain("justify-center");
    expect(screen.getByRole("button", { name: "1" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "2" })).toBeInTheDocument();
    expect(screen.getByText("…")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("heading", { name: "Solo Leveling" });
    expect(invokeMock).toHaveBeenCalledWith(
      "fetch_season",
      expect.objectContaining({
        query: expect.objectContaining({ page: 2 }),
      }),
    );

    // Changing season resets page back to 1
    fireEvent.click(screen.getByRole("button", { name: "Winter" }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        "fetch_season",
        expect.objectContaining({
          query: expect.objectContaining({ season: "winter", page: 1 }),
        }),
      );
    });
  });

  it("splits top-right mode buttons into adjacent Anime and Manga groups", async () => {
    invokeMock.mockResolvedValue(makePage([makeCatalog()]));

    render(<DiscoverPage />);
    await screen.findByRole("heading", { name: "Sousou no Frieren" });

    const tablist = screen.getByRole("tablist", { name: "Discover sections" });
    const animeGroup = screen.getByRole("group", { name: "Anime sections" });
    const mangaGroup = screen.getByRole("group", { name: "Manga sections" });

    expect(tablist).toContainElement(animeGroup);
    expect(tablist).toContainElement(mangaGroup);

    const animeTabs = Array.from(animeGroup.querySelectorAll('[role="tab"]')).map((el) =>
      el.textContent?.trim(),
    );
    const mangaTabs = Array.from(mangaGroup.querySelectorAll('[role="tab"]')).map((el) =>
      el.textContent?.trim(),
    );

    expect(animeTabs).toEqual(["Anime Search", "Top Anime", "Seasons"]);
    expect(mangaTabs).toEqual(["Manga Search", "Top Manga"]);
  });

  it("shows 1 2 3 4 5 … 10 numbered pagination with centered Previous and Next buttons", async () => {
    const show = makeCatalog();
    invokeMock.mockResolvedValue(
      makePage([show], { currentPage: 1, perPage: 30, hasNextPage: true, lastPage: 10 }),
    );

    render(<DiscoverPage />);
    await screen.findByRole("heading", { name: "Sousou no Frieren" });

    const nav = screen.getByRole("navigation", { name: "Anime search pagination" });
    expect(nav.className).toContain("justify-center");
    expect(nav.className).not.toContain("justify-between");

    const buttons = Array.from(nav.querySelectorAll("button")).map((el) =>
      el.textContent?.trim(),
    );
    expect(buttons).toEqual(["Previous", "1", "2", "3", "4", "5", "10", "Next"]);
    expect(nav.textContent).toContain("…");
  });

  it("toggles 'Hide on list' across Discover sections and preserves global ranks", async () => {
    const frieren = makeCatalog({
      serviceId: "52991",
      malId: 52991,
      title: "Sousou no Frieren",
    });
    const violet = makeCatalog({
      serviceId: "33352",
      malId: 33352,
      title: "Violet Evergarden",
      titleEnglish: "Violet Evergarden",
    });

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "fetch_top_anime") {
        return Promise.resolve(makePage([frieren, violet]));
      }
      return Promise.resolve(makePage([]));
    });

    resetStore({
      discoverSubTab: "top",
      animeList: [
        {
          id: 1,
          service: "myAnimeList",
          serviceId: "52991",
          malId: 52991,
          title: "Sousou no Frieren",
          titleEnglish: "Frieren: Beyond Journey's End",
          titleNative: null,
          synonyms: [],
          status: "watching",
          episodesWatched: 10,
          episodesTotal: 28,
          score: 9,
          synopsis: null,
          genres: ["Fantasy"],
          studio: "Madhouse",
          season: "fall",
          seasonYear: 2023,
          coverUrl: null,
          bannerUrl: null,
          localEpisodes: [],
          notes: null,
          updatedAt: 1700000000,
        },
      ],
    });

    render(<DiscoverPage />);
    await screen.findByRole("heading", { name: "Sousou no Frieren" });
    expect(screen.getByRole("heading", { name: "Violet Evergarden" })).toBeInTheDocument();
    expect(screen.getByText("#1")).toBeInTheDocument();
    expect(screen.getByText("#2")).toBeInTheDocument();

    const toggle = screen.getByRole("button", { name: /Hide on list/i });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("heading", { name: "Sousou no Frieren" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Violet Evergarden" })).toBeInTheDocument();
    // Preserves true global rank (#2) instead of renumbering to #1
    expect(screen.queryByText("#1")).not.toBeInTheDocument();
    expect(screen.getByText("#2")).toBeInTheDocument();
  });

  it("omits poster hover quick-add bar on Discover cards and opens preview modal on poster click", async () => {
    const violet = makeCatalog({
      serviceId: "33352",
      malId: 33352,
      title: "Violet Evergarden",
      titleEnglish: "Violet Evergarden",
    });

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "discover_catalog") return Promise.resolve(makePage([violet]));
      return Promise.resolve(makePage([]));
    });

    render(<DiscoverPage />);
    await screen.findByRole("heading", { name: "Violet Evergarden" });

    expect(screen.queryByTestId("catalog-hover-quick-add")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open Violet Evergarden details" }));
    expect(useAppStore.getState().previewCatalogAnime?.serviceId).toBe("33352");
  });

  it("places < > season steppers to the right of year dropdown, steps by season across years, and jumps to Upcoming", async () => {
    const seasonal = makeCatalog({
      serviceId: "55888",
      malId: 55888,
      title: "Dungeon Meshi",
    });

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "fetch_season") return Promise.resolve(makePage([seasonal]));
      return Promise.resolve(makePage([]));
    });

    resetStore({ discoverSubTab: "seasons" });
    render(<DiscoverPage />);
    await screen.findByRole("heading", { name: "Dungeon Meshi" });

    const yearSelect = screen.getByLabelText("Season year") as HTMLSelectElement;
    const prevBtn = screen.getByRole("button", { name: "Previous season" });
    const nextBtn = screen.getByRole("button", { name: "Next season" });
    const upcomingBtn = screen.getByRole("button", { name: "Upcoming" });

    // Both < and > buttons sit after the year dropdown in DOM order
    expect(
      yearSelect.compareDocumentPosition(prevBtn) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      prevBtn.compareDocumentPosition(nextBtn) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Start at Winter 2025 and step forward through all 4 seasons into Winter 2026
    fireEvent.change(yearSelect, { target: { value: "2025" } });
    fireEvent.click(screen.getByRole("button", { name: "Winter" }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("fetch_season", {
        query: { year: 2025, season: "winter", page: 1 },
      });
    });

    fireEvent.click(nextBtn);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("fetch_season", {
        query: { year: 2025, season: "spring", page: 1 },
      });
    });

    fireEvent.click(nextBtn);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("fetch_season", {
        query: { year: 2025, season: "summer", page: 1 },
      });
    });

    fireEvent.click(nextBtn);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("fetch_season", {
        query: { year: 2025, season: "fall", page: 1 },
      });
    });

    fireEvent.click(nextBtn);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("fetch_season", {
        query: { year: 2026, season: "winter", page: 1 },
      });
    });

    // Stepping backward crosses back into Fall 2025
    fireEvent.click(prevBtn);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("fetch_season", {
        query: { year: 2025, season: "fall", page: 1 },
      });
    });

    // Clicking Upcoming selects the next anime season relative to today
    const now = new Date();
    const month = now.getMonth();
    const expectedUpcoming =
      month <= 2
        ? { season: "spring", year: now.getFullYear() }
        : month <= 5
          ? { season: "summer", year: now.getFullYear() }
          : month <= 8
            ? { season: "fall", year: now.getFullYear() }
            : { season: "winter", year: now.getFullYear() + 1 };

    fireEvent.click(upcomingBtn);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("fetch_season", {
        query: { year: expectedUpcoming.year, season: expectedUpcoming.season, page: 1 },
      });
    });
    expect(upcomingBtn).toHaveAttribute("aria-pressed", "true");
  });
});
