import { useMemo, useState } from "react";
import { BookOpen, Download, Plus } from "lucide-react";
import {
  MANGA_STATUS_BADGE_CLASSES,
  formatMediaType,
  formatRemainingChapters,
} from "../lib/mangaHelpers";
import { tauriApi } from "../lib/tauri";
import { MANGA_STATUS_LABELS, type MangaEntry } from "../lib/types";
import { useAppStore } from "../store/appStore";
import { MangaContextMenu } from "./MangaContextMenu";
import { ScoreIcon, getScoreColorClass } from "./ScoreIcon";

export interface MangaCompactTableProps {
  entries: MangaEntry[];
  showStatusBadge?: boolean;
}

type MangaTableSortColumn = "title" | "type" | "progress" | "volumes" | "score" | "updated";
type SortDirection = "asc" | "desc";

function mangaProgressRatio(entry: MangaEntry): number {
  if (entry.chaptersTotal && entry.chaptersTotal > 0) {
    return entry.chaptersRead / entry.chaptersTotal;
  }
  return entry.chaptersRead > 0 ? entry.chaptersRead / 1000 : 0;
}

function formatCompactUpdated(unixSeconds: number): string {
  if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) return "—";
  const date = new Date(unixSeconds * 1000);
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function MangaCompactTable({
  entries,
  showStatusBadge = true,
}: MangaCompactTableProps) {
  const setSelectedMangaId = useAppStore((s) => s.setSelectedMangaId);
  const updateMangaProgress = useAppStore((s) => s.updateMangaProgress);
  const openTorrentsSearch = useAppStore((s) => s.openTorrentsSearch);
  const addToast = useAppStore((s) => s.addToast);

  const [busyId, setBusyId] = useState<number | null>(null);
  const [sortCol, setSortCol] = useState<MangaTableSortColumn | null>(null);
  const [sortDir, setSortDir] = useState<SortDirection>("desc");
  const [contextMenu, setContextMenu] = useState<{
    entry: MangaEntry;
    x: number;
    y: number;
  } | null>(null);

  const handleHeaderSort = (col: MangaTableSortColumn) => {
    if (sortCol === col) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(col);
      setSortDir(col === "title" || col === "type" ? "asc" : "desc");
    }
  };

  const sortedEntries = useMemo(() => {
    if (!sortCol) return entries;
    const copy = [...entries];
    const dir = sortDir === "asc" ? 1 : -1;
    copy.sort((a, b) => {
      let cmp = 0;
      switch (sortCol) {
        case "title":
          cmp = a.title.localeCompare(b.title);
          break;
        case "type":
          cmp = (formatMediaType(a.mediaType) ?? "").localeCompare(
            formatMediaType(b.mediaType) ?? "",
          );
          break;
        case "progress":
          cmp =
            mangaProgressRatio(a) - mangaProgressRatio(b) ||
            a.chaptersRead - b.chaptersRead;
          break;
        case "volumes":
          cmp = a.volumesRead - b.volumesRead;
          break;
        case "score":
          cmp = a.score - b.score;
          break;
        case "updated":
          cmp = a.updatedAt - b.updatedAt;
          break;
      }
      return cmp !== 0 ? cmp * dir : a.title.localeCompare(b.title);
    });
    return copy;
  }, [entries, sortCol, sortDir]);

  const handleIncrementChapter = async (entry: MangaEntry) => {
    if (busyId !== null) return;
    if (entry.chaptersTotal !== null && entry.chaptersRead >= entry.chaptersTotal) {
      return;
    }
    setBusyId(entry.id);
    try {
      await updateMangaProgress(entry.id, { chaptersRead: entry.chaptersRead + 1 });
    } catch (err) {
      addToast({
        title: `Failed to update ${entry.title}`,
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenReader = (url: string) => {
    void tauriApi.openExternalUrl(url).catch(() => {
      window.open(url, "_blank", "noopener,noreferrer");
    });
  };

  const renderSortButton = (
    col: MangaTableSortColumn,
    label: string,
    alignRight = false,
  ) => {
    const active = sortCol === col;
    const arrow = active ? (sortDir === "asc" ? "▲" : "▼") : "";
    return (
      <button
        type="button"
        onClick={() => handleHeaderSort(col)}
        className={`inline-flex items-center gap-1 uppercase tracking-[0.04em] transition-colors duration-150 hover:text-[#EDF4F7] ${
          alignRight ? "justify-end" : ""
        } ${active ? "text-[#67D0E4]" : "text-[#758D9D]"}`}
      >
        <span>{label}</span>
        {arrow && (
          <span aria-hidden="true" className="text-[9px] leading-none">
            {arrow}
          </span>
        )}
      </button>
    );
  };

  return (
    <>
      <div
        data-testid="manga-compact-table"
        className="mineral-panel overflow-x-auto"
      >
        <table className="w-full min-w-[740px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[#76C6D8]/[0.12] bg-[#0B1217]/75 font-display text-[11px] font-semibold uppercase tracking-[0.04em] text-[#758D9D]">
              <th
                aria-sort={
                  sortCol === "title"
                    ? sortDir === "asc"
                      ? "ascending"
                      : "descending"
                    : "none"
                }
                className="px-3.5 py-2.5"
              >
                {renderSortButton("title", "Title")}
              </th>
              {showStatusBadge && <th className="w-32 px-3 py-2.5">Status</th>}
              <th
                aria-sort={
                  sortCol === "type"
                    ? sortDir === "asc"
                      ? "ascending"
                      : "descending"
                    : "none"
                }
                className="w-24 px-3 py-2.5"
              >
                {renderSortButton("type", "Type")}
              </th>
              <th
                aria-sort={
                  sortCol === "progress"
                    ? sortDir === "asc"
                      ? "ascending"
                      : "descending"
                    : "none"
                }
                className="w-40 px-3 py-2.5"
              >
                {renderSortButton("progress", "Progress")}
              </th>
              <th
                aria-sort={
                  sortCol === "volumes"
                    ? sortDir === "asc"
                      ? "ascending"
                      : "descending"
                    : "none"
                }
                className="w-24 px-3 py-2.5"
              >
                {renderSortButton("volumes", "Volumes")}
              </th>
              <th
                aria-sort={
                  sortCol === "score"
                    ? sortDir === "asc"
                      ? "ascending"
                      : "descending"
                    : "none"
                }
                className="w-20 px-3 py-2.5 text-right"
              >
                {renderSortButton("score", "Score", true)}
              </th>
              <th
                aria-sort={
                  sortCol === "updated"
                    ? sortDir === "asc"
                      ? "ascending"
                      : "descending"
                    : "none"
                }
                className="w-24 px-3 py-2.5 text-right"
              >
                {renderSortButton("updated", "Updated", true)}
              </th>
              <th className="w-36 px-3.5 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#76C6D8]/[0.08]">
            {sortedEntries.map((entry) => {
              const mediaType = formatMediaType(entry.mediaType);
              const canIncrement =
                entry.chaptersTotal === null || entry.chaptersRead < entry.chaptersTotal;
              const isBusy = busyId === entry.id;
              const readerUrl = entry.readUrl?.trim() || null;
              const remainingChapters = formatRemainingChapters(
                entry.chaptersRead,
                entry.chaptersTotal,
              );

              return (
                <tr
                  key={entry.id}
                  data-testid="manga-table-row"
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContextMenu({ entry, x: e.clientX, y: e.clientY });
                  }}
                  className="transition-colors duration-100 hover:bg-[#182630]/75"
                >
                  <td className="max-w-[320px] px-3.5 py-2">
                    <button
                      type="button"
                      onClick={() => setSelectedMangaId(entry.id)}
                      className="block max-w-full truncate text-left font-display text-[13px] font-medium text-[#EDF4F7] transition-colors duration-150 hover:text-[#67D0E4]"
                      title={entry.title}
                    >
                      {entry.title}
                    </button>
                  </td>
                  {showStatusBadge && (
                    <td className="px-3 py-2">
                      <span
                        className={`mineral-clasp inline-flex items-center border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${MANGA_STATUS_BADGE_CLASSES[entry.status]}`}
                      >
                        {MANGA_STATUS_LABELS[entry.status]}
                      </span>
                    </td>
                  )}
                  <td className="px-3 py-2 text-[11px] text-[#8EA6B5] whitespace-nowrap">
                    {mediaType ?? "—"}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums text-[#EDF4F7] whitespace-nowrap">
                    <span>
                      {entry.chaptersRead} / {entry.chaptersTotal ?? "?"}
                    </span>
                    {remainingChapters && (
                      <span
                        data-testid="table-remaining-chapters-hint"
                        className="ml-1.5 text-[11px] text-[#758D9D]"
                      >
                        - {remainingChapters}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums text-[#9BB0BE] whitespace-nowrap">
                    {entry.volumesRead} / {entry.volumesTotal ?? "?"}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {entry.score > 0 ? (
                      <span
                        className={`inline-flex items-center justify-end gap-1 font-mono text-xs font-semibold tabular-nums ${getScoreColorClass(entry.score)}`}
                      >
                        <ScoreIcon score={entry.score} className="h-3.5 w-3.5" />
                        <span>{Math.round(entry.score)}</span>
                      </span>
                    ) : (
                      <span className="font-mono text-xs text-[#758D9D]/60">—</span>
                    )}
                  </td>
                  <td
                    className="px-3 py-2 text-right font-mono text-[11px] tabular-nums text-[#758D9D] whitespace-nowrap"
                    title={
                      entry.updatedAt > 0
                        ? new Date(entry.updatedAt * 1000).toLocaleString()
                        : undefined
                    }
                  >
                    {formatCompactUpdated(entry.updatedAt)}
                  </td>
                  <td className="px-3.5 py-2 text-right whitespace-nowrap">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      {canIncrement && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleIncrementChapter(entry)}
                          aria-label={`Increment chapter for ${entry.title}`}
                          title={`Increase chapter for ${entry.title}`}
                          className="gem-btn gem-btn-beryl gem-btn-sm h-7 px-2 font-mono text-[11px]"
                        >
                          <Plus strokeWidth={2} className="h-3 w-3" />
                          <span>1</span>
                        </button>
                      )}
                      {readerUrl && (
                        <button
                          type="button"
                          onClick={() => handleOpenReader(readerUrl)}
                          aria-label={`Read ${entry.title}`}
                          title={`Open reader: ${readerUrl}`}
                          className="gem-btn gem-btn-sapphire gem-btn-sm h-7 w-7"
                        >
                          <BookOpen strokeWidth={1.5} className="h-3 w-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openTorrentsSearch(entry.title, "3_1")}
                        aria-label={`Search ${entry.title} on Nyaa`}
                        title={`Search "${entry.title}" on Nyaa (Manga)`}
                        className="gem-btn gem-btn-sm h-7 w-7"
                      >
                        <Download strokeWidth={1.5} className="h-3 w-3" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {contextMenu && (
        <MangaContextMenu
          entry={contextMenu.entry}
          x={contextMenu.x}
          y={contextMenu.y}
          onClose={() => setContextMenu(null)}
        />
      )}
    </>
  );
}
