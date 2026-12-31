import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Download,
  ExternalLink,
  PlayCircle,
  X,
} from "lucide-react";
import {
  AIRING_BADGE_CLASSES,
  formatMalDateRange,
  formatSeasonLabel,
  stripHtmlTags,
} from "../lib/animeHelpers";
import { PUBLISHING_BADGE_CLASSES, formatMediaType } from "../lib/mangaHelpers";
import { tauriApi } from "../lib/tauri";
import {
  AIRING_STATUS_LABELS,
  ANIME_STATUS_LABELS,
  MANGA_STATUS_LABELS,
  PUBLISHING_STATUS_LABELS,
  type AnimeStatus,
  type MangaStatus,
  type RelatedMediaItem,
} from "../lib/types";
import { useAppStore } from "../store/appStore";
import { CopyTitleButton } from "./CopyTitleButton";
import { RelatedEntriesSection, openRelatedMediaInApp } from "./RelatedEntriesSection";
import { ReliablePoster } from "./ReliablePoster";
import { ScoreIcon, getScoreColorClass } from "./ScoreIcon";

export function CatalogPreviewModal() {
  const previewAnime = useAppStore((s) => s.previewCatalogAnime);
  const previewManga = useAppStore((s) => s.previewCatalogManga);
  const setPreviewCatalogAnime = useAppStore((s) => s.setPreviewCatalogAnime);
  const setPreviewCatalogManga = useAppStore((s) => s.setPreviewCatalogManga);
  const animeList = useAppStore((s) => s.animeList);
  const mangaList = useAppStore((s) => s.mangaList);
  const upsertAnimeEntry = useAppStore((s) => s.upsertAnimeEntry);
  const upsertMangaEntry = useAppStore((s) => s.upsertMangaEntry);
  const setSelectedAnimeId = useAppStore((s) => s.setSelectedAnimeId);
  const setSelectedMangaId = useAppStore((s) => s.setSelectedMangaId);
  const openTorrentsSearch = useAppStore((s) => s.openTorrentsSearch);
  const addToast = useAppStore((s) => s.addToast);

  const [adding, setAdding] = useState<string | null>(null);
  const [resolvedSynopsis, setResolvedSynopsis] = useState<string | null>(null);
  const [isLoadingSynopsis, setIsLoadingSynopsis] = useState(false);
  const [relatedTitles, setRelatedTitles] = useState<RelatedMediaItem[]>([]);
  const [isLoadingRelated, setIsLoadingRelated] = useState(false);

  const mediaType: "anime" | "manga" | null = previewAnime
    ? "anime"
    : previewManga
      ? "manga"
      : null;
  const activeItem = previewAnime ?? previewManga;

  const closeModal = () => {
    setPreviewCatalogAnime(null);
    setPreviewCatalogManga(null);
  };

  useEffect(() => {
    if (!activeItem || !mediaType) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeModal();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeItem, mediaType]);

  useEffect(() => {
    if (!activeItem || !mediaType) {
      setResolvedSynopsis(null);
      setIsLoadingSynopsis(false);
      setRelatedTitles([]);
      setIsLoadingRelated(false);
      return;
    }

    let cancelled = false;
    const malId = activeItem.malId;
    const initialSynopsis = activeItem.synopsis ? stripHtmlTags(activeItem.synopsis) : null;
    setResolvedSynopsis(initialSynopsis);

    if (!initialSynopsis && malId) {
      setIsLoadingSynopsis(true);
      void tauriApi
        .resolveCatalogSynopsis(mediaType, malId)
        .then((text) => {
          if (!cancelled && text && text.trim()) {
            setResolvedSynopsis(stripHtmlTags(text));
          }
        })
        .catch(() => {
          // Ignore lazy synopsis errors
        })
        .finally(() => {
          if (!cancelled) setIsLoadingSynopsis(false);
        });
    } else {
      setIsLoadingSynopsis(false);
    }

    if (malId) {
      setIsLoadingRelated(true);
      setRelatedTitles([]);
      void tauriApi
        .getRelatedTitles(mediaType, malId)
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

    return () => {
      cancelled = true;
    };
  }, [activeItem, mediaType]);

  const existingAnime = useMemo(() => {
    if (!previewAnime) return null;
    return (
      animeList.find(
        (entry) =>
          (entry.service === previewAnime.service &&
            entry.serviceId === previewAnime.serviceId) ||
          (previewAnime.malId !== null && entry.malId === previewAnime.malId),
      ) ?? null
    );
  }, [animeList, previewAnime]);

  const existingManga = useMemo(() => {
    if (!previewManga) return null;
    return (
      mangaList.find(
        (entry) =>
          (entry.service === previewManga.service &&
            entry.serviceId === previewManga.serviceId) ||
          (previewManga.malId !== null && entry.malId === previewManga.malId),
      ) ?? null
    );
  }, [mangaList, previewManga]);

  const untrackedPrequels = useMemo(() => {
    if (!previewAnime || relatedTitles.length === 0) return [];
    return relatedTitles.filter((item) => {
      if (item.mediaType !== "anime") return false;
      if (item.relation.trim().toLowerCase() !== "prequel") return false;
      const isTracked = animeList.some(
        (entry) =>
          (entry.malId !== null && entry.malId === item.malId) ||
          entry.serviceId === String(item.malId),
      );
      return !isTracked;
    });
  }, [animeList, previewAnime, relatedTitles]);

  if (!activeItem || !mediaType) {
    return null;
  }

  const malUrl = activeItem.malId
    ? `https://myanimelist.net/${mediaType}/${activeItem.malId}`
    : null;
  const trailerSearchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(
    `${activeItem.title} ${mediaType === "anime" ? "anime official trailer PV" : "manga PV trailer"}`,
  )}`;

  const handleOpenExternal = (url: string) => {
    void tauriApi.openExternalUrl(url).catch(() => {
      window.open(url, "_blank", "noopener,noreferrer");
    });
  };

  const handleAddAnime = async (status: AnimeStatus) => {
    if (!previewAnime || adding) return;
    setAdding(status);
    try {
      const saved = await tauriApi.addAnimeToList(previewAnime, status);
      upsertAnimeEntry(saved);
      addToast({
        title: `Added ${saved.title}`,
        description: `Saved to ${ANIME_STATUS_LABELS[status]}`,
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: `Failed to add ${previewAnime.title}`,
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setAdding(null);
    }
  };

  const handleAddManga = async (status: MangaStatus) => {
    if (!previewManga || adding) return;
    setAdding(status);
    try {
      const saved = await tauriApi.addMangaToList(previewManga, status);
      upsertMangaEntry(saved);
      addToast({
        title: `Added ${saved.title}`,
        description: `Saved to ${MANGA_STATUS_LABELS[status]}`,
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: `Failed to add ${previewManga.title}`,
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setAdding(null);
    }
  };

  const handleOpenRelated = (rel: RelatedMediaItem) => {
    openRelatedMediaInApp(rel);
  };

  const seasonLabel = previewAnime
    ? formatSeasonLabel(previewAnime.season, previewAnime.seasonYear)
    : null;
  const mediaTypeLabel = previewManga ? formatMediaType(previewManga.mediaType) : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={activeItem.title}
      onClick={(e) => {
        if (e.target === e.currentTarget) closeModal();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#04090D]/80 p-4 backdrop-blur-[2px]"
    >
      <div className="mineral-panel relative flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden shadow-[0_22px_58px_rgba(2,7,11,0.82)]">
        <button
          type="button"
          onClick={closeModal}
          aria-label="Close preview modal"
          className="gem-btn gem-btn-sm absolute top-4 right-4 z-30 h-8 w-8 text-[#9BB0BE] hover:text-[#EDF4F7]"
        >
          <X strokeWidth={1.5} className="h-4 w-4" />
        </button>

        <div className="flex-1 overflow-y-auto">
          <div className="relative min-h-[192px] overflow-hidden border-b border-[#76C6D8]/[0.14] bg-[#0A1014]">
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              <ReliablePoster
                coverUrl={activeItem.coverUrl}
                title={activeItem.title}
                className="h-full w-full scale-105 opacity-25 blur-xl"
              />
            </div>
            <div className="absolute inset-0 bg-gradient-to-t from-[#121C24] via-[#121C24]/78 to-[#0A1014]/45" />

            <div className="relative flex flex-col gap-5 p-6 sm:flex-row sm:items-end">
              {malUrl ? (
                <button
                  type="button"
                  onClick={() => handleOpenExternal(malUrl)}
                  title="Click to open in MyAnimeList"
                  aria-label={`Open ${activeItem.title} on MyAnimeList`}
                  className="group flex shrink-0 flex-col items-center gap-1.5 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#67D0E4]/70"
                >
                  <div className="h-44 w-28 overflow-hidden rounded border border-[#76C6D8]/24 bg-[#0A1014] transition-colors duration-150 group-hover:border-[#5CC2D6]/75 sm:h-48 sm:w-32">
                    <ReliablePoster
                      coverUrl={activeItem.coverUrl}
                      title={activeItem.title}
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
                    coverUrl={activeItem.coverUrl}
                    title={activeItem.title}
                    className="h-full w-full"
                  />
                </div>
              )}

              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  {previewAnime?.airingStatus && (
                    <span
                      className={`mineral-clasp border px-2 py-0.5 text-xs font-medium ${AIRING_BADGE_CLASSES[previewAnime.airingStatus]}`}
                    >
                      {AIRING_STATUS_LABELS[previewAnime.airingStatus]}
                    </span>
                  )}
                  {previewManga?.publishingStatus && (
                    <span
                      className={`mineral-clasp border px-2 py-0.5 text-xs font-medium ${PUBLISHING_BADGE_CLASSES[previewManga.publishingStatus]}`}
                    >
                      {PUBLISHING_STATUS_LABELS[previewManga.publishingStatus]}
                    </span>
                  )}
                  {activeItem.score !== null && activeItem.score > 0 && (
                    <span
                      className={`mineral-clasp inline-flex items-center gap-1.5 border border-[#76C6D8]/25 bg-[#0A1014]/92 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums ${getScoreColorClass(activeItem.score)}`}
                    >
                      <ScoreIcon score={activeItem.score} className="h-4 w-4" />
                      {activeItem.score.toFixed(1)}
                    </span>
                  )}
                  {previewAnime?.episodesTotal !== null && previewAnime?.episodesTotal !== undefined && (
                    <span className="font-mono text-xs tabular-nums text-[#9BB0BE]">
                      {previewAnime.episodesTotal} eps
                    </span>
                  )}
                  {seasonLabel && <span className="text-xs text-[#9BB0BE]">{seasonLabel}</span>}
                  {previewAnime?.studio && (
                    <span className="text-xs text-[#758D9D]">· {previewAnime.studio}</span>
                  )}
                  {mediaTypeLabel && (
                    <span className="text-xs text-[#9BB0BE]">{mediaTypeLabel}</span>
                  )}
                  {previewManga?.chaptersTotal !== null && previewManga?.chaptersTotal !== undefined && (
                    <span className="font-mono text-xs tabular-nums text-[#9BB0BE]">
                      {previewManga.chaptersTotal} ch
                    </span>
                  )}
                  {previewManga?.volumesTotal !== null && previewManga?.volumesTotal !== undefined && (
                    <span className="font-mono text-xs tabular-nums text-[#9BB0BE]">
                      {previewManga.volumesTotal} vol
                    </span>
                  )}
                </div>

                {previewAnime && (() => {
                  const airedRange = formatMalDateRange(
                    previewAnime.startDate,
                    previewAnime.endDate,
                    {
                      isSingleRelease:
                        previewAnime.airingStatus === "finishedAiring" &&
                        previewAnime.episodesTotal === 1,
                    },
                  );
                  return airedRange ? (
                    <p
                      data-testid="preview-airing-dates"
                      className="text-xs text-[#9BB0BE]"
                    >
                      <span className="text-[#758D9D]">Aired:</span>{" "}
                      <span className="font-mono tabular-nums text-[#D4E4EC]">
                        {airedRange}
                      </span>
                    </p>
                  ) : null;
                })()}

                {previewManga && (() => {
                  const publishedRange = formatMalDateRange(
                    previewManga.startDate,
                    previewManga.endDate,
                  );
                  return publishedRange ? (
                    <p
                      data-testid="preview-publishing-dates"
                      className="text-xs text-[#9BB0BE]"
                    >
                      <span className="text-[#758D9D]">Published:</span>{" "}
                      <span className="font-mono tabular-nums text-[#D4E4EC]">
                        {publishedRange}
                      </span>
                    </p>
                  ) : null;
                })()}

                <div className="flex items-start gap-2 pr-8">
                  <h2 className="font-display text-2xl font-semibold leading-tight text-[#EDF4F7]">
                    {activeItem.title}
                  </h2>
                  <CopyTitleButton title={activeItem.title} className="mt-0.5" />
                </div>

                {activeItem.titleEnglish &&
                  activeItem.titleEnglish.toLowerCase() !== activeItem.title.toLowerCase() && (
                    <p className="text-xs text-[#9BB0BE]">{activeItem.titleEnglish}</p>
                  )}

                {previewManga && previewManga.authors.length > 0 && (
                  <p className="text-xs text-[#758D9D]">
                    By {previewManga.authors.join(", ")}
                  </p>
                )}

                {activeItem.genres.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {activeItem.genres.map((genre) => (
                      <span
                        key={genre}
                        className="mineral-clasp border border-[#76C6D8]/16 bg-[#0B1217]/90 px-2 py-0.5 text-xs text-[#9BB0BE]"
                      >
                        {genre}
                      </span>
                    ))}
                  </div>
                )}

                {resolvedSynopsis ? (
                  <p
                    data-testid="catalog-preview-synopsis"
                    className="pt-2 text-xs leading-relaxed text-[#9BB0BE]"
                  >
                    {resolvedSynopsis}
                  </p>
                ) : isLoadingSynopsis ? (
                  <p className="pt-2 text-xs text-[#758D9D]">Loading description...</p>
                ) : null}
              </div>
            </div>
          </div>

          <div className="space-y-5 p-6">
            {previewAnime && untrackedPrequels.length > 0 && (
              <div
                data-testid="requires-prequel-warning"
                className="flex flex-wrap items-center gap-2 rounded border border-[#D9A14A]/35 bg-[#362814]/55 px-3 py-2 text-xs text-[#ECC06D]"
              >
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <AlertTriangle strokeWidth={1.75} className="h-3.5 w-3.5 shrink-0" />
                  <span>Requires prequel</span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {untrackedPrequels.map((prequel) => (
                    <button
                      key={`prequel-${prequel.malId}`}
                      type="button"
                      onClick={() => handleOpenRelated(prequel)}
                      title={`Jump to prequel: ${prequel.title}`}
                      className="mineral-clasp inline-flex items-center gap-1 border border-[#D9A14A]/45 bg-[#261B0D] px-2 py-0.5 text-xs font-medium text-[#F5D38E] transition-colors duration-150 hover:border-[#F5D38E]/70 hover:bg-[#3A2913] hover:text-[#FFF1CF]"
                    >
                      <span className="max-w-[260px] truncate">{prequel.title}</span>
                      <ArrowUpRight strokeWidth={1.75} className="h-3 w-3 shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {previewAnime ? (
                existingAnime ? (
                  <button
                    type="button"
                    onClick={() => {
                      closeModal();
                      setSelectedAnimeId(existingAnime.id);
                    }}
                    className="gem-btn gem-btn-sapphire h-9 gap-2 px-4 text-xs"
                  >
                    <CheckCircle2 strokeWidth={1.5} className="h-4 w-4" />
                    <span>
                      In List · {ANIME_STATUS_LABELS[existingAnime.status]} (Open Details)
                    </span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleAddAnime("watching")}
                      disabled={adding !== null}
                      className="gem-btn gem-btn-beryl h-9 px-4 text-xs"
                    >
                      {adding === "watching" ? "Adding" : "+ Currently Watching"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleAddAnime("planToWatch")}
                      disabled={adding !== null}
                      className="gem-btn h-9 px-4 text-xs"
                    >
                      {adding === "planToWatch" ? "Adding" : "+ Plan to Watch"}
                    </button>
                  </>
                )
              ) : existingManga ? (
                <button
                  type="button"
                  onClick={() => {
                    closeModal();
                    setSelectedMangaId(existingManga.id);
                  }}
                  className="gem-btn gem-btn-sapphire h-9 gap-2 px-4 text-xs"
                >
                  <CheckCircle2 strokeWidth={1.5} className="h-4 w-4" />
                  <span>
                    In List · {MANGA_STATUS_LABELS[existingManga.status]} (Open Details)
                  </span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void handleAddManga("reading")}
                    disabled={adding !== null}
                    className="gem-btn gem-btn-beryl h-9 px-4 text-xs"
                  >
                    {adding === "reading" ? "Adding" : "+ Reading"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAddManga("planToRead")}
                    disabled={adding !== null}
                    className="gem-btn h-9 px-4 text-xs"
                  >
                    {adding === "planToRead" ? "Adding" : "+ Plan to Read"}
                  </button>
                </>
              )}

              <div className="ml-auto flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenExternal(trailerSearchUrl)}
                  aria-label={`Watch ${activeItem.title} trailer on YouTube`}
                  title="Search official trailer / PV on YouTube"
                  className="gem-btn h-9 gap-1.5 px-3.5 text-xs"
                >
                  <PlayCircle strokeWidth={1.5} className="h-3.5 w-3.5 text-[#67D0E4]" />
                  <span>Trailer / PV</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    closeModal();
                    if (previewAnime) {
                      openTorrentsSearch(previewAnime.title);
                    } else if (previewManga) {
                      openTorrentsSearch(previewManga.title, "3_1");
                    }
                  }}
                  className="gem-btn h-9 gap-1.5 px-3.5 text-xs"
                >
                  <Download strokeWidth={1.5} className="h-3.5 w-3.5" />
                  <span>Find on Nyaa</span>
                </button>
              </div>
            </div>

            {activeItem.malId && (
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
