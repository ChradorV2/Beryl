import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ScoreIcon, getScoreColorClass, resolveScoreVisual } from "../ScoreIcon";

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
});
