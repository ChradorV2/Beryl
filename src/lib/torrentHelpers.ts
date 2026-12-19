import type { AnimeEntry, QBitTorrentInfo, TorrentItem } from "./types";

export type TorrentSortColumn = "size" | "seeders" | "leechers" | "downloads" | "id";
export type TorrentSortOrder = "asc" | "desc";
export type TorrentSourceKind = "WEB-DL" | "WEBRip";
export type TorrentTagKind = "hevc" | "dualAudio" | "batch";

export const TORRENT_TAG_LABELS: Record<TorrentTagKind, string> = {
  hevc: "HEVC / x265",
  dualAudio: "Dual Audio",
  batch: "Batch",
};

export const TORRENT_TAG_ORDER: TorrentTagKind[] = ["hevc", "dualAudio", "batch"];

export interface FacetOption {
  value: string;
  label: string;
  count: number;
}

const NON_GROUP_BRACKET_RE =
  /^(?:\d{3,4}p|4k|uhd|bd|bdrip|web|web-dl|webrip|hevc|x264|x265|av1|10bit|8bit|flac|aac|dual[- ]?audio|multi[- ]?sub|batch|v\d+|remux|ova|ona|raw|\d{4}|[0-9a-f]{8})$/i;

/**
 * Extracts the release group / fansub name from a Nyaa torrent title
 * (e.g. `[SubsPlease] Frieren - 06 (1080p).mkv` -> `"SubsPlease"`).
 */
export function extractFansubGroup(title: string): string | null {
  const trimmed = title.trim();
  const leadingMatch = /^\[([^\]]{1,48})\]/.exec(trimmed);
  if (leadingMatch) {
    const candidate = leadingMatch[1].trim();
    if (candidate && !NON_GROUP_BRACKET_RE.test(candidate)) {
      return candidate;
    }
  }
  return null;
}

const RESOLUTION_RULES: Array<{ canonical: string; label: string; rank: number; regex: RegExp }> = [
  {
    canonical: "2160p",
    label: "2160p / 4K",
    rank: 2160,
    regex: /(?:\b2160p\b|\b3840x2160\b|\b4k\b|\buhd\b)/i,
  },
  {
    canonical: "1080p",
    label: "1080p",
    rank: 1080,
    regex: /(?:\b1080p\b|\b1920x1080\b)/i,
  },
  {
    canonical: "720p",
    label: "720p",
    rank: 720,
    regex: /(?:\b720p\b|\b1280x720\b)/i,
  },
  {
    canonical: "540p",
    label: "540p",
    rank: 540,
    regex: /\b540p\b/i,
  },
  {
    canonical: "480p",
    label: "480p",
    rank: 480,
    regex: /(?:\b480p\b|\b848x480\b|\b640x480\b)/i,
  },
  {
    canonical: "360p",
    label: "360p",
    rank: 360,
    regex: /\b360p\b/i,
  },
];

/** Extracts normalized video resolution (`2160p`, `1080p`, `720p`, `540p`, `480p`, `360p`) from a title. */
export function extractResolution(title: string): string | null {
  for (const rule of RESOLUTION_RULES) {
    if (rule.regex.test(title)) {
      return rule.canonical;
    }
  }
  return null;
}

const WEB_DL_RE = /(?:^|[^a-z0-9])web[\s._-]?dl(?:$|[^a-z0-9])/i;
const WEB_RIP_RE = /(?:^|[^a-z0-9])web[\s._-]?rip(?:$|[^a-z0-9])/i;
const HEVC_RE = /(?:^|[^a-z0-9])(?:hevc|x265|h\.?265)(?:$|[^a-z0-9])/i;
const DUAL_AUDIO_RE = /(?:^|[^a-z0-9])dual[\s._-]?audio(?:$|[^a-z0-9])/i;
const BATCH_RE =
  /(?:^|[^a-z0-9])(?:batch|complete[\s._-]+series|s\d{1,2}\s*[-~]\s*s?\d{1,2}|(?:\[|\()\s*\d{1,3}\s*[-~]\s*\d{1,3}\s*(?:\]|\)))(?:$|[^a-z0-9])/i;

/** Extracts normalized web release source (`WEB-DL` or `WEBRip`) from a torrent title. */
export function extractTorrentSource(title: string): TorrentSourceKind | null {
  if (WEB_DL_RE.test(title)) return "WEB-DL";
  if (WEB_RIP_RE.test(title)) return "WEBRip";
  return null;
}

/** Extracts normalized extra release tags (`hevc`, `dualAudio`, `batch`) from a torrent title. */
export function extractTorrentTags(title: string): TorrentTagKind[] {
  const tags: TorrentTagKind[] = [];
  if (HEVC_RE.test(title)) tags.push("hevc");
  if (DUAL_AUDIO_RE.test(title)) tags.push("dualAudio");
  if (BATCH_RE.test(title)) tags.push("batch");
  return tags;
}

export function matchesTorrentTags(title: string, activeTags: TorrentTagKind[]): boolean {
  if (activeTags.length === 0) return true;
  const present = extractTorrentTags(title);
  return activeTags.every((tag) => present.includes(tag));
}

export interface TorrentLocalMatch {
  animeId: number;
  animeTitle: string;
  episode: number;
  onDisk: boolean;
  watched: boolean;
}

const TORRENT_STOP_TOKENS = new Set([
  "1080p",
  "720p",
  "480p",
  "2160p",
  "4k",
  "hevc",
  "x265",
  "x264",
  "h264",
  "h265",
  "av1",
  "10bit",
  "8bit",
  "flac",
  "aac",
  "opus",
  "web",
  "webdl",
  "webrip",
  "bd",
  "bdrip",
  "bluray",
  "mkv",
  "mp4",
  "avi",
  "sub",
  "subs",
  "eng",
  "jpn",
  "dual",
  "audio",
  "multi",
  "batch",
  "v2",
  "v3",
  "the",
  "and",
  "of",
]);

function tokenizeTitle(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !TORRENT_STOP_TOKENS.has(t) && !/^\d+$/.test(t));
}

/**
 * Extracts a single episode number from a Nyaa torrent release title.
 * Returns `null` for batch releases or titles without a clear episode marker.
 */
export function extractTorrentEpisodeNumber(title: string): number | null {
  if (BATCH_RE.test(title)) return null;
  const cleaned = title
    .replace(/^\[[^\]]+\]\s*/g, "")
    .replace(/\.(?:mkv|mp4|avi|webm|mov)$/i, "")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .trim();

  const patterns: RegExp[] = [
    /\bS\d{1,2}E(\d{1,4})\b/i,
    /\bEp(?:isode)?\.?\s*(\d{1,4})(?:v\d)?\b/i,
    /(?:\s-\s|\s#\s?)(\d{1,4})(?:v\d)?(?:\s|$)/,
    /\bE(\d{2,4})(?:v\d)?\b/,
  ];

  for (const re of patterns) {
    const match = re.exec(cleaned);
    if (!match) continue;
    const ep = Number.parseInt(match[1], 10);
    if (
      Number.isFinite(ep) &&
      ep > 0 &&
      ep <= 2000 &&
      ep !== 480 &&
      ep !== 720 &&
      ep !== 1080 &&
      ep !== 2160 &&
      !(ep >= 1980 && ep <= 2035)
    ) {
      return ep;
    }
  }
  return null;
}

/**
 * Matches a Nyaa torrent title against tracked anime (`localEpisodes` / `episodesWatched`).
 * Returns a match only when the parsed episode is already on disk or already watched.
 */
export function matchTorrentLocalStatus(
  torrentTitle: string,
  animeList: AnimeEntry[],
): TorrentLocalMatch | null {
  if (animeList.length === 0) return null;
  const episode = extractTorrentEpisodeNumber(torrentTitle);
  if (episode === null) return null;

  const torrentTokens = new Set(tokenizeTitle(torrentTitle));
  if (torrentTokens.size === 0) return null;

  let bestEntry: AnimeEntry | null = null;
  let bestScore = 0;

  for (const entry of animeList) {
    const candidates = [entry.title, entry.titleEnglish, ...entry.synonyms].filter(
      (t): t is string => Boolean(t && t.trim()),
    );
    let entryBest = 0;
    for (const candidate of candidates) {
      const tokens = tokenizeTitle(candidate);
      if (tokens.length === 0) continue;
      let matched = 0;
      for (const tok of tokens) {
        if (torrentTokens.has(tok)) matched += 1;
      }
      const coverage = matched / tokens.length;
      if (coverage >= 0.75 && (tokens.length >= 2 || matched === 1)) {
        const weighted = coverage + Math.min(0.25, matched * 0.05);
        if (weighted > entryBest) {
          entryBest = weighted;
        }
      }
    }
    if (entryBest > bestScore) {
      bestScore = entryBest;
      bestEntry = entry;
    }
  }

  if (!bestEntry) return null;
  const onDisk = bestEntry.localEpisodes.includes(episode);
  const watched = bestEntry.episodesWatched >= episode;
  if (!onDisk && !watched) return null;

  return {
    animeId: bestEntry.id,
    animeTitle: bestEntry.title,
    episode,
    onDisk,
    watched,
  };
}

export function collectFansubOptions(items: TorrentItem[]): FacetOption[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const group = extractFansubGroup(item.title);
    if (group) {
      counts.set(group, (counts.get(group) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([value, count]) => ({ value, label: value, count }));
}

export function collectResolutionOptions(items: TorrentItem[]): FacetOption[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const res = extractResolution(item.title);
    if (res) {
      counts.set(res, (counts.get(res) ?? 0) + 1);
    }
  }
  return RESOLUTION_RULES.filter((rule) => counts.has(rule.canonical)).map((rule) => ({
    value: rule.canonical,
    label: rule.label,
    count: counts.get(rule.canonical) ?? 0,
  }));
}

const SIZE_UNIT_MULTIPLIERS: Record<string, number> = {
  b: 1,
  kb: 1_000,
  kib: 1024,
  mb: 1_000_000,
  mib: 1024 ** 2,
  gb: 1_000_000_000,
  gib: 1024 ** 3,
  tb: 1_000_000_000_000,
  tib: 1024 ** 4,
};

export function parseTorrentSizeBytes(size: string): number {
  const match = /^\s*([\d.]+)\s*([a-z]+)\s*$/i.exec(size);
  if (!match) return 0;
  const num = Number.parseFloat(match[1]);
  const unit = match[2].toLowerCase();
  const mult = SIZE_UNIT_MULTIPLIERS[unit] ?? 1;
  return Number.isFinite(num) ? num * mult : 0;
}

function parseDateMs(raw: string): number {
  const parsed = Date.parse(raw.replace(" ", "T"));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function sortTorrentItems(
  items: TorrentItem[],
  sortBy: TorrentSortColumn,
  order: TorrentSortOrder,
): TorrentItem[] {
  const dir = order === "asc" ? 1 : -1;
  const copy = [...items];
  copy.sort((a, b) => {
    let diff = 0;
    switch (sortBy) {
      case "size":
        diff = parseTorrentSizeBytes(a.size) - parseTorrentSizeBytes(b.size);
        break;
      case "seeders":
        diff = a.seeders - b.seeders;
        break;
      case "leechers":
        diff = a.leechers - b.leechers;
        break;
      case "downloads":
        diff = a.downloads - b.downloads;
        break;
      case "id":
      default:
        diff = parseDateMs(a.publishedAt) - parseDateMs(b.publishedAt);
        break;
    }
    if (diff !== 0) return diff * dir;
    return a.title.localeCompare(b.title);
  });
  return copy;
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "0 B/s";
  const units = ["B/s", "KB/s", "MB/s", "GB/s"];
  let value = bytesPerSec;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const decimals = idx >= 2 ? 1 : 0;
  return `${value.toFixed(decimals)} ${units[idx]}`;
}

export function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds >= 8_640_000) {
    return "∞";
  }
  if (seconds === 0) return "Done";
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, "0")}s`;
  return `${secs}s`;
}

const PAUSED_STATES = new Set(["pausedDL", "pausedUP", "stoppedDL", "stoppedUP"]);
const COMPLETED_STATES = new Set([
  "uploading",
  "stalledUP",
  "queuedUP",
  "forcedUP",
  "pausedUP",
  "stoppedUP",
  "checkingUP",
]);

export function isTorrentPaused(torrent: QBitTorrentInfo): boolean {
  return PAUSED_STATES.has(torrent.state);
}

export function isTorrentCompleted(torrent: QBitTorrentInfo): boolean {
  return torrent.progress >= 0.9999 || COMPLETED_STATES.has(torrent.state);
}

export function formatQBitState(state: string): string {
  switch (state) {
    case "downloading":
    case "forcedDL":
      return "Downloading";
    case "metaDL":
      return "Fetching metadata";
    case "stalledDL":
      return "Stalled";
    case "queuedDL":
      return "Queued";
    case "pausedDL":
    case "stoppedDL":
      return "Paused";
    case "uploading":
    case "forcedUP":
      return "Seeding";
    case "stalledUP":
    case "queuedUP":
      return "Completed";
    case "pausedUP":
    case "stoppedUP":
      return "Completed (Paused)";
    case "checkingDL":
    case "checkingUP":
    case "checkingResumeData":
      return "Checking";
    case "error":
    case "missingFiles":
      return "Error";
    default:
      return state || "Unknown";
  }
}

export interface NyaaQueryFallback {
  label: string;
  query: string;
}

const SEASON_PART_RE =
  /\b(?:(?:\d+(?:st|nd|rd|th)\s+season)|(?:season\s*\d+)|(?:part\s*\d+)|(?:cour\s*\d+)|(?:s\d{1,2}))\b/gi;
const TRAILING_EPISODE_RE = /(?:\s+(?:ep(?:isode)?\.?\s*|e)?\d{1,4})$/i;

/**
 * Generates up to 4 broader fallback queries when a Nyaa search returns 0 results.
 */
export function buildNyaaQueryFallbacks(rawQuery: string): NyaaQueryFallback[] {
  const trimmed = rawQuery.trim().replace(/\s+/g, " ");
  if (!trimmed) return [];

  const lowerOriginal = trimmed.toLowerCase();
  const seen = new Set<string>([lowerOriginal]);
  const fallbacks: NyaaQueryFallback[] = [];

  const pushIfUnique = (label: string, candidate: string) => {
    const cleaned = candidate.trim().replace(/\s+/g, " ");
    if (!cleaned || cleaned.length < 2) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    fallbacks.push({ label, query: cleaned });
  };

  // 1. Drop Season / Part / Cour suffix
  const withoutSeason = trimmed
    .replace(SEASON_PART_RE, " ")
    .replace(/[:\-–—]\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
  pushIfUnique("Drop season", withoutSeason);

  // 2. Drop trailing episode number (e.g. "Frieren 07" -> "Frieren")
  const withoutEpisode = trimmed.replace(TRAILING_EPISODE_RE, "").trim();
  pushIfUnique("Drop episode", withoutEpisode);

  // 3. Strip punctuation (colons, dashes, quotes, exclamation marks, etc.)
  const withoutPunct = trimmed
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  pushIfUnique("Strip punctuation", withoutPunct);

  // 4. Shorter title (before colon/dash subtitle, or first 2-3 words)
  const beforeSubtitle = trimmed.split(/\s*[:–—]\s*|\s+-\s+/)[0]?.trim() ?? "";
  if (beforeSubtitle && beforeSubtitle.length >= 3 && beforeSubtitle.length < trimmed.length) {
    pushIfUnique("Shorter title", beforeSubtitle);
  } else {
    const baseWords = (withoutSeason || withoutPunct || trimmed).split(/\s+/).filter(Boolean);
    if (baseWords.length > 2) {
      pushIfUnique("Shorter title", baseWords.slice(0, Math.min(3, baseWords.length - 1)).join(" "));
    }
  }

  return fallbacks.slice(0, 4);
}
