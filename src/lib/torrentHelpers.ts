import type { QBitTorrentInfo, TorrentItem } from "./types";

export type TorrentSortColumn = "size" | "seeders" | "leechers" | "downloads" | "id";
export type TorrentSortOrder = "asc" | "desc";
export type TorrentSourceKind = "WEB-DL" | "WEBRip";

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

/** Extracts normalized web release source (`WEB-DL` or `WEBRip`) from a torrent title. */
export function extractTorrentSource(title: string): TorrentSourceKind | null {
  if (WEB_DL_RE.test(title)) return "WEB-DL";
  if (WEB_RIP_RE.test(title)) return "WEBRip";
  return null;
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
