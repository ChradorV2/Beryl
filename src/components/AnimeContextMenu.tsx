import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Download,
  ExternalLink,
  FolderOpen,
  Info,
  Play,
  RefreshCw,
  RotateCcw,
  Shuffle,
  Tag,
  Trash2,
} from "lucide-react";
import { getNextPlayableEpisode } from "../lib/animeHelpers";
import { tauriApi } from "../lib/tauri";
import type { AnimeEntry } from "../lib/types";
import { useAppStore } from "../store/appStore";
import {
  ANIME_TAG_SUGGESTIONS,
  normalizeCustomTags,
  toggleCustomTag,
} from "./CustomTagEditor";

export interface AnimeContextMenuProps {
  entry: AnimeEntry;
  x: number;
  y: number;
  onClose: () => void;
}

export function AnimeContextMenu({ entry, x, y, onClose }: AnimeContextMenuProps) {
  const setSelectedAnimeId = useAppStore((s) => s.setSelectedAnimeId);
  const animeList = useAppStore((s) => s.animeList);
  const openTorrentsSearch = useAppStore((s) => s.openTorrentsSearch);
  const updateAnimeProgress = useAppStore((s) => s.updateAnimeProgress);
  const removeAnimeEntry = useAppStore((s) => s.removeAnimeEntry);
  const refreshAnimeList = useAppStore((s) => s.refreshAnimeList);
  const addToast = useAppStore((s) => s.addToast);

  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = menuRef.current;
    const width = el?.offsetWidth || 236;
    const height = el?.offsetHeight || 340;
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    const maxTop = Math.max(8, window.innerHeight - height - 8);
    setPos({
      left: Math.min(Math.max(8, x), maxLeft),
      top: Math.min(Math.max(8, y), maxTop),
    });
  }, [x, y]);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    const handleScroll = () => onClose();
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [onClose]);

  const sortedLocal = [...entry.localEpisodes].sort((a, b) => a - b);
  const nextLocalEp = getNextPlayableEpisode(entry);
  const lastLocalEp = sortedLocal.length > 0 ? sortedLocal[sortedLocal.length - 1] : null;
  const hasLocalEpisodes = sortedLocal.length > 0;
  const malUrl = entry.malId ? `https://myanimelist.net/anime/${entry.malId}` : null;

  const playEpisodeNumber = async (episodeNum: number) => {
    onClose();
    try {
      const detail = await tauriApi.getAnimeDetail(entry.id);
      const localFile = detail.localFiles.find((f) => f.episodeNumber === episodeNum);
      if (!localFile) {
        addToast({
          title: `Episode ${episodeNum} not found on disk`,
          description: "Try scanning available episodes to refresh local files.",
          variant: "warning",
        });
        return;
      }
      await tauriApi.playLocalEpisode(localFile.filePath);
    } catch (err) {
      addToast({
        title: `Failed to play Episode ${episodeNum}`,
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  };

  const handleOpenFolder = async () => {
    onClose();
    try {
      await tauriApi.openAnimeFolder(entry.id);
    } catch (err) {
      addToast({
        title: "Could not open folder",
        description: err instanceof Error ? err.message : String(err),
        variant: "warning",
      });
    }
  };

  const handleScanEpisodes = async () => {
    onClose();
    try {
      const report = await tauriApi.rescanLibrary();
      await refreshAnimeList();
      addToast({
        title: "Library scan complete",
        description: `Matched ${report.matchedFiles} of ${report.filesScanned} video files.`,
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Library scan failed",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  };

  const handleStartRewatch = async () => {
    onClose();
    try {
      await updateAnimeProgress(entry.id, {
        isRewatching: true,
        episodesWatched: 0,
        status: "watching",
      });
      addToast({
        title: "Started new rewatch",
        description: `${entry.title} reset to Episode 0 (Rewatching).`,
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Failed to start rewatch",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  };

  const quickTags = normalizeCustomTags([
    ...(entry.customTags ?? []),
    ...ANIME_TAG_SUGGESTIONS,
    ...animeList.flatMap((a) => a.customTags ?? []),
  ]).slice(0, 6);

  const handleToggleTag = async (tag: string) => {
    const nextTags = toggleCustomTag(entry.customTags ?? [], tag);
    try {
      await updateAnimeProgress(entry.id, { customTags: nextTags });
    } catch (err) {
      addToast({
        title: "Failed to update tags",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  };

  const handleDelete = async () => {
    onClose();
    if (!window.confirm(`Remove "${entry.title}" from your anime list?`)) {
      return;
    }
    try {
      await tauriApi.deleteAnimeEntry(entry.id);
      removeAnimeEntry(entry.id);
      addToast({
        title: "Removed from Anime List",
        description: entry.title,
        variant: "info",
      });
    } catch (err) {
      addToast({
        title: "Failed to delete anime",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  };

  const itemClass =
    "flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-xs text-[#EDF4F7] transition-colors duration-100 hover:bg-[#1B2933] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent";

  const content = (
    <div
      ref={menuRef}
      role="menu"
      aria-label={`${entry.title} actions`}
      style={{ left: pos.left, top: pos.top }}
      className="mineral-panel fixed z-[70] w-60 overflow-hidden py-1.5 shadow-[0_18px_44px_rgba(3,9,13,0.78)]"
    >
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          setSelectedAnimeId(entry.id);
        }}
        className={itemClass}
      >
        <Info strokeWidth={1.5} className="h-3.5 w-3.5 text-[#5CC2D6]" />
        <span>Information</span>
      </button>

      <button
        type="button"
        role="menuitem"
        disabled={!malUrl}
        onClick={() => {
          onClose();
          if (!malUrl) return;
          void tauriApi.openExternalUrl(malUrl).catch(() => {
            window.open(malUrl, "_blank", "noopener,noreferrer");
          });
        }}
        className={itemClass}
      >
        <ExternalLink strokeWidth={1.5} className="h-3.5 w-3.5 text-[#A1A1A6]" />
        <span>Open on MyAnimeList</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          openTorrentsSearch(entry.title);
        }}
        className={itemClass}
      >
        <Download strokeWidth={1.5} className="h-3.5 w-3.5 text-[#A1A1A6]" />
        <span>Search on Nyaa</span>
      </button>

      <div className="my-1 border-t border-[#76C6D8]/[0.12]" />

      <button
        type="button"
        role="menuitem"
        onClick={() => void handleOpenFolder()}
        className={itemClass}
      >
        <FolderOpen strokeWidth={1.5} className="h-3.5 w-3.5 text-[#A1A1A6]" />
        <span>Open folder</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => void handleScanEpisodes()}
        className={itemClass}
      >
        <RefreshCw strokeWidth={1.5} className="h-3.5 w-3.5 text-[#A1A1A6]" />
        <span>Scan available episodes</span>
      </button>

      <div className="my-1 border-t border-[#76C6D8]/[0.12]" />

      <button
        type="button"
        role="menuitem"
        disabled={nextLocalEp === null}
        onClick={() => {
          if (nextLocalEp !== null) void playEpisodeNumber(nextLocalEp);
        }}
        className={itemClass}
      >
        <Play strokeWidth={1.5} className="h-3.5 w-3.5 text-[#94A7EB]" />
        <span>
          {nextLocalEp !== null ? `Play next episode (#${nextLocalEp})` : "Play next episode"}
        </span>
      </button>

      <button
        type="button"
        role="menuitem"
        disabled={lastLocalEp === null}
        onClick={() => {
          if (lastLocalEp !== null) void playEpisodeNumber(lastLocalEp);
        }}
        className={itemClass}
      >
        <Play strokeWidth={1.5} className="h-3.5 w-3.5 text-[#A1A1A6]" />
        <span>
          {lastLocalEp !== null ? `Play last episode (#${lastLocalEp})` : "Play last episode"}
        </span>
      </button>

      <button
        type="button"
        role="menuitem"
        disabled={!hasLocalEpisodes}
        onClick={() => {
          if (!hasLocalEpisodes) return;
          const randomEp = sortedLocal[Math.floor(Math.random() * sortedLocal.length)];
          void playEpisodeNumber(randomEp);
        }}
        className={itemClass}
      >
        <Shuffle strokeWidth={1.5} className="h-3.5 w-3.5 text-[#A1A1A6]" />
        <span>Play random episode</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => void handleStartRewatch()}
        className={itemClass}
      >
        <RotateCcw strokeWidth={1.5} className="h-3.5 w-3.5 text-[#5CC2D6]" />
        <span>Start new rewatch</span>
      </button>

      <div className="my-1 border-t border-[#76C6D8]/[0.12]" />

      <div className="px-3 py-1.5" data-testid="context-menu-tags">
        <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[#758D9D]">
          <Tag strokeWidth={1.5} className="h-3 w-3 text-[#67D0E4]" />
          <span>Tags</span>
        </div>
        <div className="flex flex-wrap gap-1">
          {quickTags.map((tag) => {
            const active = (entry.customTags ?? []).some(
              (t) => t.toLowerCase() === tag.toLowerCase(),
            );
            return (
              <button
                key={tag}
                type="button"
                role="menuitemcheckbox"
                aria-checked={active}
                onClick={() => void handleToggleTag(tag)}
                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] transition-colors ${
                  active
                    ? "border-[#38A3B8]/50 bg-[#143641] text-[#8CE6F7]"
                    : "border-[#76C6D8]/16 bg-[#0F181F] text-[#9BB0BE] hover:border-[#67D0E4]/40 hover:text-[#EDF4F7]"
                }`}
              >
                {active && <Check strokeWidth={2} className="h-2.5 w-2.5" />}
                <span>{tag}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="my-1 border-t border-[#76C6D8]/[0.12]" />

      <button
        type="button"
        role="menuitem"
        onClick={() => void handleDelete()}
        className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-xs text-[#FCA5A9] transition-colors duration-100 hover:bg-[#3C191D]"
      >
        <Trash2 strokeWidth={1.5} className="h-3.5 w-3.5" />
        <span>Delete from list...</span>
      </button>
    </div>
  );

  return createPortal(content, document.body);
}
