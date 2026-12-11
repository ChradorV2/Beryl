import { RefreshCw, Search, X } from "lucide-react";
import { SERVICE_LABELS, type NavTab } from "../lib/types";
import { useAppStore } from "../store/appStore";

const FILTERABLE_TABS = new Set<NavTab>(["currentlyWatching"]);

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
  const isSyncing = syncStatus.state === "syncing";
  const hasError = syncStatus.state === "error";
  const showLibraryFilter = FILTERABLE_TABS.has(activeTab);

  const authDetail =
    activeService === "localOnly"
      ? "Local"
      : serviceAuth?.authenticated
        ? serviceAuth.username ?? "Connected"
        : "Not signed in";

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[#EDEDED]/[0.08] bg-[#141415] px-6 lg:px-8">
      <div className="flex min-w-0 flex-1 items-center">
        {showLibraryFilter && (
          <div className="relative flex w-full max-w-sm items-center">
            <Search
              strokeWidth={1.5}
              className="pointer-events-none absolute left-3 h-4 w-4 text-[#85858B]"
            />
            <input
              type="text"
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              placeholder="Filter library"
              aria-label="Filter anime library"
              className="h-9 w-full rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] pl-9 pr-8 text-sm text-[#EDEDED] placeholder:text-[#85858B] transition-colors duration-150 focus:border-[#38A3B8]/70 focus:outline-none"
            />
            {globalSearch && (
              <button
                type="button"
                onClick={() => setGlobalSearch("")}
                aria-label="Clear filter"
                className="absolute right-2 rounded p-1 text-[#85858B] transition-colors duration-150 hover:bg-[#232325] hover:text-[#EDEDED]"
              >
                <X strokeWidth={1.5} className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => setActiveTab("settings")}
          title={
            hasError && syncStatus.message
              ? `Sync error: ${syncStatus.message}`
              : "Open Service Settings"
          }
          className="flex h-9 items-center gap-2 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 text-xs transition-colors duration-150 hover:border-[#EDEDED]/[0.14] hover:bg-[#232325] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5CC2D6]/60"
        >
          <span
            aria-hidden="true"
            className={`h-2 w-2 rounded-full ${
              hasError
                ? "bg-[#E5484D]"
                : activeService === "localOnly"
                  ? "bg-[#85858B]"
                  : serviceAuth?.authenticated
                    ? "bg-[#4CC38A]"
                    : "bg-[#D9A14A]"
            }`}
          />
          <span className="font-medium text-[#EDEDED]">{serviceLabel}</span>
          <span className="text-[#85858B]">{authDetail}</span>
        </button>

        <button
          type="button"
          onClick={() => void triggerSync()}
          disabled={isSyncing}
          aria-label="Sync Now"
          className="flex h-9 items-center gap-2 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-4 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform,opacity] duration-150 hover:bg-[#38A3B8]/26 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5CC2D6]/60 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw
            strokeWidth={1.5}
            className={`h-4 w-4 ${isSyncing ? "animate-spin" : ""}`}
          />
          <span>{isSyncing ? "Syncing" : "Sync Now"}</span>
        </button>
      </div>
    </header>
  );
}
