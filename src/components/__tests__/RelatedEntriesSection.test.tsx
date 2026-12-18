import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AnimeEntry, MangaEntry, RelatedMediaItem } from "../../lib/types";
import { useAppStore } from "../../store/appStore";
import { RelatedEntriesSection, openRelatedMediaInApp } from "../RelatedEntriesSection";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));

function makeAnime(overrides: Partial<AnimeEntry> = {}): AnimeEntry {
  return {
    id: 101,
    service: "myAnimeList",
    serviceId: "52991",
    malId: 52991,
    title: "Sousou no Frieren",
    titleEnglish: "Frieren: Beyond Journey's End",
    titleNative: null,
    synonyms: [],
    status: "watching",
    episodesWatched: 12,
    episodesTotal: 28,
    score: 9,
    meanScore: 9.3,
    synopsis: null,
    genres: ["Adventure"],
    studio: "Madhouse",
    season: "fall",
    seasonYear: 2023,
    coverUrl: null,
    bannerUrl: null,
    localEpisodes: [],
    notes: null,
    updatedAt: 1_700_000_000,
    airingStatus: "finishedAiring",
    startDate: "2023-09-29",
    endDate: "2024-03-22",
    nextAiringEpisode: null,
    nextAiringAt: null,
    isRewatching: false,
    numTimesRewatched: 0,
    userFinishDate: null,
    ...overrides,
  };
}

const TRACKED_ANIME_REL: RelatedMediaItem = {
  relation: "Sequel",
  mediaType: "anime",
  malId: 52991,
  title: "Sousou no Frieren",
  url: "https://myanimelist.net/anime/52991",
  coverUrl: null,
  format: "TV",
};

const UNTRACKED_MANGA_REL: RelatedMediaItem = {
  relation: "Adaptation",
  mediaType: "manga",
  malId: 126287,
  title: "Sousou no Frieren (Manga)",
  url: "https://myanimelist.net/manga/126287",
  coverUrl: null,
  format: "Manga",
};

describe("RelatedEntriesSection", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
    useAppStore.setState({
      animeList: [makeAnime()],
      mangaList: [] as MangaEntry[],
      selectedAnimeId: 1,
      selectedMangaId: null,
      previewCatalogAnime: null,
      previewCatalogManga: null,
      settings: null,
      toasts: [],
    });
  });

  it("opens in-app card view on left-click (detail modal for tracked, preview modal for untracked) without opening MAL", () => {
    render(
      <RelatedEntriesSection
        items={[TRACKED_ANIME_REL, UNTRACKED_MANGA_REL]}
        isLoading={false}
        animeList={[makeAnime()]}
        mangaList={[]}
        onSelect={openRelatedMediaInApp}
      />,
    );

    // Left-click tracked anime -> selects AnimeDetailModal
    fireEvent.click(screen.getByRole("button", { name: /Sequel.*Sousou no Frieren$/i }));
    expect(useAppStore.getState().selectedAnimeId).toBe(101);
    expect(invokeMock).not.toHaveBeenCalledWith("open_external_url", expect.anything());

    // Left-click untracked manga -> closes anime detail and opens CatalogPreviewModal
    fireEvent.click(
      screen.getByRole("button", { name: /Adaptation.*Sousou no Frieren \(Manga\)/i }),
    );
    expect(useAppStore.getState().selectedAnimeId).toBeNull();
    expect(useAppStore.getState().previewCatalogManga?.malId).toBe(126287);
    expect(useAppStore.getState().previewCatalogManga?.title).toBe("Sousou no Frieren (Manga)");
    expect(invokeMock).not.toHaveBeenCalledWith("open_external_url", expect.anything());
  });

  it("opens MyAnimeList externally on middle-click", async () => {
    render(
      <RelatedEntriesSection
        items={[UNTRACKED_MANGA_REL]}
        isLoading={false}
        animeList={[]}
        mangaList={[]}
        onSelect={openRelatedMediaInApp}
      />,
    );

    const card = screen.getByRole("button", { name: /Sousou no Frieren \(Manga\)/i });
    fireEvent(card, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("open_external_url", {
        url: "https://myanimelist.net/manga/126287",
      });
    });
  });

  it("opens Beryl context menu on right-click instead of browser default menu", () => {
    render(
      <RelatedEntriesSection
        items={[TRACKED_ANIME_REL, UNTRACKED_MANGA_REL]}
        isLoading={false}
        animeList={[makeAnime()]}
        mangaList={[]}
        onSelect={openRelatedMediaInApp}
      />,
    );

    // Right-click tracked anime -> AnimeContextMenu
    const trackedCard = screen.getByRole("button", { name: /Sousou no Frieren$/i });
    const trackedEvt = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 120,
      clientY: 140,
    });
    fireEvent(trackedCard, trackedEvt);
    expect(trackedEvt.defaultPrevented).toBe(true);
    expect(screen.getByRole("menu", { name: /Sousou no Frieren actions/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Search on Nyaa/i })).toBeInTheDocument();

    // Right-click untracked manga -> Beryl context menu with View Details + Add + Open on MAL
    const untrackedCard = screen.getByRole("button", { name: /Sousou no Frieren \(Manga\)/i });
    const untrackedEvt = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 160,
      clientY: 180,
    });
    fireEvent(untrackedCard, untrackedEvt);
    expect(untrackedEvt.defaultPrevented).toBe(true);
    expect(
      screen.getByRole("menu", { name: /Sousou no Frieren \(Manga\) actions/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /View Details/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Open on MyAnimeList/i })).toBeInTheDocument();
  });
});
