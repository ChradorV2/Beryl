import { useEffect, useMemo, useState } from "react";
import { BookMarked, Compass, Settings, Trophy } from "lucide-react";
import { MangaCard } from "../components/MangaCard";
import { MangaCompactTable } from "../components/MangaCompactTable";
import { ViewModeToggle, type ViewMode } from "../components/ViewModeToggle";
import {
  type MangaSortKey,
  matchesMangaSearch,
  sortMangaEntries,
} from "../lib/mangaHelpers";
import { readTabState, usePersistTabState } from "../lib/tabStateCache";
import { useAppStore } from "../store/appStore";

export function CurrentlyReadingPage() {
  const mangaList = useAppStore((s) => s.mangaList);
  const globalSearch = useAppStore((s) => s.globalSearch);
  const setGlobalSearch = useAppStore((s) => s.setGlobalSearch);
  const isLoadingMangaList = useAppStore((s) => s.isLoadingMangaList);
  const initialLoadDone = useAppStore((s) => s.initialLoadDone);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const openDiscover = useAppStore((s) => s.openDiscover);
  const setVisibleMangaIds = useAppStore((s) => s.setVisibleMangaIds);

  const cached = useMemo(
    () => readTabState<{ sortBy: MangaSortKey; viewMode: ViewMode }>("currentlyReading"),
    [],
  );
  const [sortBy, setSortBy] = useState<MangaSortKey>(cached?.sortBy ?? "updated");
  const [viewMode, setViewMode] = useState<ViewMode>(cached?.viewMode ?? "grid");

  const tabSnapshot = useMemo(() => ({ sortBy, viewMode }), [sortBy, viewMode]);
  usePersistTabState("currentlyReading", tabSnapshot);

  const readingEntries = useMemo(() => {
    const filtered = mangaList.filter(
      (entry) => entry.status === "reading" && matchesMangaSearch(entry, globalSearch),
    );
    return sortMangaEntries(filtered, sortBy);
  }, [mangaList, globalSearch, sortBy]);

  useEffect(() => {
    setVisibleMangaIds(readingEntries.map((entry) => entry.id));
    return () => setVisibleMangaIds(null);
  }, [readingEntries, setVisibleMangaIds]);

  const totalReading = useMemo(
    () => mangaList.filter((entry) => entry.status === "reading").length,
    [mangaList],
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#76C6D8]/[0.12] pb-4">
        <div>
          <div className="flex items-baseline gap-3">
            <h1 className="font-display text-2xl font-semibold tracking-[-0.01em] leading-tight text-[#EDF4F7]">
              Currently Reading
            </h1>
            <span className="font-mono text-xs tabular-nums text-[#758D9D]">
              {readingEntries.length}
              {globalSearch.trim() && totalReading !== readingEntries.length
                ? ` / ${totalReading}`
                : ""}
            </span>
          </div>
          <p className="mt-1 text-sm text-[#9BB0BE]">
            Ongoing manga, chapter progress, and volume counts
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-[#758D9D]">
            <span className="hidden sm:inline">Sort</span>
            <select
              aria-label="Sort currently reading"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as MangaSortKey)}
              className="mineral-input h-9 px-3 text-xs font-medium"
            >
              <option value="updated">Last Updated</option>
              <option value="title">Title</option>
              <option value="progress">Progress</option>
              <option value="score">Score</option>
            </select>
          </label>

          <ViewModeToggle value={viewMode} onChange={setViewMode} />
        </div>
      </div>

      {isLoadingMangaList && !initialLoadDone && mangaList.length === 0 ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-4 sm:gap-5">
          {Array.from({ length: 6 }, (_, idx) => (
            <div
              key={idx}
              className="mineral-slab overflow-hidden"
            >
              <div className="poster-shimmer aspect-[2/3] w-full" />
              <div className="space-y-2 p-3">
                <div className="h-4 w-3/4 rounded bg-[#1B2933]" />
                <div className="h-2 w-full rounded bg-[#1B2933]" />
              </div>
            </div>
          ))}
        </div>
      ) : readingEntries.length === 0 ? (
        <div className="mineral-panel flex flex-col items-start p-8">
          {globalSearch.trim() ? (
            <>
              <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
                No matching manga in Currently Reading
              </h2>
              <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
                No reading titles matched &ldquo;{globalSearch.trim()}&rdquo;
              </p>
              <button
                type="button"
                onClick={() => setGlobalSearch("")}
                className="gem-btn mt-4 h-9 px-4 text-xs"
              >
                Clear search filter
              </button>
            </>
          ) : (
            <>
              <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
                No manga currently reading
              </h2>
              <p className="mt-1 max-w-lg text-sm text-[#9BB0BE]">
                Sync or import your MyAnimeList manga list in Settings, or search and add titles
                from Manga List.
              </p>
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setActiveTab("mangaList")}
                  className="gem-btn gem-btn-beryl h-9 gap-2 px-4 text-xs"
                >
                  <BookMarked strokeWidth={1.5} className="h-4 w-4" />
                  Open Manga List
                </button>
                <button
                  type="button"
                  onClick={() => openDiscover("topManga")}
                  className="gem-btn h-9 gap-2 px-4 text-xs"
                >
                  <Trophy strokeWidth={1.5} className="h-4 w-4 text-[#9BB0BE]" />
                  Browse Top Manga
                </button>
                <button
                  type="button"
                  onClick={() => openDiscover("mangaSearch")}
                  className="inline-flex h-9 items-center gap-1.5 px-2 font-display text-xs font-semibold text-[#9BB0BE] transition-colors duration-150 hover:text-[#EDF4F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#67D0E4]/75"
                >
                  <Compass strokeWidth={1.5} className="h-4 w-4" />
                  Search Manga Catalog
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("settings")}
                  className="gem-btn h-9 gap-2 px-4 text-xs"
                >
                  <Settings strokeWidth={1.5} className="h-4 w-4 text-[#9BB0BE]" />
                  Open Settings
                </button>
              </div>
            </>
          )}
        </div>
      ) : viewMode === "grid" ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-4 sm:gap-5">
          {readingEntries.map((entry) => (
            <MangaCard key={entry.id} entry={entry} variant="grid" />
          ))}
        </div>
      ) : viewMode === "table" ? (
        <MangaCompactTable entries={readingEntries} showStatusBadge={false} />
      ) : (
        <div className="flex flex-col gap-3">
          {readingEntries.map((entry) => (
            <MangaCard key={entry.id} entry={entry} variant="list" />
          ))}
        </div>
      )}
    </div>
  );
}
