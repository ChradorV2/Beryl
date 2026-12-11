import { useState } from "react";
import { ChevronDown, ChevronUp, GitBranch } from "lucide-react";
import type { AnimeEntry, MangaEntry, RelatedMediaItem } from "../lib/types";
import { ReliablePoster } from "./ReliablePoster";

export interface RelatedEntriesSectionProps {
  items: RelatedMediaItem[];
  isLoading: boolean;
  animeList: AnimeEntry[];
  mangaList: MangaEntry[];
  onSelect: (item: RelatedMediaItem) => void;
}

const INITIAL_VISIBLE = 6;

export function RelatedEntriesSection({
  items,
  isLoading,
  animeList,
  mangaList,
  onSelect,
}: RelatedEntriesSectionProps) {
  const [showAll, setShowAll] = useState(false);

  const visibleItems = showAll ? items : items.slice(0, INITIAL_VISIBLE);
  const hiddenCount = Math.max(0, items.length - INITIAL_VISIBLE);

  return (
    <section
      aria-label="Related Entries"
      className="mineral-panel space-y-3 p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitBranch strokeWidth={1.5} className="h-4 w-4 text-[#67D0E4]" />
          <h3 className="font-display text-sm font-semibold text-[#EDF4F7]">Related Entries</h3>
          {!isLoading && items.length > 0 && (
            <span className="font-mono text-xs tabular-nums text-[#758D9D]">
              {items.length}
            </span>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {Array.from({ length: 4 }, (_, idx) => (
            <div
              key={idx}
              className="mineral-well flex items-center gap-3 p-2.5"
            >
              <div className="h-20 w-14 shrink-0 rounded bg-[#1B2933]" />
              <div className="flex-1 space-y-2">
                <div className="h-3 w-24 rounded bg-[#1B2933]" />
                <div className="h-3.5 w-3/4 rounded bg-[#1B2933]" />
              </div>
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <p className="text-xs text-[#758D9D]">No related entries listed on MyAnimeList.</p>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {visibleItems.map((rel) => {
              const isTracked =
                (rel.mediaType === "anime" && animeList.some((a) => a.malId === rel.malId)) ||
                (rel.mediaType === "manga" && mangaList.some((m) => m.malId === rel.malId));
              const formatLabel =
                rel.format ?? (rel.mediaType === "manga" ? "Manga" : "Anime");
              return (
                <button
                  key={`${rel.relation}-${rel.mediaType}-${rel.malId}`}
                  type="button"
                  onClick={() => onSelect(rel)}
                  className="mineral-slab mineral-slab-interactive group flex items-start gap-3 p-2.5 text-left"
                >
                  <div className="h-20 w-14 shrink-0 overflow-hidden rounded border border-[#76C6D8]/18 bg-[#0A1014]">
                    <ReliablePoster
                      coverUrl={rel.coverUrl ?? null}
                      title={rel.title}
                      className="h-full w-full"
                    />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1 py-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mineral-clasp border border-[#38A3B8]/40 bg-[#143641] px-1.5 py-0.5 text-[11px] font-medium text-[#8CE6F7]">
                        {rel.relation}
                      </span>
                      <span className="text-[11px] text-[#758D9D]">({formatLabel})</span>
                      {isTracked && (
                        <span className="mineral-clasp border border-[#7289DA]/35 bg-[#1F2849] px-1.5 py-0.5 text-[10px] text-[#B7C7FA]">
                          In List
                        </span>
                      )}
                    </div>
                    <p className="font-display line-clamp-2 text-xs font-semibold leading-snug text-[#EDF4F7] transition-colors duration-150 group-hover:text-[#67D0E4]">
                      {rel.title}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {hiddenCount > 0 && (
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setShowAll((prev) => !prev)}
                className="gem-btn gem-btn-sm h-7 gap-1 px-2.5 text-xs text-[#8CE6F7]"
              >
                {showAll ? (
                  <>
                    <ChevronUp strokeWidth={1.5} className="h-3.5 w-3.5" />
                    <span>Show fewer related entries</span>
                  </>
                ) : (
                  <>
                    <ChevronDown strokeWidth={1.5} className="h-3.5 w-3.5" />
                    <span>More related entries ({hiddenCount})</span>
                  </>
                )}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
