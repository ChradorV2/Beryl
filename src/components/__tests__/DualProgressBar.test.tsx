import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DualProgressBar } from "../DualProgressBar";

describe("DualProgressBar", () => {
  it("renders a single main bar with nested positioned segments for non-contiguous local episodes", () => {
    render(<DualProgressBar watched={5} total={12} localEpisodes={[6, 7, 8]} />);

    const bar = screen.getByTestId("dual-progress-bar");
    expect(bar).toBeInTheDocument();

    const watchedBar = screen.getByTestId("watched-fill");
    expect(watchedBar).toHaveStyle({ width: `${(5 / 12) * 100}%` });

    const segments = screen.getAllByTestId("local-episode-segment");
    expect(segments).toHaveLength(1);
    expect(segments[0]).toHaveStyle({
      left: `${(5 / 12) * 100}%`,
      width: `${(3 / 12) * 100}%`,
    });

    expect(bar).toHaveAttribute(
      "title",
      "Watched: 5 / 12 · On disk: 3 episodes (Ep 6–8)",
    );
  });

  it("handles gapped local episodes and unknown total episodes cleanly", () => {
    render(<DualProgressBar watched={2} total={null} localEpisodes={[1, 2, 5, 6]} />);

    const bar = screen.getByTestId("dual-progress-bar");
    // Unknown total denominator: max(2, 6, 12) + 2 = 14
    const denominator = 14;
    expect(screen.getByTestId("watched-fill")).toHaveStyle({
      width: `${(2 / denominator) * 100}%`,
    });

    const segments = screen.getAllByTestId("local-episode-segment");
    expect(segments).toHaveLength(2);
    expect(segments[0]).toHaveStyle({
      left: "0%",
      width: `${(2 / denominator) * 100}%`,
    });
    expect(segments[1]).toHaveStyle({
      left: `${(4 / denominator) * 100}%`,
      width: `${(2 / denominator) * 100}%`,
    });

    expect(bar).toHaveAttribute(
      "title",
      "Watched: 2 / ? · On disk: 4 episodes (Ep 1–2, Ep 5–6) · Missing: Ep 3–4",
    );
    const gapSegments = screen.getAllByTestId("local-episode-gap-segment");
    expect(gapSegments).toHaveLength(1);
    expect(gapSegments[0]).toHaveStyle({
      left: `${((3 - 1) / 14) * 100}%`,
      width: `${(2 / 14) * 100}%`,
    });
  });

  it("renders zero segments and omits range parentheses when no episodes are on disk", () => {
    render(<DualProgressBar watched={5} total={12} localEpisodes={[]} />);

    expect(screen.queryAllByTestId("local-episode-segment")).toHaveLength(0);
    expect(screen.getByTestId("dual-progress-bar")).toHaveAttribute(
      "title",
      "Watched: 5 / 12 · On disk: 0 episodes",
    );
  });

  it("formats singular episode ranges and deduplicates unsorted local episodes", () => {
    render(<DualProgressBar watched={14} total={12} localEpisodes={[4, 4, 0, -1]} />);

    expect(screen.getByTestId("watched-fill")).toHaveStyle({ width: "100%" });
    const segments = screen.getAllByTestId("local-episode-segment");
    expect(segments).toHaveLength(1);
    expect(segments[0]).toHaveStyle({
      left: `${(3 / 12) * 100}%`,
      width: `${(1 / 12) * 100}%`,
    });
    expect(screen.getByTestId("dual-progress-bar")).toHaveAttribute(
      "title",
      "Watched: 14 / 12 · On disk: 1 episode (Ep 4)",
    );
  });
});
