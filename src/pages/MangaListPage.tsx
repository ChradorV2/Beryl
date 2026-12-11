import { type FormEvent, useMemo, useState } from "react";
import { CheckCircle2, Plus, RefreshCw, Search, Star, X } from "lucide-react";
import { MangaCard } from "../components/MangaCard";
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
  const refreshMangaList = useAppStore((s) => s.refreshMangaList);
  const addToast = useAppStore((s) => s.addToast);

  const [activeBucket, setActiveBucket] = useState<MangaStatus>("reading");
  const [localFilter, setLocalFilter] = useState("");
  const [sortBy, setSortBy] = useState<MangaSortKey>("updated");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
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
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#EDEDED]/[0.08] pb-4">
        <div>
          <div className="flex items-baseline gap-3">
            <h1 className="text-2xl font-medium leading-tight text-[#EDEDED]">
              Manga List
            </h1>
            <span className="font-mono text-xs tabular-nums text-[#85858B]">
              {mangaList.length} total
            </span>
          </div>
          <p className="mt-1 text-sm text-[#A1A1A6]">
            Track manga across Reading, Completed, On Hold, Dropped, and Plan to Read
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAddPanel((prev) => !prev)}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-3.5 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform] duration-150 hover:bg-[#38A3B8]/26 active:scale-[0.98]"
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
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#232325] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw
              strokeWidth={1.5}
              className={`h-4 w-4 text-[#A1A1A6] ${isSyncingManga ? "animate-spin" : ""}`}
            />
            <span>{isSyncingManga ? "Syncing" : "Sync Manga"}</span>
          </button>
        </div>
      </div>

      {showAddPanel && (
        <section
          aria-label="Search manga catalog"
          className="space-y-4 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-4"
        >
          <form onSubmit={handleCatalogSearch} className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search
                strokeWidth={1.5}
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#85858B]"
              />
              <input
                type="search"
                aria-label="Search manga to add"
                value={catalogQuery}
                onChange={(e) => setCatalogQuery(e.target.value)}
                placeholder="Search manga (e.g. Berserk, Vagabond, Frieren)"
                className="h-9 w-full rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] pr-3 pl-9 text-sm text-[#EDEDED] placeholder:text-[#85858B] focus:border-[#38A3B8]/70 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={!catalogQuery.trim() || isSearchingCatalog}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-4 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform] duration-150 hover:bg-[#38A3B8]/26 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Search strokeWidth={1.5} className="h-4 w-4" />
              <span>{isSearchingCatalog ? "Searching" : "Search Manga"}</span>
            </button>
          </form>

          {catalogError && (
            <p className="text-xs text-[#E5484D]">Manga search failed: {catalogError}</p>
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
                    className="flex gap-3 rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] p-3"
                  >
                    <div className="h-24 w-16 shrink-0 overflow-hidden rounded border border-[#EDEDED]/[0.08] bg-[#0F0F10]">
                      <ReliablePoster
                        coverUrl={item.coverUrl}
                        title={item.title}
                        className="h-full w-full"
                      />
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <h3 className="line-clamp-2 text-xs font-medium text-[#EDEDED]">
                        {item.title}
                      </h3>
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-[#85858B]">
                        {mediaType && <span className="font-sans">{mediaType}</span>}
                        {item.chaptersTotal !== null && <span>{item.chaptersTotal} ch</span>}
                        {item.volumesTotal !== null && <span>{item.volumesTotal} vol</span>}
                        {item.score !== null && item.score > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-[#EDEDED]">
                            <Star strokeWidth={1.5} className="h-3 w-3 text-[#D9A14A]" />
                            {item.score.toFixed(1)}
                          </span>
                        )}
                      </div>
                      <div className="mt-auto flex flex-wrap gap-1.5 pt-2">
                        {existing ? (
                          <button
                            type="button"
                            onClick={() => setSelectedMangaId(existing.id)}
                            className="inline-flex h-7 items-center gap-1 rounded border border-[#7289DA]/35 bg-[#7289DA]/14 px-2 text-xs font-medium text-[#94A7EB] hover:bg-[#7289DA]/24"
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
                              className="inline-flex h-7 items-center rounded border border-[#38A3B8]/35 bg-[#38A3B8]/14 px-2 text-xs font-medium text-[#5CC2D6] hover:bg-[#38A3B8]/24 disabled:opacity-50"
                            >
                              + Reading
                            </button>
                            <button
                              type="button"
                              disabled={addingKey !== null}
                              onClick={() => void handleAddManga(item, "planToRead")}
                              className="inline-flex h-7 items-center rounded border border-[#EDEDED]/[0.08] bg-[#232325] px-2 text-xs font-medium text-[#EDEDED] hover:bg-[#2B2B2E] disabled:opacity-50"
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
          className="flex flex-wrap items-center gap-1 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-1"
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
                className={`inline-flex h-8 items-center gap-2 rounded-lg px-3 text-xs font-medium transition-colors duration-150 ${
                  active
                    ? "bg-[#232325] text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                    : "text-[#A1A1A6] hover:text-[#EDEDED]"
                }`}
              >
                <span>{MANGA_STATUS_LABELS[bucket]}</span>
                <span className="font-mono text-xs tabular-nums text-[#85858B]">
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
              className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#85858B]"
            />
            <input
              type="search"
              aria-label="Filter manga list"
              value={localFilter}
              onChange={(e) => setLocalFilter(e.target.value)}
              placeholder="Filter title or genre"
              className="h-9 w-48 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] pr-3 pl-8 text-xs text-[#EDEDED] placeholder:text-[#85858B] focus:border-[#38A3B8]/70 focus:outline-none"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-[#85858B]">
            <span className="hidden sm:inline">Sort</span>
            <select
              aria-label="Sort manga list"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as MangaSortKey)}
              className="rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 py-2 text-xs font-medium text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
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
        <div className="flex flex-col items-start rounded-2xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-8">
          <h2 className="text-base font-medium text-[#EDEDED]">
            {hasActiveFilter ? "No matching manga found" : "This manga bucket is empty"}
          </h2>
          <p className="mt-1 max-w-md text-sm text-[#A1A1A6]">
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
              className="mt-4 h-9 rounded-lg border border-[#EDEDED]/[0.1] bg-[#232325] px-4 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#2B2B2E]"
            >
              Clear filters
            </button>
          )}
        </div>
      ) : viewMode === "grid" ? (
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {visibleEntries.map((entry) => (
            <MangaCard key={entry.id} entry={entry} variant="grid" />
          ))}
        </div>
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
