import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  RefreshCw,
  RotateCcw,
  Search,
  Trophy,
} from "lucide-react";
import { CatalogAnimeCard } from "../components/CatalogAnimeCard";
import { CatalogMangaCard } from "../components/CatalogMangaCard";
import {
  EPISODE_RANGE_OPTIONS,
  type EpisodeRangeFilter,
  matchesEpisodeRange,
} from "../lib/animeHelpers";
import { readTabState, usePersistTabState } from "../lib/tabStateCache";
import { tauriApi } from "../lib/tauri";
import type {
  AiringStatus,
  CatalogAnime,
  CatalogManga,
  CatalogPage,
  DiscoverSubTab,
  PublishingStatus,
  TopAnimeCategory,
  TopMangaCategory,
} from "../lib/types";
import { useAppStore } from "../store/appStore";

type SeasonName = "winter" | "spring" | "summer" | "fall";

interface DiscoverSubTabDef {
  id: DiscoverSubTab;
  label: string;
  icon: typeof Search;
}

const ANIME_SUB_TABS: DiscoverSubTabDef[] = [
  { id: "search", label: "Anime Search", icon: Search },
  { id: "top", label: "Top Anime", icon: Trophy },
  { id: "seasons", label: "Seasons", icon: CalendarDays },
];

const MANGA_SUB_TABS: DiscoverSubTabDef[] = [
  { id: "mangaSearch", label: "Manga Search", icon: BookOpen },
  { id: "topManga", label: "Top Manga", icon: Trophy },
];

const SUB_TAB_GROUPS: Array<{ label: string; tabs: DiscoverSubTabDef[] }> = [
  { label: "Anime sections", tabs: ANIME_SUB_TABS },
  { label: "Manga sections", tabs: MANGA_SUB_TABS },
];

const GENRES: string[] = [
  "Action",
  "Adventure",
  "Comedy",
  "Drama",
  "Fantasy",
  "Horror",
  "Mystery",
  "Psychological",
  "Romance",
  "Sci-Fi",
  "Slice of Life",
  "Sports",
  "Supernatural",
  "Thriller",
];

const TOP_ANIME_CATEGORIES: Array<{ id: TopAnimeCategory; label: string }> = [
  { id: "topRated", label: "Top Rated" },
  { id: "mostPopular", label: "Most Popular" },
  { id: "topAiring", label: "Top Airing" },
  { id: "topUpcoming", label: "Top Upcoming" },
];

const TOP_MANGA_CATEGORIES: Array<{ id: TopMangaCategory; label: string }> = [
  { id: "topRated", label: "Top Rated" },
  { id: "mostPopular", label: "Most Popular" },
  { id: "topPublishing", label: "Top Publishing" },
  { id: "topUpcoming", label: "Top Upcoming" },
];

const SEASONS: Array<{ id: SeasonName; label: string }> = [
  { id: "winter", label: "Winter" },
  { id: "spring", label: "Spring" },
  { id: "summer", label: "Summer" },
  { id: "fall", label: "Fall" },
];

const SEASON_ORDER: SeasonName[] = ["winter", "spring", "summer", "fall"];

function getDefaultSeasonAndYear(now: Date = new Date()): { season: SeasonName; year: number } {
  const month = now.getMonth();
  let season: SeasonName = "fall";
  if (month <= 2) season = "winter";
  else if (month <= 5) season = "spring";
  else if (month <= 8) season = "summer";
  return { season, year: now.getFullYear() };
}

function stepSeason(
  currentSeason: SeasonName,
  currentYear: number,
  delta: -1 | 1,
  minYear: number,
  maxYear: number,
): { season: SeasonName; year: number } {
  const idx = SEASON_ORDER.indexOf(currentSeason);
  const nextIdx = idx + delta;
  if (nextIdx < 0) {
    if (currentYear <= minYear) {
      return { season: currentSeason, year: currentYear };
    }
    return { season: "fall", year: currentYear - 1 };
  }
  if (nextIdx >= SEASON_ORDER.length) {
    if (currentYear >= maxYear) {
      return { season: currentSeason, year: currentYear };
    }
    return { season: "winter", year: currentYear + 1 };
  }
  return { season: SEASON_ORDER[nextIdx], year: currentYear };
}

function getUpcomingSeasonAndYear(now: Date = new Date()): {
  season: SeasonName;
  year: number;
} {
  const current = getDefaultSeasonAndYear(now);
  return stepSeason(current.season, current.year, 1, 1970, current.year + 2);
}

function isPreviewInvokeError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes("invoke");
}

interface PageMeta {
  perPage: number;
  hasNextPage: boolean;
  lastPage: number | null;
}

const DEFAULT_PAGE_META: PageMeta = {
  perPage: 30,
  hasNextPage: false,
  lastPage: 1,
};

function normalizeCatalogPage<T>(
  raw: CatalogPage<T> | T[],
  requestedPage: number,
): CatalogPage<T> {
  if (Array.isArray(raw)) {
    return {
      items: raw,
      currentPage: requestedPage,
      perPage: 30,
      hasNextPage: false,
      lastPage: requestedPage,
    };
  }
  return raw;
}

function buildPaginationSlots(current: number, total: number): Array<number | "ellipsis"> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages = new Set<number>([1, total]);
  const start = Math.max(1, Math.min(current - 2, total - 4));
  const end = Math.min(total, start + 4);
  for (let p = start; p <= end; p += 1) {
    pages.add(p);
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

function buildOpenPaginationSlots(
  current: number,
  hasNextPage: boolean,
): Array<number | "ellipsis"> {
  const knownMax = hasNextPage ? current + 1 : current;
  const pages = new Set<number>([1, knownMax]);
  const start = Math.max(1, current - 2);
  for (let p = start; p <= knownMax; p += 1) {
    pages.add(p);
  }
  const sorted = Array.from(pages).sort((a, b) => a - b);
  const slots: Array<number | "ellipsis"> = [];
  for (let i = 0; i < sorted.length; i += 1) {
    if (i > 0 && sorted[i] - sorted[i - 1] > 1) {
      slots.push("ellipsis");
    }
    slots.push(sorted[i]);
  }
  if (hasNextPage) {
    slots.push("ellipsis");
  }
  return slots;
}

function scrollDiscoverToTop() {
  document.querySelector("main")?.scrollTo({ top: 0, behavior: "smooth" });
}

function PaginationBar({
  page,
  meta,
  isLoading,
  onPageChange,
  label,
}: {
  page: number;
  meta: PageMeta;
  isLoading: boolean;
  onPageChange: (nextPage: number) => void;
  label: string;
}) {
  const showControls =
    page > 1 || meta.hasNextPage || (meta.lastPage !== null && meta.lastPage > 1);
  if (!showControls) return null;

  const totalPages =
    meta.lastPage !== null ? Math.max(page, meta.lastPage) : null;
  const slots =
    totalPages !== null
      ? buildPaginationSlots(page, totalPages)
      : buildOpenPaginationSlots(page, meta.hasNextPage);

  const handleGo = (next: number) => {
    const safe = Math.max(1, next);
    if (safe === page || isLoading) return;
    onPageChange(safe);
    scrollDiscoverToTop();
  };

  return (
    <nav
      aria-label={label}
      className="mineral-panel flex flex-wrap items-center justify-center gap-3 px-4 py-2.5 text-xs"
    >
      <button
        type="button"
        disabled={page <= 1 || isLoading}
        onClick={() => handleGo(page - 1)}
        className="gem-btn gem-btn-sm h-8 gap-1 px-3 text-xs"
      >
        <ChevronLeft strokeWidth={1.5} className="h-3.5 w-3.5" />
        <span>Previous</span>
      </button>

      <div className="flex flex-wrap items-center gap-1">
        {slots.map((slot, idx) =>
          slot === "ellipsis" ? (
            <span
              key={`ell-${idx}`}
              className="px-1.5 font-mono text-xs text-[#758D9D]"
            >
              …
            </span>
          ) : (
            <button
              key={`p-${slot}`}
              type="button"
              aria-current={slot === page ? "page" : undefined}
              disabled={isLoading}
              onClick={() => handleGo(slot)}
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
        disabled={!meta.hasNextPage || isLoading}
        onClick={() => handleGo(page + 1)}
        className="gem-btn gem-btn-sm h-8 gap-1 px-3 text-xs"
      >
        <span>Next</span>
        <ChevronRight strokeWidth={1.5} className="h-3.5 w-3.5" />
      </button>
    </nav>
  );
}

function SkeletonGrid({ count = 12 }: { count?: number }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-4 sm:gap-5">
      {Array.from({ length: count }, (_, idx) => (
        <div
          key={idx}
          className="mineral-slab overflow-hidden"
        >
          <div className="poster-shimmer aspect-[2/3] w-full" />
          <div className="space-y-2 p-3">
            <div className="h-4 w-3/4 rounded bg-[#1B2933]" />
            <div className="h-3 w-1/2 rounded bg-[#1B2933]" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function DiscoverPage() {
  const subTab = useAppStore((s) => s.discoverSubTab);
  const setSubTab = useAppStore((s) => s.setDiscoverSubTab);
  const activeService = useAppStore((s) => s.settings?.activeService ?? "myAnimeList");
  const animeList = useAppStore((s) => s.animeList);
  const mangaList = useAppStore((s) => s.mangaList);

  const yearOptions = useMemo(() => {
    const maxYear = new Date().getFullYear() + 1;
    const years: number[] = [];
    for (let y = maxYear; y >= 1970; y -= 1) {
      years.push(y);
    }
    return years;
  }, []);

  const cached = useMemo(
    () =>
      readTabState<{
        keywordDraft: string;
        committedKeyword: string;
        selectedGenres: string[];
        formatFilter: string;
        episodeRangeFilter?: EpisodeRangeFilter;
        seasonFilter: string;
        yearFilter: string;
        airingStatusFilter: string;
        sortFilter: string;
        searchPage?: number;
        topCategory: TopAnimeCategory;
        topPage?: number;
        mangaKeywordDraft: string;
        mangaCommittedKeyword: string;
        mangaSelectedGenres: string[];
        mangaFormatFilter: string;
        mangaPubStatusFilter: string;
        mangaSortFilter: string;
        mangaSearchPage?: number;
        topMangaCategory: TopMangaCategory;
        topMangaPage?: number;
        season: SeasonName;
        seasonYear: number;
        seasonPage?: number;
        hideAlreadyOnList?: boolean;
        mySeasonLineupOnly?: boolean;
      }>("discover"),
    [],
  );

  const [hideAlreadyOnList, setHideAlreadyOnList] = useState<boolean>(
    cached?.hideAlreadyOnList ?? false,
  );
  const [mySeasonLineupOnly, setMySeasonLineupOnly] = useState<boolean>(
    cached?.mySeasonLineupOnly ?? false,
  );

  const trackedAnimeLookup = useMemo(() => {
    const keys = new Set<string>();
    const malIds = new Set<number>();
    for (const entry of animeList) {
      keys.add(`${entry.service}:${entry.serviceId}`);
      if (entry.malId !== null) malIds.add(entry.malId);
    }
    return { keys, malIds };
  }, [animeList]);

  const trackedMangaLookup = useMemo(() => {
    const keys = new Set<string>();
    const malIds = new Set<number>();
    for (const entry of mangaList) {
      keys.add(`${entry.service}:${entry.serviceId}`);
      if (entry.malId !== null) malIds.add(entry.malId);
    }
    return { keys, malIds };
  }, [mangaList]);

  const isAnimeTracked = useCallback(
    (item: CatalogAnime) =>
      trackedAnimeLookup.keys.has(`${item.service}:${item.serviceId}`) ||
      (item.malId !== null && trackedAnimeLookup.malIds.has(item.malId)),
    [trackedAnimeLookup],
  );

  const isMangaTracked = useCallback(
    (item: CatalogManga) =>
      trackedMangaLookup.keys.has(`${item.service}:${item.serviceId}`) ||
      (item.malId !== null && trackedMangaLookup.malIds.has(item.malId)),
    [trackedMangaLookup],
  );

  // --- Anime Search & Filters state ---
  const [keywordDraft, setKeywordDraft] = useState(cached?.keywordDraft ?? "");
  const [committedKeyword, setCommittedKeyword] = useState(cached?.committedKeyword ?? "");
  const [selectedGenres, setSelectedGenres] = useState<string[]>(cached?.selectedGenres ?? []);
  const [formatFilter, setFormatFilter] = useState<string>(cached?.formatFilter ?? "");
  const [episodeRangeFilter, setEpisodeRangeFilter] = useState<EpisodeRangeFilter>(
    cached?.episodeRangeFilter ?? "all",
  );
  const [seasonFilter, setSeasonFilter] = useState<string>(cached?.seasonFilter ?? "");
  const [yearFilter, setYearFilter] = useState<string>(cached?.yearFilter ?? "");
  const [airingStatusFilter, setAiringStatusFilter] = useState<string>(
    cached?.airingStatusFilter ?? "",
  );
  const [sortFilter, setSortFilter] = useState<string>(cached?.sortFilter ?? "popularity");
  const [searchPage, setSearchPage] = useState<number>(cached?.searchPage ?? 1);
  const [searchPageMeta, setSearchPageMeta] = useState<PageMeta>(DEFAULT_PAGE_META);
  const [searchResults, setSearchResults] = useState<CatalogAnime[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchSeqRef = useRef(0);

  const hasActiveSearchFilters =
    committedKeyword.trim().length > 0 ||
    keywordDraft.trim().length > 0 ||
    selectedGenres.length > 0 ||
    formatFilter !== "" ||
    episodeRangeFilter !== "all" ||
    seasonFilter !== "" ||
    yearFilter !== "" ||
    airingStatusFilter !== "" ||
    sortFilter !== "popularity";

  const runDiscoverSearch = useCallback(async () => {
    const seq = ++searchSeqRef.current;
    setIsSearching(true);
    setSearchError(null);
    try {
      const raw = await tauriApi.discoverCatalog({
        query: committedKeyword.trim() || null,
        genres: selectedGenres,
        format: formatFilter || null,
        season: seasonFilter || null,
        year: yearFilter ? Number(yearFilter) : null,
        airingStatus: (airingStatusFilter || null) as AiringStatus | null,
        sort: sortFilter || "popularity",
        page: searchPage,
      });
      if (seq !== searchSeqRef.current) return;
      const pageData = normalizeCatalogPage(raw, searchPage);
      setSearchResults(pageData.items);
      setSearchPageMeta({
        perPage: pageData.perPage,
        hasNextPage: pageData.hasNextPage,
        lastPage: pageData.lastPage,
      });
    } catch (err) {
      if (seq !== searchSeqRef.current) return;
      if (isPreviewInvokeError(err)) {
        setSearchResults([]);
        setSearchPageMeta(DEFAULT_PAGE_META);
      } else {
        setSearchError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (seq === searchSeqRef.current) {
        setIsSearching(false);
      }
    }
  }, [
    committedKeyword,
    selectedGenres,
    formatFilter,
    seasonFilter,
    yearFilter,
    airingStatusFilter,
    sortFilter,
    searchPage,
  ]);

  useEffect(() => {
    if (subTab !== "search") return;
    void runDiscoverSearch();
  }, [subTab, runDiscoverSearch, activeService]);

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = keywordDraft.trim();
    if (next === committedKeyword && searchPage === 1) {
      void runDiscoverSearch();
    } else {
      setSearchPage(1);
      setCommittedKeyword(next);
    }
  };

  const toggleGenre = (genre: string) => {
    setSearchPage(1);
    setSelectedGenres((prev) =>
      prev.includes(genre) ? prev.filter((g) => g !== genre) : [...prev, genre],
    );
  };

  const resetSearchFilters = () => {
    setKeywordDraft("");
    setCommittedKeyword("");
    setSelectedGenres([]);
    setFormatFilter("");
    setEpisodeRangeFilter("all");
    setSeasonFilter("");
    setYearFilter("");
    setAiringStatusFilter("");
    setSortFilter("popularity");
    setSearchPage(1);
  };

  // --- Top Anime state ---
  const [topCategory, setTopCategory] = useState<TopAnimeCategory>(
    cached?.topCategory ?? "topRated",
  );
  const [topPage, setTopPage] = useState<number>(cached?.topPage ?? 1);
  const [topPageMeta, setTopPageMeta] = useState<PageMeta>(DEFAULT_PAGE_META);
  const [topItems, setTopItems] = useState<CatalogAnime[]>([]);
  const [isLoadingTop, setIsLoadingTop] = useState(false);
  const [topError, setTopError] = useState<string | null>(null);
  const topSeqRef = useRef(0);

  const loadTopAnime = useCallback(async () => {
    const seq = ++topSeqRef.current;
    setIsLoadingTop(true);
    setTopError(null);
    try {
      const raw = await tauriApi.fetchTopAnime(topCategory, topPage);
      if (seq !== topSeqRef.current) return;
      const pageData = normalizeCatalogPage(raw, topPage);
      setTopItems(pageData.items);
      setTopPageMeta({
        perPage: pageData.perPage,
        hasNextPage: pageData.hasNextPage,
        lastPage: pageData.lastPage,
      });
    } catch (err) {
      if (seq !== topSeqRef.current) return;
      if (isPreviewInvokeError(err)) {
        setTopItems([]);
        setTopPageMeta(DEFAULT_PAGE_META);
      } else {
        setTopError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (seq === topSeqRef.current) {
        setIsLoadingTop(false);
      }
    }
  }, [topCategory, topPage]);

  useEffect(() => {
    if (subTab !== "top") return;
    void loadTopAnime();
  }, [subTab, loadTopAnime, activeService]);

  // --- Manga Search & Filters state ---
  const [mangaKeywordDraft, setMangaKeywordDraft] = useState(cached?.mangaKeywordDraft ?? "");
  const [mangaCommittedKeyword, setMangaCommittedKeyword] = useState(
    cached?.mangaCommittedKeyword ?? "",
  );
  const [mangaSelectedGenres, setMangaSelectedGenres] = useState<string[]>(
    cached?.mangaSelectedGenres ?? [],
  );
  const [mangaFormatFilter, setMangaFormatFilter] = useState<string>(
    cached?.mangaFormatFilter ?? "",
  );
  const [mangaPubStatusFilter, setMangaPubStatusFilter] = useState<string>(
    cached?.mangaPubStatusFilter ?? "",
  );
  const [mangaSortFilter, setMangaSortFilter] = useState<string>(
    cached?.mangaSortFilter ?? "popularity",
  );
  const [mangaSearchPage, setMangaSearchPage] = useState<number>(cached?.mangaSearchPage ?? 1);
  const [mangaSearchPageMeta, setMangaSearchPageMeta] = useState<PageMeta>(DEFAULT_PAGE_META);
  const [mangaSearchResults, setMangaSearchResults] = useState<CatalogManga[]>([]);
  const [isSearchingManga, setIsSearchingManga] = useState(false);
  const [mangaSearchError, setMangaSearchError] = useState<string | null>(null);
  const mangaSearchSeqRef = useRef(0);

  const hasActiveMangaFilters =
    mangaCommittedKeyword.trim().length > 0 ||
    mangaKeywordDraft.trim().length > 0 ||
    mangaSelectedGenres.length > 0 ||
    mangaFormatFilter !== "" ||
    mangaPubStatusFilter !== "" ||
    mangaSortFilter !== "popularity";

  const runMangaDiscoverSearch = useCallback(async () => {
    const seq = ++mangaSearchSeqRef.current;
    setIsSearchingManga(true);
    setMangaSearchError(null);
    try {
      const raw = await tauriApi.discoverMangaCatalog({
        query: mangaCommittedKeyword.trim() || null,
        genres: mangaSelectedGenres,
        format: mangaFormatFilter || null,
        publishingStatus: (mangaPubStatusFilter || null) as PublishingStatus | null,
        sort: mangaSortFilter || "popularity",
        page: mangaSearchPage,
      });
      if (seq !== mangaSearchSeqRef.current) return;
      const pageData = normalizeCatalogPage(raw, mangaSearchPage);
      setMangaSearchResults(pageData.items);
      setMangaSearchPageMeta({
        perPage: pageData.perPage,
        hasNextPage: pageData.hasNextPage,
        lastPage: pageData.lastPage,
      });
    } catch (err) {
      if (seq !== mangaSearchSeqRef.current) return;
      if (isPreviewInvokeError(err)) {
        setMangaSearchResults([]);
        setMangaSearchPageMeta(DEFAULT_PAGE_META);
      } else {
        setMangaSearchError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (seq === mangaSearchSeqRef.current) {
        setIsSearchingManga(false);
      }
    }
  }, [
    mangaCommittedKeyword,
    mangaSelectedGenres,
    mangaFormatFilter,
    mangaPubStatusFilter,
    mangaSortFilter,
    mangaSearchPage,
  ]);

  useEffect(() => {
    if (subTab !== "mangaSearch") return;
    void runMangaDiscoverSearch();
  }, [subTab, runMangaDiscoverSearch, activeService]);

  const handleMangaSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = mangaKeywordDraft.trim();
    if (next === mangaCommittedKeyword && mangaSearchPage === 1) {
      void runMangaDiscoverSearch();
    } else {
      setMangaSearchPage(1);
      setMangaCommittedKeyword(next);
    }
  };

  const toggleMangaGenre = (genre: string) => {
    setMangaSearchPage(1);
    setMangaSelectedGenres((prev) =>
      prev.includes(genre) ? prev.filter((g) => g !== genre) : [...prev, genre],
    );
  };

  const resetMangaSearchFilters = () => {
    setMangaKeywordDraft("");
    setMangaCommittedKeyword("");
    setMangaSelectedGenres([]);
    setMangaFormatFilter("");
    setMangaPubStatusFilter("");
    setMangaSortFilter("popularity");
    setMangaSearchPage(1);
  };

  // --- Top Manga state ---
  const [topMangaCategory, setTopMangaCategory] = useState<TopMangaCategory>(
    cached?.topMangaCategory ?? "topRated",
  );
  const [topMangaPage, setTopMangaPage] = useState<number>(cached?.topMangaPage ?? 1);
  const [topMangaPageMeta, setTopMangaPageMeta] = useState<PageMeta>(DEFAULT_PAGE_META);
  const [topMangaItems, setTopMangaItems] = useState<CatalogManga[]>([]);
  const [isLoadingTopManga, setIsLoadingTopManga] = useState(false);
  const [topMangaError, setTopMangaError] = useState<string | null>(null);
  const topMangaSeqRef = useRef(0);

  const loadTopManga = useCallback(async () => {
    const seq = ++topMangaSeqRef.current;
    setIsLoadingTopManga(true);
    setTopMangaError(null);
    try {
      const raw = await tauriApi.fetchTopManga(topMangaCategory, topMangaPage);
      if (seq !== topMangaSeqRef.current) return;
      const pageData = normalizeCatalogPage(raw, topMangaPage);
      setTopMangaItems(pageData.items);
      setTopMangaPageMeta({
        perPage: pageData.perPage,
        hasNextPage: pageData.hasNextPage,
        lastPage: pageData.lastPage,
      });
    } catch (err) {
      if (seq !== topMangaSeqRef.current) return;
      if (isPreviewInvokeError(err)) {
        setTopMangaItems([]);
        setTopMangaPageMeta(DEFAULT_PAGE_META);
      } else {
        setTopMangaError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (seq === topMangaSeqRef.current) {
        setIsLoadingTopManga(false);
      }
    }
  }, [topMangaCategory, topMangaPage]);

  useEffect(() => {
    if (subTab !== "topManga") return;
    void loadTopManga();
  }, [subTab, loadTopManga, activeService]);

  // --- Seasons state ---
  const defaultSeason = useMemo(() => getDefaultSeasonAndYear(), []);
  const [season, setSeason] = useState<SeasonName>(cached?.season ?? defaultSeason.season);
  const [seasonYear, setSeasonYear] = useState<number>(cached?.seasonYear ?? defaultSeason.year);
  const [seasonPage, setSeasonPage] = useState<number>(cached?.seasonPage ?? 1);
  const [seasonPageMeta, setSeasonPageMeta] = useState<PageMeta>(DEFAULT_PAGE_META);

  const tabSnapshot = useMemo(
    () => ({
      keywordDraft,
      committedKeyword,
      selectedGenres,
      formatFilter,
      episodeRangeFilter,
      seasonFilter,
      yearFilter,
      airingStatusFilter,
      sortFilter,
      searchPage,
      topCategory,
      topPage,
      mangaKeywordDraft,
      mangaCommittedKeyword,
      mangaSelectedGenres,
      mangaFormatFilter,
      mangaPubStatusFilter,
      mangaSortFilter,
      mangaSearchPage,
      topMangaCategory,
      topMangaPage,
      season,
      seasonYear,
      seasonPage,
      hideAlreadyOnList,
      mySeasonLineupOnly,
    }),
    [
      keywordDraft,
      committedKeyword,
      selectedGenres,
      formatFilter,
      episodeRangeFilter,
      seasonFilter,
      yearFilter,
      airingStatusFilter,
      sortFilter,
      searchPage,
      topCategory,
      topPage,
      mangaKeywordDraft,
      mangaCommittedKeyword,
      mangaSelectedGenres,
      mangaFormatFilter,
      mangaPubStatusFilter,
      mangaSortFilter,
      mangaSearchPage,
      topMangaCategory,
      topMangaPage,
      season,
      seasonYear,
      seasonPage,
      hideAlreadyOnList,
      mySeasonLineupOnly,
    ],
  );
  usePersistTabState("discover", tabSnapshot);
  const [seasonItems, setSeasonItems] = useState<CatalogAnime[]>([]);
  const [isLoadingSeason, setIsLoadingSeason] = useState(false);
  const [seasonError, setSeasonError] = useState<string | null>(null);
  const seasonSeqRef = useRef(0);

  const loadSeason = useCallback(async () => {
    const seq = ++seasonSeqRef.current;
    setIsLoadingSeason(true);
    setSeasonError(null);
    try {
      const raw = await tauriApi.fetchSeason({
        year: seasonYear,
        season,
        page: seasonPage,
      });
      if (seq !== seasonSeqRef.current) return;
      const pageData = normalizeCatalogPage(raw, seasonPage);
      setSeasonItems(pageData.items);
      setSeasonPageMeta({
        perPage: pageData.perPage,
        hasNextPage: pageData.hasNextPage,
        lastPage: pageData.lastPage,
      });
    } catch (err) {
      if (seq !== seasonSeqRef.current) return;
      if (isPreviewInvokeError(err)) {
        setSeasonItems([]);
        setSeasonPageMeta(DEFAULT_PAGE_META);
      } else {
        setSeasonError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (seq === seasonSeqRef.current) {
        setIsLoadingSeason(false);
      }
    }
  }, [season, seasonYear, seasonPage]);

  useEffect(() => {
    if (subTab !== "seasons") return;
    void loadSeason();
  }, [subTab, loadSeason, activeService]);

  const visibleSearchResults = useMemo(
    () =>
      searchResults.filter((item) => {
        if (hideAlreadyOnList && isAnimeTracked(item)) return false;
        if (!matchesEpisodeRange(item, episodeRangeFilter)) return false;
        return true;
      }),
    [hideAlreadyOnList, searchResults, isAnimeTracked, episodeRangeFilter],
  );

  const rankedTopItems = useMemo(
    () =>
      topItems
        .map((item, idx) => ({
          item,
          rank: (topPage - 1) * topPageMeta.perPage + idx + 1,
        }))
        .filter(({ item }) => !hideAlreadyOnList || !isAnimeTracked(item)),
    [topItems, topPage, topPageMeta.perPage, hideAlreadyOnList, isAnimeTracked],
  );

  const visibleMangaSearchResults = useMemo(
    () =>
      hideAlreadyOnList
        ? mangaSearchResults.filter((item) => !isMangaTracked(item))
        : mangaSearchResults,
    [hideAlreadyOnList, mangaSearchResults, isMangaTracked],
  );

  const rankedTopMangaItems = useMemo(
    () =>
      topMangaItems
        .map((item, idx) => ({
          item,
          rank: (topMangaPage - 1) * topMangaPageMeta.perPage + idx + 1,
        }))
        .filter(({ item }) => !hideAlreadyOnList || !isMangaTracked(item)),
    [topMangaItems, topMangaPage, topMangaPageMeta.perPage, hideAlreadyOnList, isMangaTracked],
  );

  const mySeasonLineupCount = useMemo(
    () => seasonItems.filter((item) => isAnimeTracked(item)).length,
    [seasonItems, isAnimeTracked],
  );

  const visibleSeasonItems = useMemo(() => {
    if (mySeasonLineupOnly) {
      return seasonItems.filter((item) => isAnimeTracked(item));
    }
    return hideAlreadyOnList ? seasonItems.filter((item) => !isAnimeTracked(item)) : seasonItems;
  }, [mySeasonLineupOnly, hideAlreadyOnList, seasonItems, isAnimeTracked]);

  const hiddenCountForActiveTab = useMemo(() => {
    if (!hideAlreadyOnList) return 0;
    switch (subTab) {
      case "search":
        return searchResults.length - visibleSearchResults.length;
      case "top":
        return topItems.length - rankedTopItems.length;
      case "mangaSearch":
        return mangaSearchResults.length - visibleMangaSearchResults.length;
      case "topManga":
        return topMangaItems.length - rankedTopMangaItems.length;
      case "seasons":
        return seasonItems.length - visibleSeasonItems.length;
    }
  }, [
    hideAlreadyOnList,
    subTab,
    searchResults.length,
    visibleSearchResults.length,
    topItems.length,
    rankedTopItems.length,
    mangaSearchResults.length,
    visibleMangaSearchResults.length,
    topMangaItems.length,
    rankedTopMangaItems.length,
    seasonItems.length,
    visibleSeasonItems.length,
  ]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#76C6D8]/[0.12] pb-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-[-0.01em] leading-tight text-[#EDF4F7]">Discover</h1>
          <p className="mt-1 text-sm text-[#9BB0BE]">
            Filter anime and manga releases, browse top rankings, and explore seasonal charts
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Discover sections"
            className="flex flex-wrap items-center gap-2"
          >
            {SUB_TAB_GROUPS.map((group) => (
              <div
                key={group.label}
                role="group"
                aria-label={group.label}
                className="mineral-well flex flex-wrap items-center gap-1 p-1"
              >
                {group.tabs.map((tab) => {
                  const Icon = tab.icon;
                  const active = subTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSubTab(tab.id)}
                      className={`h-8 gap-1.5 px-3 text-xs transition-colors duration-150 ${
                        active
                          ? "gem-btn gem-btn-beryl gem-btn-sm"
                          : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:bg-[#142029] hover:text-[#EDF4F7]"
                      }`}
                    >
                      <Icon
                        strokeWidth={1.5}
                        className={`h-3.5 w-3.5 ${active ? "text-[#9CEBF9]" : "text-[#758D9D]"}`}
                      />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          <button
            type="button"
            aria-pressed={hideAlreadyOnList}
            onClick={() =>
              setHideAlreadyOnList((v) => {
                const next = !v;
                if (next && mySeasonLineupOnly) {
                  setMySeasonLineupOnly(false);
                }
                return next;
              })
            }
            title="Hide anime and manga already in your list"
            className={`gem-btn gem-btn-sm h-10 gap-1.5 px-3 text-xs whitespace-nowrap ${
              hideAlreadyOnList ? "gem-btn-beryl" : ""
            }`}
          >
            {hideAlreadyOnList ? (
              <EyeOff strokeWidth={1.5} className="h-3.5 w-3.5 text-[#9CEBF9]" />
            ) : (
              <Eye strokeWidth={1.5} className="h-3.5 w-3.5 text-[#758D9D]" />
            )}
            <span>Hide on list</span>
            {hideAlreadyOnList && hiddenCountForActiveTab > 0 && (
              <span className="rounded bg-[#0A1014]/70 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[#9CEBF9]">
                {hiddenCountForActiveTab}
              </span>
            )}
          </button>
        </div>
      </div>

      {subTab === "search" && (
        <div className="flex flex-col gap-5">
          <div className="mineral-panel flex flex-col gap-4 p-4">
            <form
              onSubmit={handleSearchSubmit}
              className="flex flex-wrap items-center gap-2"
            >
              <div className="relative min-w-[220px] flex-1">
                <Search
                  strokeWidth={1.5}
                  className="pointer-events-none absolute top-1/2 left-3 z-10 h-4 w-4 -translate-y-1/2 text-[#758D9D]"
                />
                <input
                  type="search"
                  value={keywordDraft}
                  onChange={(e) => setKeywordDraft(e.target.value)}
                  placeholder="Search anime by title (e.g. Frieren, Steins;Gate, Vinland Saga)"
                  aria-label="Search anime catalog"
                  className="mineral-input h-9 w-full pr-3 pl-9 text-sm"
                />
              </div>

              <button
                type="submit"
                className="gem-btn gem-btn-beryl h-9 gap-2 px-4 text-xs"
              >
                <Search strokeWidth={1.5} className="h-4 w-4" />
                <span>Search</span>
              </button>

              {hasActiveSearchFilters && (
                <button
                  type="button"
                  onClick={resetSearchFilters}
                  className="gem-btn h-9 gap-1.5 px-3 text-xs"
                >
                  <RotateCcw strokeWidth={1.5} className="h-3.5 w-3.5" />
                  <span>Reset</span>
                </button>
              )}
            </form>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Format filter"
                value={formatFilter}
                onChange={(e) => {
                  setSearchPage(1);
                  setFormatFilter(e.target.value);
                }}
                className="mineral-input h-9 px-3 text-xs font-medium"
              >
                <option value="">All formats</option>
                <option value="TV">TV</option>
                <option value="MOVIE">Movie</option>
                <option value="OVA">OVA</option>
                <option value="ONA">ONA</option>
              </select>

              <select
                aria-label="Episode length filter"
                value={episodeRangeFilter}
                onChange={(e) =>
                  setEpisodeRangeFilter(e.target.value as EpisodeRangeFilter)
                }
                className="mineral-input h-9 px-3 text-xs font-medium"
              >
                {EPISODE_RANGE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Season filter"
                value={seasonFilter}
                onChange={(e) => {
                  setSearchPage(1);
                  setSeasonFilter(e.target.value);
                }}
                className="mineral-input h-9 px-3 text-xs font-medium"
              >
                <option value="">Any season</option>
                {SEASONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Year filter"
                value={yearFilter}
                onChange={(e) => {
                  setSearchPage(1);
                  setYearFilter(e.target.value);
                }}
                className="mineral-input h-9 px-3 font-mono text-xs font-medium tabular-nums"
              >
                <option value="">Any year</option>
                {yearOptions.map((y) => (
                  <option key={y} value={String(y)}>
                    {y}
                  </option>
                ))}
              </select>

              <select
                aria-label="Airing status filter"
                value={airingStatusFilter}
                onChange={(e) => {
                  setSearchPage(1);
                  setAiringStatusFilter(e.target.value);
                }}
                className="mineral-input h-9 px-3 text-xs font-medium"
              >
                <option value="">Any airing status</option>
                <option value="currentlyAiring">Currently Airing</option>
                <option value="finishedAiring">Finished Airing</option>
                <option value="notYetAired">Not Aired Yet</option>
              </select>

              <select
                aria-label="Sort catalog"
                value={sortFilter}
                onChange={(e) => {
                  setSearchPage(1);
                  setSortFilter(e.target.value);
                }}
                className="mineral-input h-9 px-3 text-xs font-medium"
              >
                <option value="popularity">Sort: Popularity</option>
                <option value="score">Sort: Score</option>
                <option value="newest">Sort: Newest</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Genre filters">
              {GENRES.map((genre) => {
                const active = selectedGenres.includes(genre);
                return (
                  <button
                    key={genre}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleGenre(genre)}
                    className={`gem-btn gem-btn-sm h-7 px-2.5 text-xs ${
                      active ? "gem-btn-beryl" : ""
                    }`}
                  >
                    {genre}
                  </button>
                );
              })}
            </div>
          </div>

          {searchError ? (
            <div className="mineral-panel mineral-panel-garnet flex items-center justify-between px-4 py-3 text-sm text-[#EDF4F7]">
              <span>Catalog search failed: {searchError}</span>
              <button
                type="button"
                onClick={() => void runDiscoverSearch()}
                className="gem-btn gem-btn-garnet gem-btn-sm h-8 px-3 text-xs"
              >
                Retry
              </button>
            </div>
          ) : isSearching ? (
            <SkeletonGrid />
          ) : searchResults.length === 0 ? (
            <div className="mineral-panel flex flex-col items-start p-8">
              <h2 className="font-display text-base font-semibold text-[#EDF4F7]">No matching titles</h2>
              <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
                Try clearing a genre or format filter, or search with a shorter title
              </p>
            </div>
          ) : (
            <>
              {visibleSearchResults.length === 0 ? (
                <div className="mineral-panel flex flex-col items-start p-8">
                  <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
                    All titles on this page are already in your list
                  </h2>
                  <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
                    Turn off &ldquo;Hide on list&rdquo; or continue to the next page to see more titles
                  </p>
                  <button
                    type="button"
                    onClick={() => setHideAlreadyOnList(false)}
                    className="gem-btn mt-4 h-8 px-3 text-xs"
                  >
                    Show tracked titles
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-4 sm:gap-5">
                  {visibleSearchResults.map((item) => (
                    <CatalogAnimeCard
                      key={`${item.service}:${item.serviceId}`}
                      item={item}
                    />
                  ))}
                </div>
              )}
              <PaginationBar
                page={searchPage}
                meta={searchPageMeta}
                isLoading={isSearching}
                onPageChange={setSearchPage}
                label="Anime search pagination"
              />
            </>
          )}
        </div>
      )}

      {subTab === "top" && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="group"
              aria-label="Top anime categories"
              className="mineral-well flex flex-wrap items-center gap-1 p-1"
            >
              {TOP_ANIME_CATEGORIES.map((cat) => {
                const active = topCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setTopPage(1);
                      setTopCategory(cat.id);
                    }}
                    className={`h-8 px-3 text-xs transition-colors duration-150 ${
                      active
                        ? "gem-btn gem-btn-beryl gem-btn-sm"
                        : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:text-[#EDF4F7]"
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => void loadTopAnime()}
              disabled={isLoadingTop}
              className="gem-btn h-9 gap-2 px-3.5 text-xs"
            >
              <RefreshCw
                strokeWidth={1.5}
                className={`h-4 w-4 text-[#9BB0BE] ${isLoadingTop ? "animate-spin" : ""}`}
              />
              <span>Refresh</span>
            </button>
          </div>

          {topError ? (
            <div className="mineral-panel mineral-panel-garnet flex items-center justify-between px-4 py-3 text-sm text-[#EDF4F7]">
              <span>Failed to load top anime: {topError}</span>
              <button
                type="button"
                onClick={() => void loadTopAnime()}
                className="gem-btn gem-btn-garnet gem-btn-sm h-8 px-3 text-xs"
              >
                Retry
              </button>
            </div>
          ) : isLoadingTop ? (
            <SkeletonGrid />
          ) : topItems.length === 0 ? (
            <div className="mineral-panel flex flex-col items-start p-8">
              <h2 className="font-display text-base font-semibold text-[#EDF4F7]">No rankings available</h2>
              <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
                Try refreshing or switching to another category
              </p>
            </div>
          ) : (
            <>
              {rankedTopItems.length === 0 ? (
                <div className="mineral-panel flex flex-col items-start p-8">
                  <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
                    All titles on this page are already in your list
                  </h2>
                  <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
                    Turn off &ldquo;Hide on list&rdquo; or continue to the next page to see more titles
                  </p>
                  <button
                    type="button"
                    onClick={() => setHideAlreadyOnList(false)}
                    className="gem-btn mt-4 h-8 px-3 text-xs"
                  >
                    Show tracked titles
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-4 sm:gap-5">
                  {rankedTopItems.map(({ item, rank }) => (
                    <CatalogAnimeCard
                      key={`${item.service}:${item.serviceId}`}
                      item={item}
                      rank={rank}
                    />
                  ))}
                </div>
              )}
              <PaginationBar
                page={topPage}
                meta={topPageMeta}
                isLoading={isLoadingTop}
                onPageChange={setTopPage}
                label="Top anime pagination"
              />
            </>
          )}
        </div>
      )}

      {subTab === "mangaSearch" && (
        <div className="flex flex-col gap-5">
          <div className="mineral-panel flex flex-col gap-4 p-4">
            <form
              onSubmit={handleMangaSearchSubmit}
              className="flex flex-wrap items-center gap-2"
            >
              <div className="relative min-w-[220px] flex-1">
                <Search
                  strokeWidth={1.5}
                  className="pointer-events-none absolute top-1/2 left-3 z-10 h-4 w-4 -translate-y-1/2 text-[#758D9D]"
                />
                <input
                  type="search"
                  value={mangaKeywordDraft}
                  onChange={(e) => setMangaKeywordDraft(e.target.value)}
                  placeholder="Search manga by title (e.g. Berserk, Vagabond, Frieren)"
                  aria-label="Search manga catalog"
                  className="mineral-input h-9 w-full pr-3 pl-9 text-sm"
                />
              </div>

              <button
                type="submit"
                className="gem-btn gem-btn-beryl h-9 gap-2 px-4 text-xs"
              >
                <Search strokeWidth={1.5} className="h-4 w-4" />
                <span>Search Manga</span>
              </button>

              {hasActiveMangaFilters && (
                <button
                  type="button"
                  onClick={resetMangaSearchFilters}
                  className="gem-btn h-9 gap-1.5 px-3 text-xs"
                >
                  <RotateCcw strokeWidth={1.5} className="h-3.5 w-3.5" />
                  <span>Reset</span>
                </button>
              )}
            </form>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Manga format filter"
                value={mangaFormatFilter}
                onChange={(e) => {
                  setMangaSearchPage(1);
                  setMangaFormatFilter(e.target.value);
                }}
                className="mineral-input h-9 px-3 text-xs font-medium"
              >
                <option value="">All formats</option>
                <option value="MANGA">Manga</option>
                <option value="NOVEL">Light Novel</option>
                <option value="ONE_SHOT">One-shot</option>
              </select>

              <select
                aria-label="Publishing status filter"
                value={mangaPubStatusFilter}
                onChange={(e) => {
                  setMangaSearchPage(1);
                  setMangaPubStatusFilter(e.target.value);
                }}
                className="mineral-input h-9 px-3 text-xs font-medium"
              >
                <option value="">Any publishing status</option>
                <option value="currentlyPublishing">Publishing</option>
                <option value="finished">Finished</option>
                <option value="onHiatus">On Hiatus</option>
                <option value="notYetPublished">Not Yet Published</option>
              </select>

              <select
                aria-label="Sort manga catalog"
                value={mangaSortFilter}
                onChange={(e) => {
                  setMangaSearchPage(1);
                  setMangaSortFilter(e.target.value);
                }}
                className="mineral-input h-9 px-3 text-xs font-medium"
              >
                <option value="popularity">Sort: Popularity</option>
                <option value="score">Sort: Score</option>
                <option value="newest">Sort: Newest</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Manga genre filters">
              {GENRES.map((genre) => {
                const active = mangaSelectedGenres.includes(genre);
                return (
                  <button
                    key={genre}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleMangaGenre(genre)}
                    className={`gem-btn gem-btn-sm h-7 px-2.5 text-xs ${
                      active ? "gem-btn-beryl" : ""
                    }`}
                  >
                    {genre}
                  </button>
                );
              })}
            </div>
          </div>

          {mangaSearchError ? (
            <div className="mineral-panel mineral-panel-garnet flex items-center justify-between px-4 py-3 text-sm text-[#EDF4F7]">
              <span>Manga search failed: {mangaSearchError}</span>
              <button
                type="button"
                onClick={() => void runMangaDiscoverSearch()}
                className="gem-btn gem-btn-garnet gem-btn-sm h-8 px-3 text-xs"
              >
                Retry
              </button>
            </div>
          ) : isSearchingManga ? (
            <SkeletonGrid />
          ) : mangaSearchResults.length === 0 ? (
            <div className="mineral-panel flex flex-col items-start p-8">
              <h2 className="font-display text-base font-semibold text-[#EDF4F7]">No matching manga</h2>
              <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
                Try clearing a genre or format filter, or search with a shorter title
              </p>
            </div>
          ) : (
            <>
              {visibleMangaSearchResults.length === 0 ? (
                <div className="mineral-panel flex flex-col items-start p-8">
                  <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
                    All titles on this page are already in your list
                  </h2>
                  <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
                    Turn off &ldquo;Hide on list&rdquo; or continue to the next page to see more titles
                  </p>
                  <button
                    type="button"
                    onClick={() => setHideAlreadyOnList(false)}
                    className="gem-btn mt-4 h-8 px-3 text-xs"
                  >
                    Show tracked titles
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-4 sm:gap-5">
                  {visibleMangaSearchResults.map((item) => (
                    <CatalogMangaCard
                      key={`${item.service}:${item.serviceId}`}
                      item={item}
                    />
                  ))}
                </div>
              )}
              <PaginationBar
                page={mangaSearchPage}
                meta={mangaSearchPageMeta}
                isLoading={isSearchingManga}
                onPageChange={setMangaSearchPage}
                label="Manga search pagination"
              />
            </>
          )}
        </div>
      )}

      {subTab === "topManga" && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="group"
              aria-label="Top manga categories"
              className="mineral-well flex flex-wrap items-center gap-1 p-1"
            >
              {TOP_MANGA_CATEGORIES.map((cat) => {
                const active = topMangaCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setTopMangaPage(1);
                      setTopMangaCategory(cat.id);
                    }}
                    className={`h-8 px-3 text-xs transition-colors duration-150 ${
                      active
                        ? "gem-btn gem-btn-beryl gem-btn-sm"
                        : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:text-[#EDF4F7]"
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => void loadTopManga()}
              disabled={isLoadingTopManga}
              className="gem-btn h-9 gap-2 px-3.5 text-xs"
            >
              <RefreshCw
                strokeWidth={1.5}
                className={`h-4 w-4 text-[#9BB0BE] ${isLoadingTopManga ? "animate-spin" : ""}`}
              />
              <span>Refresh</span>
            </button>
          </div>

          {topMangaError ? (
            <div className="mineral-panel mineral-panel-garnet flex items-center justify-between px-4 py-3 text-sm text-[#EDF4F7]">
              <span>Failed to load top manga: {topMangaError}</span>
              <button
                type="button"
                onClick={() => void loadTopManga()}
                className="gem-btn gem-btn-garnet gem-btn-sm h-8 px-3 text-xs"
              >
                Retry
              </button>
            </div>
          ) : isLoadingTopManga ? (
            <SkeletonGrid />
          ) : topMangaItems.length === 0 ? (
            <div className="mineral-panel flex flex-col items-start p-8">
              <h2 className="font-display text-base font-semibold text-[#EDF4F7]">No manga rankings available</h2>
              <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
                Try refreshing or switching to another category
              </p>
            </div>
          ) : (
            <>
              {rankedTopMangaItems.length === 0 ? (
                <div className="mineral-panel flex flex-col items-start p-8">
                  <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
                    All titles on this page are already in your list
                  </h2>
                  <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
                    Turn off &ldquo;Hide on list&rdquo; or continue to the next page to see more titles
                  </p>
                  <button
                    type="button"
                    onClick={() => setHideAlreadyOnList(false)}
                    className="gem-btn mt-4 h-8 px-3 text-xs"
                  >
                    Show tracked titles
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-4 sm:gap-5">
                  {rankedTopMangaItems.map(({ item, rank }) => (
                    <CatalogMangaCard
                      key={`${item.service}:${item.serviceId}`}
                      item={item}
                      rank={rank}
                    />
                  ))}
                </div>
              )}
              <PaginationBar
                page={topMangaPage}
                meta={topMangaPageMeta}
                isLoading={isLoadingTopManga}
                onPageChange={setTopMangaPage}
                label="Top manga pagination"
              />
            </>
          )}
        </div>
      )}

      {subTab === "seasons" && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Season picker"
                className="mineral-well flex items-center gap-1 p-1"
              >
                {SEASONS.map((opt) => {
                  const active = season === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setSeasonPage(1);
                        setSeason(opt.id);
                      }}
                      className={`h-8 px-3 text-xs transition-colors duration-150 ${
                        active
                          ? "gem-btn gem-btn-beryl gem-btn-sm"
                          : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:text-[#EDF4F7]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {(() => {
                const minYear = yearOptions[yearOptions.length - 1];
                const maxYear = yearOptions[0];
                const canStepPrev = !(season === "winter" && seasonYear <= minYear);
                const canStepNext = !(season === "fall" && seasonYear >= maxYear);
                const upcoming = getUpcomingSeasonAndYear();
                const isViewingUpcoming =
                  season === upcoming.season && seasonYear === upcoming.year;
                const upcomingLabel = `${upcoming.season.charAt(0).toUpperCase()}${upcoming.season.slice(1)} ${upcoming.year}`;

                return (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <label className="flex items-center text-xs text-[#758D9D]">
                      <span className="sr-only">Season year</span>
                      <select
                        aria-label="Season year"
                        value={seasonYear}
                        onChange={(e) => {
                          setSeasonPage(1);
                          setSeasonYear(Number(e.target.value));
                        }}
                        className="mineral-input h-9 px-3 font-mono text-xs font-medium tabular-nums"
                      >
                        {yearOptions.map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      aria-label="Previous season"
                      title="Previous season"
                      disabled={!canStepPrev}
                      onClick={() => {
                        const next = stepSeason(season, seasonYear, -1, minYear, maxYear);
                        if (next.season !== season || next.year !== seasonYear) {
                          setSeasonPage(1);
                          setSeason(next.season);
                          setSeasonYear(next.year);
                        }
                      }}
                      className="gem-btn gem-btn-sm h-9 w-8"
                    >
                      <ChevronLeft strokeWidth={1.5} className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="Next season"
                      title="Next season"
                      disabled={!canStepNext}
                      onClick={() => {
                        const next = stepSeason(season, seasonYear, 1, minYear, maxYear);
                        if (next.season !== season || next.year !== seasonYear) {
                          setSeasonPage(1);
                          setSeason(next.season);
                          setSeasonYear(next.year);
                        }
                      }}
                      className="gem-btn gem-btn-sm h-9 w-8"
                    >
                      <ChevronRight strokeWidth={1.5} className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      aria-pressed={isViewingUpcoming}
                      title={`Jump to upcoming season (${upcomingLabel})`}
                      onClick={() => {
                        setSeasonPage(1);
                        setSeason(upcoming.season);
                        setSeasonYear(upcoming.year);
                      }}
                      className={`gem-btn gem-btn-sm h-9 px-3 text-xs ${
                        isViewingUpcoming ? "gem-btn-beryl" : ""
                      }`}
                    >
                      Upcoming
                    </button>
                    <button
                      type="button"
                      data-testid="my-season-lineup-toggle"
                      aria-pressed={mySeasonLineupOnly}
                      title="Show only seasonal titles already on your list"
                      onClick={() => {
                        setMySeasonLineupOnly((prev) => {
                          const next = !prev;
                          if (next && hideAlreadyOnList) {
                            setHideAlreadyOnList(false);
                          }
                          return next;
                        });
                      }}
                      className={`gem-btn gem-btn-sm h-9 gap-1.5 px-3 text-xs ${
                        mySeasonLineupOnly ? "gem-btn-emerald" : ""
                      }`}
                    >
                      <span>My Season Lineup</span>
                      {seasonItems.length > 0 && (
                        <span className="font-mono text-[11px] tabular-nums opacity-85">
                          ({mySeasonLineupCount})
                        </span>
                      )}
                    </button>
                  </div>
                );
              })()}
            </div>

            <button
              type="button"
              onClick={() => void loadSeason()}
              disabled={isLoadingSeason}
              className="gem-btn h-9 gap-2 px-3.5 text-xs"
            >
              <RefreshCw
                strokeWidth={1.5}
                className={`h-4 w-4 text-[#9BB0BE] ${isLoadingSeason ? "animate-spin" : ""}`}
              />
              <span>Refresh</span>
            </button>
          </div>

          {seasonError ? (
            <div className="mineral-panel mineral-panel-garnet flex items-center justify-between px-4 py-3 text-sm text-[#EDF4F7]">
              <span>Failed to fetch seasonal anime: {seasonError}</span>
              <button
                type="button"
                onClick={() => void loadSeason()}
                className="gem-btn gem-btn-garnet gem-btn-sm h-8 px-3 text-xs"
              >
                Retry
              </button>
            </div>
          ) : isLoadingSeason ? (
            <SkeletonGrid />
          ) : seasonItems.length === 0 ? (
            <div className="mineral-panel flex flex-col items-start p-8">
              <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
                No seasonal releases found
              </h2>
              <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
                Pick another season or year to explore releases
              </p>
            </div>
          ) : (
            <>
              {visibleSeasonItems.length === 0 ? (
                mySeasonLineupOnly ? (
                  <div className="mineral-panel flex flex-col items-start p-8">
                    <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
                      None of the shows on this page are in your lineup
                    </h2>
                    <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
                      Turn off &ldquo;My Season Lineup&rdquo; or check another page to browse the full seasonal chart
                    </p>
                    <button
                      type="button"
                      onClick={() => setMySeasonLineupOnly(false)}
                      className="gem-btn mt-4 h-8 px-3 text-xs"
                    >
                      Show full season
                    </button>
                  </div>
                ) : (
                  <div className="mineral-panel flex flex-col items-start p-8">
                    <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
                      All titles on this page are already in your list
                    </h2>
                    <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
                      Turn off &ldquo;Hide on list&rdquo; or continue to the next page to see more titles
                    </p>
                    <button
                      type="button"
                      onClick={() => setHideAlreadyOnList(false)}
                      className="gem-btn mt-4 h-8 px-3 text-xs"
                    >
                      Show tracked titles
                    </button>
                  </div>
                )
              ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-4 sm:gap-5">
                  {visibleSeasonItems.map((item) => (
                    <CatalogAnimeCard
                      key={`${item.service}:${item.serviceId}`}
                      item={item}
                    />
                  ))}
                </div>
              )}
              <PaginationBar
                page={seasonPage}
                meta={seasonPageMeta}
                isLoading={isLoadingSeason}
                onPageChange={setSeasonPage}
                label="Seasonal anime pagination"
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}
