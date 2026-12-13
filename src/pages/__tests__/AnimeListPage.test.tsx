import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearTabState } from "../../lib/tabStateCache";
import type { AnimeDetailPayload, AnimeEntry } from "../../lib/types";
import { useAppStore } from "../../store/appStore";
import { AnimeListPage } from "../AnimeListPage";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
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
    synonyms: ["Frieren"],
    status: "watching",
    episodesWatched: 5,
    episodesTotal: 28,
    score: 9,
    synopsis: "An elf mage embarks on a new journey.",
    genres: ["Adventure", "Drama", "Fantasy"],
    studio: "Madhouse",
    season: "fall",
    seasonYear: 2023,
    coverUrl: null,
    bannerUrl: null,
    localEpisodes: [6],
    notes: null,
    updatedAt: 3000,
    ...overrides,
  };
}

function resetStore(entries: AnimeEntry[] = []) {
  useAppStore.setState({
    activeTab: "animeList",
    sidebarCollapsed: false,
    globalSearch: "",
    animeList: entries,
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
    settings: null,
    authStatus: null,
    selectedAnimeId: null,
    pendingNyaaQuery: null,
    lastScanReport: null,
    toasts: [],
  });
}

describe("AnimeListPage", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    clearTabState("animeList");
    resetStore();
  });

  it("defaults sort to Last Updated (most recently updated first)", () => {
    const olderAlphaFirst = makeAnime({
      id: 1,
      title: "A Certain Magical Index",
      status: "watching",
      updatedAt: 100,
    });
    const newerAlphaLast = makeAnime({
      id: 2,
      serviceId: "999",
      title: "Zetsuen no Tempest",
      status: "watching",
      updatedAt: 500,
    });
    resetStore([olderAlphaFirst, newerAlphaLast]);

    render(<AnimeListPage />);

    const sortSelect = screen.getByLabelText("Sort anime list") as HTMLSelectElement;
    expect(sortSelect.value).toBe("updated");

    const cards = screen.getAllByRole("article");
    expect(within(cards[0]).getByRole("button", { name: "Zetsuen no Tempest" })).toBeInTheDocument();
    expect(
      within(cards[1]).getByRole("button", { name: "A Certain Magical Index" }),
    ).toBeInTheDocument();
  });

  it("filters anime across MAL status buckets and increments progress via +1", async () => {
    const watchingAnime = makeAnime({
      id: 1,
      title: "Sousou no Frieren",
      status: "watching",
      episodesWatched: 5,
      episodesTotal: 28,
      localEpisodes: [6],
    });
    const completedAnime = makeAnime({
      id: 2,
      serviceId: "1535",
      title: "Death Note",
      status: "completed",
      episodesWatched: 37,
      episodesTotal: 37,
      score: 8.5,
      localEpisodes: [],
      updatedAt: 2000,
    });
    const planAnime = makeAnime({
      id: 3,
      serviceId: "5114",
      title: "Fullmetal Alchemist: Brotherhood",
      status: "planToWatch",
      episodesWatched: 0,
      episodesTotal: 64,
      score: 0,
      localEpisodes: [],
      updatedAt: 1000,
    });

    resetStore([watchingAnime, completedAnime, planAnime]);

    invokeMock.mockImplementation((cmd: string, args?: unknown) => {
      if (cmd === "update_anime_entry") {
        const { animeId, patch } = args as { animeId: number; patch: { episodesWatched?: number } };
        return Promise.resolve({
          ...watchingAnime,
          id: animeId,
          episodesWatched: patch.episodesWatched ?? watchingAnime.episodesWatched,
        });
      }
      return Promise.resolve(null);
    });

    render(<AnimeListPage />);

    // Verify MAL bucket tab counts
    const watchingTab = screen.getByRole("tab", { name: /Currently Watching/i });
    const completedTab = screen.getByRole("tab", { name: /Completed/i });
    const onHoldTab = screen.getByRole("tab", { name: /On Hold/i });
    const droppedTab = screen.getByRole("tab", { name: /Dropped/i });
    const planTab = screen.getByRole("tab", { name: /Plan to Watch/i });
    const allTab = screen.getByRole("tab", { name: /All/i });

    expect(within(watchingTab).getByText("1")).toBeInTheDocument();
    expect(within(completedTab).getByText("1")).toBeInTheDocument();
    expect(within(onHoldTab).getByText("0")).toBeInTheDocument();
    expect(within(droppedTab).getByText("0")).toBeInTheDocument();
    expect(within(planTab).getByText("1")).toBeInTheDocument();
    expect(within(allTab).getByText("3")).toBeInTheDocument();

    // Switch to Plan to Watch -> shows only PlanToWatch item
    fireEvent.click(planTab);
    expect(
      screen.getByRole("button", { name: "Fullmetal Alchemist: Brotherhood" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sousou no Frieren" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Death Note" })).not.toBeInTheDocument();

    // Switch back to Watching and click +1 -> invokes update_anime_entry with episodesWatched: 6
    fireEvent.click(watchingTab);
    expect(screen.getByRole("button", { name: "Sousou no Frieren" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "+1" }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("update_anime_entry", {
        animeId: 1,
        patch: { episodesWatched: 6 },
      });
    });

    await waitFor(() => {
      expect(screen.getByText("6 / 28")).toBeInTheDocument();
    });
  });

  it("supports Compact List view with DualProgressBar, local episode Play, and Search on Nyaa", async () => {
    const frieren = makeAnime({
      id: 10,
      title: "Sousou no Frieren",
      status: "watching",
      episodesWatched: 5,
      episodesTotal: 28,
      localEpisodes: [6],
    });
    resetStore([frieren]);

    const detailPayload: AnimeDetailPayload = {
      entry: frieren,
      override: null,
      localFiles: [
        {
          animeId: 10,
          episodeNumber: 6,
          filePath: "D:\\Anime\\Frieren\\Frieren - 06.mkv",
          fileSize: 1_500_000_000,
        },
      ],
      cachedBannerPath: null,
    };

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_anime_detail") return Promise.resolve(detailPayload);
      if (cmd === "play_local_episode") return Promise.resolve(null);
      return Promise.resolve(null);
    });

    render(<AnimeListPage />);

    // Toggle to Compact List view
    fireEvent.click(screen.getByRole("button", { name: /List view/i }));
    expect(screen.getByTestId("dual-progress-bar")).toBeInTheDocument();

    // Play Ep 6 should resolve local file path and launch playback
    fireEvent.click(screen.getByRole("button", { name: "Play Ep 6" }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("get_anime_detail", { animeId: 10 });
      expect(invokeMock).toHaveBeenCalledWith("play_local_episode", {
        filePath: "D:\\Anime\\Frieren\\Frieren - 06.mkv",
      });
    });

    // Search on Nyaa switches to Torrents tab with anime title only
    fireEvent.click(screen.getByRole("button", { name: /Search on Nyaa/i }));
    expect(useAppStore.getState().activeTab).toBe("torrents");
    expect(useAppStore.getState().pendingNyaaQuery).toBe("Sousou no Frieren");
  });

  it("filters by both globalSearch and local filter, and sorts entries", async () => {
    const frieren = makeAnime({
      id: 1,
      title: "Sousou no Frieren",
      score: 9,
      status: "watching",
      updatedAt: 100,
    });
    const dandadan = makeAnime({
      id: 2,
      title: "Dandadan",
      titleEnglish: null,
      titleNative: null,
      synonyms: [],
      score: 10,
      status: "watching",
      updatedAt: 500,
    });
    resetStore([frieren, dandadan]);

    render(<AnimeListPage />);

    fireEvent.change(screen.getByLabelText("Sort anime list"), {
      target: { value: "score" },
    });

    const cards = screen.getAllByRole("article");
    expect(within(cards[0]).getByRole("button", { name: "Dandadan" })).toBeInTheDocument();
    expect(within(cards[1]).getByRole("button", { name: "Sousou no Frieren" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Filter anime in list"), {
      target: { value: "Frieren" },
    });
    expect(screen.getByRole("button", { name: "Sousou no Frieren" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Dandadan" })).not.toBeInTheDocument();

    // Also respects globalSearch from TopBar
    fireEvent.change(screen.getByLabelText("Filter anime in list"), {
      target: { value: "" },
    });
    act(() => {
      useAppStore.getState().setGlobalSearch("Dandadan");
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Dandadan" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Sousou no Frieren" })).not.toBeInTheDocument();
    });
  });

  it("groups Plan to Watch entries under Currently Airing, Finished Airing, and Not Aired Yet sections with quick filter buttons", () => {
    const airing = makeAnime({
      id: 11,
      title: "Spring Airing Show",
      status: "planToWatch",
      episodesWatched: 0,
      episodesTotal: 12,
      airingStatus: "currentlyAiring",
      startDate: "2026-04-04",
    });
    const finished = makeAnime({
      id: 12,
      title: "Finished Classic",
      status: "planToWatch",
      episodesWatched: 0,
      episodesTotal: 24,
      airingStatus: "finishedAiring",
    });
    const upcoming = makeAnime({
      id: 13,
      title: "Future Sequel",
      status: "planToWatch",
      episodesWatched: 0,
      episodesTotal: null,
      airingStatus: "notYetAired",
    });
    resetStore([upcoming, finished, airing]);

    render(<AnimeListPage />);
    fireEvent.click(screen.getByRole("tab", { name: /Plan to Watch/i }));

    const airingSection = screen.getByTestId("ptw-section-currentlyAiring");
    const finishedSection = screen.getByTestId("ptw-section-finishedAiring");
    const notAiredSection = screen.getByTestId("ptw-section-notYetAired");

    expect(within(airingSection).getByText("Currently Airing")).toBeInTheDocument();
    expect(within(airingSection).getByRole("button", { name: "Spring Airing Show" })).toBeInTheDocument();
    expect(within(finishedSection).getByText("Finished Airing")).toBeInTheDocument();
    expect(within(finishedSection).getByRole("button", { name: "Finished Classic" })).toBeInTheDocument();
    expect(within(notAiredSection).getByText("Not Aired Yet")).toBeInTheDocument();
    expect(within(notAiredSection).getByRole("button", { name: "Future Sequel" })).toBeInTheDocument();
    expect(screen.queryByTestId("ptw-section-unknown")).not.toBeInTheDocument();

    // Quick-filter buttons under Plan to Watch
    const filterBar = screen.getByRole("group", { name: "Filter Plan to Watch by airing status" });
    fireEvent.click(within(filterBar).getByRole("button", { name: /Currently Airing/i }));
    expect(screen.getByTestId("ptw-section-currentlyAiring")).toBeInTheDocument();
    expect(screen.queryByTestId("ptw-section-finishedAiring")).not.toBeInTheDocument();
    expect(screen.queryByTestId("ptw-section-notYetAired")).not.toBeInTheDocument();
  });
});
