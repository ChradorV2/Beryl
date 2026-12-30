import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { formatMalDateRange } from "../lib/animeHelpers";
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
  type CatalogManga,
  type MangaPatch,
  type MangaStatus,
  type RecommendedManga,
  type RelatedMediaItem,
} from "../lib/types";
import { useAppStore } from "../store/appStore";
import { CopyTitleButton } from "./CopyTitleButton";
import { CustomTagEditor, MANGA_TAG_SUGGESTIONS } from "./CustomTagEditor";
import { EntityHistorySection } from "./EntityHistorySection";
import { RelatedEntriesSection, openRelatedMediaInApp } from "./RelatedEntriesSection";
import { ReliablePoster } from "./ReliablePoster";
import { ScoreIcon, getScoreColorClass } from "./ScoreIcon";
import { ScoreSelect } from "./ScoreSelect";

export function MangaDetailModal() {
  const selectedMangaId = useAppStore((s) => s.selectedMangaId);
  const setSelectedMangaId = useAppStore((s) => s.setSelectedMangaId);
  const visibleMangaIds = useAppStore((s) => s.visibleMangaIds);
  const animeList = useAppStore((s) => s.animeList);
  const mangaList = useAppStore((s) => s.mangaList);
  const upsertMangaEntry = useAppStore((s) => s.upsertMangaEntry);
  const updateMangaProgress = useAppStore((s) => s.updateMangaProgress);
  const removeMangaEntry = useAppStore((s) => s.removeMangaEntry);
  const openTorrentsSearch = useAppStore((s) => s.openTorrentsSearch);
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
  const [readUrl, setReadUrl] = useState("");
  const [isRereading, setIsRereading] = useState(false);
  const [numTimesReread, setNumTimesReread] = useState(0);
  const [userStartDate, setUserStartDate] = useState("");
  const [userFinishDate, setUserFinishDate] = useState("");
  const [customTags, setCustomTags] = useState<string[]>([]);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [isDeleting, setIsDeleting] = useState(false);
  const [resolvedSynopsis, setResolvedSynopsis] = useState<string | null>(null);
  const [isLoadingSynopsis, setIsLoadingSynopsis] = useState(false);
  const [relatedTitles, setRelatedTitles] = useState<RelatedMediaItem[]>([]);
  const [isLoadingRelated, setIsLoadingRelated] = useState(false);
  const [similarManga, setSimilarManga] = useState<RecommendedManga[]>([]);
  const [isLoadingSimilar, setIsLoadingSimilar] = useState(false);
  const [addingSimilarKey, setAddingSimilarKey] = useState<string | null>(null);
  const notesDebounceRef = useRef<number | null>(null);
  const savedTimerRef = useRef<number | null>(null);
  const lastSavedNotesRef = useRef("");
  const lastSavedReadUrlRef = useRef("");

  useEffect(() => {
    const clearPendingTimers = () => {
      if (notesDebounceRef.current !== null) {
        window.clearTimeout(notesDebounceRef.current);
        notesDebounceRef.current = null;
      }
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
        savedTimerRef.current = null;
      }
    };

    clearPendingTimers();
    setSaveStatus("idle");

    const currentEntry =
      selectedMangaId !== null
        ? (useAppStore.getState().mangaList.find((m) => m.id === selectedMangaId) ?? null)
        : null;

    if (!currentEntry) {
      setResolvedSynopsis(null);
      setIsLoadingSynopsis(false);
      setRelatedTitles([]);
      setIsLoadingRelated(false);
      setSimilarManga([]);
      setIsLoadingSimilar(false);
      return;
    }
    setStatus(currentEntry.status);
    setChaptersRead(currentEntry.chaptersRead);
    setVolumesRead(currentEntry.volumesRead);
    setScore(currentEntry.score > 0 ? Math.round(currentEntry.score) : 0);
    const initialNotes = currentEntry.notes ?? "";
    setNotes(initialNotes);
    lastSavedNotesRef.current = initialNotes.trim();
    const initialReadUrl = currentEntry.readUrl ?? "";
    setReadUrl(initialReadUrl);
    lastSavedReadUrlRef.current = initialReadUrl.trim();
    setIsRereading(Boolean(currentEntry.isRereading));
    setNumTimesReread(currentEntry.numTimesReread ?? 0);
    setUserStartDate(currentEntry.userStartDate ?? "");
    setCustomTags(currentEntry.customTags ?? []);
    setUserFinishDate(currentEntry.userFinishDate ?? "");

    let cancelled = false;
    const targetId = currentEntry.id;

    setSimilarManga([]);
    setIsLoadingSimilar(true);
    void tauriApi
      .getSimilarManga(targetId, 4)
      .then((recs) => {
        if (!cancelled) setSimilarManga(Array.isArray(recs) ? recs : []);
      })
      .catch(() => {
        if (!cancelled) setSimilarManga([]);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingSimilar(false);
      });

    if (currentEntry.malId) {
      setIsLoadingRelated(true);
      setRelatedTitles([]);
      void tauriApi
        .getRelatedTitles("manga", currentEntry.malId)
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

    if (currentEntry.synopsis && currentEntry.synopsis.trim()) {
      setResolvedSynopsis(currentEntry.synopsis);
      setIsLoadingSynopsis(false);
      return () => {
        cancelled = true;
        clearPendingTimers();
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
      clearPendingTimers();
    };
  }, [selectedMangaId, upsertMangaEntry]);

  const navMangaIds = useMemo(
    () => visibleMangaIds ?? mangaList.map((m) => m.id),
    [visibleMangaIds, mangaList],
  );
  const currentNavIndex =
    selectedMangaId !== null ? navMangaIds.indexOf(selectedMangaId) : -1;
  const prevMangaId = currentNavIndex > 0 ? navMangaIds[currentNavIndex - 1] : null;
  const nextMangaId =
    currentNavIndex >= 0 && currentNavIndex < navMangaIds.length - 1
      ? navMangaIds[currentNavIndex + 1]
      : null;
  const showEntryNav = currentNavIndex >= 0 && navMangaIds.length > 1;

  useEffect(() => {
    if (selectedMangaId === null) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelectedMangaId(null);
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === "ArrowLeft" && prevMangaId !== null) {
        event.preventDefault();
        setSelectedMangaId(prevMangaId);
      } else if (event.key === "ArrowRight" && nextMangaId !== null) {
        event.preventDefault();
        setSelectedMangaId(nextMangaId);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedMangaId, setSelectedMangaId, prevMangaId, nextMangaId]);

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

  const persistMangaPatch = async (patch: MangaPatch) => {
    const targetId = entry.id;
    setSaveStatus("saving");
    try {
      const updated = await updateMangaProgress(targetId, patch);
      if (useAppStore.getState().selectedMangaId !== targetId) return;
      if (
        patch.status !== undefined ||
        patch.chaptersRead !== undefined ||
        patch.volumesRead !== undefined ||
        patch.isRereading !== undefined
      ) {
        setStatus(updated.status);
        setChaptersRead(updated.chaptersRead);
        setVolumesRead(updated.volumesRead);
        setIsRereading(Boolean(updated.isRereading));
        setNumTimesReread(updated.numTimesReread ?? 0);
        setUserStartDate(updated.userStartDate ?? "");
        setUserFinishDate(updated.userFinishDate ?? "");
      }
      if (patch.userStartDate !== undefined) {
        setUserStartDate(updated.userStartDate ?? "");
      }
      if (patch.userFinishDate !== undefined) {
        setUserFinishDate(updated.userFinishDate ?? "");
      }
      if (patch.score !== undefined) {
        setScore(updated.score > 0 ? Math.round(updated.score) : 0);
      }
      if (patch.notes !== undefined) {
        lastSavedNotesRef.current = (updated.notes ?? "").trim();
      }
      if (patch.readUrl !== undefined) {
        const savedUrl = (updated.readUrl ?? "").trim();
        setReadUrl(savedUrl);
        lastSavedReadUrlRef.current = savedUrl;
      }
      setSaveStatus("saved");
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
      }
      savedTimerRef.current = window.setTimeout(() => {
        savedTimerRef.current = null;
        setSaveStatus("idle");
      }, 1500);
    } catch (err) {
      if (useAppStore.getState().selectedMangaId === targetId) {
        setSaveStatus("idle");
      }
      addToast({
        title: "Failed to save manga",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  };

  const handleOpenRelated = (rel: RelatedMediaItem) => {
    openRelatedMediaInApp(rel);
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

  const trimmedReadUrl = readUrl.trim();
  const handleOpenReader = () => {
    if (!trimmedReadUrl) return;
    void tauriApi.openExternalUrl(trimmedReadUrl).catch(() => {
      window.open(trimmedReadUrl, "_blank", "noopener,noreferrer");
    });
  };

  const handleSaveReadUrl = () => {
    if (trimmedReadUrl !== lastSavedReadUrlRef.current) {
      void persistMangaPatch({ readUrl: trimmedReadUrl });
    }
  };

  const handleSearchNyaaManga = () => {
    openTorrentsSearch(entry.title, "3_1");
    setSelectedMangaId(null);
  };

  const handleAddSimilar = async (catalogItem: CatalogManga) => {
    const key = `${catalogItem.service}:${catalogItem.serviceId}`;
    if (addingSimilarKey !== null) return;
    setAddingSimilarKey(key);
    try {
      const saved = await tauriApi.addMangaToList(catalogItem, "planToRead");
      upsertMangaEntry(saved);
      addToast({
        title: `Added ${saved.title}`,
        description: "Saved to Plan to Read",
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: `Failed to add ${catalogItem.title}`,
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setAddingSimilarKey(null);
    }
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#04090D]/80 p-4 backdrop-blur-[2px]"
    >
      <div className="mineral-panel relative flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden shadow-[0_22px_58px_rgba(2,7,11,0.82)]">
        <div className="absolute top-4 right-4 z-30 flex items-center gap-1.5">
          {showEntryNav && (
            <>
              <span
                data-testid="manga-modal-nav-position"
                className="mineral-clasp border border-[#76C6D8]/20 bg-[#0A1014]/88 px-2 py-1 font-mono text-[11px] tabular-nums text-[#9BB0BE]"
              >
                {currentNavIndex + 1} / {navMangaIds.length}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (prevMangaId !== null) setSelectedMangaId(prevMangaId);
                }}
                disabled={prevMangaId === null}
                aria-label="Previous manga"
                title="Previous entry (←)"
                className="gem-btn gem-btn-sm h-8 w-8 text-[#9BB0BE] hover:text-[#EDF4F7] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ChevronLeft strokeWidth={1.75} className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (nextMangaId !== null) setSelectedMangaId(nextMangaId);
                }}
                disabled={nextMangaId === null}
                aria-label="Next manga"
                title="Next entry (→)"
                className="gem-btn gem-btn-sm h-8 w-8 text-[#9BB0BE] hover:text-[#EDF4F7] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ChevronRight strokeWidth={1.75} className="h-4 w-4" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setSelectedMangaId(null)}
            aria-label="Close manga modal"
            className="gem-btn gem-btn-sm h-8 w-8 text-[#9BB0BE] hover:text-[#EDF4F7]"
          >
            <X strokeWidth={1.5} className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          <div className="relative min-h-[176px] overflow-hidden border-b border-[#76C6D8]/[0.14] bg-[#0A1014]">
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              <ReliablePoster
                coverUrl={entry.coverUrl}
                title={entry.title}
                className="h-full w-full scale-105 opacity-25 blur-xl"
              />
            </div>
            <div className="absolute inset-0 bg-gradient-to-t from-[#121C24] via-[#121C24]/78 to-[#0A1014]/45" />

            <div className="relative flex flex-col gap-5 p-6 sm:flex-row sm:items-end">
              {malUrl ? (
                <button
                  type="button"
                  onClick={handleOpenMal}
                  title="Click to open in MyAnimeList"
                  aria-label={`Open ${entry.title} on MyAnimeList`}
                  className="group flex shrink-0 flex-col items-center gap-1.5 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#67D0E4]/70"
                >
                  <div className="h-44 w-28 overflow-hidden rounded border border-[#76C6D8]/24 bg-[#0A1014] transition-colors duration-150 group-hover:border-[#5CC2D6]/75 sm:h-48 sm:w-32">
                    <ReliablePoster
                      coverUrl={entry.coverUrl}
                      title={entry.title}
                      className="h-full w-full"
                    />
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] text-[#758D9D] transition-colors duration-150 group-hover:text-[#67D0E4]">
                    <ExternalLink strokeWidth={1.5} className="h-3 w-3" />
                    <span>Click to open in MyAnimeList</span>
                  </span>
                </button>
              ) : (
                <div className="h-44 w-28 shrink-0 overflow-hidden rounded border border-[#76C6D8]/24 bg-[#0A1014] sm:h-48 sm:w-32">
                  <ReliablePoster
                    coverUrl={entry.coverUrl}
                    title={entry.title}
                    className="h-full w-full"
                  />
                </div>
              )}

              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2 pr-10">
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
                  <span className="mineral-clasp border border-[#76C6D8]/16 bg-[#142029] px-2 py-0.5 text-xs text-[#9BB0BE]">
                    {SERVICE_LABELS[entry.service]}
                  </span>
                  {mediaTypeLabel && (
                    <span className="text-xs text-[#9BB0BE]">{mediaTypeLabel}</span>
                  )}
                </div>

                {(() => {
                  const publishedRange = formatMalDateRange(entry.startDate, entry.endDate);
                  return publishedRange ? (
                    <p
                      data-testid="detail-publishing-dates"
                      className="text-xs text-[#9BB0BE]"
                    >
                      <span className="text-[#758D9D]">Published:</span>{" "}
                      <span className="font-mono tabular-nums text-[#D4E4EC]">
                        {publishedRange}
                      </span>
                    </p>
                  ) : null;
                })()}

                <div className="flex items-start gap-2 pr-6">
                  <h2 className="font-display min-w-0 text-2xl font-semibold leading-tight text-[#EDF4F7]">
                    {entry.title}
                  </h2>
                  <CopyTitleButton title={entry.title} className="mt-0.5" />
                  {entry.meanScore != null && entry.meanScore > 0 && (
                    <span
                      data-testid="detail-mean-score"
                      title={`MAL score: ${entry.meanScore.toFixed(2)}`}
                      className={`mineral-clasp ml-auto inline-flex shrink-0 items-center gap-1.5 bg-[#0A1014]/92 px-2.5 py-1 font-mono text-sm font-semibold tabular-nums ${getScoreColorClass(entry.meanScore, 2)}`}
                    >
                      <ScoreIcon score={entry.meanScore} decimals={2} className="h-4 w-4 shrink-0" />
                      <span>{entry.meanScore.toFixed(2)}</span>
                    </span>
                  )}
                </div>

                {(entry.titleEnglish || entry.titleNative) && (
                  <p className="text-xs text-[#9BB0BE]">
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
                  <p className="text-xs text-[#758D9D]">
                    By {entry.authors.join(", ")}
                  </p>
                )}

                {entry.genres.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {entry.genres.map((genre) => (
                      <span
                        key={genre}
                        className="mineral-clasp border border-[#76C6D8]/16 bg-[#0B1217]/90 px-2 py-0.5 text-xs text-[#9BB0BE]"
                      >
                        {genre}
                      </span>
                    ))}
                  </div>
                )}

                {displaySynopsis ? (
                  <p
                    data-testid="detail-synopsis"
                    className="pt-2 whitespace-pre-line text-xs leading-relaxed text-[#9BB0BE]"
                  >
                    {displaySynopsis
                      .replace(/<br\s*\/?>/gi, "\n")
                      .replace(/<[^>]+>/g, "")
                      .replace(/\n{3,}/g, "\n\n")
                      .trim()}
                  </p>
                ) : isLoadingSynopsis ? (
                  <p className="pt-2 text-xs text-[#758D9D]">Loading description...</p>
                ) : null}
              </div>
            </div>
          </div>

          <div className="space-y-6 p-6">
            <section className="mineral-well space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="font-display text-sm font-semibold text-[#EDF4F7]">Reading Progress</h3>
                  <span
                    className={`mineral-clasp inline-flex items-center gap-1.5 border border-[#76C6D8]/22 bg-[#142029] px-2.5 py-1 font-mono text-sm font-semibold tabular-nums ${getScoreColorClass(score)}`}
                  >
                    <ScoreIcon score={score} className="h-5 w-5" />
                    <span>{score > 0 ? String(Math.round(score)) : "Unscored"}</span>
                  </span>
                </div>
                <span className="font-mono text-xs tabular-nums text-[#9BB0BE]">
                  Ch {chaptersRead} / {entry.chaptersTotal ?? "?"} · Vol {volumesRead} /{" "}
                  {entry.volumesTotal ?? "?"}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-2">
                  <span className="text-xs text-[#758D9D]">Status</span>
                  <select
                    aria-label="Manga Status"
                    value={status}
                    onChange={(e) => {
                      const nextStatus = e.target.value as MangaStatus;
                      setStatus(nextStatus);
                      void persistMangaPatch({ status: nextStatus });
                    }}
                    className="mineral-input h-9 w-full px-3 text-sm"
                  >
                    {(Object.keys(MANGA_STATUS_LABELS) as MangaStatus[]).map((key) => (
                      <option key={key} value={key}>
                        {MANGA_STATUS_LABELS[key]}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="space-y-2">
                  <span className="flex items-center gap-1.5 text-xs text-[#758D9D]">
                    <ScoreIcon score={score} className="h-4 w-4" />
                    <span>Score</span>
                  </span>
                  <ScoreSelect
                    value={score}
                    onChange={(nextScore) => {
                      setScore(nextScore);
                      void persistMangaPatch({ score: nextScore });
                    }}
                    ariaLabel="Manga Score"
                  />
                </div>

                <label className="block space-y-1.5">
                  <span className="text-xs text-[#758D9D]">Start Date</span>
                  <input
                    type="date"
                    aria-label="Manga Start Date"
                    value={userStartDate}
                    onChange={(e) => {
                      const next = e.target.value;
                      setUserStartDate(next);
                      void persistMangaPatch({ userStartDate: next });
                    }}
                    className="mineral-input h-9 w-full px-3 font-mono text-xs text-[#EDF4F7]"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs text-[#758D9D]">Finish Date</span>
                  <input
                    type="date"
                    aria-label="Manga Finish Date"
                    value={userFinishDate}
                    onChange={(e) => {
                      const next = e.target.value;
                      setUserFinishDate(next);
                      void persistMangaPatch({ userFinishDate: next });
                    }}
                    className="mineral-input h-9 w-full px-3 font-mono text-xs text-[#EDF4F7]"
                  />
                </label>

                <div className="space-y-2">
                  <label
                    htmlFor="manga-chapters-read"
                    className="block text-xs text-[#758D9D]"
                  >
                    Chapters Read
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const next = clampChapter(chaptersRead - 1);
                        setChaptersRead(next);
                        void persistMangaPatch({ chaptersRead: next });
                      }}
                      className="gem-btn gem-btn-sapphire gem-btn-sm h-9 px-3 font-mono text-xs"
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
                      onChange={(e) => {
                        const next = clampChapter(Number(e.target.value));
                        setChaptersRead(next);
                        void persistMangaPatch({ chaptersRead: next });
                      }}
                      className="mineral-input h-9 w-full px-3 text-center font-mono text-sm tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const next = clampChapter(chaptersRead + 1);
                        setChaptersRead(next);
                        void persistMangaPatch({ chaptersRead: next });
                      }}
                      className="gem-btn gem-btn-beryl gem-btn-sm h-9 px-3 font-mono text-xs"
                    >
                      +1
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <label
                    htmlFor="manga-volumes-read"
                    className="block text-xs text-[#758D9D]"
                  >
                    Volumes Read
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const next = clampVolume(volumesRead - 1);
                        setVolumesRead(next);
                        void persistMangaPatch({ volumesRead: next });
                      }}
                      className="gem-btn gem-btn-sapphire gem-btn-sm h-9 px-3 font-mono text-xs"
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
                      onChange={(e) => {
                        const next = clampVolume(Number(e.target.value));
                        setVolumesRead(next);
                        void persistMangaPatch({ volumesRead: next });
                      }}
                      className="mineral-input h-9 w-full px-3 text-center font-mono text-sm tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const next = clampVolume(volumesRead + 1);
                        setVolumesRead(next);
                        void persistMangaPatch({ volumesRead: next });
                      }}
                      className="gem-btn gem-btn-amber gem-btn-sm h-9 px-3 font-mono text-xs"
                    >
                      +1
                    </button>
                  </div>
                </div>
              </div>

              <div className="mineral-panel flex flex-wrap items-center justify-between gap-4 px-3.5 py-2.5">
                <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs text-[#EDF4F7]">
                  <input
                    type="checkbox"
                    aria-label="Rereading"
                    checked={isRereading}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setIsRereading(checked);
                      void persistMangaPatch({ isRereading: checked });
                    }}
                    className="h-4 w-4 rounded border border-[#76C6D8]/30 bg-[#0B1217] accent-[#38A3B8]"
                  />
                  <RotateCcw strokeWidth={1.5} className="h-3.5 w-3.5 text-[#67D0E4]" />
                  <span>Rereading</span>
                </label>

                <div className="flex items-center gap-2">
                  <label htmlFor="manga-times-reread" className="text-xs text-[#758D9D]">
                    Times Reread
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const next = Math.max(0, numTimesReread - 1);
                      setNumTimesReread(next);
                      void persistMangaPatch({ numTimesReread: next });
                    }}
                    aria-label="Decrease times reread"
                    className="gem-btn gem-btn-sapphire gem-btn-sm h-7 px-2 font-mono text-xs"
                  >
                    -1
                  </button>
                  <input
                    id="manga-times-reread"
                    aria-label="Times Reread"
                    type="number"
                    min={0}
                    value={numTimesReread}
                    onChange={(e) => {
                      const next = Math.max(0, Math.floor(Number(e.target.value) || 0));
                      setNumTimesReread(next);
                      void persistMangaPatch({ numTimesReread: next });
                    }}
                    className="mineral-input h-7 w-16 px-2 text-center font-mono text-xs tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const next = numTimesReread + 1;
                      setNumTimesReread(next);
                      void persistMangaPatch({ numTimesReread: next });
                    }}
                    aria-label="Increase times reread"
                    className="gem-btn gem-btn-beryl gem-btn-sm h-7 px-2 font-mono text-xs"
                  >
                    +1
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <label htmlFor="manga-read-url" className="block text-xs text-[#758D9D]">
                  Reader URL
                </label>
                <div className="flex flex-wrap items-center gap-2 pr-10">
                  <input
                    id="manga-read-url"
                    aria-label="Reader URL"
                    type="url"
                    value={readUrl}
                    onChange={(e) => setReadUrl(e.target.value)}
                    onBlur={handleSaveReadUrl}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleSaveReadUrl();
                      }
                    }}
                    placeholder="https://mangadex.org/title/..."
                    className="mineral-input h-9 min-w-[200px] flex-1 px-3 text-sm"
                  />
                  {trimmedReadUrl && (
                    <button
                      type="button"
                      onClick={handleOpenReader}
                      className="gem-btn gem-btn-emerald gem-btn-sm h-9 gap-1.5 px-3 text-xs"
                    >
                      <BookOpen strokeWidth={1.5} className="h-3.5 w-3.5" />
                      <span>Read</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSearchNyaaManga}
                    title={`Search "${entry.title}" on Nyaa (Literature/Manga)`}
                    className="gem-btn gem-btn-sm h-9 gap-1.5 px-3 text-xs"
                  >
                    <Download strokeWidth={1.5} className="h-3.5 w-3.5 text-[#9BB0BE]" />
                    <span>Search Nyaa</span>
                  </button>
                </div>
              </div>

              <label className="block space-y-2">
                <span className="text-xs text-[#758D9D]">Notes</span>
                <textarea
                  aria-label="Manga Notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => {
                    const nextNotes = e.target.value;
                    setNotes(nextNotes);
                    if (notesDebounceRef.current !== null) {
                      window.clearTimeout(notesDebounceRef.current);
                    }
                    notesDebounceRef.current = window.setTimeout(() => {
                      notesDebounceRef.current = null;
                      const trimmed = nextNotes.trim();
                      if (trimmed !== lastSavedNotesRef.current) {
                        void persistMangaPatch({ notes: trimmed });
                      }
                    }, 450);
                  }}
                  onBlur={() => {
                    if (notesDebounceRef.current !== null) {
                      window.clearTimeout(notesDebounceRef.current);
                      notesDebounceRef.current = null;
                    }
                    const trimmed = notes.trim();
                    if (trimmed !== lastSavedNotesRef.current) {
                      void persistMangaPatch({ notes: trimmed });
                    }
                  }}
                  placeholder="Favorite arc, release schedule, or reading notes"
                  className="mineral-input w-full px-3 py-2 text-sm"
                />
              </label>

              <CustomTagEditor
                tags={customTags}
                suggestions={[
                  ...MANGA_TAG_SUGGESTIONS,
                  ...mangaList.flatMap((m) => m.customTags ?? []),
                ]}
                ariaLabelPrefix="Manga custom tags"
                onChange={(nextTags) => {
                  setCustomTags(nextTags);
                  void persistMangaPatch({ customTags: nextTags });
                }}
              />

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  disabled={isDeleting}
                  className="gem-btn gem-btn-garnet h-9 gap-1.5 px-3.5 text-xs"
                >
                  <Trash2 strokeWidth={1.5} className="h-4 w-4" />
                  <span>{isDeleting ? "Removing" : "Remove"}</span>
                </button>

                <span
                  className={`font-mono text-[11px] ${
                    saveStatus === "saved"
                      ? "text-[#72E3AD]"
                      : saveStatus === "saving"
                        ? "text-[#67D0E4]"
                        : "text-[#758D9D]"
                  }`}
                >
                  {saveStatus === "saving"
                    ? "Saving..."
                    : saveStatus === "saved"
                      ? "Saved"
                      : "Auto-saves changes"}
                </span>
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

            <EntityHistorySection
              mediaType="manga"
              title={entry.title}
              userStartDate={entry.userStartDate}
              userFinishDate={entry.userFinishDate}
              rewatchCount={entry.numTimesReread ?? 0}
            />

            <section
              aria-label="Similar by theme and synopsis"
              className="mineral-well space-y-3 p-5"
            >
              <div className="flex items-center gap-2">
                <Sparkles strokeWidth={1.5} className="h-4 w-4 text-[#67D0E4]" />
                <h3 className="font-display text-sm font-semibold text-[#EDF4F7]">
                  Similar by theme &amp; synopsis
                </h3>
              </div>

              {isLoadingSimilar ? (
                <p className="text-xs text-[#758D9D]">Finding similar titles...</p>
              ) : similarManga.length === 0 ? (
                <p className="text-xs text-[#758D9D]">
                  No close theme matches available right now.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {similarManga.map((rec) => {
                    const key = `${rec.manga.service}:${rec.manga.serviceId}`;
                    const existing = mangaList.find(
                      (m) =>
                        (m.service === rec.manga.service &&
                          m.serviceId === rec.manga.serviceId) ||
                        (rec.manga.malId !== null && m.malId === rec.manga.malId),
                    );
                    return (
                      <div key={key} className="mineral-slab flex gap-3 p-2.5">
                        <div className="h-20 w-14 shrink-0 overflow-hidden rounded border border-[#76C6D8]/18 bg-[#0A1014]">
                          <ReliablePoster
                            coverUrl={rec.manga.coverUrl}
                            title={rec.manga.title}
                            className="h-full w-full"
                          />
                        </div>
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-xs font-medium tabular-nums text-[#67D0E4]">
                              {rec.matchPercent}% match
                            </span>
                            {rec.manga.score !== null && rec.manga.score > 0 && (
                              <span
                                className={`inline-flex items-center gap-1 font-mono text-xs font-semibold tabular-nums ${getScoreColorClass(rec.manga.score)}`}
                              >
                                <ScoreIcon score={rec.manga.score} className="h-3.5 w-3.5" />
                                {rec.manga.score.toFixed(1)}
                              </span>
                            )}
                          </div>
                          <p className="font-display line-clamp-1 text-xs font-semibold text-[#EDF4F7]">
                            {rec.manga.title}
                          </p>
                          {rec.reasons.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {rec.reasons.slice(0, 3).map((reason) => (
                                <span
                                  key={reason}
                                  className="mineral-clasp border border-[#7289DA]/35 bg-[#1F2849] px-1.5 py-0.5 text-[11px] text-[#B7C7FA]"
                                >
                                  {reason}
                                </span>
                              ))}
                            </div>
                          )}
                          <div className="mt-auto pt-1">
                            {existing ? (
                              <button
                                type="button"
                                onClick={() => setSelectedMangaId(existing.id)}
                                className="gem-btn gem-btn-sapphire gem-btn-sm h-7 gap-1 px-2 text-xs"
                              >
                                <CheckCircle2 strokeWidth={1.5} className="h-3.5 w-3.5" />
                                <span>In List</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleAddSimilar(rec.manga)}
                                disabled={addingSimilarKey !== null}
                                className="gem-btn gem-btn-beryl gem-btn-sm h-7 gap-1 px-2 text-xs"
                              >
                                <span>
                                  {addingSimilarKey === key ? "Adding" : "+ Plan to Read"}
                                </span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
