import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  BookOpen,
  Check,
  Download,
  ExternalLink,
  Info,
  Plus,
  RotateCcw,
  Tag,
  Trash2,
} from "lucide-react";
import { tauriApi } from "../lib/tauri";
import type { MangaEntry } from "../lib/types";
import { useAppStore } from "../store/appStore";
import {
  MANGA_TAG_SUGGESTIONS,
  normalizeCustomTags,
  toggleCustomTag,
} from "./CustomTagEditor";

export interface MangaContextMenuProps {
  entry: MangaEntry;
  x: number;
  y: number;
  onClose: () => void;
}

export function MangaContextMenu({ entry, x, y, onClose }: MangaContextMenuProps) {
  const setSelectedMangaId = useAppStore((s) => s.setSelectedMangaId);
  const mangaList = useAppStore((s) => s.mangaList);
  const openTorrentsSearch = useAppStore((s) => s.openTorrentsSearch);
  const updateMangaProgress = useAppStore((s) => s.updateMangaProgress);
  const removeMangaEntry = useAppStore((s) => s.removeMangaEntry);
  const addToast = useAppStore((s) => s.addToast);

  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = menuRef.current;
    const width = el?.offsetWidth || 236;
    const height = el?.offsetHeight || 300;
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

  const malUrl = entry.malId ? `https://myanimelist.net/manga/${entry.malId}` : null;
  const readUrl = entry.readUrl?.trim() || null;
  const canIncrementChapter =
    entry.chaptersTotal === null ||
    entry.chaptersTotal === 0 ||
    entry.chaptersRead < entry.chaptersTotal;
  const canIncrementVolume =
    entry.volumesTotal === null ||
    entry.volumesTotal === 0 ||
    entry.volumesRead < entry.volumesTotal;

  const handleOpenExternal = (url: string) => {
    void tauriApi.openExternalUrl(url).catch(() => {
      window.open(url, "_blank", "noopener,noreferrer");
    });
  };

  const handleIncrementChapter = async () => {
    onClose();
    if (!canIncrementChapter) return;
    try {
      await updateMangaProgress(entry.id, { chaptersRead: entry.chaptersRead + 1 });
    } catch (err) {
      addToast({
        title: "Failed to update chapter",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  };

  const handleIncrementVolume = async () => {
    onClose();
    if (!canIncrementVolume) return;
    try {
      await updateMangaProgress(entry.id, { volumesRead: entry.volumesRead + 1 });
    } catch (err) {
      addToast({
        title: "Failed to update volume",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  };

  const handleStartReread = async () => {
    onClose();
    try {
      await updateMangaProgress(entry.id, {
        isRereading: true,
        chaptersRead: 0,
        volumesRead: 0,
        status: "reading",
      });
      addToast({
        title: "Started new reread",
        description: `${entry.title} reset to Chapter 0 (Rereading).`,
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Failed to start reread",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  };

  const quickTags = normalizeCustomTags([
    ...(entry.customTags ?? []),
    ...MANGA_TAG_SUGGESTIONS,
    ...mangaList.flatMap((m) => m.customTags ?? []),
  ]).slice(0, 6);

  const handleToggleTag = async (tag: string) => {
    const nextTags = toggleCustomTag(entry.customTags ?? [], tag);
    try {
      await updateMangaProgress(entry.id, { customTags: nextTags });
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
    if (!window.confirm(`Remove "${entry.title}" from your manga list?`)) {
      return;
    }
    try {
      await tauriApi.deleteMangaEntry(entry.id);
      removeMangaEntry(entry.id);
      addToast({
        title: "Removed from Manga List",
        description: entry.title,
        variant: "info",
      });
    } catch (err) {
      addToast({
        title: "Failed to delete manga",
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
          setSelectedMangaId(entry.id);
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
          if (malUrl) handleOpenExternal(malUrl);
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
          openTorrentsSearch(entry.title, "3_1");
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
        disabled={!readUrl}
        onClick={() => {
          onClose();
          if (readUrl) handleOpenExternal(readUrl);
        }}
        className={itemClass}
      >
        <BookOpen strokeWidth={1.5} className="h-3.5 w-3.5 text-[#72E3AD]" />
        <span>{readUrl ? "Read" : "Read (no reader URL)"}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        disabled={!canIncrementChapter}
        onClick={() => void handleIncrementChapter()}
        className={itemClass}
      >
        <Plus strokeWidth={1.75} className="h-3.5 w-3.5 text-[#5CC2D6]" />
        <span>+1 Ch (Ch {entry.chaptersRead + 1})</span>
      </button>

      <button
        type="button"
        role="menuitem"
        disabled={!canIncrementVolume}
        onClick={() => void handleIncrementVolume()}
        className={itemClass}
      >
        <Plus strokeWidth={1.75} className="h-3.5 w-3.5 text-[#ECC06D]" />
        <span>+1 Vol (Vol {entry.volumesRead + 1})</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => void handleStartReread()}
        className={itemClass}
      >
        <RotateCcw strokeWidth={1.5} className="h-3.5 w-3.5 text-[#5CC2D6]" />
        <span>Start new reread</span>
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
