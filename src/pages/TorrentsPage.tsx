import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileDown,
  FileText,
  Magnet,
  Pause,
  Play,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { formatFileSize } from "../lib/animeHelpers";
import { tauriApi } from "../lib/tauri";
import {
  type TorrentSortColumn,
  type TorrentSortOrder,
  collectFansubOptions,
  collectResolutionOptions,
  extractFansubGroup,
  extractResolution,
  formatEta,
  formatQBitState,
  formatSpeed,
  isTorrentCompleted,
  isTorrentPaused,
  sortTorrentItems,
} from "../lib/torrentHelpers";
import type {
  QBitControlAction,
  QBitTorrentInfo,
  TorrentDetail,
  TorrentItem,
  TorrentQuery,
} from "../lib/types";
import { useAppStore } from "../store/appStore";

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
  const pendingTorrentsView = useAppStore((s) => s.pendingTorrentsView);
  const setPendingTorrentsView = useAppStore((s) => s.setPendingTorrentsView);
  const setQbitDownloads = useAppStore((s) => s.setQbitDownloads);
  const torrentCache = useAppStore((s) => s.torrentCache);
  const setTorrentCache = useAppStore((s) => s.setTorrentCache);
  const settings = useAppStore((s) => s.settings);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const setLastScanReport = useAppStore((s) => s.setLastScanReport);
  const refreshAnimeList = useAppStore((s) => s.refreshAnimeList);
  const addToast = useAppStore((s) => s.addToast);

  const validCache = torrentCache;

  const [activeView, setActiveView] = useState<TorrentsView>("search");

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
  const [downloads, setDownloads] = useState<QBitTorrentInfo[]>([]);
  const [isLoadingDownloads, setIsLoadingDownloads] = useState(false);
  const [downloadsError, setDownloadsError] = useState<string | null>(null);
  const [busyControlKey, setBusyControlKey] = useState<string | null>(null);

  const requestSeqRef = useRef(0);
  const detailSeqRef = useRef(0);
  const lastSelectedIdxRef = useRef<number | null>(null);
  const prevCompletionRef = useRef<Map<string, boolean>>(new Map());
  const initializedDownloadsRef = useRef(false);
  const rescanningCompleteRef = useRef(false);

  const isQBitConfigured =
    settings?.torrentHandoffMode === "qbittorrent" &&
    Boolean(settings.qbittorrentUrl?.trim());

  const fetchNyaaPageWithTotal = useCallback(async (q: TorrentQuery) => {
    try {
      const paged = await tauriApi.searchNyaaPaged(q);
      if (paged && Array.isArray(paged.items)) {
        return {
          items: paged.items,
          totalNyaaPages: Math.max(q.page ?? 1, paged.totalPages || 1),
        };
      }
    } catch {
      // Fallback to search_nyaa for older test mocks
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
    ) => {
      const seq = ++requestSeqRef.current;
      const safePage = Math.max(1, displayPage);
      setIsSearching(true);
      setHasSearched(true);
      setError(null);
      setFansubFilter(nextFansub);
      setResolutionFilter(nextResolution);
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
    ],
  );

  useEffect(() => {
    if (pendingNyaaQuery === null) return;
    const prefill = pendingNyaaQuery;
    setPendingNyaaQuery(null);
    setActiveView("search");
    setQuery(prefill);
    void executeSearch(
      {
        query: prefill,
        category,
        filter,
        sortBy: sortBy === "leechers" ? "seeders" : sortBy,
        order,
      },
      1,
      sortBy,
      order,
    );
  }, [category, executeSearch, filter, order, pendingNyaaQuery, setPendingNyaaQuery, sortBy]);

  const fetchDownloads = useCallback(
    async (silent = false) => {
      if (!isQBitConfigured) return;
      if (!silent) {
        setIsLoadingDownloads(true);
      }
      setDownloadsError(null);
      try {
        const items = await tauriApi.getQbittorrentDownloads();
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
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes("invoke")) {
          setDownloadsError(msg);
        }
      } finally {
        if (!silent) {
          setIsLoadingDownloads(false);
        }
      }
    },
    [addToast, isQBitConfigured, refreshAnimeList, setLastScanReport, setQbitDownloads],
  );

  useEffect(() => {
    if (!pendingTorrentsView) return;
    setActiveView(pendingTorrentsView);
    setPendingTorrentsView(null);
  }, [pendingTorrentsView, setPendingTorrentsView]);

  useEffect(() => {
    if (activeView !== "downloads" || !isQBitConfigured) return;
    void fetchDownloads(false);
    const intervalId = window.setInterval(() => {
      void fetchDownloads(true);
    }, QBIT_POLL_INTERVAL_MS);
    return () => {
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
      return true;
    });
    return sortTorrentItems(filtered, sortBy, order);
  }, [baseFilteredResults, fansubFilter, order, resolutionFilter, sortBy]);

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
          await tauriApi.handoffTorrent(kind, target);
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
                onClick: () => setActiveView("downloads"),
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
  ) => {
    if (!target || busyHandoffKey !== null) return;
    const key = `${index}:${kind}`;
    setBusyHandoffKey(key);
    try {
      await tauriApi.handoffTorrent(kind, target);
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
      addToast({
        title: `Failed to ${action} torrent`,
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setBusyControlKey(null);
    }
  };

  const activeDownloadsCount = useMemo(
    () => downloads.filter((d) => !isTorrentCompleted(d)).length,
    [downloads],
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#EDEDED]/[0.08] pb-4">
        <div>
          <h1 className="text-2xl font-medium leading-tight text-[#EDEDED]">Torrents</h1>
          <p className="mt-1 text-sm text-[#A1A1A6]">
            Search nyaa.si releases and track qBittorrent downloads
          </p>
        </div>

        <div className="flex items-center gap-3">
          {activeView === "search" && hasSearched && !isSearching && !error && (
            <span className="font-mono text-xs tabular-nums text-[#85858B]">
              {visibleResults.length}
              {visibleResults.length !== results.length ? ` / ${results.length}` : ""}{" "}
              {visibleResults.length === 1 ? "release" : "releases"}
            </span>
          )}

          <div
            role="tablist"
            aria-label="Torrents view"
            className="flex items-center gap-1 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeView === "search"}
              onClick={() => setActiveView("search")}
              className={`inline-flex h-8 items-center gap-2 rounded-lg px-3 text-xs font-medium transition-colors duration-150 ${
                activeView === "search"
                  ? "bg-[#232325] text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                  : "text-[#A1A1A6] hover:text-[#EDEDED]"
              }`}
            >
              <span>Search</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeView === "downloads"}
              onClick={() => setActiveView("downloads")}
              className={`inline-flex h-8 items-center gap-2 rounded-lg px-3 text-xs font-medium transition-colors duration-150 ${
                activeView === "downloads"
                  ? "bg-[#232325] text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                  : "text-[#A1A1A6] hover:text-[#EDEDED]"
              }`}
            >
              <span>Downloads</span>
              {activeDownloadsCount > 0 && (
                <span className="font-mono text-xs tabular-nums text-[#5CC2D6]">
                  {activeDownloadsCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {activeView === "downloads" ? (
        !isQBitConfigured ? (
          <div className="flex flex-col items-start rounded-2xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-8">
            <h2 className="text-base font-medium text-[#EDEDED]">
              qBittorrent WebUI not configured
            </h2>
            <p className="mt-1 max-w-lg text-sm text-[#A1A1A6]">
              Switch Torrent Handoff Mode to qBittorrent WebUI API and enter your WebUI URL in
              Settings to track live downloads, control torrents, and auto-rescan completed
              episodes.
            </p>
            <button
              type="button"
              onClick={() => setActiveTab("settings")}
              className="mt-4 inline-flex h-9 items-center gap-2 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-4 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform] duration-150 hover:bg-[#38A3B8]/26 active:scale-[0.98]"
            >
              <Settings strokeWidth={1.5} className="h-4 w-4" />
              <span>Configure in Settings</span>
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="font-mono text-xs tabular-nums text-[#85858B]">
                {downloads.length} tracked {downloads.length === 1 ? "torrent" : "torrents"} (tag:
                beryl)
              </span>
              <button
                type="button"
                disabled={isLoadingDownloads}
                onClick={() => void fetchDownloads(false)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#232325] disabled:opacity-50"
              >
                <RefreshCw
                  strokeWidth={1.5}
                  className={`h-4 w-4 text-[#A1A1A6] ${isLoadingDownloads ? "animate-spin" : ""}`}
                />
                <span>Refresh</span>
              </button>
            </div>

            {downloadsError && (
              <div className="flex items-center justify-between rounded-xl border border-[#E5484D]/30 bg-[#E5484D]/10 px-4 py-3 text-sm text-[#EDEDED]">
                <span>qBittorrent error: {downloadsError}</span>
                <button
                  type="button"
                  onClick={() => void fetchDownloads(false)}
                  className="h-8 rounded-lg border border-[#E5484D]/40 px-3 text-xs font-medium text-[#E5484D] hover:bg-[#E5484D]/15"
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
                    className="h-20 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B]"
                  />
                ))}
              </div>
            ) : downloads.length === 0 ? (
              <div className="flex flex-col items-start rounded-2xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-8">
                <h2 className="text-base font-medium text-[#EDEDED]">
                  No active downloads
                </h2>
                <p className="mt-1 max-w-md text-sm text-[#A1A1A6]">
                  Torrents handed off from Beryl are tagged with beryl and appear here with live
                  progress
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#EDEDED]/[0.06] overflow-hidden rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B]">
                {downloads.map((torrent) => {
                  const pct = Math.min(100, Math.max(0, torrent.progress * 100));
                  const paused = isTorrentPaused(torrent);
                  const completed = isTorrentCompleted(torrent);
                  const stateLabel = formatQBitState(torrent.state);
                  const busy = busyControlKey?.startsWith(`${torrent.hash}:`) ?? false;

                  return (
                    <div
                      key={torrent.hash}
                      data-testid={`qbit-row-${torrent.hash}`}
                      className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-medium text-[#EDEDED]">
                            {torrent.name}
                          </span>
                          <span
                            className={`rounded border px-2 py-0.5 text-xs ${
                              completed
                                ? "border-[#4CC38A]/35 bg-[#4CC38A]/12 text-[#4CC38A]"
                                : paused
                                  ? "border-[#D9A14A]/35 bg-[#D9A14A]/12 text-[#D9A14A]"
                                  : "border-[#38A3B8]/35 bg-[#38A3B8]/12 text-[#5CC2D6]"
                            }`}
                          >
                            {stateLabel}
                          </span>
                        </div>

                        <div className="flex items-center gap-3">
                          <div className="h-2 flex-1 overflow-hidden rounded bg-[#232325]">
                            <div
                              className={`h-full rounded-l ${
                                completed ? "bg-[#4CC38A]" : "bg-[#38A3B8]"
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="w-12 shrink-0 text-right font-mono text-xs font-medium tabular-nums text-[#EDEDED]">
                            {pct.toFixed(1)}%
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs tabular-nums text-[#85858B]">
                          <span>{formatFileSize(torrent.size)}</span>
                          <span className="text-[#5CC2D6]">
                            DL {formatSpeed(torrent.dlspeed)}
                          </span>
                          <span>ETA {formatEta(torrent.eta)}</span>
                          <span>
                            Peers{" "}
                            <span className="text-[#4CC38A]">{torrent.numSeeds}</span> /{" "}
                            <span className="text-[#E5484D]">{torrent.numLeechs}</span>
                          </span>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {paused ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleControlTorrent(torrent, "resume")}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/14 px-3 text-xs font-medium text-[#5CC2D6] transition-colors duration-150 hover:bg-[#38A3B8]/24 disabled:opacity-40"
                          >
                            <Play strokeWidth={1.5} className="h-3.5 w-3.5" />
                            <span>Resume</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleControlTorrent(torrent, "pause")}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-3 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#2B2B2E] disabled:opacity-40"
                          >
                            <Pause strokeWidth={1.5} className="h-3.5 w-3.5 text-[#A1A1A6]" />
                            <span>Pause</span>
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleControlTorrent(torrent, "remove")}
                          aria-label={`Remove ${torrent.name}`}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5484D]/35 bg-[#E5484D]/12 px-3 text-xs font-medium text-[#E5484D] transition-colors duration-150 hover:bg-[#E5484D]/20 disabled:opacity-40"
                        >
                          <Trash2 strokeWidth={1.5} className="h-3.5 w-3.5" />
                          <span>Remove</span>
                        </button>
                      </div>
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
            className="flex flex-col gap-4 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-4"
          >
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex min-w-[240px] flex-1 items-center">
                <Search
                  strokeWidth={1.5}
                  className="pointer-events-none absolute left-3 h-4 w-4 text-[#85858B]"
                />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search nyaa.si releases"
                  aria-label="Search Nyaa torrents"
                  className="h-9 w-full rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] pl-9 pr-8 text-sm text-[#EDEDED] placeholder:text-[#85858B] transition-colors duration-150 focus:border-[#38A3B8]/70 focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label="Clear torrent search"
                    className="absolute right-2 rounded p-1 text-[#85858B] transition-colors duration-150 hover:bg-[#232325] hover:text-[#EDEDED]"
                  >
                    <X strokeWidth={1.5} className="h-4 w-4" />
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={isSearching}
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-4 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform,opacity] duration-150 hover:bg-[#38A3B8]/26 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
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
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-3 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#2B2B2E] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RefreshCw
                  strokeWidth={1.5}
                  className={`h-4 w-4 text-[#A1A1A6] ${isSearching ? "animate-spin" : ""}`}
                />
                <span>Refresh</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="flex items-center gap-2 text-[#85858B]">
                <span>Category</span>
                <select
                  aria-label="Category"
                  value={category}
                  onChange={(e) => handleCategoryChange(e.target.value)}
                  className="rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-2.5 py-1.5 text-xs font-medium text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
                >
                  {NYAA_CATEGORIES.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-2 text-[#85858B]">
                <span>Filter</span>
                <select
                  aria-label="Filter"
                  value={filter}
                  onChange={(e) => handleFilterChange(e.target.value)}
                  className="rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-2.5 py-1.5 text-xs font-medium text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
                >
                  {NYAA_FILTERS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              {fansubOptions.length > 0 && (
                <label className="flex items-center gap-2 text-[#85858B]">
                  <span>Fansub</span>
                  <select
                    aria-label="Fansub"
                    value={fansubFilter}
                    onChange={(e) => handleFansubChange(e.target.value)}
                    className="rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-2.5 py-1.5 text-xs font-medium text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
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
                <label className="flex items-center gap-2 text-[#85858B]">
                  <span>Resolution</span>
                  <select
                    aria-label="Resolution"
                    value={resolutionFilter}
                    onChange={(e) => handleResolutionChange(e.target.value)}
                    className="rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-2.5 py-1.5 text-xs font-medium text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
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
            </div>
          </form>

          {error ? (
            <div className="flex items-center justify-between rounded-xl border border-[#E5484D]/30 bg-[#E5484D]/10 px-4 py-3 text-sm text-[#EDEDED]">
              <span>Nyaa search failed: {error}</span>
              <button
                type="button"
                onClick={handleRefreshSearch}
                className="h-8 rounded-lg border border-[#E5484D]/40 px-3 text-xs font-medium text-[#E5484D] hover:bg-[#E5484D]/15"
              >
                Retry
              </button>
            </div>
          ) : isSearching ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }, (_, idx) => (
                <div
                  key={idx}
                  className="h-16 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B]"
                />
              ))}
            </div>
          ) : !hasSearched ? (
            <div className="flex flex-col items-start rounded-2xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-8">
              <h2 className="text-base font-medium text-[#EDEDED]">
                Search torrents on nyaa.si
              </h2>
              <p className="mt-1 max-w-md text-sm text-[#A1A1A6]">
                Enter a release query or click Nyaa on any anime card to search episodes and send
                magnets to your client
              </p>
            </div>
          ) : visibleResults.length === 0 ? (
            <div className="flex flex-col items-start rounded-2xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-8">
              <h2 className="text-base font-medium text-[#EDEDED]">No torrents found</h2>
              <p className="mt-1 max-w-md text-sm text-[#A1A1A6]">
                {results.length > 0
                  ? "No results match the active Fansub or Resolution filters"
                  : "Loosen your category or filter settings, or adjust the release title"}
              </p>
              {results.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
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
                    );
                  }}
                  className="mt-4 h-8 rounded-lg border border-[#EDEDED]/[0.1] bg-[#232325] px-3 text-xs font-medium text-[#EDEDED] hover:bg-[#2B2B2E]"
                >
                  Clear result filters
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B]">
              {(totalPages > 1 || page > 1 || hasNextPage) && (
                <div
                  aria-label="Top pagination"
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EDEDED]/[0.08] bg-[#141415] px-4 py-2 text-xs"
                >
                  <button
                    type="button"
                    disabled={page <= 1 || isSearching}
                    onClick={() => handlePageChange(page - 1)}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-2.5 font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#232325] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ChevronLeft strokeWidth={1.5} className="h-3.5 w-3.5" />
                    <span>Prev</span>
                  </button>

                  <div className="flex flex-wrap items-center gap-1">
                    {paginationSlots.map((slot, idx) =>
                      slot === "ellipsis" ? (
                        <span
                          key={`top-ell-${idx}`}
                          className="px-1.5 font-mono text-xs text-[#85858B]"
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
                          className={`h-7 min-w-[28px] rounded-lg border px-2 font-mono text-xs tabular-nums transition-colors duration-150 ${
                            slot === page
                              ? "border-[#38A3B8]/40 bg-[#38A3B8]/18 font-semibold text-[#5CC2D6]"
                              : "border-[#EDEDED]/[0.08] bg-[#19191B] text-[#A1A1A6] hover:bg-[#232325] hover:text-[#EDEDED]"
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
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-2.5 font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#232325] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <span>Next</span>
                    <ChevronRight strokeWidth={1.5} className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {selectedItems.length > 0 && (
                <div
                  data-testid="torrent-batch-bar"
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-[#38A3B8]/25 bg-[#38A3B8]/10 px-4 py-2 text-xs"
                >
                  <span className="font-mono font-medium tabular-nums text-[#EDEDED]">
                    {selectedItems.length} selected
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isBatchDownloading}
                      onClick={() => void handleBatchHandoff("magnet")}
                      className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[#38A3B8]/40 bg-[#38A3B8]/18 px-3 font-medium text-[#5CC2D6] transition-colors duration-150 hover:bg-[#38A3B8]/28 disabled:opacity-50"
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
                      className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[#7289DA]/40 bg-[#7289DA]/16 px-3 font-medium text-[#94A7EB] transition-colors duration-150 hover:bg-[#7289DA]/26 disabled:opacity-50"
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
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#EDEDED]/[0.1] bg-[#232325] px-2.5 text-[#A1A1A6] transition-colors duration-150 hover:bg-[#2B2B2E] hover:text-[#EDEDED]"
                    >
                      <X strokeWidth={1.5} className="h-3.5 w-3.5" />
                      <span>Clear</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="hidden grid-cols-[28px_minmax(0,1fr)_88px_88px_84px_84px_92px_136px_176px] items-center gap-3 border-b border-[#EDEDED]/[0.08] bg-[#141415] px-4 py-2.5 text-xs font-medium text-[#85858B] lg:grid">
                <div className="flex items-center justify-center">
                  <input
                    type="checkbox"
                    aria-label="Select all torrents on page"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAllVisible}
                    className="h-4 w-4 cursor-pointer rounded border border-[#EDEDED]/20 bg-[#19191B] accent-[#38A3B8]"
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
                      className={`inline-flex items-center justify-end gap-1 text-right transition-colors duration-150 hover:text-[#EDEDED] ${
                        active ? "text-[#5CC2D6]" : "text-[#85858B]"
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

              <div className="divide-y divide-[#EDEDED]/[0.06]">
                {visibleResults.map((item, idx) => {
                  const magnetBusy = busyHandoffKey === `${idx}:magnet`;
                  const torrentBusy = busyHandoffKey === `${idx}:torrent`;
                  const group = extractFansubGroup(item.title);
                  const resolution = extractResolution(item.title);
                  const isSelected = selectedKeys.has(torrentSelectionKey(item));
                  return (
                    <div
                      key={`${item.magnetUrl || item.torrentUrl || item.title}-${idx}`}
                      data-testid="torrent-row"
                      className={`grid grid-cols-1 items-center gap-3 px-4 py-3 transition-colors duration-150 lg:grid-cols-[28px_minmax(0,1fr)_88px_88px_84px_84px_92px_136px_176px] ${
                        isSelected ? "bg-[#38A3B8]/[0.08]" : "hover:bg-[#232325]/60"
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
                          className="h-4 w-4 cursor-pointer rounded border border-[#EDEDED]/20 bg-[#19191B] accent-[#38A3B8]"
                        />
                      </div>
                      <div className="min-w-0 space-y-1.5">
                        <button
                          type="button"
                          onClick={() => handleOpenTorrentDetail(item)}
                          className="block text-left break-words text-sm font-medium leading-snug text-[#EDEDED] transition-colors duration-150 hover:text-[#5CC2D6]"
                        >
                          {item.title}
                        </button>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {item.category && (
                            <span className="rounded border border-[#EDEDED]/[0.08] bg-[#141415] px-2 py-0.5 text-xs text-[#A1A1A6]">
                              {item.category}
                            </span>
                          )}
                          {group && (
                            <span className="rounded border border-[#7289DA]/30 bg-[#7289DA]/12 px-2 py-0.5 font-mono text-xs text-[#94A7EB]">
                              {group}
                            </span>
                          )}
                          {resolution && (
                            <span className="rounded border border-[#EDEDED]/[0.08] bg-[#232325] px-2 py-0.5 font-mono text-xs text-[#EDEDED]">
                              {resolution}
                            </span>
                          )}
                        </div>
                      </div>

                      <div
                        data-testid="torrent-trust-cell"
                        className="flex items-center"
                      >
                        {item.isTrusted ? (
                          <span className="inline-flex items-center gap-1 rounded border border-[#4CC38A]/40 bg-[#4CC38A]/14 px-2 py-0.5 text-xs font-medium text-[#4CC38A]">
                            <ShieldCheck strokeWidth={1.5} className="h-3.5 w-3.5 shrink-0" />
                            <span>Trusted</span>
                          </span>
                        ) : item.isRemake ? (
                          <span className="inline-flex items-center gap-1 rounded border border-[#D9A14A]/40 bg-[#D9A14A]/14 px-2 py-0.5 text-xs font-medium text-[#D9A14A]">
                            <ShieldAlert strokeWidth={1.5} className="h-3.5 w-3.5 shrink-0" />
                            <span>Remake</span>
                          </span>
                        ) : (
                          <span className="text-xs text-[#85858B]/50">—</span>
                        )}
                      </div>

                      <div className="font-mono text-xs tabular-nums text-[#EDEDED] lg:text-right">
                        <span className="mr-1.5 font-sans text-[#85858B] lg:hidden">Size:</span>
                        {item.size}
                      </div>

                      <div
                        className="font-mono text-xs font-medium tabular-nums text-[#4CC38A] lg:text-right"
                        title="Seeders"
                      >
                        <span className="mr-1.5 font-sans font-normal text-[#85858B] lg:hidden">
                          Seeders:
                        </span>
                        {item.seeders}
                      </div>

                      <div
                        className="font-mono text-xs font-medium tabular-nums text-[#E5484D] lg:text-right"
                        title="Leechers"
                      >
                        <span className="mr-1.5 font-sans font-normal text-[#85858B] lg:hidden">
                          Leechers:
                        </span>
                        {item.leechers}
                      </div>

                      <div className="font-mono text-xs tabular-nums text-[#A1A1A6] lg:text-right">
                        <span className="mr-1.5 font-sans text-[#85858B] lg:hidden">
                          Downloads:
                        </span>
                        {item.downloads}
                      </div>

                      <div className="font-mono text-xs tabular-nums text-[#85858B] lg:text-right">
                        {item.publishedAt}
                      </div>

                      <div className="flex items-center gap-2 lg:justify-end">
                        <button
                          type="button"
                          disabled={!item.magnetUrl || busyHandoffKey !== null}
                          onClick={() =>
                            void handleHandoff("magnet", item.magnetUrl, item.title, idx)
                          }
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/14 px-2.5 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform] duration-150 hover:bg-[#38A3B8]/24 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Magnet strokeWidth={1.5} className="h-3.5 w-3.5" />
                          <span>{magnetBusy ? "Sending" : "Magnet"}</span>
                        </button>

                        <button
                          type="button"
                          disabled={!item.torrentUrl || busyHandoffKey !== null}
                          onClick={() =>
                            void handleHandoff("torrent", item.torrentUrl, item.title, idx)
                          }
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-2.5 text-xs font-medium text-[#EDEDED] transition-[background-color,transform] duration-150 hover:bg-[#2B2B2E] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <FileDown strokeWidth={1.5} className="h-3.5 w-3.5 text-[#A1A1A6]" />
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
                  className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EDEDED]/[0.08] bg-[#141415] px-4 py-2.5 text-xs"
                >
                  <button
                    type="button"
                    disabled={page <= 1 || isSearching}
                    onClick={() => handlePageChange(page - 1)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#232325] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ChevronLeft strokeWidth={1.5} className="h-4 w-4" />
                    <span>Previous</span>
                  </button>

                  <div className="flex flex-wrap items-center gap-1">
                    {paginationSlots.map((slot, idx) =>
                      slot === "ellipsis" ? (
                        <span
                          key={`bot-ell-${idx}`}
                          className="px-1.5 font-mono text-xs text-[#85858B]"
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
                          className={`h-8 min-w-[32px] rounded-lg border px-2 font-mono text-xs tabular-nums transition-colors duration-150 ${
                            slot === page
                              ? "border-[#38A3B8]/40 bg-[#38A3B8]/18 font-semibold text-[#5CC2D6]"
                              : "border-[#EDEDED]/[0.08] bg-[#19191B] text-[#A1A1A6] hover:bg-[#232325] hover:text-[#EDEDED]"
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
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#232325] disabled:cursor-not-allowed disabled:opacity-40"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="relative flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#EDEDED]/[0.1] bg-[#19191B] shadow-[0_16px_48px_rgba(0,0,0,0.65)]">
            <div className="flex items-start justify-between gap-3 border-b border-[#EDEDED]/[0.08] bg-[#141415] px-5 py-4">
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  {(torrentDetail?.isTrusted ?? selectedTorrent.isTrusted) && (
                    <span className="inline-flex items-center gap-1 rounded border border-[#4CC38A]/40 bg-[#4CC38A]/14 px-2 py-0.5 text-xs font-medium text-[#4CC38A]">
                      <ShieldCheck strokeWidth={1.5} className="h-3.5 w-3.5" />
                      Trusted
                    </span>
                  )}
                  {(torrentDetail?.isRemake ?? selectedTorrent.isRemake) && (
                    <span className="inline-flex items-center gap-1 rounded border border-[#D9A14A]/40 bg-[#D9A14A]/14 px-2 py-0.5 text-xs font-medium text-[#D9A14A]">
                      <ShieldAlert strokeWidth={1.5} className="h-3.5 w-3.5" />
                      Remake
                    </span>
                  )}
                  {(torrentDetail?.category || selectedTorrent.category) && (
                    <span className="rounded border border-[#EDEDED]/[0.08] bg-[#19191B] px-2 py-0.5 text-xs text-[#A1A1A6]">
                      {torrentDetail?.category || selectedTorrent.category}
                    </span>
                  )}
                </div>
                <h2 className="break-words text-base font-medium leading-snug text-[#EDEDED]">
                  {torrentDetail?.title || selectedTorrent.title}
                </h2>
              </div>

              <button
                type="button"
                onClick={() => setSelectedTorrent(null)}
                aria-label="Close torrent details"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#EDEDED]/[0.1] bg-[#19191B] text-[#A1A1A6] transition-colors duration-150 hover:bg-[#232325] hover:text-[#EDEDED]"
              >
                <X strokeWidth={1.5} className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5">
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#EDEDED]/[0.08] bg-[#141415] p-4 text-xs sm:grid-cols-3">
                <div>
                  <span className="text-[#85858B]">Size</span>
                  <div className="mt-0.5 font-mono text-[#EDEDED]">
                    {torrentDetail?.fileSize || selectedTorrent.size}
                  </div>
                </div>
                <div>
                  <span className="text-[#85858B]">Seeders / Leechers</span>
                  <div className="mt-0.5 font-mono tabular-nums">
                    <span className="text-[#4CC38A]">
                      {torrentDetail?.seeders ?? selectedTorrent.seeders}
                    </span>
                    <span className="text-[#85858B]"> / </span>
                    <span className="text-[#E5484D]">
                      {torrentDetail?.leechers ?? selectedTorrent.leechers}
                    </span>
                  </div>
                </div>
                <div>
                  <span className="text-[#85858B]">Completed</span>
                  <div className="mt-0.5 font-mono tabular-nums text-[#EDEDED]">
                    {torrentDetail?.downloads ?? selectedTorrent.downloads}
                  </div>
                </div>
                <div>
                  <span className="text-[#85858B]">Published</span>
                  <div className="mt-0.5 font-mono text-[#A1A1A6]">
                    {torrentDetail?.publishedAt || selectedTorrent.publishedAt}
                  </div>
                </div>
                {torrentDetail?.submitter && (
                  <div>
                    <span className="text-[#85858B]">Submitter</span>
                    <div className="mt-0.5 text-[#EDEDED]">{torrentDetail.submitter}</div>
                  </div>
                )}
                {torrentDetail?.infoHash && (
                  <div className="col-span-2 sm:col-span-3">
                    <span className="text-[#85858B]">Info Hash</span>
                    <div className="mt-0.5 break-all font-mono text-[11px] text-[#A1A1A6]">
                      {torrentDetail.infoHash}
                    </div>
                  </div>
                )}
              </div>

              {isLoadingDetail ? (
                <p className="text-xs text-[#85858B]">Loading torrent details from nyaa.si...</p>
              ) : detailError ? (
                <p className="text-xs text-[#E5484D]">
                  Could not load full Nyaa page: {detailError}
                </p>
              ) : (
                <>
                  {torrentDetail?.description && (
                    <section className="space-y-2">
                      <h3 className="text-xs font-medium text-[#85858B]">Description</h3>
                      <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-xl border border-[#EDEDED]/[0.08] bg-[#141415] p-3.5 font-sans text-xs leading-relaxed text-[#A1A1A6]">
                        {torrentDetail.description}
                      </pre>
                    </section>
                  )}

                  {torrentDetail && torrentDetail.files.length > 0 && (
                    <section className="space-y-2">
                      <div className="flex items-center gap-1.5">
                        <FileText strokeWidth={1.5} className="h-3.5 w-3.5 text-[#85858B]" />
                        <h3 className="text-xs font-medium text-[#85858B]">
                          Files ({torrentDetail.files.length})
                        </h3>
                      </div>
                      <ul className="max-h-48 divide-y divide-[#EDEDED]/[0.06] overflow-y-auto rounded-xl border border-[#EDEDED]/[0.08] bg-[#141415] font-mono text-xs text-[#EDEDED]">
                        {torrentDetail.files.map((file, fileIdx) => (
                          <li key={fileIdx} className="break-all px-3 py-2">
                            {file}
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EDEDED]/[0.08] bg-[#141415] px-5 py-3">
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
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 text-xs font-medium text-[#A1A1A6] transition-colors duration-150 hover:bg-[#232325] hover:text-[#EDEDED]"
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
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-3 text-xs font-medium text-[#5CC2D6] transition-colors duration-150 hover:bg-[#38A3B8]/26 disabled:opacity-40"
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
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-3 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#2B2B2E] disabled:opacity-40"
                >
                  <FileDown strokeWidth={1.5} className="h-3.5 w-3.5 text-[#A1A1A6]" />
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
