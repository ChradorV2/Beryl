import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ReliablePoster, clearPosterCacheForTesting } from "../ReliablePoster";

const invokeMock = vi.fn();
const convertFileSrcMock = vi.fn((path: string) => `asset://localhost/${encodeURIComponent(path)}`);

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) => convertFileSrcMock(path),
}));

describe("ReliablePoster", () => {
  beforeEach(() => {
    clearPosterCacheForTesting();
    invokeMock.mockReset();
    convertFileSrcMock.mockClear();
  });

  it("renders deterministic typographic fallback without an img element when coverUrl is null", () => {
    render(<ReliablePoster coverUrl={null} title="Sousou no Frieren" />);

    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByTestId("poster-fallback")).toBeInTheDocument();
    expect(screen.getByText("SF")).toBeInTheDocument();
    expect(screen.getByText("Sousou no Frieren")).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("shows shimmer while loading, resolves cached image via IPC, and renders converted asset src", async () => {
    let resolvePath!: (value: string | null) => void;
    invokeMock.mockImplementation(
      () =>
        new Promise<string | null>((resolve) => {
          resolvePath = resolve;
        }),
    );

    render(
      <ReliablePoster
        coverUrl="https://cdn.example.com/frieren.jpg"
        title="Sousou no Frieren"
      />,
    );

    expect(screen.getByTestId("poster-shimmer")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("get_cached_image", {
      url: "https://cdn.example.com/frieren.jpg",
    });

    resolvePath("C:\\Users\\test\\AppData\\Local\\AnimeTracker\\cache\\images\\abc.jpg");

    const img = await screen.findByRole("img", { name: "Sousou no Frieren" });
    expect(img).toHaveAttribute(
      "src",
      "asset://localhost/C%3A%5CUsers%5Ctest%5CAppData%5CLocal%5CAnimeTracker%5Ccache%5Cimages%5Cabc.jpg",
    );
    expect(screen.queryByTestId("poster-shimmer")).not.toBeInTheDocument();
  });

  it("deduplicates IPC calls for the same coverUrl using the in-memory cache", async () => {
    invokeMock.mockResolvedValue("C:\\cache\\shared.jpg");

    const { unmount } = render(
      <ReliablePoster coverUrl="https://cdn.example.com/shared.jpg" title="Mob Psycho 100" />,
    );
    await screen.findByRole("img", { name: "Mob Psycho 100" });
    unmount();

    render(
      <ReliablePoster coverUrl="https://cdn.example.com/shared.jpg" title="Mob Psycho 100" />,
    );
    await screen.findByRole("img", { name: "Mob Psycho 100" });

    expect(invokeMock).toHaveBeenCalledTimes(1);
  });

  it("renders typographic fallback when IPC returns null or image fails to load", async () => {
    invokeMock.mockResolvedValueOnce(null);
    const { rerender } = render(
      <ReliablePoster coverUrl="https://cdn.example.com/missing.jpg" title="Dandadan" />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("poster-fallback")).toBeInTheDocument();
    });
    expect(screen.queryByRole("img")).not.toBeInTheDocument();

    invokeMock.mockResolvedValueOnce("C:\\cache\\broken.jpg");
    rerender(
      <ReliablePoster coverUrl="https://cdn.example.com/broken.jpg" title="Dandadan" />,
    );

    const img = await screen.findByRole("img", { name: "Dandadan" });
    fireEvent.error(img);

    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByTestId("poster-fallback")).toBeInTheDocument();
  });
});
