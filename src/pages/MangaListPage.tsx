import { type FormEvent, useEffect, useMemo, useState } from "react";
import { BookOpen, CheckCircle2, Layers, Plus, RefreshCw, Search, Shuffle, Star, Tag, X } from "lucide-react";
import { MangaCard } from "../components/MangaCard";
import { MangaCompactTable } from "../components/MangaCompactTable";
import { ReliablePoster } from "../components/ReliablePoster";
import { ScoreIcon, getScoreColorClass } from "../components/ScoreIcon";
import { ViewModeToggle, type ViewMode } from "../components/ViewModeToggle";
import { groupByScoreTier } from "../lib/animeHelpers";
import {
  type MangaSortKey,
  type PlanToReadSectionId,
  formatMediaType,
  groupPlanToReadByPublishing,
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

type MangaListBucket = MangaStatus | "all";

const LIST_BUCKETS: Array<{ id: MangaListBucket; label: string }> = [
  { id: "reading", label: MANGA_STATUS_LABELS.reading },
  { id: "completed", label: MANGA_STATUS_LABELS.completed },
  { id: "onHold", label: MANGA_STATUS_LABELS.onHold },
  { id: "dropped", label: MANGA_STATUS_LABELS.dropped },
  { id: "planToRead", label: MANGA_STATUS_LABELS.planToRead },
  { id: "all", label: "All" },
];

const PUBLISHING_SECTION_DOT_CLASSES: Record<PlanToReadSectionId, string> = {
  currentlyPublishing: "bg-[#4CC38A]",
  finished: "bg-[#7289DA]",
  onHiatus: "bg-[#D9A14A]",
  notYetPublished: "bg-[#67D0E4]",
  discontinued: "bg-[#E5484D]",
  unknown: "bg-[#85858B]",
};

export function MangaListPage() {
  const mangaList = useAppStore((s) => s.mangaList);
  const globalSearch = useAppStore((s) => s.globalSearch);
  const setGlobalSearch = useAppStore((s) => s.setGlobalSearch);
  const upsertMangaEntry = useAppStore((s) => s.upsertMangaEntry);
  const updateMangaProgress = useAppStore((s) => s.updateMangaProgress);
  const setSelectedMangaId = useAppStore((s) => s.setSelectedMangaId);
  const setPreviewCatalogManga = useAppStore((s) => s.setPreviewCatalogManga);
  const setVisibleMangaIds = useAppStore((s) => s.setVisibleMangaIds);
  const refreshMangaList = useAppStore((s) => s.refreshMangaList);
  const addToast = useAppStore((s) => s.addToast);

  const cached = useMemo(
    () =>
      readTabState<{
        activeBucket: MangaListBucket;
        ptrPublishingFilter?: PlanToReadSectionId | "all";
        formatFilter?: string;
        groupByScore?: boolean;
        yearFilter?: string;
        tagFilter?: string;
        localFilter: string;
        sortBy: MangaSortKey;
        viewMode: ViewMode;
      }>("mangaList"),
    [],
  );

  const [activeBucket, setActiveBucket] = useState<MangaListBucket>(
    cached?.activeBucket ?? "reading",
  );
  const [ptrPublishingFilter, setPtrPublishingFilter] = useState<PlanToReadSectionId | "all">(
    cached?.ptrPublishingFilter ?? "all",
  );
  const [formatFilter, setFormatFilter] = useState<string>(cached?.formatFilter ?? "all");
  const [groupByScore, setGroupByScore] = useState<boolean>(cached?.groupByScore ?? false);
  const [yearFilter, setYearFilter] = useState<string>(cached?.yearFilter ?? "all");
  const [tagFilter, setTagFilter] = useState<string>(cached?.tagFilter ?? "all");
  const [localFilter, setLocalFilter] = useState(cached?.localFilter ?? "");
  const [sortBy, setSortBy] = useState<MangaSortKey>(cached?.sortBy ?? "updated");
  const [viewMode, setViewMode] = useState<ViewMode>(cached?.viewMode ?? "grid");
  const [pickedMangaId, setPickedMangaId] = useState<number | null>(null);
  const [isStartingPick, setIsStartingPick] = useState(false);

  const tabSnapshot = useMemo(
    () => ({
      activeBucket,
      ptrPublishingFilter,
      formatFilter,
      groupByScore,
      yearFilter,
      tagFilter,
      localFilter,
      sortBy,
      viewMode,
    }),
    [activeBucket, ptrPublishingFilter, formatFilter, groupByScore, yearFilter, tagFilter, localFilter, sortBy, viewMode],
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

  const supportsYearFilter = activeBucket === "completed" || activeBucket === "onHold";

  const formatOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of mangaList) {
      const normalized = entry.mediaType?.trim().toLowerCase();
      if (!normalized) continue;
      if (!map.has(normalized)) {
        map.set(normalized, formatMediaType(normalized) ?? normalized);
      }
    }
    return Array.from(map.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [mangaList]);

  const bucketYearOptions = useMemo(() => {
    if (!supportsYearFilter) return [];
    const years = new Set<number>();
    for (const entry of mangaList) {
      if (entry.status !== activeBucket) continue;
      if (entry.startDate) {
        const parsed = Number.parseInt(entry.startDate.slice(0, 4), 10);
        if (Number.isFinite(parsed) && parsed > 1900) years.add(parsed);
      }
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [mangaList, activeBucket, supportsYearFilter]);

  const bucketCounts = useMemo(() => {
    const counts: Record<MangaListBucket, number> = {
      reading: 0,
      completed: 0,
      onHold: 0,
      dropped: 0,
      planToRead: 0,
      all: mangaList.length,
    };
    for (const entry of mangaList) {
      counts[entry.status] += 1;
    }
    return counts;
  }, [mangaList]);

  const availableTags = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const entry of mangaList) {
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
  }, [mangaList, activeBucket]);

  useEffect(() => {
    if (tagFilter !== "all" && !availableTags.some((t) => t.key === tagFilter)) {
      setTagFilter("all");
    }
  }, [availableTags, tagFilter]);

  const visibleEntries = useMemo(() => {
    const filtered = mangaList.filter((entry) => {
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
        if ((entry.mediaType ?? "").trim().toLowerCase() !== formatFilter) {
          return false;
        }
      }
      if (supportsYearFilter && yearFilter !== "all") {
        const entryYear = entry.startDate
          ? Number.parseInt(entry.startDate.slice(0, 4), 10)
          : null;
        if (String(entryYear ?? "") !== yearFilter) {
          return false;
        }
      }
      if (!matchesMangaSearch(entry, globalSearch)) {
        return false;
      }
      if (!matchesMangaSearch(entry, localFilter)) {
        return false;
      }
      return true;
    });
    return sortMangaEntries(filtered, sortBy);
  }, [
    mangaList,
    activeBucket,
    tagFilter,
    formatFilter,
    supportsYearFilter,
    yearFilter,
    globalSearch,
    localFilter,
    sortBy,
  ]);

  const planToReadSections = useMemo(
    () => (activeBucket === "planToRead" ? groupPlanToReadByPublishing(visibleEntries) : []),
    [activeBucket, visibleEntries],
  );

  const visiblePlanToReadSections = useMemo(() => {
    if (ptrPublishingFilter === "all") return planToReadSections;
    return planToReadSections.filter((s) => s.id === ptrPublishingFilter);
  }, [planToReadSections, ptrPublishingFilter]);

  const visiblePlanToReadPool = useMemo(
    () => visiblePlanToReadSections.flatMap((section) => section.entries),
    [visiblePlanToReadSections],
  );

  useEffect(() => {
    const ordered = activeBucket === "planToRead" ? visiblePlanToReadPool : visibleEntries;
    setVisibleMangaIds(ordered.map((entry) => entry.id));
    return () => setVisibleMangaIds(null);
  }, [activeBucket, visiblePlanToReadPool, visibleEntries, setVisibleMangaIds]);

  const pickedManga = useMemo(() => {
    if (activeBucket !== "planToRead" || pickedMangaId === null) return null;
    return visiblePlanToReadPool.find((entry) => entry.id === pickedMangaId) ?? null;
  }, [activeBucket, pickedMangaId, visiblePlanToReadPool]);

  const handlePickRandom = () => {
    if (visiblePlanToReadPool.length === 0) return;
    if (visiblePlanToReadPool.length === 1) {
      setPickedMangaId(visiblePlanToReadPool[0].id);
      return;
    }
    const candidates = visiblePlanToReadPool.filter((entry) => entry.id !== pickedMangaId);
    const pool = candidates.length > 0 ? candidates : visiblePlanToReadPool;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    setPickedMangaId(chosen.id);
  };

  const handleStartPickedManga = async () => {
    if (!pickedManga || isStartingPick) return;
    setIsStartingPick(true);
    try {
      await updateMangaProgress(pickedManga.id, { status: "reading" });
      setPickedMangaId(null);
      addToast({
        title: `Started ${pickedManga.title}`,
        description: "Moved to Currently Reading",
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Failed to start manga",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setIsStartingPick(false);
    }
  };

  const ptrSectionCounts = useMemo(() => {
    const counts: Record<PlanToReadSectionId | "all", number> = {
      all: visibleEntries.length,
      currentlyPublishing: 0,
      finished: 0,
      onHiatus: 0,
      notYetPublished: 0,
      discontinued: 0,
      unknown: 0,
    };
    for (const sec of planToReadSections) {
      counts[sec.id] = sec.entries.length;
    }
    return counts;
  }, [planToReadSections, visibleEntries.length]);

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

  const hasActiveFilter = Boolean(
    localFilter.trim() ||
      globalSearch.trim() ||
      formatFilter !== "all" ||
      (supportsYearFilter && yearFilter !== "all"),
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#76C6D8]/[0.12] pb-4">
        <div>
          <div className="flex items-baseline gap-3">
            <h1 className="font-display text-2xl font-semibold tracking-[-0.01em] leading-tight text-[#EDF4F7]">
              Manga List
            </h1>
            <span className="font-mono text-xs tabular-nums text-[#758D9D]">
              Showing {visibleEntries.length} of {bucketCounts[activeBucket]}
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
                const handleOpenResult = () => {
                  if (existing) {
                    setSelectedMangaId(existing.id);
                  } else {
                    setPreviewCatalogManga(item);
                  }
                };
                return (
                  <div
                    key={`${item.service}:${item.serviceId}`}
                    className="mineral-slab flex gap-3 p-3"
                  >
                    <button
                      type="button"
                      onClick={handleOpenResult}
                      aria-label={`Preview ${item.title}`}
                      className="h-24 w-16 shrink-0 overflow-hidden rounded border border-[#76C6D8]/18 bg-[#0A1014] transition-colors duration-150 hover:border-[#5CC2D6]/70"
                    >
                      <ReliablePoster
                        coverUrl={item.coverUrl}
                        title={item.title}
                        className="h-full w-full"
                      />
                    </button>
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <h3 className="font-display line-clamp-2 text-xs font-semibold text-[#EDF4F7]">
                        <button
                          type="button"
                          onClick={handleOpenResult}
                          className="text-left transition-colors duration-150 hover:text-[#67D0E4]"
                        >
                          {item.title}
                        </button>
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

      <div className="mineral-well overflow-hidden p-px">
        <div
          role="tablist"
          aria-label="Manga status buckets"
          className="flex items-center gap-1 overflow-x-auto p-1"
        >
          {LIST_BUCKETS.map((bucket) => {
            const active = activeBucket === bucket.id;
            return (
              <button
                key={bucket.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setActiveBucket(bucket.id);
                  if (bucket.id !== "planToRead") {
                    setPtrPublishingFilter("all");
                    setPickedMangaId(null);
                  }
                  if (bucket.id !== activeBucket) {
                    setYearFilter("all");
                  }
                }}
                className={`h-8 shrink-0 gap-2 whitespace-nowrap px-3 text-xs transition-colors duration-150 ${
                  active
                    ? "gem-btn gem-btn-beryl gem-btn-sm"
                    : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:bg-[#142029] hover:text-[#EDF4F7]"
                }`}
              >
                <span>{bucket.label}</span>
                <span
                  className={`font-mono text-xs tabular-nums ${
                    active ? "text-[#B6F3FF]" : "text-[#758D9D]"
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
            aria-label="Filter manga list"
            value={localFilter}
            onChange={(e) => setLocalFilter(e.target.value)}
            placeholder="Filter title, author, or genre"
            className="mineral-input h-9 w-full pl-9 pr-8 text-sm"
          />
          {localFilter && (
            <button
              type="button"
              onClick={() => setLocalFilter("")}
              aria-label="Clear manga filter"
              className="absolute right-2 rounded p-1 text-[#758D9D] transition-colors duration-150 hover:bg-[#1B2933] hover:text-[#EDF4F7]"
            >
              <X strokeWidth={1.5} className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {formatOptions.length > 0 && (
            <select
              aria-label="Filter manga by format"
              value={formatFilter}
              onChange={(e) => setFormatFilter(e.target.value)}
              className="mineral-input h-9 px-3 text-xs font-medium"
            >
              <option value="all">All formats</option>
              {formatOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          )}

          {supportsYearFilter && (
            <select
              aria-label="Filter manga by year"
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
          )}

          {activeBucket === "completed" && (
            <button
              type="button"
              data-testid="manga-score-tier-toggle"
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
              <option value="startDate">Start Date</option>
            </select>
          </label>

          <ViewModeToggle value={viewMode} onChange={setViewMode} />
        </div>
      </div>

      {availableTags.length > 0 && (
        <div
          data-testid="manga-tag-filter-bar"
          role="group"
          aria-label="Filter manga by custom tag"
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

      {activeBucket === "planToRead" && visibleEntries.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label="Filter Plan to Read by publishing status"
            className="flex flex-wrap items-center gap-1.5"
          >
            {(
              [
                { id: "all", label: "All" },
                { id: "currentlyPublishing", label: "Publishing" },
                { id: "finished", label: "Finished" },
                { id: "onHiatus", label: "On Hiatus" },
                { id: "notYetPublished", label: "Not Yet Published" },
                ...(ptrSectionCounts.discontinued > 0
                  ? [{ id: "discontinued" as const, label: "Discontinued" }]
                  : []),
                ...(ptrSectionCounts.unknown > 0
                  ? [{ id: "unknown" as const, label: "Unknown" }]
                  : []),
              ] as Array<{ id: PlanToReadSectionId | "all"; label: string }>
            ).map((opt) => {
              const active = ptrPublishingFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setPtrPublishingFilter(opt.id)}
                  className={`gem-btn gem-btn-sm h-8 gap-2 px-3 text-xs ${
                    active ? "gem-btn-beryl" : ""
                  }`}
                >
                  {opt.id !== "all" && (
                    <span
                      className={`h-1.5 w-1.5 rotate-45 ${PUBLISHING_SECTION_DOT_CLASSES[opt.id]}`}
                    />
                  )}
                  <span>{opt.label}</span>
                  <span className="font-mono text-xs tabular-nums opacity-80">
                    {ptrSectionCounts[opt.id]}
                  </span>
                </button>
              );
            })}
          </div>

          {visiblePlanToReadPool.length > 0 && (
            <button
              type="button"
              onClick={handlePickRandom}
              aria-label="Pick for me"
              title="Pick a random manga from the currently visible Plan to Read list"
              className="gem-btn gem-btn-beryl gem-btn-sm h-8 shrink-0 gap-1.5 px-3 text-xs"
            >
              <Shuffle strokeWidth={1.6} className="h-3.5 w-3.5" />
              <span>Pick for me</span>
            </button>
          )}
        </div>
      )}

      {pickedManga && (
        <div
          data-testid="ptr-random-pick"
          className="mineral-panel flex flex-wrap items-center justify-between gap-4 border border-[#67D0E4]/35 bg-[#12222C]/90 p-3.5"
        >
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSelectedMangaId(pickedManga.id)}
              aria-label={`Open ${pickedManga.title} details`}
              className="h-14 w-10 shrink-0 overflow-hidden rounded border border-[#76C6D8]/25 bg-[#0A1014]"
            >
              <ReliablePoster
                coverUrl={pickedManga.coverUrl}
                title={pickedManga.title}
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
                onClick={() => setSelectedMangaId(pickedManga.id)}
                className="font-display mt-0.5 block truncate text-left text-sm font-semibold text-[#EDF4F7] transition-colors duration-150 hover:text-[#67D0E4]"
              >
                {pickedManga.title}
              </button>
              <div className="mt-0.5 flex flex-wrap items-center gap-2.5 text-xs text-[#9BB0BE]">
                {formatMediaType(pickedManga.mediaType) && (
                  <span>{formatMediaType(pickedManga.mediaType)}</span>
                )}
                {pickedManga.chaptersTotal != null && (
                  <span className="font-mono tabular-nums">{pickedManga.chaptersTotal} ch</span>
                )}
                {pickedManga.meanScore != null && pickedManga.meanScore > 0 && (
                  <span
                    className={`inline-flex items-center gap-1 font-mono font-semibold tabular-nums ${getScoreColorClass(pickedManga.meanScore, 2)}`}
                  >
                    <ScoreIcon score={pickedManga.meanScore} decimals={2} className="h-3.5 w-3.5" />
                    {pickedManga.meanScore.toFixed(2)}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isStartingPick}
              onClick={() => void handleStartPickedManga()}
              className="gem-btn gem-btn-emerald gem-btn-sm h-8 gap-1.5 px-3 text-xs"
            >
              <BookOpen strokeWidth={1.5} className="h-3.5 w-3.5" />
              <span>Start Reading</span>
            </button>
            <button
              type="button"
              disabled={visiblePlanToReadPool.length <= 1}
              onClick={handlePickRandom}
              aria-label="Re-roll random pick"
              className="gem-btn gem-btn-sm h-8 gap-1.5 px-3 text-xs"
            >
              <Shuffle strokeWidth={1.5} className="h-3.5 w-3.5" />
              <span>Re-roll</span>
            </button>
            <button
              type="button"
              onClick={() => setPickedMangaId(null)}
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
                setFormatFilter("all");
                setYearFilter("all");
                if (globalSearch) setGlobalSearch("");
              }}
              className="gem-btn mt-4 h-9 px-4 text-xs"
            >
              Clear filters
            </button>
          )}
        </div>
      ) : activeBucket === "planToRead" ? (
        visiblePlanToReadSections.length === 0 ? (
          <div className="mineral-panel flex flex-col items-start p-8">
            <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
              No Plan to Read manga in this publishing status
            </h2>
            <button
              type="button"
              onClick={() => setPtrPublishingFilter("all")}
              className="gem-btn mt-4 h-9 px-4 text-xs"
            >
              Show all Plan to Read
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-8">
            {visiblePlanToReadSections.map((section) => (
              <section
                key={section.id}
                aria-label={section.label}
                data-testid={`ptr-section-${section.id}`}
                className="flex flex-col gap-4"
              >
                <div className="flex items-center gap-2 border-b border-[#76C6D8]/[0.12] pb-2">
                  <span
                    className={`h-2 w-2 rotate-45 ${PUBLISHING_SECTION_DOT_CLASSES[section.id]}`}
                  />
                  <h2 className="font-display text-sm font-semibold text-[#EDF4F7]">
                    {section.label}
                  </h2>
                  <span className="font-mono text-xs tabular-nums text-[#758D9D]">
                    {section.entries.length}
                  </span>
                </div>

                {viewMode === "grid" ? (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-4 sm:gap-5">
                    {section.entries.map((entry) => (
                      <MangaCard key={entry.id} entry={entry} variant="grid" />
                    ))}
                  </div>
                ) : viewMode === "table" ? (
                  <MangaCompactTable entries={section.entries} showStatusBadge={false} />
                ) : (
                  <div className="flex flex-col gap-3">
                    {section.entries.map((entry) => (
                      <MangaCard key={entry.id} entry={entry} variant="list" />
                    ))}
                  </div>
                )}
              </section>
            ))}
          </div>
        )
      ) : activeBucket === "completed" && groupByScore ? (
        <div className="flex flex-col gap-8" data-testid="manga-score-tier-view">
          {groupByScoreTier(visibleEntries).map((group) => (
            <section
              key={group.tier}
              aria-label={`Score ${group.label}`}
              data-testid={`manga-score-tier-${group.tier}`}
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
                    <MangaCard key={entry.id} entry={entry} variant="grid" />
                  ))}
                </div>
              ) : viewMode === "table" ? (
                <MangaCompactTable entries={group.entries} showStatusBadge={false} />
              ) : (
                <div className="flex flex-col gap-3">
                  {group.entries.map((entry) => (
                    <MangaCard key={entry.id} entry={entry} variant="list" />
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
      ) : viewMode === "grid" ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-4 sm:gap-5">
          {visibleEntries.map((entry) => (
            <MangaCard
              key={entry.id}
              entry={entry}
              variant="grid"
              showStatusBadge={activeBucket === "all"}
            />
          ))}
        </div>
      ) : viewMode === "table" ? (
        <MangaCompactTable
          entries={visibleEntries}
          showStatusBadge={activeBucket === "all"}
        />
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
