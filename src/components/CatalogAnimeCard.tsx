import { useMemo, useState } from "react";
import { CheckCircle2, Download, Plus } from "lucide-react";
import { STATUS_BADGE_CLASSES, formatSeasonLabel, stripHtmlTags } from "../lib/animeHelpers";
import { tauriApi } from "../lib/tauri";
import { ANIME_STATUS_LABELS, type AnimeStatus, type CatalogAnime } from "../lib/types";
import { useAppStore } from "../store/appStore";
import { ReliablePoster } from "./ReliablePoster";
import { ScoreIcon, getScoreColorClass } from "./ScoreIcon";

export interface CatalogAnimeCardProps {
  item: CatalogAnime;
  rank?: number;
  recommendation?: {
    matchPercent: number;
    reasons: string[];
  };
}

export function CatalogAnimeCard({
  item,
  rank,
  recommendation,
}: CatalogAnimeCardProps) {
  const animeList = useAppStore((s) => s.animeList);
  const upsertAnimeEntry = useAppStore((s) => s.upsertAnimeEntry);
  const setSelectedAnimeId = useAppStore((s) => s.setSelectedAnimeId);
  const setPreviewCatalogAnime = useAppStore((s) => s.setPreviewCatalogAnime);
  const openTorrentsSearch = useAppStore((s) => s.openTorrentsSearch);
  const addToast = useAppStore((s) => s.addToast);

  const [addingStatus, setAddingStatus] = useState<AnimeStatus | null>(null);

  const existingEntry = useMemo(
    () =>
      animeList.find(
        (entry) =>
          (entry.service === item.service && entry.serviceId === item.serviceId) ||
          (item.malId !== null && entry.malId === item.malId),
      ) ?? null,
    [animeList, item.malId, item.service, item.serviceId],
  );

  const seasonLabel = formatSeasonLabel(item.season, item.seasonYear);
  const cleanSynopsis = item.synopsis ? stripHtmlTags(item.synopsis) : null;
  const malUrl = item.malId ? `https://myanimelist.net/anime/${item.malId}` : null;

  const handleOpenMal = () => {
    if (!malUrl) return;
    void tauriApi.openExternalUrl(malUrl).catch(() => {
      window.open(malUrl, "_blank", "noopener,noreferrer");
    });
  };

  const handleAdd = async (status: AnimeStatus) => {
    if (addingStatus !== null) return;
    setAddingStatus(status);
    try {
      const saved = await tauriApi.addAnimeToList(item, status);
      upsertAnimeEntry(saved);
      addToast({
        title: `Added ${saved.title}`,
        description: `Saved to ${ANIME_STATUS_LABELS[status]}`,
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: `Failed to add ${item.title}`,
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setAddingStatus(null);
    }
  };

  const handleOpenExpanded = () => {
    if (existingEntry) {
      setSelectedAnimeId(existingEntry.id);
    } else {
      setPreviewCatalogAnime(item);
    }
  };

  return (
    <article className="mineral-slab mineral-slab-interactive group flex flex-col overflow-hidden">
      <div className="relative aspect-[2/3] w-full overflow-hidden border-b border-[#76C6D8]/[0.14] bg-[#0A1014]">
        <ReliablePoster
          coverUrl={item.coverUrl}
          title={item.title}
          className="h-full w-full"
        />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#131E26] to-transparent" />

        <button
          type="button"
          onClick={handleOpenExpanded}
          onMouseDown={(e) => {
            if (e.button === 1 && malUrl) e.preventDefault();
          }}
          onAuxClick={(e) => {
            if (e.button === 1 && malUrl) {
              e.preventDefault();
              handleOpenMal();
            }
          }}
          aria-label={`Open ${existingEntry ? existingEntry.title : item.title} details`}
          title={
            malUrl
              ? "Click for details · Middle-click to open on MyAnimeList"
              : `Open ${item.title} details`
          }
          className="absolute inset-0 z-10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#67D0E4]/75"
        />

        {(rank !== undefined || existingEntry) && (
          <div className="pointer-events-none absolute top-2 left-2 z-20 flex items-center gap-1.5">
            {rank !== undefined && (
              <span className="mineral-clasp inline-flex items-center border border-[#76C6D8]/25 bg-[#0A1014]/92 px-2 py-0.5 font-mono text-xs font-medium tabular-nums text-[#EDF4F7]">
                #{rank}
              </span>
            )}
            {existingEntry && (
              <span
                className={`mineral-clasp inline-flex items-center gap-1 border px-2 py-0.5 text-xs font-medium ${STATUS_BADGE_CLASSES[existingEntry.status]}`}
              >
                <CheckCircle2 strokeWidth={1.5} className="h-3.5 w-3.5" />
                <span>In List</span>
              </span>
            )}
          </div>
        )}

        {item.score !== null && item.score > 0 && (
          <span
            className={`mineral-clasp pointer-events-none absolute top-2 right-2 z-20 inline-flex items-center gap-1.5 border border-[#76C6D8]/28 bg-[#0A1014]/92 px-2 py-0.5 font-mono text-[13px] font-semibold tabular-nums ${getScoreColorClass(item.score)}`}
          >
            <ScoreIcon score={item.score} className="h-4 w-4" />
            {item.score.toFixed(1)}
          </span>
        )}

        {!existingEntry && (
          <div
            data-testid="catalog-hover-quick-add"
            className={`absolute inset-x-2 bottom-2 z-20 flex items-center gap-1.5 transition-all duration-150 ${
              addingStatus !== null
                ? "translate-y-0 opacity-100"
                : "translate-y-1 opacity-0 group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:translate-y-0 group-focus-within:opacity-100"
            }`}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void handleAdd("watching");
              }}
              disabled={addingStatus !== null}
              aria-label={`Quick add ${item.title} to Watching`}
              title="Add to Currently Watching"
              className="gem-btn gem-btn-beryl gem-btn-sm h-7 flex-1 gap-1 px-2 text-[11px] whitespace-nowrap shadow-[0_6px_16px_rgba(4,9,13,0.75)] backdrop-blur-md"
            >
              <Plus strokeWidth={2} className="h-3 w-3 shrink-0" />
              <span>{addingStatus === "watching" ? "Adding" : "Watching"}</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void handleAdd("planToWatch");
              }}
              disabled={addingStatus !== null}
              aria-label={`Quick add ${item.title} to Plan to Watch`}
              title="Add to Plan to Watch"
              className="gem-btn gem-btn-sm h-7 flex-1 gap-1 bg-[#0B1217]/90 px-2 text-[11px] whitespace-nowrap shadow-[0_6px_16px_rgba(4,9,13,0.75)] backdrop-blur-md"
            >
              <Plus strokeWidth={2} className="h-3 w-3 shrink-0" />
              <span>{addingStatus === "planToWatch" ? "Adding" : "Plan"}</span>
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-2 p-3">
        {recommendation && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-[#76C6D8]/[0.12] pb-2">
            <span className="font-mono text-xs font-medium tabular-nums text-[#67D0E4]">
              {recommendation.matchPercent}% match
            </span>
            {recommendation.reasons.slice(0, 3).map((reason) => (
              <span
                key={reason}
                className="mineral-clasp border border-[#7289DA]/35 bg-[#1F2849] px-1.5 py-0.5 text-[11px] text-[#B7C7FA]"
              >
                {reason}
              </span>
            ))}
          </div>
        )}

        <div>
          <h3 className="font-display line-clamp-2 text-[15px] font-semibold leading-snug text-[#EDF4F7]">
            <button
              type="button"
              onClick={handleOpenExpanded}
              className="text-left transition-colors duration-150 hover:text-[#67D0E4]"
            >
              {item.title}
            </button>
          </h3>

          {item.titleEnglish &&
            item.titleEnglish.toLowerCase() !== item.title.toLowerCase() && (
              <p className="mt-0.5 line-clamp-1 text-xs text-[#758D9D]">
                {item.titleEnglish}
              </p>
            )}
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#758D9D]">
          {item.studio && <span className="truncate text-[#9BB0BE]">{item.studio}</span>}
          {item.episodesTotal !== null && (
            <span className="font-mono tabular-nums">{item.episodesTotal} eps</span>
          )}
          {seasonLabel && <span>{seasonLabel}</span>}
        </div>

        {item.genres.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {item.genres.slice(0, 3).map((genre) => (
              <span
                key={genre}
                className="mineral-clasp border border-[#76C6D8]/16 bg-[#0B1217] px-1.5 py-0.5 text-xs text-[#8BA3B2]"
              >
                {genre}
              </span>
            ))}
          </div>
        )}

        {cleanSynopsis && (
          <p className="line-clamp-3 text-xs leading-relaxed text-[#9BB0BE]">
            {cleanSynopsis}
          </p>
        )}

        <div className="mt-auto flex flex-col gap-1.5 pt-2">
          {existingEntry ? (
            <button
              type="button"
              onClick={() => setSelectedAnimeId(existingEntry.id)}
              className="gem-btn gem-btn-sapphire gem-btn-sm h-8 w-full gap-1.5 px-3 text-xs"
            >
              <CheckCircle2 strokeWidth={1.5} className="h-4 w-4" />
              <span>In List · {ANIME_STATUS_LABELS[existingEntry.status]}</span>
            </button>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => void handleAdd("watching")}
                disabled={addingStatus !== null}
                aria-label="Add to Watching"
                title="Add to Currently Watching"
                className="gem-btn gem-btn-beryl gem-btn-sm h-8 min-w-fit flex-1 whitespace-nowrap px-2 text-xs"
              >
                <span>{addingStatus === "watching" ? "Adding" : "+ Watching"}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleAdd("planToWatch")}
                disabled={addingStatus !== null}
                aria-label="Add to Plan to Watch"
                title="Add to Plan to Watch"
                className="gem-btn gem-btn-sm h-8 min-w-fit flex-1 whitespace-nowrap px-2 text-xs"
              >
                <span>
                  {addingStatus === "planToWatch" ? "Adding" : "+ Plan to Watch"}
                </span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => openTorrentsSearch(item.title)}
            className="gem-btn gem-btn-sm h-8 w-full gap-1.5 px-3 text-xs"
          >
            <Download strokeWidth={1.5} className="h-3.5 w-3.5" />
            <span>Find on Nyaa</span>
          </button>
        </div>
      </div>
    </article>
  );
}
