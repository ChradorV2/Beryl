import { useMemo, useState } from "react";
import { CalendarDays, Compass, Settings } from "lucide-react";
import { AnimeCard } from "../components/AnimeCard";
import { NowPlayingBanner } from "../components/NowPlayingBanner";
import { ViewModeToggle, type ViewMode } from "../components/ViewModeToggle";
import {
  type AnimeSortKey,
  matchesAnimeSearch,
  sortAnimeEntries,
} from "../lib/animeHelpers";
import { useAppStore } from "../store/appStore";

export function CurrentlyWatchingPage() {
  const animeList = useAppStore((s) => s.animeList);
  const globalSearch = useAppStore((s) => s.globalSearch);
  const setGlobalSearch = useAppStore((s) => s.setGlobalSearch);
  const isLoadingAnimeList = useAppStore((s) => s.isLoadingAnimeList);
  const initialLoadDone = useAppStore((s) => s.initialLoadDone);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const openDiscover = useAppStore((s) => s.openDiscover);

  const [sortBy, setSortBy] = useState<AnimeSortKey>("updated");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");

  const watchingEntries = useMemo(() => {
    const filtered = animeList.filter(
      (entry) => entry.status === "watching" && matchesAnimeSearch(entry, globalSearch),
    );
    return sortAnimeEntries(filtered, sortBy);
  }, [animeList, globalSearch, sortBy]);

  const totalWatching = useMemo(
    () => animeList.filter((entry) => entry.status === "watching").length,
    [animeList],
  );

  return (
    <div className="flex flex-col gap-6">
      <NowPlayingBanner />

      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#EDEDED]/[0.08] pb-4">
        <div>
          <div className="flex items-baseline gap-3">
            <h1 className="text-2xl font-medium leading-tight text-[#EDEDED]">
              Currently Watching
            </h1>
            <span className="font-mono text-xs tabular-nums text-[#85858B]">
              {watchingEntries.length}
              {globalSearch.trim() && totalWatching !== watchingEntries.length
                ? ` / ${totalWatching}`
                : ""}
            </span>
          </div>
          <p className="mt-1 text-sm text-[#A1A1A6]">
            Active playback recognition and ongoing shows
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-[#85858B]">
            <span className="hidden sm:inline">Sort</span>
            <select
              aria-label="Sort currently watching"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as AnimeSortKey)}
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

      {isLoadingAnimeList && !initialLoadDone && animeList.length === 0 ? (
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
      ) : watchingEntries.length === 0 ? (
        <div className="flex flex-col items-start rounded-2xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-8">
          {globalSearch.trim() ? (
            <>
              <h2 className="text-base font-medium text-[#EDEDED]">
                No matching shows in Currently Watching
              </h2>
              <p className="mt-1 max-w-md text-sm text-[#A1A1A6]">
                No ongoing anime matched &ldquo;{globalSearch.trim()}&rdquo;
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
                No shows currently watching
              </h2>
              <p className="mt-1 max-w-lg text-sm text-[#A1A1A6]">
                Connect MyAnimeList in Settings to sync your list, or discover shows to begin
                tracking.
              </p>
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setActiveTab("settings")}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-4 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform] duration-150 hover:bg-[#38A3B8]/26 active:scale-[0.98]"
                >
                  <Settings strokeWidth={1.5} className="h-4 w-4" />
                  Open Settings
                </button>
                <button
                  type="button"
                  onClick={() => openDiscover("seasons")}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-4 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#2B2B2E]"
                >
                  <CalendarDays strokeWidth={1.5} className="h-4 w-4 text-[#A1A1A6]" />
                  Browse Seasons
                </button>
                <button
                  type="button"
                  onClick={() => openDiscover("search")}
                  className="inline-flex h-9 items-center gap-1.5 px-2 text-xs font-medium text-[#A1A1A6] transition-colors duration-150 hover:text-[#EDEDED]"
                >
                  <Compass strokeWidth={1.5} className="h-4 w-4" />
                  Search Catalog
                </button>
              </div>
            </>
          )}
        </div>
      ) : viewMode === "grid" ? (
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {watchingEntries.map((entry) => (
            <AnimeCard key={entry.id} entry={entry} variant="grid" />
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {watchingEntries.map((entry) => (
            <AnimeCard key={entry.id} entry={entry} variant="list" />
          ))}
        </div>
      )}
    </div>
  );
}
