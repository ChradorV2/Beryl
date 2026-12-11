import { useMemo, useState } from "react";
import { BookMarked, Settings } from "lucide-react";
import { MangaCard } from "../components/MangaCard";
import { ViewModeToggle, type ViewMode } from "../components/ViewModeToggle";
import {
  type MangaSortKey,
  matchesMangaSearch,
  sortMangaEntries,
} from "../lib/mangaHelpers";
import { useAppStore } from "../store/appStore";

export function CurrentlyReadingPage() {
  const mangaList = useAppStore((s) => s.mangaList);
  const globalSearch = useAppStore((s) => s.globalSearch);
  const setGlobalSearch = useAppStore((s) => s.setGlobalSearch);
  const isLoadingMangaList = useAppStore((s) => s.isLoadingMangaList);
  const initialLoadDone = useAppStore((s) => s.initialLoadDone);
  const setActiveTab = useAppStore((s) => s.setActiveTab);

  const [sortBy, setSortBy] = useState<MangaSortKey>("updated");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");

  const readingEntries = useMemo(() => {
    const filtered = mangaList.filter(
      (entry) => entry.status === "reading" && matchesMangaSearch(entry, globalSearch),
    );
    return sortMangaEntries(filtered, sortBy);
  }, [mangaList, globalSearch, sortBy]);

  const totalReading = useMemo(
    () => mangaList.filter((entry) => entry.status === "reading").length,
    [mangaList],
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#EDEDED]/[0.08] pb-4">
        <div>
          <div className="flex items-baseline gap-3">
            <h1 className="text-2xl font-medium leading-tight text-[#EDEDED]">
              Currently Reading
            </h1>
            <span className="font-mono text-xs tabular-nums text-[#85858B]">
              {readingEntries.length}
              {globalSearch.trim() && totalReading !== readingEntries.length
                ? ` / ${totalReading}`
                : ""}
            </span>
          </div>
          <p className="mt-1 text-sm text-[#A1A1A6]">
            Ongoing manga, chapter progress, and volume counts
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-[#85858B]">
            <span className="hidden sm:inline">Sort</span>
            <select
              aria-label="Sort currently reading"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as MangaSortKey)}
              className="rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 py-2 text-xs font-medium text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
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
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {Array.from({ length: 6 }, (_, idx) => (
            <div
              key={idx}
              className="overflow-hidden rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B]"
            >
              <div className="aspect-[2/3] w-full bg-[#1F1F22]" />
              <div className="space-y-2 p-3">
                <div className="h-4 w-3/4 rounded bg-[#232325]" />
                <div className="h-2 w-full rounded bg-[#232325]" />
              </div>
            </div>
          ))}
        </div>
      ) : readingEntries.length === 0 ? (
        <div className="flex flex-col items-start rounded-2xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-8">
          {globalSearch.trim() ? (
            <>
              <h2 className="text-base font-medium text-[#EDEDED]">
                No matching manga in Currently Reading
              </h2>
              <p className="mt-1 max-w-md text-sm text-[#A1A1A6]">
                No reading titles matched &ldquo;{globalSearch.trim()}&rdquo;
              </p>
              <button
                type="button"
                onClick={() => setGlobalSearch("")}
                className="mt-4 h-9 rounded-lg border border-[#EDEDED]/[0.1] bg-[#232325] px-4 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#2B2B2E]"
              >
                Clear search filter
              </button>
            </>
          ) : (
            <>
              <h2 className="text-base font-medium text-[#EDEDED]">
                No manga currently reading
              </h2>
              <p className="mt-1 max-w-lg text-sm text-[#A1A1A6]">
                Sync or import your MyAnimeList manga list in Settings, or search and add titles
                from Manga List.
              </p>
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setActiveTab("mangaList")}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-4 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform] duration-150 hover:bg-[#38A3B8]/26 active:scale-[0.98]"
                >
                  <BookMarked strokeWidth={1.5} className="h-4 w-4" />
                  Open Manga List
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("settings")}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-4 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#2B2B2E]"
                >
                  <Settings strokeWidth={1.5} className="h-4 w-4 text-[#A1A1A6]" />
                  Open Settings
                </button>
              </div>
            </>
          )}
        </div>
      ) : viewMode === "grid" ? (
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {readingEntries.map((entry) => (
            <MangaCard key={entry.id} entry={entry} variant="grid" />
          ))}
        </div>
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
