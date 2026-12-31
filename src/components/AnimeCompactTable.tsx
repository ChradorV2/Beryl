import { useMemo, useState } from "react";
import { CalendarClock, Download, Play, Plus, RotateCcw } from "lucide-react";
import {
  STATUS_BADGE_CLASSES,
  formatEpisodeNyaaQuery,
  formatRemainingWatchTime,
  formatRewatchBadgeLabel,
  formatSeasonLabel,
  getPtwPremiereCountdownBadge,
} from "../lib/animeHelpers";
import { tauriApi } from "../lib/tauri";
import { ANIME_STATUS_LABELS, type AnimeEntry } from "../lib/types";
import { useAppStore } from "../store/appStore";
import { AnimeContextMenu } from "./AnimeContextMenu";
import { ScoreIcon, getScoreColorClass } from "./ScoreIcon";

export interface AnimeCompactTableProps {
  entries: AnimeEntry[];
  showStatusBadge?: boolean;
}

type AnimeTableSortColumn = "title" | "season" | "progress" | "score" | "updated";
type SortDirection = "asc" | "desc";

const SEASON_ORDER: Record<string, number> = {
  winter: 1,
  spring: 2,
  summer: 3,
  fall: 4,
};

function animeProgressRatio(entry: AnimeEntry): number {
  if (entry.episodesTotal && entry.episodesTotal > 0) {
    return entry.episodesWatched / entry.episodesTotal;
  }
  return entry.episodesWatched > 0 ? entry.episodesWatched / 1000 : 0;
}

function animeSeasonValue(entry: AnimeEntry): number {
  const year = entry.seasonYear ?? 0;
  const rank = entry.season ? (SEASON_ORDER[entry.season.toLowerCase()] ?? 0) : 0;
  return year * 10 + rank;
}

function formatCompactUpdated(unixSeconds: number): string {
  if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) return "—";
  const date = new Date(unixSeconds * 1000);
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function AnimeCompactTable({
  entries,
  showStatusBadge = true,
}: AnimeCompactTableProps) {
  const setSelectedAnimeId = useAppStore((s) => s.setSelectedAnimeId);
  const updateAnimeProgress = useAppStore((s) => s.updateAnimeProgress);
  const openTorrentsSearch = useAppStore((s) => s.openTorrentsSearch);
  const addToast = useAppStore((s) => s.addToast);

  const [busyId, setBusyId] = useState<number | null>(null);
  const [sortCol, setSortCol] = useState<AnimeTableSortColumn | null>(null);
  const [sortDir, setSortDir] = useState<SortDirection>("desc");
  const [contextMenu, setContextMenu] = useState<{
    entry: AnimeEntry;
    x: number;
    y: number;
  } | null>(null);

  const handleHeaderSort = (col: AnimeTableSortColumn) => {
    if (sortCol === col) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(col);
      setSortDir(col === "title" ? "asc" : "desc");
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
        case "season":
          cmp = animeSeasonValue(a) - animeSeasonValue(b);
          break;
        case "progress":
          cmp =
            animeProgressRatio(a) - animeProgressRatio(b) ||
            a.episodesWatched - b.episodesWatched;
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

  const handleIncrement = async (entry: AnimeEntry) => {
    if (busyId !== null) return;
    if (entry.episodesTotal !== null && entry.episodesWatched >= entry.episodesTotal) {
      return;
    }
    setBusyId(entry.id);
    try {
      await updateAnimeProgress(entry.id, {
        episodesWatched: entry.episodesWatched + 1,
      });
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

  const handlePlayNext = async (entry: AnimeEntry, nextEp: number) => {
    if (busyId !== null) return;
    setBusyId(entry.id);
    try {
      const detail = await tauriApi.getAnimeDetail(entry.id);
      const match = detail.localFiles.find((f) => f.episodeNumber === nextEp);
      if (!match) {
        openTorrentsSearch(formatEpisodeNyaaQuery(entry.title, nextEp));
        return;
      }
      await tauriApi.playLocalEpisode(match.filePath);
    } catch (err) {
      addToast({
        title: `Failed to launch Ep ${nextEp}`,
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setBusyId(null);
    }
  };

  const renderSortButton = (
    col: AnimeTableSortColumn,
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
        data-testid="anime-compact-table"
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
                  sortCol === "season"
                    ? sortDir === "asc"
                      ? "ascending"
                      : "descending"
                    : "none"
                }
                className="w-28 px-3 py-2.5"
              >
                {renderSortButton("season", "Season")}
              </th>
              <th
                aria-sort={
                  sortCol === "progress"
                    ? sortDir === "asc"
                      ? "ascending"
                      : "descending"
                    : "none"
                }
                className="w-36 px-3 py-2.5"
              >
                {renderSortButton("progress", "Progress")}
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
              const seasonLabel = formatSeasonLabel(entry.season, entry.seasonYear);
              const remainingHint = formatRemainingWatchTime(
                entry.episodesWatched,
                entry.episodesTotal,
              );
              const nextEp = entry.episodesWatched + 1;
              const hasNextLocal = entry.localEpisodes.includes(nextEp);
              const canIncrement =
                entry.episodesTotal === null || entry.episodesWatched < entry.episodesTotal;
              const isBusy = busyId === entry.id;
              const rewatchBadgeLabel = formatRewatchBadgeLabel(entry);
              const ptwPremiereBadge = getPtwPremiereCountdownBadge(entry);

              return (
                <tr
                  key={entry.id}
                  data-testid="anime-table-row"
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContextMenu({ entry, x: e.clientX, y: e.clientY });
                  }}
                  className="transition-colors duration-100 hover:bg-[#182630]/75"
                >
                  <td className="max-w-[340px] px-3.5 py-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedAnimeId(entry.id)}
                        className="block min-w-0 truncate text-left font-display text-[13px] font-medium text-[#EDF4F7] transition-colors duration-150 hover:text-[#67D0E4]"
                        title={entry.title}
                      >
                        {entry.title}
                      </button>
                      {rewatchBadgeLabel && (
                        <span
                          data-testid="rewatch-badge"
                          className="mineral-clasp inline-flex shrink-0 items-center gap-1 border border-[#7289DA]/50 bg-[#1F2849] px-1.5 py-0.5 font-mono text-[10px] font-semibold whitespace-nowrap text-[#B7C7FA]"
                        >
                          <RotateCcw strokeWidth={1.75} className="h-2.5 w-2.5" />
                          {rewatchBadgeLabel}
                        </span>
                      )}
                      {ptwPremiereBadge && (
                        <span
                          data-testid="ptw-premiere-badge"
                          className="mineral-clasp inline-flex shrink-0 items-center gap-1 border border-[#D9A14A]/50 bg-[#362814] px-1.5 py-0.5 font-mono text-[10px] font-semibold whitespace-nowrap tabular-nums text-[#F2CA78]"
                        >
                          <CalendarClock strokeWidth={1.5} className="h-2.5 w-2.5" />
                          {ptwPremiereBadge}
                        </span>
                      )}
                    </div>
                  </td>
                  {showStatusBadge && (
                    <td className="px-3 py-2">
                      <span
                        className={`mineral-clasp inline-flex items-center border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${STATUS_BADGE_CLASSES[entry.status]}`}
                      >
                        {ANIME_STATUS_LABELS[entry.status]}
                      </span>
                    </td>
                  )}
                  <td className="px-3 py-2 font-mono text-[11px] text-[#8EA6B5] whitespace-nowrap">
                    {seasonLabel ?? "—"}
                  </td>
                  <td
                    className="px-3 py-2 font-mono text-xs tabular-nums text-[#EDF4F7] whitespace-nowrap"
                    title={remainingHint ?? undefined}
                  >
                    <span>
                      {entry.episodesWatched} / {entry.episodesTotal ?? "?"}
                    </span>
                    {remainingHint && (
                      <span className="ml-2 text-[11px] text-[#758D9D]">
                        {remainingHint}
                      </span>
                    )}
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
                          onClick={() => void handleIncrement(entry)}
                          aria-label={`Increment episode for ${entry.title}`}
                          title={`Increase episode for ${entry.title}`}
                          className="gem-btn gem-btn-beryl gem-btn-sm h-7 px-2 font-mono text-[11px]"
                        >
                          <Plus strokeWidth={2} className="h-3 w-3" />
                          <span>1</span>
                        </button>
                      )}
                      {hasNextLocal ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handlePlayNext(entry, nextEp)}
                          aria-label={`Play episode ${nextEp} of ${entry.title}`}
                          title={`Play Ep ${nextEp}`}
                          className="gem-btn gem-btn-sapphire gem-btn-sm h-7 w-7"
                        >
                          <Play strokeWidth={1.75} className="h-3 w-3" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            openTorrentsSearch(
                              canIncrement
                                ? formatEpisodeNyaaQuery(entry.title, nextEp)
                                : entry.title,
                            )
                          }
                          aria-label={`Search ${entry.title} on Nyaa`}
                          title={
                            canIncrement
                              ? `Grab Ep ${nextEp} on Nyaa`
                              : `Search "${entry.title}" on Nyaa`
                          }
                          className="gem-btn gem-btn-sm h-7 w-7"
                        >
                          <Download strokeWidth={1.5} className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {contextMenu && (
        <AnimeContextMenu
          entry={contextMenu.entry}
          x={contextMenu.x}
          y={contextMenu.y}
          onClose={() => setContextMenu(null)}
        />
      )}
    </>
  );
}
