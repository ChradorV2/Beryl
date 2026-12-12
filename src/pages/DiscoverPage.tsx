import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  RotateCcw,
  Search,
  Trophy,
} from "lucide-react";
import { CatalogAnimeCard } from "../components/CatalogAnimeCard";
import { CatalogMangaCard } from "../components/CatalogMangaCard";
import { readTabState, usePersistTabState } from "../lib/tabStateCache";
import { tauriApi } from "../lib/tauri";
import type {
  AiringStatus,
  CatalogAnime,
  CatalogManga,
  DiscoverSubTab,
  PublishingStatus,
  TopAnimeCategory,
  TopMangaCategory,
} from "../lib/types";
import { useAppStore } from "../store/appStore";

type SeasonName = "winter" | "spring" | "summer" | "fall";

const SUB_TABS: Array<{
  id: DiscoverSubTab;
  label: string;
  icon: typeof Search;
}> = [
  { id: "search", label: "Search & Filters", icon: Search },
  { id: "top", label: "Top Anime", icon: Trophy },
  { id: "mangaSearch", label: "Manga Search", icon: BookOpen },
  { id: "topManga", label: "Top Manga", icon: Trophy },
  { id: "seasons", label: "Seasons", icon: CalendarDays },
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

function getDefaultSeasonAndYear(): { season: SeasonName; year: number } {
  const now = new Date();
  const month = now.getMonth();
  let season: SeasonName = "fall";
  if (month <= 2) season = "winter";
  else if (month <= 5) season = "spring";
  else if (month <= 8) season = "summer";
  return { season, year: now.getFullYear() };
}

function isPreviewInvokeError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes("invoke");
}

function SkeletonGrid({ count = 12 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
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
        seasonFilter: string;
        yearFilter: string;
        airingStatusFilter: string;
        sortFilter: string;
        topCategory: TopAnimeCategory;
        mangaKeywordDraft: string;
        mangaCommittedKeyword: string;
        mangaSelectedGenres: string[];
        mangaFormatFilter: string;
        mangaPubStatusFilter: string;
        mangaSortFilter: string;
        topMangaCategory: TopMangaCategory;
        season: SeasonName;
        seasonYear: number;
      }>("discover"),
    [],
  );

  // --- Anime Search & Filters state ---
  const [keywordDraft, setKeywordDraft] = useState(cached?.keywordDraft ?? "");
  const [committedKeyword, setCommittedKeyword] = useState(cached?.committedKeyword ?? "");
  const [selectedGenres, setSelectedGenres] = useState<string[]>(cached?.selectedGenres ?? []);
  const [formatFilter, setFormatFilter] = useState<string>(cached?.formatFilter ?? "");
  const [seasonFilter, setSeasonFilter] = useState<string>(cached?.seasonFilter ?? "");
  const [yearFilter, setYearFilter] = useState<string>(cached?.yearFilter ?? "");
  const [airingStatusFilter, setAiringStatusFilter] = useState<string>(
    cached?.airingStatusFilter ?? "",
  );
  const [sortFilter, setSortFilter] = useState<string>(cached?.sortFilter ?? "popularity");
  const [searchResults, setSearchResults] = useState<CatalogAnime[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchSeqRef = useRef(0);

  const hasActiveSearchFilters =
    committedKeyword.trim().length > 0 ||
    keywordDraft.trim().length > 0 ||
    selectedGenres.length > 0 ||
    formatFilter !== "" ||
    seasonFilter !== "" ||
    yearFilter !== "" ||
    airingStatusFilter !== "" ||
    sortFilter !== "popularity";

  const runDiscoverSearch = useCallback(async () => {
    const seq = ++searchSeqRef.current;
    setIsSearching(true);
    setSearchError(null);
    try {
      const results = await tauriApi.discoverCatalog({
        query: committedKeyword.trim() || null,
        genres: selectedGenres,
        format: formatFilter || null,
        season: seasonFilter || null,
        year: yearFilter ? Number(yearFilter) : null,
        airingStatus: (airingStatusFilter || null) as AiringStatus | null,
        sort: sortFilter || "popularity",
        page: 1,
      });
      if (seq !== searchSeqRef.current) return;
      setSearchResults(results);
    } catch (err) {
      if (seq !== searchSeqRef.current) return;
      if (isPreviewInvokeError(err)) {
        setSearchResults([]);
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
  ]);

  useEffect(() => {
    if (subTab !== "search") return;
    void runDiscoverSearch();
  }, [subTab, runDiscoverSearch, activeService]);

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = keywordDraft.trim();
    if (next === committedKeyword) {
      void runDiscoverSearch();
    } else {
      setCommittedKeyword(next);
    }
  };

  const toggleGenre = (genre: string) => {
    setSelectedGenres((prev) =>
      prev.includes(genre) ? prev.filter((g) => g !== genre) : [...prev, genre],
    );
  };

  const resetSearchFilters = () => {
    setKeywordDraft("");
    setCommittedKeyword("");
    setSelectedGenres([]);
    setFormatFilter("");
    setSeasonFilter("");
    setYearFilter("");
    setAiringStatusFilter("");
    setSortFilter("popularity");
  };

  // --- Top Anime state ---
  const [topCategory, setTopCategory] = useState<TopAnimeCategory>(
    cached?.topCategory ?? "topRated",
  );
  const [topItems, setTopItems] = useState<CatalogAnime[]>([]);
  const [isLoadingTop, setIsLoadingTop] = useState(false);
  const [topError, setTopError] = useState<string | null>(null);
  const topSeqRef = useRef(0);

  const loadTopAnime = useCallback(async () => {
    const seq = ++topSeqRef.current;
    setIsLoadingTop(true);
    setTopError(null);
    try {
      const results = await tauriApi.fetchTopAnime(topCategory);
      if (seq !== topSeqRef.current) return;
      setTopItems(results);
    } catch (err) {
      if (seq !== topSeqRef.current) return;
      if (isPreviewInvokeError(err)) {
        setTopItems([]);
      } else {
        setTopError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (seq === topSeqRef.current) {
        setIsLoadingTop(false);
      }
    }
  }, [topCategory]);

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
      const results = await tauriApi.discoverMangaCatalog({
        query: mangaCommittedKeyword.trim() || null,
        genres: mangaSelectedGenres,
        format: mangaFormatFilter || null,
        publishingStatus: (mangaPubStatusFilter || null) as PublishingStatus | null,
        sort: mangaSortFilter || "popularity",
        page: 1,
      });
      if (seq !== mangaSearchSeqRef.current) return;
      setMangaSearchResults(results);
    } catch (err) {
      if (seq !== mangaSearchSeqRef.current) return;
      if (isPreviewInvokeError(err)) {
        setMangaSearchResults([]);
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
  ]);

  useEffect(() => {
    if (subTab !== "mangaSearch") return;
    void runMangaDiscoverSearch();
  }, [subTab, runMangaDiscoverSearch, activeService]);

  const handleMangaSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = mangaKeywordDraft.trim();
    if (next === mangaCommittedKeyword) {
      void runMangaDiscoverSearch();
    } else {
      setMangaCommittedKeyword(next);
    }
  };

  const toggleMangaGenre = (genre: string) => {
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
  };

  // --- Top Manga state ---
  const [topMangaCategory, setTopMangaCategory] = useState<TopMangaCategory>(
    cached?.topMangaCategory ?? "topRated",
  );
  const [topMangaItems, setTopMangaItems] = useState<CatalogManga[]>([]);
  const [isLoadingTopManga, setIsLoadingTopManga] = useState(false);
  const [topMangaError, setTopMangaError] = useState<string | null>(null);
  const topMangaSeqRef = useRef(0);

  const loadTopManga = useCallback(async () => {
    const seq = ++topMangaSeqRef.current;
    setIsLoadingTopManga(true);
    setTopMangaError(null);
    try {
      const results = await tauriApi.fetchTopManga(topMangaCategory);
      if (seq !== topMangaSeqRef.current) return;
      setTopMangaItems(results);
    } catch (err) {
      if (seq !== topMangaSeqRef.current) return;
      if (isPreviewInvokeError(err)) {
        setTopMangaItems([]);
      } else {
        setTopMangaError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (seq === topMangaSeqRef.current) {
        setIsLoadingTopManga(false);
      }
    }
  }, [topMangaCategory]);

  useEffect(() => {
    if (subTab !== "topManga") return;
    void loadTopManga();
  }, [subTab, loadTopManga, activeService]);

  // --- Seasons state ---
  const defaultSeason = useMemo(() => getDefaultSeasonAndYear(), []);
  const [season, setSeason] = useState<SeasonName>(cached?.season ?? defaultSeason.season);
  const [seasonYear, setSeasonYear] = useState<number>(cached?.seasonYear ?? defaultSeason.year);

  const tabSnapshot = useMemo(
    () => ({
      keywordDraft,
      committedKeyword,
      selectedGenres,
      formatFilter,
      seasonFilter,
      yearFilter,
      airingStatusFilter,
      sortFilter,
      topCategory,
      mangaKeywordDraft,
      mangaCommittedKeyword,
      mangaSelectedGenres,
      mangaFormatFilter,
      mangaPubStatusFilter,
      mangaSortFilter,
      topMangaCategory,
      season,
      seasonYear,
    }),
    [
      keywordDraft,
      committedKeyword,
      selectedGenres,
      formatFilter,
      seasonFilter,
      yearFilter,
      airingStatusFilter,
      sortFilter,
      topCategory,
      mangaKeywordDraft,
      mangaCommittedKeyword,
      mangaSelectedGenres,
      mangaFormatFilter,
      mangaPubStatusFilter,
      mangaSortFilter,
      topMangaCategory,
      season,
      seasonYear,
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
      const results = await tauriApi.fetchSeason({ year: seasonYear, season });
      if (seq !== seasonSeqRef.current) return;
      setSeasonItems(results);
    } catch (err) {
      if (seq !== seasonSeqRef.current) return;
      if (isPreviewInvokeError(err)) {
        setSeasonItems([]);
      } else {
        setSeasonError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (seq === seasonSeqRef.current) {
        setIsLoadingSeason(false);
      }
    }
  }, [season, seasonYear]);

  useEffect(() => {
    if (subTab !== "seasons") return;
    void loadSeason();
  }, [subTab, loadSeason, activeService]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#76C6D8]/[0.12] pb-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-[-0.01em] leading-tight text-[#EDF4F7]">Discover</h1>
          <p className="mt-1 text-sm text-[#9BB0BE]">
            Filter anime and manga releases, browse top rankings, and explore seasonal charts
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Discover sections"
          className="mineral-well flex flex-wrap items-center gap-1 p-1"
        >
          {SUB_TABS.map((tab) => {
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
                onChange={(e) => setFormatFilter(e.target.value)}
                className="mineral-input h-9 px-3 text-xs font-medium"
              >
                <option value="">All formats</option>
                <option value="TV">TV</option>
                <option value="MOVIE">Movie</option>
                <option value="OVA">OVA</option>
                <option value="ONA">ONA</option>
              </select>

              <select
                aria-label="Season filter"
                value={seasonFilter}
                onChange={(e) => setSeasonFilter(e.target.value)}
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
                onChange={(e) => setYearFilter(e.target.value)}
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
                onChange={(e) => setAiringStatusFilter(e.target.value)}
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
                onChange={(e) => setSortFilter(e.target.value)}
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
            <div className="mineral-panel flex items-center justify-between border-[#E5484D]/35 bg-[#36161A] px-4 py-3 text-sm text-[#EDF4F7]">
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
            <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
              {searchResults.map((item) => (
                <CatalogAnimeCard
                  key={`${item.service}:${item.serviceId}`}
                  item={item}
                />
              ))}
            </div>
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
                    onClick={() => setTopCategory(cat.id)}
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
            <div className="mineral-panel flex items-center justify-between border-[#E5484D]/35 bg-[#36161A] px-4 py-3 text-sm text-[#EDF4F7]">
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
            <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
              {topItems.map((item, idx) => (
                <CatalogAnimeCard
                  key={`${item.service}:${item.serviceId}`}
                  item={item}
                  rank={idx + 1}
                />
              ))}
            </div>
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
                onChange={(e) => setMangaFormatFilter(e.target.value)}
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
                onChange={(e) => setMangaPubStatusFilter(e.target.value)}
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
                onChange={(e) => setMangaSortFilter(e.target.value)}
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
            <div className="mineral-panel flex items-center justify-between border-[#E5484D]/35 bg-[#36161A] px-4 py-3 text-sm text-[#EDF4F7]">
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
            <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
              {mangaSearchResults.map((item) => (
                <CatalogMangaCard
                  key={`${item.service}:${item.serviceId}`}
                  item={item}
                />
              ))}
            </div>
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
                    onClick={() => setTopMangaCategory(cat.id)}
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
            <div className="mineral-panel flex items-center justify-between border-[#E5484D]/35 bg-[#36161A] px-4 py-3 text-sm text-[#EDF4F7]">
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
            <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
              {topMangaItems.map((item, idx) => (
                <CatalogMangaCard
                  key={`${item.service}:${item.serviceId}`}
                  item={item}
                  rank={idx + 1}
                />
              ))}
            </div>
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
                      onClick={() => setSeason(opt.id)}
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

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label="Previous year"
                  title="Previous year"
                  disabled={seasonYear <= yearOptions[yearOptions.length - 1]}
                  onClick={() =>
                    setSeasonYear((y) => Math.max(yearOptions[yearOptions.length - 1], y - 1))
                  }
                  className="gem-btn gem-btn-sm h-9 w-8"
                >
                  <ChevronLeft strokeWidth={1.5} className="h-4 w-4" />
                </button>
                <label className="flex items-center text-xs text-[#758D9D]">
                  <span className="sr-only">Season year</span>
                  <select
                    aria-label="Season year"
                    value={seasonYear}
                    onChange={(e) => setSeasonYear(Number(e.target.value))}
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
                  aria-label="Next year"
                  title="Next year"
                  disabled={seasonYear >= yearOptions[0]}
                  onClick={() => setSeasonYear((y) => Math.min(yearOptions[0], y + 1))}
                  className="gem-btn gem-btn-sm h-9 w-8"
                >
                  <ChevronRight strokeWidth={1.5} className="h-4 w-4" />
                </button>
              </div>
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
            <div className="mineral-panel flex items-center justify-between border-[#E5484D]/35 bg-[#36161A] px-4 py-3 text-sm text-[#EDF4F7]">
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
            <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
              {seasonItems.map((item) => (
                <CatalogAnimeCard
                  key={`${item.service}:${item.serviceId}`}
                  item={item}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
