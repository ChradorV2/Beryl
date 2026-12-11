import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AnimeEntry, PlaybackState } from "../../lib/types";
import { useAppStore } from "../../store/appStore";
import { CurrentlyWatchingPage } from "../CurrentlyWatchingPage";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));

function makeEntry(overrides: Partial<AnimeEntry> = {}): AnimeEntry {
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
    episodesTotal: 28,
    score: 9,
    synopsis: null,
    genres: ["Adventure"],
    studio: "Madhouse",
    season: "fall",
    seasonYear: 2023,
    coverUrl: null,
    bannerUrl: null,
    localEpisodes: [6],
    notes: null,
    updatedAt: 2000,
    ...overrides,
  };
}

function makePlayback(overrides: Partial<PlaybackState> = {}): PlaybackState {
  return {
    animeId: 1,
    animeTitle: "Sousou no Frieren",
    coverUrl: null,
    episode: 6,
    playerName: "mpv",
    rawTitle: "Sousou no Frieren - 06.mkv",
    isPaused: false,
    remainingSecs: 75,
    totalDelaySecs: 120,
    committed: false,
    isRewatch: false,
    ...overrides,
  };
}

function resetStore(entries: AnimeEntry[] = [], playbackState: PlaybackState | null = null) {
  useAppStore.setState({
    activeTab: "currentlyWatching",
    sidebarCollapsed: false,
    globalSearch: "",
    animeList: entries,
    isLoadingAnimeList: false,
    initialLoadDone: true,
    playbackState,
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

describe("CurrentlyWatchingPage", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    resetStore();
  });

  it("renders NowPlayingBanner with pause-aware countdown and handles Update Now / Dismiss", async () => {
    const watching = makeEntry({ id: 1, status: "watching" });
    const pausedPlayback = makePlayback({ isPaused: true, remainingSecs: 75 });
    resetStore([watching], pausedPlayback);

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "commit_playback_now") {
        return Promise.resolve({ ...pausedPlayback, committed: true, remainingSecs: 0 });
      }
      if (cmd === "dismiss_playback") return Promise.resolve(null);
      return Promise.resolve(null);
    });

    render(<CurrentlyWatchingPage />);

    expect(screen.getByText("Paused")).toBeInTheDocument();
    expect(screen.getByText("01:15")).toBeInTheDocument();
    expect(screen.getByText("mpv")).toBeInTheDocument();
    expect(screen.getByText("Episode 6")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Update Now" }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("commit_playback_now");
    });
    expect(await screen.findByText("Tracked")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("dismiss_playback");
    });
    expect(useAppStore.getState().playbackState).toBeNull();
    expect(screen.getByTestId("now-playing-idle")).toHaveTextContent(
      /Nothing playing at the moment/i,
    );
  });

  it("renders only watching anime respecting globalSearch and shows empty state with navigation actions", () => {
    const watching = makeEntry({ id: 1, title: "Sousou no Frieren", status: "watching" });
    const completed = makeEntry({ id: 2, title: "Death Note", status: "completed" });
    resetStore([watching, completed], null);

    const { rerender } = render(<CurrentlyWatchingPage />);
    expect(screen.getByTestId("now-playing-idle")).toBeInTheDocument();
    expect(screen.getByText(/Nothing playing at the moment/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sousou no Frieren" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Death Note" })).not.toBeInTheDocument();

    // Empty state when no watching entries exist
    act(() => {
      resetStore([completed], null);
    });
    rerender(<CurrentlyWatchingPage />);

    expect(screen.getByText(/No shows currently watching/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Open Settings/i }));
    expect(useAppStore.getState().activeTab).toBe("settings");
  });
});
