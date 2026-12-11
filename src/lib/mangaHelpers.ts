import type { MangaEntry, MangaStatus, PublishingStatus } from "./types";

export type MangaSortKey = "updated" | "finishDate" | "title" | "progress" | "score";

export const MANGA_STATUS_BADGE_CLASSES: Record<MangaStatus, string> = {
  reading: "border-[#38A3B8]/35 bg-[#38A3B8]/14 text-[#5CC2D6]",
  completed: "border-[#4CC38A]/35 bg-[#4CC38A]/14 text-[#4CC38A]",
  onHold: "border-[#D9A14A]/35 bg-[#D9A14A]/14 text-[#D9A14A]",
  dropped: "border-[#E5484D]/35 bg-[#E5484D]/14 text-[#E5484D]",
  planToRead: "border-[#EDEDED]/[0.12] bg-[#232325] text-[#A1A1A6]",
};

export const PUBLISHING_BADGE_CLASSES: Record<PublishingStatus, string> = {
  currentlyPublishing: "border-[#4CC38A]/35 bg-[#4CC38A]/14 text-[#4CC38A]",
  finished: "border-[#EDEDED]/[0.12] bg-[#232325] text-[#A1A1A6]",
  notYetPublished: "border-[#7289DA]/35 bg-[#7289DA]/14 text-[#94A7EB]",
  onHiatus: "border-[#D9A14A]/35 bg-[#D9A14A]/14 text-[#D9A14A]",
  discontinued: "border-[#E5484D]/35 bg-[#E5484D]/14 text-[#E5484D]",
};

export function matchesMangaSearch(entry: MangaEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (entry.title.toLowerCase().includes(q)) return true;
  if (entry.titleEnglish?.toLowerCase().includes(q)) return true;
  if (entry.titleNative?.toLowerCase().includes(q)) return true;
  if (entry.synonyms.some((syn) => syn.toLowerCase().includes(q))) return true;
  if (entry.authors.some((a) => a.toLowerCase().includes(q))) return true;
  if (entry.genres.some((g) => g.toLowerCase().includes(q))) return true;
  return false;
}

export function sortMangaEntries(
  entries: MangaEntry[],
  sortBy: MangaSortKey,
): MangaEntry[] {
  const copy = [...entries];
  copy.sort((a, b) => {
    switch (sortBy) {
      case "title":
        return a.title.localeCompare(b.title);
      case "score":
        return b.score - a.score || a.title.localeCompare(b.title);
      case "progress": {
        const aPct =
          a.chaptersTotal && a.chaptersTotal > 0
            ? a.chaptersRead / a.chaptersTotal
            : a.chaptersRead;
        const bPct =
          b.chaptersTotal && b.chaptersTotal > 0
            ? b.chaptersRead / b.chaptersTotal
            : b.chaptersRead;
        return bPct - aPct || a.title.localeCompare(b.title);
      }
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
  return copy;
}

export function formatMediaType(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/_/g, " ");
  if (!cleaned) return null;
  return cleaned
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}
