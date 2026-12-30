import { useEffect, useMemo, useState } from "react";
import { CalendarClock, CalendarDays, Compass, Layers, Settings } from "lucide-react";
import { AnimeCard } from "../components/AnimeCard";
import { AnimeCompactTable } from "../components/AnimeCompactTable";
import { NowPlayingBanner } from "../components/NowPlayingBanner";
import { ViewModeToggle, type ViewMode } from "../components/ViewModeToggle";
import {
  type AnimeSortKey,
  type LocalBroadcastSchedule,
  getLocalBroadcastSchedule,
  matchesAnimeSearch,
  sortAnimeEntries,
} from "../lib/animeHelpers";
import { readTabState, usePersistTabState } from "../lib/tabStateCache";
import type { AnimeEntry } from "../lib/types";
import { useAppStore } from "../store/appStore";

interface AiringDayBucket {
  dayIdx: number;
  label: string;
  shortLabel: string;
  daysUntil: number;
  entries: AnimeEntry[];
}

export function CurrentlyWatchingPage() {
  const animeList = useAppStore((s) => s.animeList);
  const globalSearch = useAppStore((s) => s.globalSearch);
  const setGlobalSearch = useAppStore((s) => s.setGlobalSearch);
  const isLoadingAnimeList = useAppStore((s) => s.isLoadingAnimeList);
  const initialLoadDone = useAppStore((s) => s.initialLoadDone);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const openDiscover = useAppStore((s) => s.openDiscover);
  const setVisibleAnimeIds = useAppStore((s) => s.setVisibleAnimeIds);

  const cached = useMemo(
    () =>
      readTabState<{
        sortBy: AnimeSortKey;
        viewMode: ViewMode;
        selectedAiringDay?: number | null;
        groupByAiringDay?: boolean;
      }>("currentlyWatching"),
    [],
  );
  const [sortBy, setSortBy] = useState<AnimeSortKey>(cached?.sortBy ?? "updated");
  const [viewMode, setViewMode] = useState<ViewMode>(cached?.viewMode ?? "grid");
  const [selectedAiringDay, setSelectedAiringDay] = useState<number | null>(
    cached?.selectedAiringDay ?? null,
  );
  const [groupByAiringDay, setGroupByAiringDay] = useState<boolean>(
    cached?.groupByAiringDay ?? false,
  );

  const tabSnapshot = useMemo(
    () => ({ sortBy, viewMode, selectedAiringDay, groupByAiringDay }),
    [sortBy, viewMode, selectedAiringDay, groupByAiringDay],
  );
  usePersistTabState("currentlyWatching", tabSnapshot);

  const baseWatchingEntries = useMemo(() => {
    const filtered = animeList.filter(
      (entry) => entry.status === "watching" && matchesAnimeSearch(entry, globalSearch),
    );
    return sortAnimeEntries(filtered, sortBy);
  }, [animeList, globalSearch, sortBy]);

  const scheduleById = useMemo(() => {
    const map = new Map<number, LocalBroadcastSchedule>();
    const nowMs = Date.now();
    for (const entry of baseWatchingEntries) {
      const schedule = getLocalBroadcastSchedule(entry, nowMs);
      if (schedule) {
        map.set(entry.id, schedule);
      }
    }
    return map;
  }, [baseWatchingEntries]);

  const airingDayBuckets = useMemo<AiringDayBucket[]>(() => {
    const byDay = new Map<number, AiringDayBucket>();
    for (const entry of baseWatchingEntries) {
      const schedule = scheduleById.get(entry.id);
      if (!schedule) continue;
      const existing = byDay.get(schedule.localDayIdx);
      if (existing) {
        existing.entries.push(entry);
      } else {
        const label = schedule.isToday
          ? "Today"
          : schedule.isTomorrow
            ? "Tomorrow"
            : schedule.fullWeekday;
        const shortLabel = schedule.isToday
          ? "Today"
          : schedule.isTomorrow
            ? "Tomorrow"
            : schedule.shortWeekday;
        byDay.set(schedule.localDayIdx, {
          dayIdx: schedule.localDayIdx,
          label,
          shortLabel,
          daysUntil: schedule.daysUntil,
          entries: [entry],
        });
      }
    }
    return Array.from(byDay.values()).sort((a, b) => a.daysUntil - b.daysUntil);
  }, [baseWatchingEntries, scheduleById]);

  const watchingEntries = useMemo(() => {
    if (selectedAiringDay === null) return baseWatchingEntries;
    return baseWatchingEntries.filter(
      (entry) => scheduleById.get(entry.id)?.localDayIdx === selectedAiringDay,
    );
  }, [baseWatchingEntries, scheduleById, selectedAiringDay]);

  const unscheduledEntries = useMemo(
    () => watchingEntries.filter((entry) => !scheduleById.has(entry.id)),
    [watchingEntries, scheduleById],
  );

  const groupedSections = useMemo(() => {
    const sections = airingDayBuckets
      .filter((bucket) => selectedAiringDay === null || bucket.dayIdx === selectedAiringDay)
      .map((bucket) => ({
        id: `day-${bucket.dayIdx}`,
        label: bucket.label,
        entries: bucket.entries,
      }));
    if (selectedAiringDay === null && unscheduledEntries.length > 0) {
      sections.push({
        id: "unscheduled",
        label: "Other Watching",
        entries: unscheduledEntries,
      });
    }
    return sections;
  }, [airingDayBuckets, selectedAiringDay, unscheduledEntries]);

  useEffect(() => {
    if (
      selectedAiringDay !== null &&
      !airingDayBuckets.some((bucket) => bucket.dayIdx === selectedAiringDay)
    ) {
      setSelectedAiringDay(null);
    }
  }, [airingDayBuckets, selectedAiringDay]);

  useEffect(() => {
    setVisibleAnimeIds(watchingEntries.map((entry) => entry.id));
    return () => setVisibleAnimeIds(null);
  }, [watchingEntries, setVisibleAnimeIds]);

  const totalWatching = useMemo(
    () => animeList.filter((entry) => entry.status === "watching").length,
    [animeList],
  );

  const renderEntriesCollection = (entries: AnimeEntry[]) => {
    if (viewMode === "grid") {
      return (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-4 sm:gap-5">
          {entries.map((entry) => (
            <AnimeCard key={entry.id} entry={entry} variant="grid" />
          ))}
        </div>
      );
    }
    if (viewMode === "table") {
      return <AnimeCompactTable entries={entries} showStatusBadge={false} />;
    }
    return (
      <div className="flex flex-col gap-3">
        {entries.map((entry) => (
          <AnimeCard key={entry.id} entry={entry} variant="list" />
        ))}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <NowPlayingBanner />

      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#76C6D8]/[0.12] pb-4">
        <div>
          <div className="flex items-baseline gap-3">
            <h1 className="font-display text-2xl font-semibold tracking-[-0.01em] leading-tight text-[#EDF4F7]">
              Currently Watching
            </h1>
            <span className="font-mono text-xs tabular-nums text-[#758D9D]">
              {watchingEntries.length}
              {(globalSearch.trim() || selectedAiringDay !== null) &&
              totalWatching !== watchingEntries.length
                ? ` / ${totalWatching}`
                : ""}
            </span>
          </div>
          <p className="mt-1 text-sm text-[#9BB0BE]">
            Active playback recognition and ongoing shows
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-[#758D9D]">
            <span className="hidden sm:inline">Sort</span>
            <select
              aria-label="Sort currently watching"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as AnimeSortKey)}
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

      {airingDayBuckets.length > 0 && (
        <div
          data-testid="airing-day-strip"
          className="mineral-panel flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 inline-flex items-center gap-1.5 font-display text-xs font-semibold text-[#9BB0BE]">
              <CalendarClock strokeWidth={1.5} className="h-3.5 w-3.5 text-[#67D0E4]" />
              <span>Airing</span>
            </span>
            <button
              type="button"
              aria-pressed={selectedAiringDay === null}
              onClick={() => setSelectedAiringDay(null)}
              className={`gem-btn gem-btn-sm h-7 px-2.5 text-xs ${
                selectedAiringDay === null ? "gem-btn-beryl" : ""
              }`}
            >
              All ({baseWatchingEntries.length})
            </button>
            {airingDayBuckets.map((bucket) => {
              const active = selectedAiringDay === bucket.dayIdx;
              return (
                <button
                  key={bucket.dayIdx}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    setSelectedAiringDay((prev) =>
                      prev === bucket.dayIdx ? null : bucket.dayIdx,
                    )
                  }
                  className={`gem-btn gem-btn-sm h-7 px-2.5 text-xs ${
                    active
                      ? bucket.daysUntil === 0
                        ? "gem-btn-emerald"
                        : "gem-btn-beryl"
                      : ""
                  }`}
                >
                  <span>{bucket.shortLabel}</span>
                  <span className="ml-1 font-mono text-[11px] tabular-nums opacity-80">
                    {bucket.entries.length}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            data-testid="group-by-airing-day-toggle"
            aria-pressed={groupByAiringDay}
            onClick={() => setGroupByAiringDay((v) => !v)}
            className={`gem-btn gem-btn-sm h-7 gap-1.5 px-2.5 text-xs ${
              groupByAiringDay ? "gem-btn-beryl" : ""
            }`}
          >
            <Layers strokeWidth={1.5} className="h-3.5 w-3.5" />
            <span>Group by day</span>
          </button>
        </div>
      )}

      {isLoadingAnimeList && !initialLoadDone && animeList.length === 0 ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-4 sm:gap-5">
          {Array.from({ length: 6 }, (_, idx) => (
            <div key={idx} className="mineral-slab overflow-hidden">
              <div className="poster-shimmer aspect-[2/3] w-full" />
              <div className="space-y-2 p-3">
                <div className="h-4 w-3/4 rounded bg-[#1B2933]" />
                <div className="h-2 w-full rounded bg-[#1B2933]" />
              </div>
            </div>
          ))}
        </div>
      ) : watchingEntries.length === 0 ? (
        <div className="mineral-panel p-5 sm:p-7">
          {globalSearch.trim() ? (
            <div className="flex flex-col items-start">
              <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
                No matching shows in Currently Watching
              </h2>
              <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
                No ongoing anime matched &ldquo;{globalSearch.trim()}&rdquo;
              </p>
              <button
                type="button"
                onClick={() => setGlobalSearch("")}
                className="gem-btn mt-4 h-9 px-4 text-xs"
              >
                Clear search filter
              </button>
            </div>
          ) : (
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-center lg:gap-8">
              <div className="flex flex-col items-start">
                <h2 className="font-display text-lg font-semibold tracking-[-0.01em] text-[#EDF4F7]">
                  No shows currently watching
                </h2>
                <p className="mt-1.5 max-w-md text-sm leading-relaxed text-[#9BB0BE]">
                  Connect MyAnimeList in Settings to sync your ongoing list, or browse the seasonal
                  catalog to add shows locally.
                </p>
                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveTab("settings")}
                    className="gem-btn gem-btn-beryl h-9 gap-2 px-4 text-xs"
                  >
                    <Settings strokeWidth={1.5} className="h-4 w-4" />
                    Open Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => openDiscover("seasons")}
                    className="gem-btn h-9 gap-2 px-4 text-xs"
                  >
                    <CalendarDays strokeWidth={1.5} className="h-4 w-4 text-[#9BB0BE]" />
                    Browse Seasons
                  </button>
                  <button
                    type="button"
                    onClick={() => openDiscover("search")}
                    className="inline-flex h-9 items-center gap-1.5 px-2 font-display text-xs font-semibold text-[#9BB0BE] transition-colors duration-150 hover:text-[#EDF4F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#67D0E4]/75"
                  >
                    <Compass strokeWidth={1.5} className="h-4 w-4" />
                    Search Catalog
                  </button>
                </div>
              </div>

              <div className="mineral-well p-4">
                <dl className="divide-y divide-[#76C6D8]/[0.1] text-xs">
                  <div className="flex items-start justify-between gap-4 pb-2.5">
                    <dt className="font-display font-semibold text-[#EDF4F7]">Two-way sync</dt>
                    <dd className="text-right text-[#9BB0BE]">MyAnimeList OAuth or Local Only</dd>
                  </div>
                  <div className="flex items-start justify-between gap-4 py-2.5">
                    <dt className="font-display font-semibold text-[#EDF4F7]">Auto recognition</dt>
                    <dd className="text-right text-[#9BB0BE]">mpv, MPC-HC, VLC, PotPlayer</dd>
                  </div>
                  <div className="flex items-start justify-between gap-4 pt-2.5">
                    <dt className="font-display font-semibold text-[#EDF4F7]">Local library</dt>
                    <dd className="text-right text-[#9BB0BE]">Dual watched &amp; on-disk progress</dd>
                  </div>
                </dl>
              </div>
            </div>
          )}
        </div>
      ) : groupByAiringDay && airingDayBuckets.length > 0 ? (
        <div className="flex flex-col gap-6">
          {groupedSections.map((section) => (
            <section
              key={section.id}
              data-testid={`airing-group-${section.id}`}
              className="flex flex-col gap-3"
            >
              <div className="flex items-baseline justify-between border-b border-[#76C6D8]/[0.1] pb-1.5">
                <h2 className="font-display text-sm font-semibold text-[#EDF4F7]">
                  {section.label}
                </h2>
                <span className="font-mono text-xs tabular-nums text-[#758D9D]">
                  {section.entries.length}
                </span>
              </div>
              {renderEntriesCollection(section.entries)}
            </section>
          ))}
        </div>
      ) : (
        renderEntriesCollection(watchingEntries)
      )}
    </div>
  );
}
