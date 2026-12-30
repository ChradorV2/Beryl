import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MangaCard } from "../../components/MangaCard";
import { MangaDetailModal } from "../../components/MangaDetailModal";
import type { CatalogManga, MangaEntry } from "../../lib/types";
import { useAppStore } from "../../store/appStore";
import { MangaListPage } from "../MangaListPage";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));

function makeManga(overrides: Partial<MangaEntry> = {}): MangaEntry {
  return {
    id: 101,
    service: "myAnimeList",
    serviceId: "126287",
    malId: 126287,
    title: "Sousou no Frieren",
    titleEnglish: "Frieren: Beyond Journey's End",
    titleNative: null,
    synonyms: [],
    status: "reading",
    chaptersRead: 142,
    chaptersTotal: null,
    volumesRead: 14,
    volumesTotal: null,
    score: 9.5,
    synopsis: "Elven mage continues her journey north.",
    genres: ["Adventure", "Fantasy"],
    authors: ["Kanehito Yamada"],
    mediaType: "manga",
    publishingStatus: "currentlyPublishing",
    startDate: "2020-04-28",
    endDate: null,
    coverUrl: null,
    notes: null,
    updatedAt: 2000,
    ...overrides,
  };
}

function resetStore(mangaList: MangaEntry[] = [makeManga()]) {
  useAppStore.setState({
    activeTab: "mangaList",
    discoverSubTab: "search",
    sidebarCollapsed: false,
    globalSearch: "",
    animeList: [],
    isLoadingAnimeList: false,
    mangaList,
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
    lastScanReport: null,
    toasts: [],
  });
}

describe("MangaListPage & MangaDetailModal", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    resetStore();
  });

  it("renders all 5 MAL manga buckets, increments chapters & volumes, and searches/adds manga", async () => {
    const readingManga = makeManga();
    const completedManga = makeManga({
      id: 102,
      serviceId: "2",
      malId: 2,
      title: "Monster",
      titleEnglish: "Monster",
      status: "completed",
      chaptersRead: 162,
      chaptersTotal: 162,
      volumesRead: 18,
      volumesTotal: 18,
      score: 10,
      publishingStatus: "finished",
    });
    const catalogResult: CatalogManga = {
      service: "myAnimeList",
      serviceId: "656",
      malId: 656,
      title: "Vagabond",
      titleEnglish: "Vagabond",
      synopsis: "Story of Miyamoto Musashi.",
      chaptersTotal: 327,
      volumesTotal: 37,
      score: 9.2,
      genres: ["Action", "Adventure"],
      authors: ["Takehiko Inoue"],
      mediaType: "manga",
      publishingStatus: "onHiatus",
      startDate: "1998-09-03",
      endDate: null,
      coverUrl: null,
    };

    invokeMock.mockImplementation((cmd: string, args?: unknown) => {
      if (cmd === "update_manga_entry") {
        const { mangaId, patch } = args as { mangaId: number; patch: Partial<MangaEntry> };
        const base = mangaId === 101 ? readingManga : completedManga;
        return Promise.resolve({ ...base, ...patch });
      }
      if (cmd === "search_manga_catalog") {
        return Promise.resolve([catalogResult]);
      }
      if (cmd === "add_manga_to_list") {
        return Promise.resolve(
          makeManga({
            id: 103,
            serviceId: "656",
            malId: 656,
            title: "Vagabond",
            status: "reading",
            chaptersRead: 0,
            chaptersTotal: 327,
            volumesRead: 0,
            volumesTotal: 37,
          }),
        );
      }
      return Promise.resolve(null);
    });

    resetStore([readingManga, completedManga]);
    render(<MangaListPage />);

    // All 5 MAL buckets visible
    expect(screen.getByRole("tab", { name: /Reading/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Completed/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /On Hold/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Dropped/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Plan to Read/i })).toBeInTheDocument();

    // Quick +1 ch and +1 vol
    fireEvent.click(screen.getByRole("button", { name: "Increment chapter for Sousou no Frieren" }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("update_manga_entry", {
        mangaId: 101,
        patch: { chaptersRead: 143 },
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Increment volume for Sousou no Frieren" }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("update_manga_entry", {
        mangaId: 101,
        patch: { volumesRead: 15 },
      });
    });

    // Switch to Completed tab
    fireEvent.click(screen.getByRole("tab", { name: /Completed/i }));
    expect(screen.getByRole("button", { name: "Monster" })).toBeInTheDocument();

    // Search and add manga inline
    fireEvent.click(screen.getByRole("button", { name: "Add Manga" }));
    fireEvent.change(screen.getByLabelText("Search manga to add"), {
      target: { value: "Vagabond" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search Manga" }));

    await screen.findByRole("heading", { name: "Vagabond" });
    fireEvent.click(screen.getByRole("button", { name: "+ Reading" }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("add_manga_to_list", {
        catalogItem: catalogResult,
        status: "reading",
      });
    });
  });

  it("opens MangaDetailModal to save chapters, volumes, status, score, and remove entry", async () => {
    const manga = makeManga();
    invokeMock.mockImplementation((cmd: string, args?: unknown) => {
      if (cmd === "update_manga_entry") {
        const { patch } = args as { patch: Partial<MangaEntry> };
        return Promise.resolve({ ...manga, ...patch });
      }
      if (cmd === "delete_manga_entry") {
        return Promise.resolve(null);
      }
      return Promise.resolve(null);
    });

    resetStore([manga]);
    useAppStore.setState({ selectedMangaId: 101 });
    render(<MangaDetailModal />);

    expect(screen.getByRole("heading", { name: "Sousou no Frieren" })).toBeInTheDocument();
    expect(screen.getByText("By Kanehito Yamada")).toBeInTheDocument();

    expect(screen.queryByRole("button", { name: "Save Changes" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Chapters Read"), { target: { value: "145" } });
    fireEvent.change(screen.getByLabelText("Volumes Read"), { target: { value: "15" } });
    fireEvent.change(screen.getByLabelText("Manga Status"), { target: { value: "onHold" } });
    const notesInput = screen.getByLabelText("Manga Notes");
    fireEvent.change(notesInput, { target: { value: "Waiting for next arc" } });
    fireEvent.blur(notesInput);

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("update_manga_entry", {
        mangaId: 101,
        patch: expect.objectContaining({ chaptersRead: 145 }),
      });
      expect(invokeMock).toHaveBeenCalledWith("update_manga_entry", {
        mangaId: 101,
        patch: expect.objectContaining({ volumesRead: 15 }),
      });
      expect(invokeMock).toHaveBeenCalledWith("update_manga_entry", {
        mangaId: 101,
        patch: expect.objectContaining({ status: "onHold" }),
      });
      expect(invokeMock).toHaveBeenCalledWith("update_manga_entry", {
        mangaId: 101,
        patch: expect.objectContaining({ notes: "Waiting for next arc" }),
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("delete_manga_entry", { mangaId: 101 });
      expect(useAppStore.getState().mangaList).toHaveLength(0);
    });
  });

  it("displays average MAL score on small card views (grid and list) and expanded MangaDetailModal", async () => {
    invokeMock.mockResolvedValue([]);
    const manga = makeManga({ score: 9, meanScore: 8.85 });
    resetStore([manga]);

    const { unmount: unmountGrid } = render(<MangaCard entry={manga} variant="grid" />);
    const gridScore = screen.getByTestId("card-mean-score");
    expect(gridScore).toHaveTextContent("8.85");
    expect(gridScore.querySelector('[data-testid="score-icon-8"]')).toBeInTheDocument();
    expect(gridScore.querySelector('[data-testid="score-icon-sparkles"]')).toBeInTheDocument();
    unmountGrid();

    const { unmount: unmountList } = render(<MangaCard entry={manga} variant="list" />);
    const listScore = screen.getByTestId("card-mean-score");
    expect(listScore).toHaveTextContent("8.85");
    expect(listScore.querySelector('[data-testid="score-icon-8"]')).toBeInTheDocument();
    unmountList();

    useAppStore.setState({ selectedMangaId: manga.id });
    render(<MangaDetailModal />);
    const detailScore = screen.getByTestId("detail-mean-score");
    expect(detailScore).toHaveTextContent("8.85");
    expect(detailScore.querySelector('[data-testid="score-icon-8"]')).toBeInTheDocument();
    expect(detailScore.querySelector('[data-testid="score-icon-sparkles"]')).toBeInTheDocument();
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("get_related_titles", {
        mediaType: "manga",
        malId: manga.malId,
      });
    });
  });

  it("keeps grid card progress steppers on one non-wrapping row and pairs MAL score with Nyaa", () => {
    const manga = makeManga({
      meanScore: 8.85,
      readUrl: "https://mangadex.org/title/frieren",
    });
    resetStore([manga]);

    render(<MangaCard entry={manga} variant="grid" />);

    const decBtn = screen.getByRole("button", { name: `Decrement chapter for ${manga.title}` });
    const incChBtn = screen.getByRole("button", { name: `Increment chapter for ${manga.title}` });
    const incVolBtn = screen.getByRole("button", { name: `Increment volume for ${manga.title}` });
    const meanScore = screen.getByTestId("card-mean-score");
    const nyaaBtn = screen.getByRole("button", { name: "Search manga on Nyaa" });
    const readBtn = screen.getByRole("button", { name: `Read ${manga.title}` });

    expect(decBtn.parentElement).toBe(incChBtn.parentElement);
    expect(incChBtn.parentElement).toBe(incVolBtn.parentElement);
    expect(decBtn.parentElement).not.toHaveClass("flex-wrap");

    expect(meanScore.parentElement).toBe(nyaaBtn.parentElement);
    expect(meanScore.parentElement).not.toBe(decBtn.parentElement);
    expect(
      meanScore.parentElement!.compareDocumentPosition(decBtn.parentElement!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(nyaaBtn).not.toHaveClass("w-full");

    expect(readBtn).toHaveClass("w-full");
  });
});
