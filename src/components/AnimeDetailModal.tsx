import { useEffect, useMemo, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Play,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  X,
} from "lucide-react";
import {
  AIRING_BADGE_CLASSES,
  STATUS_BADGE_CLASSES,
  estimateAiringFinale,
  extractFilename,
  formatFileSize,
  formatSeasonLabel,
  formatWeeksRemaining,
} from "../lib/animeHelpers";
import { convertFileSrc, tauriApi } from "../lib/tauri";
import {
  AIRING_STATUS_LABELS,
  ANIME_STATUS_LABELS,
  SERVICE_LABELS,
  type AnimeDetailPayload,
  type AnimeStatus,
  type CatalogAnime,
  type RecommendedAnime,
  type RelatedMediaItem,
} from "../lib/types";
import { useAppStore } from "../store/appStore";
import { DualProgressBar } from "./DualProgressBar";
import { RelatedEntriesSection } from "./RelatedEntriesSection";
import { ReliablePoster } from "./ReliablePoster";
import { ScoreIcon, getScoreColorClass } from "./ScoreIcon";
import { ScoreSelect } from "./ScoreSelect";

export function AnimeDetailModal() {
  const selectedAnimeId = useAppStore((s) => s.selectedAnimeId);
  const setSelectedAnimeId = useAppStore((s) => s.setSelectedAnimeId);
  const setSelectedMangaId = useAppStore((s) => s.setSelectedMangaId);
  const animeList = useAppStore((s) => s.animeList);
  const mangaList = useAppStore((s) => s.mangaList);
  const updateAnimeProgress = useAppStore((s) => s.updateAnimeProgress);
  const upsertAnimeEntry = useAppStore((s) => s.upsertAnimeEntry);
  const openTorrentsSearch = useAppStore((s) => s.openTorrentsSearch);
  const addToast = useAppStore((s) => s.addToast);

  const [detail, setDetail] = useState<AnimeDetailPayload | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bannerErrored, setBannerErrored] = useState(false);

  const [status, setStatus] = useState<AnimeStatus>("watching");
  const [episodesWatched, setEpisodesWatched] = useState(0);
  const [score, setScore] = useState(0);
  const [notes, setNotes] = useState("");
  const [isRewatching, setIsRewatching] = useState(false);
  const [numTimesRewatched, setNumTimesRewatched] = useState(0);
  const [isSavingTracking, setIsSavingTracking] = useState(false);

  const [assignedFolder, setAssignedFolder] = useState("");
  const [customAliases, setCustomAliases] = useState<string[]>([]);
  const [aliasDraft, setAliasDraft] = useState("");
  const [isSavingOverrides, setIsSavingOverrides] = useState(false);
  const [playingFilePath, setPlayingFilePath] = useState<string | null>(null);
  const [similarAnime, setSimilarAnime] = useState<RecommendedAnime[]>([]);
  const [isLoadingSimilar, setIsLoadingSimilar] = useState(false);
  const [addingSimilarKey, setAddingSimilarKey] = useState<string | null>(null);
  const [isLoadingSynopsis, setIsLoadingSynopsis] = useState(false);
  const [relatedTitles, setRelatedTitles] = useState<RelatedMediaItem[]>([]);
  const [isLoadingRelated, setIsLoadingRelated] = useState(false);
  const [showOverrides, setShowOverrides] = useState(false);
  const [showLocalEpisodes, setShowLocalEpisodes] = useState(false);

  useEffect(() => {
    if (selectedAnimeId === null) {
      setDetail(null);
      setLoadError(null);
      setSimilarAnime([]);
      setIsLoadingSimilar(false);
      setIsLoadingSynopsis(false);
      setRelatedTitles([]);
      setIsLoadingRelated(false);
      setShowOverrides(false);
      setShowLocalEpisodes(false);
      return;
    }

    let cancelled = false;
    const targetAnimeId = selectedAnimeId;
    setDetail(null);
    setIsLoading(true);
    setLoadError(null);
    setBannerErrored(false);
    setSimilarAnime([]);
    setIsLoadingSimilar(true);
    setIsLoadingSynopsis(false);
    setRelatedTitles([]);
    setIsLoadingRelated(false);
    setShowOverrides(false);
    setShowLocalEpisodes(false);

    tauriApi
      .getAnimeDetail(targetAnimeId)
      .then((payload) => {
        if (cancelled) return;
        setDetail(payload);
        setStatus(payload.entry.status);
        setEpisodesWatched(payload.entry.episodesWatched);
        setScore(payload.entry.score > 0 ? Math.round(payload.entry.score) : 0);
        setNotes(payload.entry.notes ?? "");
        setIsRewatching(Boolean(payload.entry.isRewatching));
        setNumTimesRewatched(payload.entry.numTimesRewatched ?? 0);
        setAssignedFolder(payload.override?.assignedFolder ?? "");
        setCustomAliases(payload.override?.customAliases ?? []);
        setAliasDraft("");

        if (payload.entry.malId) {
          setIsLoadingRelated(true);
          void tauriApi
            .getRelatedTitles("anime", payload.entry.malId)
            .then((items) => {
              if (!cancelled) setRelatedTitles(Array.isArray(items) ? items : []);
            })
            .catch(() => {
              if (!cancelled) setRelatedTitles([]);
            })
            .finally(() => {
              if (!cancelled) setIsLoadingRelated(false);
            });
        }

        if (!payload.cachedBannerPath) {
          void tauriApi
            .resolveAnimeBanner(targetAnimeId)
            .then((bannerPath) => {
              if (cancelled || !bannerPath) return;
              setBannerErrored(false);
              setDetail((prev) =>
                prev && prev.entry.id === targetAnimeId
                  ? { ...prev, cachedBannerPath: bannerPath }
                  : prev,
              );
            })
            .catch(() => {
              // Keep blurred cover fallback when lazy banner lookup fails.
            });
        }

        if (!payload.entry.synopsis || !payload.entry.synopsis.trim()) {
          setIsLoadingSynopsis(true);
          void tauriApi
            .resolveAnimeSynopsis(targetAnimeId)
            .then((synopsisText) => {
              if (cancelled || !synopsisText) return;
              setDetail((prev) =>
                prev && prev.entry.id === targetAnimeId
                  ? { ...prev, entry: { ...prev.entry, synopsis: synopsisText } }
                  : prev,
              );
              const existing = useAppStore
                .getState()
                .animeList.find((a) => a.id === targetAnimeId);
              if (existing) {
                upsertAnimeEntry({ ...existing, synopsis: synopsisText });
              }
            })
            .catch(() => {
              // Ignore lazy synopsis lookup failure
            })
            .finally(() => {
              if (!cancelled) setIsLoadingSynopsis(false);
            });
        }

        void tauriApi
          .getSimilarAnime(targetAnimeId, 4)
          .then((recs) => {
            if (cancelled) return;
            setSimilarAnime(Array.isArray(recs) ? recs : []);
          })
          .catch(() => {
            if (cancelled) return;
            setSimilarAnime([]);
          })
          .finally(() => {
            if (!cancelled) {
              setIsLoadingSimilar(false);
            }
          });
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : String(err));
        setIsLoadingSimilar(false);
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedAnimeId]);

  useEffect(() => {
    if (selectedAnimeId === null) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelectedAnimeId(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedAnimeId, setSelectedAnimeId]);

  const sortedLocalFiles = useMemo(() => {
    if (!detail) return [];
    return [...detail.localFiles].sort((a, b) => a.episodeNumber - b.episodeNumber);
  }, [detail]);

  if (selectedAnimeId === null) {
    return null;
  }

  const entry = detail?.entry ?? null;
  const totalCap =
    entry && entry.episodesTotal !== null && entry.episodesTotal > 0
      ? entry.episodesTotal
      : null;

  const clampEpisode = (value: number): number => {
    const safe = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
    return totalCap !== null ? Math.min(safe, totalCap) : safe;
  };

  const handleSaveTracking = async () => {
    if (!entry || isSavingTracking) return;
    setIsSavingTracking(true);
    try {
      const updated = await updateAnimeProgress(entry.id, {
        status,
        episodesWatched: clampEpisode(episodesWatched),
        score,
        notes: notes.trim(),
        isRewatching,
        numTimesRewatched: Math.max(0, Math.floor(numTimesRewatched)),
      });
      setDetail((prev) => (prev ? { ...prev, entry: updated } : prev));
      setStatus(updated.status);
      setEpisodesWatched(updated.episodesWatched);
      setScore(updated.score > 0 ? Math.round(updated.score) : 0);
      setNotes(updated.notes ?? "");
      setIsRewatching(Boolean(updated.isRewatching));
      setNumTimesRewatched(updated.numTimesRewatched ?? 0);
      addToast({
        title: "Changes saved",
        description: `${updated.title} updated.`,
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Failed to save changes",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setIsSavingTracking(false);
    }
  };

  const handleOpenRelated = (rel: RelatedMediaItem) => {
    if (rel.mediaType === "anime") {
      const tracked = animeList.find((a) => a.malId === rel.malId);
      if (tracked) {
        setSelectedAnimeId(tracked.id);
        return;
      }
    } else if (rel.mediaType === "manga") {
      const tracked = mangaList.find((m) => m.malId === rel.malId);
      if (tracked) {
        setSelectedAnimeId(null);
        setSelectedMangaId(tracked.id);
        return;
      }
    }
    void tauriApi.openExternalUrl(rel.url).catch(() => {
      window.open(rel.url, "_blank", "noopener,noreferrer");
    });
  };

  const handleAddAlias = () => {
    const trimmed = aliasDraft.trim();
    if (!trimmed) return;
    const exists = customAliases.some((a) => a.toLowerCase() === trimmed.toLowerCase());
    if (!exists) {
      setCustomAliases((prev) => [...prev, trimmed]);
    }
    setAliasDraft("");
  };

  const handleRemoveAlias = (aliasToRemove: string) => {
    setCustomAliases((prev) => prev.filter((a) => a !== aliasToRemove));
  };

  const handleBrowseFolder = async () => {
    try {
      const picked = await openDialog({
        directory: true,
        multiple: false,
        title: "Select Anime Folder",
        defaultPath: assignedFolder.trim() || undefined,
      });
      if (typeof picked === "string" && picked.trim()) {
        setAssignedFolder(picked);
      }
    } catch {
      addToast({
        title: "Folder picker unavailable",
        description: "Type or paste the folder path directly into Assigned Folder.",
        variant: "info",
      });
    }
  };

  const handleSaveOverrides = async () => {
    if (!entry || isSavingOverrides) return;
    setIsSavingOverrides(true);
    const trimmedFolder = assignedFolder.trim();
    const overridePayload = {
      animeId: entry.id,
      assignedFolder: trimmedFolder ? trimmedFolder : null,
      customAliases,
    };

    try {
      await tauriApi.setAnimeOverride(overridePayload);
      if (useAppStore.getState().selectedAnimeId === entry.id) {
        try {
          const refreshed = await tauriApi.getAnimeDetail(entry.id);
          if (useAppStore.getState().selectedAnimeId === entry.id) {
            setDetail((prev) => ({
              ...refreshed,
              cachedBannerPath: refreshed.cachedBannerPath ?? prev?.cachedBannerPath ?? null,
            }));
            setAssignedFolder(refreshed.override?.assignedFolder ?? "");
            setCustomAliases(refreshed.override?.customAliases ?? []);
            upsertAnimeEntry(refreshed.entry);
          }
        } catch {
          setDetail((prev) => (prev ? { ...prev, override: overridePayload } : prev));
        }
      }
      addToast({
        title: "Overrides saved",
        description: "Custom matching rules applied.",
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Failed to save overrides",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setIsSavingOverrides(false);
    }
  };

  const handlePlayFile = async (filePath: string) => {
    if (playingFilePath) return;
    setPlayingFilePath(filePath);
    try {
      await tauriApi.playLocalEpisode(filePath);
    } catch (err) {
      addToast({
        title: "Failed to launch media player",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setPlayingFilePath(null);
    }
  };

  const handleFindOnNyaa = () => {
    if (!entry) return;
    openTorrentsSearch(entry.title);
    setSelectedAnimeId(null);
  };

  const handleAddSimilar = async (catalogItem: CatalogAnime) => {
    const key = `${catalogItem.service}:${catalogItem.serviceId}`;
    if (addingSimilarKey !== null) return;
    setAddingSimilarKey(key);
    try {
      const saved = await tauriApi.addAnimeToList(catalogItem, "planToWatch");
      upsertAnimeEntry(saved);
      addToast({
        title: `Added ${saved.title}`,
        description: "Saved to Plan to Watch",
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

  const seasonLabel = entry ? formatSeasonLabel(entry.season, entry.seasonYear) : null;
  const malUrl = entry?.malId ? `https://myanimelist.net/anime/${entry.malId}` : null;
  const handleOpenMal = () => {
    if (!malUrl) return;
    void tauriApi.openExternalUrl(malUrl).catch(() => {
      window.open(malUrl, "_blank", "noopener,noreferrer");
    });
  };
  const bannerSrc =
    detail?.cachedBannerPath && !bannerErrored
      ? convertFileSrc(detail.cachedBannerPath)
      : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={entry ? entry.title : "Anime details"}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setSelectedAnimeId(null);
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#EDEDED]/[0.1] bg-[#19191B] shadow-[0_16px_48px_rgba(0,0,0,0.65)]">
        <button
          type="button"
          onClick={() => setSelectedAnimeId(null)}
          aria-label="Close modal"
          className="absolute top-4 right-4 z-30 flex h-8 w-8 items-center justify-center rounded-lg border border-[#EDEDED]/[0.1] bg-[#141415]/90 text-[#A1A1A6] transition-colors duration-150 hover:bg-[#232325] hover:text-[#EDEDED]"
        >
          <X strokeWidth={1.5} className="h-4 w-4" />
        </button>

        {isLoading && !entry ? (
          <div className="flex min-h-[320px] flex-col items-center justify-center gap-3 p-8 text-sm text-[#A1A1A6]">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#38A3B8] border-t-transparent" />
            <span>Loading details</span>
          </div>
        ) : loadError && !entry ? (
          <div className="flex min-h-[240px] flex-col items-center justify-center gap-3 p-8 text-center">
            <p className="text-sm font-medium text-[#E5484D]">{loadError}</p>
            <button
              type="button"
              onClick={() => setSelectedAnimeId(null)}
              className="h-9 rounded-lg border border-[#EDEDED]/[0.1] bg-[#232325] px-4 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#2B2B2E]"
            >
              Close
            </button>
          </div>
        ) : entry ? (
          <div className="flex-1 overflow-y-auto">
            <div className="relative min-h-[192px] overflow-hidden border-b border-[#EDEDED]/[0.08] bg-[#0F0F10]">
              <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                {bannerSrc ? (
                  <img
                    data-testid="detail-banner-image"
                    src={bannerSrc}
                    alt=""
                    onError={() => setBannerErrored(true)}
                    className="h-full w-full object-cover opacity-40"
                  />
                ) : (
                  <ReliablePoster
                    coverUrl={entry.coverUrl}
                    title={entry.title}
                    className="h-full w-full scale-105 opacity-25 blur-xl"
                  />
                )}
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
                      className={`rounded border px-2 py-0.5 text-xs font-normal ${STATUS_BADGE_CLASSES[entry.status]}`}
                    >
                      {ANIME_STATUS_LABELS[entry.status]}
                    </span>
                    {entry.airingStatus && (
                      <span
                        className={`rounded border px-2 py-0.5 text-xs font-normal ${AIRING_BADGE_CLASSES[entry.airingStatus]}`}
                      >
                        {AIRING_STATUS_LABELS[entry.airingStatus]}
                      </span>
                    )}
                    <span className="rounded border border-[#EDEDED]/[0.08] bg-[#232325] px-2 py-0.5 text-xs text-[#A1A1A6]">
                      {SERVICE_LABELS[entry.service]}
                    </span>
                    {seasonLabel && (
                      <span className="text-xs text-[#A1A1A6]">{seasonLabel}</span>
                    )}
                    {entry.studio && (
                      <span className="text-xs text-[#85858B]">· {entry.studio}</span>
                    )}
                  </div>

                  {entry.airingStatus === "currentlyAiring" && (() => {
                    const finale = estimateAiringFinale(entry);
                    return (
                      <p
                        data-testid="detail-airing-finale"
                        className="font-mono text-xs tabular-nums text-[#4CC38A]"
                      >
                        {finale
                          ? [
                              finale.episodesReleased !== null
                                ? `Ep ${finale.episodesReleased}${entry.episodesTotal ? `/${entry.episodesTotal}` : ""} aired`
                                : null,
                              `${finale.isEstimated ? "Est. finale" : "Finale"}: ${finale.formattedLong}`,
                              formatWeeksRemaining(finale.weeksRemaining),
                            ]
                              .filter(Boolean)
                              .join(" · ")
                          : "Est. finale: Unknown"}
                      </p>
                    );
                  })()}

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

                  {entry.synopsis ? (
                    <p
                      data-testid="detail-synopsis"
                      className="pt-2 whitespace-pre-line text-xs leading-relaxed text-[#A1A1A6]"
                    >
                      {entry.synopsis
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
                    <h3 className="text-sm font-medium text-[#EDEDED]">Tracking &amp; Progress</h3>
                    <span
                      className={`inline-flex items-center gap-1.5 rounded border border-[#EDEDED]/[0.1] bg-[#19191B] px-2.5 py-1 font-mono text-sm font-semibold tabular-nums ${getScoreColorClass(score)}`}
                    >
                      <ScoreIcon score={score} className="h-5 w-5" />
                      <span>{score > 0 ? String(Math.round(score)) : "Unscored"}</span>
                    </span>
                  </div>
                  <span className="font-mono text-xs tabular-nums text-[#A1A1A6]">
                    {episodesWatched} / {entry.episodesTotal ?? "?"} episodes
                  </span>
                </div>

                <DualProgressBar
                  watched={episodesWatched}
                  total={entry.episodesTotal}
                  localEpisodes={entry.localEpisodes}
                />

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <label className="block space-y-2">
                    <span className="text-xs text-[#85858B]">Status</span>
                    <select
                      aria-label="Status"
                      value={status}
                      onChange={(e) => setStatus(e.target.value as AnimeStatus)}
                      className="w-full rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 py-2 text-sm text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
                    >
                      {(Object.keys(ANIME_STATUS_LABELS) as AnimeStatus[]).map((key) => (
                        <option key={key} value={key}>
                          {ANIME_STATUS_LABELS[key]}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="space-y-2">
                    <label
                      htmlFor="detail-episodes-watched"
                      className="block text-xs text-[#85858B]"
                    >
                      Episodes Watched
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setEpisodesWatched((prev) => clampEpisode(prev - 1))}
                        className="h-9 rounded-lg border border-[#7289DA]/35 bg-[#7289DA]/14 px-3 font-mono text-xs font-medium text-[#94A7EB] transition-colors duration-150 hover:bg-[#7289DA]/24"
                      >
                        -1
                      </button>
                      <input
                        id="detail-episodes-watched"
                        aria-label="Episodes Watched"
                        type="number"
                        min={0}
                        max={totalCap ?? undefined}
                        value={episodesWatched}
                        onChange={(e) => setEpisodesWatched(clampEpisode(Number(e.target.value)))}
                        className="h-9 w-full rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 text-center font-mono text-sm tabular-nums text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setEpisodesWatched((prev) => clampEpisode(prev + 1))}
                        className="h-9 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/14 px-3 font-mono text-xs font-medium text-[#5CC2D6] transition-colors duration-150 hover:bg-[#38A3B8]/24"
                      >
                        +1
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <span className="flex items-center gap-1.5 text-xs text-[#85858B]">
                      <ScoreIcon score={score} className="h-4 w-4" />
                      <span>Score</span>
                    </span>
                    <ScoreSelect value={score} onChange={setScore} ariaLabel="Score" />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[#EDEDED]/[0.06] bg-[#19191B]/70 px-3.5 py-2.5">
                  <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs text-[#EDEDED]">
                    <input
                      type="checkbox"
                      aria-label="Rewatching"
                      checked={isRewatching}
                      onChange={(e) => setIsRewatching(e.target.checked)}
                      className="h-4 w-4 rounded border border-[#EDEDED]/20 bg-[#141415] accent-[#38A3B8]"
                    />
                    <RotateCcw strokeWidth={1.5} className="h-3.5 w-3.5 text-[#5CC2D6]" />
                    <span>Rewatching</span>
                  </label>

                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="detail-times-rewatched"
                      className="text-xs text-[#85858B]"
                    >
                      Times Rewatched
                    </label>
                    <button
                      type="button"
                      onClick={() => setNumTimesRewatched((prev) => Math.max(0, prev - 1))}
                      aria-label="Decrease times rewatched"
                      className="h-7 rounded border border-[#7289DA]/35 bg-[#7289DA]/14 px-2 font-mono text-xs text-[#94A7EB] transition-colors duration-150 hover:bg-[#7289DA]/24"
                    >
                      -1
                    </button>
                    <input
                      id="detail-times-rewatched"
                      aria-label="Times Rewatched"
                      type="number"
                      min={0}
                      value={numTimesRewatched}
                      onChange={(e) =>
                        setNumTimesRewatched(Math.max(0, Math.floor(Number(e.target.value) || 0)))
                      }
                      className="h-7 w-16 rounded border border-[#EDEDED]/[0.08] bg-[#141415] px-2 text-center font-mono text-xs tabular-nums text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setNumTimesRewatched((prev) => prev + 1)}
                      aria-label="Increase times rewatched"
                      className="h-7 rounded border border-[#38A3B8]/35 bg-[#38A3B8]/14 px-2 font-mono text-xs text-[#5CC2D6] transition-colors duration-150 hover:bg-[#38A3B8]/24"
                    >
                      +1
                    </button>
                  </div>
                </div>

                <label className="block space-y-2">
                  <span className="text-xs text-[#85858B]">Notes</span>
                  <textarea
                    aria-label="Notes"
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Personal notes, watch order, or audio track preference"
                    className="w-full rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 py-2 text-sm text-[#EDEDED] placeholder:text-[#85858B] focus:border-[#38A3B8]/70 focus:outline-none"
                  />
                </label>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => void handleSaveTracking()}
                    disabled={isSavingTracking}
                    className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-4 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform,opacity] duration-150 hover:bg-[#38A3B8]/26 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Save strokeWidth={1.5} className="h-4 w-4" />
                    {isSavingTracking ? "Saving" : "Save Changes"}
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

              <section className="rounded-xl border border-[#EDEDED]/[0.08] bg-[#141415]">
                <button
                  type="button"
                  aria-expanded={showOverrides}
                  onClick={() => setShowOverrides((prev) => !prev)}
                  className="flex w-full items-center justify-between gap-3 p-5 text-left transition-colors duration-150 hover:bg-[#19191B]/60"
                >
                  <div>
                    <h3 className="text-sm font-medium text-[#EDEDED]">
                      Manual Matching Overrides
                    </h3>
                    <p className="mt-0.5 text-xs text-[#85858B]">
                      Pin a local folder or custom title aliases for playback recognition
                    </p>
                  </div>
                  {showOverrides ? (
                    <ChevronDown strokeWidth={1.5} className="h-4 w-4 shrink-0 text-[#85858B]" />
                  ) : (
                    <ChevronRight strokeWidth={1.5} className="h-4 w-4 shrink-0 text-[#85858B]" />
                  )}
                </button>

                {showOverrides && (
                <div className="space-y-4 border-t border-[#EDEDED]/[0.08] p-5">

                <div className="space-y-2">
                  <label
                    htmlFor="detail-assigned-folder"
                    className="block text-xs text-[#85858B]"
                  >
                    Assigned Folder
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      id="detail-assigned-folder"
                      aria-label="Assigned Folder"
                      type="text"
                      value={assignedFolder}
                      onChange={(e) => setAssignedFolder(e.target.value)}
                      placeholder="D:\Anime\Sousou no Frieren"
                      className="h-9 min-w-[200px] flex-1 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 font-mono text-sm text-[#EDEDED] placeholder:text-[#85858B] focus:border-[#38A3B8]/70 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleBrowseFolder()}
                      className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-3 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#2B2B2E]"
                    >
                      <FolderOpen strokeWidth={1.5} className="h-4 w-4 text-[#A1A1A6]" />
                      Browse...
                    </button>
                    {assignedFolder && (
                      <button
                        type="button"
                        onClick={() => setAssignedFolder("")}
                        className="h-9 rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-3 text-xs font-medium text-[#A1A1A6] transition-colors duration-150 hover:bg-[#2B2B2E] hover:text-[#EDEDED]"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <label
                    htmlFor="detail-custom-alias"
                    className="block text-xs text-[#85858B]"
                  >
                    Custom Title Aliases
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="detail-custom-alias"
                      aria-label="Custom Title Alias"
                      type="text"
                      value={aliasDraft}
                      onChange={(e) => setAliasDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddAlias();
                        }
                      }}
                      placeholder="Add alternate title or fansub name"
                      className="h-9 flex-1 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 text-sm text-[#EDEDED] placeholder:text-[#85858B] focus:border-[#38A3B8]/70 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleAddAlias}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-3 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#2B2B2E]"
                    >
                      <Plus strokeWidth={1.5} className="h-4 w-4 text-[#A1A1A6]" />
                      Add
                    </button>
                  </div>

                  {customAliases.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {customAliases.map((alias) => (
                        <span
                          key={alias}
                          className="inline-flex items-center gap-1.5 rounded border border-[#7289DA]/30 bg-[#7289DA]/12 px-2 py-1 text-xs text-[#94A7EB]"
                        >
                          <span>{alias}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveAlias(alias)}
                            aria-label={`Remove alias ${alias}`}
                            className="rounded p-0.5 text-[#94A7EB]/80 transition-colors duration-150 hover:bg-[#7289DA]/20 hover:text-[#EDEDED]"
                          >
                            <X strokeWidth={1.5} className="h-3.5 w-3.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => void handleSaveOverrides()}
                    disabled={isSavingOverrides}
                    className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/14 px-4 text-xs font-medium text-[#5CC2D6] transition-colors duration-150 hover:bg-[#38A3B8]/24 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Save strokeWidth={1.5} className="h-4 w-4" />
                    {isSavingOverrides ? "Saving" : "Save Overrides"}
                  </button>
                </div>
                </div>
                )}
              </section>

              <section className="rounded-xl border border-[#EDEDED]/[0.08] bg-[#141415]">
                <div className="flex flex-wrap items-center justify-between gap-2 p-5">
                  <button
                    type="button"
                    aria-expanded={showLocalEpisodes}
                    onClick={() => setShowLocalEpisodes((prev) => !prev)}
                    className="flex flex-1 items-center gap-2 text-left"
                  >
                    {showLocalEpisodes ? (
                      <ChevronDown strokeWidth={1.5} className="h-4 w-4 shrink-0 text-[#85858B]" />
                    ) : (
                      <ChevronRight strokeWidth={1.5} className="h-4 w-4 shrink-0 text-[#85858B]" />
                    )}
                    <HardDrive strokeWidth={1.5} className="h-4 w-4 text-[#85858B]" />
                    <h3 className="text-sm font-medium text-[#EDEDED]">
                      Local Episodes ({sortedLocalFiles.length})
                    </h3>
                  </button>

                  <button
                    type="button"
                    onClick={handleFindOnNyaa}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-3 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#2B2B2E]"
                  >
                    <Download strokeWidth={1.5} className="h-4 w-4 text-[#A1A1A6]" />
                    Find on Nyaa
                  </button>
                </div>

                {showLocalEpisodes && (
                <div className="border-t border-[#EDEDED]/[0.08] p-5">

                {sortedLocalFiles.length === 0 ? (
                  <p className="text-xs text-[#85858B]">
                    No local episode files matched yet. Assign a folder above or configure library
                    folders in Settings.
                  </p>
                ) : (
                  <ul className="divide-y divide-[#EDEDED]/[0.08] overflow-hidden rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B]">
                    {sortedLocalFiles.map((file) => (
                      <li
                        key={`${file.episodeNumber}-${file.filePath}`}
                        className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="shrink-0 rounded border border-[#7289DA]/35 bg-[#7289DA]/14 px-2 py-0.5 font-mono font-medium tabular-nums text-[#94A7EB]">
                            Ep {file.episodeNumber}
                          </span>
                          <span
                            className="truncate font-medium text-[#EDEDED]"
                            title={file.filePath}
                          >
                            {extractFilename(file.filePath)}
                          </span>
                        </div>

                        <div className="flex shrink-0 items-center gap-3">
                          <span className="font-mono tabular-nums text-[#85858B]">
                            {formatFileSize(file.fileSize)}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handlePlayFile(file.filePath)}
                            disabled={playingFilePath === file.filePath}
                            className="inline-flex h-7 items-center gap-1.5 rounded border border-[#34B37E]/35 bg-[#34B37E]/14 px-2.5 text-xs font-medium text-[#4CC38A] transition-colors duration-150 hover:bg-[#34B37E]/24 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <Play strokeWidth={1.5} className="h-3.5 w-3.5 fill-current" />
                            Play
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                </div>
                )}
              </section>

              <section
                aria-label="Similar by theme and synopsis"
                className="space-y-3 rounded-xl border border-[#EDEDED]/[0.08] bg-[#141415] p-5"
              >
                <div className="flex items-center gap-2">
                  <Sparkles strokeWidth={1.5} className="h-4 w-4 text-[#5CC2D6]" />
                  <h3 className="text-sm font-medium text-[#EDEDED]">
                    Similar by theme &amp; synopsis
                  </h3>
                </div>

                {isLoadingSimilar ? (
                  <p className="text-xs text-[#85858B]">Finding similar titles...</p>
                ) : similarAnime.length === 0 ? (
                  <p className="text-xs text-[#85858B]">
                    No close theme matches available right now.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {similarAnime.map((rec) => {
                      const key = `${rec.anime.service}:${rec.anime.serviceId}`;
                      const existing = animeList.find(
                        (a) =>
                          (a.service === rec.anime.service &&
                            a.serviceId === rec.anime.serviceId) ||
                          (rec.anime.malId !== null && a.malId === rec.anime.malId),
                      );
                      return (
                        <div
                          key={key}
                          className="flex gap-3 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] p-2.5"
                        >
                          <div className="h-20 w-14 shrink-0 overflow-hidden rounded border border-[#EDEDED]/[0.08] bg-[#0F0F10]">
                            <ReliablePoster
                              coverUrl={rec.anime.coverUrl}
                              title={rec.anime.title}
                              className="h-full w-full"
                            />
                          </div>
                          <div className="flex min-w-0 flex-1 flex-col gap-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-xs font-medium tabular-nums text-[#5CC2D6]">
                                {rec.matchPercent}% match
                              </span>
                              {rec.anime.score !== null && rec.anime.score > 0 && (
                                <span className="font-mono text-xs tabular-nums text-[#85858B]">
                                  {rec.anime.score.toFixed(1)}
                                </span>
                              )}
                            </div>
                            <p className="line-clamp-1 text-xs font-medium text-[#EDEDED]">
                              {rec.anime.title}
                            </p>
                            {rec.reasons.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {rec.reasons.slice(0, 3).map((reason) => (
                                  <span
                                    key={reason}
                                    className="rounded border border-[#7289DA]/30 bg-[#7289DA]/14 px-1.5 py-0.5 text-[11px] text-[#94A7EB]"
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
                                  onClick={() => setSelectedAnimeId(existing.id)}
                                  className="inline-flex h-7 items-center gap-1 rounded border border-[#7289DA]/35 bg-[#7289DA]/14 px-2 text-xs font-medium text-[#94A7EB] transition-colors duration-150 hover:bg-[#7289DA]/24"
                                >
                                  <CheckCircle2 strokeWidth={1.5} className="h-3.5 w-3.5" />
                                  <span>In List</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => void handleAddSimilar(rec.anime)}
                                  disabled={addingSimilarKey !== null}
                                  className="inline-flex h-7 items-center gap-1 rounded border border-[#38A3B8]/35 bg-[#38A3B8]/14 px-2 text-xs font-medium text-[#5CC2D6] transition-colors duration-150 hover:bg-[#38A3B8]/24 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  <span>
                                    {addingSimilarKey === key ? "Adding" : "+ Plan to Watch"}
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
        ) : null}
      </div>
    </div>
  );
}
