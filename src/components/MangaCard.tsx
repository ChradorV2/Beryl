import { useState } from "react";
import { BookOpen, Download, Plus } from "lucide-react";
import { formatScore } from "../lib/animeHelpers";
import {
  MANGA_STATUS_BADGE_CLASSES,
  PUBLISHING_BADGE_CLASSES,
  formatMediaType,
} from "../lib/mangaHelpers";
import { tauriApi } from "../lib/tauri";
import {
  MANGA_STATUS_LABELS,
  PUBLISHING_STATUS_LABELS,
  type MangaEntry,
} from "../lib/types";
import { useAppStore } from "../store/appStore";
import { ReliablePoster } from "./ReliablePoster";
import { ScoreIcon, getScoreColorClass } from "./ScoreIcon";

export interface MangaCardProps {
  entry: MangaEntry;
  variant?: "grid" | "list";
}

export function MangaCard({ entry, variant = "grid" }: MangaCardProps) {
  const updateMangaProgress = useAppStore((s) => s.updateMangaProgress);
  const setSelectedMangaId = useAppStore((s) => s.setSelectedMangaId);
  const openTorrentsSearch = useAppStore((s) => s.openTorrentsSearch);
  const addToast = useAppStore((s) => s.addToast);

  const [isUpdating, setIsUpdating] = useState(false);

  const canIncrementChapter =
    entry.chaptersTotal === null ||
    entry.chaptersTotal === 0 ||
    entry.chaptersRead < entry.chaptersTotal;
  const canIncrementVolume =
    entry.volumesTotal === null ||
    entry.volumesTotal === 0 ||
    entry.volumesRead < entry.volumesTotal;

  const progressPct =
    entry.chaptersTotal && entry.chaptersTotal > 0
      ? Math.min(100, Math.round((entry.chaptersRead / entry.chaptersTotal) * 100))
      : entry.chaptersRead > 0
        ? 100
        : 0;

  const mediaTypeLabel = formatMediaType(entry.mediaType);
  const malUrl = entry.malId ? `https://myanimelist.net/manga/${entry.malId}` : null;
  const readUrl = entry.readUrl?.trim() || null;

  const handleOpenMal = () => {
    if (!malUrl) return;
    void tauriApi.openExternalUrl(malUrl).catch(() => {
      window.open(malUrl, "_blank", "noopener,noreferrer");
    });
  };

  const handleOpenReader = () => {
    if (!readUrl) return;
    void tauriApi.openExternalUrl(readUrl).catch(() => {
      window.open(readUrl, "_blank", "noopener,noreferrer");
    });
  };

  const handleSearchNyaa = () => {
    openTorrentsSearch(entry.title, "3_1");
  };

  const handleIncrementChapter = async () => {
    if (isUpdating || !canIncrementChapter) return;
    setIsUpdating(true);
    try {
      await updateMangaProgress(entry.id, {
        chaptersRead: entry.chaptersRead + 1,
      });
    } catch (err) {
      addToast({
        title: "Failed to update chapter",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const handleIncrementVolume = async () => {
    if (isUpdating || !canIncrementVolume) return;
    setIsUpdating(true);
    try {
      await updateMangaProgress(entry.id, {
        volumesRead: entry.volumesRead + 1,
      });
    } catch (err) {
      addToast({
        title: "Failed to update volume",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setIsUpdating(false);
    }
  };

  if (variant === "list") {
    return (
      <article className="mineral-slab mineral-slab-interactive group flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:gap-4">
        <button
          type="button"
          onClick={() => setSelectedMangaId(entry.id)}
          onMouseDown={(e) => {
            if (e.button === 1 && malUrl) e.preventDefault();
          }}
          onAuxClick={(e) => {
            if (e.button === 1 && malUrl) {
              e.preventDefault();
              handleOpenMal();
            }
          }}
          aria-label={`Open ${entry.title} details`}
          title={
            malUrl
              ? "Click for details · Middle-click to open on MyAnimeList"
              : `Open ${entry.title} details`
          }
          className="h-20 w-14 shrink-0 overflow-hidden rounded border border-[#76C6D8]/20 bg-[#0A1014] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#67D0E4]/70"
        >
          <ReliablePoster
            coverUrl={entry.coverUrl}
            title={entry.title}
            className="h-full w-full"
          />
        </button>

        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedMangaId(entry.id)}
              className="font-display truncate text-left text-[15px] font-semibold text-[#EDF4F7] transition-colors duration-150 hover:text-[#67D0E4]"
            >
              {entry.title}
            </button>
            <span
              className={`mineral-clasp border px-2 py-0.5 text-xs font-medium ${MANGA_STATUS_BADGE_CLASSES[entry.status]}`}
            >
              {MANGA_STATUS_LABELS[entry.status]}
            </span>
            {entry.publishingStatus && (
              <span
                className={`mineral-clasp border px-2 py-0.5 text-xs font-medium ${PUBLISHING_BADGE_CLASSES[entry.publishingStatus]}`}
              >
                {PUBLISHING_STATUS_LABELS[entry.publishingStatus]}
              </span>
            )}
            {mediaTypeLabel && (
              <span className="text-xs text-[#758D9D]">{mediaTypeLabel}</span>
            )}
          </div>

          <div className="h-1.5 w-full overflow-hidden rounded-xs border border-[#76C6D8]/14 bg-[#0B1217]">
            <div
              className="h-full bg-gradient-to-r from-[#2D889C] to-[#5CC2D6] transition-[width] duration-150"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs tabular-nums text-[#9BB0BE]">
            <span>
              Ch {entry.chaptersRead} / {entry.chaptersTotal ?? "?"}
            </span>
            <span className="text-[#A2B4F2]">
              Vol {entry.volumesRead} / {entry.volumesTotal ?? "?"}
            </span>
            {entry.score > 0 && (
              <span
                className={`inline-flex items-center gap-1 font-mono text-[13px] font-semibold ${getScoreColorClass(entry.score)}`}
              >
                <ScoreIcon score={entry.score} className="h-4 w-4" />
                {formatScore(entry.score)}
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          {entry.meanScore != null && entry.meanScore > 0 && (
            <span
              data-testid="card-mean-score"
              title={`MAL score: ${entry.meanScore.toFixed(2)}`}
              className={`inline-flex shrink-0 items-center gap-1 px-1 font-mono text-xs font-semibold tabular-nums ${getScoreColorClass(entry.meanScore, 2)}`}
            >
              <ScoreIcon score={entry.meanScore} decimals={2} className="h-3.5 w-3.5 shrink-0" />
              <span>{entry.meanScore.toFixed(2)}</span>
            </span>
          )}
          <button
            type="button"
            disabled={isUpdating || !canIncrementChapter}
            onClick={() => void handleIncrementChapter()}
            aria-label={`Increment chapter for ${entry.title}`}
            className="gem-btn gem-btn-beryl gem-btn-sm h-8 shrink-0 gap-1 whitespace-nowrap px-2.5 font-mono text-xs"
          >
            <Plus strokeWidth={1.5} className="h-3.5 w-3.5" />
            <span>1 ch</span>
          </button>
          <button
            type="button"
            disabled={isUpdating || !canIncrementVolume}
            onClick={() => void handleIncrementVolume()}
            aria-label={`Increment volume for ${entry.title}`}
            className="gem-btn gem-btn-amber gem-btn-sm h-8 shrink-0 gap-1 whitespace-nowrap px-2.5 font-mono text-xs"
          >
            <Plus strokeWidth={1.5} className="h-3.5 w-3.5" />
            <span>1 vol</span>
          </button>
          {readUrl && (
            <button
              type="button"
              onClick={handleOpenReader}
              aria-label={`Read ${entry.title}`}
              title={`Open reader link for ${entry.title}`}
              className="gem-btn gem-btn-emerald gem-btn-sm h-8 shrink-0 gap-1.5 whitespace-nowrap px-2.5 text-xs"
            >
              <BookOpen strokeWidth={1.5} className="h-3.5 w-3.5" />
              <span>Read</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleSearchNyaa}
            aria-label="Search manga on Nyaa"
            title={`Search "${entry.title}" on Nyaa (Literature/Manga)`}
            className="gem-btn gem-btn-sm h-8 shrink-0 gap-1.5 whitespace-nowrap px-2.5 text-xs"
          >
            <Download strokeWidth={1.5} className="h-3.5 w-3.5" />
            <span>Nyaa</span>
          </button>
        </div>
      </article>
    );
  }

  return (
    <article className="mineral-slab mineral-slab-interactive group flex flex-col overflow-hidden">
      <div className="relative aspect-[2/3] w-full overflow-hidden border-b border-[#76C6D8]/[0.14] bg-[#0A1014]">
        <ReliablePoster
          coverUrl={entry.coverUrl}
          title={entry.title}
          className="h-full w-full"
        />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#131E26] to-transparent" />

        <button
          type="button"
          onClick={() => setSelectedMangaId(entry.id)}
          onMouseDown={(e) => {
            if (e.button === 1 && malUrl) e.preventDefault();
          }}
          onAuxClick={(e) => {
            if (e.button === 1 && malUrl) {
              e.preventDefault();
              handleOpenMal();
            }
          }}
          aria-label={`Open ${entry.title} details`}
          title={
            malUrl
              ? "Click for details · Middle-click to open on MyAnimeList"
              : `Open ${entry.title} details`
          }
          className="absolute inset-0 z-10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#67D0E4]/75"
        />

        {entry.publishingStatus === "currentlyPublishing" && (
          <span
            className={`mineral-clasp pointer-events-none absolute top-2 left-2 z-20 border px-2 py-0.5 text-xs font-medium ${PUBLISHING_BADGE_CLASSES.currentlyPublishing}`}
          >
            Publishing
          </span>
        )}

        {entry.score > 0 && (
          <span
            className={`mineral-clasp pointer-events-none absolute top-2 right-2 z-20 inline-flex items-center gap-1.5 border border-[#76C6D8]/28 bg-[#0A1014]/92 px-2 py-0.5 font-mono text-[13px] font-semibold tabular-nums ${getScoreColorClass(entry.score)}`}
          >
            <ScoreIcon score={entry.score} className="h-4 w-4" />
            {formatScore(entry.score)}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-3 p-3">
        <div>
          <button
            type="button"
            onClick={() => setSelectedMangaId(entry.id)}
            className="font-display line-clamp-2 min-h-[2.5rem] text-left text-[15px] font-semibold leading-snug text-[#EDF4F7] transition-colors duration-150 hover:text-[#67D0E4]"
          >
            {entry.title}
          </button>
          <p className="mt-0.5 min-h-[1rem] text-xs text-[#758D9D]">
            {mediaTypeLabel ?? "\u00A0"}
          </p>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between font-mono text-xs tabular-nums">
            <span className="text-[#EDF4F7]">
              Ch {entry.chaptersRead} / {entry.chaptersTotal ?? "?"}
            </span>
            <span className="text-[#A2B4F2]">
              Vol {entry.volumesRead} / {entry.volumesTotal ?? "?"}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-xs border border-[#76C6D8]/14 bg-[#0B1217]">
            <div
              className="h-full bg-gradient-to-r from-[#2D889C] to-[#5CC2D6] transition-[width] duration-150"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        <div className="mt-auto flex flex-col gap-1.5 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <button
              type="button"
              disabled={isUpdating || !canIncrementChapter}
              onClick={() => void handleIncrementChapter()}
              aria-label={`Increment chapter for ${entry.title}`}
              className={`gem-btn gem-btn-beryl gem-btn-sm h-8 gap-1 whitespace-nowrap px-2 font-mono text-xs ${
                entry.meanScore != null && entry.meanScore > 0 ? "shrink-0" : "min-w-fit flex-1"
              }`}
            >
              <Plus strokeWidth={1.5} className="h-3.5 w-3.5 shrink-0" />
              <span>1 ch</span>
            </button>
            {entry.meanScore != null && entry.meanScore > 0 && (
              <span
                data-testid="card-mean-score"
                title={`MAL score: ${entry.meanScore.toFixed(2)}`}
                className={`inline-flex shrink-0 items-center gap-1 font-mono text-xs font-semibold tabular-nums ${getScoreColorClass(entry.meanScore, 2)}`}
              >
                <ScoreIcon score={entry.meanScore} decimals={2} className="h-3.5 w-3.5 shrink-0" />
                <span>{entry.meanScore.toFixed(2)}</span>
              </span>
            )}
            <button
              type="button"
              disabled={isUpdating || !canIncrementVolume}
              onClick={() => void handleIncrementVolume()}
              aria-label={`Increment volume for ${entry.title}`}
              className={`gem-btn gem-btn-amber gem-btn-sm h-8 gap-1 whitespace-nowrap px-2 font-mono text-xs ${
                entry.meanScore != null && entry.meanScore > 0 ? "shrink-0" : "min-w-fit flex-1"
              }`}
            >
              <Plus strokeWidth={1.5} className="h-3.5 w-3.5 shrink-0" />
              <span>1 vol</span>
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            {readUrl && (
              <button
                type="button"
                onClick={handleOpenReader}
                aria-label={`Read ${entry.title}`}
                title={`Open reader link for ${entry.title}`}
                className="gem-btn gem-btn-emerald gem-btn-sm h-7 flex-1 gap-1.5 px-2.5 text-xs"
              >
                <BookOpen strokeWidth={1.5} className="h-3.5 w-3.5 shrink-0" />
                <span>Read</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleSearchNyaa}
              aria-label="Search manga on Nyaa"
              title={`Search "${entry.title}" on Nyaa (Literature/Manga)`}
              className={`gem-btn gem-btn-sm h-7 gap-1.5 px-2.5 text-xs ${
                readUrl ? "shrink-0" : "w-full"
              }`}
            >
              <Download strokeWidth={1.5} className="h-3.5 w-3.5 shrink-0" />
              <span>Nyaa</span>
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
