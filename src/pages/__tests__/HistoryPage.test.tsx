import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearTabState } from "../../lib/tabStateCache";
import type { HistoryEvent } from "../../lib/types";
import { useAppStore } from "../../store/appStore";
import { HistoryPage } from "../HistoryPage";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));

const MEDIA_EVENTS: HistoryEvent[] = [
  {
    id: 10,
    service: "myAnimeList",
    animeId: 1,
    animeTitle: "Sousou no Frieren",
    kind: "episode",
    source: "auto",
    details: "Episode 5 -> 6",
    timestamp: 1_700_000_500,
  },
  {
    id: 11,
    service: "myAnimeList",
    animeId: null,
    animeTitle: "Vagabond",
    kind: "manga_chapter",
    source: "manual",
    details: "Chapter 10 -> 11",
    timestamp: 1_700_000_400,
  },
];

const ACTIVITY_EVENTS: HistoryEvent[] = [
  {
    id: 20,
    service: "myAnimeList",
    animeId: null,
    animeTitle: "MyAnimeList",
    kind: "sync",
    source: "sync",
    details: "Synced 400 entries (2 pushed, 0 conflicts resolved)",
    timestamp: 1_700_000_600,
  },
  {
    id: 21,
    service: "myAnimeList",
    animeId: null,
    animeTitle: "MAL Public Import (Chrador)",
    kind: "sync",
    source: "import",
    details: "Imported 400 entries",
    timestamp: 1_700_000_300,
  },
];

describe("HistoryPage", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    clearTabState();
    useAppStore.setState({
      activeTab: "history",
      animeList: [],
      globalSearch: "",
      selectedAnimeId: null,
    });
  });

  it("separates Anime & Manga Updates (default with All/Auto/Manual) from App / Sync Activity and queries them independently", async () => {
    invokeMock.mockImplementation((cmd: string, args?: { category?: string }) => {
      if (cmd === "get_history") {
        if (args?.category === "media") return Promise.resolve(MEDIA_EVENTS);
        if (args?.category === "activity") return Promise.resolve(ACTIVITY_EVENTS);
        return Promise.resolve([...ACTIVITY_EVENTS, ...MEDIA_EVENTS]);
      }
      return Promise.resolve(null);
    });

    const { unmount } = render(<HistoryPage />);

    // Default section: Anime & Manga Updates only (no sync/import clutter)
    expect(await screen.findByText("Sousou no Frieren")).toBeInTheDocument();
    expect(screen.getByText("Vagabond")).toBeInTheDocument();
    expect(screen.queryByText("MyAnimeList")).not.toBeInTheDocument();
    expect(screen.queryByText("MAL Public Import (Chrador)")).not.toBeInTheDocument();

    // Queries media and activity separately so sync logs never evict media updates
    expect(invokeMock).toHaveBeenCalledWith("get_history", { limit: 200, category: "media" });
    expect(invokeMock).toHaveBeenCalledWith("get_history", { limit: 200, category: "activity" });

    // All / Auto / Manual pills filter media updates (no Sync pill in media updates)
    expect(screen.queryByRole("button", { name: "Sync" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Auto" }));
    expect(screen.getByText("Sousou no Frieren")).toBeInTheDocument();
    expect(screen.queryByText("Vagabond")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Manual" }));
    expect(screen.getByText("Vagabond")).toBeInTheDocument();
    expect(screen.queryByText("Sousou no Frieren")).not.toBeInTheDocument();

    // Switch to App / Sync Activity section
    fireEvent.click(screen.getByRole("tab", { name: /App \/ Sync Activity/i }));
    expect(await screen.findByText("MyAnimeList")).toBeInTheDocument();
    expect(screen.getByText("MAL Public Import (Chrador)")).toBeInTheDocument();
    expect(screen.queryByText("Sousou no Frieren")).not.toBeInTheDocument();

    // Unmount and remount within 5 min -> restores active App / Sync Activity section from tab cache
    unmount();
    render(<HistoryPage />);
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /App \/ Sync Activity/i })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });
  });
});
