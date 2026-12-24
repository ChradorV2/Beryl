import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AnimeCard } from "../AnimeCard";
import { CatalogAnimeCard } from "../CatalogAnimeCard";
import { CatalogPreviewModal } from "../CatalogPreviewModal";
import { ScoreSelect } from "../ScoreSelect";
import type { AnimeEntry, CatalogAnime } from "../../lib/types";
import { useAppStore } from "../../store/appStore";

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
    titleNative: null,
    synonyms: [],
    status: "watching",
    episodesWatched: 5,
    episodesTotal: 12,
    score: 9,
    synopsis: "An elf mage travels north.",
    genres: ["Adventure", "Fantasy"],
    studio: "Madhouse",
    season: "fall",
    seasonYear: 2026,
    coverUrl: null,
    bannerUrl: null,
    localEpisodes: [5, 6, 7],
    notes: null,
    updatedAt: 1700000000,
    airingStatus: "currentlyAiring",
    startDate: "2026-10-02",
    endDate: "2026-12-18",
    isRewatching: false,
    numTimesRewatched: 0,
    ...overrides,
  };
}

function makeCatalogAnime(overrides: Partial<CatalogAnime> = {}): CatalogAnime {
  return {
    service: "myAnimeList",
    serviceId: "457",
    malId: 457,
    title: "Mushishi",
    titleEnglish: "Mushi-Shi",
    synopsis: "A wandering master studies ethereal lifeforms.",
    episodesTotal: 26,
    score: 8.7,
    genres: ["Adventure", "Mystery"],
    studio: "Artland",
    season: "fall",
    seasonYear: 2005,
    coverUrl: null,
    bannerUrl: null,
    ...overrides,
  };
}

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(null);
  useAppStore.setState({
    activeTab: "currentlyWatching",
    animeList: [],
    mangaList: [],
    selectedAnimeId: null,
    selectedMangaId: null,
    previewCatalogAnime: null,
    previewCatalogManga: null,
    pendingNyaaQuery: null,
    toasts: [],
  });
});

describe("ScoreSelect", () => {
  it("lists MAL integer 1-10 scores with official labels, Unscored, and icons (no 0.5 increments)", () => {
    const onChange = vi.fn();
    render(<ScoreSelect value={0} onChange={onChange} ariaLabel="Score" />);

    const trigger = screen.getByRole("combobox", { name: "Score" });
    expect(trigger).toHaveTextContent("Unscored");
    expect(trigger).not.toHaveTextContent("Unscored (0)");

    fireEvent.click(trigger);

    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(11);
    expect(options[0]).toHaveTextContent("Unscored");
    expect(options[1]).toHaveTextContent("(10) Masterpiece");
    expect(options[10]).toHaveTextContent("(1) Appalling");
    expect(screen.queryByText(/\.5/)).not.toBeInTheDocument();

    // Every score 0..10 renders its own unique icon testid
    for (let score = 0; score <= 10; score += 1) {
      expect(screen.getAllByTestId(`score-icon-${score}`).length).toBeGreaterThanOrEqual(1);
    }

    fireEvent.click(options[1]);
    expect(onChange).toHaveBeenCalledWith(10);
  });
});

describe("AnimeCard right-click context menu & 2-line airing finale", () => {
  it("opens Taiga-style context menu on right-click with Open folder and Start new rewatch", async () => {
    const anime = makeAnime();
    useAppStore.setState({ animeList: [anime] });
    invokeMock.mockImplementation((cmd: string, args?: unknown) => {
      if (cmd === "open_anime_folder") return Promise.resolve(null);
      if (cmd === "update_anime_entry") {
        const { patch } = args as { patch: Partial<AnimeEntry> };
        return Promise.resolve({ ...anime, ...patch });
      }
      return Promise.resolve(null);
    });

    const { container } = render(<AnimeCard entry={anime} />);

    // 2-line airing finale chip with weeks left
    const finaleChip = screen.getByTestId("airing-finale-chip");
    expect(finaleChip).toHaveTextContent(/Episode \d+\/12 aired/);
    expect(finaleChip).toHaveTextContent(/Final, Dec 18, (this week|\d+ weeks? left)/);

    // Right-click opens context menu
    const article = container.querySelector("article")!;
    fireEvent.contextMenu(article, { clientX: 100, clientY: 120 });

    expect(screen.getByRole("menu", { name: /Sousou no Frieren actions/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Play next episode (#6)" })).toBeEnabled();
    expect(screen.getByRole("menuitem", { name: "Play last episode (#7)" })).toBeEnabled();

    fireEvent.click(screen.getByRole("menuitem", { name: "Open folder" }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("open_anime_folder", { animeId: 1 });
    });

    // Re-open menu and trigger Start new rewatch
    fireEvent.contextMenu(article, { clientX: 100, clientY: 120 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Start new rewatch" }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("update_anime_entry", {
        animeId: 1,
        patch: {
          isRewatching: true,
          episodesWatched: 0,
          status: "watching",
        },
      });
    });
  });

  it("searches Nyaa with entry title only in grid card, list card, and context menu", () => {
    const anime = makeAnime({ episodesWatched: 5, episodesTotal: 12 });

    const { unmount } = render(<AnimeCard entry={anime} variant="grid" />);
    const gridNyaaBtn = screen.getByRole("button", { name: "Search on Nyaa" });
    expect(gridNyaaBtn).toHaveAttribute("title", 'Search "Sousou no Frieren" on Nyaa');
    fireEvent.click(gridNyaaBtn);
    expect(useAppStore.getState().activeTab).toBe("torrents");
    expect(useAppStore.getState().pendingNyaaQuery).toBe("Sousou no Frieren");
    unmount();

    useAppStore.setState({ activeTab: "animeList", pendingNyaaQuery: null });
    const { container } = render(<AnimeCard entry={anime} variant="list" />);
    const listNyaaBtn = screen.getByRole("button", { name: "Search on Nyaa" });
    expect(listNyaaBtn).toHaveAttribute("title", 'Search "Sousou no Frieren" on Nyaa');
    fireEvent.click(listNyaaBtn);
    expect(useAppStore.getState().activeTab).toBe("torrents");
    expect(useAppStore.getState().pendingNyaaQuery).toBe("Sousou no Frieren");

    useAppStore.setState({ activeTab: "animeList", pendingNyaaQuery: null });
    fireEvent.contextMenu(container.querySelector("article")!, { clientX: 50, clientY: 60 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Search on Nyaa" }));
    expect(useAppStore.getState().activeTab).toBe("torrents");
    expect(useAppStore.getState().pendingNyaaQuery).toBe("Sousou no Frieren");
  });

  it("displays average MAL score with gem icon between +1 and Nyaa on grid and list cards", () => {
    const anime = makeAnime({ score: 9, meanScore: 7.58, localEpisodes: [] });

    const { unmount } = render(<AnimeCard entry={anime} variant="grid" />);
    const gridScore = screen.getByTestId("card-mean-score");
    expect(gridScore).toHaveTextContent("7.58");
    expect(gridScore.querySelector('[data-testid="score-icon-7"]')).toBeInTheDocument();
    expect(gridScore.querySelector('[data-testid="score-icon-sparkles"]')).toBeInTheDocument();

    const gridPlusOne = screen.getByTitle(`Increase episode for ${anime.title}`);
    const gridNyaa = screen.getByRole("button", { name: "Search on Nyaa" });
    expect(gridPlusOne.compareDocumentPosition(gridScore) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(gridScore.compareDocumentPosition(gridNyaa) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    unmount();

    render(<AnimeCard entry={anime} variant="list" />);
    const listScore = screen.getByTestId("card-mean-score");
    expect(listScore).toHaveTextContent("7.58");
    const listPlusOne = screen.getByTitle(`Increase episode for ${anime.title}`);
    const listNyaa = screen.getByRole("button", { name: "Search on Nyaa" });
    expect(listPlusOne.compareDocumentPosition(listScore) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(listScore.compareDocumentPosition(listNyaa) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows days-left countdown badge for Plan to Watch entries with finale under a week away", () => {
    const threeDaysFromNow = new Date(Date.now() + 3 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const ptwSoon = makeAnime({
      status: "planToWatch",
      airingStatus: "currentlyAiring",
      endDate: threeDaysFromNow,
    });

    const { unmount } = render(<AnimeCard entry={ptwSoon} variant="grid" />);
    expect(screen.getByTestId("ptw-countdown-badge")).toHaveTextContent(/^[23] days left$/);
    expect(screen.getByTestId("airing-finale-chip")).toHaveTextContent(/[23] days left/);
    unmount();

    const { unmount: unmountList } = render(<AnimeCard entry={ptwSoon} variant="list" />);
    expect(screen.getByTestId("ptw-countdown-badge")).toHaveTextContent(/^[23] days left$/);
    unmountList();

    const watchingSoon = makeAnime({
      status: "watching",
      airingStatus: "currentlyAiring",
      endDate: threeDaysFromNow,
    });
    render(<AnimeCard entry={watchingSoon} variant="grid" />);
    expect(screen.queryByTestId("ptw-countdown-badge")).not.toBeInTheDocument();
  });
});

describe("CatalogAnimeCard & CatalogPreviewModal", () => {
  it("opens expanded preview modal when clicking an untracked catalog card and loads Related Titles", async () => {
    const item = makeCatalogAnime({
      startDate: "2005-10-23",
      endDate: "2006-06-19",
    });
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_related_titles") {
        return Promise.resolve([
          {
            malId: 21939,
            mediaType: "anime",
            title: "Mushishi Zoku Shou",
            url: "https://myanimelist.net/anime/21939",
            relation: "Sequel",
          },
        ]);
      }
      return Promise.resolve(null);
    });

    render(
      <>
        <CatalogAnimeCard item={item} />
        <CatalogPreviewModal />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open Mushishi details" }));

    const dialog = await screen.findByRole("dialog", { name: "Mushishi" });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByTestId("preview-airing-dates")).toHaveTextContent(
      "Aired: Oct 23, 2005 to Jun 19, 2006",
    );
    expect(screen.getByTestId("catalog-preview-synopsis")).toHaveTextContent(
      "A wandering master studies ethereal lifeforms.",
    );

    await screen.findByRole("button", { name: /Mushishi Zoku Shou/i });
    expect(screen.getByText("Sequel")).toBeInTheDocument();
  });
});
