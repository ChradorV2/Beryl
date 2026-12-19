import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  GitBranch,
  Info,
  Plus,
} from "lucide-react";
import { tauriApi } from "../lib/tauri";
import type {
  AnimeEntry,
  AnimeStatus,
  CatalogAnime,
  CatalogManga,
  MangaEntry,
  MangaStatus,
  RelatedMediaItem,
  ServiceKind,
} from "../lib/types";
import { useAppStore } from "../store/appStore";
import { AnimeContextMenu } from "./AnimeContextMenu";
import { MangaContextMenu } from "./MangaContextMenu";
import { ReliablePoster } from "./ReliablePoster";

export interface RelatedEntriesSectionProps {
  items: RelatedMediaItem[];
  isLoading: boolean;
  animeList: AnimeEntry[];
  mangaList: MangaEntry[];
  onSelect?: (item: RelatedMediaItem) => void;
}

const INITIAL_VISIBLE = 6;

function buildCatalogAnimeFromRelated(
  rel: RelatedMediaItem,
  service: ServiceKind,
): CatalogAnime {
  return {
    service,
    serviceId: String(rel.malId),
    malId: rel.malId,
    title: rel.title,
    titleEnglish: null,
    synopsis: null,
    episodesTotal: null,
    score: null,
    genres: [],
    studio: null,
    season: null,
    seasonYear: null,
    coverUrl: rel.coverUrl ?? null,
    bannerUrl: null,
    airingStatus: null,
    startDate: null,
    endDate: null,
  };
}

function buildCatalogMangaFromRelated(
  rel: RelatedMediaItem,
  service: ServiceKind,
): CatalogManga {
  return {
    service,
    serviceId: String(rel.malId),
    malId: rel.malId,
    title: rel.title,
    titleEnglish: null,
    synopsis: null,
    chaptersTotal: null,
    volumesTotal: null,
    score: null,
    genres: [],
    authors: [],
    mediaType: rel.format ?? null,
    publishingStatus: null,
    startDate: null,
    endDate: null,
    coverUrl: rel.coverUrl ?? null,
  };
}

export function openRelatedMediaInApp(rel: RelatedMediaItem): void {
  const store = useAppStore.getState();
  const activeService: ServiceKind = store.settings?.activeService ?? "myAnimeList";

  if (rel.mediaType === "anime") {
    const tracked = store.animeList.find((a) => a.malId === rel.malId);
    if (tracked) {
      store.setSelectedMangaId(null);
      store.setPreviewCatalogAnime(null);
      store.setPreviewCatalogManga(null);
      store.setSelectedAnimeId(tracked.id);
      return;
    }
    store.setSelectedAnimeId(null);
    store.setSelectedMangaId(null);
    store.setPreviewCatalogManga(null);
    store.setPreviewCatalogAnime(buildCatalogAnimeFromRelated(rel, activeService));
    return;
  }

  const trackedManga = store.mangaList.find((m) => m.malId === rel.malId);
  if (trackedManga) {
    store.setSelectedAnimeId(null);
    store.setPreviewCatalogAnime(null);
    store.setPreviewCatalogManga(null);
    store.setSelectedMangaId(trackedManga.id);
    return;
  }
  store.setSelectedAnimeId(null);
  store.setSelectedMangaId(null);
  store.setPreviewCatalogAnime(null);
  store.setPreviewCatalogManga(buildCatalogMangaFromRelated(rel, activeService));
}

function openExternalUrl(url: string): void {
  if (!url) return;
  void tauriApi.openExternalUrl(url).catch(() => {
    window.open(url, "_blank", "noopener,noreferrer");
  });
}

interface RelatedItemContextMenuProps {
  item: RelatedMediaItem;
  isTracked: boolean;
  x: number;
  y: number;
  onClose: () => void;
  onViewDetails: () => void;
}

function RelatedItemContextMenu({
  item,
  isTracked,
  x,
  y,
  onClose,
  onViewDetails,
}: RelatedItemContextMenuProps) {
  const settings = useAppStore((s) => s.settings);
  const upsertAnimeEntry = useAppStore((s) => s.upsertAnimeEntry);
  const upsertMangaEntry = useAppStore((s) => s.upsertMangaEntry);
  const openTorrentsSearch = useAppStore((s) => s.openTorrentsSearch);
  const addToast = useAppStore((s) => s.addToast);

  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = menuRef.current;
    const width = el?.offsetWidth || 236;
    const height = el?.offsetHeight || 220;
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    const maxTop = Math.max(8, window.innerHeight - height - 8);
    setPos({
      left: Math.min(Math.max(8, x), maxLeft),
      top: Math.min(Math.max(8, y), maxTop),
    });
  }, [x, y]);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    const handleScroll = () => onClose();
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [onClose]);

  const activeService: ServiceKind = settings?.activeService ?? "myAnimeList";

  const handleAddAnime = async (status: AnimeStatus) => {
    onClose();
    try {
      const saved = await tauriApi.addAnimeToList(
        buildCatalogAnimeFromRelated(item, activeService),
        status,
      );
      upsertAnimeEntry(saved);
      addToast({
        title: `Added ${item.title}`,
        description: status === "watching" ? "Added to Watching" : "Added to Plan to Watch",
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Failed to add anime",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  };

  const handleAddManga = async (status: MangaStatus) => {
    onClose();
    try {
      const saved = await tauriApi.addMangaToList(
        buildCatalogMangaFromRelated(item, activeService),
        status,
      );
      upsertMangaEntry(saved);
      addToast({
        title: `Added ${item.title}`,
        description: status === "reading" ? "Added to Reading" : "Added to Plan to Read",
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Failed to add manga",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  };

  const itemClass =
    "flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-xs text-[#EDF4F7] transition-colors duration-100 hover:bg-[#1B2933]";

  const content = (
    <div
      ref={menuRef}
      role="menu"
      aria-label={`${item.title} actions`}
      style={{ left: pos.left, top: pos.top }}
      className="mineral-panel fixed z-[70] w-60 overflow-hidden py-1.5 shadow-[0_18px_44px_rgba(3,9,13,0.78)]"
    >
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onViewDetails();
        }}
        className={itemClass}
      >
        <Info strokeWidth={1.5} className="h-3.5 w-3.5 text-[#67D0E4]" />
        <span>View Details</span>
      </button>

      {!isTracked && item.mediaType === "anime" && (
        <>
          <div className="my-1 border-t border-[#76C6D8]/12" />
          <button
            type="button"
            role="menuitem"
            onClick={() => void handleAddAnime("watching")}
            className={itemClass}
          >
            <Plus strokeWidth={1.5} className="h-3.5 w-3.5 text-[#72E3AD]" />
            <span>Add to Watching</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => void handleAddAnime("planToWatch")}
            className={itemClass}
          >
            <Plus strokeWidth={1.5} className="h-3.5 w-3.5 text-[#9BB0BE]" />
            <span>Add to Plan to Watch</span>
          </button>
        </>
      )}

      {!isTracked && item.mediaType === "manga" && (
        <>
          <div className="my-1 border-t border-[#76C6D8]/12" />
          <button
            type="button"
            role="menuitem"
            onClick={() => void handleAddManga("reading")}
            className={itemClass}
          >
            <Plus strokeWidth={1.5} className="h-3.5 w-3.5 text-[#72E3AD]" />
            <span>Add to Reading</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => void handleAddManga("planToRead")}
            className={itemClass}
          >
            <Plus strokeWidth={1.5} className="h-3.5 w-3.5 text-[#9BB0BE]" />
            <span>Add to Plan to Read</span>
          </button>
        </>
      )}

      {(item.mediaType === "anime" || item.mediaType === "manga") && (
        <>
          <div className="my-1 border-t border-[#76C6D8]/12" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              const store = useAppStore.getState();
              store.setSelectedAnimeId(null);
              store.setSelectedMangaId(null);
              store.setPreviewCatalogAnime(null);
              store.setPreviewCatalogManga(null);
              if (item.mediaType === "manga") {
                openTorrentsSearch(item.title, "3_1");
              } else {
                openTorrentsSearch(item.title);
              }
            }}
            className={itemClass}
          >
            <Download strokeWidth={1.5} className="h-3.5 w-3.5 text-[#67D0E4]" />
            <span>Search on Nyaa</span>
          </button>
        </>
      )}

      {item.url && (
        <>
          <div className="my-1 border-t border-[#76C6D8]/12" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              openExternalUrl(item.url);
            }}
            className={itemClass}
          >
            <ExternalLink strokeWidth={1.5} className="h-3.5 w-3.5 text-[#758D9D]" />
            <span>Open on MyAnimeList</span>
          </button>
        </>
      )}
    </div>
  );

  return createPortal(content, document.body);
}

export function RelatedEntriesSection({
  items,
  isLoading,
  animeList,
  mangaList,
  onSelect = openRelatedMediaInApp,
}: RelatedEntriesSectionProps) {
  const [showAll, setShowAll] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    item: RelatedMediaItem;
    x: number;
    y: number;
  } | null>(null);

  useEffect(() => {
    setShowAll(false);
  }, [items]);

  const visibleItems = showAll ? items : items.slice(0, INITIAL_VISIBLE);
  const hiddenCount = Math.max(0, items.length - INITIAL_VISIBLE);

  const contextTrackedAnime =
    contextMenu && contextMenu.item.mediaType === "anime"
      ? animeList.find((a) => a.malId === contextMenu.item.malId) ?? null
      : null;
  const contextTrackedManga =
    contextMenu && contextMenu.item.mediaType === "manga"
      ? mangaList.find((m) => m.malId === contextMenu.item.malId) ?? null
      : null;
  const contextIsTracked =
    contextMenu !== null && (contextTrackedAnime !== null || contextTrackedManga !== null);

  return (
    <>
      <section
        aria-label="Related Entries"
        className="mineral-panel space-y-3 p-5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitBranch strokeWidth={1.5} className="h-4 w-4 text-[#67D0E4]" />
            <h3 className="font-display text-sm font-semibold text-[#EDF4F7]">Related Entries</h3>
            {!isLoading && items.length > 0 && (
              <span className="font-mono text-xs tabular-nums text-[#758D9D]">
                {items.length}
              </span>
            )}
          </div>
        </div>

        {isLoading ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {Array.from({ length: 4 }, (_, idx) => (
              <div
                key={idx}
                className="mineral-well flex items-center gap-3 p-2.5"
              >
                <div className="h-20 w-14 shrink-0 rounded bg-[#1B2933]" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-24 rounded bg-[#1B2933]" />
                  <div className="h-3.5 w-3/4 rounded bg-[#1B2933]" />
                </div>
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <p className="text-xs text-[#758D9D]">No related entries listed on MyAnimeList.</p>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {visibleItems.map((rel) => {
                const trackedAnime =
                  rel.mediaType === "anime"
                    ? animeList.find((a) => a.malId === rel.malId) ?? null
                    : null;
                const trackedManga =
                  rel.mediaType === "manga"
                    ? mangaList.find((m) => m.malId === rel.malId) ?? null
                    : null;
                const statusBadge = trackedAnime
                  ? ({
                      watching: {
                        label: "Watching",
                        dot: "bg-[#38A3B8]",
                        pill: "border-[#38A3B8]/40 bg-[#143641] text-[#8CE6F7]",
                      },
                      completed: {
                        label: "Completed",
                        dot: "bg-[#7289DA]",
                        pill: "border-[#7289DA]/40 bg-[#1F2849] text-[#B7C7FA]",
                      },
                      onHold: {
                        label: "On Hold",
                        dot: "bg-[#D9A14A]",
                        pill: "border-[#D9A14A]/40 bg-[#362814] text-[#ECC06D]",
                      },
                      dropped: {
                        label: "Dropped",
                        dot: "bg-[#E5484D]",
                        pill: "border-[#E5484D]/40 bg-[#3C191D] text-[#FCA5A9]",
                      },
                      planToWatch: {
                        label: "PTW",
                        dot: "bg-[#9BB0BE]",
                        pill: "border-[#76C6D8]/25 bg-[#142029] text-[#B8CCD8]",
                      },
                    }[trackedAnime.status])
                  : trackedManga
                    ? ({
                        reading: {
                          label: "Reading",
                          dot: "bg-[#38A3B8]",
                          pill: "border-[#38A3B8]/40 bg-[#143641] text-[#8CE6F7]",
                        },
                        completed: {
                          label: "Completed",
                          dot: "bg-[#4CC38A]",
                          pill: "border-[#4CC38A]/40 bg-[#14392C] text-[#7BE8B4]",
                        },
                        onHold: {
                          label: "On Hold",
                          dot: "bg-[#D9A14A]",
                          pill: "border-[#D9A14A]/40 bg-[#362814] text-[#ECC06D]",
                        },
                        dropped: {
                          label: "Dropped",
                          dot: "bg-[#E5484D]",
                          pill: "border-[#E5484D]/40 bg-[#3C191D] text-[#FCA5A9]",
                        },
                        planToRead: {
                          label: "PTR",
                          dot: "bg-[#9BB0BE]",
                          pill: "border-[#76C6D8]/25 bg-[#142029] text-[#B8CCD8]",
                        },
                      }[trackedManga.status])
                    : {
                        label: "Untracked",
                        dot: "bg-[#4D6270]",
                        pill: "border-[#76C6D8]/12 bg-[#0D161D]/80 text-[#758D9D]",
                      };
                const formatLabel =
                  rel.format ?? (rel.mediaType === "manga" ? "Manga" : "Anime");
                return (
                  <button
                    key={`${rel.relation}-${rel.mediaType}-${rel.malId}`}
                    type="button"
                    onClick={() => onSelect(rel)}
                    onMouseDown={(e) => {
                      if (e.button === 1 && rel.url) e.preventDefault();
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1 && rel.url) {
                        e.preventDefault();
                        openExternalUrl(rel.url);
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setContextMenu({ item: rel, x: e.clientX, y: e.clientY });
                    }}
                    title={
                      rel.url
                        ? `${statusBadge.label} · Click for details · Middle-click to open on MyAnimeList · Right-click for actions`
                        : `${statusBadge.label} · Open ${rel.title} details`
                    }
                    className="mineral-slab mineral-slab-interactive group flex items-start gap-3 p-2.5 text-left"
                  >
                    <div className="h-20 w-14 shrink-0 overflow-hidden rounded border border-[#76C6D8]/18 bg-[#0A1014]">
                      <ReliablePoster
                        coverUrl={rel.coverUrl ?? null}
                        title={rel.title}
                        className="h-full w-full"
                      />
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-1 py-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="mineral-clasp border border-[#38A3B8]/40 bg-[#143641] px-1.5 py-0.5 text-[11px] font-medium text-[#8CE6F7]">
                          {rel.relation}
                        </span>
                        <span className="text-[11px] text-[#758D9D]">({formatLabel})</span>
                        <span
                          data-testid="related-status-badge"
                          className={`mineral-clasp inline-flex items-center gap-1 border px-1.5 py-0.5 text-[10px] font-medium ${statusBadge.pill}`}
                        >
                          <span
                            aria-hidden="true"
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusBadge.dot}`}
                          />
                          <span>{statusBadge.label}</span>
                        </span>
                      </div>
                      <p className="font-display line-clamp-2 text-xs font-semibold leading-snug text-[#EDF4F7] transition-colors duration-150 group-hover:text-[#67D0E4]">
                        {rel.title}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {hiddenCount > 0 && (
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setShowAll((prev) => !prev)}
                  className="gem-btn gem-btn-sm h-7 gap-1 px-2.5 text-xs text-[#8CE6F7]"
                >
                  {showAll ? (
                    <>
                      <ChevronUp strokeWidth={1.5} className="h-3.5 w-3.5" />
                      <span>Show fewer related entries</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown strokeWidth={1.5} className="h-3.5 w-3.5" />
                      <span>More related entries ({hiddenCount})</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {contextMenu &&
        (contextTrackedAnime ? (
          <AnimeContextMenu
            entry={contextTrackedAnime}
            x={contextMenu.x}
            y={contextMenu.y}
            onClose={() => setContextMenu(null)}
          />
        ) : contextTrackedManga ? (
          <MangaContextMenu
            entry={contextTrackedManga}
            x={contextMenu.x}
            y={contextMenu.y}
            onClose={() => setContextMenu(null)}
          />
        ) : (
          <RelatedItemContextMenu
            item={contextMenu.item}
            isTracked={contextIsTracked}
            x={contextMenu.x}
            y={contextMenu.y}
            onClose={() => setContextMenu(null)}
            onViewDetails={() => onSelect(contextMenu.item)}
          />
        ))}
    </>
  );
}
