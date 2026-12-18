import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { AnimeCard } from "../components/AnimeCard";
import { ViewModeToggle, type ViewMode } from "../components/ViewModeToggle";
import {
  type AnimeSortKey,
  type PlanToWatchSectionId,
  groupPlanToWatchByAiring,
  matchesAnimeSearch,
  sortAnimeEntries,
} from "../lib/animeHelpers";
import { ANIME_STATUS_LABELS, type AnimeStatus } from "../lib/types";
import { readTabState, usePersistTabState } from "../lib/tabStateCache";
import { useAppStore } from "../store/appStore";

type ListBucket = AnimeStatus | "all";

const LIST_BUCKETS: Array<{ id: ListBucket; label: string }> = [
  { id: "watching", label: ANIME_STATUS_LABELS.watching },
  { id: "completed", label: ANIME_STATUS_LABELS.completed },
  { id: "onHold", label: ANIME_STATUS_LABELS.onHold },
  { id: "dropped", label: ANIME_STATUS_LABELS.dropped },
  { id: "planToWatch", label: ANIME_STATUS_LABELS.planToWatch },
  { id: "all", label: "All" },
];

const AIRING_SECTION_DOT_CLASSES: Record<PlanToWatchSectionId, string> = {
  currentlyAiring: "bg-[#4CC38A]",
  finishedThisSeason: "bg-[#67D0E4]",
  finishedAiring: "bg-[#7289DA]",
  notYetAired: "bg-[#D9A14A]",
  unknown: "bg-[#85858B]",
};

export function AnimeListPage() {
  const animeList = useAppStore((s) => s.animeList);
  const globalSearch = useAppStore((s) => s.globalSearch);
  const setGlobalSearch = useAppStore((s) => s.setGlobalSearch);

  const cached = useMemo(
    () =>
      readTabState<{
        activeBucket: ListBucket;
        ptwAiringFilter: PlanToWatchSectionId | "all";
        localFilter: string;
        sortBy: AnimeSortKey;
        viewMode: ViewMode;
      }>("animeList"),
    [],
  );

  const [activeBucket, setActiveBucket] = useState<ListBucket>(cached?.activeBucket ?? "watching");
  const [ptwAiringFilter, setPtwAiringFilter] = useState<PlanToWatchSectionId | "all">(
    cached?.ptwAiringFilter ?? "all",
  );
  const [localFilter, setLocalFilter] = useState(cached?.localFilter ?? "");
  const [sortBy, setSortBy] = useState<AnimeSortKey>(cached?.sortBy ?? "updated");
  const [viewMode, setViewMode] = useState<ViewMode>(cached?.viewMode ?? "grid");

  const tabSnapshot = useMemo(
    () => ({ activeBucket, ptwAiringFilter, localFilter, sortBy, viewMode }),
    [activeBucket, ptwAiringFilter, localFilter, sortBy, viewMode],
  );
  usePersistTabState("animeList", tabSnapshot);

  const bucketCounts = useMemo(() => {
    const counts: Record<ListBucket, number> = {
      watching: 0,
      completed: 0,
      onHold: 0,
      dropped: 0,
      planToWatch: 0,
      all: animeList.length,
    };
    for (const entry of animeList) {
      counts[entry.status] += 1;
    }
    return counts;
  }, [animeList]);

  const visibleEntries = useMemo(() => {
    const filtered = animeList.filter((entry) => {
      if (activeBucket !== "all" && entry.status !== activeBucket) {
        return false;
      }
      if (!matchesAnimeSearch(entry, globalSearch)) {
        return false;
      }
      if (!matchesAnimeSearch(entry, localFilter)) {
        return false;
      }
      return true;
    });
    return sortAnimeEntries(filtered, sortBy);
  }, [animeList, activeBucket, globalSearch, localFilter, sortBy]);

  const planToWatchSections = useMemo(
    () => (activeBucket === "planToWatch" ? groupPlanToWatchByAiring(visibleEntries) : []),
    [activeBucket, visibleEntries],
  );

  const visiblePlanToWatchSections = useMemo(() => {
    if (ptwAiringFilter === "all") return planToWatchSections;
    return planToWatchSections.filter((s) => s.id === ptwAiringFilter);
  }, [planToWatchSections, ptwAiringFilter]);

  const ptwSectionCounts = useMemo(() => {
    const counts: Record<PlanToWatchSectionId | "all", number> = {
      all: visibleEntries.length,
      currentlyAiring: 0,
      finishedThisSeason: 0,
      finishedAiring: 0,
      notYetAired: 0,
      unknown: 0,
    };
    for (const sec of planToWatchSections) {
      counts[sec.id] = sec.entries.length;
    }
    return counts;
  }, [planToWatchSections, visibleEntries.length]);

  const hasActiveFilter = Boolean(globalSearch.trim() || localFilter.trim());

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#76C6D8]/[0.12] pb-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-[-0.01em] leading-tight text-[#EDF4F7]">Anime List</h1>
          <p className="mt-1 text-sm text-[#9BB0BE]">
            Manage entries across all status lists
          </p>
        </div>

        <span className="font-mono text-xs tabular-nums text-[#758D9D]">
          Showing {visibleEntries.length} of {bucketCounts[activeBucket]}
        </span>
      </div>

      <div className="mineral-well overflow-hidden p-px">
        <div
          role="tablist"
          aria-label="Anime list status buckets"
          className="flex items-center gap-1 overflow-x-auto p-1"
        >
          {LIST_BUCKETS.map((bucket) => {
            const isSelected = activeBucket === bucket.id;
            return (
              <button
                key={bucket.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => {
                  setActiveBucket(bucket.id);
                  if (bucket.id !== "planToWatch") {
                    setPtwAiringFilter("all");
                  }
                }}
                className={`h-8 shrink-0 gap-2 whitespace-nowrap px-3 text-xs transition-colors duration-150 ${
                  isSelected
                    ? "gem-btn gem-btn-beryl gem-btn-sm"
                    : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:bg-[#142029] hover:text-[#EDF4F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#67D0E4]/65"
                }`}
              >
                <span>{bucket.label}</span>
                <span
                  className={`font-mono text-xs tabular-nums ${
                    isSelected ? "text-[#B6F3FF]" : "text-[#758D9D]"
                  }`}
                >
                  {bucketCounts[bucket.id]}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex w-full max-w-sm items-center">
          <Search
            strokeWidth={1.5}
            className="pointer-events-none absolute left-3 z-10 h-4 w-4 text-[#758D9D]"
          />
          <input
            type="text"
            value={localFilter}
            onChange={(e) => setLocalFilter(e.target.value)}
            placeholder="Filter list"
            aria-label="Filter anime in list"
            className="mineral-input h-9 w-full pl-9 pr-8 text-sm"
          />
          {localFilter && (
            <button
              type="button"
              onClick={() => setLocalFilter("")}
              aria-label="Clear list filter"
              className="absolute right-2 rounded p-1 text-[#758D9D] transition-colors duration-150 hover:bg-[#1B2933] hover:text-[#EDF4F7]"
            >
              <X strokeWidth={1.5} className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-[#758D9D]">
            <span className="hidden sm:inline">Sort</span>
            <select
              aria-label="Sort anime list"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as AnimeSortKey)}
              className="mineral-input h-9 px-3 text-xs font-medium"
            >
              <option value="updated">Last Updated</option>
              <option value="title">Title</option>
              <option value="score">Score</option>
              <option value="progress">Progress</option>
              <option value="finishDate">Finish Date</option>
              <option value="season">Season</option>
            </select>
          </label>

          <ViewModeToggle value={viewMode} onChange={setViewMode} />
        </div>
      </div>

      {activeBucket === "planToWatch" && visibleEntries.length > 0 && (
        <div
          role="group"
          aria-label="Filter Plan to Watch by airing status"
          className="flex flex-wrap items-center gap-1.5"
        >
          {(
            [
              { id: "all", label: "All" },
              { id: "currentlyAiring", label: "Currently Airing" },
              { id: "finishedThisSeason", label: "Finished This Season" },
              { id: "finishedAiring", label: "Finished Airing" },
              { id: "notYetAired", label: "Not Aired Yet" },
              ...(ptwSectionCounts.unknown > 0
                ? [{ id: "unknown" as const, label: "Unknown" }]
                : []),
            ] as Array<{ id: PlanToWatchSectionId | "all"; label: string }>
          ).map((opt) => {
            const active = ptwAiringFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => setPtwAiringFilter(opt.id)}
                className={`gem-btn gem-btn-sm h-8 gap-2 px-3 text-xs ${
                  active ? "gem-btn-beryl" : ""
                }`}
              >
                {opt.id !== "all" && (
                  <span
                    className={`h-1.5 w-1.5 rotate-45 ${AIRING_SECTION_DOT_CLASSES[opt.id]}`}
                  />
                )}
                <span>{opt.label}</span>
                <span className="font-mono text-xs tabular-nums opacity-80">
                  {ptwSectionCounts[opt.id]}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {visibleEntries.length === 0 ? (
        <div className="mineral-panel flex flex-col items-start p-8">
          <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
            {hasActiveFilter ? "No matching anime found" : "This list is empty"}
          </h2>
          <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
            {hasActiveFilter
              ? "Clear your filter or switch to another status bucket"
              : "Add shows from Discover, or sync your account in Settings"}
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
      ) : activeBucket === "planToWatch" ? (
        visiblePlanToWatchSections.length === 0 ? (
          <div className="mineral-panel flex flex-col items-start p-8">
            <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
              No Plan to Watch shows in this airing status
            </h2>
            <button
              type="button"
              onClick={() => setPtwAiringFilter("all")}
              className="gem-btn mt-4 h-9 px-4 text-xs"
            >
              Show all Plan to Watch
            </button>
          </div>
        ) : (
        <div className="flex flex-col gap-8">
          {visiblePlanToWatchSections.map((section) => (
            <section
              key={section.id}
              aria-label={section.label}
              data-testid={`ptw-section-${section.id}`}
              className="flex flex-col gap-4"
            >
              <div className="flex items-center gap-2 border-b border-[#76C6D8]/[0.12] pb-2">
                <span
                  className={`h-2 w-2 rotate-45 ${AIRING_SECTION_DOT_CLASSES[section.id]}`}
                />
                <h2 className="font-display text-sm font-semibold text-[#EDF4F7]">{section.label}</h2>
                <span className="font-mono text-xs tabular-nums text-[#758D9D]">
                  {section.entries.length}
                </span>
              </div>

              {viewMode === "grid" ? (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-4 sm:gap-5">
                  {section.entries.map((entry) => (
                    <AnimeCard key={entry.id} entry={entry} variant="grid" />
                  ))}
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {section.entries.map((entry) => (
                    <AnimeCard key={entry.id} entry={entry} variant="list" showStatusBadge />
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
        )
      ) : viewMode === "grid" ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-4 sm:gap-5">
          {visibleEntries.map((entry) => (
            <AnimeCard
              key={entry.id}
              entry={entry}
              variant="grid"
              showStatusBadge={activeBucket === "all"}
            />
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {visibleEntries.map((entry) => (
            <AnimeCard key={entry.id} entry={entry} variant="list" showStatusBadge />
          ))}
        </div>
      )}
    </div>
  );
}
