import { useRef, useState } from "react";
import { BookOpen, Download, Minus, Plus } from "lucide-react";
import { formatScore } from "../lib/animeHelpers";
import {
  MANGA_STATUS_BADGE_CLASSES,
  PUBLISHING_BADGE_CLASSES,
  formatMediaType,
  formatRemainingChapters,
} from "../lib/mangaHelpers";
import { tauriApi } from "../lib/tauri";
import {
  MANGA_STATUS_LABELS,
  PUBLISHING_STATUS_LABELS,
  type MangaEntry,
} from "../lib/types";
import { useAppStore } from "../store/appStore";
import { MangaContextMenu } from "./MangaContextMenu";
import { ReliablePoster } from "./ReliablePoster";
import { ScoreIcon, getScoreColorClass } from "./ScoreIcon";

export interface MangaCardProps {
  entry: MangaEntry;
  variant?: "grid" | "list";
  showStatusBadge?: boolean;
}

export function MangaCard({
  entry,
  variant = "grid",
  showStatusBadge = false,
}: MangaCardProps) {
  const updateMangaProgress = useAppStore((s) => s.updateMangaProgress);
  const setSelectedMangaId = useAppStore((s) => s.setSelectedMangaId);
  const openTorrentsSearch = useAppStore((s) => s.openTorrentsSearch);
  const addToast = useAppStore((s) => s.addToast);

  const [isUpdating, setIsUpdating] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [editingField, setEditingField] = useState<"chapter" | "volume" | null>(null);
  const [fieldDraft, setFieldDraft] = useState("");
  const fieldInputRef = useRef<HTMLInputElement | null>(null);

  const hasChapterCap = entry.chaptersTotal !== null && entry.chaptersTotal > 0;
  const hasVolumeCap = entry.volumesTotal !== null && entry.volumesTotal > 0;
  const canIncrementChapter =
    !hasChapterCap || entry.chaptersRead < (entry.chaptersTotal ?? 0);
  const canIncrementVolume =
    !hasVolumeCap || entry.volumesRead < (entry.volumesTotal ?? 0);

  const progressPct =
    entry.chaptersTotal && entry.chaptersTotal > 0
      ? Math.min(100, Math.round((entry.chaptersRead / entry.chaptersTotal) * 100))
      : entry.chaptersRead > 0
        ? 100
        : 0;

  const mediaTypeLabel = formatMediaType(entry.mediaType);
  const remainingChaptersHint = formatRemainingChapters(entry.chaptersRead, entry.chaptersTotal);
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

  const handleContextMenu = (event: React.MouseEvent) => {
    event.preventDefault();
    setContextMenu({ x: event.clientX, y: event.clientY });
  };

  const handleStepChapter = async (delta: number) => {
    if (isUpdating) return;
    const rawNext = Math.max(0, entry.chaptersRead + delta);
    const nextRead =
      hasChapterCap && entry.chaptersTotal ? Math.min(rawNext, entry.chaptersTotal) : rawNext;
    if (nextRead === entry.chaptersRead) return;
    setIsUpdating(true);
    try {
      await updateMangaProgress(entry.id, { chaptersRead: nextRead });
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

  const handleStepVolume = async (delta: number) => {
    if (isUpdating) return;
    const rawNext = Math.max(0, entry.volumesRead + delta);
    const nextRead =
      hasVolumeCap && entry.volumesTotal ? Math.min(rawNext, entry.volumesTotal) : rawNext;
    if (nextRead === entry.volumesRead) return;
    setIsUpdating(true);
    try {
      await updateMangaProgress(entry.id, { volumesRead: nextRead });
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

  const startEditingField = (field: "chapter" | "volume") => {
    if (isUpdating) return;
    setFieldDraft(String(field === "chapter" ? entry.chaptersRead : entry.volumesRead));
    setEditingField(field);
    window.setTimeout(() => {
      fieldInputRef.current?.focus();
      fieldInputRef.current?.select();
    }, 0);
  };

  const commitFieldJump = async () => {
    const field = editingField;
    setEditingField(null);
    if (!field) return;
    const trimmed = fieldDraft.trim();
    if (!trimmed) return;
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(parsed) || isUpdating) return;

    if (field === "chapter") {
      const clamped = Math.max(
        0,
        hasChapterCap && entry.chaptersTotal ? Math.min(parsed, entry.chaptersTotal) : parsed,
      );
      if (clamped === entry.chaptersRead) return;
      setIsUpdating(true);
      try {
        await updateMangaProgress(entry.id, { chaptersRead: clamped });
      } catch (err) {
        addToast({
          title: "Failed to update chapter",
          description: err instanceof Error ? err.message : String(err),
          variant: "error",
        });
      } finally {
        setIsUpdating(false);
      }
      return;
    }

    const clamped = Math.max(
      0,
      hasVolumeCap && entry.volumesTotal ? Math.min(parsed, entry.volumesTotal) : parsed,
    );
    if (clamped === entry.volumesRead) return;
    setIsUpdating(true);
    try {
      await updateMangaProgress(entry.id, { volumesRead: clamped });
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

  const chapterProgressControl =
    editingField === "chapter" ? (
      <span className="inline-flex shrink-0 items-center gap-1 font-mono text-xs tabular-nums text-[#EDF4F7]">
        <span>Ch</span>
        <input
          ref={fieldInputRef}
          type="number"
          min={0}
          max={hasChapterCap && entry.chaptersTotal ? entry.chaptersTotal : undefined}
          value={fieldDraft}
          onChange={(e) => setFieldDraft(e.target.value)}
          onBlur={() => void commitFieldJump()}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void commitFieldJump();
            } else if (e.key === "Escape") {
              e.preventDefault();
              setEditingField(null);
            }
          }}
          aria-label={`Set chapter count for ${entry.title}`}
          className="mineral-input h-5 w-12 px-1.5 text-center font-mono text-xs tabular-nums"
        />
        <span className="text-[#758D9D]">/ {entry.chaptersTotal ?? "?"}</span>
      </span>
    ) : (
      <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1">
        <button
          type="button"
          onClick={() => startEditingField("chapter")}
          aria-label={`Jump to chapter for ${entry.title}`}
          title="Click to jump to a chapter"
          className="shrink-0 cursor-pointer rounded px-0.5 font-mono text-xs font-medium tabular-nums text-[#EDF4F7] transition-colors duration-150 hover:bg-[#1B2933] hover:text-[#67D0E4]"
        >
          Ch {entry.chaptersRead} / {entry.chaptersTotal ?? "?"}
        </button>
        {remainingChaptersHint && (
          <span
            data-testid="remaining-chapters-hint"
            className="shrink-0 font-mono text-[11px] tabular-nums text-[#758D9D]"
          >
            - {remainingChaptersHint}
          </span>
        )}
      </span>
    );

  const volumeProgressControl =
    editingField === "volume" ? (
      <span className="inline-flex shrink-0 items-center gap-1 font-mono text-xs tabular-nums text-[#A2B4F2]">
        <span>Vol</span>
        <input
          ref={fieldInputRef}
          type="number"
          min={0}
          max={hasVolumeCap && entry.volumesTotal ? entry.volumesTotal : undefined}
          value={fieldDraft}
          onChange={(e) => setFieldDraft(e.target.value)}
          onBlur={() => void commitFieldJump()}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void commitFieldJump();
            } else if (e.key === "Escape") {
              e.preventDefault();
              setEditingField(null);
            }
          }}
          aria-label={`Set volume count for ${entry.title}`}
          className="mineral-input h-5 w-12 px-1.5 text-center font-mono text-xs tabular-nums"
        />
        <span className="text-[#758D9D]">/ {entry.volumesTotal ?? "?"}</span>
      </span>
    ) : (
      <button
        type="button"
        onClick={() => startEditingField("volume")}
        aria-label={`Jump to volume for ${entry.title}`}
        title="Click to jump to a volume"
        className="shrink-0 cursor-pointer rounded px-0.5 font-mono text-xs tabular-nums text-[#A2B4F2] transition-colors duration-150 hover:bg-[#1B2933] hover:text-[#B7C7FA]"
      >
        Vol {entry.volumesRead} / {entry.volumesTotal ?? "?"}
      </button>
    );

  if (variant === "list") {
    return (
      <>
        <article
          onContextMenu={handleContextMenu}
          className="mineral-slab mineral-slab-interactive group flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:gap-4"
        >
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
              {chapterProgressControl}
              {volumeProgressControl}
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
              disabled={isUpdating || entry.chaptersRead <= 0}
              onClick={() => void handleStepChapter(-1)}
              aria-label={`Decrement chapter for ${entry.title}`}
              title={`Decrease chapter for ${entry.title}`}
              className="gem-btn gem-btn-sapphire gem-btn-sm h-8 shrink-0 px-2 font-mono text-xs tabular-nums"
            >
              -1
            </button>
            <button
              type="button"
              disabled={isUpdating || !canIncrementChapter}
              onClick={() => void handleStepChapter(1)}
              aria-label={`Increment chapter for ${entry.title}`}
              className="gem-btn gem-btn-beryl gem-btn-sm h-8 shrink-0 gap-1 whitespace-nowrap px-2.5 font-mono text-xs"
            >
              <Plus strokeWidth={1.5} className="h-3.5 w-3.5" />
              <span>1 ch</span>
            </button>
            <button
              type="button"
              disabled={isUpdating || entry.volumesRead <= 0}
              onClick={() => void handleStepVolume(-1)}
              aria-label={`Decrement volume for ${entry.title}`}
              title={`Decrease volume for ${entry.title}`}
              className="gem-btn gem-btn-sm h-8 shrink-0 px-2 font-mono text-xs tabular-nums"
            >
              <Minus strokeWidth={1.5} className="h-3 w-3" />
              <span className="ml-0.5">v</span>
            </button>
            <button
              type="button"
              disabled={isUpdating || !canIncrementVolume}
              onClick={() => void handleStepVolume(1)}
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
        {contextMenu && (
          <MangaContextMenu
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
        className="mineral-slab mineral-slab-interactive group flex flex-col overflow-hidden"
      >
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

          {showStatusBadge ? (
            <span
              className={`mineral-clasp pointer-events-none absolute top-2 left-2 z-20 border px-2 py-0.5 text-xs font-medium ${MANGA_STATUS_BADGE_CLASSES[entry.status]}`}
            >
              {MANGA_STATUS_LABELS[entry.status]}
            </span>
          ) : entry.publishingStatus === "currentlyPublishing" ? (
            <span
              className={`mineral-clasp pointer-events-none absolute top-2 left-2 z-20 border px-2 py-0.5 text-xs font-medium ${PUBLISHING_BADGE_CLASSES.currentlyPublishing}`}
            >
              Publishing
            </span>
          ) : null}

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
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 font-mono text-xs tabular-nums">
              {chapterProgressControl}
              {volumeProgressControl}
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-xs border border-[#76C6D8]/14 bg-[#0B1217]">
              <div
                className="h-full bg-gradient-to-r from-[#2D889C] to-[#5CC2D6] transition-[width] duration-150"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            {entry.customTags && entry.customTags.length > 0 && (
              <div data-testid="card-custom-tags" className="flex flex-wrap gap-1 pt-0.5">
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

          <div className="mt-auto flex flex-col gap-1.5 pt-1">
            <div
              data-testid="manga-footer-meta-row"
              className="flex items-center justify-between gap-1.5"
            >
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
                aria-label="Search manga on Nyaa"
                title={`Search "${entry.title}" on Nyaa (Literature/Manga)`}
                className="gem-btn gem-btn-sm ml-auto h-7 shrink-0 gap-1 whitespace-nowrap px-2 text-xs"
              >
                <Download strokeWidth={1.5} className="h-3.5 w-3.5 shrink-0" />
                <span>Nyaa</span>
              </button>
            </div>
            <div data-testid="manga-footer-stepper-row" className="flex items-center gap-1">
              <button
                type="button"
                disabled={isUpdating || entry.chaptersRead <= 0}
                onClick={() => void handleStepChapter(-1)}
                aria-label={`Decrement chapter for ${entry.title}`}
                title={`Decrease chapter for ${entry.title}`}
                className="gem-btn gem-btn-sapphire gem-btn-sm h-7 shrink-0 px-2 font-mono text-xs tabular-nums"
              >
                -1
              </button>
              <button
                type="button"
                disabled={isUpdating || !canIncrementChapter}
                onClick={() => void handleStepChapter(1)}
                aria-label={`Increment chapter for ${entry.title}`}
                className="gem-btn gem-btn-beryl gem-btn-sm h-7 flex-1 gap-0.5 whitespace-nowrap px-1.5 font-mono text-xs"
              >
                <Plus strokeWidth={1.5} className="h-3 w-3 shrink-0" />
                <span>1 ch</span>
              </button>
              <button
                type="button"
                disabled={isUpdating || !canIncrementVolume}
                onClick={() => void handleStepVolume(1)}
                aria-label={`Increment volume for ${entry.title}`}
                className="gem-btn gem-btn-amber gem-btn-sm h-7 flex-1 gap-0.5 whitespace-nowrap px-1.5 font-mono text-xs"
              >
                <Plus strokeWidth={1.5} className="h-3 w-3 shrink-0" />
                <span>1 vol</span>
              </button>
            </div>
            {readUrl && (
              <button
                type="button"
                onClick={handleOpenReader}
                aria-label={`Read ${entry.title}`}
                title={`Open reader link for ${entry.title}`}
                className="gem-btn gem-btn-emerald gem-btn-sm h-7 w-full gap-1.5 px-2.5 text-xs"
              >
                <BookOpen strokeWidth={1.5} className="h-3.5 w-3.5 shrink-0" />
                <span>Read</span>
              </button>
            )}
          </div>
        </div>
      </article>
      {contextMenu && (
        <MangaContextMenu
          entry={entry}
          x={contextMenu.x}
          y={contextMenu.y}
          onClose={() => setContextMenu(null)}
        />
      )}
    </>
  );
}
