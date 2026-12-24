import { useState } from "react";

export interface ScoreIconProps {
  score: number | null | undefined;
  className?: string;
  decimals?: number;
  sparkleVariant?: number;
}

export interface ScoreVisual {
  tier: number;
  hasSparkles: boolean;
}

export function resolveScoreVisual(
  score: number | null | undefined,
  decimals: number = 1,
): ScoreVisual {
  const raw = score ?? 0;
  if (!Number.isFinite(raw) || raw <= 0) {
    return { tier: 0, hasSparkles: false };
  }
  const factor = 10 ** Math.max(0, Math.floor(decimals));
  const displayed = Math.round(raw * factor) / factor;
  if (displayed >= 10) {
    return { tier: 10, hasSparkles: true };
  }
  if (displayed < 1) {
    return { tier: 1, hasSparkles: false };
  }
  const tier = Math.floor(displayed);
  const frac = displayed - tier;
  return {
    tier,
    hasSparkles: frac >= 0.5 - 1e-9,
  };
}

export function getScoreColorClass(
  score: number | null | undefined,
  decimals: number = 1,
): string {
  switch (resolveScoreVisual(score, decimals).tier) {
    case 0:
      return "text-[#85858B]";
    case 1:
      return "text-[#DC2626]";
    case 2:
      return "text-[#EA580C]";
    case 3:
      return "text-[#D97706]";
    case 4:
      return "text-[#EAB308]";
    case 5:
      return "text-[#84CC16]";
    case 6:
      return "text-[#22C55E]";
    case 7:
      return "text-[#10B981]";
    case 8:
      return "text-[#94A7EB]";
    case 9:
      return "text-[#06B6D4]";
    case 10:
      return "text-[#38BDF8]";
    default:
      return "text-[#85858B]";
  }
}

const HALF_TIER_SPARKLE_COLORS: Record<number, string> = {
  1: "#FEE2E2",
  2: "#FFEDD5",
  3: "#FEF3C7",
  4: "#FEF9C3",
  5: "#ECFCCB",
  6: "#DCFCE7",
  7: "#D1FAE5",
  8: "#EEF2FF",
  9: "#ECFEFF",
};

export const HALF_TIER_SPARKLE_VARIANTS: readonly string[] = [
  // Variant 0 (original): top-right + bottom-left diagonal
  "M20.6 1.6v3.2M19 3.2h3.2M2.9 19.6v2.8M1.5 21h2.8",
  // Variant 1: top-left + bottom-right diagonal
  "M3.4 1.6v3.2M1.8 3.2h3.2M21.1 19.6v2.8M19.7 21h2.8",
  // Variant 2: top-right + top-left crown twin
  "M20.6 1.6v3.2M19 3.2h3.2M3.4 2.1v2.8M2 3.5h2.8",
];

export const TIER_10_SPARKLE_VARIANTS: readonly string[] = [
  // Variant 0 (original): top-right + top-left crown twin
  "M20.2 1.9v3.6M18.4 3.7h3.6M3.5 2.1v2.8M2.1 3.5h2.8",
  // Variant 1: top-right + bottom-left diagonal
  "M20.2 1.9v3.6M18.4 3.7h3.6M3.4 18.4v2.8M2 19.8h2.8",
  // Variant 2: top-left + bottom-right diagonal
  "M3.8 1.9v3.6M2 3.7h3.6M20.6 18.4v2.8M19.2 19.8h2.8",
];

function normalizeSparkleVariant(variant: number, count: number): number {
  return ((Math.floor(variant) % count) + count) % count;
}

function HalfTierSparkles({ tier, variant }: { tier: number; variant: number }) {
  const stroke = HALF_TIER_SPARKLE_COLORS[tier] ?? "#F0F9FF";
  const index = normalizeSparkleVariant(variant, HALF_TIER_SPARKLE_VARIANTS.length);
  return (
    <path
      data-testid="score-icon-sparkles"
      data-sparkle-variant={index}
      d={HALF_TIER_SPARKLE_VARIANTS[index]}
      stroke={stroke}
      strokeWidth="1.65"
      strokeLinecap="round"
    />
  );
}

/**
 * 10 unique progressive gem icons (1..10) + empty star for Unscored (0):
 * - 0: Unscored — empty 5-point star outline
 * - 1..9: Clean base gem at x.0..x.4, twin 4-point sparkles at x.5..x.9
 * - 10: Masterpiece — full brilliant-cut diamond with twin 4-point sparkles
 */
export function ScoreIcon({
  score,
  className = "h-4 w-4",
  decimals = 1,
  sparkleVariant,
}: ScoreIconProps) {
  const [randomVariant] = useState<number>(() =>
    Math.floor(Math.random() * HALF_TIER_SPARKLE_VARIANTS.length),
  );
  const resolvedVariant =
    sparkleVariant !== undefined
      ? normalizeSparkleVariant(sparkleVariant, HALF_TIER_SPARKLE_VARIANTS.length)
      : randomVariant;
  const { tier, hasSparkles } = resolveScoreVisual(score, decimals);
  const sparkles =
    hasSparkles && tier >= 1 && tier <= 9 ? (
      <HalfTierSparkles tier={tier} variant={resolvedVariant} />
    ) : null;

  if (tier === 0) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        data-testid="score-icon-0"
        className={`shrink-0 text-[#85858B] ${className}`}
      >
        <path
          d="M12 3l2.7 5.5 6.05.88-4.38 4.27 1.03 6.03L12 16.84 6.6 19.68l1.03-6.03L3.25 9.38l6.05-.88L12 3z"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (tier === 1) {
    // 1 (Appalling): Broken/shattered gem split cleanly into two jagged halves
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        data-testid="score-icon-1"
        className={`shrink-0 text-[#DC2626] ${className}`}
      >
        <path
          d="M10.4 4H6.2L3.2 9.4 9.8 20l1.1-6.2-2.2-2.2 1.7-7.6z"
          fill="currentColor"
          fillOpacity="0.22"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinejoin="round"
        />
        <path
          d="M14.4 4.8h3.8l2.8 5.2-6.6 10.2 1-5.8-2.3-2.3 1.3-7.3z"
          fill="currentColor"
          fillOpacity="0.18"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinejoin="round"
        />
        {sparkles}
      </svg>
    );
  }

  if (tier === 2) {
    // 2 (Horrible): Chipped rough stone with missing top-right bite and fracture line
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        data-testid="score-icon-2"
        className={`shrink-0 text-[#EA580C] ${className}`}
      >
        <path
          d="M7 4.5h6.5l1.3 3.2 3.4 1.3 1.3 4.6-4.7 6.9H8.2L4.5 14l2.5-9.5z"
          fill="currentColor"
          fillOpacity="0.22"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <path
          d="M13.5 4.5l-2.2 5.2 2.7 3.1"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {sparkles}
      </svg>
    );
  }

  if (tier === 3) {
    // 3 (Very Bad): Simple uncut 3-sided triangle shard
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        data-testid="score-icon-3"
        className={`shrink-0 text-[#D97706] ${className}`}
      >
        <path
          d="M12 3.2l8.5 16.3H3.5L12 3.2z"
          fill="currentColor"
          fillOpacity="0.24"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <path
          d="M12 3.2v16.3"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeOpacity="0.65"
        />
        {sparkles}
      </svg>
    );
  }

  if (tier === 4) {
    // 4 (Bad): 4-sided kite/rhombus gem with horizontal girdle cut
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        data-testid="score-icon-4"
        className={`shrink-0 text-[#EAB308] ${className}`}
      >
        <path
          d="M12 2.8l7.4 8.2L12 21.2 4.6 11 12 2.8z"
          fill="currentColor"
          fillOpacity="0.25"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <path
          d="M4.6 11h14.8M12 2.8v18.4"
          stroke="currentColor"
          strokeWidth="1.15"
          strokeOpacity="0.7"
        />
        {sparkles}
      </svg>
    );
  }

  if (tier === 5) {
    // 5 (Average): 5-sided pentagon shield gem with top crown facet (no star)
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        data-testid="score-icon-5"
        className={`shrink-0 text-[#84CC16] ${className}`}
      >
        <path
          d="M12 2.8l7.6 5.4-2.9 11.8H7.3L4.4 8.2 12 2.8z"
          fill="currentColor"
          fillOpacity="0.26"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <path
          d="M12 7.2l3.8 2.8-1.4 5.5H9.6L8.2 10 12 7.2z"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeOpacity="0.8"
          strokeLinejoin="round"
        />
        {sparkles}
      </svg>
    );
  }

  if (tier === 6) {
    // 6 (Fine): 6-sided clean hexagon gem with inner table and corner rays
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        data-testid="score-icon-6"
        className={`shrink-0 text-[#22C55E] ${className}`}
      >
        <path
          d="M12 2.5l7.2 4.3v10.4L12 21.5l-7.2-4.3V6.8L12 2.5z"
          fill="currentColor"
          fillOpacity="0.26"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <path
          d="M12 7.2l3.8 2.3v5L12 16.8l-3.8-2.3v-5L12 7.2z"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeOpacity="0.85"
          strokeLinejoin="round"
        />
        {sparkles}
      </svg>
    );
  }

  if (tier === 7) {
    // 7 (Good): Stepped emerald-cut rectangular baguette with beveled corners
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        data-testid="score-icon-7"
        className={`shrink-0 text-[#10B981] ${className}`}
      >
        <path
          d="M7.5 3h9L20 6.5v11L16.5 21h-9L4 17.5v-11L7.5 3z"
          fill="currentColor"
          fillOpacity="0.28"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <path
          d="M9 7.2h6l1.8 1.8v6L15 16.8H9L7.2 15V9L9 7.2z"
          stroke="#A7F3D0"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M7.5 3L9 7.2M16.5 3L15 7.2M20 6.5L16.8 9M20 17.5L16.8 15M16.5 21L15 16.8M7.5 21L9 16.8M4 17.5L7.2 15M4 6.5L7.2 9"
          stroke="currentColor"
          strokeWidth="1.1"
          strokeOpacity="0.75"
        />
        {sparkles}
      </svg>
    );
  }

  if (tier === 8) {
    // 8 (Very Good): 8-sided princess octagon gem with radiant star-cut facets (Blurple)
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        data-testid="score-icon-8"
        className={`shrink-0 text-[#94A7EB] ${className}`}
      >
        <path
          d="M8.3 2.8h7.4l5.5 5.5v7.4l-5.5 5.5H8.3l-5.5-5.5V8.3l5.5-5.5z"
          fill="#7289DA"
          fillOpacity="0.34"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <path
          d="M12 6.2l5.8 5.8-5.8 5.8L6.2 12 12 6.2z"
          fill="#C7D2FE"
          fillOpacity="0.24"
          stroke="#C7D2FE"
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
        <path
          d="M8.3 2.8L12 6.2l3.7-3.4M21.2 8.3L17.8 12l3.4 3.7M15.7 21.2L12 17.8l-3.7 3.4M2.8 15.7L6.2 12 2.8 8.3"
          stroke="currentColor"
          strokeWidth="1.1"
          strokeOpacity="0.8"
        />
        {sparkles}
      </svg>
    );
  }

  if (tier === 9) {
    // 9 (Great): Multi-faceted bright cyan crystal (clean base at 9.0..9.4, sparkles at 9.5..9.9)
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        data-testid="score-icon-9"
        className={`shrink-0 text-[#06B6D4] ${className}`}
      >
        <path
          d="M12 2.5l7.2 6.3-2.4 7.7L12 21.5l-4.8-5L4.8 8.8 12 2.5z"
          fill="currentColor"
          fillOpacity="0.32"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <path
          d="M12 2.5l2.8 6.3L12 21.5 9.2 8.8 12 2.5zM4.8 8.8h14.4M7.2 16.5h9.6"
          stroke="#A5F3FC"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        {sparkles}
      </svg>
    );
  }

  // 10 (Masterpiece): Brilliant multi-cut cyan diamond with twin 4-point sparkles
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      data-testid="score-icon-10"
      className={`shrink-0 text-[#38BDF8] ${className}`}
    >
      <path
        d="M6.8 5.5h10.4l3.5 4.7L12 20.8 3.3 10.2 6.8 5.5z"
        fill="currentColor"
        fillOpacity="0.34"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path
        d="M3.3 10.2h17.4M6.8 5.5l2.2 4.7L12 20.8l3-10.6 2.2-4.7M12 5.5v15.3"
        stroke="#BAE6FD"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        data-testid="score-icon-sparkles"
        data-sparkle-variant={normalizeSparkleVariant(
          resolvedVariant,
          TIER_10_SPARKLE_VARIANTS.length,
        )}
        d={
          TIER_10_SPARKLE_VARIANTS[
            normalizeSparkleVariant(resolvedVariant, TIER_10_SPARKLE_VARIANTS.length)
          ]
        }
        stroke="#E0F2FE"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
