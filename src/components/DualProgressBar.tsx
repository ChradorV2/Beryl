import { useMemo } from "react";

export interface DualProgressBarProps {
  watched: number;
  total: number | null;
  localEpisodes: number[];
  className?: string;
}

interface EpisodeRange {
  start: number;
  end: number;
}

function mergeEpisodeRanges(episodes: number[]): {
  uniqueEpisodes: number[];
  ranges: EpisodeRange[];
} {
  const uniqueSet = new Set<number>();
  for (const ep of episodes) {
    if (Number.isFinite(ep) && ep >= 1) {
      uniqueSet.add(Math.floor(ep));
    }
  }

  const uniqueEpisodes = Array.from(uniqueSet).sort((a, b) => a - b);
  const ranges: EpisodeRange[] = [];

  for (const ep of uniqueEpisodes) {
    const last = ranges[ranges.length - 1];
    if (last && ep === last.end + 1) {
      last.end = ep;
    } else {
      ranges.push({ start: ep, end: ep });
    }
  }

  return { uniqueEpisodes, ranges };
}

function formatRangeLabel(ranges: EpisodeRange[]): string {
  return ranges
    .map((r) => (r.start === r.end ? `Ep ${r.start}` : `Ep ${r.start}–${r.end}`))
    .join(", ");
}

export function DualProgressBar({
  watched,
  total,
  localEpisodes,
  className = "",
}: DualProgressBarProps) {
  const { denominator, watchedPercent, segments, gridColumns, tooltip } = useMemo(() => {
    const { uniqueEpisodes, ranges } = mergeEpisodeRanges(localEpisodes);
    const maxLocal =
      uniqueEpisodes.length > 0 ? uniqueEpisodes[uniqueEpisodes.length - 1] : 0;
    const safeWatched = Math.max(0, watched);
    const hasKnownTotal = total !== null && total > 0;
    const denom = hasKnownTotal
      ? total
      : Math.max(safeWatched, maxLocal, 12) + 2;

    const clampedWatched = Math.min(safeWatched, denom);
    const watchedPct = denom > 0 ? (clampedWatched / denom) * 100 : 0;

    const segs = ranges
      .filter((r) => r.start <= denom)
      .map((r) => {
        const clampedEnd = Math.min(r.end, denom);
        const leftPct = ((r.start - 1) / denom) * 100;
        const widthPct = ((clampedEnd - r.start + 1) / denom) * 100;
        return {
          key: `${r.start}-${r.end}`,
          leftPct,
          widthPct,
        };
      });

    const count = uniqueEpisodes.length;
    const totalLabel = total ?? "?";
    const baseTooltip = `Watched: ${watched} / ${totalLabel} · On disk: ${count} ${
      count === 1 ? "episode" : "episodes"
    }`;
    const fullTooltip =
      count > 0 ? `${baseTooltip} (${formatRangeLabel(ranges)})` : baseTooltip;

    let cols = 0;
    if (denom > 1 && denom <= 50) {
      cols = denom;
    } else if (denom > 50) {
      const step = denom <= 100 ? 5 : denom <= 250 ? 10 : Math.ceil(denom / 25);
      cols = Math.max(2, Math.round(denom / step));
    }

    return {
      denominator: denom,
      watchedPercent: watchedPct,
      segments: segs,
      gridColumns: cols,
      tooltip: fullTooltip,
    };
  }, [watched, total, localEpisodes]);

  const dividerOverlay =
    gridColumns > 1 ? (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 grid"
        style={{ gridTemplateColumns: `repeat(${gridColumns}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: gridColumns }, (_, idx) => (
          <span
            key={idx}
            className="h-full border-r border-[#141415]/25 last:border-r-0"
          />
        ))}
      </div>
    ) : null;

  return (
    <div
      data-testid="dual-progress-bar"
      title={tooltip}
      role="progressbar"
      aria-valuenow={watched}
      aria-valuemin={0}
      aria-valuemax={denominator}
      className={`flex w-full flex-col gap-1 ${className}`.trim()}
    >
      <div className="relative h-2 w-full overflow-hidden rounded bg-[#233A40]">
        <div
          data-testid="watched-fill"
          className="absolute inset-y-0 left-0 rounded-l bg-[#38A3B8]"
          style={{ width: `${watchedPercent}%` }}
        />
        {dividerOverlay}
      </div>
      {segments.length > 0 && (
        <div
          aria-label="Found episodes in library"
          className="relative h-1.5 w-full overflow-hidden rounded bg-[#2A2F45]"
        >
          {segments.map((seg) => (
            <div
              key={seg.key}
              data-testid="local-episode-segment"
              className="absolute inset-y-0 bg-[#7289DA]"
              style={{
                left: `${seg.leftPct}%`,
                width: `${seg.widthPct}%`,
              }}
            />
          ))}
          {dividerOverlay}
        </div>
      )}
    </div>
  );
}
