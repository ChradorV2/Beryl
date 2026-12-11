import { useState } from "react";
import { Download, HardDrive, Play } from "lucide-react";
import {
  STATUS_BADGE_CLASSES,
  buildNyaaEpisodeQuery,
  estimateAiringFinale,
  formatScore,
  formatSeasonLabel,
  getNextPlayableEpisode,
} from "../lib/animeHelpers";
import { tauriApi } from "../lib/tauri";
import { ANIME_STATUS_LABELS, type AnimeEntry } from "../lib/types";
import { useAppStore } from "../store/appStore";
import { AnimeContextMenu } from "./AnimeContextMenu";
import { DualProgressBar } from "./DualProgressBar";
import { ReliablePoster } from "./ReliablePoster";
import { ScoreIcon, getScoreColorClass } from "./ScoreIcon";

export interface AnimeCardProps {
  entry: AnimeEntry;
  variant?: "grid" | "list";
  showStatusBadge?: boolean;
}

export function AnimeCard({
  entry,
  variant = "grid",
  showStatusBadge = false,
}: AnimeCardProps) {
  const setSelectedAnimeId = useAppStore((s) => s.setSelectedAnimeId);
  const updateAnimeProgress = useAppStore((s) => s.updateAnimeProgress);
  const openTorrentsSearch = useAppStore((s) => s.openTorrentsSearch);
  const addToast = useAppStore((s) => s.addToast);

  const [isUpdating, setIsUpdating] = useState(false);
  const [isLaunching, setIsLaunching] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);

  const hasTotalCap = entry.episodesTotal !== null && entry.episodesTotal > 0;
  const isAtMax = hasTotalCap && entry.episodesWatched >= (entry.episodesTotal ?? 0);
  const nextLocalEp = getNextPlayableEpisode(entry);
  const seasonLabel = formatSeasonLabel(entry.season, entry.seasonYear);
  const airingFinale = estimateAiringFinale(entry);
  const airingLine1 =
    airingFinale && airingFinale.episodesReleased !== null
      ? `Episode ${airingFinale.episodesReleased}${entry.episodesTotal ? `/${entry.episodesTotal}` : ""} aired`
      : null;
  const airingWeeksLabel = airingFinale
    ? airingFinale.weeksRemaining <= 0
      ? "this week"
      : airingFinale.weeksRemaining === 1
        ? "1 week left"
        : `${airingFinale.weeksRemaining} weeks left`
    : null;
  const airingLine2 = airingFinale
    ? `${airingFinale.isEstimated ? "Est. final" : "Final"}, ${airingFinale.formattedShort}${airingWeeksLabel ? `, ${airingWeeksLabel}` : ""}`
    : null;
  const airingInlineLabel = [airingLine1, airingLine2].filter(Boolean).join(" · ") || null;

  const handleStepEpisode = async (delta: number) => {
    if (isUpdating) return;
    const rawNext = Math.max(0, entry.episodesWatched + delta);
    const nextWatched =
      hasTotalCap && entry.episodesTotal ? Math.min(rawNext, entry.episodesTotal) : rawNext;
    if (nextWatched === entry.episodesWatched) return;

    setIsUpdating(true);
    try {
      await updateAnimeProgress(entry.id, { episodesWatched: nextWatched });
    } catch (err) {
      addToast({
        title: "Failed to update progress",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const handlePlayNextEpisode = async () => {
    if (nextLocalEp === null || isLaunching) return;
    setIsLaunching(true);
    try {
      const detail = await tauriApi.getAnimeDetail(entry.id);
      const localFile = detail.localFiles.find((f) => f.episodeNumber === nextLocalEp);
      if (!localFile) {
        addToast({
          title: `Episode ${nextLocalEp} not found on disk`,
          description: "Rescan library folders in Settings to refresh local files",
          variant: "warning",
        });
        return;
      }
      await tauriApi.playLocalEpisode(localFile.filePath);
    } catch (err) {
      addToast({
        title: `Failed to play Episode ${nextLocalEp}`,
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setIsLaunching(false);
    }
  };

  const handleSearchNyaa = () => {
    openTorrentsSearch(buildNyaaEpisodeQuery(entry));
  };

  const malUrl = entry.malId ? `https://myanimelist.net/anime/${entry.malId}` : null;

  const handleOpenMal = () => {
    if (!malUrl) return;
    void tauriApi.openExternalUrl(malUrl).catch(() => {
      window.open(malUrl, "_blank", "noopener,noreferrer");
    });
  };

  const progressText = `${entry.episodesWatched} / ${entry.episodesTotal ?? "?"}`;

  const handleContextMenu = (event: React.MouseEvent) => {
    event.preventDefault();
    setContextMenu({ x: event.clientX, y: event.clientY });
  };

  const listActionControls = (
    <div className="flex flex-nowrap items-center gap-1.5">
      <button
        type="button"
        onClick={() => void handleStepEpisode(-1)}
        disabled={isUpdating || entry.episodesWatched <= 0}
        title={`Decrease episode for ${entry.title}`}
        className="h-7 rounded border border-[#7289DA]/35 bg-[#7289DA]/14 px-2 font-mono text-xs font-medium tabular-nums text-[#94A7EB] transition-[background-color,transform] duration-150 hover:bg-[#7289DA]/24 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
      >
        -1
      </button>
      <button
        type="button"
        onClick={() => void handleStepEpisode(1)}
        disabled={isUpdating || isAtMax}
        title={`Increase episode for ${entry.title}`}
        className="h-7 rounded border border-[#38A3B8]/35 bg-[#38A3B8]/14 px-2 font-mono text-xs font-medium tabular-nums text-[#5CC2D6] transition-[background-color,transform] duration-150 hover:bg-[#38A3B8]/24 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
      >
        +1
      </button>
      {nextLocalEp !== null && (
        <button
          type="button"
          onClick={() => void handlePlayNextEpisode()}
          disabled={isLaunching}
          title={`Play Episode ${nextLocalEp} from local library`}
          className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded border border-[#34B37E]/35 bg-[#34B37E]/14 px-2 text-xs font-medium text-[#4CC38A] transition-[background-color,transform] duration-150 hover:bg-[#34B37E]/24 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Play strokeWidth={1.5} className="h-3.5 w-3.5 fill-current" />
          <span>Play Ep {nextLocalEp}</span>
        </button>
      )}
      <button
        type="button"
        onClick={handleSearchNyaa}
        aria-label="Search on Nyaa"
        title={`Search "${buildNyaaEpisodeQuery(entry)}" on Nyaa`}
        className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded border border-[#EDEDED]/[0.08] bg-[#232325] px-2 text-xs font-medium text-[#A1A1A6] transition-[background-color,color,transform] duration-150 hover:bg-[#2B2B2E] hover:text-[#EDEDED] active:scale-[0.98]"
      >
        <Download strokeWidth={1.5} className="h-3.5 w-3.5" />
        <span>Nyaa</span>
      </button>
    </div>
  );

  const gridActionControls = (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => void handleStepEpisode(-1)}
          disabled={isUpdating || entry.episodesWatched <= 0}
          title={`Decrease episode for ${entry.title}`}
          className="h-7 rounded border border-[#7289DA]/35 bg-[#7289DA]/14 px-2.5 font-mono text-xs font-medium tabular-nums text-[#94A7EB] transition-[background-color,transform] duration-150 hover:bg-[#7289DA]/24 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
        >
          -1
        </button>
        <button
          type="button"
          onClick={() => void handleStepEpisode(1)}
          disabled={isUpdating || isAtMax}
          title={`Increase episode for ${entry.title}`}
          className="h-7 rounded border border-[#38A3B8]/35 bg-[#38A3B8]/14 px-2.5 font-mono text-xs font-medium tabular-nums text-[#5CC2D6] transition-[background-color,transform] duration-150 hover:bg-[#38A3B8]/24 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
        >
          +1
        </button>
        <button
          type="button"
          onClick={handleSearchNyaa}
          aria-label="Search on Nyaa"
          title={`Search "${buildNyaaEpisodeQuery(entry)}" on Nyaa`}
          className="ml-auto inline-flex h-7 items-center gap-1.5 rounded border border-[#EDEDED]/[0.08] bg-[#232325] px-2.5 text-xs font-medium text-[#A1A1A6] transition-[background-color,color,transform] duration-150 hover:bg-[#2B2B2E] hover:text-[#EDEDED] active:scale-[0.98]"
        >
          <Download strokeWidth={1.5} className="h-3.5 w-3.5" />
          <span>Nyaa</span>
        </button>
      </div>
      {nextLocalEp !== null && (
        <button
          type="button"
          onClick={() => void handlePlayNextEpisode()}
          disabled={isLaunching}
          title={`Play Episode ${nextLocalEp} from local library`}
          className="inline-flex h-7 w-full items-center justify-center gap-1.5 rounded border border-[#34B37E]/35 bg-[#34B37E]/14 px-2.5 text-xs font-medium text-[#4CC38A] transition-[background-color,transform] duration-150 hover:bg-[#34B37E]/24 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Play strokeWidth={1.5} className="h-3.5 w-3.5 fill-current" />
          <span>Play Ep {nextLocalEp}</span>
        </button>
      )}
    </div>
  );

  if (variant === "list") {
    return (
      <>
        <article
          onContextMenu={handleContextMenu}
          className="group flex flex-col gap-3 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-3 transition-colors duration-150 hover:border-[#EDEDED]/[0.14] sm:flex-row sm:items-center sm:gap-4"
        >
        <button
          type="button"
          onClick={() => setSelectedAnimeId(entry.id)}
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
          className="relative h-16 w-11 shrink-0 overflow-hidden rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5CC2D6]/60"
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
              onClick={() => setSelectedAnimeId(entry.id)}
              className="truncate text-left text-sm font-medium text-[#EDEDED] transition-colors duration-150 hover:text-[#5CC2D6]"
            >
              {entry.title}
            </button>
            <span
              className={`rounded border px-2 py-0.5 text-xs font-normal ${STATUS_BADGE_CLASSES[entry.status]}`}
            >
              {ANIME_STATUS_LABELS[entry.status]}
            </span>
            {entry.score > 0 && (
              <span
                className={`inline-flex items-center gap-1 font-mono text-[13px] font-semibold tabular-nums ${getScoreColorClass(entry.score)}`}
              >
                <ScoreIcon score={entry.score} className="h-4 w-4" />
                {formatScore(entry.score)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            <DualProgressBar
              watched={entry.episodesWatched}
              total={entry.episodesTotal}
              localEpisodes={entry.localEpisodes}
              className="max-w-xs"
            />
            <span className="shrink-0 font-mono text-xs tabular-nums text-[#EDEDED]">
              {progressText}
            </span>
            {seasonLabel && (
              <span className="hidden text-xs text-[#85858B] md:inline">{seasonLabel}</span>
            )}
            {airingInlineLabel && (
              <span
                data-testid="airing-finale-chip"
                className="hidden font-mono text-xs tabular-nums text-[#4CC38A] lg:inline"
              >
                {airingInlineLabel}
              </span>
            )}
          </div>
        </div>

        <div className="shrink-0">{listActionControls}</div>
      </article>
      {contextMenu && (
        <AnimeContextMenu
          entry={entry}
          x={contextMenu.x}
          y={contextMenu.y}
          onClose={() => setContextMenu(null)}
        />
      )}
      </>
    );
  }

  return (
    <>
      <article
        onContextMenu={handleContextMenu}
        className="group flex flex-col overflow-hidden rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] transition-colors duration-150 hover:border-[#EDEDED]/[0.16]"
      >
      <div className="relative aspect-[2/3] w-full overflow-hidden bg-[#0F0F10]">
        <ReliablePoster
          coverUrl={entry.coverUrl}
          title={entry.title}
          className="h-full w-full"
        />

        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#19191B] to-transparent" />

        <button
          type="button"
          onClick={() => setSelectedAnimeId(entry.id)}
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
          className="absolute inset-0 z-10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#5CC2D6]/70"
        />

        {showStatusBadge ? (
          <span
            className={`pointer-events-none absolute top-2 left-2 z-20 rounded border px-2 py-0.5 text-xs font-normal ${STATUS_BADGE_CLASSES[entry.status]}`}
          >
            {ANIME_STATUS_LABELS[entry.status]}
          </span>
        ) : entry.localEpisodes.length > 0 ? (
          <span className="pointer-events-none absolute top-2 left-2 z-20 inline-flex items-center gap-1 rounded border border-[#7289DA]/35 bg-[#141415]/90 px-2 py-0.5 font-mono text-xs tabular-nums text-[#94A7EB]">
            <HardDrive strokeWidth={1.5} className="h-3.5 w-3.5" />
            {entry.localEpisodes.length}
          </span>
        ) : null}

        {entry.score > 0 && (
          <span
            className={`pointer-events-none absolute top-2 right-2 z-20 inline-flex items-center gap-1.5 rounded border border-[#EDEDED]/[0.14] bg-[#141415]/92 px-2 py-0.5 font-mono text-[13px] font-semibold tabular-nums ${getScoreColorClass(entry.score)}`}
          >
            <ScoreIcon score={entry.score} className="h-4 w-4" />
            {formatScore(entry.score)}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-3 p-3">
        <button
          type="button"
          onClick={() => setSelectedAnimeId(entry.id)}
          className="line-clamp-2 min-h-[2.5rem] text-left text-sm font-medium leading-snug text-[#EDEDED] transition-colors duration-150 hover:text-[#5CC2D6]"
        >
          {entry.title}
        </button>

        <div className="space-y-2">
          <DualProgressBar
            watched={entry.episodesWatched}
            total={entry.episodesTotal}
            localEpisodes={entry.localEpisodes}
          />
          <div className="flex items-center justify-between text-xs text-[#85858B]">
            <span className="font-mono font-medium tabular-nums text-[#EDEDED]">
              {progressText}
            </span>
            {seasonLabel && <span className="truncate text-xs text-[#85858B]">{seasonLabel}</span>}
          </div>
          {(airingLine1 || airingLine2) && (
            <div
              data-testid="airing-finale-chip"
              className="flex flex-col gap-0.5 font-mono text-[11px] leading-snug tabular-nums text-[#4CC38A]"
            >
              {airingLine1 && <span>{airingLine1}</span>}
              {airingLine2 && <span className="text-[#4CC38A]/85">{airingLine2}</span>}
            </div>
          )}
        </div>

        <div className="mt-auto pt-1">{gridActionControls}</div>
      </div>
    </article>
    {contextMenu && (
      <AnimeContextMenu
        entry={entry}
        x={contextMenu.x}
        y={contextMenu.y}
        onClose={() => setContextMenu(null)}
      />
    )}
    </>
  );
}
