import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw, Search, X } from "lucide-react";
import { tauriApi } from "../lib/tauri";
import type { HistoryEvent } from "../lib/types";
import { useAppStore } from "../store/appStore";

type SourceFilter = "all" | "auto" | "manual" | "sync";

const FILTER_PILLS: Array<{ id: SourceFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "auto", label: "Auto" },
  { id: "manual", label: "Manual" },
  { id: "sync", label: "Sync" },
];

const SOURCE_DOT_CLASSES: Record<string, string> = {
  auto: "bg-[#38A3B8]",
  sync: "bg-[#7289DA]",
  import: "bg-[#7289DA]",
  manual: "bg-[#85858B]",
};

function normalizeKindLabel(kind: string): string {
  const lower = kind.trim().toLowerCase();
  if (lower === "episode") return "progress";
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
  const globalSearch = useAppStore((s) => s.globalSearch);
  const setSelectedAnimeId = useAppStore((s) => s.setSelectedAnimeId);

  const [events, setEvents] = useState<HistoryEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const requestSeqRef = useRef(0);

  const loadHistory = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const items = await tauriApi.getHistory(200);
      if (seq !== requestSeqRef.current) return;
      setEvents(items);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("invoke")) {
        setEvents([]);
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
  }, [loadHistory, animeList]);

  const filteredEvents = useMemo(() => {
    const localNeedle = searchQuery.trim().toLowerCase();
    const globalNeedle = globalSearch.trim().toLowerCase();

    return events.filter((event) => {
      const src = event.source.trim().toLowerCase();
      const kind = normalizeKindLabel(event.kind);

      if (sourceFilter !== "all") {
        if (sourceFilter === "sync") {
          if (src !== "sync" && kind !== "sync") return false;
        } else if (src !== sourceFilter) {
          return false;
        }
      }

      const haystack = `${event.animeTitle} ${event.details} ${kind} ${src}`.toLowerCase();
      if (localNeedle && !haystack.includes(localNeedle)) return false;
      if (globalNeedle && !haystack.includes(globalNeedle)) return false;
      return true;
    });
  }, [events, globalSearch, searchQuery, sourceFilter]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#EDEDED]/[0.08] pb-4">
        <div>
          <h1 className="text-2xl font-medium leading-tight text-[#EDEDED]">History</h1>
          <p className="mt-1 text-sm text-[#A1A1A6]">
            Recent episode updates, status edits, and sync logs
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="font-mono text-xs tabular-nums text-[#85858B]">
            {filteredEvents.length} {filteredEvents.length === 1 ? "event" : "events"}
          </span>
          <button
            type="button"
            onClick={() => void loadHistory()}
            disabled={isLoading}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#232325] disabled:opacity-50"
          >
            <RefreshCw
              strokeWidth={1.5}
              className={`h-4 w-4 text-[#A1A1A6] ${isLoading ? "animate-spin" : ""}`}
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-1">
          {FILTER_PILLS.map((pill) => {
            const active = sourceFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                aria-pressed={active}
                onClick={() => setSourceFilter(pill.id)}
                className={`h-8 rounded-lg px-3 text-xs font-medium transition-colors duration-150 ${
                  active
                    ? "bg-[#232325] text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                    : "text-[#A1A1A6] hover:text-[#EDEDED]"
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>

        <div className="relative flex w-full max-w-sm items-center">
          <Search
            strokeWidth={1.5}
            className="pointer-events-none absolute left-3 h-4 w-4 text-[#85858B]"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter history"
            aria-label="Filter history events"
            className="h-9 w-full rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] pl-9 pr-8 text-sm text-[#EDEDED] placeholder:text-[#85858B] transition-colors duration-150 focus:border-[#38A3B8]/70 focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear history search"
              className="absolute right-2 rounded p-1 text-[#85858B] transition-colors duration-150 hover:bg-[#232325] hover:text-[#EDEDED]"
            >
              <X strokeWidth={1.5} className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {error ? (
        <div className="flex items-center justify-between rounded-xl border border-[#E5484D]/30 bg-[#E5484D]/10 px-4 py-3 text-sm text-[#EDEDED]">
          <span>Failed to load history: {error}</span>
          <button
            type="button"
            onClick={() => void loadHistory()}
            className="h-8 rounded-lg border border-[#E5484D]/40 px-3 text-xs font-medium text-[#E5484D] hover:bg-[#E5484D]/15"
          >
            Retry
          </button>
        </div>
      ) : isLoading && events.length === 0 ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }, (_, idx) => (
            <div
              key={idx}
              className="h-16 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B]"
            />
          ))}
        </div>
      ) : filteredEvents.length === 0 ? (
        <div className="flex flex-col items-start rounded-2xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-8">
          <h2 className="text-base font-medium text-[#EDEDED]">No history events found</h2>
          <p className="mt-1 max-w-md text-sm text-[#A1A1A6]">
            {events.length === 0
              ? "Episode progress, status updates, and sync summaries appear here"
              : "No timeline entries match the active filters"}
          </p>
        </div>
      ) : (
        <div className="relative space-y-2 pl-5 before:absolute before:top-4 before:bottom-4 before:left-[7px] before:w-px before:bg-[#EDEDED]/[0.08]">
          {filteredEvents.map((event) => {
            const actionLabel = normalizeKindLabel(event.kind);
            const sourceLabel = event.source.trim().toLowerCase() || "manual";
            const dotClass = SOURCE_DOT_CLASSES[sourceLabel] ?? "bg-[#85858B]";

            return (
              <div
                key={event.id}
                className="relative flex flex-col gap-2 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] px-4 py-3 transition-colors duration-150 hover:border-[#EDEDED]/[0.14] sm:flex-row sm:items-center sm:justify-between"
              >
                <span
                  aria-hidden="true"
                  className={`absolute top-5 -left-[17px] h-2 w-2 rounded-full ring-2 ring-[#141415] ${dotClass}`}
                />

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-baseline gap-2">
                    {event.animeId !== null ? (
                      <button
                        type="button"
                        onClick={() => setSelectedAnimeId(event.animeId)}
                        className="truncate text-left text-sm font-medium text-[#EDEDED] transition-colors duration-150 hover:text-[#5CC2D6]"
                      >
                        {event.animeTitle}
                      </button>
                    ) : (
                      <span className="truncate text-sm font-medium text-[#EDEDED]">
                        {event.animeTitle}
                      </span>
                    )}

                    <span className="font-mono text-xs text-[#85858B]">
                      {actionLabel} · {sourceLabel}
                    </span>
                  </div>

                  <p className="text-xs text-[#A1A1A6]">{event.details}</p>
                </div>

                <div
                  className="shrink-0 text-left font-mono sm:text-right"
                  title={new Date(event.timestamp * 1000).toLocaleString()}
                >
                  <div className="text-xs tabular-nums text-[#EDEDED]">
                    {formatRelativeTime(event.timestamp)}
                  </div>
                  <div className="text-xs tabular-nums text-[#85858B]">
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
