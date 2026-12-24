import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  HALF_TIER_SPARKLE_VARIANTS,
  ScoreIcon,
  TIER_10_SPARKLE_VARIANTS,
  getScoreColorClass,
  resolveScoreVisual,
} from "../ScoreIcon";

describe("ScoreIcon half-tier sparkles", () => {
  it("resolves floor tier and half-tier sparkle thresholds matching displayed precision", () => {
    expect(resolveScoreVisual(null)).toEqual({ tier: 0, hasSparkles: false });
    expect(resolveScoreVisual(0)).toEqual({ tier: 0, hasSparkles: false });

    for (let t = 1; t <= 9; t += 1) {
      expect(resolveScoreVisual(t)).toEqual({ tier: t, hasSparkles: false });
      expect(resolveScoreVisual(t + 0.4)).toEqual({ tier: t, hasSparkles: false });
      expect(resolveScoreVisual(t + 0.5)).toEqual({ tier: t, hasSparkles: true });
      expect(resolveScoreVisual(t + 0.9)).toEqual({ tier: t, hasSparkles: true });
    }

    expect(resolveScoreVisual(10)).toEqual({ tier: 10, hasSparkles: true });
    expect(resolveScoreVisual(7.58, 2)).toEqual({ tier: 7, hasSparkles: true });
    expect(resolveScoreVisual(7.47, 2)).toEqual({ tier: 7, hasSparkles: false });
    expect(resolveScoreVisual(9.47, 1)).toEqual({ tier: 9, hasSparkles: true });
    expect(resolveScoreVisual(8.8, 1)).toEqual({ tier: 8, hasSparkles: true });
  });

  it("renders clean base gems for integers 1..9 (including 9) and sparkles for x.5..x.9 and 10", () => {
    for (let t = 1; t <= 9; t += 1) {
      const { unmount } = render(<ScoreIcon score={t} />);
      const svg = screen.getByTestId(`score-icon-${t}`);
      expect(svg.querySelector('[data-testid="score-icon-sparkles"]')).not.toBeInTheDocument();
      unmount();

      const { unmount: unmountHalf } = render(<ScoreIcon score={t + 0.5} />);
      const svgHalf = screen.getByTestId(`score-icon-${t}`);
      expect(svgHalf.querySelector('[data-testid="score-icon-sparkles"]')).toBeInTheDocument();
      unmountHalf();
    }

    render(<ScoreIcon score={10} />);
    const svg10 = screen.getByTestId("score-icon-10");
    expect(svg10.querySelector('[data-testid="score-icon-sparkles"]')).toBeInTheDocument();
  });

  it("uses floor tier for getScoreColorClass so 7.58 stays tier 7 emerald and 8.8 stays tier 8 blurple", () => {
    expect(getScoreColorClass(7.58, 2)).toBe("text-[#10B981]");
    expect(getScoreColorClass(8.8, 1)).toBe("text-[#94A7EB]");
    expect(getScoreColorClass(9.5, 1)).toBe("text-[#06B6D4]");
    expect(getScoreColorClass(10)).toBe("text-[#38BDF8]");
  });

  it("keeps original diagonal sparkle variant (0) and provides 2 distinct position variants chosen randomly", () => {
    const hexLuminance = (hex: string): number => {
      const clean = hex.replace("#", "");
      const r = parseInt(clean.slice(0, 2), 16) / 255;
      const g = parseInt(clean.slice(2, 4), 16) / 255;
      const b = parseInt(clean.slice(4, 6), 16) / 255;
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };

    expect(HALF_TIER_SPARKLE_VARIANTS.length).toBe(3);
    expect(new Set(HALF_TIER_SPARKLE_VARIANTS).size).toBe(3);
    expect(TIER_10_SPARKLE_VARIANTS.length).toBe(3);
    expect(new Set(TIER_10_SPARKLE_VARIANTS).size).toBe(3);

    for (let t = 1; t <= 9; t += 1) {
      const { unmount } = render(<ScoreIcon score={t + 0.5} sparkleVariant={0} />);
      const svg = screen.getByTestId(`score-icon-${t}`);
      const sparkles = svg.querySelector('[data-testid="score-icon-sparkles"]');
      expect(sparkles).toBeInTheDocument();
      expect(sparkles).toHaveAttribute("data-sparkle-variant", "0");

      const d = sparkles?.getAttribute("d") ?? "";
      const moveCoords = Array.from(d.matchAll(/M([\d.]+)\s+([\d.]+)/g)).map((m) => ({
        x: Number(m[1]),
        y: Number(m[2]),
      }));
      expect(moveCoords.length).toBeGreaterThanOrEqual(4);

      const hasTopRight = moveCoords.some((p) => p.x > 16 && p.y < 8);
      const hasBottomLeft = moveCoords.some((p) => p.x < 8 && p.y > 16);
      const hasTopLeft = moveCoords.some((p) => p.x < 8 && p.y < 8);

      expect(hasTopRight).toBe(true);
      expect(hasBottomLeft).toBe(true);
      expect(hasTopLeft).toBe(false);

      const stroke = sparkles?.getAttribute("stroke") ?? "";
      expect(hexLuminance(stroke)).toBeGreaterThan(0.84);
      expect(Number(sparkles?.getAttribute("stroke-width") ?? "0")).toBeGreaterThanOrEqual(1.6);

      unmount();
    }

    // Random selection picks across all 3 variants and stays stable across re-renders
    const randomSpy = vi.spyOn(Math, "random");
    try {
      const seenHalfPaths = new Set<string>();
      const seenTenPaths = new Set<string>();
      for (const sample of [0.05, 0.5, 0.9]) {
        randomSpy.mockReturnValue(sample);
        const { rerender, unmount } = render(<ScoreIcon score={8.5} />);
        const pathBefore = screen
          .getByTestId("score-icon-8")
          .querySelector('[data-testid="score-icon-sparkles"]')
          ?.getAttribute("d");
        expect(pathBefore).toBeTruthy();
        seenHalfPaths.add(pathBefore!);

        // Re-render should keep the initially chosen variant
        randomSpy.mockReturnValue(0.0);
        rerender(<ScoreIcon score={8.5} />);
        const pathAfter = screen
          .getByTestId("score-icon-8")
          .querySelector('[data-testid="score-icon-sparkles"]')
          ?.getAttribute("d");
        expect(pathAfter).toBe(pathBefore);
        unmount();

        randomSpy.mockReturnValue(sample);
        const { unmount: unmount10 } = render(<ScoreIcon score={10} />);
        const tenPath = screen
          .getByTestId("score-icon-10")
          .querySelector('[data-testid="score-icon-sparkles"]')
          ?.getAttribute("d");
        expect(tenPath).toBeTruthy();
        seenTenPaths.add(tenPath!);
        unmount10();
      }
      expect(seenHalfPaths.size).toBe(3);
      expect(seenTenPaths.size).toBe(3);
    } finally {
      randomSpy.mockRestore();
    }
  });
});
