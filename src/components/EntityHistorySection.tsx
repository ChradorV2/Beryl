import { useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Flame,
  History,
  Loader2,
  PauseCircle,
  RotateCcw,
} from "lucide-react";
import { tauriApi } from "../lib/tauri";
import type { HistoryEvent } from "../lib/types";

interface EntityHistorySectionProps {
  mediaType: "anime" | "manga";
  animeId?: number | null;
  title: string;
  userStartDate?: string | null;
  userFinishDate?: string | null;
  rewatchCount?: number;
}

const DELTA_RE = /(\d+)\s*(?:->|→)\s*(\d+)/;
const BINGE_WINDOW_SECS = 6 * 3600;

interface BingeSummary {
  count: number;
  largestSessionUnits: number;
}

function summarizeBingeSessions(events: HistoryEvent[]): BingeSummary {
  const progressEvents = events
    .filter((ev) => {
      const k = ev.kind.toLowerCase();
      return (
        k === "episode" ||
        k === "progress" ||
        k === "manga_chapter" ||
        k.includes("playback")
      );
    })
    .sort((a, b) => a.timestamp - b.timestamp);

  if (progressEvents.length === 0) {
    return { count: 0, largestSessionUnits: 0 };
  }

  let sessionUnits = 0;
  let lastTs = progressEvents[0].timestamp;
  let bingeCount = 0;
  let largest = 0;

  const flush = () => {
    if (sessionUnits >= 3) {
      bingeCount += 1;
      if (sessionUnits > largest) largest = sessionUnits;
    }
  };

  for (const ev of progressEvents) {
    if (ev.timestamp - lastTs > BINGE_WINDOW_SECS) {
      flush();
      sessionUnits = 0;
    }
    const m = DELTA_RE.exec(ev.details);
    const delta = m
      ? Math.max(1, Number.parseInt(m[2], 10) - Number.parseInt(m[1], 10))
      : 1;
    sessionUnits += delta;
    lastTs = ev.timestamp;
  }
  flush();

  return { count: bingeCount, largestSessionUnits: largest };
}

function formatEventDate(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(timestamp * 1000));
}

function classifyEventBadge(ev: HistoryEvent): {
  label: string;
  className: string;
} {
  const k = ev.kind.toLowerCase();
  const d = ev.details.toLowerCase();
  if (k === "rewatch" || d.includes("rewatch") || d.includes("reread")) {
    return {
      label: "Rewatch",
      className: "border-[#D9A14A]/40 bg-[#362814] text-[#ECC06D]",
    };
  }
  if (d.includes("on hold") || d.includes("dropped")) {
    return {
      label: d.includes("dropped") ? "Dropped" : "Paused",
      className: "border-[#E5484D]/35 bg-[#3C191D] text-[#FCA5A9]",
    };
  }
  if (k === "score") {
    return {
      label: "Score",
      className: "border-[#7289DA]/40 bg-[#1F2849] text-[#B7C7FA]",
    };
  }
  if (k.includes("status") || k.includes("added")) {
    return {
      label: "Status",
      className: "border-[#4CC38A]/35 bg-[#14392C] text-[#7BE8B4]",
    };
  }
  return {
    label: ev.source === "auto" ? "Auto" : "Progress",
    className: "border-[#38A3B8]/35 bg-[#143641] text-[#8CE6F7]",
  };
}

export function EntityHistorySection({
  mediaType,
  animeId,
  title,
  userStartDate,
  userFinishDate,
  rewatchCount = 0,
}: EntityHistorySectionProps) {
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [events, setEvents] = useState<HistoryEvent[] | null>(null);

  useEffect(() => {
    setEvents(null);
    setError(null);
    setExpanded(false);
  }, [mediaType, animeId, title]);

  useEffect(() => {
    if (!expanded || events !== null) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void tauriApi
      .getEntityHistory({
        mediaType,
        animeId: animeId ?? null,
        title,
        limit: 120,
      })
      .then((rows) => {
        if (!cancelled) setEvents(rows);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [expanded, events, mediaType, animeId, title]);

  const binge = useMemo(
    () => (events ? summarizeBingeSessions(events) : { count: 0, largestSessionUnits: 0 }),
    [events],
  );

  const pauseCount = useMemo(
    () =>
      (events ?? []).filter((ev) => {
        const d = ev.details.toLowerCase();
        return d.includes("on hold") || d.includes("dropped");
      }).length,
    [events],
  );

  const unitLabel = mediaType === "manga" ? "ch" : "ep";

  return (
    <section
      data-testid="entity-history-section"
      className="rounded-xl border border-[#76C6D8]/16 bg-[#0F1820]/80"
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition hover:bg-[#142029]/60"
      >
        <div className="flex items-center gap-2">
          <History strokeWidth={1.5} className="h-4 w-4 text-[#67D0E4]" />
          <span className="font-display text-sm font-semibold text-[#EDF4F7]">
            Your History
          </span>
          {events !== null && (
            <span className="rounded-md border border-[#76C6D8]/20 bg-[#142029] px-1.5 py-0.5 font-mono text-[11px] text-[#9BB0BE]">
              {events.length}
            </span>
          )}
        </div>
        {expanded ? (
          <ChevronDown strokeWidth={1.5} className="h-4 w-4 text-[#758D9D]" />
        ) : (
          <ChevronRight strokeWidth={1.5} className="h-4 w-4 text-[#758D9D]" />
        )}
      </button>

      {expanded && (
        <div className="space-y-3 border-t border-[#76C6D8]/12 px-4 py-3">
          <div className="flex flex-wrap gap-2 text-xs">
            {userStartDate && (
              <span className="inline-flex items-center gap-1 rounded-md border border-[#76C6D8]/20 bg-[#142029] px-2 py-0.5 text-[#C7D7E0]">
                <Clock strokeWidth={1.5} className="h-3 w-3 text-[#67D0E4]" />
                Started {userStartDate}
              </span>
            )}
            {userFinishDate && (
              <span className="inline-flex items-center gap-1 rounded-md border border-[#4CC38A]/30 bg-[#14392C] px-2 py-0.5 text-[#7BE8B4]">
                Finished {userFinishDate}
              </span>
            )}
            {binge.count > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-[#D9A14A]/35 bg-[#362814] px-2 py-0.5 text-[#ECC06D]">
                <Flame strokeWidth={1.5} className="h-3 w-3" />
                {binge.count} binge {binge.count === 1 ? "session" : "sessions"} (max{" "}
                {binge.largestSessionUnits} {unitLabel})
              </span>
            )}
            {pauseCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-[#E5484D]/30 bg-[#3C191D] px-2 py-0.5 text-[#FCA5A9]">
                <PauseCircle strokeWidth={1.5} className="h-3 w-3" />
                {pauseCount} {pauseCount === 1 ? "pause" : "pauses"}
              </span>
            )}
            {rewatchCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-[#D9A14A]/35 bg-[#362814] px-2 py-0.5 text-[#ECC06D]">
                <RotateCcw strokeWidth={1.5} className="h-3 w-3" />
                {mediaType === "manga" ? "Reread" : "Rewatched"} {rewatchCount}x
              </span>
            )}
          </div>

          {loading ? (
            <div className="flex items-center gap-2 py-2 text-xs text-[#9BB0BE]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#67D0E4]" />
              <span>Loading history timeline...</span>
            </div>
          ) : error ? (
            <p className="text-xs text-[#FCA5A9]">{error}</p>
          ) : !events || events.length === 0 ? (
            <p className="text-xs text-[#758D9D]">
              No local history events recorded for this title yet.
            </p>
          ) : (
            <ol className="max-h-60 space-y-2 overflow-y-auto pr-1">
              {events.map((ev) => {
                const badge = classifyEventBadge(ev);
                return (
                  <li
                    key={ev.id}
                    className="flex items-start justify-between gap-3 rounded-lg border border-[#76C6D8]/10 bg-[#0B1217]/75 px-3 py-2 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                      <span className="truncate text-[#E5EFF4]">{ev.details}</span>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-[#758D9D]">
                      {formatEventDate(ev.timestamp)}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
