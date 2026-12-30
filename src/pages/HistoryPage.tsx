import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw, Search, X } from "lucide-react";
import { ReliablePoster } from "../components/ReliablePoster";
import { readTabState, usePersistTabState } from "../lib/tabStateCache";
import { tauriApi } from "../lib/tauri";
import type { AnimeEntry, HistoryEvent, MangaEntry } from "../lib/types";
import { useAppStore } from "../store/appStore";

type HistorySection = "media" | "activity";
type MediaSourceFilter = "all" | "auto" | "manual";

interface HistoryTabState {
  section: HistorySection;
  sourceFilter: MediaSourceFilter;
  searchQuery: string;
}

const MEDIA_FILTER_PILLS: Array<{ id: MediaSourceFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "auto", label: "Auto" },
  { id: "manual", label: "Manual" },
];

const SOURCE_DOT_CLASSES: Record<string, string> = {
  auto: "bg-[#38A3B8]",
  sync: "bg-[#7289DA]",
  import: "bg-[#7289DA]",
  system: "bg-[#7289DA]",
  manual: "bg-[#85858B]",
};

function isSystemActivityEvent(event: HistoryEvent): boolean {
  const kind = event.kind.trim().toLowerCase();
  const src = event.source.trim().toLowerCase();
  return kind === "sync" || src === "sync" || src === "import" || src === "system";
}

function normalizeKindLabel(kind: string): string {
  const lower = kind.trim().toLowerCase();
  if (lower === "episode") return "progress";
  if (lower === "manga_chapter") return "chapter";
  if (lower === "manga_volume") return "volume";
  if (lower === "manga_status") return "status";
  if (lower === "manga_added") return "added";
  return lower || "update";
}

function formatRelativeTime(unixSeconds: number): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const diff = Math.max(0, nowSec - unixSeconds);
  if (diff < 60) return "Just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  return new Date(unixSeconds * 1000).toLocaleDateString();
}

function formatExactTime(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function HistoryPage() {
  const animeList = useAppStore((s) => s.animeList);
  const mangaList = useAppStore((s) => s.mangaList);
  const globalSearch = useAppStore((s) => s.globalSearch);
  const setSelectedAnimeId = useAppStore((s) => s.setSelectedAnimeId);
  const setSelectedMangaId = useAppStore((s) => s.setSelectedMangaId);

  const cached = useMemo(() => readTabState<HistoryTabState>("history"), []);

  const [section, setSection] = useState<HistorySection>(cached?.section ?? "media");
  const [mediaEvents, setMediaEvents] = useState<HistoryEvent[]>([]);
  const [activityEvents, setActivityEvents] = useState<HistoryEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState(cached?.searchQuery ?? "");
  const [sourceFilter, setSourceFilter] = useState<MediaSourceFilter>(
    cached?.sourceFilter ?? "all",
  );
  const requestSeqRef = useRef(0);

  const tabSnapshot = useMemo<HistoryTabState>(
    () => ({ section, sourceFilter, searchQuery }),
    [section, sourceFilter, searchQuery],
  );
  usePersistTabState("history", tabSnapshot);

  const loadHistory = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const [rawMedia, rawActivity] = await Promise.all([
        tauriApi.getHistory(200, "media"),
        tauriApi.getHistory(200, "activity"),
      ]);
      if (seq !== requestSeqRef.current) return;
      const safeMedia = Array.isArray(rawMedia) ? rawMedia : [];
      const safeActivity = Array.isArray(rawActivity) ? rawActivity : [];
      setMediaEvents(safeMedia.filter((e) => !isSystemActivityEvent(e)));
      setActivityEvents(safeActivity.filter((e) => isSystemActivityEvent(e)));
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("invoke")) {
        setMediaEvents([]);
        setActivityEvents([]);
      } else {
        setError(msg);
      }
    } finally {
      if (seq === requestSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory, animeList, mangaList]);

  const activeSourceList = section === "media" ? mediaEvents : activityEvents;

  const { animeById, animeByTitle, mangaByTitle } = useMemo(() => {
    const byId = new Map<number, AnimeEntry>();
    const byTitle = new Map<string, AnimeEntry>();
    for (const entry of animeList) {
      byId.set(entry.id, entry);
      byTitle.set(entry.title.toLowerCase(), entry);
    }
    const mByTitle = new Map<string, MangaEntry>();
    for (const entry of mangaList) {
      mByTitle.set(entry.title.toLowerCase(), entry);
    }
    return { animeById: byId, animeByTitle: byTitle, mangaByTitle: mByTitle };
  }, [animeList, mangaList]);

  const filteredEvents = useMemo(() => {
    const localNeedle = searchQuery.trim().toLowerCase();
    const globalNeedle = globalSearch.trim().toLowerCase();

    return activeSourceList.filter((event) => {
      const src = event.source.trim().toLowerCase();
      const kind = normalizeKindLabel(event.kind);

      if (section === "media" && sourceFilter !== "all" && src !== sourceFilter) {
        return false;
      }

      const haystack = `${event.animeTitle} ${event.details} ${kind} ${src}`.toLowerCase();
      if (localNeedle && !haystack.includes(localNeedle)) return false;
      if (globalNeedle && !haystack.includes(globalNeedle)) return false;
      return true;
    });
  }, [activeSourceList, globalSearch, searchQuery, section, sourceFilter]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#76C6D8]/[0.12] pb-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-[-0.01em] leading-tight text-[#EDF4F7]">
            History
          </h1>
          <p className="mt-1 text-sm text-[#9BB0BE]">
            Recent anime &amp; manga updates and app sync activity
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            role="tablist"
            aria-label="History sections"
            className="mineral-well flex items-center gap-1 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={section === "media"}
              onClick={() => setSection("media")}
              className={`h-8 gap-1.5 px-3 text-xs transition-colors duration-150 ${
                section === "media"
                  ? "gem-btn gem-btn-beryl gem-btn-sm"
                  : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:bg-[#142029] hover:text-[#EDF4F7]"
              }`}
            >
              <span>Anime &amp; Manga Updates</span>
              <span className="font-mono text-[11px] tabular-nums opacity-75">
                {mediaEvents.length}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={section === "activity"}
              onClick={() => setSection("activity")}
              className={`h-8 gap-1.5 px-3 text-xs transition-colors duration-150 ${
                section === "activity"
                  ? "gem-btn gem-btn-beryl gem-btn-sm"
                  : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:bg-[#142029] hover:text-[#EDF4F7]"
              }`}
            >
              <span>App / Sync Activity</span>
              <span className="font-mono text-[11px] tabular-nums opacity-75">
                {activityEvents.length}
              </span>
            </button>
          </div>

          <span className="font-mono text-xs tabular-nums text-[#758D9D]">
            {filteredEvents.length} {filteredEvents.length === 1 ? "event" : "events"}
          </span>
          <button
            type="button"
            onClick={() => void loadHistory()}
            disabled={isLoading}
            className="gem-btn h-9 gap-2 px-3.5 text-xs"
          >
            <RefreshCw
              strokeWidth={1.5}
              className={`h-4 w-4 text-[#9BB0BE] ${isLoading ? "animate-spin" : ""}`}
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        {section === "media" ? (
          <div className="mineral-well flex flex-wrap items-center gap-1 p-1">
            {MEDIA_FILTER_PILLS.map((pill) => {
              const active = sourceFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSourceFilter(pill.id)}
                  className={`h-8 px-3 text-xs transition-colors duration-150 ${
                    active
                      ? "gem-btn gem-btn-beryl gem-btn-sm"
                      : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:bg-[#142029] hover:text-[#EDF4F7]"
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>
        ) : (
          <span className="text-xs text-[#758D9D]">
            Sync runs, imports, and background app events
          </span>
        )}

        <div className="relative flex w-full max-w-sm items-center">
          <Search
            strokeWidth={1.5}
            className="pointer-events-none absolute left-3 z-10 h-4 w-4 text-[#758D9D]"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={section === "media" ? "Filter media updates" : "Filter sync activity"}
            aria-label="Filter history events"
            className="mineral-input h-9 w-full pl-9 pr-8 text-sm"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear history search"
              className="absolute right-2 rounded p-1 text-[#758D9D] transition-colors duration-150 hover:bg-[#1B2933] hover:text-[#EDF4F7]"
            >
              <X strokeWidth={1.5} className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {error ? (
        <div className="mineral-panel mineral-panel-garnet flex items-center justify-between px-4 py-3 text-sm text-[#EDF4F7]">
          <span>Failed to load history: {error}</span>
          <button
            type="button"
            onClick={() => void loadHistory()}
            className="gem-btn gem-btn-garnet gem-btn-sm h-8 px-3 text-xs"
          >
            Retry
          </button>
        </div>
      ) : isLoading && activeSourceList.length === 0 ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }, (_, idx) => (
            <div key={idx} className="mineral-slab h-16" />
          ))}
        </div>
      ) : filteredEvents.length === 0 ? (
        <div className="mineral-panel flex flex-col items-start p-8">
          <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
            {section === "media" ? "No media updates found" : "No app or sync activity found"}
          </h2>
          <p className="mt-1 max-w-md text-sm text-[#9BB0BE]">
            {activeSourceList.length === 0
              ? section === "media"
                ? "Episode progress, chapter logs, scores, and status edits appear here"
                : "Sync summaries and profile imports appear here"
              : "No timeline entries match the active filters"}
          </p>
        </div>
      ) : (
        <div className="relative space-y-2 pl-5 before:absolute before:top-4 before:bottom-4 before:left-[7px] before:w-px before:bg-[#76C6D8]/[0.16]">
          {filteredEvents.map((event) => {
            const actionLabel = normalizeKindLabel(event.kind);
            const sourceLabel = event.source.trim().toLowerCase() || "manual";
            const dotClass = SOURCE_DOT_CLASSES[sourceLabel] ?? "bg-[#758D9D]";
            const isMangaEvent = event.animeId === null && event.kind.startsWith("manga_");
            const matchedAnime =
              !isMangaEvent && !isSystemActivityEvent(event)
                ? (event.animeId !== null ? animeById.get(event.animeId) : undefined) ??
                  animeByTitle.get(event.animeTitle.toLowerCase()) ??
                  null
                : null;
            const matchedManga = isMangaEvent
              ? mangaByTitle.get(event.animeTitle.toLowerCase()) ?? null
              : null;
            const targetAnimeId = event.animeId ?? matchedAnime?.id ?? null;
            const coverTarget =
              matchedAnime !== null
                ? {
                    coverUrl: matchedAnime.coverUrl,
                    title: matchedAnime.title,
                    onClick: () => setSelectedAnimeId(matchedAnime.id),
                  }
                : matchedManga !== null
                  ? {
                      coverUrl: matchedManga.coverUrl,
                      title: matchedManga.title,
                      onClick: () => setSelectedMangaId(matchedManga.id),
                    }
                  : null;

            return (
              <div
                key={event.id}
                className="mineral-slab mineral-slab-interactive relative flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <span
                  aria-hidden="true"
                  className={`absolute top-1/2 -left-[17px] h-2 w-2 -translate-y-1/2 rotate-45 ring-2 ring-[#0F171D] ${dotClass}`}
                />

                <div className="flex min-w-0 flex-1 items-center gap-3">
                  {coverTarget && (
                    <button
                      type="button"
                      onClick={coverTarget.onClick}
                      aria-label={`Open ${coverTarget.title} details`}
                      data-testid={`history-cover-${event.id}`}
                      className="relative h-12 w-8 shrink-0 overflow-hidden rounded border border-[#76C6D8]/20 bg-[#0A1014] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#67D0E4]/65"
                    >
                      <ReliablePoster
                        coverUrl={coverTarget.coverUrl}
                        title={coverTarget.title}
                        className="h-full w-full"
                      />
                    </button>
                  )}

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-2">
                      {targetAnimeId !== null ? (
                        <button
                          type="button"
                          onClick={() => setSelectedAnimeId(targetAnimeId)}
                          className="font-display truncate text-left text-[15px] font-semibold text-[#EDF4F7] transition-colors duration-150 hover:text-[#67D0E4]"
                        >
                          {event.animeTitle}
                        </button>
                      ) : matchedManga !== null ? (
                        <button
                          type="button"
                          onClick={() => setSelectedMangaId(matchedManga.id)}
                          className="font-display truncate text-left text-[15px] font-semibold text-[#EDF4F7] transition-colors duration-150 hover:text-[#67D0E4]"
                        >
                          {event.animeTitle}
                        </button>
                      ) : (
                        <span className="font-display truncate text-[15px] font-semibold text-[#EDF4F7]">
                          {event.animeTitle}
                        </span>
                      )}

                      <span className="font-mono text-xs text-[#758D9D]">
                        {actionLabel} · {sourceLabel}
                      </span>
                    </div>

                    <p className="text-xs text-[#9BB0BE]">{event.details}</p>
                  </div>
                </div>

                <div
                  className="shrink-0 text-left font-mono sm:text-right"
                  title={new Date(event.timestamp * 1000).toLocaleString()}
                >
                  <div className="text-xs tabular-nums text-[#EDF4F7]">
                    {formatRelativeTime(event.timestamp)}
                  </div>
                  <div className="text-xs tabular-nums text-[#758D9D]">
                    {formatExactTime(event.timestamp)}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
