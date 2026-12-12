import { describe, expect, it } from "vitest";
import {
  collectFansubOptions,
  collectResolutionOptions,
  extractFansubGroup,
  extractResolution,
  extractTorrentSource,
  formatEta,
  formatSpeed,
  isTorrentCompleted,
  parseTorrentSizeBytes,
  sortTorrentItems,
} from "../torrentHelpers";
import type { QBitTorrentInfo, TorrentItem } from "../types";

function makeItem(overrides: Partial<TorrentItem> = {}): TorrentItem {
  return {
    title: "[SubsPlease] Sousou no Frieren - 06 (1080p) [ABC123].mkv",
    category: "Anime - English-translated",
    magnetUrl: "magnet:?xt=urn:btih:111",
    torrentUrl: "https://nyaa.si/download/1.torrent",
    size: "1.4 GiB",
    seeders: 100,
    leechers: 10,
    downloads: 1000,
    publishedAt: "2026-04-10 15:30",
    isTrusted: true,
    isRemake: false,
    ...overrides,
  };
}

describe("torrentHelpers", () => {
  it("extracts fansub release groups and skips non-group tags", () => {
    expect(extractFansubGroup("[SubsPlease] Frieren - 06 (1080p).mkv")).toBe("SubsPlease");
    expect(extractFansubGroup("[Erai-raws] Dungeon Meshi - 12 [720p].mkv")).toBe("Erai-raws");
    expect(extractFansubGroup("[1080p] Some Show Raw.mkv")).toBeNull();
    expect(extractFansubGroup("No Group Prefix 1080p.mkv")).toBeNull();
  });

  it("extracts canonical resolutions including 4K -> 2160p", () => {
    expect(extractResolution("[Judas] Movie (4K HEVC).mkv")).toBe("2160p");
    expect(extractResolution("[SubsPlease] Frieren - 06 (1080p).mkv")).toBe("1080p");
    expect(extractResolution("[Erai-raws] Show [1280x720].mkv")).toBe("720p");
    expect(extractResolution("[Old] Show (480p).avi")).toBe("480p");
    expect(extractResolution("Manga Vol 01.cbz")).toBeNull();
  });

  it("extracts WEB-DL and WEBRip sources across common spelling variants", () => {
    expect(extractTorrentSource("[SubsPlease] Frieren - 06 (1080p) [WEB-DL].mkv")).toBe("WEB-DL");
    expect(extractTorrentSource("Show.S01E01.1080p.CR.WEBDL.H264.mkv")).toBe("WEB-DL");
    expect(extractTorrentSource("Show 01 WEB DL 1080p.mkv")).toBe("WEB-DL");
    expect(extractTorrentSource("[Judas] Show - 01 (1080p WEBRip HEVC).mkv")).toBe("WEBRip");
    expect(extractTorrentSource("[Group] Show - 01 [WEB-Rip][720p].mkv")).toBe("WEBRip");
    expect(extractTorrentSource("Show 01 WEB Rip 1080p.mkv")).toBe("WEBRip");
    expect(extractTorrentSource("[SubsPlease] Frieren - 06 (1080p).mkv")).toBeNull();
    expect(extractTorrentSource("[Group] Movie (BDRip 1080p).mkv")).toBeNull();
  });

  it("collects dynamic fansub and resolution facets with counts", () => {
    const items = [
      makeItem({ title: "[SubsPlease] Show - 01 (1080p).mkv" }),
      makeItem({ title: "[SubsPlease] Show - 01 (720p).mkv" }),
      makeItem({ title: "[Erai-raws] Show - 01 (2160p).mkv" }),
    ];

    expect(collectFansubOptions(items)).toEqual([
      { value: "SubsPlease", label: "SubsPlease", count: 2 },
      { value: "Erai-raws", label: "Erai-raws", count: 1 },
    ]);

    expect(collectResolutionOptions(items)).toEqual([
      { value: "2160p", label: "2160p / 4K", count: 1 },
      { value: "1080p", label: "1080p", count: 1 },
      { value: "720p", label: "720p", count: 1 },
    ]);
  });

  it("parses human torrent sizes and sorts all columns ascending/descending", () => {
    expect(parseTorrentSizeBytes("1.5 GiB")).toBeGreaterThan(parseTorrentSizeBytes("900 MiB"));
    const small = makeItem({ title: "Small", size: "450 MiB", seeders: 20, leechers: 50, downloads: 500, publishedAt: "2026-04-09 10:00" });
    const big = makeItem({ title: "Big", size: "2.1 GiB", seeders: 200, leechers: 5, downloads: 3000, publishedAt: "2026-04-11 10:00" });

    expect(sortTorrentItems([small, big], "size", "desc").map((i) => i.title)).toEqual(["Big", "Small"]);
    expect(sortTorrentItems([small, big], "size", "asc").map((i) => i.title)).toEqual(["Small", "Big"]);
    expect(sortTorrentItems([small, big], "leechers", "desc").map((i) => i.title)).toEqual(["Small", "Big"]);
    expect(sortTorrentItems([small, big], "seeders", "desc").map((i) => i.title)).toEqual(["Big", "Small"]);
    expect(sortTorrentItems([small, big], "downloads", "asc").map((i) => i.title)).toEqual(["Small", "Big"]);
    expect(sortTorrentItems([small, big], "id", "desc").map((i) => i.title)).toEqual(["Big", "Small"]);
  });

  it("formats speed, ETA, and completion state for qBittorrent entries", () => {
    expect(formatSpeed(0)).toBe("0 B/s");
    expect(formatSpeed(5 * 1024 * 1024)).toBe("5.0 MB/s");
    expect(formatEta(8_640_000)).toBe("∞");
    expect(formatEta(185)).toBe("3m 05s");
    expect(formatEta(3720)).toBe("1h 2m");

    const dl: QBitTorrentInfo = {
      hash: "h1",
      name: "Ep 06",
      size: 1000,
      progress: 0.5,
      dlspeed: 100,
      upspeed: 0,
      eta: 10,
      state: "downloading",
      numSeeds: 5,
      numLeechs: 2,
      savePath: "D:\\Anime",
    };
    expect(isTorrentCompleted(dl)).toBe(false);
    expect(isTorrentCompleted({ ...dl, progress: 1.0, state: "uploading" })).toBe(true);
  });
});
