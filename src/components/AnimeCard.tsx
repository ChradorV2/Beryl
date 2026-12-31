import { useMemo, useRef, useState } from "react";
import { AlertTriangle, CalendarClock, Download, HardDrive, Play, RotateCcw } from "lucide-react";
import {
  STATUS_BADGE_CLASSES,
  estimateAiringFinale,
  findLocalEpisodeGaps,
  formatEpisodeNyaaQuery,
  formatFinaleCountdown,
  formatRemainingWatchTime,
  formatRewatchBadgeLabel,
  formatScore,
  formatSeasonLabel,
  getLocalBroadcastSchedule,
  getNextPlayableEpisode,
  getPtwCountdownBadge,
  getPtwPremiereCountdownBadge,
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
  const isDropHoveredGlobal = useAppStore((s) => s.hoveredDropAnimeId === entry.id);
  const assignAnimeFolderFromDrop = useAppStore((s) => s.assignAnimeFolderFromDrop);

  const [isUpdating, setIsUpdating] = useState(false);
  const [isLaunching, setIsLaunching] = useState(false);
  const [isLocalDragOver, setIsLocalDragOver] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [isEditingEp, setIsEditingEp] = useState(false);
  const [epDraft, setEpDraft] = useState("");
  const epInputRef = useRef<HTMLInputElement | null>(null);

  const hasTotalCap = entry.episodesTotal !== null && entry.episodesTotal > 0;
  const isAtMax = hasTotalCap && entry.episodesWatched >= (entry.episodesTotal ?? 0);
  const nextLocalEp = getNextPlayableEpisode(entry);
  const grabEpisodeNumber =
    nextLocalEp === null &&
    !isAtMax &&
    entry.status !== "completed" &&
    entry.status !== "dropped"
      ? entry.episodesWatched + 1
      : null;
  const missingEpisodes = useMemo(
    () => findLocalEpisodeGaps(entry.localEpisodes),
    [entry.localEpisodes],
  );
  const firstMissingEp = missingEpisodes.length > 0 ? missingEpisodes[0] : null;
  const seasonLabel = formatSeasonLabel(entry.season, entry.seasonYear);
  const airingFinale = estimateAiringFinale(entry);
  const ptwCountdownBadge = getPtwCountdownBadge(entry);
  const ptwPremiereBadge = getPtwPremiereCountdownBadge(entry);
  const rewatchBadgeLabel = formatRewatchBadgeLabel(entry);
  const broadcastSchedule =
    entry.status === "watching" ? getLocalBroadcastSchedule(entry) : null;
  const broadcastBadgeTone = broadcastSchedule?.isToday
    ? "border-[#4CC38A]/50 bg-[#14392C] text-[#7BE8B4]"
    : broadcastSchedule?.isTomorrow
      ? "border-[#38A3B8]/45 bg-[#143641] text-[#8CE6F7]"
      : "border-[#76C6D8]/25 bg-[#132029] text-[#9BB0BE]";
  const airingLine1 =
    airingFinale && airingFinale.episodesReleased !== null
      ? `Episode ${airingFinale.episodesReleased}${entry.episodesTotal ? `/${entry.episodesTotal}` : ""} aired`
      : null;
  const airingWeeksLabel = airingFinale
    ? formatFinaleCountdown(airingFinale, "long")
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
    openTorrentsSearch(entry.title);
  };

  const handleGrabEpisode = (episode: number) => {
    openTorrentsSearch(formatEpisodeNyaaQuery(entry.title, episode));
  };

  const startEditingEpisode = () => {
    if (isUpdating) return;
    setEpDraft(String(entry.episodesWatched));
    setIsEditingEp(true);
    window.setTimeout(() => {
      epInputRef.current?.focus();
      epInputRef.current?.select();
    }, 0);
  };

  const commitEpisodeJump = async () => {
    setIsEditingEp(false);
    const trimmed = epDraft.trim();
    if (!trimmed) return;
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.max(
      0,
      hasTotalCap && entry.episodesTotal ? Math.min(parsed, entry.episodesTotal) : parsed,
    );
    if (clamped === entry.episodesWatched || isUpdating) return;

    setIsUpdating(true);
    try {
      await updateAnimeProgress(entry.id, { episodesWatched: clamped });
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

  const remainingWatchHint = formatRemainingWatchTime(
    entry.episodesWatched,
    entry.episodesTotal,
  );
  const episodeJumpTitle = remainingWatchHint
    ? `Click to jump to an episode · ${remainingWatchHint}`
    : "Click to jump to an episode";

  const progressControl = isEditingEp ? (
    <span className="inline-flex shrink-0 items-center gap-1 font-mono text-xs tabular-nums text-[#EDF4F7]">
      <input
        ref={epInputRef}
        type="number"
        min={0}
        max={hasTotalCap && entry.episodesTotal ? entry.episodesTotal : undefined}
        value={epDraft}
        onChange={(e) => setEpDraft(e.target.value)}
        onBlur={() => void commitEpisodeJump()}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void commitEpisodeJump();
          } else if (e.key === "Escape") {
            e.preventDefault();
            setIsEditingEp(false);
          }
        }}
        aria-label={`Set episode count for ${entry.title}`}
        className="mineral-input h-5 w-12 px-1.5 text-center font-mono text-xs tabular-nums"
      />
      <span className="text-[#758D9D]">/ {entry.episodesTotal ?? "?"}</span>
    </span>
  ) : (
    <button
      type="button"
      onClick={startEditingEpisode}
      aria-label={`Jump to episode for ${entry.title}`}
      title={episodeJumpTitle}
      className="shrink-0 cursor-pointer rounded px-0.5 font-mono text-xs font-medium tabular-nums text-[#EDF4F7] transition-colors duration-150 hover:bg-[#1B2933] hover:text-[#67D0E4]"
    >
      {entry.episodesWatched} / {entry.episodesTotal ?? "?"}
    </button>
  );

  const missingGapChip =
    firstMissingEp !== null ? (
      <button
        type="button"
        onClick={() => handleGrabEpisode(firstMissingEp)}
        data-testid="missing-episode-gap-btn"
        title={`Missing ${missingEpisodes.map((ep) => `Ep ${ep}`).join(", ")} on disk — click to search Nyaa`}
        className="inline-flex shrink-0 items-center gap-1 rounded border border-[#D9A14A]/35 bg-[#362814]/80 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-[#ECC06D] transition-colors duration-150 hover:border-[#ECC06D]/60 hover:bg-[#473419]"
      >
        <AlertTriangle strokeWidth={1.75} className="h-3 w-3 shrink-0" />
        <span>
          {missingEpisodes.length === 1
            ? `Missing Ep ${firstMissingEp}`
            : `Missing Ep ${firstMissingEp} (+${missingEpisodes.length - 1})`}
        </span>
      </button>
    ) : null;

  const malUrl = entry.malId ? `https://myanimelist.net/anime/${entry.malId}` : null;

  const handleOpenMal = () => {
    if (!malUrl) return;
    void tauriApi.openExternalUrl(malUrl).catch(() => {
      window.open(malUrl, "_blank", "noopener,noreferrer");
    });
  };

  const handleContextMenu = (event: React.MouseEvent) => {
    event.preventDefault();
    setContextMenu({ x: event.clientX, y: event.clientY });
  };

  const isDropActive = isDropHoveredGlobal || isLocalDragOver;

  const extractDroppedPath = (event: React.DragEvent): string | null => {
    const file = event.dataTransfer?.files?.[0] as (File & { path?: string }) | undefined;
    if (file?.path && typeof file.path === "string" && file.path.trim()) {
      return file.path;
    }
    const text =
      event.dataTransfer?.getData("text/uri-list") ||
      event.dataTransfer?.getData("text/plain") ||
      "";
    const firstLine = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0 && !line.startsWith("#"));
    return firstLine ?? null;
  };

  const handleDragOver = (event: React.DragEvent) => {
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "link";
    }
    if (!isLocalDragOver) setIsLocalDragOver(true);
  };

  const handleDragLeave = (event: React.DragEvent) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsLocalDragOver(false);
    }
  };

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setIsLocalDragOver(false);
    const droppedPath = extractDroppedPath(event);
    if (droppedPath) {
      void assignAnimeFolderFromDrop(entry.id, droppedPath);
    }
  };

  const listActionControls = (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      <button
        type="button"
        onClick={() => void handleStepEpisode(-1)}
        disabled={isUpdating || entry.episodesWatched <= 0}
        title={`Decrease episode for ${entry.title}`}
        className="gem-btn gem-btn-sapphire gem-btn-sm h-7 shrink-0 px-2 font-mono text-xs tabular-nums"
      >
        -1
      </button>
      <button
        type="button"
        onClick={() => void handleStepEpisode(1)}
        disabled={isUpdating || isAtMax}
        title={`Increase episode for ${entry.title}`}
        className="gem-btn gem-btn-beryl gem-btn-sm h-7 shrink-0 px-2 font-mono text-xs tabular-nums"
      >
        +1
      </button>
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
      {nextLocalEp !== null ? (
        <button
          type="button"
          onClick={() => void handlePlayNextEpisode()}
          disabled={isLaunching}
          title={`Play Episode ${nextLocalEp} from local library`}
          className="gem-btn gem-btn-emerald gem-btn-sm h-7 shrink-0 gap-1.5 whitespace-nowrap px-2.5 text-xs"
        >
          <Play strokeWidth={1.5} className="h-3.5 w-3.5 fill-current" />
          <span>Play Ep {nextLocalEp}</span>
        </button>
      ) : grabEpisodeNumber !== null ? (
        <button
          type="button"
          onClick={() => handleGrabEpisode(grabEpisodeNumber)}
          title={`Search Nyaa for Episode ${grabEpisodeNumber}`}
          className="gem-btn gem-btn-sapphire gem-btn-sm h-7 shrink-0 gap-1.5 whitespace-nowrap px-2.5 text-xs"
        >
          <Download strokeWidth={1.5} className="h-3.5 w-3.5" />
          <span>Grab Ep {grabEpisodeNumber}</span>
        </button>
      ) : null}
      <button
        type="button"
        onClick={handleSearchNyaa}
        aria-label="Search on Nyaa"
        title={`Search "${entry.title}" on Nyaa`}
        className="gem-btn gem-btn-sm h-7 shrink-0 gap-1.5 whitespace-nowrap px-2.5 text-xs"
      >
        <Download strokeWidth={1.5} className="h-3.5 w-3.5" />
        <span>Nyaa</span>
      </button>
    </div>
  );

  const gridActionControls = (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void handleStepEpisode(-1)}
            disabled={isUpdating || entry.episodesWatched <= 0}
            title={`Decrease episode for ${entry.title}`}
            className="gem-btn gem-btn-sapphire gem-btn-sm h-7 shrink-0 px-2 font-mono text-xs tabular-nums"
          >
            -1
          </button>
          <button
            type="button"
            onClick={() => void handleStepEpisode(1)}
            disabled={isUpdating || isAtMax}
            title={`Increase episode for ${entry.title}`}
            className="gem-btn gem-btn-beryl gem-btn-sm h-7 shrink-0 px-2 font-mono text-xs tabular-nums"
          >
            +1
          </button>
        </div>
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
          onClick={handleSearchNyaa}
          aria-label="Search on Nyaa"
          title={`Search "${entry.title}" on Nyaa`}
          className="gem-btn gem-btn-sm h-7 shrink-0 gap-1 whitespace-nowrap px-2 text-xs"
        >
          <Download strokeWidth={1.5} className="h-3.5 w-3.5 shrink-0" />
          <span>Nyaa</span>
        </button>
      </div>
      {nextLocalEp !== null ? (
        <button
          type="button"
          onClick={() => void handlePlayNextEpisode()}
          disabled={isLaunching}
          title={`Play Episode ${nextLocalEp} from local library`}
          className="gem-btn gem-btn-emerald gem-btn-sm h-7 w-full gap-1.5 px-2.5 text-xs"
        >
          <Play strokeWidth={1.5} className="h-3.5 w-3.5 fill-current" />
          <span>Play Ep {nextLocalEp}</span>
        </button>
      ) : grabEpisodeNumber !== null ? (
        <button
          type="button"
          onClick={() => handleGrabEpisode(grabEpisodeNumber)}
          title={`Search Nyaa for Episode ${grabEpisodeNumber}`}
          className="gem-btn gem-btn-sapphire gem-btn-sm h-7 w-full gap-1.5 px-2.5 text-xs"
        >
          <Download strokeWidth={1.5} className="h-3.5 w-3.5" />
          <span>Grab Ep {grabEpisodeNumber}</span>
        </button>
      ) : null}
    </div>
  );

  if (variant === "list") {
    return (
      <>
        <article
          data-anime-drop-id={entry.id}
          onContextMenu={handleContextMenu}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`mineral-slab mineral-slab-interactive group relative flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:gap-4 ${
            isDropActive ? "ring-2 ring-[#67D0E4] bg-[#143641]/40" : ""
          }`}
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
          className="relative h-16 w-11 shrink-0 overflow-hidden rounded border border-[#76C6D8]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#67D0E4]/65"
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
              className="font-display truncate text-left text-[15px] font-semibold text-[#EDF4F7] transition-colors duration-150 hover:text-[#67D0E4]"
            >
              {entry.title}
            </button>
            <span
              className={`mineral-clasp px-2 py-0.5 text-xs font-medium ${STATUS_BADGE_CLASSES[entry.status]}`}
            >
              {ANIME_STATUS_LABELS[entry.status]}
            </span>
            {rewatchBadgeLabel && (
              <span
                data-testid="rewatch-badge"
                className="mineral-clasp inline-flex items-center gap-1 border border-[#7289DA]/50 bg-[#1F2849] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#B7C7FA]"
              >
                <RotateCcw strokeWidth={1.75} className="h-3 w-3" />
                {rewatchBadgeLabel}
              </span>
            )}
            {broadcastSchedule && (
              <span
                data-testid="airing-day-badge"
                className={`mineral-clasp inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums ${broadcastBadgeTone}`}
              >
                <CalendarClock strokeWidth={1.5} className="h-3 w-3" />
                {broadcastSchedule.badgeLabel}
              </span>
            )}
            {ptwCountdownBadge && (
              <span
                data-testid="ptw-countdown-badge"
                className="mineral-clasp border border-[#4CC38A]/45 bg-[#14392C] px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[#7BE8B4]"
              >
                {ptwCountdownBadge}
              </span>
            )}
            {ptwPremiereBadge && (
              <span
                data-testid="ptw-premiere-badge"
                className="mineral-clasp inline-flex items-center gap-1 border border-[#D9A14A]/50 bg-[#362814] px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[#F2CA78]"
              >
                <CalendarClock strokeWidth={1.5} className="h-3 w-3" />
                {ptwPremiereBadge}
              </span>
            )}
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
            {progressControl}
            {missingGapChip}
            {seasonLabel && (
              <span className="hidden text-xs text-[#758D9D] md:inline">{seasonLabel}</span>
            )}
            {airingInlineLabel && (
              <span
                data-testid="airing-finale-chip"
                className="hidden font-mono text-xs tabular-nums text-[#72E3AD] lg:inline"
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
        data-anime-drop-id={entry.id}
        onContextMenu={handleContextMenu}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`mineral-slab mineral-slab-interactive group relative flex flex-col overflow-hidden ${
          isDropActive ? "ring-2 ring-[#67D0E4]" : ""
        }`}
      >
      {isDropActive && (
        <div
          data-testid="anime-drop-overlay"
          className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-[#091922]/80 p-3 text-center backdrop-blur-[1px]"
        >
          <span className="mineral-clasp border border-[#67D0E4]/65 bg-[#12323D] px-3 py-1.5 font-display text-xs font-semibold text-[#A5F0FF]">
            Drop folder to assign
          </span>
        </div>
      )}
      <div className="relative aspect-[2/3] w-full overflow-hidden border-b border-[#76C6D8]/[0.14] bg-[#0A1014]">
        <ReliablePoster
          coverUrl={entry.coverUrl}
          title={entry.title}
          className="h-full w-full"
        />

        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#131E26] to-transparent" />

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
          className="absolute inset-0 z-10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#67D0E4]/75"
        />

        {showStatusBadge ? (
          <span
            className={`mineral-clasp pointer-events-none absolute top-2 left-2 z-20 px-2 py-0.5 text-xs font-medium ${STATUS_BADGE_CLASSES[entry.status]}`}
          >
            {ANIME_STATUS_LABELS[entry.status]}
          </span>
        ) : entry.localEpisodes.length > 0 ? (
          <span className="mineral-clasp pointer-events-none absolute top-2 left-2 z-20 inline-flex items-center gap-1 bg-[#0A1014]/92 px-2 py-0.5 font-mono text-xs tabular-nums text-[#A2B4F2]">
            <HardDrive strokeWidth={1.5} className="h-3.5 w-3.5" />
            {entry.localEpisodes.length}
          </span>
        ) : null}

        {entry.score > 0 && (
          <span
            className={`mineral-clasp pointer-events-none absolute top-2 right-2 z-20 inline-flex items-center gap-1.5 bg-[#0A1014]/92 px-2 py-0.5 font-mono text-[13px] font-semibold tabular-nums ${getScoreColorClass(entry.score)}`}
          >
            <ScoreIcon score={entry.score} className="h-4 w-4" />
            {formatScore(entry.score)}
          </span>
        )}

        {ptwCountdownBadge ? (
          <span
            data-testid="ptw-countdown-badge"
            className="mineral-clasp pointer-events-none absolute bottom-2 left-2 z-20 border border-[#4CC38A]/50 bg-[#0A1014]/92 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[#7BE8B4]"
          >
            {ptwCountdownBadge}
          </span>
        ) : ptwPremiereBadge ? (
          <span
            data-testid="ptw-premiere-badge"
            className="mineral-clasp pointer-events-none absolute bottom-2 left-2 z-20 inline-flex items-center gap-1 border border-[#D9A14A]/55 bg-[#0A1014]/92 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[#F2CA78]"
          >
            <CalendarClock strokeWidth={1.5} className="h-3 w-3" />
            {ptwPremiereBadge}
          </span>
        ) : broadcastSchedule ? (
          <span
            data-testid="airing-day-badge"
            className={`mineral-clasp pointer-events-none absolute bottom-2 left-2 z-20 inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${broadcastBadgeTone}`}
          >
            <CalendarClock strokeWidth={1.5} className="h-3 w-3" />
            {broadcastSchedule.badgeLabel}
          </span>
        ) : null}

        {rewatchBadgeLabel && (
          <span
            data-testid="rewatch-badge"
            className="mineral-clasp pointer-events-none absolute bottom-2 right-2 z-20 inline-flex items-center gap-1 border border-[#7289DA]/55 bg-[#192240]/95 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#C4D2FF]"
          >
            <RotateCcw strokeWidth={1.75} className="h-3 w-3" />
            {rewatchBadgeLabel}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-3 p-3">
        <button
          type="button"
          onClick={() => setSelectedAnimeId(entry.id)}
          className="font-display line-clamp-2 min-h-[2.5rem] text-left text-[15px] font-semibold leading-snug text-[#EDF4F7] transition-colors duration-150 hover:text-[#67D0E4]"
        >
          {entry.title}
        </button>

        <div className="space-y-2">
          <DualProgressBar
            watched={entry.episodesWatched}
            total={entry.episodesTotal}
            localEpisodes={entry.localEpisodes}
          />
          <div className="flex items-center justify-between gap-2 text-xs text-[#758D9D]">
            {progressControl}
            {seasonLabel && <span className="truncate text-xs text-[#758D9D]">{seasonLabel}</span>}
          </div>
          {missingGapChip && <div className="flex items-center">{missingGapChip}</div>}
          {(airingLine1 || airingLine2) && (
            <div
              data-testid="airing-finale-chip"
              className="flex flex-col gap-0.5 font-mono text-[11px] leading-snug tabular-nums text-[#72E3AD]"
            >
              {airingLine1 && <span>{airingLine1}</span>}
              {airingLine2 && <span className="text-[#72E3AD]/85">{airingLine2}</span>}
            </div>
          )}
          {entry.customTags && entry.customTags.length > 0 && (
            <div data-testid="card-custom-tags" className="flex flex-wrap gap-1">
              {entry.customTags.slice(0, 2).map((tag) => (
                <span
                  key={tag}
                  className="mineral-clasp border border-[#38A3B8]/30 bg-[#122731] px-1.5 py-0.5 text-[10px] font-medium text-[#8CE6F7]"
                >
                  {tag}
                </span>
              ))}
              {entry.customTags.length > 2 && (
                <span className="mineral-clasp border border-[#76C6D8]/20 bg-[#111B22] px-1.5 py-0.5 font-mono text-[10px] text-[#758D9D]">
                  +{entry.customTags.length - 2}
                </span>
              )}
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
