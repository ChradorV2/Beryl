import { type FormEvent, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Plus, RefreshCw, Search, Star, X } from "lucide-react";
import { MangaCard } from "../components/MangaCard";
import { MangaCompactTable } from "../components/MangaCompactTable";
import { ReliablePoster } from "../components/ReliablePoster";
import { ViewModeToggle, type ViewMode } from "../components/ViewModeToggle";
import {
  type MangaSortKey,
  formatMediaType,
  matchesMangaSearch,
  sortMangaEntries,
} from "../lib/mangaHelpers";
import { tauriApi } from "../lib/tauri";
import {
  MANGA_STATUS_LABELS,
  type CatalogManga,
  type MangaStatus,
} from "../lib/types";
import { readTabState, usePersistTabState } from "../lib/tabStateCache";
import { useAppStore } from "../store/appStore";

const BUCKETS: MangaStatus[] = [
  "reading",
  "completed",
  "onHold",
  "dropped",
  "planToRead",
];

export function MangaListPage() {
  const mangaList = useAppStore((s) => s.mangaList);
  const globalSearch = useAppStore((s) => s.globalSearch);
  const setGlobalSearch = useAppStore((s) => s.setGlobalSearch);
  const upsertMangaEntry = useAppStore((s) => s.upsertMangaEntry);
  const setSelectedMangaId = useAppStore((s) => s.setSelectedMangaId);
  const setVisibleMangaIds = useAppStore((s) => s.setVisibleMangaIds);
  const refreshMangaList = useAppStore((s) => s.refreshMangaList);
  const addToast = useAppStore((s) => s.addToast);

  const cached = useMemo(
    () =>
      readTabState<{
        activeBucket: MangaStatus;
        localFilter: string;
        sortBy: MangaSortKey;
        viewMode: ViewMode;
      }>("mangaList"),
    [],
  );

  const [activeBucket, setActiveBucket] = useState<MangaStatus>(cached?.activeBucket ?? "reading");
  const [localFilter, setLocalFilter] = useState(cached?.localFilter ?? "");
  const [sortBy, setSortBy] = useState<MangaSortKey>(cached?.sortBy ?? "updated");
  const [viewMode, setViewMode] = useState<ViewMode>(cached?.viewMode ?? "grid");

  const tabSnapshot = useMemo(
    () => ({ activeBucket, localFilter, sortBy, viewMode }),
    [activeBucket, localFilter, sortBy, viewMode],
  );
  usePersistTabState("mangaList", tabSnapshot);
  const [isSyncingManga, setIsSyncingManga] = useState(false);

  // Inline Manga catalog search drawer
  const [showAddPanel, setShowAddPanel] = useState(false);
  const [catalogQuery, setCatalogQuery] = useState("");
  const [catalogResults, setCatalogResults] = useState<CatalogManga[]>([]);
  const [isSearchingCatalog, setIsSearchingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [addingKey, setAddingKey] = useState<string | null>(null);

  const bucketCounts = useMemo(() => {
    const counts: Record<MangaStatus, number> = {
      reading: 0,
      completed: 0,
      onHold: 0,
      dropped: 0,
      planToRead: 0,
    };
    for (const entry of mangaList) {
      counts[entry.status] += 1;
    }
    return counts;
  }, [mangaList]);

  const effectiveQuery = localFilter.trim() || globalSearch.trim();

  const visibleEntries = useMemo(() => {
    const filtered = mangaList.filter(
      (entry) =>
        entry.status === activeBucket && matchesMangaSearch(entry, effectiveQuery),
    );
    return sortMangaEntries(filtered, sortBy);
  }, [mangaList, activeBucket, effectiveQuery, sortBy]);

  useEffect(() => {
    setVisibleMangaIds(visibleEntries.map((entry) => entry.id));
    return () => setVisibleMangaIds(null);
  }, [visibleEntries, setVisibleMangaIds]);

  const handleSyncManga = async () => {
    if (isSyncingManga) return;
    setIsSyncingManga(true);
    try {
      const summary = await tauriApi.syncMangaNow();
      if (summary.skipped) {
        addToast({
          title: "Local Only mode active",
          description: "Remote manga sync is skipped when using Local Only.",
          variant: "info",
        });
      } else {
        await refreshMangaList();
        addToast({
          title: "Manga sync complete",
          description: `${summary.pulledEntries} manga synced (${summary.pushedOps} pushed)`,
          variant: "success",
        });
      }
    } catch (err) {
      addToast({
        title: "Manga sync failed",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setIsSyncingManga(false);
    }
  };

  const handleCatalogSearch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = catalogQuery.trim();
    if (!trimmed) return;
    setIsSearchingCatalog(true);
    setCatalogError(null);
    try {
      const results = await tauriApi.searchMangaCatalog(trimmed);
      setCatalogResults(results);
    } catch (err) {
      setCatalogError(err instanceof Error ? err.message : String(err));
      setCatalogResults([]);
    } finally {
      setIsSearchingCatalog(false);
    }
  };

  const handleAddManga = async (item: CatalogManga, status: MangaStatus) => {
    const key = `${item.service}:${item.serviceId}:${status}`;
    if (addingKey !== null) return;
    setAddingKey(key);
    try {
      const saved = await tauriApi.addMangaToList(item, status);
      upsertMangaEntry(saved);
      addToast({
        title: `Added ${saved.title}`,
        description: `Saved to ${MANGA_STATUS_LABELS[status]}`,
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: `Failed to add ${item.title}`,
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setAddingKey(null);
    }
  };

  const hasActiveFilter = Boolean(localFilter.trim() || globalSearch.trim());

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#76C6D8]/[0.12] pb-4">
        <div>
          <div className="flex items-baseline gap-3">
            <h1 className="font-display text-2xl font-semibold tracking-[-0.01em] leading-tight text-[#EDF4F7]">
              Manga List
            </h1>
            <span className="font-mono text-xs tabular-nums text-[#758D9D]">
              {mangaList.length} total
            </span>
          </div>
          <p className="mt-1 text-sm text-[#9BB0BE]">
            Track manga across Reading, Completed, On Hold, Dropped, and Plan to Read
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAddPanel((prev) => !prev)}
            className="gem-btn gem-btn-beryl h-9 gap-2 px-3.5 text-xs"
          >
            {showAddPanel ? (
              <X strokeWidth={1.5} className="h-4 w-4" />
            ) : (
              <Plus strokeWidth={1.5} className="h-4 w-4" />
            )}
            <span>{showAddPanel ? "Close Search" : "Add Manga"}</span>
          </button>

          <button
            type="button"
            disabled={isSyncingManga}
            onClick={() => void handleSyncManga()}
            className="gem-btn h-9 gap-2 px-3.5 text-xs"
          >
            <RefreshCw
              strokeWidth={1.5}
              className={`h-4 w-4 text-[#9BB0BE] ${isSyncingManga ? "animate-spin" : ""}`}
            />
            <span>{isSyncingManga ? "Syncing" : "Sync Manga"}</span>
          </button>
        </div>
      </div>

      {showAddPanel && (
        <section
          aria-label="Search manga catalog"
          className="mineral-panel space-y-4 p-4"
        >
          <form onSubmit={handleCatalogSearch} className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search
                strokeWidth={1.5}
                className="pointer-events-none absolute top-1/2 left-3 z-10 h-4 w-4 -translate-y-1/2 text-[#758D9D]"
              />
              <input
                type="search"
                aria-label="Search manga to add"
                value={catalogQuery}
                onChange={(e) => setCatalogQuery(e.target.value)}
                placeholder="Search manga (e.g. Berserk, Vagabond, Frieren)"
                className="mineral-input h-9 w-full pr-3 pl-9 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={!catalogQuery.trim() || isSearchingCatalog}
              className="gem-btn gem-btn-beryl h-9 gap-2 px-4 text-xs"
            >
              <Search strokeWidth={1.5} className="h-4 w-4" />
              <span>{isSearchingCatalog ? "Searching" : "Search Manga"}</span>
            </button>
          </form>

          {catalogError && (
            <p className="text-xs text-[#FCA5A9]">Manga search failed: {catalogError}</p>
          )}

          {catalogResults.length > 0 && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {catalogResults.map((item) => {
                const existing = mangaList.find(
                  (m) =>
                    (m.service === item.service && m.serviceId === item.serviceId) ||
                    (item.malId !== null && m.malId === item.malId),
                );
                const mediaType = formatMediaType(item.mediaType);
                return (
                  <div
                    key={`${item.service}:${item.serviceId}`}
                    className="mineral-slab flex gap-3 p-3"
                  >
                    <div className="h-24 w-16 shrink-0 overflow-hidden rounded border border-[#76C6D8]/18 bg-[#0A1014]">
                      <ReliablePoster
                        coverUrl={item.coverUrl}
                        title={item.title}
                        className="h-full w-full"
                      />
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <h3 className="font-display line-clamp-2 text-xs font-semibold text-[#EDF4F7]">
                        {item.title}
                      </h3>
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-[#758D9D]">
                        {mediaType && <span className="font-sans">{mediaType}</span>}
                        {item.chaptersTotal !== null && <span>{item.chaptersTotal} ch</span>}
                        {item.volumesTotal !== null && <span>{item.volumesTotal} vol</span>}
                        {item.score !== null && item.score > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-[#EDF4F7]">
                            <Star strokeWidth={1.5} className="h-3 w-3 text-[#ECC06D]" />
                            {item.score.toFixed(1)}
                          </span>
                        )}
                      </div>
                      <div className="mt-auto flex flex-wrap gap-1.5 pt-2">
                        {existing ? (
                          <button
                            type="button"
                            onClick={() => setSelectedMangaId(existing.id)}
                            className="gem-btn gem-btn-sapphire gem-btn-sm h-7 gap-1 px-2 text-xs"
                          >
                            <CheckCircle2 strokeWidth={1.5} className="h-3.5 w-3.5" />
                            <span>In List · {MANGA_STATUS_LABELS[existing.status]}</span>
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={addingKey !== null}
                              onClick={() => void handleAddManga(item, "reading")}
                              className="gem-btn gem-btn-beryl gem-btn-sm h-7 px-2 text-xs"
                            >
                              + Reading
                            </button>
                            <button
                              type="button"
                              disabled={addingKey !== null}
                              onClick={() => void handleAddManga(item, "planToRead")}
                              className="gem-btn gem-btn-sm h-7 px-2 text-xs"
                            >
                              + Plan to Read
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Manga status buckets"
          className="mineral-well flex flex-wrap items-center gap-1 p-1"
        >
          {BUCKETS.map((bucket) => {
            const active = activeBucket === bucket;
            return (
              <button
                key={bucket}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveBucket(bucket)}
                className={`h-8 gap-2 px-3 text-xs transition-colors duration-150 ${
                  active
                    ? "gem-btn gem-btn-beryl gem-btn-sm"
                    : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:bg-[#142029] hover:text-[#EDF4F7]"
                }`}
              >
                <span>{MANGA_STATUS_LABELS[bucket]}</span>
                <span className={`font-mono text-xs tabular-nums ${active ? "text-[#B6F3FF]" : "text-[#758D9D]"}`}>
                  {bucketCounts[bucket]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              strokeWidth={1.5}
              className="pointer-events-none absolute top-1/2 left-2.5 z-10 h-3.5 w-3.5 -translate-y-1/2 text-[#758D9D]"
            />
            <input
              type="search"
              aria-label="Filter manga list"
              value={localFilter}
              onChange={(e) => setLocalFilter(e.target.value)}
              placeholder="Filter title or genre"
              className="mineral-input h-9 w-48 pr-3 pl-8 text-xs"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-[#758D9D]">
            <span className="hidden sm:inline">Sort</span>
            <select
              aria-label="Sort manga list"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as MangaSortKey)}
              className="mineral-input h-9 px-3 text-xs font-medium"
            >
              <option value="updated">Last Updated</option>
              <option value="finishDate">Finish Date</option>
              <option value="title">Title</option>
              <option value="progress">Progress</option>
              <option value="score">Score</option>
            </select>
          </label>

          <ViewModeToggle value={viewMode} onChange={setViewMode} />
        </div>
      </div>

      {visibleEntries.length === 0 ? (
        <div className="mineral-panel flex flex-col items-start p-8">
          <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
            {hasActiveFilter ? "No matching manga found" : "This manga bucket is empty"}
          </h2>
          <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
            {hasActiveFilter
              ? "Clear your filter or switch to another status bucket"
              : "Click Add Manga above to search titles, or sync/import from MyAnimeList in Settings"}
          </p>
          {hasActiveFilter && (
            <button
              type="button"
              onClick={() => {
                setLocalFilter("");
                if (globalSearch) setGlobalSearch("");
              }}
              className="gem-btn mt-4 h-9 px-4 text-xs"
            >
              Clear filters
            </button>
          )}
        </div>
      ) : viewMode === "grid" ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-4 sm:gap-5">
          {visibleEntries.map((entry) => (
            <MangaCard key={entry.id} entry={entry} variant="grid" />
          ))}
        </div>
      ) : viewMode === "table" ? (
        <MangaCompactTable entries={visibleEntries} showStatusBadge={false} />
      ) : (
        <div className="flex flex-col gap-3">
          {visibleEntries.map((entry) => (
            <MangaCard key={entry.id} entry={entry} variant="list" />
          ))}
        </div>
      )}
    </div>
  );
}
