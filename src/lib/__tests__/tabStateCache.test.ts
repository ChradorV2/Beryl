import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TAB_STATE_TTL_MS,
  clearTabState,
  markTabLeft,
  readTabState,
  writeTabState,
} from "../tabStateCache";

describe("tabStateCache", () => {
  afterEach(() => {
    clearTabState();
    vi.useRealTimers();
  });

  it("restores tab state within 5 minutes of leaving and expires after 5 minutes out of focus", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T10:00:00Z"));

    writeTabState("animeList", { activeBucket: "completed", sortBy: "score", viewMode: "list" });
    markTabLeft("animeList");

    // Reopen after 4m 59s -> restored
    vi.advanceTimersByTime(TAB_STATE_TTL_MS - 1000);
    expect(readTabState("animeList")).toEqual({
      activeBucket: "completed",
      sortBy: "score",
      viewMode: "list",
    });

    // Leave again and stay out of focus for full 5 minutes -> auto-expired and cleared
    markTabLeft("animeList");
    vi.advanceTimersByTime(TAB_STATE_TTL_MS);
    expect(readTabState("animeList")).toBeNull();
  });

  it("cancels expiry timer when returning to a tab before 5 minutes elapse", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T10:00:00Z"));

    writeTabState("history", { section: "activity", sourceFilter: "all", searchQuery: "MAL" });
    markTabLeft("history");

    vi.advanceTimersByTime(2 * 60 * 1000);
    expect(readTabState("history")).toEqual({
      section: "activity",
      sourceFilter: "all",
      searchQuery: "MAL",
    });

    // Still active on the tab 10 minutes later -> must NOT expire while in focus
    vi.advanceTimersByTime(10 * 60 * 1000);
    expect(readTabState("history")).toEqual({
      section: "activity",
      sourceFilter: "all",
      searchQuery: "MAL",
    });
  });
});
