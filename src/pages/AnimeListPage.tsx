import { useEffect, useMemo, useState } from "react";
import { Layers, Play, Search, Shuffle, Sparkles, Tag, X } from "lucide-react";
import { AnimeCard } from "../components/AnimeCard";
import { AnimeCompactTable } from "../components/AnimeCompactTable";
import { MissingSequelsDrawer } from "../components/MissingSequelsDrawer";
import { ReliablePoster } from "../components/ReliablePoster";
import { ScoreIcon, getScoreColorClass } from "../components/ScoreIcon";
import { ViewModeToggle, type ViewMode } from "../components/ViewModeToggle";
import {
  EPISODE_RANGE_OPTIONS,
  type AnimeFormatFilter,
  type AnimeSortKey,
  type EpisodeRangeFilter,
  type PlanToWatchSectionId,
  formatSeasonLabel,
  groupByScoreTier,
  groupPlanToWatchByAiring,
  matchesAnimeSearch,
  matchesEpisodeRange,
  normalizeAnimeFormat,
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
  const setSelectedAnimeId = useAppStore((s) => s.setSelectedAnimeId);
  const setVisibleAnimeIds = useAppStore((s) => s.setVisibleAnimeIds);
  const updateAnimeProgress = useAppStore((s) => s.updateAnimeProgress);
  const addToast = useAppStore((s) => s.addToast);

  const cached = useMemo(
    () =>
      readTabState<{
        activeBucket: ListBucket;
        ptwAiringFilter: PlanToWatchSectionId | "all";
        formatFilter?: AnimeFormatFilter;
        episodeRangeFilter?: EpisodeRangeFilter;
        groupByScore?: boolean;
        yearFilter?: string;
        seasonFilter?: string;
        tagFilter?: string;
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
  const [formatFilter, setFormatFilter] = useState<AnimeFormatFilter>(
    cached?.formatFilter ?? "all",
  );
  const [episodeRangeFilter, setEpisodeRangeFilter] = useState<EpisodeRangeFilter>(
    cached?.episodeRangeFilter ?? "all",
  );
  const [groupByScore, setGroupByScore] = useState<boolean>(cached?.groupByScore ?? false);
  const [showMissingSequels, setShowMissingSequels] = useState(false);
  const [yearFilter, setYearFilter] = useState<string>(cached?.yearFilter ?? "all");
  const [seasonFilter, setSeasonFilter] = useState<string>(cached?.seasonFilter ?? "all");
  const [tagFilter, setTagFilter] = useState<string>(cached?.tagFilter ?? "all");
  const [localFilter, setLocalFilter] = useState(cached?.localFilter ?? "");
  const [sortBy, setSortBy] = useState<AnimeSortKey>(cached?.sortBy ?? "updated");
  const [viewMode, setViewMode] = useState<ViewMode>(cached?.viewMode ?? "grid");
  const [pickedAnimeId, setPickedAnimeId] = useState<number | null>(null);
  const [isStartingPick, setIsStartingPick] = useState(false);

  const tabSnapshot = useMemo(
    () => ({
      activeBucket,
      ptwAiringFilter,
      formatFilter,
      episodeRangeFilter,
      groupByScore,
      yearFilter,
      seasonFilter,
      tagFilter,
      localFilter,
      sortBy,
      viewMode,
    }),
    [
      activeBucket,
      ptwAiringFilter,
      formatFilter,
      episodeRangeFilter,
      groupByScore,
      yearFilter,
      seasonFilter,
      tagFilter,
      localFilter,
      sortBy,
      viewMode,
    ],
  );
  usePersistTabState("animeList", tabSnapshot);

  const supportsYearSeasonFilter =
    activeBucket === "completed" || activeBucket === "onHold";

  const bucketYearOptions = useMemo(() => {
    if (!supportsYearSeasonFilter) return [];
    const years = new Set<number>();
    for (const entry of animeList) {
      if (entry.status !== activeBucket) continue;
      if (entry.seasonYear && entry.seasonYear > 1900) {
        years.add(entry.seasonYear);
      } else if (entry.startDate) {
        const parsed = Number.parseInt(entry.startDate.slice(0, 4), 10);
        if (Number.isFinite(parsed) && parsed > 1900) years.add(parsed);
      }
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [animeList, activeBucket, supportsYearSeasonFilter]);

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

  const availableTags = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const entry of animeList) {
      if (activeBucket !== "all" && entry.status !== activeBucket) continue;
      for (const rawTag of entry.customTags ?? []) {
        const label = rawTag.trim();
        if (!label) continue;
        const key = label.toLowerCase();
        const prev = counts.get(key);
        if (prev) {
          prev.count += 1;
        } else {
          counts.set(key, { label, count: 1 });
        }
      }
    }
    return Array.from(counts.entries())
      .map(([key, value]) => ({ key, ...value }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [animeList, activeBucket]);

  useEffect(() => {
    if (tagFilter !== "all" && !availableTags.some((t) => t.key === tagFilter)) {
      setTagFilter("all");
    }
  }, [availableTags, tagFilter]);

  const visibleEntries = useMemo(() => {
    const filtered = animeList.filter((entry) => {
      if (activeBucket !== "all" && entry.status !== activeBucket) {
        return false;
      }
      if (tagFilter !== "all") {
        const hasTag = (entry.customTags ?? []).some(
          (t) => t.trim().toLowerCase() === tagFilter,
        );
        if (!hasTag) return false;
      }
      if (formatFilter !== "all") {
        if (normalizeAnimeFormat(entry.mediaType) !== formatFilter) {
          return false;
        }
      }
      if (!matchesEpisodeRange(entry, episodeRangeFilter)) {
        return false;
      }
      if (supportsYearSeasonFilter) {
        if (yearFilter !== "all") {
          const entryYear =
            entry.seasonYear ??
            (entry.startDate ? Number.parseInt(entry.startDate.slice(0, 4), 10) : null);
          if (String(entryYear ?? "") !== yearFilter) {
            return false;
          }
        }
        if (seasonFilter !== "all") {
          if ((entry.season ?? "").trim().toLowerCase() !== seasonFilter) {
            return false;
          }
        }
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
  }, [
    animeList,
    activeBucket,
    tagFilter,
    formatFilter,
    episodeRangeFilter,
    supportsYearSeasonFilter,
    yearFilter,
    seasonFilter,
    globalSearch,
    localFilter,
    sortBy,
  ]);

  const completedScoreTiers = useMemo(
    () => (activeBucket === "completed" && groupByScore ? groupByScoreTier(visibleEntries) : []),
    [activeBucket, groupByScore, visibleEntries],
  );

  const planToWatchSections = useMemo(
    () => (activeBucket === "planToWatch" ? groupPlanToWatchByAiring(visibleEntries) : []),
    [activeBucket, visibleEntries],
  );

  const visiblePlanToWatchSections = useMemo(() => {
    if (ptwAiringFilter === "all") return planToWatchSections;
    return planToWatchSections.filter((s) => s.id === ptwAiringFilter);
  }, [planToWatchSections, ptwAiringFilter]);

  const visiblePlanToWatchPool = useMemo(
    () => visiblePlanToWatchSections.flatMap((section) => section.entries),
    [visiblePlanToWatchSections],
  );

  useEffect(() => {
    const ordered = activeBucket === "planToWatch" ? visiblePlanToWatchPool : visibleEntries;
    setVisibleAnimeIds(ordered.map((entry) => entry.id));
    return () => setVisibleAnimeIds(null);
  }, [activeBucket, visiblePlanToWatchPool, visibleEntries, setVisibleAnimeIds]);

  const pickedAnime = useMemo(() => {
    if (activeBucket !== "planToWatch" || pickedAnimeId === null) return null;
    return visiblePlanToWatchPool.find((entry) => entry.id === pickedAnimeId) ?? null;
  }, [activeBucket, pickedAnimeId, visiblePlanToWatchPool]);

  const handlePickRandom = () => {
    if (visiblePlanToWatchPool.length === 0) return;
    if (visiblePlanToWatchPool.length === 1) {
      setPickedAnimeId(visiblePlanToWatchPool[0].id);
      return;
    }
    const candidates = visiblePlanToWatchPool.filter((entry) => entry.id !== pickedAnimeId);
    const pool = candidates.length > 0 ? candidates : visiblePlanToWatchPool;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    setPickedAnimeId(chosen.id);
  };

  const handleStartPickedAnime = async () => {
    if (!pickedAnime || isStartingPick) return;
    setIsStartingPick(true);
    try {
      await updateAnimeProgress(pickedAnime.id, { status: "watching" });
      setPickedAnimeId(null);
      addToast({
        title: `Started ${pickedAnime.title}`,
        description: "Moved to Currently Watching",
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Failed to start anime",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setIsStartingPick(false);
    }
  };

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

  const hasActiveFilter = Boolean(
    globalSearch.trim() ||
      localFilter.trim() ||
      formatFilter !== "all" ||
      episodeRangeFilter !== "all" ||
      (supportsYearSeasonFilter && (yearFilter !== "all" || seasonFilter !== "all")),
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#76C6D8]/[0.12] pb-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-[-0.01em] leading-tight text-[#EDF4F7]">Anime List</h1>
          <p className="mt-1 text-sm text-[#9BB0BE]">
            Manage entries across all status lists
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            data-testid="open-missing-sequels-btn"
            onClick={() => setShowMissingSequels(true)}
            className="gem-btn gem-btn-sm h-8 gap-1.5 px-3 text-xs"
          >
            <Sparkles strokeWidth={1.5} className="h-3.5 w-3.5 text-[#67D0E4]" />
            <span>Missing Sequels</span>
          </button>
          <span className="font-mono text-xs tabular-nums text-[#758D9D]">
            Showing {visibleEntries.length} of {bucketCounts[activeBucket]}
          </span>
        </div>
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
                    setPickedAnimeId(null);
                  }
                  if (bucket.id !== activeBucket) {
                    setYearFilter("all");
                    setSeasonFilter("all");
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
          <select
            aria-label="Filter by format"
            value={formatFilter}
            onChange={(e) => setFormatFilter(e.target.value as AnimeFormatFilter)}
            className="mineral-input h-9 px-3 text-xs font-medium"
          >
            <option value="all">All formats</option>
            <option value="tv">TV</option>
            <option value="movie">Movie</option>
            <option value="ova">OVA</option>
            <option value="ona">ONA</option>
            <option value="special">Special</option>
          </select>

          <select
            aria-label="Filter by episode length"
            value={episodeRangeFilter}
            onChange={(e) => setEpisodeRangeFilter(e.target.value as EpisodeRangeFilter)}
            className="mineral-input h-9 px-3 text-xs font-medium"
          >
            {EPISODE_RANGE_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          {activeBucket === "completed" && (
            <button
              type="button"
              data-testid="anime-score-tier-toggle"
              aria-pressed={groupByScore}
              onClick={() => setGroupByScore((prev) => !prev)}
              className={`gem-btn gem-btn-sm h-9 gap-1.5 px-3 text-xs ${
                groupByScore ? "gem-btn-beryl" : ""
              }`}
            >
              <Layers strokeWidth={1.5} className="h-3.5 w-3.5" />
              <span>Group by score</span>
            </button>
          )}

          {supportsYearSeasonFilter && (
            <>
              <select
                aria-label="Filter by year"
                value={yearFilter}
                onChange={(e) => setYearFilter(e.target.value)}
                className="mineral-input h-9 px-3 font-mono text-xs font-medium tabular-nums"
              >
                <option value="all">All years</option>
                {bucketYearOptions.map((y) => (
                  <option key={y} value={String(y)}>
                    {y}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by season"
                value={seasonFilter}
                onChange={(e) => setSeasonFilter(e.target.value)}
                className="mineral-input h-9 px-3 text-xs font-medium"
              >
                <option value="all">All seasons</option>
                <option value="winter">Winter</option>
                <option value="spring">Spring</option>
                <option value="summer">Summer</option>
                <option value="fall">Fall</option>
              </select>
            </>
          )}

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

      {availableTags.length > 0 && (
        <div
          data-testid="anime-tag-filter-bar"
          role="group"
          aria-label="Filter anime by custom tag"
          className="flex flex-wrap items-center gap-1.5"
        >
          <span className="mr-1 inline-flex items-center gap-1 text-xs text-[#758D9D]">
            <Tag strokeWidth={1.5} className="h-3.5 w-3.5 text-[#67D0E4]" />
            <span>Tags</span>
          </span>
          <button
            type="button"
            aria-pressed={tagFilter === "all"}
            onClick={() => setTagFilter("all")}
            className={`gem-btn gem-btn-sm h-7 px-2.5 text-xs ${
              tagFilter === "all" ? "gem-btn-beryl" : ""
            }`}
          >
            All
          </button>
          {availableTags.map((tag) => {
            const active = tagFilter === tag.key;
            return (
              <button
                key={tag.key}
                type="button"
                aria-pressed={active}
                onClick={() => setTagFilter((prev) => (prev === tag.key ? "all" : tag.key))}
                className={`gem-btn gem-btn-sm h-7 px-2.5 text-xs ${
                  active ? "gem-btn-beryl" : ""
                }`}
              >
                <span>{tag.label}</span>
                <span className="ml-1 font-mono text-[11px] tabular-nums opacity-80">
                  {tag.count}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {activeBucket === "planToWatch" && visibleEntries.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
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

          {visiblePlanToWatchPool.length > 0 && (
            <button
              type="button"
              onClick={handlePickRandom}
              aria-label="Pick for me"
              title="Pick a random anime from the currently visible Plan to Watch list"
              className="gem-btn gem-btn-beryl gem-btn-sm h-8 shrink-0 gap-1.5 px-3 text-xs"
            >
              <Shuffle strokeWidth={1.6} className="h-3.5 w-3.5" />
              <span>Pick for me</span>
            </button>
          )}
        </div>
      )}

      {pickedAnime && (
        <div
          data-testid="ptw-random-pick"
          className="mineral-panel flex flex-wrap items-center justify-between gap-4 border border-[#67D0E4]/35 bg-[#12222C]/90 p-3.5"
        >
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSelectedAnimeId(pickedAnime.id)}
              aria-label={`Open ${pickedAnime.title} details`}
              className="h-14 w-10 shrink-0 overflow-hidden rounded border border-[#76C6D8]/25 bg-[#0A1014]"
            >
              <ReliablePoster
                coverUrl={pickedAnime.coverUrl}
                title={pickedAnime.title}
                className="h-full w-full"
              />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[11px] font-semibold tracking-[0.06em] text-[#79E1F4] uppercase">
                <Shuffle strokeWidth={1.6} className="h-3 w-3" />
                <span>Picked for you</span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAnimeId(pickedAnime.id)}
                className="font-display mt-0.5 block truncate text-left text-sm font-semibold text-[#EDF4F7] transition-colors duration-150 hover:text-[#67D0E4]"
              >
                {pickedAnime.title}
              </button>
              <div className="mt-0.5 flex flex-wrap items-center gap-2.5 text-xs text-[#9BB0BE]">
                {pickedAnime.episodesTotal != null && (
                  <span className="font-mono tabular-nums">{pickedAnime.episodesTotal} eps</span>
                )}
                {formatSeasonLabel(pickedAnime.season, pickedAnime.seasonYear) && (
                  <span>{formatSeasonLabel(pickedAnime.season, pickedAnime.seasonYear)}</span>
                )}
                {pickedAnime.meanScore != null && pickedAnime.meanScore > 0 && (
                  <span
                    className={`inline-flex items-center gap-1 font-mono font-semibold tabular-nums ${getScoreColorClass(pickedAnime.meanScore, 2)}`}
                  >
                    <ScoreIcon score={pickedAnime.meanScore} decimals={2} className="h-3.5 w-3.5" />
                    {pickedAnime.meanScore.toFixed(2)}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isStartingPick}
              onClick={() => void handleStartPickedAnime()}
              className="gem-btn gem-btn-emerald gem-btn-sm h-8 gap-1.5 px-3 text-xs"
            >
              <Play strokeWidth={1.5} className="h-3.5 w-3.5 fill-current" />
              <span>Start Watching</span>
            </button>
            <button
              type="button"
              disabled={visiblePlanToWatchPool.length <= 1}
              onClick={handlePickRandom}
              aria-label="Re-roll random pick"
              className="gem-btn gem-btn-sm h-8 gap-1.5 px-3 text-xs"
            >
              <Shuffle strokeWidth={1.5} className="h-3.5 w-3.5" />
              <span>Re-roll</span>
            </button>
            <button
              type="button"
              onClick={() => setPickedAnimeId(null)}
              aria-label="Dismiss random pick"
              className="rounded p-1.5 text-[#758D9D] transition-colors duration-150 hover:bg-[#1B2933] hover:text-[#EDF4F7]"
            >
              <X strokeWidth={1.5} className="h-4 w-4" />
            </button>
          </div>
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
                setFormatFilter("all");
                setEpisodeRangeFilter("all");
                setYearFilter("all");
                setSeasonFilter("all");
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
              ) : viewMode === "table" ? (
                <AnimeCompactTable entries={section.entries} showStatusBadge={false} />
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
      ) : activeBucket === "completed" && groupByScore ? (
        <div className="flex flex-col gap-8" data-testid="anime-score-tier-view">
          {completedScoreTiers.map((group) => (
            <section
              key={group.tier}
              aria-label={`Score ${group.label}`}
              data-testid={`anime-score-tier-${group.tier}`}
              className="flex flex-col gap-4"
            >
              <div className="flex items-center gap-2 border-b border-[#76C6D8]/[0.12] pb-2">
                {group.tier > 0 && (
                  <ScoreIcon score={group.tier} className="h-4 w-4 shrink-0" />
                )}
                <h2
                  className={`font-display text-sm font-semibold ${
                    group.tier > 0 ? getScoreColorClass(group.tier) : "text-[#9BB0BE]"
                  }`}
                >
                  {group.label}
                </h2>
                <span className="font-mono text-xs tabular-nums text-[#758D9D]">
                  {group.entries.length}
                </span>
              </div>

              {viewMode === "grid" ? (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-4 sm:gap-5">
                  {group.entries.map((entry) => (
                    <AnimeCard key={entry.id} entry={entry} variant="grid" />
                  ))}
                </div>
              ) : viewMode === "table" ? (
                <AnimeCompactTable entries={group.entries} showStatusBadge={false} />
              ) : (
                <div className="flex flex-col gap-3">
                  {group.entries.map((entry) => (
                    <AnimeCard key={entry.id} entry={entry} variant="list" showStatusBadge={false} />
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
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
      ) : viewMode === "table" ? (
        <AnimeCompactTable
          entries={visibleEntries}
          showStatusBadge={activeBucket === "all"}
        />
      ) : (
        <div className="flex flex-col gap-3">
          {visibleEntries.map((entry) => (
            <AnimeCard key={entry.id} entry={entry} variant="list" showStatusBadge />
          ))}
        </div>
      )}

      <MissingSequelsDrawer
        open={showMissingSequels}
        onClose={() => setShowMissingSequels(false)}
      />
    </div>
  );
}
