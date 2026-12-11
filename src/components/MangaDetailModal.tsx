import { useEffect, useMemo, useState } from "react";
import { ExternalLink, RotateCcw, Save, Trash2, X } from "lucide-react";
import {
  MANGA_STATUS_BADGE_CLASSES,
  PUBLISHING_BADGE_CLASSES,
  formatMediaType,
} from "../lib/mangaHelpers";
import { tauriApi } from "../lib/tauri";
import {
  MANGA_STATUS_LABELS,
  PUBLISHING_STATUS_LABELS,
  SERVICE_LABELS,
  type MangaStatus,
  type RelatedMediaItem,
} from "../lib/types";
import { useAppStore } from "../store/appStore";
import { RelatedEntriesSection } from "./RelatedEntriesSection";
import { ReliablePoster } from "./ReliablePoster";
import { ScoreIcon, getScoreColorClass } from "./ScoreIcon";
import { ScoreSelect } from "./ScoreSelect";

export function MangaDetailModal() {
  const selectedMangaId = useAppStore((s) => s.selectedMangaId);
  const setSelectedMangaId = useAppStore((s) => s.setSelectedMangaId);
  const setSelectedAnimeId = useAppStore((s) => s.setSelectedAnimeId);
  const animeList = useAppStore((s) => s.animeList);
  const mangaList = useAppStore((s) => s.mangaList);
  const upsertMangaEntry = useAppStore((s) => s.upsertMangaEntry);
  const updateMangaProgress = useAppStore((s) => s.updateMangaProgress);
  const removeMangaEntry = useAppStore((s) => s.removeMangaEntry);
  const addToast = useAppStore((s) => s.addToast);

  const entry = useMemo(
    () => mangaList.find((m) => m.id === selectedMangaId) ?? null,
    [mangaList, selectedMangaId],
  );

  const [status, setStatus] = useState<MangaStatus>("reading");
  const [chaptersRead, setChaptersRead] = useState(0);
  const [volumesRead, setVolumesRead] = useState(0);
  const [score, setScore] = useState(0);
  const [notes, setNotes] = useState("");
  const [isRereading, setIsRereading] = useState(false);
  const [numTimesReread, setNumTimesReread] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [resolvedSynopsis, setResolvedSynopsis] = useState<string | null>(null);
  const [isLoadingSynopsis, setIsLoadingSynopsis] = useState(false);
  const [relatedTitles, setRelatedTitles] = useState<RelatedMediaItem[]>([]);
  const [isLoadingRelated, setIsLoadingRelated] = useState(false);

  useEffect(() => {
    if (!entry) {
      setResolvedSynopsis(null);
      setIsLoadingSynopsis(false);
      setRelatedTitles([]);
      setIsLoadingRelated(false);
      return;
    }
    setStatus(entry.status);
    setChaptersRead(entry.chaptersRead);
    setVolumesRead(entry.volumesRead);
    setScore(entry.score > 0 ? Math.round(entry.score) : 0);
    setNotes(entry.notes ?? "");
    setIsRereading(Boolean(entry.isRereading));
    setNumTimesReread(entry.numTimesReread ?? 0);

    let cancelled = false;
    const targetId = entry.id;

    if (entry.malId) {
      setIsLoadingRelated(true);
      setRelatedTitles([]);
      void tauriApi
        .getRelatedTitles("manga", entry.malId)
        .then((items) => {
          if (!cancelled) setRelatedTitles(Array.isArray(items) ? items : []);
        })
        .catch(() => {
          if (!cancelled) setRelatedTitles([]);
        })
        .finally(() => {
          if (!cancelled) setIsLoadingRelated(false);
        });
    } else {
      setRelatedTitles([]);
      setIsLoadingRelated(false);
    }

    if (entry.synopsis && entry.synopsis.trim()) {
      setResolvedSynopsis(entry.synopsis);
      setIsLoadingSynopsis(false);
      return () => {
        cancelled = true;
      };
    }

    setResolvedSynopsis(null);
    setIsLoadingSynopsis(true);
    void tauriApi
      .resolveMangaSynopsis(targetId)
      .then((text) => {
        if (cancelled) return;
        if (text && text.trim()) {
          setResolvedSynopsis(text);
          const current = useAppStore
            .getState()
            .mangaList.find((m) => m.id === targetId);
          if (current) {
            upsertMangaEntry({ ...current, synopsis: text });
          }
        }
      })
      .catch(() => {
        // Ignore synopsis fetch failure
      })
      .finally(() => {
        if (!cancelled) setIsLoadingSynopsis(false);
      });

    return () => {
      cancelled = true;
    };
  }, [entry, upsertMangaEntry]);

  useEffect(() => {
    if (selectedMangaId === null) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelectedMangaId(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedMangaId, setSelectedMangaId]);

  if (selectedMangaId === null || !entry) {
    return null;
  }

  const chapterCap =
    entry.chaptersTotal !== null && entry.chaptersTotal > 0 ? entry.chaptersTotal : null;
  const volumeCap =
    entry.volumesTotal !== null && entry.volumesTotal > 0 ? entry.volumesTotal : null;

  const clampChapter = (value: number): number => {
    const safe = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
    return chapterCap !== null ? Math.min(safe, chapterCap) : safe;
  };

  const clampVolume = (value: number): number => {
    const safe = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
    return volumeCap !== null ? Math.min(safe, volumeCap) : safe;
  };

  const handleSave = async () => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      const updated = await updateMangaProgress(entry.id, {
        status,
        chaptersRead: clampChapter(chaptersRead),
        volumesRead: clampVolume(volumesRead),
        score,
        notes: notes.trim(),
        isRereading,
        numTimesReread: Math.max(0, Math.floor(numTimesReread)),
      });
      setStatus(updated.status);
      setChaptersRead(updated.chaptersRead);
      setVolumesRead(updated.volumesRead);
      setScore(updated.score > 0 ? Math.round(updated.score) : 0);
      setNotes(updated.notes ?? "");
      setIsRereading(Boolean(updated.isRereading));
      setNumTimesReread(updated.numTimesReread ?? 0);
      addToast({
        title: "Manga updated",
        description: `${updated.title} saved.`,
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Failed to save manga",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleOpenRelated = (rel: RelatedMediaItem) => {
    if (rel.mediaType === "manga") {
      const tracked = mangaList.find((m) => m.malId === rel.malId);
      if (tracked) {
        setSelectedMangaId(tracked.id);
        return;
      }
    } else if (rel.mediaType === "anime") {
      const tracked = animeList.find((a) => a.malId === rel.malId);
      if (tracked) {
        setSelectedMangaId(null);
        setSelectedAnimeId(tracked.id);
        return;
      }
    }
    void tauriApi.openExternalUrl(rel.url).catch(() => {
      window.open(rel.url, "_blank", "noopener,noreferrer");
    });
  };

  const handleDelete = async () => {
    if (isDeleting) return;
    setIsDeleting(true);
    try {
      await tauriApi.deleteMangaEntry(entry.id);
      removeMangaEntry(entry.id);
      addToast({
        title: "Removed from Manga List",
        description: entry.title,
        variant: "info",
      });
    } catch (err) {
      addToast({
        title: "Failed to remove manga",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const mediaTypeLabel = formatMediaType(entry.mediaType);
  const malUrl = entry.malId ? `https://myanimelist.net/manga/${entry.malId}` : null;
  const displaySynopsis = entry.synopsis || resolvedSynopsis;

  const handleOpenMal = () => {
    if (!malUrl) return;
    void tauriApi.openExternalUrl(malUrl).catch(() => {
      window.open(malUrl, "_blank", "noopener,noreferrer");
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={entry.title}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setSelectedMangaId(null);
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="relative flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#EDEDED]/[0.1] bg-[#19191B] shadow-[0_16px_48px_rgba(0,0,0,0.65)]">
        <button
          type="button"
          onClick={() => setSelectedMangaId(null)}
          aria-label="Close manga modal"
          className="absolute top-4 right-4 z-30 flex h-8 w-8 items-center justify-center rounded-lg border border-[#EDEDED]/[0.1] bg-[#141415]/90 text-[#A1A1A6] transition-colors duration-150 hover:bg-[#232325] hover:text-[#EDEDED]"
        >
          <X strokeWidth={1.5} className="h-4 w-4" />
        </button>

        <div className="flex-1 overflow-y-auto">
          <div className="relative min-h-[176px] overflow-hidden border-b border-[#EDEDED]/[0.08] bg-[#0F0F10]">
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              <ReliablePoster
                coverUrl={entry.coverUrl}
                title={entry.title}
                className="h-full w-full scale-105 opacity-25 blur-xl"
              />
            </div>
            <div className="absolute inset-0 bg-gradient-to-t from-[#19191B] via-[#19191B]/75 to-[#0F0F10]/40" />

            <div className="relative flex flex-col gap-5 p-6 sm:flex-row sm:items-end">
              {malUrl ? (
                <button
                  type="button"
                  onClick={handleOpenMal}
                  title="Click to open in MyAnimeList"
                  aria-label={`Open ${entry.title} on MyAnimeList`}
                  className="group flex shrink-0 flex-col items-center gap-1.5 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5CC2D6]/70"
                >
                  <div className="h-44 w-28 overflow-hidden rounded-xl border border-[#EDEDED]/[0.12] bg-[#0F0F10] transition-colors duration-150 group-hover:border-[#38A3B8]/70 sm:h-48 sm:w-32">
                    <ReliablePoster
                      coverUrl={entry.coverUrl}
                      title={entry.title}
                      className="h-full w-full"
                    />
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] text-[#85858B] transition-colors duration-150 group-hover:text-[#5CC2D6]">
                    <ExternalLink strokeWidth={1.5} className="h-3 w-3" />
                    <span>Click to open in MyAnimeList</span>
                  </span>
                </button>
              ) : (
                <div className="h-44 w-28 shrink-0 overflow-hidden rounded-xl border border-[#EDEDED]/[0.12] bg-[#0F0F10] sm:h-48 sm:w-32">
                  <ReliablePoster
                    coverUrl={entry.coverUrl}
                    title={entry.title}
                    className="h-full w-full"
                  />
                </div>
              )}

              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded border px-2 py-0.5 text-xs font-normal ${MANGA_STATUS_BADGE_CLASSES[entry.status]}`}
                  >
                    {MANGA_STATUS_LABELS[entry.status]}
                  </span>
                  {entry.publishingStatus && (
                    <span
                      className={`rounded border px-2 py-0.5 text-xs font-normal ${PUBLISHING_BADGE_CLASSES[entry.publishingStatus]}`}
                    >
                      {PUBLISHING_STATUS_LABELS[entry.publishingStatus]}
                    </span>
                  )}
                  <span className="rounded border border-[#EDEDED]/[0.08] bg-[#232325] px-2 py-0.5 text-xs text-[#A1A1A6]">
                    {SERVICE_LABELS[entry.service]}
                  </span>
                  {mediaTypeLabel && (
                    <span className="text-xs text-[#A1A1A6]">{mediaTypeLabel}</span>
                  )}
                </div>

                <h2 className="text-2xl font-medium leading-tight text-[#EDEDED]">
                  {entry.title}
                </h2>

                {(entry.titleEnglish || entry.titleNative) && (
                  <p className="text-xs text-[#A1A1A6]">
                    {[
                      entry.titleEnglish && entry.titleEnglish !== entry.title
                        ? entry.titleEnglish
                        : null,
                      entry.titleNative,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}

                {entry.authors.length > 0 && (
                  <p className="text-xs text-[#85858B]">
                    By {entry.authors.join(", ")}
                  </p>
                )}

                {entry.genres.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {entry.genres.map((genre) => (
                      <span
                        key={genre}
                        className="rounded border border-[#EDEDED]/[0.08] bg-[#141415]/80 px-2 py-0.5 text-xs text-[#A1A1A6]"
                      >
                        {genre}
                      </span>
                    ))}
                  </div>
                )}

                {displaySynopsis ? (
                  <p className="pt-2 whitespace-pre-line text-xs leading-relaxed text-[#A1A1A6]">
                    {displaySynopsis
                      .replace(/<br\s*\/?>/gi, "\n")
                      .replace(/<[^>]+>/g, "")
                      .replace(/\n{3,}/g, "\n\n")
                      .trim()}
                  </p>
                ) : isLoadingSynopsis ? (
                  <p className="pt-2 text-xs text-[#85858B]">Loading description...</p>
                ) : null}
              </div>
            </div>
          </div>

          <div className="space-y-6 p-6">
            <section className="space-y-4 rounded-xl border border-[#EDEDED]/[0.08] bg-[#141415] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-medium text-[#EDEDED]">Reading Progress</h3>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded border border-[#EDEDED]/[0.1] bg-[#19191B] px-2.5 py-1 font-mono text-sm font-semibold tabular-nums ${getScoreColorClass(score)}`}
                  >
                    <ScoreIcon score={score} className="h-5 w-5" />
                    <span>{score > 0 ? String(Math.round(score)) : "Unscored"}</span>
                  </span>
                </div>
                <span className="font-mono text-xs tabular-nums text-[#A1A1A6]">
                  Ch {chaptersRead} / {entry.chaptersTotal ?? "?"} · Vol {volumesRead} /{" "}
                  {entry.volumesTotal ?? "?"}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-2">
                  <span className="text-xs text-[#85858B]">Status</span>
                  <select
                    aria-label="Manga Status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as MangaStatus)}
                    className="w-full rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 py-2 text-sm text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
                  >
                    {(Object.keys(MANGA_STATUS_LABELS) as MangaStatus[]).map((key) => (
                      <option key={key} value={key}>
                        {MANGA_STATUS_LABELS[key]}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="space-y-2">
                  <span className="flex items-center gap-1.5 text-xs text-[#85858B]">
                    <ScoreIcon score={score} className="h-4 w-4" />
                    <span>Score</span>
                  </span>
                  <ScoreSelect value={score} onChange={setScore} ariaLabel="Manga Score" />
                </div>

                <div className="space-y-2">
                  <label
                    htmlFor="manga-chapters-read"
                    className="block text-xs text-[#85858B]"
                  >
                    Chapters Read
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setChaptersRead((prev) => clampChapter(prev - 1))}
                      className="h-9 rounded-lg border border-[#7289DA]/35 bg-[#7289DA]/14 px-3 font-mono text-xs font-medium text-[#94A7EB] transition-colors duration-150 hover:bg-[#7289DA]/24"
                    >
                      -1
                    </button>
                    <input
                      id="manga-chapters-read"
                      aria-label="Chapters Read"
                      type="number"
                      min={0}
                      max={chapterCap ?? undefined}
                      value={chaptersRead}
                      onChange={(e) => setChaptersRead(clampChapter(Number(e.target.value)))}
                      className="h-9 w-full rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 text-center font-mono text-sm tabular-nums text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setChaptersRead((prev) => clampChapter(prev + 1))}
                      className="h-9 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/14 px-3 font-mono text-xs font-medium text-[#5CC2D6] transition-colors duration-150 hover:bg-[#38A3B8]/24"
                    >
                      +1
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <label
                    htmlFor="manga-volumes-read"
                    className="block text-xs text-[#85858B]"
                  >
                    Volumes Read
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setVolumesRead((prev) => clampVolume(prev - 1))}
                      className="h-9 rounded-lg border border-[#7289DA]/35 bg-[#7289DA]/14 px-3 font-mono text-xs font-medium text-[#94A7EB] transition-colors duration-150 hover:bg-[#7289DA]/24"
                    >
                      -1
                    </button>
                    <input
                      id="manga-volumes-read"
                      aria-label="Volumes Read"
                      type="number"
                      min={0}
                      max={volumeCap ?? undefined}
                      value={volumesRead}
                      onChange={(e) => setVolumesRead(clampVolume(Number(e.target.value)))}
                      className="h-9 w-full rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 text-center font-mono text-sm tabular-nums text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setVolumesRead((prev) => clampVolume(prev + 1))}
                      className="h-9 rounded-lg border border-[#C98E32]/35 bg-[#C98E32]/14 px-3 font-mono text-xs font-medium text-[#E2B35A] transition-colors duration-150 hover:bg-[#C98E32]/24"
                    >
                      +1
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[#EDEDED]/[0.06] bg-[#19191B]/70 px-3.5 py-2.5">
                <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs text-[#EDEDED]">
                  <input
                    type="checkbox"
                    aria-label="Rereading"
                    checked={isRereading}
                    onChange={(e) => setIsRereading(e.target.checked)}
                    className="h-4 w-4 rounded border border-[#EDEDED]/20 bg-[#141415] accent-[#38A3B8]"
                  />
                  <RotateCcw strokeWidth={1.5} className="h-3.5 w-3.5 text-[#5CC2D6]" />
                  <span>Rereading</span>
                </label>

                <div className="flex items-center gap-2">
                  <label htmlFor="manga-times-reread" className="text-xs text-[#85858B]">
                    Times Reread
                  </label>
                  <button
                    type="button"
                    onClick={() => setNumTimesReread((prev) => Math.max(0, prev - 1))}
                    aria-label="Decrease times reread"
                    className="h-7 rounded border border-[#7289DA]/35 bg-[#7289DA]/14 px-2 font-mono text-xs text-[#94A7EB] transition-colors duration-150 hover:bg-[#7289DA]/24"
                  >
                    -1
                  </button>
                  <input
                    id="manga-times-reread"
                    aria-label="Times Reread"
                    type="number"
                    min={0}
                    value={numTimesReread}
                    onChange={(e) =>
                      setNumTimesReread(Math.max(0, Math.floor(Number(e.target.value) || 0)))
                    }
                    className="h-7 w-16 rounded border border-[#EDEDED]/[0.08] bg-[#141415] px-2 text-center font-mono text-xs tabular-nums text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setNumTimesReread((prev) => prev + 1)}
                    aria-label="Increase times reread"
                    className="h-7 rounded border border-[#38A3B8]/35 bg-[#38A3B8]/14 px-2 font-mono text-xs text-[#5CC2D6] transition-colors duration-150 hover:bg-[#38A3B8]/24"
                  >
                    +1
                  </button>
                </div>
              </div>

              <label className="block space-y-2">
                <span className="text-xs text-[#85858B]">Notes</span>
                <textarea
                  aria-label="Manga Notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Favorite arc, release schedule, or reading notes"
                  className="w-full rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 py-2 text-sm text-[#EDEDED] placeholder:text-[#85858B] focus:border-[#38A3B8]/70 focus:outline-none"
                />
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  disabled={isDeleting}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5484D]/35 bg-[#E5484D]/12 px-3 text-xs font-medium text-[#E5484D] transition-colors duration-150 hover:bg-[#E5484D]/20 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Trash2 strokeWidth={1.5} className="h-4 w-4" />
                  <span>{isDeleting ? "Removing" : "Remove"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={isSaving}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-4 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform,opacity] duration-150 hover:bg-[#38A3B8]/26 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Save strokeWidth={1.5} className="h-4 w-4" />
                  <span>{isSaving ? "Saving" : "Save Changes"}</span>
                </button>
              </div>
            </section>

            {entry.malId && (
              <RelatedEntriesSection
                items={relatedTitles}
                isLoading={isLoadingRelated}
                animeList={animeList}
                mangaList={mangaList}
                onSelect={handleOpenRelated}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
