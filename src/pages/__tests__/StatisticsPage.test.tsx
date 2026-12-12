import { render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LibraryStats, MangaStats } from "../../lib/types";
import { useAppStore } from "../../store/appStore";
import { StatisticsPage } from "../StatisticsPage";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));

function makeStats(overrides: Partial<LibraryStats> = {}): LibraryStats {
  return {
    totalAnime: 42,
    totalEpisodesWatched: 852,
    estimatedDaysWatched: 14.2,
    meanScore: 8.35,
    scoredCount: 30,
    statusCounts: {
      watching: 8,
      completed: 22,
      onHold: 3,
      dropped: 2,
      planToWatch: 7,
    },
    scoreDistribution: [
      { score: 1, count: 0 },
      { score: 2, count: 0 },
      { score: 3, count: 1 },
      { score: 4, count: 0 },
      { score: 5, count: 2 },
      { score: 6, count: 3 },
      { score: 7, count: 5 },
      { score: 8, count: 9 },
      { score: 9, count: 7 },
      { score: 10, count: 3 },
    ],
    topGenres: [
      { genre: "Fantasy", count: 18 },
      { genre: "Drama", count: 14 },
      { genre: "Action", count: 11 },
    ],
    ...overrides,
  };
}

describe("StatisticsPage", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    useAppStore.setState({
      activeTab: "statistics",
      animeList: [],
      toasts: [],
    });
  });

  it("renders Anime and Manga KPI cards, status distributions, 1-10 score charts, and top genres", async () => {
    const mangaStats: MangaStats = {
      totalManga: 15,
      totalChaptersRead: 1240,
      totalVolumesRead: 98,
      meanScore: 8.8,
      scoredCount: 12,
      statusCounts: { reading: 4, completed: 8, onHold: 1, dropped: 0, planToRead: 2 },
      scoreDistribution: [{ score: 9, count: 6 }],
      topGenres: [{ genre: "Seinen", count: 9 }],
    };

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_statistics") return Promise.resolve(makeStats());
      if (cmd === "get_manga_statistics") return Promise.resolve(mangaStats);
      return Promise.resolve(null);
    });

    render(<StatisticsPage />);

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("get_statistics");
      expect(invokeMock).toHaveBeenCalledWith("get_manga_statistics");
    });

    const animeSection = await screen.findByRole("region", { name: "Anime statistics" });
    expect(within(animeSection).getByText("Total Anime")).toBeInTheDocument();
    expect(within(animeSection).getByText("42")).toBeInTheDocument();
    expect(within(animeSection).getByText("Episodes Watched")).toBeInTheDocument();
    expect(within(animeSection).getByText("852")).toBeInTheDocument();
    expect(within(animeSection).getByText("Days Watched")).toBeInTheDocument();
    expect(within(animeSection).getByText("14.2d")).toBeInTheDocument();
    expect(within(animeSection).getByText("Mean Score")).toBeInTheDocument();
    const animeMeanText = within(animeSection).getByText("8.35");
    expect(animeMeanText.parentElement?.querySelector('[data-testid="score-icon-8"]')).toBeInTheDocument();
    expect(animeMeanText.parentElement?.querySelector('[data-testid="score-icon-sparkles"]')).not.toBeInTheDocument();
    expect(within(animeSection).getByText("Watching")).toBeInTheDocument();
    expect(within(animeSection).getByText("Completed")).toBeInTheDocument();
    expect(within(animeSection).getByText("Plan to Watch")).toBeInTheDocument();
    for (let s = 1; s <= 10; s += 1) {
      expect(within(animeSection).getByTestId(`score-bar-${s}`)).toBeInTheDocument();
    }
    expect(within(animeSection).getByText("Fantasy")).toBeInTheDocument();

    const mangaSection = screen.getByRole("region", { name: "Manga statistics" });
    expect(within(mangaSection).getByText("Total Manga")).toBeInTheDocument();
    expect(within(mangaSection).getByText("15")).toBeInTheDocument();
    expect(within(mangaSection).getByText("Chapters Read")).toBeInTheDocument();
    expect(within(mangaSection).getByText("1240")).toBeInTheDocument();
    expect(within(mangaSection).getByText("Volumes Read")).toBeInTheDocument();
    expect(within(mangaSection).getByText("98")).toBeInTheDocument();
    const mangaMeanText = within(mangaSection).getByText("8.80");
    expect(mangaMeanText.parentElement?.querySelector('[data-testid="score-icon-8"]')).toBeInTheDocument();
    expect(mangaMeanText.parentElement?.querySelector('[data-testid="score-icon-sparkles"]')).toBeInTheDocument();
    expect(within(mangaSection).getByText("Seinen")).toBeInTheDocument();
  });
});
