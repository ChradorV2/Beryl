import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AnimeEntry,
  MangaEntry,
  RecommendedAnime,
  RecommendedManga,
} from "../../lib/types";
import { useAppStore } from "../../store/appStore";
import { ForYouPage } from "../ForYouPage";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));

function makeAnimeEntry(): AnimeEntry {
  return {
    id: 1,
    service: "myAnimeList",
    serviceId: "52991",
    malId: 52991,
    title: "Sousou no Frieren",
    titleEnglish: "Frieren: Beyond Journey's End",
    titleNative: null,
    synonyms: [],
    status: "completed",
    episodesWatched: 28,
    episodesTotal: 28,
    score: 9,
    synopsis: "Elven mage journey.",
    genres: ["Adventure", "Fantasy"],
    studio: "Madhouse",
    season: "fall",
    seasonYear: 2023,
    coverUrl: null,
    bannerUrl: null,
    localEpisodes: [],
    notes: null,
    updatedAt: 1000,
  };
}

function makeMangaEntry(): MangaEntry {
  return {
    id: 10,
    service: "myAnimeList",
    serviceId: "2",
    malId: 2,
    title: "Berserk",
    titleEnglish: "Berserk",
    titleNative: null,
    synonyms: [],
    status: "reading",
    chaptersRead: 120,
    chaptersTotal: null,
    volumesRead: 12,
    volumesTotal: 42,
    score: 10,
    synopsis: "Dark fantasy journey.",
    genres: ["Action", "Fantasy"],
    authors: ["Kentaro Miura"],
    mediaType: "manga",
    publishingStatus: "currentlyPublishing",
    startDate: "1989-08-25",
    endDate: null,
    coverUrl: null,
    notes: null,
    updatedAt: 2000,
  };
}

describe("ForYouPage", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    useAppStore.setState({
      activeTab: "forYou",
      animeList: [makeAnimeEntry()],
      mangaList: [makeMangaEntry()],
      settings: null,
      toasts: [],
    });
  });

  it("renders Anime and Manga For You & Similar to recommendations", async () => {
    const animeRec: RecommendedAnime = {
      anime: {
        service: "myAnimeList",
        serviceId: "457",
        malId: 457,
        title: "Mushishi",
        titleEnglish: "Mushishi",
        synopsis: "Wandering spirit master.",
        episodesTotal: 26,
        score: 8.7,
        genres: ["Adventure", "Fantasy"],
        studio: "Artland",
        season: "fall",
        seasonYear: 2005,
        coverUrl: null,
        bannerUrl: null,
      },
      matchPercent: 91,
      reasons: ["Travel", "Melancholy"],
    };

    const mangaRec: RecommendedManga = {
      manga: {
        service: "myAnimeList",
        serviceId: "656",
        malId: 656,
        title: "Vagabond",
        titleEnglish: "Vagabond",
        synopsis: "Samurai path.",
        chaptersTotal: 327,
        volumesTotal: 37,
        score: 9.2,
        genres: ["Action", "Adventure"],
        authors: ["Takehiko Inoue"],
        mediaType: "manga",
        publishingStatus: "onHiatus",
        startDate: "1998-09-03",
        endDate: null,
        coverUrl: null,
      },
      matchPercent: 94,
      reasons: ["Swordplay", "Seinen"],
    };

    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_recommendations_for_user") return Promise.resolve([animeRec]);
      if (cmd === "get_manga_recommendations_for_user") return Promise.resolve([mangaRec]);
      if (cmd === "get_similar_manga") return Promise.resolve([mangaRec]);
      return Promise.resolve([]);
    });

    render(<ForYouPage />);

    await screen.findByRole("heading", { name: "Mushishi" });
    expect(screen.getByText("91% match")).toBeInTheDocument();
    expect(screen.getByText("Travel")).toBeInTheDocument();

    // Switch to Manga tab
    fireEvent.click(screen.getByRole("tab", { name: "Manga" }));
    await screen.findByRole("heading", { name: "Vagabond" });
    expect(screen.getByText("94% match")).toBeInTheDocument();
    expect(screen.getByText("Swordplay")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("get_manga_recommendations_for_user", {
      limit: 18,
    });

    // Switch Manga to Similar to...
    fireEvent.click(screen.getByRole("button", { name: "Similar to..." }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("get_similar_manga", {
        mangaId: 10,
        limit: 18,
      });
    });
  });
});
