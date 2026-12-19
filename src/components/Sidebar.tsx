import type { ComponentType } from "react";
import {
  ArrowUpCircle,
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
  const updateInfo = useAppStore((s) => s.updateInfo);
  const updateBannerVisible = useAppStore((s) => s.updateBannerVisible);
  const dismissUpdateBanner = useAppStore((s) => s.dismissUpdateBanner);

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
        title={item.label}
        aria-label={item.label}
        aria-current={isActive ? "page" : undefined}
        className={`group relative flex h-9 w-full items-center gap-2.5 text-sm transition-colors duration-150 ${
          collapsed
            ? "justify-center px-0"
            : "justify-center px-0 md:justify-start md:px-3"
        } ${
          isActive
            ? "mineral-nav-active font-display font-semibold text-[#F1FAFC]"
            : "rounded-md font-normal text-[#9BB0BE] hover:bg-[#142029] hover:text-[#EDF4F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#67D0E4]/75"
        }`}
      >
        <span className="flex h-4 w-4 shrink-0 items-center justify-center">
          <Icon
            strokeWidth={1.5}
            className={`h-4 w-4 transition-colors duration-150 ${
              isActive
                ? "text-[#79E1F4]"
                : "text-[#758D9D] group-hover:text-[#A9C2D0]"
            }`}
          />
        </span>
        {!collapsed && (
          <>
            <span className="hidden truncate md:inline">{item.label}</span>
            {showWatchingMeta && (playbackState || watchingCount > 0) && (
              <span className="ml-auto hidden items-center gap-2 font-mono text-xs tabular-nums md:flex">
                {playbackState && (
                  <span
                    aria-label="Playing"
                    className="h-1.5 w-1.5 rotate-45 bg-[#5CC2D6]"
                  />
                )}
                {watchingCount > 0 && (
                  <span className={isActive ? "text-[#8CE6F7]" : "text-[#758D9D]"}>
                    {watchingCount}
                  </span>
                )}
              </span>
            )}
            {showReadingMeta && readingCount > 0 && (
              <span
                className={`ml-auto hidden font-mono text-xs tabular-nums md:inline ${
                  isActive ? "text-[#8CE6F7]" : "text-[#758D9D]"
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
      className={`flex h-full shrink-0 flex-col border-r border-[#76C6D8]/[0.13] bg-[#0A1014] ${
        collapsed ? "w-16" : "w-14 md:w-60"
      }`}
    >
      <div
        data-tauri-drag-region
        className={`flex h-14 shrink-0 items-center border-b border-[#76C6D8]/[0.12] select-none ${
          collapsed
            ? "justify-center px-2"
            : "justify-center px-2 md:justify-between md:px-4"
        }`}
      >
        {!collapsed && (
          <div data-tauri-drag-region className="flex min-w-0 items-center gap-2.5">
            <svg
              aria-hidden="true"
              data-tauri-drag-region
              data-testid="sidebar-brand-icon"
              viewBox="0 0 24 24"
              className="h-8 w-8 shrink-0"
              fill="none"
            >
              <polygon points="12,0.75 21.75,6.38 21.75,17.62 12,23.25 2.25,17.62 2.25,6.38" fill="#182C36" />
              <polygon points="12,0.75 2.25,6.38 7.12,9.2 12,6.38" fill="#7DE0F2" />
              <polygon points="12,0.75 21.75,6.38 16.88,9.2 12,6.38" fill="#4BB5CA" />
              <polygon points="2.25,6.38 2.25,17.62 7.12,14.8 7.12,9.2" fill="#38A3B8" />
              <polygon points="21.75,6.38 21.75,17.62 16.88,14.8 16.88,9.2" fill="#5D8ED3" />
              <polygon points="2.25,17.62 12,23.25 12,17.62 7.12,14.8" fill="#236476" />
              <polygon points="21.75,17.62 12,23.25 12,17.62 16.88,14.8" fill="#7289DA" />
              <polygon points="10.05,8.85 15.5,12 10.05,12" fill="#E8FAFD" />
              <polygon points="10.05,12 15.5,12 10.05,15.15" fill="#8CDDF0" />
            </svg>
            <span
              data-tauri-drag-region
              className="font-display hidden truncate text-lg font-semibold tracking-[0.02em] leading-none text-[#EDF4F7] md:inline"
            >
              Beryl
            </span>
          </div>
        )}
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className={`gem-btn gem-btn-sm h-8 w-8 text-[#8BA3B2] hover:text-[#EDF4F7] ${
            collapsed ? "" : "hidden md:inline-flex"
          }`}
        >
          {collapsed ? (
            <PanelLeftOpen strokeWidth={1.5} className="h-4 w-4" />
          ) : (
            <PanelLeftClose strokeWidth={1.5} className="h-4 w-4" />
          )}
        </button>
      </div>

      <nav className="flex flex-1 flex-col overflow-y-auto px-2 py-4 md:px-3">
        {!collapsed && (
          <div className="mb-1.5 hidden px-3 font-display text-[11px] font-semibold tracking-[0.08em] text-[#758D9D] uppercase md:block">
            Anime
          </div>
        )}
        <div className="space-y-1">{PRIMARY_NAV.map(renderItem)}</div>

        {!collapsed ? (
          <>
            <div className="my-3 border-t border-[#76C6D8]/[0.12] md:hidden" />
            <div className="mt-5 mb-1.5 hidden px-3 font-display text-[11px] font-semibold tracking-[0.08em] text-[#758D9D] uppercase md:block">
              Manga
            </div>
          </>
        ) : (
          <div className="my-4 border-t border-[#76C6D8]/[0.12]" />
        )}
        <div className="space-y-1">{MANGA_NAV.map(renderItem)}</div>

        {!collapsed ? (
          <>
            <div className="my-3 border-t border-[#76C6D8]/[0.12] md:hidden" />
            <div className="mt-5 mb-1.5 hidden px-3 font-display text-[11px] font-semibold tracking-[0.08em] text-[#758D9D] uppercase md:block">
              Overview
            </div>
          </>
        ) : (
          <div className="my-4 border-t border-[#76C6D8]/[0.12]" />
        )}
        <div className="space-y-1">{OVERVIEW_NAV.map(renderItem)}</div>

        {!collapsed ? (
          <>
            <div className="my-3 border-t border-[#76C6D8]/[0.12] md:hidden" />
            <div className="mt-5 mb-1.5 hidden px-3 font-display text-[11px] font-semibold tracking-[0.08em] text-[#758D9D] uppercase md:block">
              Discover
            </div>
          </>
        ) : (
          <div className="my-4 border-t border-[#76C6D8]/[0.12]" />
        )}

        <div className="space-y-1">{DISCOVERY_NAV.map(renderItem)}</div>
      </nav>

      {activeDownloads.length > 0 && (
        <div className="border-t border-[#76C6D8]/[0.12] px-2 py-2.5 md:px-3">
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
              className="gem-btn gem-btn-beryl gem-btn-sm flex h-10 w-full flex-col items-center justify-center gap-1 px-1.5"
            >
              <div className="relative flex items-center justify-center">
                <Download strokeWidth={1.5} className="h-3.5 w-3.5" />
                <span className="ml-1 font-mono text-[10px] font-medium tabular-nums text-[#EDF4F7]">
                  {activeDownloads.length}
                </span>
              </div>
              <div className="h-1 w-full overflow-hidden rounded-xs bg-[#0A1217]">
                <div
                  className="h-full bg-[#5CC2D6]"
                  style={{ width: `${Math.round(overallProgress * 100)}%` }}
                />
              </div>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={openTorrentsDownloads}
                title={`Downloading ${activeDownloads.length} item${
                  activeDownloads.length === 1 ? "" : "s"
                } (${Math.round(overallProgress * 100)}%${
                  totalDownloadSpeed > 0 ? ` · ${formatSpeed(totalDownloadSpeed)}` : ""
                })`}
                aria-label={`Open active downloads (${activeDownloads.length})`}
                className="gem-btn gem-btn-beryl gem-btn-sm flex h-10 w-full flex-col items-center justify-center gap-1 px-1.5 md:hidden"
              >
                <div className="relative flex items-center justify-center">
                  <Download strokeWidth={1.5} className="h-3.5 w-3.5" />
                  <span className="ml-1 font-mono text-[10px] font-medium tabular-nums text-[#EDF4F7]">
                    {activeDownloads.length}
                  </span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-xs bg-[#0A1217]">
                  <div
                    className="h-full bg-[#5CC2D6]"
                    style={{ width: `${Math.round(overallProgress * 100)}%` }}
                  />
                </div>
              </button>
              <button
                type="button"
                data-testid="sidebar-downloads-widget"
                onClick={openTorrentsDownloads}
                aria-label={`Open active downloads (${activeDownloads.length})`}
                className="mineral-slab mineral-slab-interactive hidden w-full p-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#67D0E4]/65 md:block"
              >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="flex items-center gap-1.5 font-display font-semibold text-[#EDF4F7]">
                  <Download strokeWidth={1.5} className="h-3.5 w-3.5 text-[#67D0E4]" />
                  <span>Downloading</span>
                  <span className="mineral-clasp bg-[#1B2933] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#9BB0BE]">
                    {activeDownloads.length}
                  </span>
                </span>
                <span className="font-mono text-[10px] tabular-nums text-[#67D0E4]">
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
                        <span className="truncate text-[#9BB0BE]" title={item.name}>
                          {item.name}
                        </span>
                        <span
                          className={`shrink-0 font-mono text-[10px] tabular-nums ${
                            paused ? "text-[#ECC06D]" : "text-[#EDF4F7]"
                          }`}
                        >
                          {pct}%
                        </span>
                      </div>
                      <div className="h-1 w-full overflow-hidden rounded-xs bg-[#0B1217]">
                        <div
                          className={`h-full ${
                            paused
                              ? "bg-[#D9A14A]"
                              : "bg-gradient-to-r from-[#2F8FA3] to-[#67D0E4]"
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
                {activeDownloads.length > 2 && (
                  <p className="font-mono text-[10px] text-[#758D9D]">
                    +{activeDownloads.length - 2} more in queue
                  </p>
                )}
              </div>
            </button>
            </>
          )}
        </div>
      )}

      {updateBannerVisible && updateInfo?.updateAvailable && (
        <div className="border-t border-[#76C6D8]/[0.12] px-2 py-2.5 md:px-3">
          {collapsed ? (
            <button
              type="button"
              data-testid="sidebar-update-banner"
              onClick={() => {
                dismissUpdateBanner();
                setActiveTab("settings");
              }}
              title={`Update available: Beryl v${updateInfo.latestVersion} · Click to open Settings`}
              aria-label={`Update available: Beryl v${updateInfo.latestVersion}`}
              className="gem-btn gem-btn-emerald gem-btn-sm flex h-10 w-full flex-col items-center justify-center gap-0.5 px-1.5"
            >
              <ArrowUpCircle strokeWidth={1.5} className="h-3.5 w-3.5" />
              <span className="font-mono text-[9px] font-semibold tabular-nums">
                v{updateInfo.latestVersion}
              </span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  dismissUpdateBanner();
                  setActiveTab("settings");
                }}
                title={`Update available: Beryl v${updateInfo.latestVersion} · Click to open Settings`}
                aria-label={`Update available: Beryl v${updateInfo.latestVersion}`}
                className="gem-btn gem-btn-emerald gem-btn-sm flex h-10 w-full flex-col items-center justify-center gap-0.5 px-1.5 md:hidden"
              >
                <ArrowUpCircle strokeWidth={1.5} className="h-3.5 w-3.5" />
                <span className="font-mono text-[9px] font-semibold tabular-nums">
                  v{updateInfo.latestVersion}
                </span>
              </button>
              <button
                type="button"
                data-testid="sidebar-update-banner"
                onClick={() => {
                  dismissUpdateBanner();
                  setActiveTab("settings");
                }}
                aria-label={`Update available: Beryl v${updateInfo.latestVersion}`}
                className="mineral-slab mineral-slab-emerald mineral-slab-interactive hidden w-full p-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#72E3AD]/65 md:block"
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="flex items-center gap-1.5 font-display font-semibold text-[#EDF4F7]">
                    <ArrowUpCircle strokeWidth={1.5} className="h-3.5 w-3.5 text-[#72E3AD]" />
                    <span>Update available</span>
                  </span>
                  <span className="mineral-clasp border border-[#4CC38A]/40 bg-[#14392C] px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-[#7BE8B4]">
                    v{updateInfo.latestVersion}
                  </span>
                </div>
                <p className="mt-1 truncate text-[11px] text-[#9BB0BE]">
                  Click to install in Settings
                </p>
              </button>
            </>
          )}
        </div>
      )}

      <div className="border-t border-[#76C6D8]/[0.12] p-2 md:p-3">
        {renderItem({ id: "settings", label: "Settings", icon: Settings })}
      </div>
    </aside>
  );
}
