import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Copy, Minus, RefreshCw, Search, Square, WifiOff, X } from "lucide-react";
import { SERVICE_LABELS, type NavTab } from "../lib/types";
import { windowControls } from "../lib/windowControls";
import { isTransientOutageError, useAppStore } from "../store/appStore";

const FILTERABLE_TABS = new Set<NavTab>(["currentlyWatching", "currentlyReading"]);
const GLOBAL_SEARCH_CONSUMER_TABS = new Set<NavTab>([
  "currentlyWatching",
  "currentlyReading",
  "animeList",
  "mangaList",
  "history",
]);

export function TopBar() {
  const activeTab = useAppStore((s) => s.activeTab);
  const globalSearch = useAppStore((s) => s.globalSearch);
  const setGlobalSearch = useAppStore((s) => s.setGlobalSearch);
  const settings = useAppStore((s) => s.settings);
  const authStatus = useAppStore((s) => s.authStatus);
  const syncStatus = useAppStore((s) => s.syncStatus);
  const pendingSyncCount = useAppStore((s) => s.pendingSyncCount);
  const isBrowserOffline = useAppStore((s) => s.isBrowserOffline);
  const triggerSync = useAppStore((s) => s.triggerSync);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const canGoBack = useAppStore((s) => s.navBackStack.length > 0);
  const canGoForward = useAppStore((s) => s.navForwardStack.length > 0);
  const navigateBack = useAppStore((s) => s.navigateBack);
  const navigateForward = useAppStore((s) => s.navigateForward);

  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | null = null;

    const syncMaxState = async () => {
      try {
        const maximized = await windowControls.isMaximized();
        if (active) setIsMaximized(maximized);
      } catch {
        // Ignore in non-Tauri preview/test environments
      }
    };

    void syncMaxState();
    void windowControls
      .onResized(() => {
        void syncMaxState();
      })
      .then((fn) => {
        if (active) {
          unlisten = fn;
        } else {
          fn();
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      if (unlisten) unlisten();
    };
  }, []);

  const activeService = settings?.activeService ?? syncStatus.service;
  const serviceAuth = authStatus ? authStatus[activeService] : null;
  const serviceLabel = SERVICE_LABELS[activeService];
  const serviceShort =
    activeService === "myAnimeList"
      ? "MAL"
      : activeService === "aniList"
        ? "AL"
        : activeService === "kitsu"
          ? "Kitsu"
          : "Local";
  const isSyncing = syncStatus.state === "syncing";
  const hasError = syncStatus.state === "error";
  const isOfflineOrOutage =
    activeService !== "localOnly" &&
    (isBrowserOffline || (hasError && isTransientOutageError(syncStatus.message, false)));
  const hasRealError = hasError && !isOfflineOrOutage;
  const showPendingBadge = pendingSyncCount > 0 && activeService !== "localOnly";
  const showLibraryFilter =
    FILTERABLE_TABS.has(activeTab) ||
    (globalSearch.trim().length > 0 && GLOBAL_SEARCH_CONSUMER_TABS.has(activeTab));

  const authDetail =
    activeService === "localOnly"
      ? "Local"
      : serviceAuth?.authenticated
        ? serviceAuth.username ?? "Connected"
        : "Not signed in";

  const handleToggleMaximize = async () => {
    try {
      const next = await windowControls.toggleMaximize();
      setIsMaximized(next);
    } catch {
      // Ignore in non-Tauri environments
    }
  };

  return (
    <header
      data-tauri-drag-region
      className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[#76C6D8]/[0.12] bg-[#0D151B]/95 pl-3 pr-0 select-none sm:gap-4 sm:pl-5 lg:pl-6"
    >
      <div data-tauri-drag-region className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => navigateBack()}
            disabled={!canGoBack}
            aria-label="Go back"
            title="Back (Alt+←)"
            className="inline-flex h-8 w-8 items-center justify-center rounded text-[#8BA3B2] transition-colors duration-150 hover:bg-[#1B2933] hover:text-[#EDF4F7] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-[#8BA3B2]"
          >
            <ChevronLeft strokeWidth={1.75} className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => navigateForward()}
            disabled={!canGoForward}
            aria-label="Go forward"
            title="Forward (Alt+→)"
            className="inline-flex h-8 w-8 items-center justify-center rounded text-[#8BA3B2] transition-colors duration-150 hover:bg-[#1B2933] hover:text-[#EDF4F7] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-[#8BA3B2]"
          >
            <ChevronRight strokeWidth={1.75} className="h-4 w-4" />
          </button>
        </div>

        {showLibraryFilter && (
          <div className="relative flex w-full max-w-sm items-center">
            <Search
              strokeWidth={1.5}
              className="pointer-events-none absolute left-2.5 z-10 h-4 w-4 text-[#758D9D] sm:left-3"
            />
            <input
              type="text"
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              placeholder="Filter library"
              aria-label={
                activeTab === "currentlyReading" || activeTab === "mangaList"
                  ? "Filter manga library"
                  : "Filter anime library"
              }
              className={`mineral-input h-9 w-full pl-8 text-sm sm:pl-9 ${
                globalSearch ? "pr-8" : "pr-2.5 sm:pr-3"
              }`}
            />
            {globalSearch && (
              <button
                type="button"
                onClick={() => setGlobalSearch("")}
                aria-label="Clear filter"
                className="absolute right-2 z-10 rounded p-1 text-[#758D9D] transition-colors duration-150 hover:bg-[#1B2933] hover:text-[#EDF4F7]"
              >
                <X strokeWidth={1.5} className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
      </div>

      <div data-tauri-drag-region className="flex h-full shrink-0 items-center gap-2 sm:gap-2.5">
        <button
          type="button"
          onClick={() => setActiveTab("settings")}
          aria-label={
            isOfflineOrOutage
              ? `${serviceLabel}: Offline`
              : `${serviceLabel}: ${authDetail}`
          }
          title={
            isOfflineOrOutage
              ? `${serviceLabel} temporarily unreachable${syncStatus.message ? ` (${syncStatus.message})` : " (offline)"} — will retry quietly when connectivity returns`
              : hasRealError && syncStatus.message
                ? `Sync error: ${syncStatus.message}`
                : `${serviceLabel} (${authDetail}) — Open Service Settings`
          }
          className="gem-btn h-9 gap-1.5 px-2.5 text-xs sm:gap-2 sm:px-3.5"
        >
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rotate-45 ${
              hasRealError
                ? "bg-[#E5484D]"
                : isOfflineOrOutage
                  ? "bg-[#8EA6B5]"
                  : activeService === "localOnly"
                    ? "bg-[#758D9D]"
                    : serviceAuth?.authenticated
                      ? "bg-[#4CC38A]"
                      : "bg-[#D9A14A]"
            }`}
          />
          <span className="font-semibold text-[#EDF4F7] sm:hidden">{serviceShort}</span>
          <span className="hidden font-semibold text-[#EDF4F7] sm:inline">{serviceLabel}</span>
          {isOfflineOrOutage ? (
            <span
              data-testid="service-offline-badge"
              className="inline-flex items-center gap-1 rounded border border-[#76C6D8]/20 bg-[#142029] px-1.5 py-0.5 font-sans text-[11px] font-medium text-[#9BB0BE]"
            >
              <WifiOff strokeWidth={1.6} className="h-3 w-3 shrink-0" />
              <span>Offline</span>
            </span>
          ) : (
            <span className="hidden font-sans font-normal text-[#8EA6B5] md:inline">
              {authDetail}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => void triggerSync()}
          disabled={isSyncing}
          aria-label={
            showPendingBadge
              ? `Sync Now (${pendingSyncCount} pending ${pendingSyncCount === 1 ? "edit" : "edits"})`
              : "Sync Now"
          }
          title={
            showPendingBadge
              ? `${pendingSyncCount} unsent local ${pendingSyncCount === 1 ? "edit" : "edits"} waiting to sync`
              : "Sync Now"
          }
          className="gem-btn gem-btn-beryl h-9 gap-1.5 px-3 text-xs whitespace-nowrap sm:gap-2 sm:px-4"
        >
          <RefreshCw
            strokeWidth={1.5}
            className={`h-4 w-4 shrink-0 ${isSyncing ? "animate-spin" : ""}`}
          />
          <span>{isSyncing ? "Syncing" : "Sync Now"}</span>
          {!isSyncing && showPendingBadge && (
            <span
              data-testid="pending-sync-badge"
              className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#D9A14A] px-1 font-mono text-[10px] font-bold leading-none tabular-nums text-[#0B1217]"
            >
              {pendingSyncCount > 99 ? "99+" : pendingSyncCount}
            </span>
          )}
        </button>

        <div
          aria-label="Window controls"
          className="ml-1 flex h-full shrink-0 items-center border-l border-[#76C6D8]/[0.12]"
        >
          <button
            type="button"
            onClick={() => void windowControls.minimize()}
            aria-label="Minimize window"
            title="Minimize"
            className="inline-flex h-full w-11 items-center justify-center text-[#9BB0BE] transition-colors duration-150 hover:bg-[#1B2933] hover:text-[#EDF4F7]"
          >
            <Minus strokeWidth={1.75} className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleToggleMaximize()}
            aria-label={isMaximized ? "Restore window" : "Maximize window"}
            title={isMaximized ? "Restore" : "Maximize"}
            className="inline-flex h-full w-11 items-center justify-center text-[#9BB0BE] transition-colors duration-150 hover:bg-[#1B2933] hover:text-[#EDF4F7]"
          >
            {isMaximized ? (
              <Copy strokeWidth={1.6} className="h-3.5 w-3.5" />
            ) : (
              <Square strokeWidth={1.6} className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => void windowControls.close()}
            aria-label="Close window"
            title="Close"
            className="inline-flex h-full w-11 items-center justify-center text-[#9BB0BE] transition-colors duration-150 hover:bg-[#E5484D] hover:text-white"
          >
            <X strokeWidth={1.75} className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
