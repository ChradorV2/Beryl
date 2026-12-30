import type { MangaEntry, MangaStatus, PublishingStatus } from "./types";

export type MangaSortKey = "updated" | "finishDate" | "title" | "progress" | "score" | "startDate";

export const MANGA_STATUS_BADGE_CLASSES: Record<MangaStatus, string> = {
  reading: "border-[#38A3B8]/40 bg-[#143641] text-[#8CE6F7]",
  completed: "border-[#4CC38A]/40 bg-[#14392C] text-[#7BE8B4]",
  onHold: "border-[#D9A14A]/40 bg-[#362814] text-[#ECC06D]",
  dropped: "border-[#E5484D]/40 bg-[#3C191D] text-[#FCA5A9]",
  planToRead: "border-[#76C6D8]/20 bg-[#142029] text-[#9BB0BE]",
};

export const PUBLISHING_BADGE_CLASSES: Record<PublishingStatus, string> = {
  currentlyPublishing: "border-[#4CC38A]/40 bg-[#14392C] text-[#7BE8B4]",
  finished: "border-[#76C6D8]/20 bg-[#142029] text-[#9BB0BE]",
  notYetPublished: "border-[#7289DA]/40 bg-[#1F2849] text-[#B7C7FA]",
  onHiatus: "border-[#D9A14A]/40 bg-[#362814] text-[#ECC06D]",
  discontinued: "border-[#E5484D]/40 bg-[#3C191D] text-[#FCA5A9]",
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
  if (entry.customTags?.some((t) => t.toLowerCase().includes(q))) return true;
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
            : a.chaptersRead > 0
              ? a.chaptersRead / 1000
              : 0;
        const bPct =
          b.chaptersTotal && b.chaptersTotal > 0
            ? b.chaptersRead / b.chaptersTotal
            : b.chaptersRead > 0
              ? b.chaptersRead / 1000
              : 0;
        return (
          bPct - aPct ||
          b.chaptersRead - a.chaptersRead ||
          a.title.localeCompare(b.title)
        );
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
      case "startDate": {
        const aDate = a.startDate ?? "";
        const bDate = b.startDate ?? "";
        if (aDate !== bDate) {
          if (!aDate) return 1;
          if (!bDate) return -1;
          return bDate.localeCompare(aDate);
        }
        return a.title.localeCompare(b.title);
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

export function formatRemainingChapters(
  chaptersRead: number,
  chaptersTotal: number | null,
): string | null {
  if (chaptersTotal === null || chaptersTotal <= 0) return null;
  const remaining = chaptersTotal - chaptersRead;
  if (remaining <= 0) return null;
  return `${remaining} ch left`;
}

export type PlanToReadSectionId = PublishingStatus | "unknown";

export interface PlanToReadSection {
  id: PlanToReadSectionId;
  label: string;
  entries: MangaEntry[];
}

export function groupPlanToReadByPublishing(entries: MangaEntry[]): PlanToReadSection[] {
  const buckets: Record<PlanToReadSectionId, MangaEntry[]> = {
    currentlyPublishing: [],
    finished: [],
    onHiatus: [],
    notYetPublished: [],
    discontinued: [],
    unknown: [],
  };

  for (const entry of entries) {
    const key: PlanToReadSectionId = entry.publishingStatus ?? "unknown";
    buckets[key].push(entry);
  }

  const ordered: Array<{ id: PlanToReadSectionId; label: string }> = [
    { id: "currentlyPublishing", label: "Publishing" },
    { id: "finished", label: "Finished" },
    { id: "onHiatus", label: "On Hiatus" },
    { id: "notYetPublished", label: "Not Yet Published" },
    { id: "discontinued", label: "Discontinued" },
    { id: "unknown", label: "Unknown Status" },
  ];

  return ordered
    .filter((section) => buckets[section.id].length > 0)
    .map((section) => ({
      ...section,
      entries: buckets[section.id],
    }));
}
