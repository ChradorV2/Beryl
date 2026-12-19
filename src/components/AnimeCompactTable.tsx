import { useState } from "react";
import { Download, Play, Plus } from "lucide-react";
import {
  STATUS_BADGE_CLASSES,
  formatEpisodeNyaaQuery,
  formatRemainingWatchTime,
  formatSeasonLabel,
} from "../lib/animeHelpers";
import { tauriApi } from "../lib/tauri";
import { ANIME_STATUS_LABELS, type AnimeEntry } from "../lib/types";
import { useAppStore } from "../store/appStore";
import { ScoreIcon, getScoreColorClass } from "./ScoreIcon";

export interface AnimeCompactTableProps {
  entries: AnimeEntry[];
  showStatusBadge?: boolean;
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

  return (
    <div
      data-testid="anime-compact-table"
      className="mineral-panel overflow-x-auto"
    >
      <table className="w-full min-w-[680px] border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-[#76C6D8]/[0.12] bg-[#0B1217]/75 font-display text-[11px] font-semibold uppercase tracking-[0.04em] text-[#758D9D]">
            <th className="px-3.5 py-2.5">Title</th>
            {showStatusBadge && <th className="w-32 px-3 py-2.5">Status</th>}
            <th className="w-28 px-3 py-2.5">Season</th>
            <th className="w-36 px-3 py-2.5">Progress</th>
            <th className="w-24 px-3 py-2.5 text-right">Score</th>
            <th className="w-36 px-3.5 py-2.5 text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#76C6D8]/[0.08]">
          {entries.map((entry) => {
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

            return (
              <tr
                key={entry.id}
                data-testid="anime-table-row"
                className="transition-colors duration-100 hover:bg-[#182630]/75"
              >
                <td className="max-w-[340px] px-3.5 py-2">
                  <button
                    type="button"
                    onClick={() => setSelectedAnimeId(entry.id)}
                    className="block max-w-full truncate text-left font-display text-[13px] font-medium text-[#EDF4F7] transition-colors duration-150 hover:text-[#67D0E4]"
                    title={entry.title}
                  >
                    {entry.title}
                  </button>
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
  );
}
