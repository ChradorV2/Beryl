import { useMemo, useState } from "react";
import { CheckCircle2, Download } from "lucide-react";
import { STATUS_BADGE_CLASSES, formatSeasonLabel } from "../lib/animeHelpers";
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

function stripHtmlTags(text: string): string {
  return text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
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
    <article className="group flex flex-col overflow-hidden rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] transition-colors duration-150 hover:border-[#EDEDED]/[0.16]">
      <div className="relative aspect-[2/3] w-full overflow-hidden bg-[#0F0F10]">
        <ReliablePoster
          coverUrl={item.coverUrl}
          title={item.title}
          className="h-full w-full"
        />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#19191B] to-transparent" />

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
          className="absolute inset-0 z-10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#5CC2D6]/70"
        />

        {(rank !== undefined || existingEntry) && (
          <div className="pointer-events-none absolute top-2 left-2 z-20 flex items-center gap-1.5">
            {rank !== undefined && (
              <span className="inline-flex items-center rounded border border-[#EDEDED]/[0.12] bg-[#141415]/90 px-2 py-0.5 font-mono text-xs font-medium tabular-nums text-[#EDEDED]">
                #{rank}
              </span>
            )}
            {existingEntry && (
              <span
                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs font-normal ${STATUS_BADGE_CLASSES[existingEntry.status]}`}
              >
                <CheckCircle2 strokeWidth={1.5} className="h-3.5 w-3.5" />
                <span>In List</span>
              </span>
            )}
          </div>
        )}

        {item.score !== null && item.score > 0 && (
          <span
            className={`pointer-events-none absolute top-2 right-2 z-20 inline-flex items-center gap-1.5 rounded border border-[#EDEDED]/[0.14] bg-[#141415]/92 px-2 py-0.5 font-mono text-[13px] font-semibold tabular-nums ${getScoreColorClass(item.score)}`}
          >
            <ScoreIcon score={item.score} className="h-4 w-4" />
            {item.score.toFixed(1)}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-2 p-3">
        {recommendation && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-[#EDEDED]/[0.08] pb-2">
            <span className="font-mono text-xs font-medium tabular-nums text-[#5CC2D6]">
              {recommendation.matchPercent}% match
            </span>
            {recommendation.reasons.slice(0, 3).map((reason) => (
              <span
                key={reason}
                className="rounded border border-[#7289DA]/30 bg-[#7289DA]/14 px-1.5 py-0.5 text-[11px] text-[#94A7EB]"
              >
                {reason}
              </span>
            ))}
          </div>
        )}

        <div>
          <h3 className="line-clamp-2 text-sm font-medium leading-snug text-[#EDEDED]">
            <button
              type="button"
              onClick={handleOpenExpanded}
              className="text-left transition-colors duration-150 hover:text-[#5CC2D6]"
            >
              {item.title}
            </button>
          </h3>

          {item.titleEnglish &&
            item.titleEnglish.toLowerCase() !== item.title.toLowerCase() && (
              <p className="mt-0.5 line-clamp-1 text-xs text-[#85858B]">
                {item.titleEnglish}
              </p>
            )}
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#85858B]">
          {item.studio && <span className="truncate text-[#A1A1A6]">{item.studio}</span>}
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
                className="rounded border border-[#EDEDED]/[0.08] bg-[#141415] px-1.5 py-0.5 text-xs text-[#85858B]"
              >
                {genre}
              </span>
            ))}
          </div>
        )}

        {cleanSynopsis && (
          <p className="line-clamp-3 text-xs leading-relaxed text-[#A1A1A6]">
            {cleanSynopsis}
          </p>
        )}

        <div className="mt-auto flex flex-col gap-1.5 pt-2">
          {existingEntry ? (
            <button
              type="button"
              onClick={() => setSelectedAnimeId(existingEntry.id)}
              className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-[#7289DA]/35 bg-[#7289DA]/14 px-3 text-xs font-medium text-[#94A7EB] transition-colors duration-150 hover:bg-[#7289DA]/24"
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
                className="inline-flex h-8 flex-1 items-center justify-center rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/14 px-2 text-xs font-medium whitespace-nowrap text-[#5CC2D6] transition-[background-color,transform] duration-150 hover:bg-[#38A3B8]/24 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span>{addingStatus === "watching" ? "Adding" : "+ Watching"}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleAdd("planToWatch")}
                disabled={addingStatus !== null}
                aria-label="Add to Plan to Watch"
                title="Add to Plan to Watch"
                className="inline-flex h-8 flex-1 items-center justify-center rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-2 text-xs font-medium whitespace-nowrap text-[#EDEDED] transition-[background-color,transform] duration-150 hover:bg-[#2B2B2E] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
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
            className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] px-3 text-xs font-medium text-[#A1A1A6] transition-colors duration-150 hover:bg-[#232325] hover:text-[#EDEDED]"
          >
            <Download strokeWidth={1.5} className="h-4 w-4" />
            <span>Find on Nyaa</span>
          </button>
        </div>
      </div>
    </article>
  );
}
