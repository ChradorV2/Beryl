import type { ComponentType } from "react";
import {
  BarChart3,
  BookMarked,
  BookOpen,
  Compass,
  Download,
  History,
  Library,
  PanelLeftClose,
  PanelLeftOpen,
  PlayCircle,
  Settings,
  Sparkles,
} from "lucide-react";
import {
  formatSpeed,
  isTorrentCompleted,
  isTorrentPaused,
} from "../lib/torrentHelpers";
import type { NavTab } from "../lib/types";
import { useAppStore } from "../store/appStore";

interface NavItemConfig {
  id: NavTab;
  label: string;
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
}

const PRIMARY_NAV: NavItemConfig[] = [
  { id: "currentlyWatching", label: "Currently Watching", icon: PlayCircle },
  { id: "animeList", label: "Anime List", icon: Library },
];

const MANGA_NAV: NavItemConfig[] = [
  { id: "currentlyReading", label: "Currently Reading", icon: BookOpen },
  { id: "mangaList", label: "Manga List", icon: BookMarked },
];

const OVERVIEW_NAV: NavItemConfig[] = [
  { id: "history", label: "History", icon: History },
  { id: "statistics", label: "Statistics", icon: BarChart3 },
];

const DISCOVERY_NAV: NavItemConfig[] = [
  { id: "discover", label: "Discover", icon: Compass },
  { id: "forYou", label: "For You", icon: Sparkles },
  { id: "torrents", label: "Torrents", icon: Download },
];

export function Sidebar() {
  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const collapsed = useAppStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const animeList = useAppStore((s) => s.animeList);
  const mangaList = useAppStore((s) => s.mangaList);
  const playbackState = useAppStore((s) => s.playbackState);
  const qbitDownloads = useAppStore((s) => s.qbitDownloads);
  const openTorrentsDownloads = useAppStore((s) => s.openTorrentsDownloads);

  const watchingCount = animeList.filter((a) => a.status === "watching").length;
  const readingCount = mangaList.filter((m) => m.status === "reading").length;
  const activeDownloads = qbitDownloads.filter((d) => !isTorrentCompleted(d));
  const totalDownloadSpeed = activeDownloads.reduce((sum, item) => sum + Math.max(0, item.dlspeed), 0);
  const overallProgress =
    activeDownloads.length > 0
      ? activeDownloads.reduce((sum, item) => sum + Math.min(1, Math.max(0, item.progress)), 0) /
        activeDownloads.length
      : 0;

  const renderItem = (item: NavItemConfig) => {
    const Icon = item.icon;
    const isActive = activeTab === item.id;
    const showWatchingMeta = item.id === "currentlyWatching";
    const showReadingMeta = item.id === "currentlyReading";

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => setActiveTab(item.id)}
        title={collapsed ? item.label : undefined}
        aria-label={item.label}
        aria-current={isActive ? "page" : undefined}
        className={`group relative flex h-9 w-full items-center gap-2 rounded-lg px-3 text-sm font-normal transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5CC2D6]/60 ${
          collapsed ? "justify-center px-0" : ""
        } ${
          isActive
            ? "bg-[#232325] font-medium text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
            : "text-[#A1A1A6] hover:bg-[#19191B] hover:text-[#EDEDED]"
        }`}
      >
        {isActive && (
          <span
            aria-hidden="true"
            className="absolute top-2 bottom-2 left-0 w-0.5 rounded-r bg-[#38A3B8]"
          />
        )}
        <span className="flex h-4 w-4 shrink-0 items-center justify-center">
          <Icon
            strokeWidth={1.5}
            className={`h-4 w-4 transition-colors duration-150 ${
              isActive
                ? "text-[#5CC2D6]"
                : "text-[#85858B] group-hover:text-[#A1A1A6]"
            }`}
          />
        </span>
        {!collapsed && (
          <>
            <span className="truncate">{item.label}</span>
            {showWatchingMeta && (playbackState || watchingCount > 0) && (
              <span className="ml-auto flex items-center gap-2 font-mono text-xs tabular-nums">
                {playbackState && (
                  <span
                    aria-label="Playing"
                    className="h-1.5 w-1.5 rounded-full bg-[#38A3B8]"
                  />
                )}
                {watchingCount > 0 && (
                  <span className={isActive ? "text-[#EDEDED]" : "text-[#85858B]"}>
                    {watchingCount}
                  </span>
                )}
              </span>
            )}
            {showReadingMeta && readingCount > 0 && (
              <span
                className={`ml-auto font-mono text-xs tabular-nums ${
                  isActive ? "text-[#EDEDED]" : "text-[#85858B]"
                }`}
              >
                {readingCount}
              </span>
            )}
          </>
        )}
      </button>
    );
  };

  return (
    <aside
      aria-label="Primary Navigation"
      className={`flex h-full shrink-0 flex-col border-r border-[#EDEDED]/[0.08] bg-[#0F0F10] ${
        collapsed ? "w-16" : "w-60"
      }`}
    >
      <div
        className={`flex h-14 shrink-0 items-center border-b border-[#EDEDED]/[0.08] ${
          collapsed ? "justify-center px-2" : "justify-between px-4"
        }`}
      >
        {!collapsed && (
          <div className="flex min-w-0 items-center gap-2.5">
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="h-5 w-5 shrink-0"
              fill="none"
            >
              <polygon points="12,1.5 21,6.75 21,17.25 12,22.5 3,17.25 3,6.75" fill="#182C36" />
              <polygon points="12,1.5 3,6.75 7.5,9.35 12,6.75" fill="#7DE0F2" />
              <polygon points="12,1.5 21,6.75 16.5,9.35 12,6.75" fill="#4BB5CA" />
              <polygon points="3,6.75 3,17.25 7.5,14.65 7.5,9.35" fill="#38A3B8" />
              <polygon points="21,6.75 21,17.25 16.5,14.65 16.5,9.35" fill="#5D8ED3" />
              <polygon points="3,17.25 12,22.5 12,17.25 7.5,14.65" fill="#236476" />
              <polygon points="21,17.25 12,22.5 12,17.25 16.5,14.65" fill="#7289DA" />
              <polygon points="10.2,9.1 15.2,12 10.2,12" fill="#E8FAFD" />
              <polygon points="10.2,12 15.2,12 10.2,14.9" fill="#8CDDF0" />
            </svg>
            <span className="truncate text-base font-medium tracking-tight leading-none text-[#EDEDED]">
              Beryl
            </span>
          </div>
        )}
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-[#85858B] transition-colors duration-150 hover:bg-[#19191B] hover:text-[#EDEDED] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5CC2D6]/60"
        >
          {collapsed ? (
            <PanelLeftOpen strokeWidth={1.5} className="h-4 w-4" />
          ) : (
            <PanelLeftClose strokeWidth={1.5} className="h-4 w-4" />
          )}
        </button>
      </div>

      <nav className="flex flex-1 flex-col overflow-y-auto px-3 py-4">
        {!collapsed && (
          <div className="mb-2 px-3 text-xs font-normal text-[#85858B]">
            Anime
          </div>
        )}
        <div className="space-y-1">{PRIMARY_NAV.map(renderItem)}</div>

        {!collapsed ? (
          <div className="mt-6 mb-2 px-3 text-xs font-normal text-[#85858B]">
            Manga
          </div>
        ) : (
          <div className="my-4 border-t border-[#EDEDED]/[0.08]" />
        )}
        <div className="space-y-1">{MANGA_NAV.map(renderItem)}</div>

        {!collapsed ? (
          <div className="mt-6 mb-2 px-3 text-xs font-normal text-[#85858B]">
            Overview
          </div>
        ) : (
          <div className="my-4 border-t border-[#EDEDED]/[0.08]" />
        )}
        <div className="space-y-1">{OVERVIEW_NAV.map(renderItem)}</div>

        {!collapsed ? (
          <div className="mt-6 mb-2 px-3 text-xs font-normal text-[#85858B]">
            Discover
          </div>
        ) : (
          <div className="my-4 border-t border-[#EDEDED]/[0.08]" />
        )}

        <div className="space-y-1">{DISCOVERY_NAV.map(renderItem)}</div>
      </nav>

      {activeDownloads.length > 0 && (
        <div className="border-t border-[#EDEDED]/[0.08] px-3 py-2.5">
          {collapsed ? (
            <button
              type="button"
              data-testid="sidebar-downloads-widget"
              onClick={openTorrentsDownloads}
              title={`Downloading ${activeDownloads.length} item${
                activeDownloads.length === 1 ? "" : "s"
              } (${Math.round(overallProgress * 100)}%${
                totalDownloadSpeed > 0 ? ` · ${formatSpeed(totalDownloadSpeed)}` : ""
              })`}
              aria-label={`Open active downloads (${activeDownloads.length})`}
              className="relative flex h-10 w-full flex-col items-center justify-center gap-1 rounded-lg border border-[#38A3B8]/25 bg-[#141415] px-1.5 text-[#5CC2D6] transition-colors duration-150 hover:border-[#38A3B8]/45 hover:bg-[#19191B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5CC2D6]/60"
            >
              <div className="relative flex items-center justify-center">
                <Download strokeWidth={1.5} className="h-3.5 w-3.5" />
                <span className="ml-1 font-mono text-[10px] font-medium tabular-nums text-[#EDEDED]">
                  {activeDownloads.length}
                </span>
              </div>
              <div className="h-1 w-full overflow-hidden rounded-full bg-[#233A40]">
                <div
                  className="h-full rounded-full bg-[#38A3B8]"
                  style={{ width: `${Math.round(overallProgress * 100)}%` }}
                />
              </div>
            </button>
          ) : (
            <button
              type="button"
              data-testid="sidebar-downloads-widget"
              onClick={openTorrentsDownloads}
              aria-label={`Open active downloads (${activeDownloads.length})`}
              className="w-full rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] p-2.5 text-left transition-colors duration-150 hover:border-[#38A3B8]/35 hover:bg-[#19191B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5CC2D6]/60"
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="flex items-center gap-1.5 font-medium text-[#EDEDED]">
                  <Download strokeWidth={1.5} className="h-3.5 w-3.5 text-[#5CC2D6]" />
                  <span>Downloading</span>
                  <span className="rounded bg-[#232325] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#A1A1A6]">
                    {activeDownloads.length}
                  </span>
                </span>
                <span className="font-mono text-[10px] tabular-nums text-[#5CC2D6]">
                  {formatSpeed(totalDownloadSpeed)}
                </span>
              </div>

              <div className="mt-2 space-y-2">
                {activeDownloads.slice(0, 2).map((item) => {
                  const pct = Math.min(100, Math.max(0, Math.round(item.progress * 100)));
                  const paused = isTorrentPaused(item);
                  return (
                    <div key={item.hash} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="truncate text-[#A1A1A6]" title={item.name}>
                          {item.name}
                        </span>
                        <span
                          className={`shrink-0 font-mono text-[10px] tabular-nums ${
                            paused ? "text-[#D9A14A]" : "text-[#EDEDED]"
                          }`}
                        >
                          {pct}%
                        </span>
                      </div>
                      <div className="h-1 w-full overflow-hidden rounded-full bg-[#233A40]">
                        <div
                          className={`h-full rounded-full ${
                            paused ? "bg-[#D9A14A]" : "bg-[#38A3B8]"
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
                {activeDownloads.length > 2 && (
                  <p className="font-mono text-[10px] text-[#85858B]">
                    +{activeDownloads.length - 2} more in queue
                  </p>
                )}
              </div>
            </button>
          )}
        </div>
      )}

      <div className="border-t border-[#EDEDED]/[0.08] p-3">
        {renderItem({ id: "settings", label: "Settings", icon: Settings })}
      </div>
    </aside>
  );
}
