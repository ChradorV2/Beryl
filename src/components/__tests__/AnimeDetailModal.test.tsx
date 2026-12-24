import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AnimeDetailModal } from "../AnimeDetailModal";
import type { AnimeDetailPayload, AnimeEntry } from "../../lib/types";
import { useAppStore } from "../../store/appStore";

const invokeMock = vi.fn();
const openDialogMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: (...args: unknown[]) => openDialogMock(...args),
}));

function makeEntry(overrides: Partial<AnimeEntry> = {}): AnimeEntry {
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
    synopsis: "After the party of heroes defeated the Demon King, Frieren journeys onward.",
    genres: ["Adventure", "Drama", "Fantasy"],
    studio: "Madhouse",
    season: "fall",
    seasonYear: 2023,
    coverUrl: null,
    bannerUrl: null,
    localEpisodes: [5, 6],
    notes: "Great soundtrack",
    updatedAt: 1000,
    ...overrides,
  };
}

function resetStore(selectedAnimeId: number | null = null) {
  useAppStore.setState({
    activeTab: "currentlyWatching",
    sidebarCollapsed: false,
    globalSearch: "",
    animeList: [makeEntry()],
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
    selectedAnimeId,
    pendingNyaaQuery: null,
    lastScanReport: null,
    toasts: [],
  });
}

describe("AnimeDetailModal", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    openDialogMock.mockReset();
    resetStore(null);
  });

  it("saves custom title aliases and assigned folder override and refreshes local episodes immediately", async () => {
    const entry = makeEntry({ localEpisodes: [] });
    const initialPayload: AnimeDetailPayload = {
      entry,
      override: null,
      localFiles: [],
      cachedBannerPath: null,
    };
    const refreshedPayload: AnimeDetailPayload = {
      entry: { ...entry, localEpisodes: [6] },
      override: {
        animeId: 1,
        assignedFolder: "D:\\Anime\\Frieren",
        customAliases: ["Frieren"],
      },
      localFiles: [
        {
          animeId: 1,
          episodeNumber: 6,
          filePath: "D:\\Anime\\Frieren\\Frieren - 06.mkv",
          fileSize: 1_250_000_000,
        },
      ],
      cachedBannerPath: null,
    };

    let overrideSaved = false;
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_anime_detail") {
        return Promise.resolve(overrideSaved ? refreshedPayload : initialPayload);
      }
      if (cmd === "set_anime_override") {
        overrideSaved = true;
        return Promise.resolve(null);
      }
      return Promise.resolve(null);
    });

    resetStore(1);
    render(<AnimeDetailModal />);

    await screen.findByRole("heading", { name: "Sousou no Frieren" });
    expect(screen.getByText("Local Episodes (0)")).toBeInTheDocument();

    // Manual Matching Overrides and Local Episodes start collapsed by default.
    expect(screen.queryByLabelText("Custom Title Alias")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Manual Matching Overrides/i }));

    const aliasInput = screen.getByLabelText("Custom Title Alias");
    fireEvent.change(aliasInput, { target: { value: "Frieren" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    expect(screen.getByText("Frieren")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save Overrides" })).not.toBeInTheDocument();

    const folderInput = screen.getByLabelText("Assigned Folder");
    fireEvent.change(folderInput, { target: { value: "D:\\Anime\\Frieren" } });
    fireEvent.blur(folderInput);

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("set_anime_override", {
        overrideData: {
          animeId: 1,
          assignedFolder: "D:\\Anime\\Frieren",
          customAliases: ["Frieren"],
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByText("Local Episodes (1)")).toBeInTheDocument();
      expect(useAppStore.getState().animeList[0]?.localEpisodes).toEqual([6]);
    });

    // Expanding Local Episodes reveals the matched file.
    fireEvent.click(screen.getByRole("button", { name: /Local Episodes \(1\)/i }));
    expect(screen.getByText("Frieren - 06.mkv")).toBeInTheDocument();
  });

  it("renders banner, updates tracking fields, launches local episodes, and supports Browse/Escape", async () => {
    const entry = makeEntry();
    const payload: AnimeDetailPayload = {
      entry,
      override: {
        animeId: 1,
        assignedFolder: "D:\\Existing\\Frieren",
        customAliases: ["Frieren S1"],
      },
      localFiles: [
        {
          animeId: 1,
          episodeNumber: 6,
          filePath: "D:\\Anime\\Frieren\\Frieren - 06.mkv",
          fileSize: 1_073_741_824,
        },
        {
          animeId: 1,
          episodeNumber: 5,
          filePath: "D:\\Anime\\Frieren\\Frieren - 05.mkv",
          fileSize: 524_288_000,
        },
      ],
      cachedBannerPath: "C:\\cache\\banners\\frieren.jpg",
    };

    invokeMock.mockImplementation((cmd: string, args?: unknown) => {
      if (cmd === "get_anime_detail") return Promise.resolve(payload);
      if (cmd === "update_anime_entry") {
        const { patch } = args as { patch: Partial<AnimeEntry> };
        return Promise.resolve({ ...entry, ...patch });
      }
      if (cmd === "play_local_episode") return Promise.resolve(null);
      return Promise.resolve(null);
    });

    openDialogMock.mockResolvedValue("D:\\Picked\\Frieren");

    resetStore(1);
    render(<AnimeDetailModal />);

    await screen.findByRole("heading", { name: "Sousou no Frieren" });

    // Banner uses convertFileSrc
    const bannerImg = screen.getByTestId("detail-banner-image");
    expect(bannerImg).toHaveAttribute(
      "src",
      "asset://localhost/C%3A%5Ccache%5Cbanners%5Cfrieren.jpg",
    );

    // Expand Local Episodes (collapsed by default) and verify ascending order (Ep 5 before Ep 6)
    fireEvent.click(screen.getByRole("button", { name: /Local Episodes \(2\)/i }));
    const playButtons = screen.getAllByRole("button", { name: /^Play$/i });
    expect(playButtons).toHaveLength(2);
    fireEvent.click(playButtons[0]);

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("play_local_episode", {
        filePath: "D:\\Anime\\Frieren\\Frieren - 05.mkv",
      });
    });

    // Expand Manual Matching Overrides and verify Browse folder populates Assigned Folder
    fireEvent.click(screen.getByRole("button", { name: /Manual Matching Overrides/i }));
    fireEvent.click(screen.getByRole("button", { name: "Browse..." }));
    await waitFor(() => {
      expect(screen.getByLabelText("Assigned Folder")).toHaveValue("D:\\Picked\\Frieren");
    });

    // Update tracking status, episodes, MAL integer score, rewatch state & notes (auto-saves without Save button)
    expect(screen.queryByRole("button", { name: "Save Changes" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Status"), {
      target: { value: "completed" },
    });
    fireEvent.change(screen.getByLabelText("Episodes Watched"), {
      target: { value: "28" },
    });
    fireEvent.click(screen.getByRole("combobox", { name: "Score" }));
    fireEvent.click(screen.getByRole("option", { name: "(10) Masterpiece" }));
    fireEvent.click(screen.getByLabelText("Rewatching"));
    fireEvent.click(screen.getByRole("button", { name: "Increase times rewatched" }));
    const notesInput = screen.getByLabelText("Notes");
    fireEvent.change(notesInput, {
      target: { value: "Masterpiece" },
    });
    fireEvent.blur(notesInput);

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("update_anime_entry", {
        animeId: 1,
        patch: expect.objectContaining({ status: "completed" }),
      });
      expect(invokeMock).toHaveBeenCalledWith("update_anime_entry", {
        animeId: 1,
        patch: expect.objectContaining({ episodesWatched: 28 }),
      });
      expect(invokeMock).toHaveBeenCalledWith("update_anime_entry", {
        animeId: 1,
        patch: expect.objectContaining({ score: 10 }),
      });
      expect(invokeMock).toHaveBeenCalledWith("update_anime_entry", {
        animeId: 1,
        patch: expect.objectContaining({ isRewatching: true }),
      });
      expect(invokeMock).toHaveBeenCalledWith("update_anime_entry", {
        animeId: 1,
        patch: expect.objectContaining({ numTimesRewatched: 1 }),
      });
      expect(invokeMock).toHaveBeenCalledWith("update_anime_entry", {
        animeId: 1,
        patch: expect.objectContaining({ notes: "Masterpiece" }),
      });
    });

    // Escape closes modal
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useAppStore.getState().selectedAnimeId).toBeNull();
  });

  it("renders immediately with blurred fallback and upgrades backdrop lazily when resolve_anime_banner completes", async () => {
    const entry = makeEntry({ id: 1, title: "Show One" });
    const entryTwo = makeEntry({ id: 2, title: "Show Two", malId: 99999 });
    let resolveBannerOne!: (value: string | null) => void;
    let resolveBannerTwo!: (value: string | null) => void;

    invokeMock.mockImplementation((cmd: string, args?: unknown) => {
      const { animeId } = (args ?? {}) as { animeId?: number };
      if (cmd === "get_anime_detail") {
        return Promise.resolve({
          entry: animeId === 2 ? entryTwo : entry,
          override: null,
          localFiles: [],
          cachedBannerPath: null,
        } satisfies AnimeDetailPayload);
      }
      if (cmd === "resolve_anime_banner") {
        return new Promise<string | null>((resolve) => {
          if (animeId === 2) {
            resolveBannerTwo = resolve;
          } else {
            resolveBannerOne = resolve;
          }
        });
      }
      return Promise.resolve(null);
    });

    resetStore(1);
    const { rerender } = render(<AnimeDetailModal />);

    // Renders immediately while resolve_anime_banner is still pending.
    await screen.findByRole("heading", { name: "Show One" });
    expect(screen.queryByTestId("detail-banner-image")).not.toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("resolve_anime_banner", { animeId: 1 });

    // Switch to anime 2 before anime 1's banner finishes resolving.
    await act(async () => {
      useAppStore.setState({ selectedAnimeId: 2 });
      rerender(<AnimeDetailModal />);
    });
    await screen.findByRole("heading", { name: "Show Two" });
    expect(invokeMock).toHaveBeenCalledWith("resolve_anime_banner", { animeId: 2 });

    // Stale banner from anime 1 must be ignored.
    await act(async () => {
      resolveBannerOne("C:\\cache\\banners\\stale-one.jpg");
    });
    expect(screen.queryByTestId("detail-banner-image")).not.toBeInTheDocument();

    // Banner for current anime 2 upgrades the backdrop.
    await act(async () => {
      resolveBannerTwo("C:\\cache\\banners\\show-two.jpg");
    });
    const bannerImg = await screen.findByTestId("detail-banner-image");
    expect(bannerImg).toHaveAttribute(
      "src",
      "asset://localhost/C%3A%5Ccache%5Cbanners%5Cshow-two.jpg",
    );
  });

  it("displays estimated finale for currently airing anime and Unknown when dates/total are undetermined", async () => {
    const knownEntry = makeEntry({
      id: 10,
      title: "Airing Known",
      airingStatus: "currentlyAiring",
      episodesTotal: 12,
      startDate: "2026-04-04",
      endDate: "2026-06-20",
    });
    const unknownEntry = makeEntry({
      id: 11,
      title: "Airing Unknown",
      airingStatus: "currentlyAiring",
      episodesTotal: null,
      startDate: null,
      endDate: null,
    });

    invokeMock.mockImplementation((cmd: string, args?: { animeId?: number }) => {
      if (cmd === "get_anime_detail") {
        const entry = args?.animeId === 10 ? knownEntry : unknownEntry;
        return Promise.resolve({
          entry,
          override: null,
          localFiles: [],
          cachedBannerPath: null,
        } satisfies AnimeDetailPayload);
      }
      if (cmd === "resolve_anime_banner") return Promise.resolve(null);
      return Promise.resolve(null);
    });

    resetStore(10);
    const { rerender } = render(<AnimeDetailModal />);
    await screen.findByRole("heading", { name: "Airing Known" });
    expect(screen.getByTestId("detail-airing-finale")).toHaveTextContent(/Finale: Jun 20, 2026/i);

    await act(async () => {
      useAppStore.setState({ selectedAnimeId: 11 });
      rerender(<AnimeDetailModal />);
    });
    await screen.findByRole("heading", { name: "Airing Unknown" });
    expect(screen.getByTestId("detail-airing-finale")).toHaveTextContent("Est. finale: Unknown");
  });

  it("loads and renders similar anime by theme & synopsis with quick Plan to Watch action", async () => {
    const entry = makeEntry({ id: 20, title: "Sousou no Frieren" });
    const addedEntry = makeEntry({
      id: 21,
      serviceId: "457",
      malId: 457,
      title: "Mushishi",
      status: "planToWatch",
    });

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_anime_detail") {
        return Promise.resolve({
          entry,
          override: null,
          localFiles: [],
          cachedBannerPath: null,
        } satisfies AnimeDetailPayload);
      }
      if (cmd === "resolve_anime_banner") return Promise.resolve(null);
      if (cmd === "get_similar_anime") {
        return Promise.resolve([
          {
            anime: {
              service: "myAnimeList",
              serviceId: "457",
              malId: 457,
              title: "Mushishi",
              titleEnglish: "Mushishi",
              synopsis: "A wandering master investigates spirit creatures.",
              episodesTotal: 26,
              score: 8.7,
              genres: ["Adventure", "Fantasy", "Mystery"],
              studio: "Artland",
              season: "fall",
              seasonYear: 2005,
              coverUrl: null,
              bannerUrl: null,
            },
            matchPercent: 92,
            reasons: ["Travel", "Melancholy"],
          },
        ]);
      }
      if (cmd === "add_anime_to_list") {
        return Promise.resolve(addedEntry);
      }
      return Promise.resolve(null);
    });

    resetStore(20);
    render(<AnimeDetailModal />);

    await screen.findByText("92% match");
    expect(screen.getByText("Similar by theme & synopsis")).toBeInTheDocument();
    expect(screen.getAllByText("Mushishi").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Travel")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "+ Plan to Watch" }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        "add_anime_to_list",
        expect.objectContaining({
          status: "planToWatch",
        }),
      );
    });
  });

  it("displays average MAL score with gem icon on the title row when meanScore is present", async () => {
    const entry = makeEntry({ id: 30, title: "Full Metal Panic!", score: 0, meanScore: 7.58 });
    const payload: AnimeDetailPayload = {
      entry,
      override: null,
      localFiles: [],
      cachedBannerPath: null,
    };

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_anime_detail") return Promise.resolve(payload);
      if (cmd === "get_similar_anime") return Promise.resolve([]);
      if (cmd === "get_related_titles") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    resetStore(30);
    render(<AnimeDetailModal />);

    const heading = await screen.findByRole("heading", { name: "Full Metal Panic!" });
    const meanBadge = screen.getByTestId("detail-mean-score");
    expect(meanBadge).toHaveTextContent("7.58");
    expect(meanBadge.querySelector('[data-testid="score-icon-7"]')).toBeInTheDocument();
    expect(meanBadge.querySelector('[data-testid="score-icon-sparkles"]')).toBeInTheDocument();
    expect(heading.parentElement).toContainElement(meanBadge);
  });

  it("displays MAL-formatted airing start and finish dates in expanded detail view", async () => {
    const finishedEntry = makeEntry({
      id: 40,
      title: "Sousou no Frieren",
      airingStatus: "finishedAiring",
      startDate: "2023-09-29",
      endDate: "2024-03-22",
    });
    const ongoingEntry = makeEntry({
      id: 41,
      title: "Ongoing Show",
      airingStatus: "currentlyAiring",
      startDate: "2026-10-04",
      endDate: null,
    });

    invokeMock.mockImplementation((cmd: string, args?: { animeId?: number }) => {
      if (cmd === "get_anime_detail") {
        const entry = args?.animeId === 40 ? finishedEntry : ongoingEntry;
        return Promise.resolve({
          entry,
          override: null,
          localFiles: [],
          cachedBannerPath: null,
        } satisfies AnimeDetailPayload);
      }
      if (cmd === "get_similar_anime") return Promise.resolve([]);
      if (cmd === "get_related_titles") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    resetStore(40);
    const { rerender } = render(<AnimeDetailModal />);
    await screen.findByRole("heading", { name: "Sousou no Frieren" });
    expect(screen.getByTestId("detail-airing-dates")).toHaveTextContent(
      "Aired: Sep 29, 2023 to Mar 22, 2024",
    );

    await act(async () => {
      useAppStore.setState({ selectedAnimeId: 41 });
      rerender(<AnimeDetailModal />);
    });
    await screen.findByRole("heading", { name: "Ongoing Show" });
    expect(screen.getByTestId("detail-airing-dates")).toHaveTextContent(
      "Aired: Oct 4, 2026 to ?",
    );
  });
});
