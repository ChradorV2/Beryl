import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileDown,
  FileText,
  HardDrive,
  ListOrdered,
  Magnet,
  Pause,
  Play,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  SkipForward,
  Trash2,
  X,
} from "lucide-react";
import { formatFileSize } from "../lib/animeHelpers";
import { readTabState, usePersistTabState } from "../lib/tabStateCache";
import { tauriApi } from "../lib/tauri";
import {
  TORRENT_TAG_LABELS,
  TORRENT_TAG_ORDER,
  type TorrentSortColumn,
  type TorrentSortOrder,
  type TorrentTagKind,
  buildNyaaQueryFallbacks,
  collectFansubOptions,
  collectResolutionOptions,
  extractFansubGroup,
  extractResolution,
  extractTorrentSource,
  extractTorrentTags,
  formatEta,
  formatQBitState,
  formatSpeed,
  isTorrentCompleted,
  isTorrentPaused,
  matchTorrentLocalStatus,
  matchesTorrentTags,
  sortTorrentItems,
} from "../lib/torrentHelpers";
import type {
  QBitControlAction,
  QBitTorrentFile,
  QBitTorrentInfo,
  TorrentDetail,
  TorrentItem,
  TorrentQuery,
} from "../lib/types";
import { TORRENT_CACHE_TTL_MS, useAppStore } from "../store/appStore";

function torrentSelectionKey(item: TorrentItem): string {
  return item.magnetUrl || item.torrentUrl || item.viewUrl || item.title;
}

type TorrentsView = "search" | "downloads";

const NYAA_CATEGORIES: Array<{ value: string; label: string }> = [
  { value: "0_0", label: "All categories" },
  { value: "1_2", label: "Anime - English-translated" },
  { value: "1_4", label: "Anime - Raw" },
  { value: "1_3", label: "Anime - Non-English" },
  { value: "3_1", label: "Literature/Manga - English-translated" },
  { value: "3_3", label: "Literature/Manga - Raw" },
  { value: "3_2", label: "Literature/Manga - Non-English" },
];

const NYAA_FILTERS: Array<{ value: string; label: string }> = [
  { value: "0", label: "No filter" },
  { value: "1", label: "No remakes" },
  { value: "2", label: "Trusted only" },
];

const SORTABLE_COLUMNS: Array<{ id: TorrentSortColumn; label: string }> = [
  { id: "size", label: "Size" },
  { id: "seeders", label: "Seeders" },
  { id: "leechers", label: "Leechers" },
  { id: "downloads", label: "Downloads" },
  { id: "id", label: "Date" },
];

const QBIT_POLL_INTERVAL_MS = 2500;
const TORRENT_PAGE_SIZE = 100;
const NYAA_PAGE_SIZE = 75;

function buildPaginationSlots(current: number, total: number): Array<number | "ellipsis"> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages = new Set<number>([1, total]);
  for (let p = current - 2; p <= current + 2; p += 1) {
    if (p >= 1 && p <= total) pages.add(p);
  }
  const sorted = Array.from(pages).sort((a, b) => a - b);
  const slots: Array<number | "ellipsis"> = [];
  for (let i = 0; i < sorted.length; i += 1) {
    if (i > 0 && sorted[i] - sorted[i - 1] > 1) {
      slots.push("ellipsis");
    }
    slots.push(sorted[i]);
  }
  return slots;
}

function buildEffectiveNyaaQuery(
  baseQuery: string,
  fansub: string,
  resolution: string,
): string {
  const parts = [baseQuery.trim()];
  if (fansub !== "all") {
    const cleanFansub = fansub.trim();
    if (cleanFansub && !baseQuery.toLowerCase().includes(cleanFansub.toLowerCase())) {
      parts.push(cleanFansub);
    }
  }
  if (resolution !== "all") {
    const cleanRes = resolution.trim();
    if (cleanRes && !baseQuery.toLowerCase().includes(cleanRes.toLowerCase())) {
      parts.push(cleanRes);
    }
  }
  return parts.filter(Boolean).join(" ");
}

export function TorrentsPage() {
  const pendingNyaaQuery = useAppStore((s) => s.pendingNyaaQuery);
  const setPendingNyaaQuery = useAppStore((s) => s.setPendingNyaaQuery);
  const pendingNyaaCategory = useAppStore((s) => s.pendingNyaaCategory);
  const setPendingNyaaCategory = useAppStore((s) => s.setPendingNyaaCategory);
  const pendingTorrentsView = useAppStore((s) => s.pendingTorrentsView);
  const setPendingTorrentsView = useAppStore((s) => s.setPendingTorrentsView);
  const storeQbitDownloads = useAppStore((s) => s.qbitDownloads);
  const setQbitDownloads = useAppStore((s) => s.setQbitDownloads);
  const animeList = useAppStore((s) => s.animeList);
  const torrentCache = useAppStore((s) => s.torrentCache);
  const setTorrentCache = useAppStore((s) => s.setTorrentCache);
  const settings = useAppStore((s) => s.settings);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const setLastScanReport = useAppStore((s) => s.setLastScanReport);
  const refreshAnimeList = useAppStore((s) => s.refreshAnimeList);
  const addToast = useAppStore((s) => s.addToast);

  const cachedTab = useMemo(
    () => readTabState<{ activeView: TorrentsView }>("torrents"),
    [],
  );
  const validCache =
    torrentCache &&
    (cachedTab !== null || Date.now() - torrentCache.cachedAt < TORRENT_CACHE_TTL_MS)
      ? torrentCache
      : null;

  const [activeView, setActiveView] = useState<TorrentsView>(cachedTab?.activeView ?? "search");

  const tabSnapshot = useMemo(() => ({ activeView }), [activeView]);
  usePersistTabState("torrents", tabSnapshot);

  // Search state (hydrated from app-inactivity cache when present)
  const [query, setQuery] = useState(validCache?.query ?? "");
  const [category, setCategory] = useState(validCache?.category ?? "0_0");
  const [filter, setFilter] = useState(validCache?.filter ?? "0");
  const [sortBy, setSortBy] = useState<TorrentSortColumn>(validCache?.sortBy ?? "id");
  const [order, setOrder] = useState<TorrentSortOrder>(validCache?.order ?? "desc");
  const [fansubFilter, setFansubFilter] = useState(validCache?.fansubFilter ?? "all");
  const [resolutionFilter, setResolutionFilter] = useState(
    validCache?.resolutionFilter ?? "all",
  );
  const [sourceFilter, setSourceFilter] = useState(validCache?.sourceFilter ?? "all");
  const [tagFilters, setTagFilters] = useState<TorrentTagKind[]>(validCache?.tagFilters ?? []);
  const [page, setPage] = useState(validCache?.page ?? 1);
  const [totalPages, setTotalPages] = useState(validCache?.totalPages ?? 1);
  const [hasNextPage, setHasNextPage] = useState(validCache?.hasNextPage ?? false);
  const [baseFansubOptions, setBaseFansubOptions] = useState<
    Array<{ value: string; label: string; count: number }>
  >(validCache?.baseFansubOptions ?? []);
  const [baseResolutionOptions, setBaseResolutionOptions] = useState<
    Array<{ value: string; label: string; count: number }>
  >(validCache?.baseResolutionOptions ?? []);

  const [results, setResults] = useState<TorrentItem[]>(validCache?.results ?? []);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(validCache !== null);
  const [error, setError] = useState<string | null>(null);
  const [busyHandoffKey, setBusyHandoffKey] = useState<string | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [isBatchDownloading, setIsBatchDownloading] = useState(false);

  // Built-in Torrent Detail Modal state
  const [selectedTorrent, setSelectedTorrent] = useState<TorrentItem | null>(null);
  const [torrentDetail, setTorrentDetail] = useState<TorrentDetail | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Live qBittorrent Downloads state
  const [downloads, setDownloads] = useState<QBitTorrentInfo[]>(() => storeQbitDownloads);
  const [isLoadingDownloads, setIsLoadingDownloads] = useState(false);
  const [downloadsError, setDownloadsError] = useState<string | null>(null);
  const [busyControlKey, setBusyControlKey] = useState<string | null>(null);
  const [expandedHashes, setExpandedHashes] = useState<Record<string, boolean>>({});
  const [torrentFilesByHash, setTorrentFilesByHash] = useState<Record<string, QBitTorrentFile[]>>(
    {},
  );
  const [loadingFilesByHash, setLoadingFilesByHash] = useState<Record<string, boolean>>({});
  const [filesErrorByHash, setFilesErrorByHash] = useState<Record<string, string | null>>({});

  const requestSeqRef = useRef(0);
  const detailSeqRef = useRef(0);
  const downloadsSeqRef = useRef(0);
  const downloadsActiveRef = useRef(false);
  const lastSelectedIdxRef = useRef<number | null>(null);
  const prevCompletionRef = useRef<Map<string, boolean>>(new Map());
  const initializedDownloadsRef = useRef(false);
  const rescanningCompleteRef = useRef(false);

  const isQBitConfigured =
    settings?.torrentHandoffMode === "qbittorrent" &&
    Boolean(settings.qbittorrentUrl?.trim());
  const [berylManagedOnly, setBerylManagedOnly] = useState(true);

  const inferMediaKind = (itemCategory?: string): "anime" | "manga" => {
    const raw = (itemCategory ?? category ?? "").toLowerCase();
    if (raw.startsWith("3_") || raw.includes("literature") || raw.includes("manga")) {
      return "manga";
    }
    return "anime";
  };

  const fetchNyaaPageWithTotal = useCallback(async (q: TorrentQuery) => {
    try {
      const paged = await tauriApi.searchNyaaPaged(q);
      if (paged && Array.isArray(paged.items)) {
        return {
          items: paged.items,
          totalNyaaPages: Math.max(q.page ?? 1, paged.totalPages || 1),
        };
      }
    } catch (err) {
      const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
      if (!msg.includes("unknown command") && !msg.includes("not found")) {
        throw err;
      }
    }
    const items = await tauriApi.searchNyaa(q);
    return {
      items: Array.isArray(items) ? items : [],
      totalNyaaPages: q.page ?? 1,
    };
  }, []);

  const executeSearch = useCallback(
    async (
      params: Omit<TorrentQuery, "page">,
      displayPage = 1,
      nextSortBy: TorrentSortColumn = "id",
      nextOrder: TorrentSortOrder = "desc",
      nextFansub = "all",
      nextResolution = "all",
      preserveDropdownOptions = false,
      nextSource?: string,
    ) => {
      const resolvedSource = nextSource ?? sourceFilter;
      const seq = ++requestSeqRef.current;
      const safePage = Math.max(1, displayPage);
      setIsSearching(true);
      setHasSearched(true);
      setError(null);
      setFansubFilter(nextFansub);
      setResolutionFilter(nextResolution);
      if (nextSource !== undefined) {
        setSourceFilter(nextSource);
      }
      setPage(safePage);
      setSelectedKeys(new Set());
      lastSelectedIdxRef.current = null;

      const effectiveQuery = buildEffectiveNyaaQuery(
        params.query,
        nextFansub,
        nextResolution,
      );
      const effectiveParams = { ...params, query: effectiveQuery };

      const startIdx = (safePage - 1) * TORRENT_PAGE_SIZE;
      const endIdx = safePage * TORRENT_PAGE_SIZE;
      const firstNyaaPage = Math.floor(startIdx / NYAA_PAGE_SIZE) + 1;
      const lastNyaaPage = Math.floor((endIdx - 1) / NYAA_PAGE_SIZE) + 1;

      try {
        const firstQuery: TorrentQuery =
          firstNyaaPage > 1
            ? { ...effectiveParams, page: firstNyaaPage }
            : { ...effectiveParams };
        const firstResp = await fetchNyaaPageWithTotal(firstQuery);
        if (seq !== requestSeqRef.current) return;

        let combined = firstResp.items;
        let lastBatchLen = firstResp.items.length;
        let totalNyaaPages = firstResp.totalNyaaPages;
        const offsetInFirst = startIdx - (firstNyaaPage - 1) * NYAA_PAGE_SIZE;

        if (lastNyaaPage > firstNyaaPage && firstResp.items.length >= NYAA_PAGE_SIZE) {
          const secondResp = await fetchNyaaPageWithTotal({
            ...effectiveParams,
            page: lastNyaaPage,
          });
          if (seq !== requestSeqRef.current) return;
          combined = [...firstResp.items, ...secondResp.items];
          lastBatchLen = secondResp.items.length;
          totalNyaaPages = Math.max(totalNyaaPages, secondResp.totalNyaaPages);
        }

        const pageSlice = combined.slice(offsetInFirst, offsetInFirst + TORRENT_PAGE_SIZE);
        const hasMoreInBuffer = combined.length > offsetInFirst + TORRENT_PAGE_SIZE;
        const nextExists =
          hasMoreInBuffer ||
          lastBatchLen >= NYAA_PAGE_SIZE ||
          lastNyaaPage < totalNyaaPages;
        const computedTotalPages = nextExists
          ? Math.max(
              safePage + 1,
              Math.ceil((totalNyaaPages * NYAA_PAGE_SIZE) / TORRENT_PAGE_SIZE),
            )
          : Math.max(1, safePage);

        let nextBaseFansubs = baseFansubOptions;
        let nextBaseResolutions = baseResolutionOptions;
        if (!preserveDropdownOptions || (nextFansub === "all" && nextResolution === "all")) {
          nextBaseFansubs = collectFansubOptions(pageSlice);
          nextBaseResolutions = collectResolutionOptions(pageSlice);
          setBaseFansubOptions(nextBaseFansubs);
          setBaseResolutionOptions(nextBaseResolutions);
        }

        setResults(pageSlice);
        setTotalPages(computedTotalPages);
        setHasNextPage(nextExists);
        setTorrentCache({
          query: params.query,
          category: params.category,
          filter: params.filter,
          sortBy: nextSortBy,
          order: nextOrder,
          fansubFilter: nextFansub,
          resolutionFilter: nextResolution,
          sourceFilter: resolvedSource,
          page: safePage,
          totalPages: computedTotalPages,
          hasNextPage: nextExists,
          results: pageSlice,
          baseFansubOptions: nextBaseFansubs,
          baseResolutionOptions: nextBaseResolutions,
          cachedAt: Date.now(),
        });
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (seq === requestSeqRef.current) {
          setIsSearching(false);
        }
      }
    },
    [
      baseFansubOptions,
      baseResolutionOptions,
      fetchNyaaPageWithTotal,
      setTorrentCache,
      sourceFilter,
    ],
  );

  useEffect(() => {
    if (pendingNyaaQuery === null) return;
    const prefill = pendingNyaaQuery;
    const prefillCategory = pendingNyaaCategory;
    setPendingNyaaQuery(null);
    setPendingNyaaCategory(null);
    setActiveView("search");
    setQuery(prefill);
    const effectiveCategory = prefillCategory ?? category;
    if (prefillCategory) {
      setCategory(prefillCategory);
    }
    void executeSearch(
      {
        query: prefill,
        category: effectiveCategory,
        filter,
        sortBy: sortBy === "leechers" ? "seeders" : sortBy,
        order,
      },
      1,
      sortBy,
      order,
    );
  }, [
    category,
    executeSearch,
    filter,
    order,
    pendingNyaaCategory,
    pendingNyaaQuery,
    setPendingNyaaCategory,
    setPendingNyaaQuery,
    sortBy,
  ]);

  const fetchDownloads = useCallback(
    async (silent = false) => {
      if (!isQBitConfigured) return;
      const seq = ++downloadsSeqRef.current;
      if (!silent) {
        setIsLoadingDownloads(true);
      }
      setDownloadsError(null);
      try {
        const items = await tauriApi.getQbittorrentDownloads(berylManagedOnly);
        if (!downloadsActiveRef.current || seq !== downloadsSeqRef.current) return;
        setDownloads(items);
        setQbitDownloads(items);

        let newlyCompletedTitle: string | null = null;
        const prevMap = prevCompletionRef.current;
        const nextMap = new Map<string, boolean>();
        for (const item of items) {
          const completedNow = isTorrentCompleted(item);
          const wasCompleted = prevMap.get(item.hash);
          if (initializedDownloadsRef.current && wasCompleted === false && completedNow) {
            newlyCompletedTitle = item.name;
          }
          nextMap.set(item.hash, completedNow);
        }
        prevCompletionRef.current = nextMap;
        initializedDownloadsRef.current = true;

        if (newlyCompletedTitle && !rescanningCompleteRef.current) {
          rescanningCompleteRef.current = true;
          try {
            const report = await tauriApi.rescanLibrary();
            setLastScanReport(report);
            if (report.animeUpdated > 0) {
              await refreshAnimeList();
            }
            addToast({
              title: "Download complete · Library rescanned",
              description: newlyCompletedTitle,
              variant: "success",
            });
          } catch {
            addToast({
              title: "Download complete",
              description: `${newlyCompletedTitle} finished, but automatic rescan failed`,
              variant: "warning",
            });
          } finally {
            rescanningCompleteRef.current = false;
          }
        }
      } catch (err) {
        if (!downloadsActiveRef.current || seq !== downloadsSeqRef.current) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes("invoke")) {
          setDownloadsError(msg);
        }
      } finally {
        if (!silent && downloadsActiveRef.current && seq === downloadsSeqRef.current) {
          setIsLoadingDownloads(false);
        }
      }
    },
    [addToast, berylManagedOnly, isQBitConfigured, refreshAnimeList, setLastScanReport, setQbitDownloads],
  );

  useEffect(() => {
    if (!pendingTorrentsView) return;
    setActiveView(pendingTorrentsView);
    setPendingTorrentsView(null);
  }, [pendingTorrentsView, setPendingTorrentsView]);

  useEffect(() => {
    if (activeView !== "downloads" || !isQBitConfigured) {
      downloadsActiveRef.current = false;
      return;
    }
    downloadsActiveRef.current = true;
    void fetchDownloads(false);
    const intervalId = window.setInterval(() => {
      void fetchDownloads(true);
    }, QBIT_POLL_INTERVAL_MS);
    return () => {
      downloadsActiveRef.current = false;
      window.clearInterval(intervalId);
    };
  }, [activeView, fetchDownloads, isQBitConfigured]);

  const baseFilteredResults = useMemo(() => {
    return results.filter((item) => {
      if (filter === "1" && item.isRemake) return false;
      if (filter === "2" && !item.isTrusted) return false;
      return true;
    });
  }, [filter, results]);

  const fansubOptions = useMemo(() => {
    if (baseFansubOptions.length > 0) return baseFansubOptions;
    return collectFansubOptions(baseFilteredResults);
  }, [baseFansubOptions, baseFilteredResults]);

  const resolutionOptions = useMemo(() => {
    if (baseResolutionOptions.length > 0) return baseResolutionOptions;
    return collectResolutionOptions(baseFilteredResults);
  }, [baseResolutionOptions, baseFilteredResults]);

  const paginationSlots = useMemo(
    () => buildPaginationSlots(page, totalPages),
    [page, totalPages],
  );

  const visibleResults = useMemo(() => {
    const filtered = baseFilteredResults.filter((item) => {
      if (fansubFilter !== "all" && extractFansubGroup(item.title) !== fansubFilter) {
        return false;
      }
      if (resolutionFilter !== "all" && extractResolution(item.title) !== resolutionFilter) {
        return false;
      }
      if (sourceFilter !== "all" && extractTorrentSource(item.title) !== sourceFilter) {
        return false;
      }
      if (!matchesTorrentTags(item.title, tagFilters)) {
        return false;
      }
      return true;
    });
    return sortTorrentItems(filtered, sortBy, order);
  }, [baseFilteredResults, fansubFilter, order, resolutionFilter, sortBy, sourceFilter, tagFilters]);

  const tagCounts = useMemo(() => {
    const counts: Record<TorrentTagKind, number> = { hevc: 0, dualAudio: 0, batch: 0 };
    for (const item of baseFilteredResults) {
      for (const tag of extractTorrentTags(item.title)) {
        counts[tag] += 1;
      }
    }
    return counts;
  }, [baseFilteredResults]);

  const toggleTagFilter = (tag: TorrentTagKind) => {
    const next = tagFilters.includes(tag)
      ? tagFilters.filter((t) => t !== tag)
      : [...tagFilters, tag];
    setTagFilters(next);
    if (torrentCache) {
      setTorrentCache({ ...torrentCache, tagFilters: next });
    }
  };

  const selectedItems = useMemo(
    () => visibleResults.filter((item) => selectedKeys.has(torrentSelectionKey(item))),
    [visibleResults, selectedKeys],
  );
  const allVisibleSelected =
    visibleResults.length > 0 && selectedItems.length === visibleResults.length;

  const toggleSelectTorrent = (item: TorrentItem, idx: number, shiftKey: boolean) => {
    const key = torrentSelectionKey(item);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastSelectedIdxRef.current !== null) {
        const start = Math.min(lastSelectedIdxRef.current, idx);
        const end = Math.max(lastSelectedIdxRef.current, idx);
        const shouldSelect = !prev.has(key);
        for (let i = start; i <= end; i += 1) {
          const target = visibleResults[i];
          if (!target) continue;
          const k = torrentSelectionKey(target);
          if (shouldSelect) next.add(k);
          else next.delete(k);
        }
      } else if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
    lastSelectedIdxRef.current = idx;
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(visibleResults.map(torrentSelectionKey)));
    }
    lastSelectedIdxRef.current = null;
  };

  const handleBatchHandoff = async (kind: "magnet" | "torrent") => {
    if (isBatchDownloading || selectedItems.length === 0) return;
    setIsBatchDownloading(true);
    let sent = 0;
    let failed = 0;
    try {
      for (const item of selectedItems) {
        const target = kind === "magnet" ? item.magnetUrl : item.torrentUrl;
        if (!target) {
          failed += 1;
          continue;
        }
        try {
          await tauriApi.handoffTorrent(kind, target, inferMediaKind(item.category));
          sent += 1;
        } catch {
          failed += 1;
        }
      }
      if (sent > 0) {
        addToast({
          title: `Downloaded ${sent} ${sent === 1 ? "torrent" : "torrents"}`,
          description:
            failed > 0
              ? `${failed} failed to hand off.`
              : kind === "magnet"
                ? "All selected magnets sent to your client."
                : "All selected .torrent files sent to your client.",
          variant: failed > 0 ? "warning" : "success",
          action: isQBitConfigured
            ? {
                label: "View Downloads",
                onClick: () => useAppStore.getState().openTorrentsDownloads(),
              }
            : undefined,
        });
        setSelectedKeys(new Set());
      } else {
        addToast({
          title: "Batch download failed",
          description: "None of the selected torrents could be handed off.",
          variant: "error",
        });
      }
    } finally {
      setIsBatchDownloading(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void executeSearch(
      {
        query: query.trim(),
        category,
        filter,
        sortBy: sortBy === "leechers" ? "seeders" : sortBy,
        order,
      },
      1,
      sortBy,
      order,
    );
  };

  const handleRefreshSearch = () => {
    void executeSearch(
      {
        query: query.trim(),
        category,
        filter,
        sortBy: sortBy === "leechers" ? "seeders" : sortBy,
        order,
      },
      page,
      sortBy,
      order,
      fansubFilter,
      resolutionFilter,
      fansubFilter !== "all" || resolutionFilter !== "all",
    );
  };

  const handleFansubChange = (nextFansub: string) => {
    setFansubFilter(nextFansub);
    if (hasSearched) {
      void executeSearch(
        {
          query: query.trim(),
          category,
          filter,
          sortBy: sortBy === "leechers" ? "seeders" : sortBy,
          order,
        },
        1,
        sortBy,
        order,
        nextFansub,
        resolutionFilter,
        true,
      );
    }
  };

  const handleResolutionChange = (nextRes: string) => {
    setResolutionFilter(nextRes);
    if (hasSearched) {
      void executeSearch(
        {
          query: query.trim(),
          category,
          filter,
          sortBy: sortBy === "leechers" ? "seeders" : sortBy,
          order,
        },
        1,
        sortBy,
        order,
        fansubFilter,
        nextRes,
        true,
      );
    }
  };

  const handleCategoryChange = (nextCategory: string) => {
    setCategory(nextCategory);
    if (hasSearched) {
      void executeSearch(
        {
          query: query.trim(),
          category: nextCategory,
          filter,
          sortBy: sortBy === "leechers" ? "seeders" : sortBy,
          order,
        },
        1,
        sortBy,
        order,
      );
    }
  };

  const handleFilterChange = (nextFilter: string) => {
    setFilter(nextFilter);
    if (hasSearched) {
      void executeSearch(
        {
          query: query.trim(),
          category,
          filter: nextFilter,
          sortBy: sortBy === "leechers" ? "seeders" : sortBy,
          order,
        },
        1,
        sortBy,
        order,
      );
    }
  };

  const handlePageChange = (nextPage: number) => {
    if (nextPage < 1 || nextPage > totalPages || isSearching) return;
    void executeSearch(
      {
        query: query.trim(),
        category,
        filter,
        sortBy: sortBy === "leechers" ? "seeders" : sortBy,
        order,
      },
      nextPage,
      sortBy,
      order,
      fansubFilter,
      resolutionFilter,
      fansubFilter !== "all" || resolutionFilter !== "all",
    );
  };

  const handleOpenTorrentDetail = (item: TorrentItem) => {
    const seq = ++detailSeqRef.current;
    setSelectedTorrent(item);
    setTorrentDetail(null);
    setDetailError(null);
    if (!item.viewUrl) {
      setIsLoadingDetail(false);
      return;
    }
    setIsLoadingDetail(true);
    void tauriApi
      .fetchTorrentDetail(item.viewUrl)
      .then((detail) => {
        if (seq !== detailSeqRef.current) return;
        setTorrentDetail(detail);
      })
      .catch((err) => {
        if (seq !== detailSeqRef.current) return;
        setDetailError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (seq === detailSeqRef.current) {
          setIsLoadingDetail(false);
        }
      });
  };

  useEffect(() => {
    if (!selectedTorrent) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectedTorrent(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedTorrent]);

  const handleSortHeaderClick = (column: TorrentSortColumn) => {
    const nextOrder: TorrentSortOrder =
      sortBy === column ? (order === "desc" ? "asc" : "desc") : "desc";
    setSortBy(column);
    setOrder(nextOrder);
    if (torrentCache) {
      setTorrentCache({
        ...torrentCache,
        sortBy: column,
        order: nextOrder,
      });
    }
  };

  const handleHandoff = async (
    kind: "magnet" | "torrent",
    target: string,
    title: string,
    index: number,
    itemCategory?: string,
  ) => {
    if (!target || busyHandoffKey !== null) return;
    const key = `${index}:${kind}`;
    setBusyHandoffKey(key);
    try {
      await tauriApi.handoffTorrent(kind, target, inferMediaKind(itemCategory));
      addToast({
        title: kind === "magnet" ? "Magnet handed off" : ".torrent handed off",
        description: title,
        variant: "success",
        action: isQBitConfigured
          ? {
              label: "View Downloads",
              onClick: () => setActiveView("downloads"),
            }
          : undefined,
      });
    } catch (err) {
      addToast({
        title: `Failed to hand off ${kind === "magnet" ? "magnet link" : ".torrent"}`,
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setBusyHandoffKey(null);
    }
  };

  const loadTorrentFiles = useCallback(async (hash: string) => {
    setLoadingFilesByHash((prev) => ({ ...prev, [hash]: true }));
    setFilesErrorByHash((prev) => ({ ...prev, [hash]: null }));
    try {
      const files = await tauriApi.getQbittorrentTorrentFiles(hash);
      setTorrentFilesByHash((prev) => ({ ...prev, [hash]: files }));
    } catch (err) {
      setFilesErrorByHash((prev) => ({
        ...prev,
        [hash]: err instanceof Error ? err.message : String(err),
      }));
    } finally {
      setLoadingFilesByHash((prev) => ({ ...prev, [hash]: false }));
    }
  }, []);

  const handleToggleExpandTorrent = (hash: string) => {
    const nextOpen = !expandedHashes[hash];
    setExpandedHashes((prev) => ({ ...prev, [hash]: nextOpen }));
    if (nextOpen) {
      void loadTorrentFiles(hash);
    }
  };

  const handleControlTorrent = async (
    torrent: QBitTorrentInfo,
    action: QBitControlAction,
  ) => {
    if (busyControlKey !== null) return;
    const key = `${torrent.hash}:${action}`;
    setBusyControlKey(key);
    try {
      await tauriApi.controlQbittorrentTorrent(torrent.hash, action, false);
      await fetchDownloads(true);
      if (action === "remove") {
        addToast({
          title: "Removed torrent from qBittorrent",
          description: torrent.name,
          variant: "info",
        });
      }
    } catch (err) {
      const actionLabel =
        action === "toggleSequential"
          ? "toggle sequential download for"
          : action === "toggleFirstLastPiece"
            ? "toggle first/last piece priority for"
            : action;
      addToast({
        title: `Failed to ${actionLabel} torrent`,
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setBusyControlKey(null);
    }
  };

  const completedDownloads = useMemo(
    () => downloads.filter((d) => isTorrentCompleted(d)),
    [downloads],
  );
  const isClearingCompleted = busyControlKey === "__clear_completed__";

  const handleClearCompleted = async () => {
    if (busyControlKey !== null) return;
    const hashes = completedDownloads.map((t) => t.hash.trim()).filter(Boolean);
    if (hashes.length === 0) return;
    setBusyControlKey("__clear_completed__");
    try {
      await tauriApi.controlQbittorrentTorrent(hashes.join("|"), "remove", false);
      await fetchDownloads(true);
      addToast({
        title: `Cleared ${hashes.length} completed ${hashes.length === 1 ? "torrent" : "torrents"}`,
        description: "Removed from qBittorrent; ongoing downloads and files on disk kept",
        variant: "info",
      });
    } catch (err) {
      addToast({
        title: "Failed to clear completed torrents",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setBusyControlKey(null);
    }
  };

  const activeDownloadsCount = useMemo(() => {
    const source = activeView === "downloads" ? downloads : storeQbitDownloads;
    return source.filter((d) => !isTorrentCompleted(d)).length;
  }, [activeView, downloads, storeQbitDownloads]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#76C6D8]/[0.12] pb-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-[-0.01em] leading-tight text-[#EDF4F7]">Torrents</h1>
          <p className="mt-1 text-sm text-[#9BB0BE]">
            Search nyaa.si releases and track qBittorrent downloads
          </p>
        </div>

        <div className="flex items-center gap-3">
          {activeView === "search" && hasSearched && !isSearching && !error && (
            <span className="font-mono text-xs tabular-nums text-[#758D9D]">
              {visibleResults.length}
              {visibleResults.length !== results.length ? ` / ${results.length}` : ""}{" "}
              {visibleResults.length === 1 ? "release" : "releases"}
            </span>
          )}

          <div
            role="tablist"
            aria-label="Torrents view"
            className="mineral-well flex items-center gap-1 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeView === "search"}
              onClick={() => setActiveView("search")}
              className={`h-8 gap-2 px-3 text-xs transition-colors duration-150 ${
                activeView === "search"
                  ? "gem-btn gem-btn-beryl gem-btn-sm"
                  : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:bg-[#142029] hover:text-[#EDF4F7]"
              }`}
            >
              <span>Search</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeView === "downloads"}
              onClick={() => setActiveView("downloads")}
              className={`h-8 gap-2 px-3 text-xs transition-colors duration-150 ${
                activeView === "downloads"
                  ? "gem-btn gem-btn-beryl gem-btn-sm"
                  : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:bg-[#142029] hover:text-[#EDF4F7]"
              }`}
            >
              <span>Downloads</span>
              {activeDownloadsCount > 0 && (
                <span className="font-mono text-xs tabular-nums text-[#8CE6F7]">
                  {activeDownloadsCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {activeView === "downloads" ? (
        !isQBitConfigured ? (
          <div className="mineral-panel flex flex-col items-start p-8">
            <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
              qBittorrent WebUI not configured
            </h2>
            <p className="mt-1 max-w-lg text-sm text-[#9BB0BE]">
              Switch Torrent Handoff Mode to qBittorrent WebUI API and enter your WebUI URL in
              Settings to track live downloads, control torrents, and auto-rescan completed
              episodes.
            </p>
            <button
              type="button"
              onClick={() => setActiveTab("settings")}
              className="gem-btn gem-btn-beryl mt-4 h-9 gap-2 px-4 text-xs"
            >
              <Settings strokeWidth={1.5} className="h-4 w-4" />
              <span>Configure in Settings</span>
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-mono text-xs tabular-nums text-[#758D9D]">
                  {downloads.length}{" "}
                  {berylManagedOnly ? "Beryl-managed" : "total"}{" "}
                  {downloads.length === 1 ? "torrent" : "torrents"}
                </span>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[#9BB0BE]">
                  <input
                    type="checkbox"
                    data-testid="qbit-beryl-only-toggle"
                    checked={berylManagedOnly}
                    onChange={(e) => setBerylManagedOnly(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#67D0E4]"
                  />
                  <span>Beryl-managed only</span>
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={completedDownloads.length === 0 || busyControlKey !== null}
                  onClick={() => void handleClearCompleted()}
                  title="Remove completed torrents from qBittorrent without affecting ongoing downloads or files on disk"
                  className="gem-btn gem-btn-garnet gem-btn-sm h-8 gap-1.5 px-3 text-xs disabled:opacity-45"
                >
                  <Trash2 strokeWidth={1.5} className="h-3.5 w-3.5" />
                  <span>
                    {isClearingCompleted
                      ? "Clearing..."
                      : completedDownloads.length > 0
                        ? `Clear Completed (${completedDownloads.length})`
                        : "Clear Completed"}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={isLoadingDownloads}
                  onClick={() => void fetchDownloads(false)}
                  className="gem-btn gem-btn-sm h-8 gap-1.5 px-3 text-xs"
                >
                  <RefreshCw
                    strokeWidth={1.5}
                    className={`h-4 w-4 text-[#9BB0BE] ${isLoadingDownloads ? "animate-spin" : ""}`}
                  />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            {downloadsError && (
              <div className="mineral-panel mineral-panel-garnet flex items-center justify-between px-4 py-3 text-sm text-[#EDF4F7]">
                <span>qBittorrent error: {downloadsError}</span>
                <button
                  type="button"
                  onClick={() => void fetchDownloads(false)}
                  className="gem-btn gem-btn-garnet gem-btn-sm h-8 px-3 text-xs"
                >
                  Retry
                </button>
              </div>
            )}

            {isLoadingDownloads && downloads.length === 0 ? (
              <div className="space-y-2">
                {Array.from({ length: 3 }, (_, idx) => (
                  <div
                    key={idx}
                    className="mineral-slab h-20"
                  />
                ))}
              </div>
            ) : downloads.length === 0 ? (
              <div className="mineral-panel flex flex-col items-start p-8">
                <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
                  No active downloads
                </h2>
                <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
                  Torrents handed off from Beryl are tagged with beryl and appear here with live
                  progress
                </p>
              </div>
            ) : (
              <div className="mineral-panel divide-y divide-[#76C6D8]/[0.1] overflow-hidden">
                {downloads.map((torrent) => {
                  const pct = Math.min(100, Math.max(0, torrent.progress * 100));
                  const paused = isTorrentPaused(torrent);
                  const completed = isTorrentCompleted(torrent);
                  const stateLabel = formatQBitState(torrent.state);
                  const busy =
                    isClearingCompleted || (busyControlKey?.startsWith(`${torrent.hash}:`) ?? false);
                  const isExpanded = Boolean(expandedHashes[torrent.hash]);
                  const files = torrentFilesByHash[torrent.hash] ?? [];
                  const isLoadingFiles = Boolean(loadingFilesByHash[torrent.hash]);
                  const filesError = filesErrorByHash[torrent.hash] ?? null;
                  const sequentialActive = Boolean(torrent.sequentialDownload);
                  const firstLastActive = Boolean(torrent.firstLastPiecePrio);

                  return (
                    <div
                      key={torrent.hash}
                      data-testid={`qbit-row-${torrent.hash}`}
                      className="flex flex-col"
                    >
                      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleToggleExpandTorrent(torrent.hash)}
                              aria-expanded={isExpanded}
                              aria-label={`Toggle files for ${torrent.name}`}
                              data-testid={`qbit-expand-${torrent.hash}`}
                              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[#76C6D8]/20 bg-[#0B1217] text-[#9BB0BE] transition-colors duration-150 hover:border-[#5CC2D6]/55 hover:text-[#EDF4F7]"
                              title={isExpanded ? "Hide files & stream controls" : "Show files & sequential controls"}
                            >
                              {isExpanded ? (
                                <ChevronDown strokeWidth={1.75} className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronRight strokeWidth={1.75} className="h-3.5 w-3.5" />
                              )}
                            </button>
                            <span className="font-display truncate text-sm font-semibold text-[#EDF4F7]">
                              {torrent.name}
                            </span>
                            <span
                              className={`mineral-clasp border px-2 py-0.5 text-xs font-medium ${
                                completed
                                  ? "border-[#4CC38A]/40 bg-[#14392C] text-[#7BE8B4]"
                                  : paused
                                    ? "border-[#D9A14A]/40 bg-[#362814] text-[#ECC06D]"
                                    : "border-[#38A3B8]/40 bg-[#143641] text-[#8CE6F7]"
                              }`}
                            >
                              {stateLabel}
                            </span>
                            {sequentialActive && (
                              <span className="mineral-clasp border border-[#38A3B8]/45 bg-[#12333E] px-2 py-0.5 font-mono text-[11px] text-[#8CE6F7]">
                                Sequential
                              </span>
                            )}
                            {firstLastActive && (
                              <span className="mineral-clasp border border-[#4CC38A]/40 bg-[#133528] px-2 py-0.5 font-mono text-[11px] text-[#7BE8B4]">
                                First/Last
                              </span>
                            )}
                            {torrent.category && (
                              <span className="mineral-clasp border border-[#7289DA]/35 bg-[#1F2849] px-2 py-0.5 font-mono text-[11px] text-[#B7C7FA]">
                                {torrent.category}
                              </span>
                            )}
                            {(torrent.tags ?? [])
                              .filter((t) => t.toLowerCase() !== "beryl")
                              .map((tag) => (
                                <span
                                  key={tag}
                                  className="mineral-clasp border border-[#76C6D8]/25 bg-[#0B1217] px-2 py-0.5 font-mono text-[11px] text-[#9BB0BE]"
                                >
                                  #{tag}
                                </span>
                              ))}
                          </div>

                          <div className="flex items-center gap-3">
                            <div className="mineral-well h-2 flex-1 overflow-hidden rounded-xs">
                              <div
                                className={`h-full ${
                                  completed
                                    ? "bg-gradient-to-r from-[#2D9E6C] to-[#72E3AD]"
                                    : "bg-gradient-to-r from-[#2D889C] to-[#5CC2D6]"
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="w-12 shrink-0 text-right font-mono text-xs font-medium tabular-nums text-[#EDF4F7]">
                              {pct.toFixed(1)}%
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs tabular-nums text-[#758D9D]">
                            <span>{formatFileSize(torrent.size)}</span>
                            <span className="text-[#67D0E4]">
                              DL {formatSpeed(torrent.dlspeed)}
                            </span>
                            <span>ETA {formatEta(torrent.eta)}</span>
                            <span>
                              Peers{" "}
                              <span className="text-[#72E3AD]">{torrent.numSeeds}</span> /{" "}
                              <span className="text-[#FCA5A9]">{torrent.numLeechs}</span>
                            </span>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleToggleExpandTorrent(torrent.hash)}
                            aria-expanded={isExpanded}
                            className="gem-btn gem-btn-sm h-8 gap-1.5 px-2.5 text-xs"
                          >
                            <FileText strokeWidth={1.5} className="h-3.5 w-3.5 text-[#9BB0BE]" />
                            <span>Files</span>
                          </button>

                          {paused ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleControlTorrent(torrent, "resume")}
                              className="gem-btn gem-btn-beryl gem-btn-sm h-8 gap-1.5 px-3 text-xs"
                            >
                              <Play strokeWidth={1.5} className="h-3.5 w-3.5" />
                              <span>Resume</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleControlTorrent(torrent, "pause")}
                              className="gem-btn gem-btn-sm h-8 gap-1.5 px-3 text-xs"
                            >
                              <Pause strokeWidth={1.5} className="h-3.5 w-3.5 text-[#9BB0BE]" />
                              <span>Pause</span>
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleControlTorrent(torrent, "remove")}
                            aria-label={`Remove ${torrent.name}`}
                            className="gem-btn gem-btn-garnet gem-btn-sm h-8 gap-1.5 px-3 text-xs"
                          >
                            <Trash2 strokeWidth={1.5} className="h-3.5 w-3.5" />
                            <span>Remove</span>
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div
                          data-testid={`qbit-files-panel-${torrent.hash}`}
                          className="border-t border-[#76C6D8]/[0.1] bg-[#0B1319]/85 px-4 py-3 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                aria-pressed={sequentialActive}
                                data-testid={`qbit-seq-toggle-${torrent.hash}`}
                                onClick={() =>
                                  void handleControlTorrent(torrent, "toggleSequential")
                                }
                                className={`gem-btn gem-btn-sm h-7 gap-1.5 px-2.5 text-xs ${
                                  sequentialActive ? "gem-btn-beryl" : ""
                                }`}
                              >
                                <ListOrdered strokeWidth={1.5} className="h-3.5 w-3.5" />
                                <span>Sequential download</span>
                              </button>

                              <button
                                type="button"
                                disabled={busy}
                                aria-pressed={firstLastActive}
                                data-testid={`qbit-fl-toggle-${torrent.hash}`}
                                onClick={() =>
                                  void handleControlTorrent(torrent, "toggleFirstLastPiece")
                                }
                                className={`gem-btn gem-btn-sm h-7 gap-1.5 px-2.5 text-xs ${
                                  firstLastActive ? "gem-btn-emerald" : ""
                                }`}
                              >
                                <SkipForward strokeWidth={1.5} className="h-3.5 w-3.5" />
                                <span>First/last piece first</span>
                              </button>
                            </div>

                            <button
                              type="button"
                              disabled={isLoadingFiles}
                              onClick={() => void loadTorrentFiles(torrent.hash)}
                              className="gem-btn gem-btn-sm h-7 gap-1.5 px-2.5 text-xs"
                            >
                              <RefreshCw
                                strokeWidth={1.5}
                                className={`h-3 w-3 ${isLoadingFiles ? "animate-spin" : ""}`}
                              />
                              <span>Refresh files</span>
                            </button>
                          </div>

                          {filesError ? (
                            <p className="text-xs text-[#FCA5A9]">{filesError}</p>
                          ) : isLoadingFiles && files.length === 0 ? (
                            <p className="text-xs text-[#758D9D]">Loading torrent files...</p>
                          ) : files.length === 0 ? (
                            <p className="text-xs text-[#758D9D]">
                              No file list available yet (metadata may still be loading).
                            </p>
                          ) : (
                            <div className="max-h-60 divide-y divide-[#76C6D8]/[0.08] overflow-y-auto rounded border border-[#76C6D8]/[0.12] bg-[#091015]/90">
                              {files.map((file) => {
                                const filePct = Math.min(100, Math.max(0, file.progress * 100));
                                const fileReady = file.progress >= 0.9999;
                                return (
                                  <div
                                    key={`${torrent.hash}-${file.index}`}
                                    className="flex items-center justify-between gap-3 px-3 py-1.5 text-xs"
                                  >
                                    <span
                                      className={`min-w-0 flex-1 truncate font-mono text-[11px] ${
                                        fileReady ? "text-[#7BE8B4]" : "text-[#D4E4EC]"
                                      }`}
                                      title={file.name}
                                    >
                                      {file.name}
                                    </span>
                                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#758D9D]">
                                      {formatFileSize(file.size)}
                                    </span>
                                    <div className="flex w-28 shrink-0 items-center gap-2">
                                      <div className="mineral-well h-1.5 flex-1 overflow-hidden rounded-xs">
                                        <div
                                          className={`h-full ${
                                            fileReady ? "bg-[#4CC38A]" : "bg-[#5CC2D6]"
                                          }`}
                                          style={{ width: `${filePct}%` }}
                                        />
                                      </div>
                                      <span
                                        className={`w-10 text-right font-mono text-[11px] tabular-nums ${
                                          fileReady ? "text-[#7BE8B4]" : "text-[#9BB0BE]"
                                        }`}
                                      >
                                        {filePct.toFixed(0)}%
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )
      ) : (
        <>
          <form
            onSubmit={handleSubmit}
            className="mineral-panel flex flex-col gap-4 p-4"
          >
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex min-w-[240px] flex-1 items-center">
                <Search
                  strokeWidth={1.5}
                  className="pointer-events-none absolute left-3 z-10 h-4 w-4 text-[#758D9D]"
                />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search nyaa.si releases"
                  aria-label="Search Nyaa torrents"
                  className="mineral-input h-9 w-full pl-9 pr-8 text-sm"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label="Clear torrent search"
                    className="absolute right-2 rounded p-1 text-[#758D9D] transition-colors duration-150 hover:bg-[#1B2933] hover:text-[#EDF4F7]"
                  >
                    <X strokeWidth={1.5} className="h-4 w-4" />
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={isSearching}
                className="gem-btn gem-btn-beryl h-9 gap-2 px-4 text-xs"
              >
                <Search strokeWidth={1.5} className="h-4 w-4" />
                <span>{isSearching ? "Searching" : "Search"}</span>
              </button>

              <button
                type="button"
                disabled={isSearching}
                onClick={handleRefreshSearch}
                aria-label="Refresh torrents"
                title="Refresh results"
                className="gem-btn h-9 gap-1.5 px-3.5 text-xs"
              >
                <RefreshCw
                  strokeWidth={1.5}
                  className={`h-4 w-4 text-[#9BB0BE] ${isSearching ? "animate-spin" : ""}`}
                />
                <span>Refresh</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="flex items-center gap-2 text-[#758D9D]">
                <span>Category</span>
                <select
                  aria-label="Category"
                  value={category}
                  onChange={(e) => handleCategoryChange(e.target.value)}
                  className="mineral-input h-8 px-2.5 text-xs font-medium"
                >
                  {NYAA_CATEGORIES.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-2 text-[#758D9D]">
                <span>Filter</span>
                <select
                  aria-label="Filter"
                  value={filter}
                  onChange={(e) => handleFilterChange(e.target.value)}
                  className="mineral-input h-8 px-2.5 text-xs font-medium"
                >
                  {NYAA_FILTERS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              {fansubOptions.length > 0 && (
                <label className="flex items-center gap-2 text-[#758D9D]">
                  <span>Fansub</span>
                  <select
                    aria-label="Fansub"
                    value={fansubFilter}
                    onChange={(e) => handleFansubChange(e.target.value)}
                    className="mineral-input h-8 px-2.5 text-xs font-medium"
                  >
                    <option value="all">All fansubs</option>
                    {fansubOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {resolutionOptions.length > 0 && (
                <label className="flex items-center gap-2 text-[#758D9D]">
                  <span>Resolution</span>
                  <select
                    aria-label="Resolution"
                    value={resolutionFilter}
                    onChange={(e) => handleResolutionChange(e.target.value)}
                    className="mineral-input h-8 px-2.5 text-xs font-medium"
                  >
                    <option value="all">All resolutions</option>
                    {resolutionOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="flex items-center gap-2 text-[#758D9D]">
                <span>Source</span>
                <select
                  aria-label="Source"
                  value={sourceFilter}
                  onChange={(e) => {
                    const nextSource = e.target.value;
                    setSourceFilter(nextSource);
                    if (torrentCache) {
                      setTorrentCache({ ...torrentCache, sourceFilter: nextSource });
                    }
                  }}
                  className="mineral-input h-8 px-2.5 text-xs font-medium"
                >
                  <option value="all">All sources</option>
                  <option value="WEB-DL">WEB-DL</option>
                  <option value="WEBRip">WEBRip</option>
                </select>
              </label>

              <div
                role="group"
                aria-label="Torrent release tags"
                className="flex flex-wrap items-center gap-1.5"
              >
                {TORRENT_TAG_ORDER.map((tag) => {
                  const active = tagFilters.includes(tag);
                  const count = tagCounts[tag];
                  return (
                    <button
                      key={tag}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleTagFilter(tag)}
                      className={`gem-btn gem-btn-sm h-8 gap-1.5 px-2.5 text-xs ${
                        active ? "gem-btn-beryl" : ""
                      }`}
                    >
                      <span>{TORRENT_TAG_LABELS[tag]}</span>
                      {count > 0 && (
                        <span className="font-mono text-[11px] tabular-nums opacity-75">
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </form>

          {error ? (
            <div className="mineral-panel mineral-panel-garnet flex items-center justify-between px-4 py-3 text-sm text-[#EDF4F7]">
              <span>Nyaa search failed: {error}</span>
              <button
                type="button"
                onClick={handleRefreshSearch}
                className="gem-btn gem-btn-garnet gem-btn-sm h-8 px-3 text-xs"
              >
                Retry
              </button>
            </div>
          ) : isSearching ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }, (_, idx) => (
                <div
                  key={idx}
                  className="mineral-slab h-16"
                />
              ))}
            </div>
          ) : !hasSearched ? (
            <div className="mineral-panel flex flex-col items-start p-8">
              <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
                Search torrents on nyaa.si
              </h2>
              <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
                Enter a release query or click Nyaa on any anime card to search episodes and send
                magnets to your client
              </p>
            </div>
          ) : visibleResults.length === 0 ? (
            <div className="mineral-panel flex flex-col items-start p-8">
              <h2 className="font-display text-base font-semibold text-[#EDF4F7]">No torrents found</h2>
              <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
                {results.length > 0
                  ? "No results match the active Fansub, Resolution, or Source filters"
                  : "Loosen your category or filter settings, or try a broader query below"}
              </p>
              {results.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setTagFilters([]);
                    void executeSearch(
                      {
                        query: query.trim(),
                        category,
                        filter,
                        sortBy: sortBy === "leechers" ? "seeders" : sortBy,
                        order,
                      },
                      1,
                      sortBy,
                      order,
                      "all",
                      "all",
                      false,
                      "all",
                    );
                  }}
                  className="gem-btn gem-btn-sm mt-4 h-8 px-3 text-xs"
                >
                  Clear result filters
                </button>
              ) : (
                (() => {
                  const fallbacks = buildNyaaQueryFallbacks(query);
                  if (fallbacks.length === 0) return null;
                  return (
                    <div
                      data-testid="nyaa-query-fallbacks"
                      className="mt-4 flex flex-wrap items-center gap-2"
                    >
                      <span className="text-xs text-[#758D9D]">Try instead:</span>
                      {fallbacks.map((fb) => (
                        <button
                          key={fb.query}
                          type="button"
                          data-testid="nyaa-fallback-btn"
                          onClick={() => {
                            setQuery(fb.query);
                            setFansubFilter("all");
                            setResolutionFilter("all");
                            setSourceFilter("all");
                            setTagFilters([]);
                            void executeSearch(
                              {
                                query: fb.query,
                                category,
                                filter,
                                sortBy: sortBy === "leechers" ? "seeders" : sortBy,
                                order,
                              },
                              1,
                              sortBy,
                              order,
                              "all",
                              "all",
                              false,
                              "all",
                            );
                          }}
                          className="gem-btn gem-btn-sm h-8 gap-1.5 px-3 text-xs"
                        >
                          <span className="text-[#8EA6B5]">{fb.label}:</span>
                          <span className="font-mono text-[#EDF4F7]">{fb.query}</span>
                        </button>
                      ))}
                    </div>
                  );
                })()
              )}
            </div>
          ) : (
            <div className="mineral-panel overflow-hidden">
              {(totalPages > 1 || page > 1 || hasNextPage) && (
                <div
                  aria-label="Top pagination"
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-[#76C6D8]/[0.12] bg-[#0B1217] px-4 py-2 text-xs"
                >
                  <button
                    type="button"
                    disabled={page <= 1 || isSearching}
                    onClick={() => handlePageChange(page - 1)}
                    className="gem-btn gem-btn-sm h-7 gap-1 px-2.5 text-xs"
                  >
                    <ChevronLeft strokeWidth={1.5} className="h-3.5 w-3.5" />
                    <span>Prev</span>
                  </button>

                  <div className="flex flex-wrap items-center gap-1">
                    {paginationSlots.map((slot, idx) =>
                      slot === "ellipsis" ? (
                        <span
                          key={`top-ell-${idx}`}
                          className="px-1.5 font-mono text-xs text-[#758D9D]"
                        >
                          …
                        </span>
                      ) : (
                        <button
                          key={`top-p-${slot}`}
                          type="button"
                          aria-current={slot === page ? "page" : undefined}
                          disabled={isSearching}
                          onClick={() => handlePageChange(slot)}
                          className={`h-7 min-w-[28px] px-2 font-mono text-xs tabular-nums transition-colors duration-150 ${
                            slot === page
                              ? "gem-btn gem-btn-beryl gem-btn-sm"
                              : "gem-btn gem-btn-sm text-[#9BB0BE]"
                          }`}
                        >
                          {slot}
                        </button>
                      ),
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={!hasNextPage || isSearching}
                    onClick={() => handlePageChange(page + 1)}
                    className="gem-btn gem-btn-sm h-7 gap-1 px-2.5 text-xs"
                  >
                    <span>Next</span>
                    <ChevronRight strokeWidth={1.5} className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {selectedItems.length > 0 && (
                <div
                  data-testid="torrent-batch-bar"
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-[#38A3B8]/30 bg-[#143641]/70 px-4 py-2 text-xs"
                >
                  <span className="font-mono font-medium tabular-nums text-[#EDF4F7]">
                    {selectedItems.length} selected
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isBatchDownloading}
                      onClick={() => void handleBatchHandoff("magnet")}
                      className="gem-btn gem-btn-beryl gem-btn-sm h-7 gap-1.5 px-3 text-xs"
                    >
                      <Magnet strokeWidth={1.5} className="h-3.5 w-3.5" />
                      <span>
                        {isBatchDownloading ? "Downloading..." : "Download selected (Magnet)"}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={isBatchDownloading}
                      onClick={() => void handleBatchHandoff("torrent")}
                      className="gem-btn gem-btn-sapphire gem-btn-sm h-7 gap-1.5 px-3 text-xs"
                    >
                      <FileDown strokeWidth={1.5} className="h-3.5 w-3.5" />
                      <span>Download selected (.torrent)</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBatchDownloading}
                      onClick={() => {
                        setSelectedKeys(new Set());
                        lastSelectedIdxRef.current = null;
                      }}
                      className="gem-btn gem-btn-sm h-7 gap-1 px-2.5 text-xs"
                    >
                      <X strokeWidth={1.5} className="h-3.5 w-3.5" />
                      <span>Clear</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="hidden grid-cols-[28px_minmax(0,1fr)_88px_88px_84px_84px_92px_136px_176px] items-center gap-3 border-b border-[#76C6D8]/[0.12] bg-[#0B1217] px-4 py-2.5 font-display text-xs font-semibold text-[#758D9D] lg:grid">
                <div className="flex items-center justify-center">
                  <input
                    type="checkbox"
                    aria-label="Select all torrents on page"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAllVisible}
                    className="h-4 w-4 cursor-pointer rounded border border-[#76C6D8]/30 bg-[#142029] accent-[#38A3B8]"
                  />
                </div>
                <span>Release</span>
                <span>Trust</span>
                {SORTABLE_COLUMNS.map((col) => {
                  const active = sortBy === col.id;
                  const arrow = active ? (order === "asc" ? "▲" : "▼") : "";
                  return (
                    <button
                      key={col.id}
                      type="button"
                      aria-sort={
                        active ? (order === "asc" ? "ascending" : "descending") : "none"
                      }
                      onClick={() => handleSortHeaderClick(col.id)}
                      className={`inline-flex items-center justify-end gap-1 text-right transition-colors duration-150 hover:text-[#EDF4F7] ${
                        active ? "text-[#67D0E4]" : "text-[#758D9D]"
                      }`}
                    >
                      <span>{col.label}</span>
                      {arrow && (
                        <span aria-hidden="true" className="text-[10px] leading-none">
                          {arrow}
                        </span>
                      )}
                    </button>
                  );
                })}
                <span className="text-right">Handoff</span>
              </div>

              <div className="divide-y divide-[#76C6D8]/[0.08]">
                {visibleResults.map((item, idx) => {
                  const magnetBusy = busyHandoffKey === `${idx}:magnet`;
                  const torrentBusy = busyHandoffKey === `${idx}:torrent`;
                  const group = extractFansubGroup(item.title);
                  const resolution = extractResolution(item.title);
                  const itemTags = extractTorrentTags(item.title);
                  const localMatch = matchTorrentLocalStatus(item.title, animeList);
                  const isSelected = selectedKeys.has(torrentSelectionKey(item));
                  return (
                    <div
                      key={`${item.magnetUrl || item.torrentUrl || item.title}-${idx}`}
                      data-testid="torrent-row"
                      onDoubleClick={(e) => {
                        const target = e.target as HTMLElement | null;
                        if (target?.closest("button, a, input, select, label")) {
                          return;
                        }
                        handleOpenTorrentDetail(item);
                      }}
                      title="Double-click row to view torrent details"
                      className={`grid cursor-pointer grid-cols-1 items-center gap-3 px-4 py-3 transition-colors duration-150 lg:grid-cols-[28px_minmax(0,1fr)_88px_88px_84px_84px_92px_136px_176px] ${
                        isSelected ? "bg-[#153540]/55" : "hover:bg-[#192832]/70"
                      }`}
                    >
                      <div className="flex items-center justify-center">
                        <input
                          type="checkbox"
                          aria-label={`Select ${item.title}`}
                          checked={isSelected}
                          onChange={(e) => {
                            const shift = (e.nativeEvent as MouseEvent).shiftKey ?? false;
                            toggleSelectTorrent(item, idx, shift);
                          }}
                          className="h-4 w-4 cursor-pointer rounded border border-[#76C6D8]/30 bg-[#142029] accent-[#38A3B8]"
                        />
                      </div>
                      <div className="min-w-0 space-y-1.5">
                        <button
                          type="button"
                          onClick={() => handleOpenTorrentDetail(item)}
                          className="block text-left break-words text-sm font-medium leading-snug text-[#EDF4F7] transition-colors duration-150 hover:text-[#67D0E4]"
                        >
                          {item.title}
                        </button>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {localMatch?.onDisk ? (
                            <span
                              data-testid="torrent-on-disk-badge"
                              title={`Already on disk for ${localMatch.animeTitle} (Ep ${localMatch.episode})`}
                              className="mineral-clasp inline-flex items-center gap-1 border border-[#4CC38A]/40 bg-[#14392C] px-2 py-0.5 font-mono text-xs font-medium text-[#7BE8B4]"
                            >
                              <HardDrive strokeWidth={1.5} className="h-3 w-3 shrink-0" />
                              <span>On disk · Ep {localMatch.episode}</span>
                            </span>
                          ) : localMatch?.watched ? (
                            <span
                              data-testid="torrent-watched-badge"
                              title={`Already watched ${localMatch.animeTitle} Ep ${localMatch.episode}`}
                              className="mineral-clasp inline-flex items-center gap-1 border border-[#67D0E4]/35 bg-[#12323D] px-2 py-0.5 font-mono text-xs font-medium text-[#9CEBF9]"
                            >
                              <span>Watched · Ep {localMatch.episode}</span>
                            </span>
                          ) : null}
                          {item.category && (
                            <span className="mineral-clasp border border-[#76C6D8]/16 bg-[#0B1217] px-2 py-0.5 text-xs text-[#9BB0BE]">
                              {item.category}
                            </span>
                          )}
                          {group && (
                            <span className="mineral-clasp border border-[#7289DA]/35 bg-[#1F2849] px-2 py-0.5 font-mono text-xs text-[#B7C7FA]">
                              {group}
                            </span>
                          )}
                          {resolution && (
                            <span className="mineral-clasp border border-[#76C6D8]/20 bg-[#1B2933] px-2 py-0.5 font-mono text-xs text-[#EDF4F7]">
                              {resolution}
                            </span>
                          )}
                          {itemTags.map((tag) => (
                            <span
                              key={tag}
                              className="mineral-clasp border border-[#76C6D8]/22 bg-[#13222B] px-2 py-0.5 font-mono text-[11px] text-[#9BB0BE]"
                            >
                              {TORRENT_TAG_LABELS[tag]}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div
                        data-testid="torrent-trust-cell"
                        className="flex items-center"
                      >
                        {item.isTrusted ? (
                          <span className="mineral-clasp inline-flex items-center gap-1 border border-[#4CC38A]/40 bg-[#14392C] px-2 py-0.5 text-xs font-medium text-[#7BE8B4]">
                            <ShieldCheck strokeWidth={1.5} className="h-3.5 w-3.5 shrink-0" />
                            <span>Trusted</span>
                          </span>
                        ) : item.isRemake ? (
                          <span className="mineral-clasp inline-flex items-center gap-1 border border-[#D9A14A]/40 bg-[#362814] px-2 py-0.5 text-xs font-medium text-[#ECC06D]">
                            <ShieldAlert strokeWidth={1.5} className="h-3.5 w-3.5 shrink-0" />
                            <span>Remake</span>
                          </span>
                        ) : (
                          <span className="text-xs text-[#758D9D]/60">—</span>
                        )}
                      </div>

                      <div className="font-mono text-xs tabular-nums text-[#EDF4F7] lg:text-right">
                        <span className="mr-1.5 font-sans text-[#758D9D] lg:hidden">Size:</span>
                        {item.size}
                      </div>

                      <div
                        className="font-mono text-xs font-medium tabular-nums text-[#72E3AD] lg:text-right"
                        title="Seeders"
                      >
                        <span className="mr-1.5 font-sans font-normal text-[#758D9D] lg:hidden">
                          Seeders:
                        </span>
                        {item.seeders}
                      </div>

                      <div
                        className="font-mono text-xs font-medium tabular-nums text-[#FCA5A9] lg:text-right"
                        title="Leechers"
                      >
                        <span className="mr-1.5 font-sans font-normal text-[#758D9D] lg:hidden">
                          Leechers:
                        </span>
                        {item.leechers}
                      </div>

                      <div className="font-mono text-xs tabular-nums text-[#9BB0BE] lg:text-right">
                        <span className="mr-1.5 font-sans text-[#758D9D] lg:hidden">
                          Downloads:
                        </span>
                        {item.downloads}
                      </div>

                      <div className="font-mono text-xs tabular-nums text-[#758D9D] lg:text-right">
                        {item.publishedAt}
                      </div>

                      <div className="flex items-center gap-2 lg:justify-end">
                        <button
                          type="button"
                          disabled={!item.magnetUrl || busyHandoffKey !== null}
                          onClick={() =>
                            void handleHandoff(
                              "magnet",
                              item.magnetUrl,
                              item.title,
                              idx,
                              item.category,
                            )
                          }
                          className="gem-btn gem-btn-beryl gem-btn-sm h-8 gap-1.5 px-2.5 text-xs"
                        >
                          <Magnet strokeWidth={1.5} className="h-3.5 w-3.5" />
                          <span>{magnetBusy ? "Sending" : "Magnet"}</span>
                        </button>

                        <button
                          type="button"
                          disabled={!item.torrentUrl || busyHandoffKey !== null}
                          onClick={() =>
                            void handleHandoff(
                              "torrent",
                              item.torrentUrl,
                              item.title,
                              idx,
                              item.category,
                            )
                          }
                          className="gem-btn gem-btn-sm h-8 gap-1.5 px-2.5 text-xs"
                        >
                          <FileDown strokeWidth={1.5} className="h-3.5 w-3.5 text-[#9BB0BE]" />
                          <span>{torrentBusy ? "Sending" : ".torrent"}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {(totalPages > 1 || page > 1 || hasNextPage) && (
                <div
                  aria-label="Bottom pagination"
                  className="flex flex-wrap items-center justify-between gap-2 border-t border-[#76C6D8]/[0.12] bg-[#0B1217] px-4 py-2.5 text-xs"
                >
                  <button
                    type="button"
                    disabled={page <= 1 || isSearching}
                    onClick={() => handlePageChange(page - 1)}
                    className="gem-btn gem-btn-sm h-8 gap-1 px-3 text-xs"
                  >
                    <ChevronLeft strokeWidth={1.5} className="h-4 w-4" />
                    <span>Previous</span>
                  </button>

                  <div className="flex flex-wrap items-center gap-1">
                    {paginationSlots.map((slot, idx) =>
                      slot === "ellipsis" ? (
                        <span
                          key={`bot-ell-${idx}`}
                          className="px-1.5 font-mono text-xs text-[#758D9D]"
                        >
                          …
                        </span>
                      ) : (
                        <button
                          key={`bot-p-${slot}`}
                          type="button"
                          aria-current={slot === page ? "page" : undefined}
                          disabled={isSearching}
                          onClick={() => handlePageChange(slot)}
                          className={`h-8 min-w-[32px] px-2 font-mono text-xs tabular-nums transition-colors duration-150 ${
                            slot === page
                              ? "gem-btn gem-btn-beryl gem-btn-sm"
                              : "gem-btn gem-btn-sm text-[#9BB0BE]"
                          }`}
                        >
                          {slot}
                        </button>
                      ),
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={!hasNextPage || isSearching}
                    onClick={() => handlePageChange(page + 1)}
                    className="gem-btn gem-btn-sm h-8 gap-1 px-3 text-xs"
                  >
                    <span>Next</span>
                    <ChevronRight strokeWidth={1.5} className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {selectedTorrent && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={torrentDetail?.title || selectedTorrent.title}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedTorrent(null);
            }
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#04090D]/80 p-4 backdrop-blur-[2px]"
        >
          <div className="mineral-panel relative flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden shadow-[0_22px_58px_rgba(2,7,11,0.82)]">
            <div className="flex items-start justify-between gap-3 border-b border-[#76C6D8]/[0.12] bg-[#0B1217] px-5 py-4">
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  {(torrentDetail?.isTrusted ?? selectedTorrent.isTrusted) && (
                    <span className="mineral-clasp inline-flex items-center gap-1 border border-[#4CC38A]/40 bg-[#14392C] px-2 py-0.5 text-xs font-medium text-[#7BE8B4]">
                      <ShieldCheck strokeWidth={1.5} className="h-3.5 w-3.5" />
                      Trusted
                    </span>
                  )}
                  {(torrentDetail?.isRemake ?? selectedTorrent.isRemake) && (
                    <span className="mineral-clasp inline-flex items-center gap-1 border border-[#D9A14A]/40 bg-[#362814] px-2 py-0.5 text-xs font-medium text-[#ECC06D]">
                      <ShieldAlert strokeWidth={1.5} className="h-3.5 w-3.5" />
                      Remake
                    </span>
                  )}
                  {(torrentDetail?.category || selectedTorrent.category) && (
                    <span className="mineral-clasp border border-[#76C6D8]/16 bg-[#142029] px-2 py-0.5 text-xs text-[#9BB0BE]">
                      {torrentDetail?.category || selectedTorrent.category}
                    </span>
                  )}
                </div>
                <h2 className="font-display break-words text-base font-semibold leading-snug text-[#EDF4F7]">
                  {torrentDetail?.title || selectedTorrent.title}
                </h2>
              </div>

              <button
                type="button"
                onClick={() => setSelectedTorrent(null)}
                aria-label="Close torrent details"
                className="gem-btn gem-btn-sm h-8 w-8 shrink-0 text-[#9BB0BE] hover:text-[#EDF4F7]"
              >
                <X strokeWidth={1.5} className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5">
              <div className="mineral-well grid grid-cols-2 gap-3 p-4 text-xs sm:grid-cols-3">
                <div>
                  <span className="text-[#758D9D]">Size</span>
                  <div className="mt-0.5 font-mono text-[#EDF4F7]">
                    {torrentDetail?.fileSize || selectedTorrent.size}
                  </div>
                </div>
                <div>
                  <span className="text-[#758D9D]">Seeders / Leechers</span>
                  <div className="mt-0.5 font-mono tabular-nums">
                    <span className="text-[#72E3AD]">
                      {torrentDetail?.seeders ?? selectedTorrent.seeders}
                    </span>
                    <span className="text-[#758D9D]"> / </span>
                    <span className="text-[#FCA5A9]">
                      {torrentDetail?.leechers ?? selectedTorrent.leechers}
                    </span>
                  </div>
                </div>
                <div>
                  <span className="text-[#758D9D]">Completed</span>
                  <div className="mt-0.5 font-mono tabular-nums text-[#EDF4F7]">
                    {torrentDetail?.downloads ?? selectedTorrent.downloads}
                  </div>
                </div>
                <div>
                  <span className="text-[#758D9D]">Published</span>
                  <div className="mt-0.5 font-mono text-[#9BB0BE]">
                    {torrentDetail?.publishedAt || selectedTorrent.publishedAt}
                  </div>
                </div>
                {torrentDetail?.submitter && (
                  <div>
                    <span className="text-[#758D9D]">Submitter</span>
                    <div className="mt-0.5 text-[#EDF4F7]">{torrentDetail.submitter}</div>
                  </div>
                )}
                {torrentDetail?.infoHash && (
                  <div className="col-span-2 sm:col-span-3">
                    <span className="text-[#758D9D]">Info Hash</span>
                    <div className="mt-0.5 break-all font-mono text-[11px] text-[#9BB0BE]">
                      {torrentDetail.infoHash}
                    </div>
                  </div>
                )}
              </div>

              {isLoadingDetail ? (
                <p className="text-xs text-[#758D9D]">Loading torrent details from nyaa.si...</p>
              ) : detailError ? (
                <p className="text-xs text-[#FCA5A9]">
                  Could not load full Nyaa page: {detailError}
                </p>
              ) : (
                <>
                  {torrentDetail?.description && (
                    <section className="space-y-2">
                      <h3 className="font-display text-xs font-semibold text-[#758D9D]">Description</h3>
                      <div className="mineral-well overflow-hidden p-px">
                        <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap p-3.5 font-sans text-xs leading-relaxed text-[#9BB0BE]">
                          {torrentDetail.description}
                        </pre>
                      </div>
                    </section>
                  )}

                  {torrentDetail && torrentDetail.files.length > 0 && (
                    <section className="space-y-2">
                      <div className="flex items-center gap-1.5">
                        <FileText strokeWidth={1.5} className="h-3.5 w-3.5 text-[#758D9D]" />
                        <h3 className="font-display text-xs font-semibold text-[#758D9D]">
                          Files ({torrentDetail.files.length})
                        </h3>
                      </div>
                      <div className="mineral-well overflow-hidden p-px">
                        <ul className="max-h-48 divide-y divide-[#76C6D8]/[0.08] overflow-y-auto font-mono text-xs text-[#EDF4F7]">
                          {torrentDetail.files.map((file, fileIdx) => (
                            <li key={fileIdx} className="break-all px-3 py-2">
                              {file}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </section>
                  )}
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#76C6D8]/[0.12] bg-[#0B1217] px-5 py-3">
              {selectedTorrent.viewUrl ? (
                <button
                  type="button"
                  onClick={() => {
                    const url = torrentDetail?.viewUrl || selectedTorrent.viewUrl;
                    if (!url) return;
                    void tauriApi.openExternalUrl(url).catch(() => {
                      window.open(url, "_blank", "noopener,noreferrer");
                    });
                  }}
                  className="gem-btn gem-btn-sm h-8 gap-1.5 px-3 text-xs"
                >
                  <ExternalLink strokeWidth={1.5} className="h-3.5 w-3.5" />
                  <span>Open on Nyaa</span>
                </button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!(torrentDetail?.magnetUrl || selectedTorrent.magnetUrl)}
                  onClick={() =>
                    void handleHandoff(
                      "magnet",
                      torrentDetail?.magnetUrl || selectedTorrent.magnetUrl,
                      torrentDetail?.title || selectedTorrent.title,
                      -1,
                    )
                  }
                  className="gem-btn gem-btn-beryl gem-btn-sm h-8 gap-1.5 px-3 text-xs"
                >
                  <Magnet strokeWidth={1.5} className="h-3.5 w-3.5" />
                  <span>Magnet</span>
                </button>

                <button
                  type="button"
                  disabled={!(torrentDetail?.torrentUrl || selectedTorrent.torrentUrl)}
                  onClick={() =>
                    void handleHandoff(
                      "torrent",
                      torrentDetail?.torrentUrl || selectedTorrent.torrentUrl,
                      torrentDetail?.title || selectedTorrent.title,
                      -2,
                    )
                  }
                  className="gem-btn gem-btn-sm h-8 gap-1.5 px-3 text-xs"
                >
                  <FileDown strokeWidth={1.5} className="h-3.5 w-3.5 text-[#9BB0BE]" />
                  <span>.torrent</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
