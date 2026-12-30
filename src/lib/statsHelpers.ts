import type {
  AnimeEntry,
  HistoryEvent,
  LibraryStats,
  MangaEntry,
  MangaStats,
} from "./types";

export type StatisticsTimeframe = "allTime" | "thisYear" | "thisMonth";

const ISO_DATE_PREFIX_RE = /^(\d{4})-(\d{2})(?:-(\d{2}))?/;
const DELTA_ARROW_RE = /(\d+)\s*(?:->|→)\s*(\d+)/;

function getWindowBounds(timeframe: Exclude<StatisticsTimeframe, "allTime">, now: Date) {
  const year = now.getFullYear();
  const month = now.getMonth(); // 0-based
  const startMs =
    timeframe === "thisYear"
      ? new Date(year, 0, 1).getTime()
      : new Date(year, month, 1).getTime();
  const endMs = now.getTime();
  return { year, month: month + 1, startMs, endMs };
}

function isIsoDateInWindow(
  raw: string | null | undefined,
  timeframe: Exclude<StatisticsTimeframe, "allTime">,
  now: Date,
): boolean {
  if (!raw) return false;
  const match = ISO_DATE_PREFIX_RE.exec(raw.trim());
  if (!match) return false;
  const y = Number.parseInt(match[1], 10);
  const m = Number.parseInt(match[2], 10);
  if (!Number.isFinite(y) || !Number.isFinite(m)) return false;
  if (y !== now.getFullYear()) return false;
  if (timeframe === "thisMonth" && m !== now.getMonth() + 1) return false;
  return true;
}

function parseHistoryDelta(details: string): number | null {
  const match = DELTA_ARROW_RE.exec(details);
  if (!match) return null;
  const from = Number.parseInt(match[1], 10);
  const to = Number.parseInt(match[2], 10);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.max(0, to - from);
}

function buildTopGenres(entries: Array<{ genres: string[] }>) {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    for (const genre of entry.genres) {
      const trimmed = genre.trim();
      if (!trimmed) continue;
      counts.set(trimmed, (counts.get(trimmed) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([genre, count]) => ({ genre, count }));
}

function buildScoreMetrics(entries: Array<{ score: number }>) {
  const buckets = new Map<number, number>();
  let sum = 0;
  let scoredCount = 0;
  for (const entry of entries) {
    if (entry.score > 0) {
      sum += entry.score;
      scoredCount += 1;
      const rounded = Math.min(10, Math.max(1, Math.round(entry.score)));
      buckets.set(rounded, (buckets.get(rounded) ?? 0) + 1);
    }
  }
  const scoreDistribution = Array.from({ length: 10 }, (_, idx) => ({
    score: idx + 1,
    count: buckets.get(idx + 1) ?? 0,
  }));
  return {
    meanScore: scoredCount > 0 ? sum / scoredCount : 0,
    scoredCount,
    scoreDistribution,
  };
}

export function computeTimeframeAnimeStats(
  animeList: AnimeEntry[],
  historyEvents: HistoryEvent[],
  timeframe: Exclude<StatisticsTimeframe, "allTime">,
  now: Date = new Date(),
): LibraryStats {
  const { startMs } = getWindowBounds(timeframe, now);
  const eventsByAnimeId = new Map<number, HistoryEvent[]>();
  const eventsByTitle = new Map<string, HistoryEvent[]>();

  for (const ev of historyEvents) {
    if (ev.timestamp * 1000 < startMs) continue;
    if (ev.kind.startsWith("manga_")) continue;
    if (ev.animeId !== null) {
      const list = eventsByAnimeId.get(ev.animeId) ?? [];
      list.push(ev);
      eventsByAnimeId.set(ev.animeId, list);
    } else if (ev.animeTitle.trim()) {
      const key = ev.animeTitle.trim().toLowerCase();
      const list = eventsByTitle.get(key) ?? [];
      list.push(ev);
      eventsByTitle.set(key, list);
    }
  }

  const matched: AnimeEntry[] = [];
  let totalEpisodesWatched = 0;
  const statusCounts = {
    watching: 0,
    completed: 0,
    onHold: 0,
    dropped: 0,
    planToWatch: 0,
  };

  for (const entry of animeList) {
    const finishInWindow = isIsoDateInWindow(entry.userFinishDate, timeframe, now);
    const startInWindow = isIsoDateInWindow(entry.userStartDate, timeframe, now);
    const evs =
      eventsByAnimeId.get(entry.id) ??
      eventsByTitle.get(entry.title.trim().toLowerCase()) ??
      [];
    const hasHistoryInWindow = evs.length > 0;
    const updatedInWindow =
      entry.updatedAt * 1000 >= startMs &&
      (entry.episodesWatched > 0 || entry.status === "completed");

    if (!finishInWindow && !hasHistoryInWindow && !updatedInWindow) {
      continue;
    }

    matched.push(entry);
    statusCounts[entry.status] += 1;

    if (finishInWindow && (!entry.userStartDate || startInWindow)) {
      totalEpisodesWatched += entry.episodesWatched;
    } else if (hasHistoryInWindow) {
      let deltaSum = 0;
      let epEventCount = 0;
      for (const ev of evs) {
        const delta = parseHistoryDelta(ev.details);
        if (delta !== null) {
          deltaSum += delta;
        } else if (ev.kind.includes("episode") || ev.kind.includes("playback")) {
          epEventCount += 1;
        }
      }
      const credited =
        deltaSum > 0
          ? deltaSum
          : epEventCount > 0
            ? epEventCount
            : finishInWindow
              ? entry.episodesWatched
              : 0;
      totalEpisodesWatched += Math.min(entry.episodesWatched, credited);
    } else {
      totalEpisodesWatched += entry.episodesWatched;
    }
  }

  const { meanScore, scoredCount, scoreDistribution } = buildScoreMetrics(matched);
  return {
    totalAnime: matched.length,
    totalEpisodesWatched,
    estimatedDaysWatched: (totalEpisodesWatched * 24) / 1440,
    meanScore,
    scoredCount,
    statusCounts,
    scoreDistribution,
    topGenres: buildTopGenres(matched),
  };
}

export function computeTimeframeMangaStats(
  mangaList: MangaEntry[],
  historyEvents: HistoryEvent[],
  timeframe: Exclude<StatisticsTimeframe, "allTime">,
  now: Date = new Date(),
): MangaStats {
  const { startMs } = getWindowBounds(timeframe, now);
  const eventsByTitle = new Map<string, HistoryEvent[]>();

  for (const ev of historyEvents) {
    if (ev.timestamp * 1000 < startMs) continue;
    if (!ev.kind.startsWith("manga_")) continue;
    const key = ev.animeTitle.trim().toLowerCase();
    if (!key) continue;
    const list = eventsByTitle.get(key) ?? [];
    list.push(ev);
    eventsByTitle.set(key, list);
  }

  const matched: MangaEntry[] = [];
  let totalChaptersRead = 0;
  let totalVolumesRead = 0;
  const statusCounts = {
    reading: 0,
    completed: 0,
    onHold: 0,
    dropped: 0,
    planToRead: 0,
  };

  for (const entry of mangaList) {
    const finishInWindow = isIsoDateInWindow(entry.userFinishDate, timeframe, now);
    const startInWindow = isIsoDateInWindow(entry.userStartDate, timeframe, now);
    const evs = eventsByTitle.get(entry.title.trim().toLowerCase()) ?? [];
    const hasHistoryInWindow = evs.length > 0;
    const updatedInWindow =
      entry.updatedAt * 1000 >= startMs &&
      (entry.chaptersRead > 0 || entry.volumesRead > 0 || entry.status === "completed");

    if (!finishInWindow && !hasHistoryInWindow && !updatedInWindow) {
      continue;
    }

    matched.push(entry);
    statusCounts[entry.status] += 1;

    if (finishInWindow && (!entry.userStartDate || startInWindow)) {
      totalChaptersRead += entry.chaptersRead;
      totalVolumesRead += entry.volumesRead;
    } else if (hasHistoryInWindow) {
      let chDelta = 0;
      let volDelta = 0;
      for (const ev of evs) {
        const delta = parseHistoryDelta(ev.details);
        if (ev.kind === "manga_chapter") {
          chDelta += delta ?? 1;
        } else if (ev.kind === "manga_volume") {
          volDelta += delta ?? 1;
        }
      }
      totalChaptersRead += Math.min(
        entry.chaptersRead,
        chDelta > 0 ? chDelta : finishInWindow ? entry.chaptersRead : 0,
      );
      totalVolumesRead += Math.min(
        entry.volumesRead,
        volDelta > 0 ? volDelta : finishInWindow ? entry.volumesRead : 0,
      );
    } else {
      totalChaptersRead += entry.chaptersRead;
      totalVolumesRead += entry.volumesRead;
    }
  }

  const { meanScore, scoredCount, scoreDistribution } = buildScoreMetrics(matched);
  return {
    totalManga: matched.length,
    totalChaptersRead,
    totalVolumesRead,
    meanScore,
    scoredCount,
    statusCounts,
    scoreDistribution,
    topGenres: buildTopGenres(matched),
  };
}

export interface ActivityHeatmapDay {
  dateKey: string;
  label: string;
  episodes: number;
  chapters: number;
  total: number;
  level: 0 | 1 | 2 | 3 | 4;
  inRange: boolean;
}

export interface ActivityHeatmapMonthLabel {
  weekIndex: number;
  label: string;
}

export interface ActivityHeatmapData {
  weeks: ActivityHeatmapDay[][];
  monthLabels: ActivityHeatmapMonthLabel[];
  totalEpisodes: number;
  totalChapters: number;
  activeDays: number;
  longestStreak: number;
}

function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function activityLevel(total: number): 0 | 1 | 2 | 3 | 4 {
  if (total <= 0) return 0;
  if (total <= 2) return 1;
  if (total <= 5) return 2;
  if (total <= 9) return 3;
  return 4;
}

export function buildActivityHeatmap(
  historyEvents: HistoryEvent[],
  now: Date = new Date(),
): ActivityHeatmapData {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const rangeStart = new Date(today);
  rangeStart.setDate(today.getDate() - 364);

  // Align grid start to the Sunday on or before rangeStart
  const gridStart = new Date(rangeStart);
  gridStart.setDate(rangeStart.getDate() - rangeStart.getDay());

  const countsByDay = new Map<string, { episodes: number; chapters: number }>();

  for (const ev of historyEvents) {
    if (!Number.isFinite(ev.timestamp) || ev.timestamp <= 0) continue;
    const evDate = new Date(ev.timestamp * 1000);
    const evDay = new Date(evDate.getFullYear(), evDate.getMonth(), evDate.getDate());
    if (evDay < rangeStart || evDay > today) continue;

    const kind = ev.kind.toLowerCase();
    const details = ev.details;
    let epAdd = 0;
    let chAdd = 0;

    if (kind.startsWith("manga_")) {
      if (kind === "manga_chapter" || details.includes("Chapter")) {
        const delta = parseHistoryDelta(details);
        chAdd = delta !== null ? delta : 1;
      }
    } else if (
      kind === "episode" ||
      kind === "progress" ||
      kind.includes("playback") ||
      details.includes("Episode")
    ) {
      const delta = parseHistoryDelta(details);
      epAdd = delta !== null ? delta : kind === "episode" ? 1 : 0;
    }

    if (epAdd <= 0 && chAdd <= 0) continue;
    const key = toLocalDateKey(evDay);
    const prev = countsByDay.get(key) ?? { episodes: 0, chapters: 0 };
    prev.episodes += epAdd;
    prev.chapters += chAdd;
    countsByDay.set(key, prev);
  }

  const labelFormatter = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const monthFormatter = new Intl.DateTimeFormat("en-US", { month: "short" });

  const weeks: ActivityHeatmapDay[][] = [];
  const monthLabels: ActivityHeatmapMonthLabel[] = [];
  let totalEpisodes = 0;
  let totalChapters = 0;
  let activeDays = 0;
  let currentStreak = 0;
  let longestStreak = 0;
  let lastMonthSeen = -1;

  const cursor = new Date(gridStart);
  let weekIndex = 0;

  while (cursor <= today) {
    const week: ActivityHeatmapDay[] = [];
    for (let dow = 0; dow < 7; dow += 1) {
      const cellDate = new Date(cursor);
      const inRange = cellDate >= rangeStart && cellDate <= today;
      const dateKey = toLocalDateKey(cellDate);
      const counts = inRange ? countsByDay.get(dateKey) : undefined;
      const episodes = counts?.episodes ?? 0;
      const chapters = counts?.chapters ?? 0;
      const total = episodes + chapters;

      if (inRange) {
        totalEpisodes += episodes;
        totalChapters += chapters;
        if (total > 0) {
          activeDays += 1;
          currentStreak += 1;
          if (currentStreak > longestStreak) longestStreak = currentStreak;
        } else {
          currentStreak = 0;
        }

        const month = cellDate.getMonth();
        if (month !== lastMonthSeen && (dow === 0 || cellDate.getDate() <= 7)) {
          const prevLabel = monthLabels[monthLabels.length - 1];
          if (!prevLabel || weekIndex - prevLabel.weekIndex >= 3) {
            monthLabels.push({ weekIndex, label: monthFormatter.format(cellDate) });
          }
          lastMonthSeen = month;
        }
      }

      week.push({
        dateKey,
        label: labelFormatter.format(cellDate),
        episodes,
        chapters,
        total,
        level: inRange ? activityLevel(total) : 0,
        inRange,
      });

      cursor.setDate(cursor.getDate() + 1);
    }
    weeks.push(week);
    weekIndex += 1;
  }

  return {
    weeks,
    monthLabels,
    totalEpisodes,
    totalChapters,
    activeDays,
    longestStreak,
  };
}

export interface YearInReviewDay {
  dateKey: string;
  label: string;
  episodes: number;
  chapters: number;
  total: number;
}

export interface YearInReviewData {
  year: number;
  animeFinished: AnimeEntry[];
  mangaFinished: MangaEntry[];
  episodesWatched: number;
  hoursWatched: number;
  chaptersRead: number;
  topAnimePicks: AnimeEntry[];
  topMangaPicks: MangaEntry[];
  busiestDay: YearInReviewDay | null;
  topGenres: Array<{ genre: string; count: number }>;
  topStudios: Array<{ studio: string; count: number }>;
}

function extractIsoYear(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const match = ISO_DATE_PREFIX_RE.exec(raw.trim());
  if (!match) return null;
  const y = Number.parseInt(match[1], 10);
  return Number.isFinite(y) && y >= 1970 && y <= 2100 ? y : null;
}

export function getAvailableReviewYears(
  animeList: AnimeEntry[],
  mangaList: MangaEntry[],
  historyEvents: HistoryEvent[],
  now: Date = new Date(),
): number[] {
  const years = new Set<number>([now.getFullYear()]);
  for (const a of animeList) {
    const fy = extractIsoYear(a.userFinishDate);
    if (fy !== null) years.add(fy);
    const sy = extractIsoYear(a.userStartDate);
    if (sy !== null) years.add(sy);
  }
  for (const m of mangaList) {
    const fy = extractIsoYear(m.userFinishDate);
    if (fy !== null) years.add(fy);
    const sy = extractIsoYear(m.userStartDate);
    if (sy !== null) years.add(sy);
  }
  for (const ev of historyEvents) {
    if (!Number.isFinite(ev.timestamp) || ev.timestamp <= 0) continue;
    const y = new Date(ev.timestamp * 1000).getFullYear();
    if (y >= 1970 && y <= 2100) years.add(y);
  }
  return Array.from(years).sort((a, b) => b - a);
}

export function computeYearInReview(
  year: number,
  animeList: AnimeEntry[],
  mangaList: MangaEntry[],
  historyEvents: HistoryEvent[],
): YearInReviewData {
  const animeFinished = animeList.filter(
    (a) =>
      a.status === "completed" &&
      (extractIsoYear(a.userFinishDate) === year ||
        (!a.userFinishDate &&
          a.updatedAt > 0 &&
          new Date(a.updatedAt * 1000).getFullYear() === year)),
  );
  const mangaFinished = mangaList.filter(
    (m) =>
      m.status === "completed" &&
      (extractIsoYear(m.userFinishDate) === year ||
        (!m.userFinishDate &&
          m.updatedAt > 0 &&
          new Date(m.updatedAt * 1000).getFullYear() === year)),
  );

  // Tally history events in the target year for busiest day and progress deltas.
  const dayCounts = new Map<string, { episodes: number; chapters: number }>();
  const historyAnimeIds = new Set<number>();
  const historyAnimeTitles = new Set<string>();
  const historyMangaTitles = new Set<string>();
  let historyEpisodes = 0;
  let historyChapters = 0;

  for (const ev of historyEvents) {
    if (!Number.isFinite(ev.timestamp) || ev.timestamp <= 0) continue;
    const evDate = new Date(ev.timestamp * 1000);
    if (evDate.getFullYear() !== year) continue;

    const kind = ev.kind.toLowerCase();
    const details = ev.details;
    let epAdd = 0;
    let chAdd = 0;

    if (kind.startsWith("manga_")) {
      historyMangaTitles.add(ev.animeTitle.trim().toLowerCase());
      if (kind === "manga_chapter" || details.includes("Chapter")) {
        const delta = parseHistoryDelta(details);
        chAdd = delta !== null ? delta : 1;
      }
    } else if (
      kind !== "sync" &&
      ev.source !== "sync" &&
      ev.source !== "import" &&
      ev.source !== "system"
    ) {
      if (ev.animeId !== null) historyAnimeIds.add(ev.animeId);
      if (ev.animeTitle.trim()) {
        historyAnimeTitles.add(ev.animeTitle.trim().toLowerCase());
      }
      if (
        kind === "episode" ||
        kind === "progress" ||
        kind.includes("playback") ||
        details.includes("Episode")
      ) {
        const delta = parseHistoryDelta(details);
        epAdd = delta !== null ? delta : kind === "episode" ? 1 : 0;
      }
    }

    if (epAdd > 0 || chAdd > 0) {
      historyEpisodes += epAdd;
      historyChapters += chAdd;
      const key = toLocalDateKey(evDate);
      const prev = dayCounts.get(key) ?? { episodes: 0, chapters: 0 };
      prev.episodes += epAdd;
      prev.chapters += chAdd;
      dayCounts.set(key, prev);
    }
  }

  // Include episodes/chapters from titles finished in this year when history logs don't cover them.
  const finishedEpisodesFallback = animeFinished.reduce((sum, a) => {
    const trackedInHistory =
      historyAnimeIds.has(a.id) ||
      historyAnimeTitles.has(a.title.trim().toLowerCase());
    return sum + (trackedInHistory ? 0 : a.episodesWatched);
  }, 0);
  const finishedChaptersFallback = mangaFinished.reduce((sum, m) => {
    const trackedInHistory = historyMangaTitles.has(m.title.trim().toLowerCase());
    return sum + (trackedInHistory ? 0 : m.chaptersRead);
  }, 0);

  const episodesWatched = historyEpisodes + finishedEpisodesFallback;
  const chaptersRead = historyChapters + finishedChaptersFallback;
  const hoursWatched = Math.round(((episodesWatched * 24) / 60) * 10) / 10;

  let busiestDay: YearInReviewDay | null = null;
  const labelFormatter = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  for (const [dateKey, counts] of dayCounts.entries()) {
    const total = counts.episodes + counts.chapters;
    if (!busiestDay || total > busiestDay.total) {
      const [yStr, mStr, dStr] = dateKey.split("-");
      const dateObj = new Date(
        Number.parseInt(yStr, 10),
        Number.parseInt(mStr, 10) - 1,
        Number.parseInt(dStr, 10),
      );
      busiestDay = {
        dateKey,
        label: labelFormatter.format(dateObj),
        episodes: counts.episodes,
        chapters: counts.chapters,
        total,
      };
    }
  }

  const activeAnimeForYear = animeList.filter(
    (a) =>
      animeFinished.includes(a) ||
      extractIsoYear(a.userStartDate) === year ||
      historyAnimeIds.has(a.id) ||
      historyAnimeTitles.has(a.title.trim().toLowerCase()),
  );
  const activeMangaForYear = mangaList.filter(
    (m) =>
      mangaFinished.includes(m) ||
      extractIsoYear(m.userStartDate) === year ||
      historyMangaTitles.has(m.title.trim().toLowerCase()),
  );

  const topAnimePicks = [...activeAnimeForYear]
    .filter((a) => a.score > 0)
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, 5);

  const topMangaPicks = [...activeMangaForYear]
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, 5);

  const topGenres = buildTopGenres([...activeAnimeForYear, ...activeMangaForYear]).slice(0, 6);

  const studioCounts = new Map<string, number>();
  for (const a of activeAnimeForYear) {
    const studio = a.studio?.trim();
    if (!studio) continue;
    studioCounts.set(studio, (studioCounts.get(studio) ?? 0) + 1);
  }
  const topStudios = Array.from(studioCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([studio, count]) => ({ studio, count }));

  return {
    year,
    animeFinished,
    mangaFinished,
    episodesWatched,
    hoursWatched,
    chaptersRead,
    topAnimePicks,
    topMangaPicks,
    busiestDay,
    topGenres,
    topStudios,
  };
}
