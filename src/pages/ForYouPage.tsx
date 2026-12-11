import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, RefreshCw, Settings, Sparkles, Tv } from "lucide-react";
import { CatalogAnimeCard } from "../components/CatalogAnimeCard";
import { CatalogMangaCard } from "../components/CatalogMangaCard";
import { tauriApi } from "../lib/tauri";
import type { RecommendedAnime, RecommendedManga } from "../lib/types";
import { useAppStore } from "../store/appStore";

type ForYouMediaTab = "anime" | "manga";

function isPreviewInvokeError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes("invoke");
}

function SkeletonGrid() {
  return (
    <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
      {Array.from({ length: 6 }, (_, idx) => (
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

export function ForYouPage() {
  const animeList = useAppStore((s) => s.animeList);
  const mangaList = useAppStore((s) => s.mangaList);
  const activeService = useAppStore((s) => s.settings?.activeService ?? "myAnimeList");
  const setActiveTab = useAppStore((s) => s.setActiveTab);

  const [mediaTab, setMediaTab] = useState<ForYouMediaTab>("anime");

  // --- Anime Recommendations state ---
  const [animeMode, setAnimeMode] = useState<"forYou" | "similar">("forYou");
  const sortedAnimeSeeds = useMemo(
    () =>
      [...animeList].sort(
        (a, b) => b.score - a.score || a.title.localeCompare(b.title),
      ),
    [animeList],
  );
  const [animeSeedId, setAnimeSeedId] = useState<number | null>(null);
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
  const [mangaMode, setMangaMode] = useState<"forYou" | "similar">("forYou");
  const sortedMangaSeeds = useMemo(
    () =>
      [...mangaList].sort(
        (a, b) => b.score - a.score || a.title.localeCompare(b.title),
      ),
    [mangaList],
  );
  const [mangaSeedId, setMangaSeedId] = useState<number | null>(null);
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
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#EDEDED]/[0.08] pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles strokeWidth={1.5} className="h-5 w-5 text-[#5CC2D6]" />
            <h1 className="text-2xl font-medium leading-tight text-[#EDEDED]">For You</h1>
          </div>
          <p className="mt-1 text-sm text-[#A1A1A6]">
            Local content-based recommendations matched by weighted theme tags, genres, and
            synopsis similarity
          </p>
        </div>

        <div
          role="tablist"
          aria-label="For You media type"
          className="flex items-center gap-1 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mediaTab === "anime"}
            onClick={() => setMediaTab("anime")}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors duration-150 ${
              mediaTab === "anime"
                ? "bg-[#232325] text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                : "text-[#A1A1A6] hover:text-[#EDEDED]"
            }`}
          >
            <Tv
              strokeWidth={1.5}
              className={`h-3.5 w-3.5 ${mediaTab === "anime" ? "text-[#5CC2D6]" : "text-[#85858B]"}`}
            />
            <span>Anime</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={mediaTab === "manga"}
            onClick={() => setMediaTab("manga")}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors duration-150 ${
              mediaTab === "manga"
                ? "bg-[#232325] text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                : "text-[#A1A1A6] hover:text-[#EDEDED]"
            }`}
          >
            <BookOpen
              strokeWidth={1.5}
              className={`h-3.5 w-3.5 ${mediaTab === "manga" ? "text-[#5CC2D6]" : "text-[#85858B]"}`}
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
                className="flex items-center gap-1 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-1"
              >
                <button
                  type="button"
                  aria-pressed={animeMode === "forYou"}
                  onClick={() => setAnimeMode("forYou")}
                  className={`h-8 rounded-lg px-3 text-xs font-medium transition-colors duration-150 ${
                    animeMode === "forYou"
                      ? "bg-[#232325] text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                      : "text-[#A1A1A6] hover:text-[#EDEDED]"
                  }`}
                >
                  For You
                </button>
                <button
                  type="button"
                  aria-pressed={animeMode === "similar"}
                  onClick={() => setAnimeMode("similar")}
                  className={`h-8 rounded-lg px-3 text-xs font-medium transition-colors duration-150 ${
                    animeMode === "similar"
                      ? "bg-[#232325] text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                      : "text-[#A1A1A6] hover:text-[#EDEDED]"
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
                  className="max-w-xs rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 py-2 text-xs font-medium text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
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
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#232325] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw
                strokeWidth={1.5}
                className={`h-4 w-4 text-[#A1A1A6] ${isLoadingAnime ? "animate-spin" : ""}`}
              />
              <span>Refresh</span>
            </button>
          </div>

          {sortedAnimeSeeds.length === 0 ? (
            <div className="flex flex-col items-start rounded-2xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-8">
              <h2 className="text-base font-medium text-[#EDEDED]">
                Build your anime library to unlock For You picks
              </h2>
              <p className="mt-1 max-w-lg text-sm text-[#A1A1A6]">
                Sync or import your MyAnimeList in Settings, or add favorites from Discover so we
                can match themes and synopses to your taste.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab("settings")}
                className="mt-4 inline-flex h-9 items-center gap-2 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-4 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform] duration-150 hover:bg-[#38A3B8]/26 active:scale-[0.98]"
              >
                <Settings strokeWidth={1.5} className="h-4 w-4" />
                Open Settings
              </button>
            </div>
          ) : animeError ? (
            <div className="flex items-center justify-between rounded-xl border border-[#E5484D]/30 bg-[#E5484D]/10 px-4 py-3 text-sm text-[#EDEDED]">
              <span>Failed to compute anime recommendations: {animeError}</span>
              <button
                type="button"
                onClick={() => void loadAnimeRecs()}
                className="h-8 rounded-lg border border-[#E5484D]/40 px-3 text-xs font-medium text-[#E5484D] hover:bg-[#E5484D]/15"
              >
                Retry
              </button>
            </div>
          ) : isLoadingAnime ? (
            <SkeletonGrid />
          ) : animeRecs.length === 0 ? (
            <div className="flex flex-col items-start rounded-2xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-8">
              <h2 className="text-base font-medium text-[#EDEDED]">
                No new anime recommendations found
              </h2>
              <p className="mt-1 max-w-md text-sm text-[#A1A1A6]">
                Rate more shows in your library or pick another reference title
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
              {animeRecs.map((rec) => (
                <CatalogAnimeCard
                  key={`${rec.anime.service}:${rec.anime.serviceId}`}
                  item={rec.anime}
                  recommendation={{
                    matchPercent: rec.matchPercent,
                    reasons: rec.reasons,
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
                className="flex items-center gap-1 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-1"
              >
                <button
                  type="button"
                  aria-pressed={mangaMode === "forYou"}
                  onClick={() => setMangaMode("forYou")}
                  className={`h-8 rounded-lg px-3 text-xs font-medium transition-colors duration-150 ${
                    mangaMode === "forYou"
                      ? "bg-[#232325] text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                      : "text-[#A1A1A6] hover:text-[#EDEDED]"
                  }`}
                >
                  For You
                </button>
                <button
                  type="button"
                  aria-pressed={mangaMode === "similar"}
                  onClick={() => setMangaMode("similar")}
                  className={`h-8 rounded-lg px-3 text-xs font-medium transition-colors duration-150 ${
                    mangaMode === "similar"
                      ? "bg-[#232325] text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                      : "text-[#A1A1A6] hover:text-[#EDEDED]"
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
                  className="max-w-xs rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 py-2 text-xs font-medium text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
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
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#232325] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw
                strokeWidth={1.5}
                className={`h-4 w-4 text-[#A1A1A6] ${isLoadingManga ? "animate-spin" : ""}`}
              />
              <span>Refresh</span>
            </button>
          </div>

          {sortedMangaSeeds.length === 0 ? (
            <div className="flex flex-col items-start rounded-2xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-8">
              <h2 className="text-base font-medium text-[#EDEDED]">
                Build your manga library to unlock For You picks
              </h2>
              <p className="mt-1 max-w-lg text-sm text-[#A1A1A6]">
                Sync or import your MyAnimeList manga list in Settings, or add favorites from
                Discover to get content-based manga recommendations.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab("settings")}
                className="mt-4 inline-flex h-9 items-center gap-2 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-4 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform] duration-150 hover:bg-[#38A3B8]/26 active:scale-[0.98]"
              >
                <Settings strokeWidth={1.5} className="h-4 w-4" />
                Open Settings
              </button>
            </div>
          ) : mangaError ? (
            <div className="flex items-center justify-between rounded-xl border border-[#E5484D]/30 bg-[#E5484D]/10 px-4 py-3 text-sm text-[#EDEDED]">
              <span>Failed to compute manga recommendations: {mangaError}</span>
              <button
                type="button"
                onClick={() => void loadMangaRecs()}
                className="h-8 rounded-lg border border-[#E5484D]/40 px-3 text-xs font-medium text-[#E5484D] hover:bg-[#E5484D]/15"
              >
                Retry
              </button>
            </div>
          ) : isLoadingManga ? (
            <SkeletonGrid />
          ) : mangaRecs.length === 0 ? (
            <div className="flex flex-col items-start rounded-2xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-8">
              <h2 className="text-base font-medium text-[#EDEDED]">
                No new manga recommendations found
              </h2>
              <p className="mt-1 max-w-md text-sm text-[#A1A1A6]">
                Rate more manga in your library or pick another reference title
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
              {mangaRecs.map((rec) => (
                <CatalogMangaCard
                  key={`${rec.manga.service}:${rec.manga.serviceId}`}
                  item={rec.manga}
                  recommendation={{
                    matchPercent: rec.matchPercent,
                    reasons: rec.reasons,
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
