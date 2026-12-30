import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Calendar, Flame, RefreshCw, Trophy } from "lucide-react";
import { ScoreIcon, getScoreColorClass } from "../components/ScoreIcon";
import { readTabState, usePersistTabState } from "../lib/tabStateCache";
import {
  type ActivityHeatmapDay,
  type StatisticsTimeframe,
  buildActivityHeatmap,
  computeTimeframeAnimeStats,
  computeTimeframeMangaStats,
  computeYearInReview,
  getAvailableReviewYears,
} from "../lib/statsHelpers";
import { tauriApi } from "../lib/tauri";
import type { HistoryEvent, LibraryStats, MangaStats } from "../lib/types";
import { useAppStore } from "../store/appStore";

interface AnimeStatusSegment {
  key: keyof LibraryStats["statusCounts"];
  label: string;
  barClass: string;
  dotClass: string;
}

interface MangaStatusSegment {
  key: keyof MangaStats["statusCounts"];
  label: string;
  barClass: string;
  dotClass: string;
}

const ANIME_STATUS_SEGMENTS: AnimeStatusSegment[] = [
  { key: "watching", label: "Watching", barClass: "bg-[#38A3B8]", dotClass: "bg-[#38A3B8]" },
  { key: "completed", label: "Completed", barClass: "bg-[#7289DA]", dotClass: "bg-[#7289DA]" },
  { key: "onHold", label: "On Hold", barClass: "bg-[#D9A14A]", dotClass: "bg-[#D9A14A]" },
  { key: "dropped", label: "Dropped", barClass: "bg-[#E5484D]", dotClass: "bg-[#E5484D]" },
  { key: "planToWatch", label: "Plan to Watch", barClass: "bg-[#2C4250]", dotClass: "bg-[#758D9D]" },
];

const MANGA_STATUS_SEGMENTS: MangaStatusSegment[] = [
  { key: "reading", label: "Reading", barClass: "bg-[#38A3B8]", dotClass: "bg-[#38A3B8]" },
  { key: "completed", label: "Completed", barClass: "bg-[#7289DA]", dotClass: "bg-[#7289DA]" },
  { key: "onHold", label: "On Hold", barClass: "bg-[#D9A14A]", dotClass: "bg-[#D9A14A]" },
  { key: "dropped", label: "Dropped", barClass: "bg-[#E5484D]", dotClass: "bg-[#E5484D]" },
  { key: "planToRead", label: "Plan to Read", barClass: "bg-[#2C4250]", dotClass: "bg-[#758D9D]" },
];

const EMPTY_ANIME_STATS: LibraryStats = {
  totalAnime: 0,
  totalEpisodesWatched: 0,
  estimatedDaysWatched: 0,
  meanScore: 0,
  scoredCount: 0,
  statusCounts: { watching: 0, completed: 0, onHold: 0, dropped: 0, planToWatch: 0 },
  scoreDistribution: [],
  topGenres: [],
};

const EMPTY_MANGA_STATS: MangaStats = {
  totalManga: 0,
  totalChaptersRead: 0,
  totalVolumesRead: 0,
  meanScore: 0,
  scoredCount: 0,
  statusCounts: { reading: 0, completed: 0, onHold: 0, dropped: 0, planToRead: 0 },
  scoreDistribution: [],
  topGenres: [],
};

function normalizeScores(distribution: Array<{ score: number; count: number }>) {
  const map = new Map<number, number>();
  for (const bucket of distribution) {
    map.set(bucket.score, bucket.count);
  }
  return Array.from({ length: 10 }, (_, idx) => {
    const score = idx + 1;
    return { score, count: map.get(score) ?? 0 };
  });
}

export function StatisticsPage() {
  const animeList = useAppStore((s) => s.animeList);
  const mangaList = useAppStore((s) => s.mangaList);

  const cached = useMemo(
    () =>
      readTabState<{
        timeframe?: StatisticsTimeframe;
        stats: LibraryStats | null;
        mangaStats: MangaStats | null;
      }>("statistics"),
    [],
  );

  const [timeframe, setTimeframe] = useState<StatisticsTimeframe>(
    cached?.timeframe ?? "allTime",
  );
  const [allTimeStats, setAllTimeStats] = useState<LibraryStats | null>(cached?.stats ?? null);
  const [allTimeMangaStats, setAllTimeMangaStats] = useState<MangaStats | null>(
    cached?.mangaStats ?? null,
  );
  const [historyEvents, setHistoryEvents] = useState<HistoryEvent[]>([]);
  const [hoveredDay, setHoveredDay] = useState<ActivityHeatmapDay | null>(null);
  const [isLoading, setIsLoading] = useState(!cached?.stats);
  const [error, setError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const tabSnapshot = useMemo(
    () => ({ timeframe, stats: allTimeStats, mangaStats: allTimeMangaStats }),
    [timeframe, allTimeStats, allTimeMangaStats],
  );
  usePersistTabState("statistics", tabSnapshot);

  const loadStats = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const [animeNext, mangaRes, historyRes] = await Promise.all([
        tauriApi.getStatistics(),
        tauriApi.getMangaStatistics().catch(() => EMPTY_MANGA_STATS),
        tauriApi.getHistory(2500, "media").catch(() => []),
      ]);
      if (seq !== requestSeqRef.current) return;
      setAllTimeStats(animeNext);
      setAllTimeMangaStats(mangaRes ?? EMPTY_MANGA_STATS);
      setHistoryEvents(Array.isArray(historyRes) ? historyRes : []);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("invoke")) {
        setAllTimeStats(EMPTY_ANIME_STATS);
        setAllTimeMangaStats(EMPTY_MANGA_STATS);
        setHistoryEvents([]);
      } else {
        setError(msg);
      }
    } finally {
      if (seq === requestSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadStats();
  }, [loadStats, animeList, mangaList]);

  const stats = useMemo<LibraryStats | null>(() => {
    if (timeframe === "allTime") return allTimeStats;
    return computeTimeframeAnimeStats(animeList, historyEvents, timeframe);
  }, [timeframe, allTimeStats, animeList, historyEvents]);

  const mangaStats = useMemo<MangaStats | null>(() => {
    if (timeframe === "allTime") return allTimeMangaStats;
    return computeTimeframeMangaStats(mangaList, historyEvents, timeframe);
  }, [timeframe, allTimeMangaStats, mangaList, historyEvents]);

  const animeScores = useMemo(
    () => normalizeScores(stats?.scoreDistribution ?? []),
    [stats],
  );
  const animeMaxScore = useMemo(
    () => Math.max(0, ...animeScores.map((b) => b.count)),
    [animeScores],
  );
  const animeMaxGenre = useMemo(
    () => Math.max(1, ...(stats?.topGenres.map((g) => g.count) ?? [0])),
    [stats],
  );

  const mangaScores = useMemo(
    () => normalizeScores(mangaStats?.scoreDistribution ?? []),
    [mangaStats],
  );
  const mangaMaxScore = useMemo(
    () => Math.max(0, ...mangaScores.map((b) => b.count)),
    [mangaScores],
  );
  const mangaMaxGenre = useMemo(
    () => Math.max(1, ...(mangaStats?.topGenres.map((g) => g.count) ?? [0])),
    [mangaStats],
  );

  const hoursWatched = stats ? stats.estimatedDaysWatched * 24 : 0;

  const heatmap = useMemo(() => buildActivityHeatmap(historyEvents), [historyEvents]);

  const reviewYears = useMemo(
    () => getAvailableReviewYears(animeList, mangaList, historyEvents),
    [animeList, mangaList, historyEvents],
  );
  const [selectedReviewYear, setSelectedReviewYear] = useState<number>(
    () => new Date().getFullYear(),
  );
  useEffect(() => {
    if (reviewYears.length > 0 && !reviewYears.includes(selectedReviewYear)) {
      setSelectedReviewYear(reviewYears[0]);
    }
  }, [reviewYears, selectedReviewYear]);

  const yearReview = useMemo(
    () => computeYearInReview(selectedReviewYear, animeList, mangaList, historyEvents),
    [selectedReviewYear, animeList, mangaList, historyEvents],
  );

  const HEATMAP_LEVEL_CLASSES: Record<0 | 1 | 2 | 3 | 4, string> = {
    0: "bg-[#111B22] border-[#76C6D8]/[0.09]",
    1: "bg-[#16424E] border-[#38A3B8]/30",
    2: "bg-[#1F6A7B] border-[#4DB7CC]/40",
    3: "bg-[#2F99AE] border-[#67D0E4]/50",
    4: "bg-[#67D0E4] border-[#A5F0FF]/70",
  };

  const formatHeatmapDayTooltip = (day: ActivityHeatmapDay): string => {
    if (day.total === 0) return `${day.label} · No episodes or chapters logged`;
    const parts: string[] = [];
    if (day.episodes > 0) {
      parts.push(`${day.episodes} ${day.episodes === 1 ? "episode" : "episodes"} watched`);
    }
    if (day.chapters > 0) {
      parts.push(`${day.chapters} ${day.chapters === 1 ? "chapter" : "chapters"} read`);
    }
    return `${day.label} · ${parts.join(" · ")}`;
  };

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#76C6D8]/[0.12] pb-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-[-0.01em] leading-tight text-[#EDF4F7]">Statistics</h1>
          <p className="mt-1 text-sm text-[#9BB0BE]">
            Anime and manga metrics, score distributions, and top genres
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            role="group"
            aria-label="Statistics timeframe"
            className="mineral-well flex items-center gap-1 p-1"
          >
            {(
              [
                { id: "allTime", label: "All Time" },
                { id: "thisYear", label: "This Year" },
                { id: "thisMonth", label: "This Month" },
              ] as Array<{ id: StatisticsTimeframe; label: string }>
            ).map((opt) => {
              const active = timeframe === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTimeframe(opt.id)}
                  className={`h-8 px-3 text-xs transition-colors duration-150 ${
                    active
                      ? "gem-btn gem-btn-beryl gem-btn-sm"
                      : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:bg-[#142029] hover:text-[#EDF4F7]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => void loadStats()}
            disabled={isLoading}
            className="gem-btn h-9 gap-2 px-3.5 text-xs"
          >
            <RefreshCw
              strokeWidth={1.5}
              className={`h-4 w-4 text-[#9BB0BE] ${isLoading ? "animate-spin" : ""}`}
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error ? (
        <div className="mineral-panel mineral-panel-garnet flex items-center justify-between px-4 py-3 text-sm text-[#EDF4F7]">
          <span>Failed to load statistics: {error}</span>
          <button
            type="button"
            onClick={() => void loadStats()}
            className="gem-btn gem-btn-garnet gem-btn-sm h-8 px-3 text-xs"
          >
            Retry
          </button>
        </div>
      ) : isLoading && !stats ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, idx) => (
            <div
              key={idx}
              className="mineral-slab h-28"
            />
          ))}
        </div>
      ) : stats ? (
        <>
          {/* --- YEAR IN REVIEW RECAP --- */}
          <section
            aria-label="Year in Review"
            data-testid="year-in-review"
            className="mineral-panel flex flex-col gap-5 p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Calendar strokeWidth={1.5} className="h-4 w-4 text-[#67D0E4]" />
                <div>
                  <h2 className="font-display text-sm font-semibold text-[#EDF4F7]">
                    Year in Review · {yearReview.year}
                  </h2>
                  <p className="mt-0.5 text-xs text-[#758D9D]">
                    Annual recap of finished titles, watch hours, chapters read, and top picks
                  </p>
                </div>
              </div>
              <select
                aria-label="Select Year in Review"
                value={selectedReviewYear}
                onChange={(e) => setSelectedReviewYear(Number.parseInt(e.target.value, 10))}
                className="mineral-input h-8 px-3 font-mono text-xs font-medium tabular-nums"
              >
                {reviewYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="mineral-slab p-3.5">
                <p className="text-[11px] text-[#758D9D]">Titles Finished</p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#EDF4F7]">
                  {yearReview.animeFinished.length + yearReview.mangaFinished.length}
                </p>
                <p className="mt-0.5 text-[11px] text-[#9BB0BE]">
                  {yearReview.animeFinished.length} anime · {yearReview.mangaFinished.length} manga
                </p>
              </div>
              <div className="mineral-slab p-3.5">
                <p className="text-[11px] text-[#758D9D]">Hours Watched</p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#8CE6F7]">
                  {yearReview.hoursWatched.toFixed(1)}h
                </p>
                <p className="mt-0.5 text-[11px] text-[#9BB0BE]">
                  {yearReview.episodesWatched} episodes
                </p>
              </div>
              <div className="mineral-slab p-3.5">
                <p className="text-[11px] text-[#758D9D]">Chapters Read</p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#B7C7FA]">
                  {yearReview.chaptersRead}
                </p>
                <p className="mt-0.5 text-[11px] text-[#9BB0BE]">
                  {yearReview.mangaFinished.length} completed manga
                </p>
              </div>
              <div className="mineral-slab p-3.5">
                <p className="flex items-center gap-1 text-[11px] text-[#758D9D]">
                  <Flame strokeWidth={1.5} className="h-3 w-3 text-[#ECC06D]" />
                  <span>Busiest Day</span>
                </p>
                {yearReview.busiestDay ? (
                  <>
                    <p className="mt-1 font-mono text-sm font-semibold text-[#ECC06D]">
                      {yearReview.busiestDay.label}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-[#9BB0BE]">
                      {yearReview.busiestDay.episodes} ep · {yearReview.busiestDay.chapters} ch
                    </p>
                  </>
                ) : (
                  <p className="mt-1 text-xs text-[#758D9D]">No daily history</p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="mineral-well space-y-2 p-3.5">
                <p className="flex items-center gap-1.5 text-xs font-medium text-[#C7D7E0]">
                  <Trophy strokeWidth={1.5} className="h-3.5 w-3.5 text-[#ECC06D]" />
                  <span>Top-Rated Picks</span>
                </p>
                {yearReview.topAnimePicks.length === 0 && yearReview.topMangaPicks.length === 0 ? (
                  <p className="text-xs text-[#758D9D]">No scored titles in {yearReview.year}</p>
                ) : (
                  <ul className="space-y-1.5 text-xs">
                    {[
                      ...yearReview.topAnimePicks.map((a) => ({
                        key: `a-${a.id}`,
                        title: a.title,
                        score: a.score,
                        kind: "Anime",
                      })),
                      ...yearReview.topMangaPicks.map((m) => ({
                        key: `m-${m.id}`,
                        title: m.title,
                        score: m.score,
                        kind: "Manga",
                      })),
                    ]
                      .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
                      .slice(0, 5)
                      .map((pick) => (
                        <li
                          key={pick.key}
                          className="flex items-center justify-between gap-2 text-[#E5EFF4]"
                        >
                          <span className="truncate">{pick.title}</span>
                          <span
                            className={`shrink-0 font-mono font-semibold tabular-nums ${getScoreColorClass(pick.score)}`}
                          >
                            {pick.score.toFixed(0)}
                          </span>
                        </li>
                      ))}
                  </ul>
                )}
              </div>

              <div className="mineral-well space-y-2 p-3.5">
                <p className="text-xs font-medium text-[#C7D7E0]">Top Genres</p>
                {yearReview.topGenres.length === 0 ? (
                  <p className="text-xs text-[#758D9D]">No genre data for {yearReview.year}</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {yearReview.topGenres.map((g) => (
                      <span
                        key={g.genre}
                        className="mineral-clasp bg-[#0B1217] px-2 py-0.5 text-xs text-[#C7D7E0]"
                      >
                        {g.genre} <span className="font-mono text-[#758D9D]">{g.count}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="mineral-well space-y-2 p-3.5">
                <p className="text-xs font-medium text-[#C7D7E0]">Top Studios</p>
                {yearReview.topStudios.length === 0 ? (
                  <p className="text-xs text-[#758D9D]">No studio data for {yearReview.year}</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {yearReview.topStudios.map((s) => (
                      <span
                        key={s.studio}
                        className="mineral-clasp bg-[#0B1217] px-2 py-0.5 text-xs text-[#8CE6F7]"
                      >
                        {s.studio} <span className="font-mono text-[#758D9D]">{s.count}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* --- DAILY WATCH/READ ACTIVITY HEATMAP --- */}
          <section
            aria-label="Daily watch and read activity"
            data-testid="activity-heatmap"
            className="mineral-panel flex flex-col gap-4 p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-[#EDF4F7]">
                  Watch &amp; Read Activity
                </h2>
                <p className="mt-0.5 text-xs text-[#758D9D]">
                  Last 12 months from local history
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums">
                <span className="mineral-clasp bg-[#0B1217] px-2.5 py-1 text-[#8CE6F7]">
                  {heatmap.totalEpisodes} ep
                </span>
                <span className="mineral-clasp bg-[#0B1217] px-2.5 py-1 text-[#B7C7FA]">
                  {heatmap.totalChapters} ch
                </span>
                <span className="mineral-clasp bg-[#0B1217] px-2.5 py-1 text-[#9BB0BE]">
                  {heatmap.activeDays} active {heatmap.activeDays === 1 ? "day" : "days"}
                </span>
                {heatmap.longestStreak > 1 && (
                  <span className="mineral-clasp bg-[#0B1217] px-2.5 py-1 text-[#7BE8B4]">
                    {heatmap.longestStreak}d best streak
                  </span>
                )}
              </div>
            </div>

            <div className="overflow-x-auto pb-1">
              <div className="inline-flex flex-col gap-1.5">
                <div className="relative ml-8 h-4 text-[10px] font-mono text-[#758D9D]">
                  {heatmap.monthLabels.map((m) => (
                    <span
                      key={`${m.weekIndex}-${m.label}`}
                      style={{ left: `${m.weekIndex * 15}px` }}
                      className="absolute top-0 whitespace-nowrap"
                    >
                      {m.label}
                    </span>
                  ))}
                </div>

                <div className="flex items-start gap-2">
                  <div className="grid grid-rows-7 gap-[3px] pt-[1px] font-mono text-[10px] leading-3 text-[#758D9D]">
                    <span className="h-3" />
                    <span className="h-3">Mon</span>
                    <span className="h-3" />
                    <span className="h-3">Wed</span>
                    <span className="h-3" />
                    <span className="h-3">Fri</span>
                    <span className="h-3" />
                  </div>

                  <div
                    className="flex gap-[3px]"
                    onMouseLeave={() => setHoveredDay(null)}
                  >
                    {heatmap.weeks.map((week, wIdx) => (
                      <div key={wIdx} className="grid grid-rows-7 gap-[3px]">
                        {week.map((day) => {
                          if (!day.inRange) {
                            return (
                              <span
                                key={day.dateKey}
                                aria-hidden="true"
                                className="h-3 w-3 rounded-[2px] opacity-0"
                              />
                            );
                          }
                          const tooltip = formatHeatmapDayTooltip(day);
                          return (
                            <button
                              key={day.dateKey}
                              type="button"
                              data-testid={`heatmap-cell-${day.dateKey}`}
                              data-level={day.level}
                              title={tooltip}
                              aria-label={tooltip}
                              onMouseEnter={() => setHoveredDay(day)}
                              onFocus={() => setHoveredDay(day)}
                              onBlur={() => setHoveredDay(null)}
                              className={`h-3 w-3 rounded-[2px] border transition-transform duration-100 hover:scale-125 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#67D0E4] ${HEATMAP_LEVEL_CLASSES[day.level]}`}
                            />
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#76C6D8]/[0.08] pt-3 text-xs">
              <span
                data-testid="heatmap-hover-readout"
                className="font-mono text-[11px] text-[#9BB0BE]"
              >
                {hoveredDay
                  ? formatHeatmapDayTooltip(hoveredDay)
                  : "Hover or focus a day to see episodes watched and chapters read"}
              </span>
              <div className="flex items-center gap-1.5 font-mono text-[10px] text-[#758D9D]">
                <span>Less</span>
                {([0, 1, 2, 3, 4] as const).map((lvl) => (
                  <span
                    key={lvl}
                    aria-hidden="true"
                    className={`h-2.5 w-2.5 rounded-[2px] border ${HEATMAP_LEVEL_CLASSES[lvl]}`}
                  />
                ))}
                <span>More</span>
              </div>
            </div>
          </section>

          {/* --- ANIME STATISTICS --- */}
          <section aria-label="Anime statistics" className="flex flex-col gap-5">
            <div className="flex items-baseline justify-between border-b border-[#76C6D8]/[0.1] pb-2">
              <h2 className="font-display text-base font-semibold text-[#EDF4F7]">Anime</h2>
              <span className="font-mono text-xs tabular-nums text-[#758D9D]">
                {stats.totalAnime} titles
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <div className="mineral-slab flex flex-col justify-between p-5">
                <div className="text-xs text-[#758D9D]">Total Anime</div>
                <div className="mt-3 font-mono text-[28px] font-medium leading-none tabular-nums text-[#EDF4F7]">
                  {stats.totalAnime}
                </div>
                <p className="mt-2 text-xs text-[#758D9D]">Entries in active list</p>
              </div>

              <div className="mineral-slab flex flex-col justify-between p-5">
                <div className="text-xs text-[#758D9D]">Episodes Watched</div>
                <div className="mt-3 font-mono text-[28px] font-medium leading-none tabular-nums text-[#EDF4F7]">
                  {stats.totalEpisodesWatched}
                </div>
                <p className="mt-2 text-xs text-[#758D9D]">Completed episode count</p>
              </div>

              <div className="mineral-slab flex flex-col justify-between p-5">
                <div className="text-xs text-[#758D9D]">Days Watched</div>
                <div className="mt-3 font-mono text-[28px] font-medium leading-none tabular-nums text-[#EDF4F7]">
                  {stats.estimatedDaysWatched.toFixed(1)}d
                </div>
                <p className="mt-2 font-mono text-xs tabular-nums text-[#758D9D]">
                  {hoursWatched.toFixed(1)} hrs (24m/ep)
                </p>
              </div>

              <div className="mineral-slab flex flex-col justify-between p-5">
                <div className="text-xs text-[#758D9D]">Mean Score</div>
                <div
                  className={`mt-3 flex items-center gap-2 font-mono text-[28px] font-medium leading-none tabular-nums ${
                    stats.scoredCount > 0
                      ? getScoreColorClass(stats.meanScore, 2)
                      : "text-[#67D0E4]"
                  }`}
                >
                  {stats.scoredCount > 0 && (
                    <ScoreIcon score={stats.meanScore} decimals={2} className="h-6 w-6" />
                  )}
                  <span>{stats.scoredCount > 0 ? stats.meanScore.toFixed(2) : "—"}</span>
                </div>
                <p className="mt-2 font-mono text-xs tabular-nums text-[#758D9D]">
                  {stats.scoredCount} {stats.scoredCount === 1 ? "show" : "shows"} scored
                </p>
              </div>
            </div>

            <div className="mineral-panel p-6">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-[#EDF4F7]">Status Distribution</h3>
                <span className="font-mono text-xs tabular-nums text-[#758D9D]">
                  {stats.totalAnime} total
                </span>
              </div>

              <div className="mineral-well mt-4 flex h-3 w-full overflow-hidden rounded-xs">
                {stats.totalAnime > 0 &&
                  ANIME_STATUS_SEGMENTS.map((segment) => {
                    const count = stats.statusCounts[segment.key];
                    if (count <= 0) return null;
                    const pct = (count / stats.totalAnime) * 100;
                    return (
                      <div
                        key={segment.key}
                        style={{ width: `${pct}%` }}
                        title={`${segment.label}: ${count} (${pct.toFixed(1)}%)`}
                        className={`${segment.barClass} h-full`}
                      />
                    );
                  })}
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {ANIME_STATUS_SEGMENTS.map((segment) => {
                  const count = stats.statusCounts[segment.key];
                  const pct =
                    stats.totalAnime > 0 ? ((count / stats.totalAnime) * 100).toFixed(1) : "0.0";
                  return (
                    <div
                      key={segment.key}
                      className="mineral-well flex items-center justify-between px-3 py-2"
                    >
                      <div className="flex items-center gap-2">
                        <span className={`h-2 w-2 rotate-45 ${segment.dotClass}`} />
                        <span className="text-xs text-[#9BB0BE]">{segment.label}</span>
                      </div>
                      <div className="flex items-baseline gap-2 text-right font-mono">
                        <span className="text-xs font-medium tabular-nums text-[#EDF4F7]">
                          {count}
                        </span>
                        <span className="text-xs tabular-nums text-[#758D9D]">{pct}%</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              <div className="mineral-panel p-6 lg:col-span-8">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-[#EDF4F7]">Score Distribution</h3>
                  <span className="font-mono text-xs text-[#758D9D]">1–10 scale</span>
                </div>

                <div className="relative mt-6 h-64">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 bottom-6 flex flex-col justify-between"
                  >
                    <div className="border-t border-[#76C6D8]/[0.08]" />
                    <div className="border-t border-[#76C6D8]/[0.08]" />
                    <div className="border-t border-[#76C6D8]/[0.08]" />
                    <div className="border-t border-[#76C6D8]/[0.14]" />
                  </div>

                  <div className="relative grid h-full grid-cols-10 items-end gap-2 pb-6">
                    {animeScores.map((bucket) => {
                      const heightPct =
                        bucket.count > 0
                          ? Math.max(6, (bucket.count / Math.max(1, animeMaxScore)) * 100)
                          : 0;
                      const isPeak = animeMaxScore > 0 && bucket.count === animeMaxScore;
                      return (
                        <div
                          key={bucket.score}
                          data-testid={`score-bar-${bucket.score}`}
                          title={`Score ${bucket.score}: ${bucket.count} anime`}
                          className="group flex h-full flex-col items-center justify-end gap-2"
                        >
                          <span
                            className={`font-mono text-xs tabular-nums transition-opacity duration-150 ${
                              bucket.count > 0
                                ? isPeak
                                  ? "text-[#67D0E4]"
                                  : "text-[#758D9D] group-hover:text-[#EDF4F7]"
                                : "opacity-0 group-hover:opacity-60 text-[#758D9D]"
                            }`}
                          >
                            {bucket.count}
                          </span>
                          <div className="flex w-full flex-1 items-end justify-center">
                            <div
                              style={{ height: `${heightPct}%` }}
                              className={`w-full max-w-[36px] rounded-t-xs transition-colors duration-150 ${
                                bucket.count > 0
                                  ? isPeak
                                    ? "bg-gradient-to-t from-[#26788A] to-[#5CC2D6] group-hover:to-[#8CE6F7]"
                                    : "bg-[#21333F] group-hover:bg-[#2F4A5B]"
                                  : "min-h-[2px] bg-[#192832]"
                              }`}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="absolute inset-x-0 bottom-0 grid grid-cols-10 gap-2 text-center">
                    {animeScores.map((bucket) => (
                      <span
                        key={bucket.score}
                        className="font-mono text-xs tabular-nums text-[#758D9D]"
                      >
                        {bucket.score}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="mineral-panel p-6 lg:col-span-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-[#EDF4F7]">Top Genres</h3>
                  <span className="font-mono text-xs text-[#758D9D]">
                    {stats.topGenres.length}
                  </span>
                </div>

                {stats.topGenres.length === 0 ? (
                  <div className="flex h-64 items-center justify-center text-sm text-[#758D9D]">
                    No genre metadata yet
                  </div>
                ) : (
                  <div className="mt-5 space-y-3">
                    {stats.topGenres.map((item) => {
                      const widthPct = (item.count / animeMaxGenre) * 100;
                      return (
                        <div key={item.genre} className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-[#EDF4F7]">{item.genre}</span>
                            <span className="font-mono tabular-nums text-[#758D9D]">
                              {item.count}
                            </span>
                          </div>
                          <div className="mineral-well h-1.5 w-full overflow-hidden rounded-xs">
                            <div
                              style={{ width: `${widthPct}%` }}
                              className="h-full bg-gradient-to-r from-[#5D75CE] to-[#8EA4F0]"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* --- MANGA STATISTICS --- */}
          {mangaStats && (
            <section aria-label="Manga statistics" className="flex flex-col gap-5">
              <div className="flex items-baseline justify-between border-b border-[#76C6D8]/[0.1] pb-2">
                <h2 className="font-display text-base font-semibold text-[#EDF4F7]">Manga</h2>
                <span className="font-mono text-xs tabular-nums text-[#758D9D]">
                  {mangaStats.totalManga} titles
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <div className="mineral-slab flex flex-col justify-between p-5">
                  <div className="text-xs text-[#758D9D]">Total Manga</div>
                  <div className="mt-3 font-mono text-[28px] font-medium leading-none tabular-nums text-[#EDF4F7]">
                    {mangaStats.totalManga}
                  </div>
                  <p className="mt-2 text-xs text-[#758D9D]">Entries in manga list</p>
                </div>

                <div className="mineral-slab flex flex-col justify-between p-5">
                  <div className="text-xs text-[#758D9D]">Chapters Read</div>
                  <div className="mt-3 font-mono text-[28px] font-medium leading-none tabular-nums text-[#EDF4F7]">
                    {mangaStats.totalChaptersRead}
                  </div>
                  <p className="mt-2 text-xs text-[#758D9D]">Total chapters completed</p>
                </div>

                <div className="mineral-slab flex flex-col justify-between p-5">
                  <div className="text-xs text-[#758D9D]">Volumes Read</div>
                  <div className="mt-3 font-mono text-[28px] font-medium leading-none tabular-nums text-[#A2B4F2]">
                    {mangaStats.totalVolumesRead}
                  </div>
                  <p className="mt-2 text-xs text-[#758D9D]">Total volumes completed</p>
                </div>

                <div className="mineral-slab flex flex-col justify-between p-5">
                  <div className="text-xs text-[#758D9D]">Manga Mean Score</div>
                  <div
                    className={`mt-3 flex items-center gap-2 font-mono text-[28px] font-medium leading-none tabular-nums ${
                      mangaStats.scoredCount > 0
                        ? getScoreColorClass(mangaStats.meanScore, 2)
                        : "text-[#67D0E4]"
                    }`}
                  >
                    {mangaStats.scoredCount > 0 && (
                      <ScoreIcon score={mangaStats.meanScore} decimals={2} className="h-6 w-6" />
                    )}
                    <span>{mangaStats.scoredCount > 0 ? mangaStats.meanScore.toFixed(2) : "—"}</span>
                  </div>
                  <p className="mt-2 font-mono text-xs tabular-nums text-[#758D9D]">
                    {mangaStats.scoredCount} {mangaStats.scoredCount === 1 ? "title" : "titles"}{" "}
                    scored
                  </p>
                </div>
              </div>

              <div className="mineral-panel p-6">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold text-[#EDF4F7]">
                    Manga Status Distribution
                  </h3>
                  <span className="font-mono text-xs tabular-nums text-[#758D9D]">
                    {mangaStats.totalManga} total
                  </span>
                </div>

                <div className="mineral-well mt-4 flex h-3 w-full overflow-hidden rounded-xs">
                  {mangaStats.totalManga > 0 &&
                    MANGA_STATUS_SEGMENTS.map((segment) => {
                      const count = mangaStats.statusCounts[segment.key];
                      if (count <= 0) return null;
                      const pct = (count / mangaStats.totalManga) * 100;
                      return (
                        <div
                          key={segment.key}
                          style={{ width: `${pct}%` }}
                          title={`${segment.label}: ${count} (${pct.toFixed(1)}%)`}
                          className={`${segment.barClass} h-full`}
                        />
                      );
                    })}
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                  {MANGA_STATUS_SEGMENTS.map((segment) => {
                    const count = mangaStats.statusCounts[segment.key];
                    const pct =
                      mangaStats.totalManga > 0
                        ? ((count / mangaStats.totalManga) * 100).toFixed(1)
                        : "0.0";
                    return (
                      <div
                        key={segment.key}
                        className="mineral-well flex items-center justify-between px-3 py-2"
                      >
                        <div className="flex items-center gap-2">
                          <span className={`h-2 w-2 rotate-45 ${segment.dotClass}`} />
                          <span className="text-xs text-[#9BB0BE]">{segment.label}</span>
                        </div>
                        <div className="flex items-baseline gap-2 text-right font-mono">
                          <span className="text-xs font-medium tabular-nums text-[#EDF4F7]">
                            {count}
                          </span>
                          <span className="text-xs tabular-nums text-[#758D9D]">{pct}%</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <div className="mineral-panel p-6 lg:col-span-8">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-sm font-semibold text-[#EDF4F7]">
                      Manga Score Distribution
                    </h3>
                    <span className="font-mono text-xs text-[#758D9D]">1–10 scale</span>
                  </div>

                  <div className="relative mt-6 h-56">
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 top-0 bottom-6 flex flex-col justify-between"
                    >
                      <div className="border-t border-[#76C6D8]/[0.08]" />
                      <div className="border-t border-[#76C6D8]/[0.08]" />
                      <div className="border-t border-[#76C6D8]/[0.08]" />
                      <div className="border-t border-[#76C6D8]/[0.14]" />
                    </div>

                    <div className="relative grid h-full grid-cols-10 items-end gap-2 pb-6">
                      {mangaScores.map((bucket) => {
                        const heightPct =
                          bucket.count > 0
                            ? Math.max(6, (bucket.count / Math.max(1, mangaMaxScore)) * 100)
                            : 0;
                        const isPeak = mangaMaxScore > 0 && bucket.count === mangaMaxScore;
                        return (
                          <div
                            key={bucket.score}
                            data-testid={`manga-score-bar-${bucket.score}`}
                            title={`Score ${bucket.score}: ${bucket.count} manga`}
                            className="group flex h-full flex-col items-center justify-end gap-2"
                          >
                            <span
                              className={`font-mono text-xs tabular-nums transition-opacity duration-150 ${
                                bucket.count > 0
                                  ? isPeak
                                    ? "text-[#A2B4F2]"
                                    : "text-[#758D9D] group-hover:text-[#EDF4F7]"
                                  : "opacity-0 group-hover:opacity-60 text-[#758D9D]"
                              }`}
                            >
                              {bucket.count}
                            </span>
                            <div className="flex w-full flex-1 items-end justify-center">
                              <div
                                style={{ height: `${heightPct}%` }}
                                className={`w-full max-w-[36px] rounded-t-xs transition-colors duration-150 ${
                                  bucket.count > 0
                                    ? isPeak
                                      ? "bg-gradient-to-t from-[#536BC2] to-[#94A7EB] group-hover:to-[#B8C7FA]"
                                      : "bg-[#21333F] group-hover:bg-[#2F4A5B]"
                                    : "min-h-[2px] bg-[#192832]"
                                }`}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="absolute inset-x-0 bottom-0 grid grid-cols-10 gap-2 text-center">
                      {mangaScores.map((bucket) => (
                        <span
                          key={bucket.score}
                          className="font-mono text-xs tabular-nums text-[#758D9D]"
                        >
                          {bucket.score}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="mineral-panel p-6 lg:col-span-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-sm font-semibold text-[#EDF4F7]">Top Manga Genres</h3>
                    <span className="font-mono text-xs text-[#758D9D]">
                      {mangaStats.topGenres.length}
                    </span>
                  </div>

                  {mangaStats.topGenres.length === 0 ? (
                    <div className="flex h-56 items-center justify-center text-sm text-[#758D9D]">
                      No manga genre metadata yet
                    </div>
                  ) : (
                    <div className="mt-5 space-y-3">
                      {mangaStats.topGenres.map((item) => {
                        const widthPct = (item.count / mangaMaxGenre) * 100;
                        return (
                          <div key={item.genre} className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-[#EDF4F7]">{item.genre}</span>
                              <span className="font-mono tabular-nums text-[#758D9D]">
                                {item.count}
                              </span>
                            </div>
                            <div className="mineral-well h-1.5 w-full overflow-hidden rounded-xs">
                              <div
                                style={{ width: `${widthPct}%` }}
                                className="h-full bg-gradient-to-r from-[#2D889C] to-[#5CC2D6]"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}
        </>
      ) : null}
    </div>
  );
}
