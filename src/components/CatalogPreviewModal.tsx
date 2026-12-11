import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Download, ExternalLink, X } from "lucide-react";
import { AIRING_BADGE_CLASSES, formatSeasonLabel } from "../lib/animeHelpers";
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
import { RelatedEntriesSection } from "./RelatedEntriesSection";
import { ReliablePoster } from "./ReliablePoster";
import { ScoreIcon, getScoreColorClass } from "./ScoreIcon";

function stripHtmlTags(text: string): string {
  return text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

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
            setResolvedSynopsis(text.trim());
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

  if (!activeItem || !mediaType) {
    return null;
  }

  const malUrl = activeItem.malId
    ? `https://myanimelist.net/${mediaType}/${activeItem.malId}`
    : null;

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
    if (rel.mediaType === "anime") {
      const tracked = animeList.find((a) => a.malId === rel.malId);
      if (tracked) {
        closeModal();
        setSelectedAnimeId(tracked.id);
        return;
      }
    } else if (rel.mediaType === "manga") {
      const tracked = mangaList.find((m) => m.malId === rel.malId);
      if (tracked) {
        closeModal();
        setSelectedMangaId(tracked.id);
        return;
      }
    }
    handleOpenExternal(rel.url);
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="relative flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#EDEDED]/[0.1] bg-[#19191B] shadow-[0_16px_48px_rgba(0,0,0,0.65)]">
        <button
          type="button"
          onClick={closeModal}
          aria-label="Close preview modal"
          className="absolute top-4 right-4 z-30 flex h-8 w-8 items-center justify-center rounded-lg border border-[#EDEDED]/[0.1] bg-[#141415]/90 text-[#A1A1A6] transition-colors duration-150 hover:bg-[#232325] hover:text-[#EDEDED]"
        >
          <X strokeWidth={1.5} className="h-4 w-4" />
        </button>

        <div className="flex-1 overflow-y-auto">
          <div className="relative min-h-[192px] overflow-hidden border-b border-[#EDEDED]/[0.08] bg-[#0F0F10]">
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              <ReliablePoster
                coverUrl={activeItem.coverUrl}
                title={activeItem.title}
                className="h-full w-full scale-105 opacity-25 blur-xl"
              />
            </div>
            <div className="absolute inset-0 bg-gradient-to-t from-[#19191B] via-[#19191B]/75 to-[#0F0F10]/40" />

            <div className="relative flex flex-col gap-5 p-6 sm:flex-row sm:items-end">
              {malUrl ? (
                <button
                  type="button"
                  onClick={() => handleOpenExternal(malUrl)}
                  title="Click to open in MyAnimeList"
                  aria-label={`Open ${activeItem.title} on MyAnimeList`}
                  className="group flex shrink-0 flex-col items-center gap-1.5 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5CC2D6]/70"
                >
                  <div className="h-44 w-28 overflow-hidden rounded-xl border border-[#EDEDED]/[0.12] bg-[#0F0F10] transition-colors duration-150 group-hover:border-[#38A3B8]/70 sm:h-48 sm:w-32">
                    <ReliablePoster
                      coverUrl={activeItem.coverUrl}
                      title={activeItem.title}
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
                      className={`rounded border px-2 py-0.5 text-xs font-normal ${AIRING_BADGE_CLASSES[previewAnime.airingStatus]}`}
                    >
                      {AIRING_STATUS_LABELS[previewAnime.airingStatus]}
                    </span>
                  )}
                  {previewManga?.publishingStatus && (
                    <span
                      className={`rounded border px-2 py-0.5 text-xs font-normal ${PUBLISHING_BADGE_CLASSES[previewManga.publishingStatus]}`}
                    >
                      {PUBLISHING_STATUS_LABELS[previewManga.publishingStatus]}
                    </span>
                  )}
                  {activeItem.score !== null && activeItem.score > 0 && (
                    <span
                      className={`inline-flex items-center gap-1.5 rounded border border-[#EDEDED]/[0.1] bg-[#141415]/90 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums ${getScoreColorClass(activeItem.score)}`}
                    >
                      <ScoreIcon score={activeItem.score} className="h-4 w-4" />
                      {activeItem.score.toFixed(1)}
                    </span>
                  )}
                  {previewAnime?.episodesTotal !== null && previewAnime?.episodesTotal !== undefined && (
                    <span className="font-mono text-xs tabular-nums text-[#A1A1A6]">
                      {previewAnime.episodesTotal} eps
                    </span>
                  )}
                  {seasonLabel && <span className="text-xs text-[#A1A1A6]">{seasonLabel}</span>}
                  {previewAnime?.studio && (
                    <span className="text-xs text-[#85858B]">· {previewAnime.studio}</span>
                  )}
                  {mediaTypeLabel && (
                    <span className="text-xs text-[#A1A1A6]">{mediaTypeLabel}</span>
                  )}
                  {previewManga?.chaptersTotal !== null && previewManga?.chaptersTotal !== undefined && (
                    <span className="font-mono text-xs tabular-nums text-[#A1A1A6]">
                      {previewManga.chaptersTotal} ch
                    </span>
                  )}
                  {previewManga?.volumesTotal !== null && previewManga?.volumesTotal !== undefined && (
                    <span className="font-mono text-xs tabular-nums text-[#A1A1A6]">
                      {previewManga.volumesTotal} vol
                    </span>
                  )}
                </div>

                <h2 className="text-2xl font-medium leading-tight text-[#EDEDED]">
                  {activeItem.title}
                </h2>

                {activeItem.titleEnglish &&
                  activeItem.titleEnglish.toLowerCase() !== activeItem.title.toLowerCase() && (
                    <p className="text-xs text-[#A1A1A6]">{activeItem.titleEnglish}</p>
                  )}

                {previewManga && previewManga.authors.length > 0 && (
                  <p className="text-xs text-[#85858B]">
                    By {previewManga.authors.join(", ")}
                  </p>
                )}

                {activeItem.genres.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {activeItem.genres.map((genre) => (
                      <span
                        key={genre}
                        className="rounded border border-[#EDEDED]/[0.08] bg-[#141415]/80 px-2 py-0.5 text-xs text-[#A1A1A6]"
                      >
                        {genre}
                      </span>
                    ))}
                  </div>
                )}

                {resolvedSynopsis ? (
                  <p
                    data-testid="catalog-preview-synopsis"
                    className="pt-2 text-xs leading-relaxed text-[#A1A1A6]"
                  >
                    {resolvedSynopsis}
                  </p>
                ) : isLoadingSynopsis ? (
                  <p className="pt-2 text-xs text-[#85858B]">Loading description...</p>
                ) : null}
              </div>
            </div>
          </div>

          <div className="space-y-5 p-6">
            <div className="flex flex-wrap items-center gap-2">
              {previewAnime ? (
                existingAnime ? (
                  <button
                    type="button"
                    onClick={() => {
                      closeModal();
                      setSelectedAnimeId(existingAnime.id);
                    }}
                    className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#7289DA]/35 bg-[#7289DA]/16 px-4 text-xs font-medium text-[#94A7EB] transition-colors duration-150 hover:bg-[#7289DA]/26"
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
                      className="inline-flex h-9 items-center justify-center rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-4 text-xs font-medium text-[#5CC2D6] transition-colors duration-150 hover:bg-[#38A3B8]/26 disabled:opacity-50"
                    >
                      {adding === "watching" ? "Adding" : "+ Currently Watching"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleAddAnime("planToWatch")}
                      disabled={adding !== null}
                      className="inline-flex h-9 items-center justify-center rounded-lg border border-[#EDEDED]/[0.1] bg-[#232325] px-4 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#2B2B2E] disabled:opacity-50"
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
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#7289DA]/35 bg-[#7289DA]/16 px-4 text-xs font-medium text-[#94A7EB] transition-colors duration-150 hover:bg-[#7289DA]/26"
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
                    className="inline-flex h-9 items-center justify-center rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-4 text-xs font-medium text-[#5CC2D6] transition-colors duration-150 hover:bg-[#38A3B8]/26 disabled:opacity-50"
                  >
                    {adding === "reading" ? "Adding" : "+ Reading"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAddManga("planToRead")}
                    disabled={adding !== null}
                    className="inline-flex h-9 items-center justify-center rounded-lg border border-[#EDEDED]/[0.1] bg-[#232325] px-4 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#2B2B2E] disabled:opacity-50"
                  >
                    {adding === "planToRead" ? "Adding" : "+ Plan to Read"}
                  </button>
                </>
              )}

              {previewAnime && (
                <button
                  type="button"
                  onClick={() => {
                    closeModal();
                    openTorrentsSearch(previewAnime.title);
                  }}
                  className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-3 text-xs font-medium text-[#A1A1A6] transition-colors duration-150 hover:bg-[#2B2B2E] hover:text-[#EDEDED]"
                >
                  <Download strokeWidth={1.5} className="h-3.5 w-3.5" />
                  <span>Find on Nyaa</span>
                </button>
              )}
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
