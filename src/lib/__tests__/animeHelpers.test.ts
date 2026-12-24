import { describe, expect, it } from "vitest";
import {
  estimateAiringFinale,
  formatFinaleCountdown,
  formatMalDate,
  formatMalDateRange,
  formatWeeksRemaining,
  getPtwCountdownBadge,
  groupPlanToWatchByAiring,
} from "../animeHelpers";
import type { AnimeEntry } from "../types";

function makeEntry(overrides: Partial<AnimeEntry> = {}): AnimeEntry {
  return {
    id: 1,
    service: "myAnimeList",
    serviceId: "1",
    malId: 1,
    title: "Sample Show",
    titleEnglish: null,
    titleNative: null,
    synonyms: [],
    status: "planToWatch",
    episodesWatched: 0,
    episodesTotal: 12,
    score: 0,
    synopsis: null,
    genres: [],
    studio: null,
    season: "spring",
    seasonYear: 2026,
    coverUrl: null,
    bannerUrl: null,
    localEpisodes: [],
    notes: null,
    updatedAt: 1000,
    ...overrides,
  };
}

describe("estimateAiringFinale", () => {
  const nowMs = Date.UTC(2026, 4, 15); // May 15, 2026

  it("uses exact endDate when provided", () => {
    const res = estimateAiringFinale(
      {
        airingStatus: "currentlyAiring",
        episodesTotal: 12,
        startDate: "2026-04-04",
        endDate: "2026-06-20",
      },
      nowMs,
    );
    expect(res).not.toBeNull();
    expect(res?.isEstimated).toBe(false);
    expect(res?.formattedLong).toBe("Jun 20, 2026");
    expect(res?.formattedShort).toBe("Jun 20");
    expect(res?.weeksRemaining).toBe(6);
    expect(res?.episodesReleased).toBe(6);
    expect(formatWeeksRemaining(res!.weeksRemaining)).toBe("6w left");
  });

  it("anchors to nextAiringAt when endDate is absent", () => {
    const nextAtSec = Math.floor(Date.UTC(2026, 4, 22) / 1000); // Ep 8 airs May 22
    const res = estimateAiringFinale(
      {
        airingStatus: "currentlyAiring",
        episodesTotal: 12,
        startDate: "2026-04-03",
        endDate: null,
        nextAiringEpisode: 8,
        nextAiringAt: nextAtSec,
      },
      nowMs,
    );
    expect(res).not.toBeNull();
    expect(res?.isEstimated).toBe(true);
    // 4 weeks after May 22 = Jun 19, 2026
    expect(res?.formattedLong).toBe("Jun 19, 2026");
    expect(res?.weeksRemaining).toBe(5);
    expect(res?.episodesReleased).toBe(7);
  });

  it("calculates startDate + 7*(episodesTotal - 1) days when only startDate and episodesTotal are known", () => {
    const res = estimateAiringFinale(
      {
        airingStatus: "currentlyAiring",
        episodesTotal: 12,
        startDate: "2026-04-04",
        endDate: null,
      },
      nowMs,
    );
    expect(res).not.toBeNull();
    expect(res?.isEstimated).toBe(true);
    // Apr 4 + 77 days = Jun 20, 2026
    expect(res?.formattedLong).toBe("Jun 20, 2026");
    expect(res?.weeksRemaining).toBe(6);
  });

  it("clamps past finale dates to 0 weeks remaining (Final week)", () => {
    const res = estimateAiringFinale(
      {
        airingStatus: "currentlyAiring",
        episodesTotal: 12,
        startDate: "2026-01-01",
        endDate: "2026-03-20",
      },
      nowMs,
    );
    expect(res?.weeksRemaining).toBe(0);
    expect(formatWeeksRemaining(0)).toBe("Final week");
  });

  it("returns null for non-airing anime or missing/partial dates or unknown total", () => {
    expect(
      estimateAiringFinale(
        { airingStatus: "finishedAiring", episodesTotal: 12, startDate: "2026-04-04" },
        nowMs,
      ),
    ).toBeNull();

    expect(
      estimateAiringFinale(
        { airingStatus: "currentlyAiring", episodesTotal: null, startDate: "2026-04-04" },
        nowMs,
      ),
    ).toBeNull();

    expect(
      estimateAiringFinale(
        { airingStatus: "currentlyAiring", episodesTotal: 12, startDate: "2026-04" },
        nowMs,
      ),
    ).toBeNull();

    expect(
      estimateAiringFinale(
        { airingStatus: "currentlyAiring", episodesTotal: 12, startDate: null },
        nowMs,
      ),
    ).toBeNull();
  });
});

describe("groupPlanToWatchByAiring", () => {
  it("groups entries in Currently Airing -> Finished This Season -> Finished Airing -> Not Aired Yet -> Unknown order and omits empty groups", () => {
    const fall2026Now = Date.UTC(2026, 11, 18); // Dec 18, 2026 (Fall 2026)
    const entries = [
      makeEntry({ id: 1, title: "Upcoming", airingStatus: "notYetAired" }),
      makeEntry({ id: 2, title: "Airing", airingStatus: "currentlyAiring" }),
      makeEntry({ id: 3, title: "Legacy", airingStatus: null }),
      makeEntry({
        id: 4,
        title: "Older Finished",
        airingStatus: "finishedAiring",
        season: "summer",
        seasonYear: 2026,
        endDate: "2026-09-22",
      }),
      makeEntry({
        id: 5,
        title: "1-Cour Finished This Season",
        airingStatus: "finishedAiring",
        season: "fall",
        seasonYear: 2026,
        endDate: "2026-12-13",
      }),
      makeEntry({
        id: 6,
        title: "2-Cour Finished This Season",
        airingStatus: "finishedAiring",
        season: "summer",
        seasonYear: 2026,
        endDate: "2026-12-10",
      }),
      makeEntry({
        id: 7,
        title: "No EndDate Fallback This Season",
        airingStatus: "finishedAiring",
        season: "fall",
        seasonYear: 2026,
        endDate: null,
      }),
    ];

    const grouped = groupPlanToWatchByAiring(entries, fall2026Now);
    expect(grouped.map((g) => [g.id, g.label, g.entries.map((e) => e.id)])).toEqual([
      ["currentlyAiring", "Currently Airing", [2]],
      ["finishedThisSeason", "Finished This Season", [5, 6, 7]],
      ["finishedAiring", "Finished Airing", [4]],
      ["notYetAired", "Not Aired Yet", [1]],
      ["unknown", "Unknown Airing Status", [3]],
    ]);

    const onlyAiring = groupPlanToWatchByAiring([entries[1]], fall2026Now);
    expect(onlyAiring.map((g) => g.id)).toEqual(["currentlyAiring"]);
  });
});

describe("getPtwCountdownBadge & formatFinaleCountdown", () => {
  const nowMs = Date.UTC(2026, 5, 17, 12, 0, 0); // Jun 17, 2026 12:00 UTC

  it("shows x days left for Plan to Watch entries under a week away", () => {
    const threeDaysAway = makeEntry({
      status: "planToWatch",
      airingStatus: "currentlyAiring",
      startDate: "2026-04-04",
      endDate: "2026-06-20",
    });
    expect(getPtwCountdownBadge(threeDaysAway, nowMs)).toBe("3 days left");

    const oneDayAway = makeEntry({
      status: "planToWatch",
      airingStatus: "currentlyAiring",
      startDate: "2026-04-04",
      endDate: "2026-06-18",
    });
    expect(getPtwCountdownBadge(oneDayAway, nowMs)).toBe("1 day left");

    const sameDay = makeEntry({
      status: "planToWatch",
      airingStatus: "currentlyAiring",
      startDate: "2026-04-04",
      endDate: "2026-06-17",
    });
    expect(getPtwCountdownBadge(sameDay, nowMs)).toBe("Ends today");
  });

  it("omits PTW countdown badge when >= 7 days away, stale past, or not PTW", () => {
    const eightDaysAway = makeEntry({
      status: "planToWatch",
      airingStatus: "currentlyAiring",
      endDate: "2026-06-25",
    });
    expect(getPtwCountdownBadge(eightDaysAway, nowMs)).toBeNull();

    const watching = makeEntry({
      status: "watching",
      airingStatus: "currentlyAiring",
      endDate: "2026-06-20",
    });
    expect(getPtwCountdownBadge(watching, nowMs)).toBeNull();

    const stalePast = makeEntry({
      status: "planToWatch",
      airingStatus: "currentlyAiring",
      endDate: "2026-06-10",
    });
    expect(getPtwCountdownBadge(stalePast, nowMs)).toBeNull();
  });

  it("formats sub-week countdowns in days and week+ countdowns in weeks", () => {
    expect(
      formatFinaleCountdown({ daysRemaining: 4, weeksRemaining: 1, isFinaleToday: false }, "long"),
    ).toBe("4 days left");
    expect(
      formatFinaleCountdown({ daysRemaining: 4, weeksRemaining: 1, isFinaleToday: false }, "short"),
    ).toBe("4d left");
    expect(
      formatFinaleCountdown({ daysRemaining: 1, weeksRemaining: 1, isFinaleToday: false }, "long"),
    ).toBe("1 day left");
    expect(
      formatFinaleCountdown({ daysRemaining: 7, weeksRemaining: 1, isFinaleToday: false }, "long"),
    ).toBe("1 week left");
    expect(
      formatFinaleCountdown({ daysRemaining: 14, weeksRemaining: 2, isFinaleToday: false }, "short"),
    ).toBe("2w left");
    expect(
      formatFinaleCountdown({ daysRemaining: 0, weeksRemaining: 0, isFinaleToday: false }, "long"),
    ).toBe("this week");
  });
});

describe("formatMalDate & formatMalDateRange", () => {
  it("formats full, partial, ongoing, and single-release dates like MAL", () => {
    expect(formatMalDate("2023-09-29")).toBe("Sep 29, 2023");
    expect(formatMalDate("2023-09")).toBe("Sep 2023");
    expect(formatMalDate("2023")).toBe("2023");
    expect(formatMalDate(null)).toBeNull();

    expect(formatMalDateRange("2023-09-29", "2024-03-22")).toBe(
      "Sep 29, 2023 to Mar 22, 2024",
    );
    expect(formatMalDateRange("2026-10-04", null)).toBe("Oct 4, 2026 to ?");
    expect(formatMalDateRange("2001-07-20", "2001-07-20")).toBe("Jul 20, 2001");
    expect(formatMalDateRange("2001-07-20", null, { isSingleRelease: true })).toBe(
      "Jul 20, 2001",
    );
    expect(formatMalDateRange(null, "2024-03-22")).toBe("? to Mar 22, 2024");
    expect(formatMalDateRange(null, null)).toBeNull();
  });
});
