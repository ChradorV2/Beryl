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
  finishedAiring: "bg-[#7289DA]",
  notYetAired: "bg-[#D9A14A]",
  unknown: "bg-[#85858B]",
};

export function AnimeListPage() {
  const animeList = useAppStore((s) => s.animeList);
  const globalSearch = useAppStore((s) => s.globalSearch);
  const setGlobalSearch = useAppStore((s) => s.setGlobalSearch);

  const [activeBucket, setActiveBucket] = useState<ListBucket>("watching");
  const [ptwAiringFilter, setPtwAiringFilter] = useState<PlanToWatchSectionId | "all">("all");
  const [localFilter, setLocalFilter] = useState("");
  const [sortBy, setSortBy] = useState<AnimeSortKey>("title");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");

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
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#EDEDED]/[0.08] pb-4">
        <div>
          <h1 className="text-2xl font-medium leading-tight text-[#EDEDED]">Anime List</h1>
          <p className="mt-1 text-sm text-[#A1A1A6]">
            Manage entries across all status lists
          </p>
        </div>

        <span className="font-mono text-xs tabular-nums text-[#85858B]">
          Showing {visibleEntries.length} of {bucketCounts[activeBucket]}
        </span>
      </div>

      <div
        role="tablist"
        aria-label="Anime list status buckets"
        className="flex items-center gap-1 overflow-x-auto rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-1"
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
              className={`inline-flex h-8 shrink-0 items-center gap-2 rounded-lg px-3 text-xs font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5CC2D6]/60 ${
                isSelected
                  ? "bg-[#232325] text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                  : "text-[#A1A1A6] hover:bg-[#141415]/60 hover:text-[#EDEDED]"
              }`}
            >
              <span>{bucket.label}</span>
              <span
                className={`font-mono text-xs tabular-nums ${
                  isSelected ? "text-[#5CC2D6]" : "text-[#85858B]"
                }`}
              >
                {bucketCounts[bucket.id]}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex w-full max-w-sm items-center">
          <Search
            strokeWidth={1.5}
            className="pointer-events-none absolute left-3 h-4 w-4 text-[#85858B]"
          />
          <input
            type="text"
            value={localFilter}
            onChange={(e) => setLocalFilter(e.target.value)}
            placeholder="Filter list"
            aria-label="Filter anime in list"
            className="h-9 w-full rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] pl-9 pr-8 text-sm text-[#EDEDED] placeholder:text-[#85858B] transition-colors duration-150 focus:border-[#38A3B8]/70 focus:outline-none"
          />
          {localFilter && (
            <button
              type="button"
              onClick={() => setLocalFilter("")}
              aria-label="Clear list filter"
              className="absolute right-2 rounded p-1 text-[#85858B] transition-colors duration-150 hover:bg-[#232325] hover:text-[#EDEDED]"
            >
              <X strokeWidth={1.5} className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-[#85858B]">
            <span className="hidden sm:inline">Sort</span>
            <select
              aria-label="Sort anime list"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as AnimeSortKey)}
              className="rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 py-2 text-xs font-medium text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
            >
              <option value="title">Title</option>
              <option value="score">Score</option>
              <option value="progress">Progress</option>
              <option value="updated">Last Updated</option>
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
                className={`inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-colors duration-150 ${
                  active
                    ? "border-[#38A3B8]/40 bg-[#38A3B8]/16 text-[#5CC2D6]"
                    : "border-[#EDEDED]/[0.08] bg-[#19191B] text-[#A1A1A6] hover:border-[#EDEDED]/[0.16] hover:text-[#EDEDED]"
                }`}
              >
                {opt.id !== "all" && (
                  <span
                    className={`h-2 w-2 rounded-full ${AIRING_SECTION_DOT_CLASSES[opt.id]}`}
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
        <div className="flex flex-col items-start rounded-2xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-8">
          <h2 className="text-base font-medium text-[#EDEDED]">
            {hasActiveFilter ? "No matching anime found" : "This list is empty"}
          </h2>
          <p className="mt-1 max-w-md text-sm text-[#A1A1A6]">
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
              className="mt-4 h-9 rounded-lg border border-[#EDEDED]/[0.1] bg-[#232325] px-4 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#2B2B2E]"
            >
              Clear filters
            </button>
          )}
        </div>
      ) : activeBucket === "planToWatch" ? (
        visiblePlanToWatchSections.length === 0 ? (
          <div className="flex flex-col items-start rounded-2xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-8">
            <h2 className="text-base font-medium text-[#EDEDED]">
              No Plan to Watch shows in this airing status
            </h2>
            <button
              type="button"
              onClick={() => setPtwAiringFilter("all")}
              className="mt-4 h-9 rounded-lg border border-[#EDEDED]/[0.1] bg-[#232325] px-4 text-xs font-medium text-[#EDEDED] hover:bg-[#2B2B2E]"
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
              <div className="flex items-center gap-2 border-b border-[#EDEDED]/[0.08] pb-2">
                <span
                  className={`h-2 w-2 rounded-full ${AIRING_SECTION_DOT_CLASSES[section.id]}`}
                />
                <h2 className="text-sm font-medium text-[#EDEDED]">{section.label}</h2>
                <span className="font-mono text-xs tabular-nums text-[#85858B]">
                  {section.entries.length}
                </span>
              </div>

              {viewMode === "grid" ? (
                <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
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
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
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
