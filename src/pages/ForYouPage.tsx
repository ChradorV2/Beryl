import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, RefreshCw, Settings, Sparkles, Tv } from "lucide-react";
import { CatalogAnimeCard } from "../components/CatalogAnimeCard";
import { CatalogMangaCard } from "../components/CatalogMangaCard";
import { readTabState, usePersistTabState } from "../lib/tabStateCache";
import { tauriApi } from "../lib/tauri";
import type { AnimeEntry, MangaEntry, RecommendedAnime, RecommendedManga } from "../lib/types";
import { useAppStore } from "../store/appStore";

type ForYouMediaTab = "anime" | "manga";

function isPreviewInvokeError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes("invoke");
}

function buildWhyRecommendedLabel(
  itemGenres: string[],
  reasons: string[],
  mode: "forYou" | "similar",
  seeds: Array<Pick<AnimeEntry | MangaEntry, "id" | "title" | "score" | "genres">>,
  selectedSeedId: number | null,
): string | null {
  if (mode === "similar") {
    const seed = seeds.find((s) => s.id === selectedSeedId);
    if (seed) {
      return `Because of ${seed.title}`;
    }
  }

  const targetGenres = new Set(itemGenres.map((g) => g.trim().toLowerCase()).filter(Boolean));
  if (targetGenres.size > 0 && seeds.length > 0) {
    let bestSeed: { title: string; score: number; overlap: number; sharedGenre: string | null } | null =
      null;
    for (const seed of seeds) {
      let overlap = 0;
      let sharedGenre: string | null = null;
      for (const g of seed.genres) {
        if (targetGenres.has(g.trim().toLowerCase())) {
          overlap += 1;
          if (!sharedGenre) sharedGenre = g;
        }
      }
      if (overlap === 0) continue;
      const rank = overlap * 2 + seed.score / 5;
      const bestRank = bestSeed ? bestSeed.overlap * 2 + bestSeed.score / 5 : -1;
      if (rank > bestRank) {
        bestSeed = { title: seed.title, score: seed.score, overlap, sharedGenre };
      }
    }
    if (bestSeed) {
      return bestSeed.sharedGenre
        ? `Because you liked ${bestSeed.title} · ${bestSeed.sharedGenre}`
        : `Because you liked ${bestSeed.title}`;
    }
  }

  if (reasons.length > 0) {
    return `Matches ${reasons[0]}`;
  }
  if (itemGenres.length > 0) {
    return `Matches ${itemGenres[0]}`;
  }
  return null;
}

function SkeletonGrid() {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-4 sm:gap-5">
      {Array.from({ length: 6 }, (_, idx) => (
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

export function ForYouPage() {
  const animeList = useAppStore((s) => s.animeList);
  const mangaList = useAppStore((s) => s.mangaList);
  const activeService = useAppStore((s) => s.settings?.activeService ?? "myAnimeList");
  const setActiveTab = useAppStore((s) => s.setActiveTab);

  const cached = useMemo(
    () =>
      readTabState<{
        mediaTab: ForYouMediaTab;
        animeMode: "forYou" | "similar";
        animeSeedId: number | null;
        mangaMode: "forYou" | "similar";
        mangaSeedId: number | null;
      }>("forYou"),
    [],
  );

  const [mediaTab, setMediaTab] = useState<ForYouMediaTab>(cached?.mediaTab ?? "anime");

  // --- Anime Recommendations state ---
  const [animeMode, setAnimeMode] = useState<"forYou" | "similar">(cached?.animeMode ?? "forYou");
  const sortedAnimeSeeds = useMemo(
    () =>
      [...animeList].sort(
        (a, b) => b.score - a.score || a.title.localeCompare(b.title),
      ),
    [animeList],
  );
  const [animeSeedId, setAnimeSeedId] = useState<number | null>(cached?.animeSeedId ?? null);
  const effectiveAnimeSeedId = useMemo(() => {
    if (
      animeSeedId !== null &&
      sortedAnimeSeeds.some((entry) => entry.id === animeSeedId)
    ) {
      return animeSeedId;
    }
    return sortedAnimeSeeds[0]?.id ?? null;
  }, [animeSeedId, sortedAnimeSeeds]);

  const [animeRecs, setAnimeRecs] = useState<RecommendedAnime[]>([]);
  const [isLoadingAnime, setIsLoadingAnime] = useState(false);
  const [animeError, setAnimeError] = useState<string | null>(null);
  const animeSeqRef = useRef(0);

  const loadAnimeRecs = useCallback(async () => {
    if (sortedAnimeSeeds.length === 0) {
      setAnimeRecs([]);
      setAnimeError(null);
      setIsLoadingAnime(false);
      return;
    }
    if (animeMode === "similar" && effectiveAnimeSeedId === null) {
      setAnimeRecs([]);
      return;
    }

    const seq = ++animeSeqRef.current;
    setIsLoadingAnime(true);
    setAnimeError(null);
    try {
      const results =
        animeMode === "forYou"
          ? await tauriApi.getRecommendationsForUser(18)
          : await tauriApi.getSimilarAnime(effectiveAnimeSeedId!, 18);
      if (seq !== animeSeqRef.current) return;
      setAnimeRecs(results);
    } catch (err) {
      if (seq !== animeSeqRef.current) return;
      if (isPreviewInvokeError(err)) {
        setAnimeRecs([]);
      } else {
        setAnimeError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (seq === animeSeqRef.current) {
        setIsLoadingAnime(false);
      }
    }
  }, [animeMode, effectiveAnimeSeedId, sortedAnimeSeeds.length]);

  useEffect(() => {
    if (mediaTab !== "anime") return;
    void loadAnimeRecs();
  }, [mediaTab, loadAnimeRecs, activeService]);

  // --- Manga Recommendations state ---
  const [mangaMode, setMangaMode] = useState<"forYou" | "similar">(cached?.mangaMode ?? "forYou");
  const sortedMangaSeeds = useMemo(
    () =>
      [...mangaList].sort(
        (a, b) => b.score - a.score || a.title.localeCompare(b.title),
      ),
    [mangaList],
  );
  const [mangaSeedId, setMangaSeedId] = useState<number | null>(cached?.mangaSeedId ?? null);

  const tabSnapshot = useMemo(
    () => ({ mediaTab, animeMode, animeSeedId, mangaMode, mangaSeedId }),
    [mediaTab, animeMode, animeSeedId, mangaMode, mangaSeedId],
  );
  usePersistTabState("forYou", tabSnapshot);
  const effectiveMangaSeedId = useMemo(() => {
    if (
      mangaSeedId !== null &&
      sortedMangaSeeds.some((entry) => entry.id === mangaSeedId)
    ) {
      return mangaSeedId;
    }
    return sortedMangaSeeds[0]?.id ?? null;
  }, [mangaSeedId, sortedMangaSeeds]);

  const [mangaRecs, setMangaRecs] = useState<RecommendedManga[]>([]);
  const [isLoadingManga, setIsLoadingManga] = useState(false);
  const [mangaError, setMangaError] = useState<string | null>(null);
  const mangaSeqRef = useRef(0);

  const loadMangaRecs = useCallback(async () => {
    if (sortedMangaSeeds.length === 0) {
      setMangaRecs([]);
      setMangaError(null);
      setIsLoadingManga(false);
      return;
    }
    if (mangaMode === "similar" && effectiveMangaSeedId === null) {
      setMangaRecs([]);
      return;
    }

    const seq = ++mangaSeqRef.current;
    setIsLoadingManga(true);
    setMangaError(null);
    try {
      const results =
        mangaMode === "forYou"
          ? await tauriApi.getMangaRecommendationsForUser(18)
          : await tauriApi.getSimilarManga(effectiveMangaSeedId!, 18);
      if (seq !== mangaSeqRef.current) return;
      setMangaRecs(results);
    } catch (err) {
      if (seq !== mangaSeqRef.current) return;
      if (isPreviewInvokeError(err)) {
        setMangaRecs([]);
      } else {
        setMangaError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (seq === mangaSeqRef.current) {
        setIsLoadingManga(false);
      }
    }
  }, [mangaMode, effectiveMangaSeedId, sortedMangaSeeds.length]);

  useEffect(() => {
    if (mediaTab !== "manga") return;
    void loadMangaRecs();
  }, [mediaTab, loadMangaRecs, activeService]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#76C6D8]/[0.12] pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles strokeWidth={1.5} className="h-5 w-5 text-[#67D0E4]" />
            <h1 className="font-display text-2xl font-semibold tracking-[-0.01em] leading-tight text-[#EDF4F7]">For You</h1>
          </div>
          <p className="mt-1 text-sm text-[#9BB0BE]">
            Local content-based recommendations matched by weighted theme tags, genres, and
            synopsis similarity
          </p>
        </div>

        <div
          role="tablist"
          aria-label="For You media type"
          className="mineral-well flex items-center gap-1 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mediaTab === "anime"}
            onClick={() => setMediaTab("anime")}
            className={`h-8 gap-1.5 px-3 text-xs transition-colors duration-150 ${
              mediaTab === "anime"
                ? "gem-btn gem-btn-beryl gem-btn-sm"
                : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:bg-[#142029] hover:text-[#EDF4F7]"
            }`}
          >
            <Tv
              strokeWidth={1.5}
              className={`h-3.5 w-3.5 ${mediaTab === "anime" ? "text-[#9CEBF9]" : "text-[#758D9D]"}`}
            />
            <span>Anime</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={mediaTab === "manga"}
            onClick={() => setMediaTab("manga")}
            className={`h-8 gap-1.5 px-3 text-xs transition-colors duration-150 ${
              mediaTab === "manga"
                ? "gem-btn gem-btn-beryl gem-btn-sm"
                : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:bg-[#142029] hover:text-[#EDF4F7]"
            }`}
          >
            <BookOpen
              strokeWidth={1.5}
              className={`h-3.5 w-3.5 ${mediaTab === "manga" ? "text-[#9CEBF9]" : "text-[#758D9D]"}`}
            />
            <span>Manga</span>
          </button>
        </div>
      </div>

      {mediaTab === "anime" && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Anime recommendation mode"
                className="mineral-well flex items-center gap-1 p-1"
              >
                <button
                  type="button"
                  aria-pressed={animeMode === "forYou"}
                  onClick={() => setAnimeMode("forYou")}
                  className={`h-8 px-3 text-xs transition-colors duration-150 ${
                    animeMode === "forYou"
                      ? "gem-btn gem-btn-beryl gem-btn-sm"
                      : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:text-[#EDF4F7]"
                  }`}
                >
                  For You
                </button>
                <button
                  type="button"
                  aria-pressed={animeMode === "similar"}
                  onClick={() => setAnimeMode("similar")}
                  className={`h-8 px-3 text-xs transition-colors duration-150 ${
                    animeMode === "similar"
                      ? "gem-btn gem-btn-beryl gem-btn-sm"
                      : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:text-[#EDF4F7]"
                  }`}
                >
                  Similar to...
                </button>
              </div>

              {animeMode === "similar" && sortedAnimeSeeds.length > 0 && (
                <select
                  aria-label="Reference anime"
                  value={effectiveAnimeSeedId !== null ? String(effectiveAnimeSeedId) : ""}
                  onChange={(e) => setAnimeSeedId(Number(e.target.value))}
                  className="mineral-input h-9 max-w-xs px-3 text-xs font-medium"
                >
                  {sortedAnimeSeeds.map((entry) => (
                    <option key={entry.id} value={String(entry.id)}>
                      {entry.title}
                      {entry.score > 0 ? ` (${entry.score.toFixed(1)})` : ""}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <button
              type="button"
              onClick={() => void loadAnimeRecs()}
              disabled={isLoadingAnime || sortedAnimeSeeds.length === 0}
              className="gem-btn h-9 gap-2 px-3.5 text-xs"
            >
              <RefreshCw
                strokeWidth={1.5}
                className={`h-4 w-4 text-[#9BB0BE] ${isLoadingAnime ? "animate-spin" : ""}`}
              />
              <span>Refresh</span>
            </button>
          </div>

          {sortedAnimeSeeds.length === 0 ? (
            <div className="mineral-panel flex flex-col items-start p-8">
              <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
                Build your anime library to unlock For You picks
              </h2>
              <p className="mt-1 max-w-lg text-sm text-[#9BB0BE]">
                Sync or import your MyAnimeList in Settings, or add favorites from Discover so we
                can match themes and synopses to your taste.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab("settings")}
                className="gem-btn gem-btn-beryl mt-4 h-9 gap-2 px-4 text-xs"
              >
                <Settings strokeWidth={1.5} className="h-4 w-4" />
                Open Settings
              </button>
            </div>
          ) : animeError ? (
            <div className="mineral-panel mineral-panel-garnet flex items-center justify-between px-4 py-3 text-sm text-[#EDF4F7]">
              <span>Failed to compute anime recommendations: {animeError}</span>
              <button
                type="button"
                onClick={() => void loadAnimeRecs()}
                className="gem-btn gem-btn-garnet gem-btn-sm h-8 px-3 text-xs"
              >
                Retry
              </button>
            </div>
          ) : isLoadingAnime ? (
            <SkeletonGrid />
          ) : animeRecs.length === 0 ? (
            <div className="mineral-panel flex flex-col items-start p-8">
              <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
                No new anime recommendations found
              </h2>
              <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
                Rate more shows in your library or pick another reference title
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-4 sm:gap-5">
              {animeRecs.map((rec) => (
                <CatalogAnimeCard
                  key={`${rec.anime.service}:${rec.anime.serviceId}`}
                  item={rec.anime}
                  recommendation={{
                    matchPercent: rec.matchPercent,
                    reasons: rec.reasons,
                    whyLabel: buildWhyRecommendedLabel(
                      rec.anime.genres,
                      rec.reasons,
                      animeMode,
                      sortedAnimeSeeds,
                      effectiveAnimeSeedId,
                    ),
                  }}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {mediaTab === "manga" && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Manga recommendation mode"
                className="mineral-well flex items-center gap-1 p-1"
              >
                <button
                  type="button"
                  aria-pressed={mangaMode === "forYou"}
                  onClick={() => setMangaMode("forYou")}
                  className={`h-8 px-3 text-xs transition-colors duration-150 ${
                    mangaMode === "forYou"
                      ? "gem-btn gem-btn-beryl gem-btn-sm"
                      : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:text-[#EDF4F7]"
                  }`}
                >
                  For You
                </button>
                <button
                  type="button"
                  aria-pressed={mangaMode === "similar"}
                  onClick={() => setMangaMode("similar")}
                  className={`h-8 px-3 text-xs transition-colors duration-150 ${
                    mangaMode === "similar"
                      ? "gem-btn gem-btn-beryl gem-btn-sm"
                      : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:text-[#EDF4F7]"
                  }`}
                >
                  Similar to...
                </button>
              </div>

              {mangaMode === "similar" && sortedMangaSeeds.length > 0 && (
                <select
                  aria-label="Reference manga"
                  value={effectiveMangaSeedId !== null ? String(effectiveMangaSeedId) : ""}
                  onChange={(e) => setMangaSeedId(Number(e.target.value))}
                  className="mineral-input h-9 max-w-xs px-3 text-xs font-medium"
                >
                  {sortedMangaSeeds.map((entry) => (
                    <option key={entry.id} value={String(entry.id)}>
                      {entry.title}
                      {entry.score > 0 ? ` (${entry.score.toFixed(1)})` : ""}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <button
              type="button"
              onClick={() => void loadMangaRecs()}
              disabled={isLoadingManga || sortedMangaSeeds.length === 0}
              className="gem-btn h-9 gap-2 px-3.5 text-xs"
            >
              <RefreshCw
                strokeWidth={1.5}
                className={`h-4 w-4 text-[#9BB0BE] ${isLoadingManga ? "animate-spin" : ""}`}
              />
              <span>Refresh</span>
            </button>
          </div>

          {sortedMangaSeeds.length === 0 ? (
            <div className="mineral-panel flex flex-col items-start p-8">
              <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
                Build your manga library to unlock For You picks
              </h2>
              <p className="mt-1 max-w-lg text-sm text-[#9BB0BE]">
                Sync or import your MyAnimeList manga list in Settings, or add favorites from
                Discover to get content-based manga recommendations.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab("settings")}
                className="gem-btn gem-btn-beryl mt-4 h-9 gap-2 px-4 text-xs"
              >
                <Settings strokeWidth={1.5} className="h-4 w-4" />
                Open Settings
              </button>
            </div>
          ) : mangaError ? (
            <div className="mineral-panel mineral-panel-garnet flex items-center justify-between px-4 py-3 text-sm text-[#EDF4F7]">
              <span>Failed to compute manga recommendations: {mangaError}</span>
              <button
                type="button"
                onClick={() => void loadMangaRecs()}
                className="gem-btn gem-btn-garnet gem-btn-sm h-8 px-3 text-xs"
              >
                Retry
              </button>
            </div>
          ) : isLoadingManga ? (
            <SkeletonGrid />
          ) : mangaRecs.length === 0 ? (
            <div className="mineral-panel flex flex-col items-start p-8">
              <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
                No new manga recommendations found
              </h2>
              <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
                Rate more manga in your library or pick another reference title
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-4 sm:gap-5">
              {mangaRecs.map((rec) => (
                <CatalogMangaCard
                  key={`${rec.manga.service}:${rec.manga.serviceId}`}
                  item={rec.manga}
                  recommendation={{
                    matchPercent: rec.matchPercent,
                    reasons: rec.reasons,
                    whyLabel: buildWhyRecommendedLabel(
                      rec.manga.genres,
                      rec.reasons,
                      mangaMode,
                      sortedMangaSeeds,
                      effectiveMangaSeedId,
                    ),
                  }}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
