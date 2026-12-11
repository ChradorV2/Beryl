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
          className="overflow-hidden rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B]"
        >
          <div className="aspect-[2/3] w-full bg-[#1F1F22]" />
          <div className="space-y-2 p-3">
            <div className="h-4 w-3/4 rounded bg-[#232325]" />
            <div className="h-3 w-1/2 rounded bg-[#232325]" />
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

  // --- Anime Search & Filters state ---
  const [keywordDraft, setKeywordDraft] = useState("");
  const [committedKeyword, setCommittedKeyword] = useState("");
  const [selectedGenres, setSelectedGenres] = useState<string[]>([]);
  const [formatFilter, setFormatFilter] = useState<string>("");
  const [seasonFilter, setSeasonFilter] = useState<string>("");
  const [yearFilter, setYearFilter] = useState<string>("");
  const [airingStatusFilter, setAiringStatusFilter] = useState<string>("");
  const [sortFilter, setSortFilter] = useState<string>("popularity");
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
  const [topCategory, setTopCategory] = useState<TopAnimeCategory>("topRated");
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
  const [mangaKeywordDraft, setMangaKeywordDraft] = useState("");
  const [mangaCommittedKeyword, setMangaCommittedKeyword] = useState("");
  const [mangaSelectedGenres, setMangaSelectedGenres] = useState<string[]>([]);
  const [mangaFormatFilter, setMangaFormatFilter] = useState<string>("");
  const [mangaPubStatusFilter, setMangaPubStatusFilter] = useState<string>("");
  const [mangaSortFilter, setMangaSortFilter] = useState<string>("popularity");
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
  const [topMangaCategory, setTopMangaCategory] = useState<TopMangaCategory>("topRated");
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
  const [season, setSeason] = useState<SeasonName>(defaultSeason.season);
  const [seasonYear, setSeasonYear] = useState<number>(defaultSeason.year);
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
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#EDEDED]/[0.08] pb-4">
        <div>
          <h1 className="text-2xl font-medium leading-tight text-[#EDEDED]">Discover</h1>
          <p className="mt-1 text-sm text-[#A1A1A6]">
            Filter anime and manga releases, browse top rankings, and explore seasonal charts
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Discover sections"
          className="flex flex-wrap items-center gap-1 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-1"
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
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors duration-150 ${
                  active
                    ? "bg-[#232325] text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                    : "text-[#A1A1A6] hover:text-[#EDEDED]"
                }`}
              >
                <Icon
                  strokeWidth={1.5}
                  className={`h-3.5 w-3.5 ${active ? "text-[#5CC2D6]" : "text-[#85858B]"}`}
                />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {subTab === "search" && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-4 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-4">
            <form
              onSubmit={handleSearchSubmit}
              className="flex flex-wrap items-center gap-2"
            >
              <div className="relative min-w-[220px] flex-1">
                <Search
                  strokeWidth={1.5}
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#85858B]"
                />
                <input
                  type="search"
                  value={keywordDraft}
                  onChange={(e) => setKeywordDraft(e.target.value)}
                  placeholder="Search anime by title (e.g. Frieren, Steins;Gate, Vinland Saga)"
                  aria-label="Search anime catalog"
                  className="h-9 w-full rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] pr-3 pl-9 text-sm text-[#EDEDED] placeholder:text-[#85858B] focus:border-[#38A3B8]/70 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-4 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform] duration-150 hover:bg-[#38A3B8]/26 active:scale-[0.98]"
              >
                <Search strokeWidth={1.5} className="h-4 w-4" />
                <span>Search</span>
              </button>

              {hasActiveSearchFilters && (
                <button
                  type="button"
                  onClick={resetSearchFilters}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-3 text-xs font-medium text-[#A1A1A6] transition-colors duration-150 hover:bg-[#2B2B2E] hover:text-[#EDEDED]"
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
                className="rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] px-3 py-2 text-xs font-medium text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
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
                className="rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] px-3 py-2 text-xs font-medium text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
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
                className="rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] px-3 py-2 font-mono text-xs font-medium tabular-nums text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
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
                className="rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] px-3 py-2 text-xs font-medium text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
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
                className="rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] px-3 py-2 text-xs font-medium text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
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
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
                      active
                        ? "border-[#38A3B8]/40 bg-[#38A3B8]/16 text-[#5CC2D6]"
                        : "border-[#EDEDED]/[0.08] bg-[#141415] text-[#A1A1A6] hover:border-[#EDEDED]/[0.16] hover:text-[#EDEDED]"
                    }`}
                  >
                    {genre}
                  </button>
                );
              })}
            </div>
          </div>

          {searchError ? (
            <div className="flex items-center justify-between rounded-xl border border-[#E5484D]/30 bg-[#E5484D]/10 px-4 py-3 text-sm text-[#EDEDED]">
              <span>Catalog search failed: {searchError}</span>
              <button
                type="button"
                onClick={() => void runDiscoverSearch()}
                className="h-8 rounded-lg border border-[#E5484D]/40 px-3 text-xs font-medium text-[#E5484D] hover:bg-[#E5484D]/15"
              >
                Retry
              </button>
            </div>
          ) : isSearching ? (
            <SkeletonGrid />
          ) : searchResults.length === 0 ? (
            <div className="flex flex-col items-start rounded-2xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-8">
              <h2 className="text-base font-medium text-[#EDEDED]">No matching titles</h2>
              <p className="mt-1 max-w-md text-sm text-[#A1A1A6]">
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
              className="flex flex-wrap items-center gap-1 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-1"
            >
              {TOP_ANIME_CATEGORIES.map((cat) => {
                const active = topCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTopCategory(cat.id)}
                    className={`h-8 rounded-lg px-3 text-xs font-medium transition-colors duration-150 ${
                      active
                        ? "bg-[#232325] text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                        : "text-[#A1A1A6] hover:text-[#EDEDED]"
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
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#232325] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw
                strokeWidth={1.5}
                className={`h-4 w-4 text-[#A1A1A6] ${isLoadingTop ? "animate-spin" : ""}`}
              />
              <span>Refresh</span>
            </button>
          </div>

          {topError ? (
            <div className="flex items-center justify-between rounded-xl border border-[#E5484D]/30 bg-[#E5484D]/10 px-4 py-3 text-sm text-[#EDEDED]">
              <span>Failed to load top anime: {topError}</span>
              <button
                type="button"
                onClick={() => void loadTopAnime()}
                className="h-8 rounded-lg border border-[#E5484D]/40 px-3 text-xs font-medium text-[#E5484D] hover:bg-[#E5484D]/15"
              >
                Retry
              </button>
            </div>
          ) : isLoadingTop ? (
            <SkeletonGrid />
          ) : topItems.length === 0 ? (
            <div className="flex flex-col items-start rounded-2xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-8">
              <h2 className="text-base font-medium text-[#EDEDED]">No rankings available</h2>
              <p className="mt-1 max-w-md text-sm text-[#A1A1A6]">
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
          <div className="flex flex-col gap-4 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-4">
            <form
              onSubmit={handleMangaSearchSubmit}
              className="flex flex-wrap items-center gap-2"
            >
              <div className="relative min-w-[220px] flex-1">
                <Search
                  strokeWidth={1.5}
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#85858B]"
                />
                <input
                  type="search"
                  value={mangaKeywordDraft}
                  onChange={(e) => setMangaKeywordDraft(e.target.value)}
                  placeholder="Search manga by title (e.g. Berserk, Vagabond, Frieren)"
                  aria-label="Search manga catalog"
                  className="h-9 w-full rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] pr-3 pl-9 text-sm text-[#EDEDED] placeholder:text-[#85858B] focus:border-[#38A3B8]/70 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-4 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform] duration-150 hover:bg-[#38A3B8]/26 active:scale-[0.98]"
              >
                <Search strokeWidth={1.5} className="h-4 w-4" />
                <span>Search Manga</span>
              </button>

              {hasActiveMangaFilters && (
                <button
                  type="button"
                  onClick={resetMangaSearchFilters}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-3 text-xs font-medium text-[#A1A1A6] transition-colors duration-150 hover:bg-[#2B2B2E] hover:text-[#EDEDED]"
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
                className="rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] px-3 py-2 text-xs font-medium text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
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
                className="rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] px-3 py-2 text-xs font-medium text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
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
                className="rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] px-3 py-2 text-xs font-medium text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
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
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
                      active
                        ? "border-[#38A3B8]/40 bg-[#38A3B8]/16 text-[#5CC2D6]"
                        : "border-[#EDEDED]/[0.08] bg-[#141415] text-[#A1A1A6] hover:border-[#EDEDED]/[0.16] hover:text-[#EDEDED]"
                    }`}
                  >
                    {genre}
                  </button>
                );
              })}
            </div>
          </div>

          {mangaSearchError ? (
            <div className="flex items-center justify-between rounded-xl border border-[#E5484D]/30 bg-[#E5484D]/10 px-4 py-3 text-sm text-[#EDEDED]">
              <span>Manga search failed: {mangaSearchError}</span>
              <button
                type="button"
                onClick={() => void runMangaDiscoverSearch()}
                className="h-8 rounded-lg border border-[#E5484D]/40 px-3 text-xs font-medium text-[#E5484D] hover:bg-[#E5484D]/15"
              >
                Retry
              </button>
            </div>
          ) : isSearchingManga ? (
            <SkeletonGrid />
          ) : mangaSearchResults.length === 0 ? (
            <div className="flex flex-col items-start rounded-2xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-8">
              <h2 className="text-base font-medium text-[#EDEDED]">No matching manga</h2>
              <p className="mt-1 max-w-md text-sm text-[#A1A1A6]">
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
              className="flex flex-wrap items-center gap-1 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-1"
            >
              {TOP_MANGA_CATEGORIES.map((cat) => {
                const active = topMangaCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTopMangaCategory(cat.id)}
                    className={`h-8 rounded-lg px-3 text-xs font-medium transition-colors duration-150 ${
                      active
                        ? "bg-[#232325] text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                        : "text-[#A1A1A6] hover:text-[#EDEDED]"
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
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#232325] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw
                strokeWidth={1.5}
                className={`h-4 w-4 text-[#A1A1A6] ${isLoadingTopManga ? "animate-spin" : ""}`}
              />
              <span>Refresh</span>
            </button>
          </div>

          {topMangaError ? (
            <div className="flex items-center justify-between rounded-xl border border-[#E5484D]/30 bg-[#E5484D]/10 px-4 py-3 text-sm text-[#EDEDED]">
              <span>Failed to load top manga: {topMangaError}</span>
              <button
                type="button"
                onClick={() => void loadTopManga()}
                className="h-8 rounded-lg border border-[#E5484D]/40 px-3 text-xs font-medium text-[#E5484D] hover:bg-[#E5484D]/15"
              >
                Retry
              </button>
            </div>
          ) : isLoadingTopManga ? (
            <SkeletonGrid />
          ) : topMangaItems.length === 0 ? (
            <div className="flex flex-col items-start rounded-2xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-8">
              <h2 className="text-base font-medium text-[#EDEDED]">No manga rankings available</h2>
              <p className="mt-1 max-w-md text-sm text-[#A1A1A6]">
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
                className="flex items-center gap-1 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-1"
              >
                {SEASONS.map((opt) => {
                  const active = season === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSeason(opt.id)}
                      className={`h-8 rounded-lg px-3 text-xs font-medium transition-colors duration-150 ${
                        active
                          ? "bg-[#232325] text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                          : "text-[#A1A1A6] hover:text-[#EDEDED]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Previous year"
                  title="Previous year"
                  disabled={seasonYear <= yearOptions[yearOptions.length - 1]}
                  onClick={() =>
                    setSeasonYear((y) => Math.max(yearOptions[yearOptions.length - 1], y - 1))
                  }
                  className="inline-flex h-9 w-8 items-center justify-center rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] text-[#A1A1A6] transition-colors duration-150 hover:bg-[#232325] hover:text-[#EDEDED] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft strokeWidth={1.5} className="h-4 w-4" />
                </button>
                <label className="flex items-center text-xs text-[#85858B]">
                  <span className="sr-only">Season year</span>
                  <select
                    aria-label="Season year"
                    value={seasonYear}
                    onChange={(e) => setSeasonYear(Number(e.target.value))}
                    className="h-9 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 font-mono text-xs font-medium tabular-nums text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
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
                  className="inline-flex h-9 w-8 items-center justify-center rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] text-[#A1A1A6] transition-colors duration-150 hover:bg-[#232325] hover:text-[#EDEDED] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronRight strokeWidth={1.5} className="h-4 w-4" />
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void loadSeason()}
              disabled={isLoadingSeason}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#232325] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw
                strokeWidth={1.5}
                className={`h-4 w-4 text-[#A1A1A6] ${isLoadingSeason ? "animate-spin" : ""}`}
              />
              <span>Refresh</span>
            </button>
          </div>

          {seasonError ? (
            <div className="flex items-center justify-between rounded-xl border border-[#E5484D]/30 bg-[#E5484D]/10 px-4 py-3 text-sm text-[#EDEDED]">
              <span>Failed to fetch seasonal anime: {seasonError}</span>
              <button
                type="button"
                onClick={() => void loadSeason()}
                className="h-8 rounded-lg border border-[#E5484D]/40 px-3 text-xs font-medium text-[#E5484D] hover:bg-[#E5484D]/15"
              >
                Retry
              </button>
            </div>
          ) : isLoadingSeason ? (
            <SkeletonGrid />
          ) : seasonItems.length === 0 ? (
            <div className="flex flex-col items-start rounded-2xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-8">
              <h2 className="text-base font-medium text-[#EDEDED]">
                No seasonal releases found
              </h2>
              <p className="mt-1 max-w-md text-sm text-[#A1A1A6]">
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
