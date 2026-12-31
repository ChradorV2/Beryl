import type { AiringStatus, AnimeEntry, AnimeStatus } from "./types";

export type AnimeSortKey =
  | "updated"
  | "finishDate"
  | "title"
  | "progress"
  | "score"
  | "season";

const SEASON_ORDER: Record<string, number> = {
  winter: 1,
  spring: 2,
  summer: 3,
  fall: 4,
};

export const STATUS_BADGE_CLASSES: Record<AnimeStatus, string> = {
  watching: "border-[#38A3B8]/40 bg-[#143641] text-[#8CE6F7]",
  completed: "border-[#7289DA]/40 bg-[#1F2849] text-[#B7C7FA]",
  onHold: "border-[#D9A14A]/40 bg-[#362814] text-[#ECC06D]",
  dropped: "border-[#E5484D]/40 bg-[#3C191D] text-[#FCA5A9]",
  planToWatch: "border-[#76C6D8]/20 bg-[#142029] text-[#9BB0BE]",
};

export function matchesAnimeSearch(entry: AnimeEntry, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;

  const fields = [
    entry.title,
    entry.titleEnglish,
    entry.titleNative,
    entry.studio,
    ...entry.synonyms,
    ...entry.genres,
    ...(entry.customTags ?? []),
  ];

  return fields.some((value) => value?.toLowerCase().includes(needle));
}

function progressRatio(entry: AnimeEntry): number {
  if (entry.episodesTotal && entry.episodesTotal > 0) {
    return entry.episodesWatched / entry.episodesTotal;
  }
  return entry.episodesWatched > 0 ? entry.episodesWatched / 1000 : 0;
}

function seasonSortValue(entry: AnimeEntry): number {
  const year = entry.seasonYear ?? 0;
  const seasonRank = entry.season ? (SEASON_ORDER[entry.season.toLowerCase()] ?? 0) : 0;
  return year * 10 + seasonRank;
}

export function sortAnimeEntries(entries: AnimeEntry[], sortBy: AnimeSortKey): AnimeEntry[] {
  const sorted = [...entries];
  sorted.sort((a, b) => {
    switch (sortBy) {
      case "title":
        return a.title.localeCompare(b.title);
      case "score":
        return b.score - a.score || a.title.localeCompare(b.title);
      case "progress":
        return (
          progressRatio(b) - progressRatio(a) ||
          b.episodesWatched - a.episodesWatched ||
          a.title.localeCompare(b.title)
        );
      case "season":
        return seasonSortValue(b) - seasonSortValue(a) || a.title.localeCompare(b.title);
      case "finishDate": {
        const aDate = a.userFinishDate ?? "";
        const bDate = b.userFinishDate ?? "";
        if (aDate !== bDate) {
          if (!aDate) return 1;
          if (!bDate) return -1;
          return bDate.localeCompare(aDate);
        }
        return b.updatedAt - a.updatedAt || a.title.localeCompare(b.title);
      }
      case "updated":
      default:
        return b.updatedAt - a.updatedAt || a.title.localeCompare(b.title);
    }
  });
  return sorted;
}

export function formatScore(score: number): string {
  return score % 1 === 0 ? score.toFixed(0) : score.toFixed(1);
}

export function formatSeasonLabel(season: string | null, year: number | null): string | null {
  if (!season && !year) return null;
  const formattedSeason = season
    ? season.charAt(0).toUpperCase() + season.slice(1).toLowerCase()
    : "";
  return [formattedSeason, year].filter(Boolean).join(" ");
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const decimals = unitIndex >= 2 ? 1 : 0;
  return `${value.toFixed(decimals)} ${units[unitIndex]}`;
}

export function stripHtmlTags(text: string): string {
  return text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export function extractFilename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const lastSlash = normalized.lastIndexOf("/");
  return lastSlash >= 0 ? normalized.slice(lastSlash + 1) : filePath;
}

export function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function getNextPlayableEpisode(entry: AnimeEntry): number | null {
  const nextEp = entry.episodesWatched + 1;
  if (entry.episodesTotal !== null && entry.episodesTotal > 0 && nextEp > entry.episodesTotal) {
    return null;
  }
  return entry.localEpisodes.includes(nextEp) ? nextEp : null;
}

export function findLocalEpisodeGaps(localEpisodes: number[]): number[] {
  const unique = Array.from(
    new Set(
      localEpisodes
        .filter((ep) => Number.isFinite(ep) && ep >= 1)
        .map((ep) => Math.floor(ep)),
    ),
  ).sort((a, b) => a - b);

  if (unique.length < 2) {
    return [];
  }

  const present = new Set(unique);
  const first = unique[0];
  const last = unique[unique.length - 1];
  const gaps: number[] = [];

  for (let ep = first + 1; ep < last; ep += 1) {
    if (!present.has(ep)) {
      gaps.push(ep);
    }
  }
  return gaps;
}

const VERBOSE_SEASON_RE =
  /\b(?:(\d{1,2})(?:st|nd|rd|th)\s+season|season\s+(\d{1,2}))\b/gi;
const TV_FORMAT_TAG_RE = /\s*\(tv\)/gi;
const SUBTITLE_SPLIT_RE = /(?::\s+|\s+[–—]\s+)/;

/**
 * Normalizes verbose anime titles for Nyaa searches (e.g., "2nd Season" -> "S2",
 * stripping redundant "(TV)" tags and long ": Subtitle" suffixes) while keeping
 * concise titles and short arc subtitles intact.
 */
export function sanitizeAnimeNyaaQuery(rawTitle: string): string {
  let working = rawTitle.trim().replace(/\s+/g, " ");
  if (!working) return "";

  working = working.replace(TV_FORMAT_TAG_RE, " ").replace(/\s+/g, " ").trim();

  let extractedSeason: number | null = null;
  working = working
    .replace(
      VERBOSE_SEASON_RE,
      (_match, ordNum: string | undefined, seqNum: string | undefined) => {
        const parsed = Number.parseInt(ordNum ?? seqNum ?? "", 10);
        if (Number.isFinite(parsed) && parsed >= 1 && extractedSeason === null) {
          extractedSeason = parsed;
        }
        return " ";
      },
    )
    .replace(/\s+/g, " ")
    .replace(/\s*[:\-–—]+\s*$/, "")
    .trim();

  const splitMatch = SUBTITLE_SPLIT_RE.exec(working);
  if (splitMatch && splitMatch.index !== undefined) {
    const prefix = working.slice(0, splitMatch.index).trim();
    const suffix = working.slice(splitMatch.index + splitMatch[0].length).trim();
    const suffixWords = suffix.split(/\s+/).filter(Boolean).length;
    if (
      prefix.length >= 5 &&
      (suffix.length >= 20 || (suffix.length >= 14 && suffixWords >= 3))
    ) {
      working = prefix;
    }
  }

  working = working.replace(/\s*[:\-–—]+\s*$/, "").replace(/\s+/g, " ").trim();

  if (extractedSeason !== null && extractedSeason >= 2 && !/\bS\d{1,2}\b/i.test(working)) {
    working = `${working} S${extractedSeason}`.trim();
  }

  return working || rawTitle.trim();
}

export function formatEpisodeNyaaQuery(title: string, episode: number): string {
  const ep = Math.max(1, Math.floor(episode));
  const padded = String(ep).padStart(2, "0");
  return `${sanitizeAnimeNyaaQuery(title)} ${padded}`;
}

export const AIRING_BADGE_CLASSES: Record<AiringStatus, string> = {
  currentlyAiring: "border-[#4CC38A]/40 bg-[#14392C] text-[#7BE8B4]",
  finishedAiring: "border-[#76C6D8]/20 bg-[#142029] text-[#9BB0BE]",
  notYetAired: "border-[#D9A14A]/40 bg-[#362814] text-[#ECC06D]",
};

export interface AiringFinaleEstimate {
  finaleDate: Date;
  formattedShort: string;
  formattedLong: string;
  weeksRemaining: number;
  daysRemaining: number;
  isFinaleToday: boolean;
  isEstimated: boolean;
  episodesReleased: number | null;
}

const MS_PER_DAY = 86_400_000;
const MS_PER_WEEK = 7 * MS_PER_DAY;
const ISO_FULL_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_YEAR_ONLY_RE = /^(\d{4})$/;

function parseIsoUtcDate(raw: string | null | undefined): Date | null {
  if (!raw) return null;
  const match = ISO_FULL_DATE_RE.exec(raw.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

function formatUtcDate(date: Date, includeYear: boolean): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    ...(includeYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  }).format(date);
}

/**
 * Estimates the finale date and weeks remaining for a currently airing anime.
 * Priority: exact `endDate` -> `nextAiringAt` anchor -> `startDate + 7 * (episodesTotal - 1)` days.
 * Returns `null` when not currently airing or required date/episode bounds are undetermined.
 */
export function estimateAiringFinale(
  entry: Pick<
    AnimeEntry,
    "airingStatus" | "episodesTotal" | "startDate" | "endDate" | "nextAiringEpisode" | "nextAiringAt"
  >,
  nowMs: number = Date.now(),
): AiringFinaleEstimate | null {
  if (entry.airingStatus !== "currentlyAiring") {
    return null;
  }

  let finaleMs: number | null = null;
  let isEstimated = true;

  const exactEnd = parseIsoUtcDate(entry.endDate);
  if (exactEnd) {
    finaleMs = exactEnd.getTime();
    isEstimated = false;
  } else if (
    entry.episodesTotal !== null &&
    entry.episodesTotal > 0 &&
    entry.nextAiringEpisode != null &&
    entry.nextAiringAt != null &&
    entry.nextAiringAt > 0
  ) {
    const remainingAfterNext = Math.max(0, entry.episodesTotal - entry.nextAiringEpisode);
    finaleMs = entry.nextAiringAt * 1000 + remainingAfterNext * MS_PER_WEEK;
  } else if (entry.episodesTotal !== null && entry.episodesTotal > 0) {
    const start = parseIsoUtcDate(entry.startDate);
    if (start) {
      finaleMs = start.getTime() + (entry.episodesTotal - 1) * MS_PER_WEEK;
    }
  }

  if (finaleMs === null || !Number.isFinite(finaleMs)) {
    return null;
  }

  const finaleDate = new Date(finaleMs);
  const diffMs = finaleMs - nowMs;
  const weeksRemaining = diffMs <= 0 ? 0 : Math.ceil(diffMs / MS_PER_WEEK);
  const daysRemaining = diffMs <= 0 ? 0 : Math.ceil(diffMs / MS_PER_DAY);
  const isFinaleToday = diffMs <= 0 && diffMs > -MS_PER_DAY;

  let episodesReleased: number | null = null;
  if (entry.nextAiringEpisode != null && entry.nextAiringEpisode > 0) {
    episodesReleased = Math.max(0, entry.nextAiringEpisode - 1);
  } else {
    const start = parseIsoUtcDate(entry.startDate);
    if (start) {
      const daysElapsed = Math.floor((nowMs - start.getTime()) / MS_PER_DAY);
      episodesReleased = daysElapsed < 0 ? 0 : Math.floor(daysElapsed / 7) + 1;
    }
  }
  if (
    episodesReleased !== null &&
    entry.episodesTotal !== null &&
    entry.episodesTotal > 0
  ) {
    episodesReleased = Math.min(episodesReleased, entry.episodesTotal);
  }

  return {
    finaleDate,
    formattedShort: formatUtcDate(finaleDate, false),
    formattedLong: formatUtcDate(finaleDate, true),
    weeksRemaining,
    daysRemaining,
    isFinaleToday,
    isEstimated,
    episodesReleased,
  };
}

export function formatWeeksRemaining(weeks: number): string {
  if (weeks <= 0) return "Final week";
  return weeks === 1 ? "1w left" : `${weeks}w left`;
}

export function formatFinaleCountdown(
  estimate: Pick<AiringFinaleEstimate, "daysRemaining" | "weeksRemaining" | "isFinaleToday">,
  style: "long" | "short" = "long",
): string {
  if (estimate.daysRemaining >= 1 && estimate.daysRemaining < 7) {
    if (style === "short") {
      return `${estimate.daysRemaining}d left`;
    }
    return estimate.daysRemaining === 1
      ? "1 day left"
      : `${estimate.daysRemaining} days left`;
  }
  if (estimate.weeksRemaining <= 0) {
    if (estimate.isFinaleToday) {
      return style === "short" ? "Ends today" : "ends today";
    }
    return style === "short" ? "Final week" : "this week";
  }
  if (style === "short") {
    return formatWeeksRemaining(estimate.weeksRemaining);
  }
  return estimate.weeksRemaining === 1
    ? "1 week left"
    : `${estimate.weeksRemaining} weeks left`;
}

/**
 * Returns a short countdown badge label (e.g. "3 days left") for Plan to Watch
 * entries whose airing finale is under a week away.
 */
export function getPtwCountdownBadge(
  entry: Pick<
    AnimeEntry,
    | "status"
    | "airingStatus"
    | "episodesTotal"
    | "startDate"
    | "endDate"
    | "nextAiringEpisode"
    | "nextAiringAt"
  >,
  nowMs: number = Date.now(),
): string | null {
  if (entry.status !== "planToWatch") {
    return null;
  }
  const finale = estimateAiringFinale(entry, nowMs);
  if (!finale) {
    return null;
  }
  if (finale.daysRemaining >= 1 && finale.daysRemaining < 7) {
    return finale.daysRemaining === 1
      ? "1 day left"
      : `${finale.daysRemaining} days left`;
  }
  if (finale.isFinaleToday) {
    return "Ends today";
  }
  return null;
}

/**
 * Returns a compact premiere countdown badge (e.g. "Airs in 3d", "Airs today",
 * "Starts Oct 4") for Not Yet Aired entries in Plan to Watch using known start dates.
 */
export function getPtwPremiereCountdownBadge(
  entry: Pick<
    AnimeEntry,
    "status" | "airingStatus" | "startDate" | "nextAiringEpisode" | "nextAiringAt"
  >,
  nowMs: number = Date.now(),
): string | null {
  if (entry.status !== "planToWatch" || entry.airingStatus !== "notYetAired") {
    return null;
  }

  const nowDate = new Date(nowMs);
  const nowYear = nowDate.getUTCFullYear();
  const nowMonth = nowDate.getUTCMonth() + 1;

  let premiereMs: number | null = null;
  if (
    entry.nextAiringAt != null &&
    entry.nextAiringAt > 0 &&
    (entry.nextAiringEpisode == null || entry.nextAiringEpisode === 1)
  ) {
    premiereMs = entry.nextAiringAt * 1000;
  } else {
    const parsedStart = parseIsoUtcDate(entry.startDate);
    if (parsedStart) {
      premiereMs = parsedStart.getTime();
    }
  }

  if (premiereMs !== null && Number.isFinite(premiereMs)) {
    const diffMs = premiereMs - nowMs;
    if (diffMs <= -MS_PER_DAY) {
      return null;
    }
    const premiereDate = new Date(premiereMs);
    const sameUtcDay =
      premiereDate.getUTCFullYear() === nowDate.getUTCFullYear() &&
      premiereDate.getUTCMonth() === nowDate.getUTCMonth() &&
      premiereDate.getUTCDate() === nowDate.getUTCDate();
    if (diffMs <= 0 || sameUtcDay) {
      return "Airs today";
    }
    const daysUntil = Math.ceil(diffMs / MS_PER_DAY);
    if (daysUntil <= 14) {
      return `Airs in ${daysUntil}d`;
    }
    return `Starts ${formatUtcDate(premiereDate, premiereDate.getUTCFullYear() !== nowYear)}`;
  }

  const trimmed = entry.startDate?.trim() ?? "";
  const ymMatch = ISO_YEAR_MONTH_RE.exec(trimmed);
  if (ymMatch) {
    const year = Number(ymMatch[1]);
    const month = Number(ymMatch[2]);
    if (month >= 1 && month <= 12 && (year > nowYear || (year === nowYear && month >= nowMonth))) {
      const date = new Date(Date.UTC(year, month - 1, 1));
      const formatted = new Intl.DateTimeFormat("en-US", {
        month: "short",
        ...(year !== nowYear ? { year: "numeric" } : {}),
        timeZone: "UTC",
      }).format(date);
      return `Starts ${formatted}`;
    }
  }

  return null;
}

/**
 * Formats an ISO-like date string ("YYYY-MM-DD", "YYYY-MM", or "YYYY")
 * in MyAnimeList style (e.g. "Sep 29, 2023", "Sep 2023", "2023").
 */
export function formatMalDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const fullDate = parseIsoUtcDate(trimmed);
  if (fullDate) {
    return formatUtcDate(fullDate, true);
  }

  const ymMatch = ISO_YEAR_MONTH_RE.exec(trimmed);
  if (ymMatch) {
    const year = Number(ymMatch[1]);
    const month = Number(ymMatch[2]);
    if (month >= 1 && month <= 12) {
      const date = new Date(Date.UTC(year, month - 1, 1));
      return new Intl.DateTimeFormat("en-US", {
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      }).format(date);
    }
  }

  if (ISO_YEAR_ONLY_RE.test(trimmed)) {
    return trimmed;
  }

  return null;
}

/**
 * Formats start and end dates in MyAnimeList style (e.g. "Sep 29, 2023 to Mar 22, 2024",
 * "Oct 4, 2026 to ?", or a single date when start and end match).
 */
export function formatRewatchBadgeLabel(
  entry: Pick<AnimeEntry, "isRewatching" | "numTimesRewatched">,
): string | null {
  if (!entry.isRewatching) return null;
  const count = Math.max(0, entry.numTimesRewatched ?? 0) + 1;
  return `Rewatch #${count}`;
}

export interface LocalBroadcastSchedule {
  localDayIdx: number;
  shortWeekday: string;
  fullWeekday: string;
  localTime: string | null;
  daysUntil: number;
  badgeLabel: string;
  isToday: boolean;
  isTomorrow: boolean;
}

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const WEEKDAY_FULL = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const MAL_WEEKDAY_TO_INDEX: Record<string, number> = {
  sunday: 0,
  sundays: 0,
  sun: 0,
  monday: 1,
  mondays: 1,
  mon: 1,
  tuesday: 2,
  tuesdays: 2,
  tue: 2,
  wednesday: 3,
  wednesdays: 3,
  wed: 3,
  thursday: 4,
  thursdays: 4,
  thu: 4,
  friday: 5,
  fridays: 5,
  fri: 5,
  saturday: 6,
  saturdays: 6,
  sat: 6,
};

const BROADCAST_TIME_RE = /^(\d{1,2}):(\d{2})$/;

function formatLocal24h(date: Date): string {
  const h = String(date.getHours()).padStart(2, "0");
  const m = String(date.getMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

/**
 * Converts MAL broadcast metadata (JST weekday + start_time) or AniList `nextAiringAt`
 * into the user's local timezone weekday, time, and relative badge label.
 */
export function getLocalBroadcastSchedule(
  entry: Pick<
    AnimeEntry,
    "airingStatus" | "broadcastDay" | "broadcastTime" | "nextAiringAt"
  >,
  nowMs: number = Date.now(),
): LocalBroadcastSchedule | null {
  if (entry.airingStatus === "finishedAiring") {
    return null;
  }

  const todayLocal = new Date(nowMs).getDay();

  const buildResult = (
    localDayIdx: number,
    localTime: string | null,
  ): LocalBroadcastSchedule => {
    const daysUntil = (localDayIdx - todayLocal + 7) % 7;
    const isToday = daysUntil === 0;
    const isTomorrow = daysUntil === 1;
    const shortWeekday = WEEKDAY_SHORT[localDayIdx];
    const fullWeekday = WEEKDAY_FULL[localDayIdx];
    const dayPrefix = isToday ? "Today" : isTomorrow ? "Tomorrow" : shortWeekday;
    const badgeLabel = localTime ? `${dayPrefix} · ${localTime}` : dayPrefix;

    return {
      localDayIdx,
      shortWeekday,
      fullWeekday,
      localTime,
      daysUntil,
      badgeLabel,
      isToday,
      isTomorrow,
    };
  };

  if (entry.broadcastDay) {
    const normalizedDay = entry.broadcastDay.trim().toLowerCase();
    const jstDayIdx = MAL_WEEKDAY_TO_INDEX[normalizedDay];
    if (jstDayIdx !== undefined) {
      const timeMatch = entry.broadcastTime
        ? BROADCAST_TIME_RE.exec(entry.broadcastTime.trim())
        : null;
      const hasTime = timeMatch !== null;
      const jstHour = timeMatch ? Number.parseInt(timeMatch[1], 10) : 12;
      const jstMinute = timeMatch ? Number.parseInt(timeMatch[2], 10) : 0;

      if (jstHour >= 0 && jstHour <= 23 && jstMinute >= 0 && jstMinute <= 59) {
        const jstOffsetMs = 9 * 60 * 60 * 1000;
        const jstNow = new Date(nowMs + jstOffsetMs);
        const dayDelta = (jstDayIdx - jstNow.getUTCDay() + 7) % 7;
        const slotUtcMs =
          Date.UTC(
            jstNow.getUTCFullYear(),
            jstNow.getUTCMonth(),
            jstNow.getUTCDate() + dayDelta,
            jstHour,
            jstMinute,
          ) - jstOffsetMs;
        const localDate = new Date(slotUtcMs);
        return buildResult(
          localDate.getDay(),
          hasTime ? formatLocal24h(localDate) : null,
        );
      }
    }
  }

  if (entry.nextAiringAt && entry.nextAiringAt > 0) {
    const localDate = new Date(entry.nextAiringAt * 1000);
    return buildResult(localDate.getDay(), formatLocal24h(localDate));
  }

  return null;
}

export function formatMalDateRange(
  startDate: string | null | undefined,
  endDate: string | null | undefined,
  options?: { isSingleRelease?: boolean },
): string | null {
  const start = formatMalDate(startDate);
  const end = formatMalDate(endDate);
  if (!start && !end) return null;
  if (start && end) {
    return start === end ? start : `${start} to ${end}`;
  }
  if (start) {
    return options?.isSingleRelease ? start : `${start} to ?`;
  }
  return `? to ${end}`;
}

export type PlanToWatchSectionId = AiringStatus | "finishedThisSeason" | "unknown";

export interface PlanToWatchSection {
  id: PlanToWatchSectionId;
  label: string;
  entries: AnimeEntry[];
}

const ISO_YEAR_MONTH_RE = /^(\d{4})-(\d{2})(?:-\d{2})?$/;

function monthToSeason(month1Based: number): "winter" | "spring" | "summer" | "fall" | null {
  if (month1Based >= 1 && month1Based <= 3) return "winter";
  if (month1Based >= 4 && month1Based <= 6) return "spring";
  if (month1Based >= 7 && month1Based <= 9) return "summer";
  if (month1Based >= 10 && month1Based <= 12) return "fall";
  return null;
}

function isFinishedThisSeason(entry: AnimeEntry, nowMs: number): boolean {
  if (entry.airingStatus !== "finishedAiring") {
    return false;
  }

  const now = new Date(nowMs);
  const currentYear = now.getUTCFullYear();
  const currentSeason = monthToSeason(now.getUTCMonth() + 1);
  if (!currentSeason) return false;

  const endRaw = entry.endDate?.trim();
  if (endRaw) {
    const match = ISO_YEAR_MONTH_RE.exec(endRaw);
    if (match) {
      const endYear = Number(match[1]);
      const endSeason = monthToSeason(Number(match[2]));
      if (endSeason !== null) {
        return endYear === currentYear && endSeason === currentSeason;
      }
    }
  }

  return (
    entry.seasonYear === currentYear &&
    entry.season?.trim().toLowerCase() === currentSeason
  );
}

export function groupPlanToWatchByAiring(
  entries: AnimeEntry[],
  nowMs: number = Date.now(),
): PlanToWatchSection[] {
  const buckets: Record<PlanToWatchSectionId, AnimeEntry[]> = {
    currentlyAiring: [],
    finishedThisSeason: [],
    finishedAiring: [],
    notYetAired: [],
    unknown: [],
  };

  for (const entry of entries) {
    const key: PlanToWatchSectionId = isFinishedThisSeason(entry, nowMs)
      ? "finishedThisSeason"
      : (entry.airingStatus ?? "unknown");
    buckets[key].push(entry);
  }

  const ordered: Array<{ id: PlanToWatchSectionId; label: string }> = [
    { id: "currentlyAiring", label: "Currently Airing" },
    { id: "finishedThisSeason", label: "Finished This Season" },
    { id: "finishedAiring", label: "Finished Airing" },
    { id: "notYetAired", label: "Not Aired Yet" },
    { id: "unknown", label: "Unknown Airing Status" },
  ];

  return ordered
    .filter((section) => buckets[section.id].length > 0)
    .map((section) => ({
      ...section,
      entries: buckets[section.id],
    }));
}

/**
 * Estimates remaining watch time assuming ~24 minutes per episode.
 * Returns `null` when total episodes are unknown or no episodes remain.
 */
export function formatRemainingWatchTime(
  watched: number,
  total: number | null | undefined,
  minutesPerEpisode = 24,
): string | null {
  if (total === null || total === undefined || total <= 0) return null;
  const remaining = Math.max(0, total - Math.max(0, watched));
  if (remaining === 0) return null;
  const totalMinutes = remaining * minutesPerEpisode;
  if (totalMinutes < 60) {
    return `~${totalMinutes}m left`;
  }
  const hours = totalMinutes / 60;
  if (hours >= 10) {
    return `~${Math.round(hours)}h left`;
  }
  return `~${hours.toFixed(1).replace(/\.0$/, "")}h left`;
}

export type AnimeFormatFilter = "all" | "tv" | "movie" | "ova" | "ona" | "special";

export function normalizeAnimeFormat(
  raw: string | null | undefined,
): Exclude<AnimeFormatFilter, "all"> | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!cleaned) return null;
  if (cleaned === "tv" || cleaned === "tv_short") return "tv";
  if (cleaned === "movie") return "movie";
  if (cleaned === "ova") return "ova";
  if (cleaned === "ona") return "ona";
  if (cleaned === "special" || cleaned === "tv_special") return "special";
  return null;
}

const VIDEO_FILE_EXT_RE = /\.(?:mkv|mp4|avi|webm|mov|m4v|ts|flv|wmv)$/i;

/**
 * Normalizes a dropped OS folder (or episode file inside a folder) into a clean folder path.
 */
export function normalizeDroppedFolderPath(rawPath: string): string | null {
  let cleaned = rawPath.trim().replace(/^["']+|["']+$/g, "");
  if (!cleaned) return null;
  if (cleaned.startsWith("file://")) {
    try {
      cleaned = decodeURIComponent(cleaned.replace(/^file:\/\/\/?/i, ""));
      if (!/^[a-zA-Z]:/.test(cleaned) && !cleaned.startsWith("/")) {
        cleaned = `/${cleaned}`;
      }
    } catch {
      // Keep raw string if malformed URI
    }
  }
  if (VIDEO_FILE_EXT_RE.test(cleaned)) {
    const lastSep = Math.max(cleaned.lastIndexOf("\\"), cleaned.lastIndexOf("/"));
    if (lastSep > 0) {
      cleaned = cleaned.slice(0, lastSep);
    }
  }
  if (cleaned.length > 3) {
    cleaned = cleaned.replace(/[\\/]+$/, "");
  }
  return cleaned.trim() || null;
}

export type EpisodeRangeFilter = "all" | "short" | "medium" | "long" | "movie";

export const EPISODE_RANGE_OPTIONS: Array<{
  id: EpisodeRangeFilter;
  label: string;
}> = [
  { id: "all", label: "All Lengths" },
  { id: "short", label: "≤ 13 eps" },
  { id: "medium", label: "14–26 eps" },
  { id: "long", label: "27+ eps" },
  { id: "movie", label: "Movie" },
];

export function matchesEpisodeRange(
  entry: { episodesTotal?: number | null; mediaType?: string | null },
  range: EpisodeRangeFilter,
): boolean {
  if (range === "all") return true;
  const format = normalizeAnimeFormat(entry.mediaType);
  const total = entry.episodesTotal ?? null;

  if (range === "movie") {
    return format === "movie" || (format === null && total === 1);
  }
  if (total === null || total <= 0) return false;
  if (range === "short") {
    return format !== "movie" && total <= 13;
  }
  if (range === "medium") {
    return total >= 14 && total <= 26;
  }
  return total >= 27;
}

export interface ScoreTierGroup<T> {
  tier: number;
  label: string;
  entries: T[];
}

export function groupByScoreTier<T extends { score: number; title: string }>(
  entries: T[],
): ScoreTierGroup<T>[] {
  const buckets = new Map<number, T[]>();
  for (const entry of entries) {
    const tier =
      entry.score > 0 ? Math.min(10, Math.max(1, Math.round(entry.score))) : 0;
    const list = buckets.get(tier) ?? [];
    list.push(entry);
    buckets.set(tier, list);
  }

  const orderedTiers = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
  const groups: ScoreTierGroup<T>[] = [];
  for (const tier of orderedTiers) {
    const items = buckets.get(tier);
    if (!items || items.length === 0) continue;
    groups.push({
      tier,
      label: tier === 0 ? "Unscored" : `${tier} / 10`,
      entries: items,
    });
  }
  return groups;
}
