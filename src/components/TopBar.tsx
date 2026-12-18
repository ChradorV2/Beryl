import { RefreshCw, Search, X } from "lucide-react";
import { SERVICE_LABELS, type NavTab } from "../lib/types";
import { useAppStore } from "../store/appStore";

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
  const triggerSync = useAppStore((s) => s.triggerSync);
  const setActiveTab = useAppStore((s) => s.setActiveTab);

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
  const showLibraryFilter =
    FILTERABLE_TABS.has(activeTab) ||
    (globalSearch.trim().length > 0 && GLOBAL_SEARCH_CONSUMER_TABS.has(activeTab));

  const authDetail =
    activeService === "localOnly"
      ? "Local"
      : serviceAuth?.authenticated
        ? serviceAuth.username ?? "Connected"
        : "Not signed in";

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[#76C6D8]/[0.12] bg-[#0D151B]/95 px-3 sm:gap-4 sm:px-6 lg:px-8">
      <div className="flex min-w-0 flex-1 items-center">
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
              aria-label="Filter anime library"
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

      <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
        <button
          type="button"
          onClick={() => setActiveTab("settings")}
          aria-label={`${serviceLabel}: ${authDetail}`}
          title={
            hasError && syncStatus.message
              ? `Sync error: ${syncStatus.message}`
              : `${serviceLabel} (${authDetail}) — Open Service Settings`
          }
          className="gem-btn h-9 gap-1.5 px-2.5 text-xs sm:gap-2 sm:px-3.5"
        >
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rotate-45 ${
              hasError
                ? "bg-[#E5484D]"
                : activeService === "localOnly"
                  ? "bg-[#758D9D]"
                  : serviceAuth?.authenticated
                    ? "bg-[#4CC38A]"
                    : "bg-[#D9A14A]"
            }`}
          />
          <span className="font-semibold text-[#EDF4F7] sm:hidden">{serviceShort}</span>
          <span className="hidden font-semibold text-[#EDF4F7] sm:inline">{serviceLabel}</span>
          <span className="hidden font-sans font-normal text-[#8EA6B5] md:inline">{authDetail}</span>
        </button>

        <button
          type="button"
          onClick={() => void triggerSync()}
          disabled={isSyncing}
          aria-label="Sync Now"
          className="gem-btn gem-btn-beryl h-9 gap-1.5 px-3 text-xs whitespace-nowrap sm:gap-2 sm:px-4"
        >
          <RefreshCw
            strokeWidth={1.5}
            className={`h-4 w-4 shrink-0 ${isSyncing ? "animate-spin" : ""}`}
          />
          <span>{isSyncing ? "Syncing" : "Sync Now"}</span>
        </button>
      </div>
    </header>
  );
}
