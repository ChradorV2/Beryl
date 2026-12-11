import { type ComponentType, useCallback, useEffect, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  AppWindow,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  FolderOpen,
  FolderPlus,
  Globe,
  HardDrive,
  KeyRound,
  LogOut,
  Plus,
  RefreshCw,
  Save,
  Trash2,
} from "lucide-react";
import { formatFileSize } from "../lib/animeHelpers";
import { tauriApi } from "../lib/tauri";
import {
  type AppSettings,
  type CacheStats,
  SERVICE_LABELS,
  type ServiceKind,
  type UpdateCheckResult,
} from "../lib/types";
import { useAppStore } from "../store/appStore";

type SettingsSection =
  | "services"
  | "library"
  | "recognition"
  | "torrents"
  | "application";

type RemoteServiceTab = "myAnimeList" | "aniList" | "kitsu";

const SECTIONS: Array<{
  id: SettingsSection;
  label: string;
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  { id: "services", label: "Services", icon: Globe },
  { id: "library", label: "Library", icon: FolderOpen },
  { id: "recognition", label: "Recognition", icon: Eye },
  { id: "torrents", label: "Torrents", icon: Download },
  { id: "application", label: "Application", icon: AppWindow },
];

const SERVICE_OPTIONS: ServiceKind[] = [
  "myAnimeList",
  "aniList",
  "kitsu",
  "localOnly",
];

const REMOTE_SERVICE_TABS: RemoteServiceTab[] = [
  "myAnimeList",
  "aniList",
  "kitsu",
];

const DEFAULT_SETTINGS: AppSettings = {
  activeService: "myAnimeList",
  autoSyncOnStartup: true,
  malClientId: null,
  anilistClientId: null,
  libraryFolders: [],
  liveWatchEnabled: true,
  videoExtensions: [".mkv", ".mp4", ".avi", ".webm", ".mov"],
  recognitionEnabled: true,
  recognitionDelaySecs: 120,
  recognitionSilentUpdate: true,
  recognitionNotifyEnabled: true,
  recognitionNotifyMuted: false,
  allowedPlayers: [],
  blockedProcesses: [],
  nyaaBaseUrl: "https://nyaa.si",
  torrentHandoffMode: "system",
  qbittorrentUrl: null,
  qbittorrentUsername: null,
  qbittorrentPassword: null,
  qbittorrentSavePath: null,
  minimizeToTray: true,
  launchOnStartup: false,
  startMinimized: false,
  githubRepo: null,
};

function parseCsvList(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function SettingsPage() {
  const storeSettings = useAppStore((s) => s.settings);
  const setStoreSettings = useAppStore((s) => s.setSettings);
  const authStatus = useAppStore((s) => s.authStatus);
  const setAuthStatus = useAppStore((s) => s.setAuthStatus);
  const refreshAnimeList = useAppStore((s) => s.refreshAnimeList);
  const refreshAuthStatus = useAppStore((s) => s.refreshAuthStatus);
  const lastScanReport = useAppStore((s) => s.lastScanReport);
  const setLastScanReport = useAppStore((s) => s.setLastScanReport);
  const addToast = useAppStore((s) => s.addToast);

  const [activeSection, setActiveSection] = useState<SettingsSection>("services");
  const [serviceTab, setServiceTab] = useState<RemoteServiceTab>("myAnimeList");

  const [draft, setDraft] = useState<AppSettings>(storeSettings ?? DEFAULT_SETTINGS);
  const [isLoadingSettings, setIsLoadingSettings] = useState(storeSettings === null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveIndicator, setSaveIndicator] = useState<"idle" | "saving" | "saved">("idle");

  // Per-service auth inputs
  const [anilistClientId, setAnilistClientId] = useState(
    storeSettings?.anilistClientId ?? "",
  );
  const [showAnilistAdvanced, setShowAnilistAdvanced] = useState(false);
  const [anilistToken, setAnilistToken] = useState("");
  const [anilistAuthUrl, setAnilistAuthUrl] = useState<string | null>(null);
  const [kitsuUsername, setKitsuUsername] = useState("");
  const [kitsuPassword, setKitsuPassword] = useState("");
  const [authBusyService, setAuthBusyService] = useState<RemoteServiceTab | null>(null);

  // Library inputs
  const [manualFolderPath, setManualFolderPath] = useState("");
  const [videoExtensionsText, setVideoExtensionsText] = useState(
    (storeSettings ?? DEFAULT_SETTINGS).videoExtensions.join(", "),
  );
  const [isRescanning, setIsRescanning] = useState(false);

  // Recognition text inputs
  const [allowedPlayersText, setAllowedPlayersText] = useState(
    (storeSettings ?? DEFAULT_SETTINGS).allowedPlayers.join(", "),
  );
  const [blockedProcessesText, setBlockedProcessesText] = useState(
    (storeSettings ?? DEFAULT_SETTINGS).blockedProcesses.join(", "),
  );

  // Torrents inputs
  const [nyaaBaseUrl, setNyaaBaseUrl] = useState(
    (storeSettings ?? DEFAULT_SETTINGS).nyaaBaseUrl,
  );
  const [qbitUrl, setQbitUrl] = useState(storeSettings?.qbittorrentUrl ?? "");
  const [qbitUsername, setQbitUsername] = useState(
    storeSettings?.qbittorrentUsername ?? "",
  );
  const [qbitPassword, setQbitPassword] = useState(
    storeSettings?.qbittorrentPassword ?? "",
  );
  const [qbitSavePath, setQbitSavePath] = useState(
    storeSettings?.qbittorrentSavePath ?? "",
  );

  // Application cache & updater state
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [isLoadingCache, setIsLoadingCache] = useState(false);
  const [isClearingCache, setIsClearingCache] = useState(false);
  const [appVersion, setAppVersion] = useState("1.0.2");
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [isInstallingUpdate, setIsInstallingUpdate] = useState(false);

  const syncLocalInputs = useCallback((next: AppSettings) => {
    setDraft(next);
    setAnilistClientId(next.anilistClientId ?? "");
    setVideoExtensionsText(next.videoExtensions.join(", "));
    setAllowedPlayersText(next.allowedPlayers.join(", "));
    setBlockedProcessesText(next.blockedProcesses.join(", "));
    setNyaaBaseUrl(next.nyaaBaseUrl);
    setQbitUrl(next.qbittorrentUrl ?? "");
    setQbitUsername(next.qbittorrentUsername ?? "");
    setQbitPassword(next.qbittorrentPassword ?? "");
    setQbitSavePath(next.qbittorrentSavePath ?? "");
  }, []);

  const lastPersistedRef = useRef<AppSettings | null>(storeSettings);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedIndicatorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
      if (savedIndicatorTimerRef.current) clearTimeout(savedIndicatorTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (storeSettings) {
      if (storeSettings !== lastPersistedRef.current) {
        syncLocalInputs(storeSettings);
      }
      setIsLoadingSettings(false);
      return;
    }

    let cancelled = false;
    setIsLoadingSettings(true);
    const loadSettings = async () => {
      try {
        const loaded = await tauriApi.getSettings();
        if (cancelled) return;
        const resolved = loaded ?? DEFAULT_SETTINGS;
        if (loaded) {
          lastPersistedRef.current = loaded;
          setStoreSettings(loaded);
        }
        syncLocalInputs(resolved);
      } catch {
        if (cancelled) return;
        syncLocalInputs(DEFAULT_SETTINGS);
      } finally {
        if (!cancelled) setIsLoadingSettings(false);
      }
    };
    void loadSettings();
    return () => {
      cancelled = true;
    };
  }, [storeSettings, setStoreSettings, syncLocalInputs]);

  useEffect(() => {
    if (authStatus) return;
    void refreshAuthStatus();
  }, [authStatus, refreshAuthStatus]);

  useEffect(() => {
    let cancelled = false;
    void tauriApi
      .getAppVersion()
      .then((ver) => {
        if (!cancelled && typeof ver === "string" && ver.trim()) {
          setAppVersion(ver.trim());
        }
      })
      .catch(() => {
        // Fallback to static version in browser preview/tests
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadCacheStats = useCallback(async () => {
    setIsLoadingCache(true);
    try {
      const stats = await tauriApi.getCacheStats();
      setCacheStats(stats);
    } catch {
      setCacheStats(null);
    } finally {
      setIsLoadingCache(false);
    }
  }, []);

  useEffect(() => {
    if (activeSection === "application") {
      void loadCacheStats();
    }
  }, [activeSection, loadCacheStats]);

  const persistSettings = async (
    next: AppSettings,
    options: { silentSuccess?: boolean; successMessage?: string } = {},
  ): Promise<boolean> => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    setIsSaving(true);
    setSaveIndicator("saving");
    try {
      await tauriApi.saveSettings(next);
      lastPersistedRef.current = next;
      setStoreSettings(next);
      setDraft(next);
      setSaveIndicator("saved");
      if (savedIndicatorTimerRef.current) clearTimeout(savedIndicatorTimerRef.current);
      savedIndicatorTimerRef.current = setTimeout(() => {
        setSaveIndicator("idle");
      }, 1800);
      if (!options.silentSuccess) {
        addToast({
          title: options.successMessage ?? "Settings saved",
          variant: "success",
        });
      }
      return true;
    } catch (err) {
      setSaveIndicator("idle");
      addToast({
        title: "Failed to save settings",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const buildCurrentSettings = (overrides: Partial<AppSettings> = {}): AppSettings => ({
    ...draft,
    anilistClientId: anilistClientId.trim() || null,
    videoExtensions: parseCsvList(videoExtensionsText),
    allowedPlayers: parseCsvList(allowedPlayersText),
    blockedProcesses: parseCsvList(blockedProcessesText),
    nyaaBaseUrl: nyaaBaseUrl.trim() || "https://nyaa.si",
    qbittorrentUrl: qbitUrl.trim() || null,
    qbittorrentUsername: qbitUsername.trim() || null,
    qbittorrentPassword: qbitPassword || null,
    qbittorrentSavePath: qbitSavePath.trim() || null,
    ...overrides,
  });

  const persistIfChanged = (next: AppSettings) => {
    if (
      lastPersistedRef.current &&
      JSON.stringify(lastPersistedRef.current) === JSON.stringify(next)
    ) {
      return;
    }
    void persistSettings(next, { silentSuccess: true });
  };

  const scheduleAutoSave = (next: AppSettings, delayMs = 450) => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      persistIfChanged(next);
    }, delayMs);
  };

  const handleActiveServiceChange = async (nextService: ServiceKind) => {
    const nextSettings: AppSettings = {
      ...draft,
      activeService: nextService,
    };
    const ok = await persistSettings(nextSettings, {
      successMessage: `Switched provider to ${SERVICE_LABELS[nextService]}`,
    });
    if (ok) {
      if (nextService === "myAnimeList" || nextService === "aniList" || nextService === "kitsu") {
        setServiceTab(nextService);
      }
      await Promise.all([refreshAnimeList(), refreshAuthStatus()]);
    }
  };

  const handleStartMalAuth = async () => {
    if (authBusyService) return;
    setAuthBusyService("myAnimeList");
    try {
      const status = await tauriApi.startMalAuth("");
      await refreshAuthStatus();
      addToast({
        title: "Connected to MyAnimeList",
        description: status.username ? `Signed in as ${status.username}` : undefined,
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "MyAnimeList authorization failed",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setAuthBusyService(null);
    }
  };

  const handleOpenAniListAuth = async () => {
    if (authBusyService) return;
    setAuthBusyService("aniList");
    try {
      const trimmedId = anilistClientId.trim();
      if (trimmedId !== (draft.anilistClientId ?? "")) {
        await persistSettings(
          { ...draft, anilistClientId: trimmedId || null },
          { silentSuccess: true },
        );
      }
      const url = await tauriApi.getAnilistAuthUrl(trimmedId);
      setAnilistAuthUrl(url);
      try {
        await openUrl(url);
      } catch {
        if (typeof window !== "undefined" && typeof window.open === "function") {
          window.open(url, "_blank", "noopener,noreferrer");
        }
      }
      addToast({
        title: "AniList authorization opened",
        description: "Approve access in your browser, then paste the token below",
        variant: "info",
      });
    } catch (err) {
      addToast({
        title: "Failed to build AniList auth URL",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setAuthBusyService(null);
    }
  };

  const handleSaveAniListToken = async () => {
    const trimmedToken = anilistToken.trim();
    if (!trimmedToken || authBusyService) return;
    setAuthBusyService("aniList");
    try {
      const status = await tauriApi.saveAnilistToken(trimmedToken);
      setAnilistToken("");
      await refreshAuthStatus();
      addToast({
        title: "Connected to AniList",
        description: status.username ? `Signed in as ${status.username}` : undefined,
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Failed to verify AniList token",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setAuthBusyService(null);
    }
  };

  const handleLoginKitsu = async () => {
    if (!kitsuUsername.trim() || !kitsuPassword || authBusyService) return;
    setAuthBusyService("kitsu");
    try {
      const status = await tauriApi.loginKitsu(kitsuUsername.trim(), kitsuPassword);
      setKitsuPassword("");
      await refreshAuthStatus();
      addToast({
        title: "Connected to Kitsu",
        description: status.username ? `Signed in as ${status.username}` : undefined,
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Kitsu sign-in failed",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setAuthBusyService(null);
    }
  };

  const handleLogout = async (service: RemoteServiceTab) => {
    if (authBusyService) return;
    setAuthBusyService(service);
    try {
      const updatedMap = await tauriApi.logoutService(service);
      setAuthStatus(updatedMap);
      addToast({
        title: `Disconnected from ${SERVICE_LABELS[service]}`,
        variant: "info",
      });
    } catch (err) {
      addToast({
        title: `Failed to disconnect ${SERVICE_LABELS[service]}`,
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setAuthBusyService(null);
    }
  };

  const addFolderPath = async (rawPath: string) => {
    const trimmed = rawPath.trim();
    if (!trimmed) return;
    const exists = draft.libraryFolders.some(
      (folder) => folder.toLowerCase() === trimmed.toLowerCase(),
    );
    if (exists) {
      addToast({ title: "Folder already configured", variant: "info" });
      return;
    }
    const next = {
      ...draft,
      libraryFolders: [...draft.libraryFolders, trimmed],
    };
    await persistSettings(next, { successMessage: "Library folder added" });
  };

  const handleBrowseFolder = async () => {
    try {
      const picked = await openDialog({
        directory: true,
        multiple: false,
        title: "Select Anime Library Folder",
      });
      if (typeof picked === "string" && picked.trim()) {
        await addFolderPath(picked);
      }
    } catch {
      addToast({
        title: "Folder dialog unavailable",
        description: "Enter a folder path manually using the input below",
        variant: "info",
      });
    }
  };

  const handleBrowseQbitSavePath = async () => {
    try {
      const picked = await openDialog({
        directory: true,
        multiple: false,
        title: "Select Torrent Save Folder",
        defaultPath: qbitSavePath.trim() || undefined,
      });
      if (typeof picked === "string" && picked.trim()) {
        const trimmed = picked.trim();
        setQbitSavePath(trimmed);
        void persistSettings(
          buildCurrentSettings({ qbittorrentSavePath: trimmed }),
          { silentSuccess: true },
        );
      }
    } catch {
      addToast({
        title: "Folder dialog unavailable",
        description: "Enter a save folder path manually",
        variant: "info",
      });
    }
  };

  const handleRemoveFolder = async (folderToRemove: string) => {
    const next = {
      ...draft,
      libraryFolders: draft.libraryFolders.filter((f) => f !== folderToRemove),
    };
    await persistSettings(next, { successMessage: "Library folder removed" });
  };

  const handleRescanLibrary = async () => {
    if (isRescanning) return;
    setIsRescanning(true);
    try {
      const report = await tauriApi.rescanLibrary();
      setLastScanReport(report);
      if (report.animeUpdated > 0) {
        await refreshAnimeList();
      }
      addToast({
        title: "Library scan complete",
        description: `${report.filesScanned} files scanned · ${report.matchedFiles} matched`,
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Library scan failed",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setIsRescanning(false);
    }
  };

  const handleClearImageCache = async () => {
    if (isClearingCache) return;
    setIsClearingCache(true);
    try {
      await tauriApi.clearImageCache();
      await loadCacheStats();
      addToast({
        title: "Image cache cleared",
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Failed to clear image cache",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setIsClearingCache(false);
    }
  };

  const inputClass =
    "h-9 rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] px-3 text-sm text-[#EDEDED] placeholder:text-[#85858B] transition-colors duration-150 focus:border-[#38A3B8]/70 focus:outline-none";

  const renderServicesSection = () => {
    const currentTabAuth = authStatus?.[serviceTab];
    const isConnected = Boolean(currentTabAuth?.authenticated);

    return (
      <div className="space-y-6">
        <div className="space-y-4 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-5">
          <div>
            <h2 className="text-sm font-medium text-[#EDEDED]">
              Active Metadata &amp; Sync Provider
            </h2>
            <p className="mt-1 text-xs text-[#85858B]">
              Choose which service stores your anime list, history, and catalog searches
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 sm:items-center">
            <label className="flex flex-col gap-2 text-xs text-[#A1A1A6]">
              <span>Active service and metadata provider</span>
              <select
                aria-label="Active service and metadata provider"
                value={draft.activeService}
                disabled={isSaving}
                onChange={(e) =>
                  void handleActiveServiceChange(e.target.value as ServiceKind)
                }
                className="rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] px-3 py-2 text-sm text-[#EDEDED] transition-colors duration-150 focus:border-[#38A3B8]/70 focus:outline-none"
              >
                {SERVICE_OPTIONS.map((service) => {
                  const comingSoon = service === "aniList" || service === "kitsu";
                  return (
                    <option key={service} value={service} disabled={comingSoon}>
                      {comingSoon
                        ? `${SERVICE_LABELS[service]} (Coming soon)`
                        : SERVICE_LABELS[service]}
                    </option>
                  );
                })}
              </select>
            </label>

            <label className="flex cursor-pointer items-center gap-2.5 pt-4 text-sm text-[#EDEDED] sm:pt-5">
              <input
                type="checkbox"
                checked={draft.autoSyncOnStartup}
                onChange={(e) => {
                  const next = { ...draft, autoSyncOnStartup: e.target.checked };
                  void persistSettings(next);
                }}
                className="h-4 w-4 rounded border-[#EDEDED]/20 bg-[#141415] accent-[#38A3B8]"
              />
              <span>Synchronize automatically at startup</span>
            </label>
          </div>
        </div>

        <div className="space-y-5 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-medium text-[#EDEDED]">Account Credentials</h2>
              <p className="mt-1 text-xs text-[#85858B]">
                Configure authentication for MyAnimeList, AniList, or Kitsu
              </p>
            </div>

            <div
              role="tablist"
              aria-label="Service accounts"
              className="flex flex-wrap items-center gap-1 rounded-xl border border-[#EDEDED]/[0.08] bg-[#141415] p-1"
            >
              {REMOTE_SERVICE_TABS.map((tab) => {
                const comingSoon = tab === "aniList" || tab === "kitsu";
                const selected = !comingSoon && serviceTab === tab;
                const tabAuthed = authStatus?.[tab]?.authenticated;
                return (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    disabled={comingSoon}
                    aria-selected={selected}
                    title={comingSoon ? "Coming soon" : undefined}
                    onClick={() => {
                      if (!comingSoon) setServiceTab(tab);
                    }}
                    className={`inline-flex h-8 items-center gap-2 rounded-lg px-3 text-xs font-medium transition-colors duration-150 ${
                      comingSoon
                        ? "cursor-not-allowed text-[#85858B]/60 opacity-60"
                        : selected
                          ? "bg-[#232325] text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                          : "text-[#A1A1A6] hover:text-[#EDEDED]"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        comingSoon
                          ? "bg-[#85858B]/30"
                          : tabAuthed
                            ? "bg-[#4CC38A]"
                            : "bg-[#85858B]/50"
                      }`}
                    />
                    <span>{SERVICE_LABELS[tab]}</span>
                    {comingSoon && (
                      <span className="font-mono text-[10px] text-[#85858B]">
                        Coming soon
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[#EDEDED]/[0.06] bg-[#141415] px-4 py-2.5">
            <div className="flex items-center gap-2 text-xs">
              {isConnected ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-[#4CC38A]">
                  <CheckCircle2 strokeWidth={1.5} className="h-4 w-4" />
                  <span>
                    Connected
                    {currentTabAuth?.username ? ` as ${currentTabAuth.username}` : ""}
                  </span>
                </span>
              ) : (
                <span className="text-[#85858B]">Not connected</span>
              )}
            </div>

            {isConnected && (
              <button
                type="button"
                disabled={authBusyService !== null}
                onClick={() => void handleLogout(serviceTab)}
                className="inline-flex h-7 items-center gap-1.5 rounded border border-[#E5484D]/35 bg-[#E5484D]/12 px-2.5 text-xs font-medium text-[#E5484D] transition-colors duration-150 hover:bg-[#E5484D]/20 disabled:opacity-50"
              >
                <LogOut strokeWidth={1.5} className="h-3.5 w-3.5" />
                <span>Disconnect</span>
              </button>
            )}
          </div>

          {serviceTab === "myAnimeList" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#EDEDED]/[0.06] bg-[#141415] px-4 py-3">
                <div>
                  <div className="text-xs text-[#85858B]">Username</div>
                  <div className="mt-0.5 text-sm font-medium text-[#EDEDED]">
                    {currentTabAuth?.username ?? "Not signed in"}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={authBusyService !== null}
                  onClick={() => void handleStartMalAuth()}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-4 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform,opacity] duration-150 hover:bg-[#38A3B8]/26 active:scale-[0.98] disabled:opacity-50"
                >
                  <KeyRound strokeWidth={1.5} className="h-4 w-4" />
                  <span>
                    {authBusyService === "myAnimeList"
                      ? "Waiting for MAL callback"
                      : isConnected
                        ? "Re-authorize..."
                        : "Authorize..."}
                  </span>
                </button>
              </div>

              <p className="text-xs text-[#85858B]">
                Authorization opens MyAnimeList in your browser via OAuth 2.0. Beryl never sees or
                stores your password.
              </p>
            </div>
          )}

          {serviceTab === "aniList" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#EDEDED]/[0.06] bg-[#141415] px-4 py-3">
                <div>
                  <div className="text-xs text-[#85858B]">Username</div>
                  <div className="mt-0.5 text-sm font-medium text-[#EDEDED]">
                    {currentTabAuth?.username ?? "Not signed in"}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={authBusyService !== null}
                  onClick={() => void handleOpenAniListAuth()}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-4 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform,opacity] duration-150 hover:bg-[#38A3B8]/26 active:scale-[0.98] disabled:opacity-50"
                >
                  <ExternalLink strokeWidth={1.5} className="h-4 w-4" />
                  <span>{isConnected ? "Re-authorize..." : "Authorize..."}</span>
                </button>
              </div>

              {anilistAuthUrl && (
                <p className="break-all rounded-lg border border-[#EDEDED]/[0.06] bg-[#141415] px-3 py-2 font-mono text-xs text-[#85858B]">
                  Auth URL: {anilistAuthUrl}
                </p>
              )}

              <div className="space-y-3 border-t border-[#EDEDED]/[0.06] pt-4">
                <label className="flex flex-col gap-2 text-xs text-[#A1A1A6]">
                  <span>Access Token / PIN</span>
                  <input
                    type="password"
                    value={anilistToken}
                    onChange={(e) => setAnilistToken(e.target.value)}
                    placeholder="Paste AniList access token"
                    className={inputClass}
                  />
                </label>
                <button
                  type="button"
                  disabled={!anilistToken.trim() || authBusyService !== null}
                  onClick={() => void handleSaveAniListToken()}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/14 px-4 text-xs font-medium text-[#5CC2D6] transition-colors duration-150 hover:bg-[#38A3B8]/24 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Save strokeWidth={1.5} className="h-4 w-4" />
                  <span>
                    {authBusyService === "aniList" ? "Verifying" : "Save Token"}
                  </span>
                </button>
              </div>

              <div className="rounded-lg border border-[#EDEDED]/[0.06] bg-[#141415]">
                <button
                  type="button"
                  aria-expanded={showAnilistAdvanced}
                  onClick={() => setShowAnilistAdvanced((prev) => !prev)}
                  className="flex h-9 w-full items-center gap-2 px-3 text-left text-xs font-medium text-[#85858B] transition-colors duration-150 hover:text-[#EDEDED]"
                >
                  {showAnilistAdvanced ? (
                    <ChevronDown strokeWidth={1.5} className="h-4 w-4" />
                  ) : (
                    <ChevronRight strokeWidth={1.5} className="h-4 w-4" />
                  )}
                  <span>Advanced (Custom Client ID)</span>
                </button>

                {showAnilistAdvanced && (
                  <div className="space-y-3 border-t border-[#EDEDED]/[0.06] p-4">
                    <label className="flex flex-col gap-2 text-xs text-[#A1A1A6]">
                      <span>AniList Client ID</span>
                      <input
                        type="text"
                        value={anilistClientId}
                        onChange={(e) => {
                          const value = e.target.value;
                          setAnilistClientId(value);
                          scheduleAutoSave(
                            buildCurrentSettings({ anilistClientId: value.trim() || null }),
                          );
                        }}
                        onBlur={(e) =>
                          persistIfChanged(
                            buildCurrentSettings({
                              anilistClientId: e.target.value.trim() || null,
                            }),
                          )
                        }
                        placeholder="Optional developer override (uses built-in ID when blank)"
                        className="h-9 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 font-mono text-sm text-[#EDEDED] placeholder:font-sans placeholder:text-[#85858B] focus:border-[#38A3B8]/70 focus:outline-none"
                      />
                    </label>
                  </div>
                )}
              </div>
            </div>
          )}

          {serviceTab === "kitsu" && (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-2 text-xs text-[#A1A1A6]">
                  <span>Email or Username</span>
                  <input
                    type="text"
                    value={kitsuUsername}
                    onChange={(e) => setKitsuUsername(e.target.value)}
                    placeholder="user@example.com"
                    className={inputClass}
                  />
                </label>

                <label className="flex flex-col gap-2 text-xs text-[#A1A1A6]">
                  <span>Password</span>
                  <input
                    type="password"
                    value={kitsuPassword}
                    onChange={(e) => setKitsuPassword(e.target.value)}
                    placeholder="Password"
                    className={inputClass}
                  />
                </label>
              </div>

              <button
                type="button"
                disabled={
                  !kitsuUsername.trim() || !kitsuPassword || authBusyService !== null
                }
                onClick={() => void handleLoginKitsu()}
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-4 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform,opacity] duration-150 hover:bg-[#38A3B8]/26 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <KeyRound strokeWidth={1.5} className="h-4 w-4" />
                <span>{authBusyService === "kitsu" ? "Signing in" : "Sign In"}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderLibrarySection = () => (
    <div className="space-y-6">
      <div className="space-y-4 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-medium text-[#EDEDED]">Library Folders</h2>
            <p className="mt-1 text-xs text-[#85858B]">
              Folders scanned for local episodes matched against your anime list
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleBrowseFolder()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-3 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform] duration-150 hover:bg-[#38A3B8]/26 active:scale-[0.98]"
            >
              <FolderPlus strokeWidth={1.5} className="h-4 w-4" />
              <span>Add Folder</span>
            </button>

            <button
              type="button"
              disabled={isRescanning}
              onClick={() => void handleRescanLibrary()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-3 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#2B2B2E] disabled:opacity-50"
            >
              <RefreshCw
                strokeWidth={1.5}
                className={`h-4 w-4 text-[#A1A1A6] ${isRescanning ? "animate-spin" : ""}`}
              />
              <span>{isRescanning ? "Scanning" : "Rescan Library Now"}</span>
            </button>
          </div>
        </div>

        {draft.libraryFolders.length === 0 ? (
          <div className="rounded-lg border border-[#EDEDED]/[0.06] bg-[#141415] px-4 py-6 text-center text-xs text-[#85858B]">
            No library folders configured yet
          </div>
        ) : (
          <ul className="space-y-2">
            {draft.libraryFolders.map((folder) => (
              <li
                key={folder}
                className="flex items-center justify-between gap-3 rounded-lg border border-[#EDEDED]/[0.06] bg-[#141415] px-3 py-2"
              >
                <span className="truncate font-mono text-xs text-[#EDEDED]">{folder}</span>
                <button
                  type="button"
                  onClick={() => void handleRemoveFolder(folder)}
                  aria-label={`Remove ${folder}`}
                  className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded border border-[#E5484D]/30 bg-[#E5484D]/10 px-2.5 text-xs font-medium text-[#E5484D] transition-colors duration-150 hover:bg-[#E5484D]/20"
                >
                  <Trash2 strokeWidth={1.5} className="h-3.5 w-3.5" />
                  <span>Remove</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={manualFolderPath}
            onChange={(e) => setManualFolderPath(e.target.value)}
            placeholder="Enter folder path manually (e.g. D:\Anime)"
            aria-label="Manual library folder path"
            className="h-9 flex-1 rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] px-3 font-mono text-xs text-[#EDEDED] placeholder:font-sans placeholder:text-[#85858B] focus:border-[#38A3B8]/70 focus:outline-none"
          />
          <button
            type="button"
            disabled={!manualFolderPath.trim()}
            onClick={() => {
              const value = manualFolderPath;
              setManualFolderPath("");
              void addFolderPath(value);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-3 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:bg-[#2B2B2E] disabled:opacity-40"
          >
            <Plus strokeWidth={1.5} className="h-4 w-4 text-[#A1A1A6]" />
            <span>Add</span>
          </button>
        </div>

        {lastScanReport && (
          <div className="rounded-lg border border-[#4CC38A]/30 bg-[#4CC38A]/10 px-4 py-2.5 font-mono text-xs tabular-nums text-[#4CC38A]">
            Last scan: {lastScanReport.filesScanned} files scanned ·{" "}
            {lastScanReport.matchedFiles} matched · {lastScanReport.unmatchedFiles}{" "}
            unmatched · {lastScanReport.animeUpdated} anime updated
          </div>
        )}
      </div>

      <div className="space-y-4 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-5">
        <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[#EDEDED]">
          <input
            type="checkbox"
            checked={draft.liveWatchEnabled}
            onChange={(e) =>
              void persistSettings(
                buildCurrentSettings({ liveWatchEnabled: e.target.checked }),
                { silentSuccess: true },
              )
            }
            className="h-4 w-4 rounded border-[#EDEDED]/20 bg-[#141415] accent-[#38A3B8]"
          />
          <span>Live filesystem watcher</span>
        </label>

        <label className="flex flex-col gap-2 text-xs text-[#A1A1A6]">
          <span>Video extensions (comma-separated)</span>
          <input
            type="text"
            value={videoExtensionsText}
            onChange={(e) => {
              const value = e.target.value;
              setVideoExtensionsText(value);
              scheduleAutoSave(
                buildCurrentSettings({ videoExtensions: parseCsvList(value) }),
              );
            }}
            onBlur={(e) =>
              persistIfChanged(
                buildCurrentSettings({ videoExtensions: parseCsvList(e.target.value) }),
              )
            }
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            placeholder=".mkv, .mp4, .avi, .webm, .mov"
            className={`${inputClass} font-mono`}
          />
        </label>
      </div>
    </div>
  );

  const renderRecognitionSection = () => (
    <div className="space-y-5 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-5">
      <div>
        <h2 className="text-sm font-medium text-[#EDEDED]">
          Automatic Media Player Recognition
        </h2>
        <p className="mt-1 text-xs text-[#85858B]">
          Detect active anime episodes playing in desktop media players
        </p>
      </div>

      <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[#EDEDED]">
        <input
          type="checkbox"
          checked={draft.recognitionEnabled}
          onChange={(e) =>
            void persistSettings(
              buildCurrentSettings({ recognitionEnabled: e.target.checked }),
              { silentSuccess: true },
            )
          }
          className="h-4 w-4 rounded border-[#EDEDED]/20 bg-[#141415] accent-[#38A3B8]"
        />
        <span>Enable automatic playback detection</span>
      </label>

      <div className="space-y-2.5 rounded-lg border border-[#EDEDED]/[0.06] bg-[#141415] p-3.5">
        <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[#EDEDED]">
          <input
            type="checkbox"
            checked={draft.recognitionNotifyEnabled ?? true}
            onChange={(e) =>
              void persistSettings(
                buildCurrentSettings({ recognitionNotifyEnabled: e.target.checked }),
                { silentSuccess: true },
              )
            }
            className="h-4 w-4 rounded border-[#EDEDED]/20 bg-[#19191B] accent-[#38A3B8]"
          />
          <span>Show notification when an episode is recognized</span>
        </label>

        <label
          className={`flex items-center gap-2.5 pl-6 text-xs ${
            (draft.recognitionNotifyEnabled ?? true)
              ? "cursor-pointer text-[#A1A1A6]"
              : "cursor-not-allowed text-[#85858B] opacity-60"
          }`}
        >
          <input
            type="checkbox"
            disabled={!(draft.recognitionNotifyEnabled ?? true)}
            checked={draft.recognitionNotifyMuted ?? false}
            onChange={(e) =>
              void persistSettings(
                buildCurrentSettings({ recognitionNotifyMuted: e.target.checked }),
                { silentSuccess: true },
              )
            }
            className="h-3.5 w-3.5 rounded border-[#EDEDED]/20 bg-[#19191B] accent-[#38A3B8] disabled:cursor-not-allowed"
          />
          <span>Mute recognition notification sound</span>
        </label>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs text-[#A1A1A6]">
          <label htmlFor="recognition-delay-number">Update delay (seconds)</label>
          <span className="font-mono tabular-nums text-[#5CC2D6]">
            {draft.recognitionDelaySecs}s
          </span>
        </div>
        <div className="flex items-center gap-3">
          <input
            type="range"
            aria-label="Update delay slider"
            min={15}
            max={600}
            step={5}
            value={Math.min(600, Math.max(15, draft.recognitionDelaySecs))}
            onChange={(e) => {
              const secs = Number(e.target.value);
              setDraft((prev) => ({ ...prev, recognitionDelaySecs: secs }));
              scheduleAutoSave(buildCurrentSettings({ recognitionDelaySecs: secs }), 300);
            }}
            onMouseUp={(e) =>
              persistIfChanged(
                buildCurrentSettings({
                  recognitionDelaySecs: Number(e.currentTarget.value),
                }),
              )
            }
            onTouchEnd={(e) =>
              persistIfChanged(
                buildCurrentSettings({
                  recognitionDelaySecs: Number(e.currentTarget.value),
                }),
              )
            }
            className="flex-1 accent-[#38A3B8]"
          />
          <input
            id="recognition-delay-number"
            type="number"
            min={0}
            max={3600}
            value={draft.recognitionDelaySecs}
            onChange={(e) => {
              const secs = Math.max(0, Number(e.target.value) || 0);
              setDraft((prev) => ({ ...prev, recognitionDelaySecs: secs }));
              scheduleAutoSave(buildCurrentSettings({ recognitionDelaySecs: secs }));
            }}
            onBlur={(e) =>
              persistIfChanged(
                buildCurrentSettings({
                  recognitionDelaySecs: Math.max(0, Number(e.target.value) || 0),
                }),
              )
            }
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            className="h-9 w-24 rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] px-3 font-mono text-sm tabular-nums text-[#EDEDED] focus:border-[#38A3B8]/70 focus:outline-none"
          />
        </div>
      </div>

      <div className="space-y-2">
        <span className="block text-xs text-[#A1A1A6]">When countdown reaches zero</span>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] p-3 text-xs">
            <input
              type="radio"
              name="recognition-mode"
              checked={draft.recognitionSilentUpdate}
              onChange={() =>
                void persistSettings(
                  buildCurrentSettings({ recognitionSilentUpdate: true }),
                  { silentSuccess: true },
                )
              }
              className="mt-0.5 accent-[#38A3B8]"
            />
            <div>
              <span className="font-medium text-[#EDEDED]">
                Silent auto-update with Undo toast
              </span>
              <p className="mt-1 text-[#85858B]">
                Marks episode watched automatically and offers a quick Undo toast
              </p>
            </div>
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] p-3 text-xs">
            <input
              type="radio"
              name="recognition-mode"
              checked={!draft.recognitionSilentUpdate}
              onChange={() =>
                void persistSettings(
                  buildCurrentSettings({ recognitionSilentUpdate: false }),
                  { silentSuccess: true },
                )
              }
              className="mt-0.5 accent-[#38A3B8]"
            />
            <div>
              <span className="font-medium text-[#EDEDED]">
                Wait for manual confirmation
              </span>
              <p className="mt-1 text-[#85858B]">
                Hold at 00:00 until you click Update Now in the banner
              </p>
            </div>
          </label>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-2 text-xs text-[#A1A1A6]">
          <span>Allowed media players (comma-separated)</span>
          <input
            type="text"
            value={allowedPlayersText}
            onChange={(e) => {
              const value = e.target.value;
              setAllowedPlayersText(value);
              scheduleAutoSave(
                buildCurrentSettings({ allowedPlayers: parseCsvList(value) }),
              );
            }}
            onBlur={(e) =>
              persistIfChanged(
                buildCurrentSettings({ allowedPlayers: parseCsvList(e.target.value) }),
              )
            }
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            placeholder="mpv, vlc, mpc-hc64"
            className={`${inputClass} font-mono`}
          />
        </label>

        <label className="flex flex-col gap-2 text-xs text-[#A1A1A6]">
          <span>Blocked processes (comma-separated)</span>
          <input
            type="text"
            value={blockedProcessesText}
            onChange={(e) => {
              const value = e.target.value;
              setBlockedProcessesText(value);
              scheduleAutoSave(
                buildCurrentSettings({ blockedProcesses: parseCsvList(value) }),
              );
            }}
            onBlur={(e) =>
              persistIfChanged(
                buildCurrentSettings({ blockedProcesses: parseCsvList(e.target.value) }),
              )
            }
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            placeholder="chrome, msedge"
            className={`${inputClass} font-mono`}
          />
        </label>
      </div>
    </div>
  );

  const renderTorrentsSection = () => (
    <div className="space-y-5 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-5">
      <div>
        <h2 className="text-sm font-medium text-[#EDEDED]">
          Torrent Search &amp; Client Handoff
        </h2>
        <p className="mt-1 text-xs text-[#85858B]">
          Configure your nyaa.si mirror and how magnet/.torrent links are delivered
        </p>
      </div>

      <label className="flex flex-col gap-2 text-xs text-[#A1A1A6]">
        <span>nyaa.si Base URL</span>
        <input
          type="url"
          value={nyaaBaseUrl}
          onChange={(e) => {
            const value = e.target.value;
            setNyaaBaseUrl(value);
            scheduleAutoSave(
              buildCurrentSettings({ nyaaBaseUrl: value.trim() || "https://nyaa.si" }),
            );
          }}
          onBlur={(e) => {
            const resolved = e.target.value.trim() || "https://nyaa.si";
            setNyaaBaseUrl(resolved);
            persistIfChanged(buildCurrentSettings({ nyaaBaseUrl: resolved }));
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          placeholder="https://nyaa.si"
          className={`${inputClass} font-mono`}
        />
      </label>

      <div className="space-y-2">
        <span className="block text-xs text-[#A1A1A6]">Handoff Mode</span>
        <div className="space-y-2">
          <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] px-4 py-2.5 text-xs text-[#EDEDED]">
            <input
              type="radio"
              name="handoff-mode"
              value="system"
              checked={draft.torrentHandoffMode === "system"}
              onChange={() =>
                void persistSettings(
                  buildCurrentSettings({ torrentHandoffMode: "system" }),
                  { silentSuccess: true },
                )
              }
              className="accent-[#38A3B8]"
            />
            <span className="font-medium">System Default Magnet Handler</span>
          </label>

          <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] px-4 py-2.5 text-xs text-[#EDEDED]">
            <input
              type="radio"
              name="handoff-mode"
              value="qbittorrent"
              checked={draft.torrentHandoffMode === "qbittorrent"}
              onChange={() =>
                void persistSettings(
                  buildCurrentSettings({ torrentHandoffMode: "qbittorrent" }),
                  { silentSuccess: true },
                )
              }
              className="accent-[#38A3B8]"
            />
            <span className="font-medium">qBittorrent WebUI API</span>
          </label>

          <label className="flex cursor-not-allowed items-center justify-between gap-2.5 rounded-lg border border-[#EDEDED]/[0.05] bg-[#141415]/60 px-4 py-2.5 text-xs text-[#85858B] opacity-70">
            <span className="flex items-center gap-2.5">
              <input
                type="radio"
                name="handoff-mode"
                value="builtin"
                disabled
                checked={false}
                readOnly
                className="accent-[#38A3B8]"
              />
              <span className="font-medium">Built-in Rust Client (Coming later)</span>
            </span>
            <span className="font-mono text-xs text-[#85858B]">Planned</span>
          </label>
        </div>
      </div>

      {draft.torrentHandoffMode === "qbittorrent" && (
        <div className="grid gap-3 rounded-lg border border-[#EDEDED]/[0.06] bg-[#141415] p-4 sm:grid-cols-2">
          <label className="flex flex-col gap-2 text-xs text-[#A1A1A6] sm:col-span-2">
            <span>qBittorrent WebUI URL</span>
            <input
              type="url"
              value={qbitUrl}
              onChange={(e) => {
                const value = e.target.value;
                setQbitUrl(value);
                scheduleAutoSave(
                  buildCurrentSettings({ qbittorrentUrl: value.trim() || null }),
                );
              }}
              onBlur={(e) =>
                persistIfChanged(
                  buildCurrentSettings({
                    qbittorrentUrl: e.target.value.trim() || null,
                  }),
                )
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              placeholder="http://127.0.0.1:8080"
              className="h-9 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 font-mono text-sm text-[#EDEDED] placeholder:text-[#85858B] focus:border-[#38A3B8]/70 focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-2 text-xs text-[#A1A1A6]">
            <span>Username</span>
            <input
              type="text"
              value={qbitUsername}
              onChange={(e) => {
                const value = e.target.value;
                setQbitUsername(value);
                scheduleAutoSave(
                  buildCurrentSettings({ qbittorrentUsername: value.trim() || null }),
                );
              }}
              onBlur={(e) =>
                persistIfChanged(
                  buildCurrentSettings({
                    qbittorrentUsername: e.target.value.trim() || null,
                  }),
                )
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              placeholder="admin"
              className="h-9 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 text-sm text-[#EDEDED] placeholder:text-[#85858B] focus:border-[#38A3B8]/70 focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-2 text-xs text-[#A1A1A6]">
            <span>Password</span>
            <input
              type="password"
              value={qbitPassword}
              onChange={(e) => {
                const value = e.target.value;
                setQbitPassword(value);
                scheduleAutoSave(
                  buildCurrentSettings({ qbittorrentPassword: value || null }),
                );
              }}
              onBlur={(e) =>
                persistIfChanged(
                  buildCurrentSettings({ qbittorrentPassword: e.target.value || null }),
                )
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              placeholder="WebUI password"
              className="h-9 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 text-sm text-[#EDEDED] placeholder:text-[#85858B] focus:border-[#38A3B8]/70 focus:outline-none"
            />
          </label>

          <div className="flex flex-col gap-2 text-xs text-[#A1A1A6] sm:col-span-2">
            <label htmlFor="qbit-save-path">Save Path (optional)</label>
            <div className="flex items-center gap-2">
              <input
                id="qbit-save-path"
                type="text"
                value={qbitSavePath}
                onChange={(e) => {
                  const value = e.target.value;
                  setQbitSavePath(value);
                  scheduleAutoSave(
                    buildCurrentSettings({ qbittorrentSavePath: value.trim() || null }),
                  );
                }}
                onBlur={(e) =>
                  persistIfChanged(
                    buildCurrentSettings({
                      qbittorrentSavePath: e.target.value.trim() || null,
                    }),
                  )
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                placeholder="D:\Anime\Downloads"
                className="h-9 min-w-0 flex-1 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 font-mono text-sm text-[#EDEDED] placeholder:text-[#85858B] focus:border-[#38A3B8]/70 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void handleBrowseQbitSavePath()}
                aria-label="Browse torrent save folder"
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-3 text-xs font-medium text-[#EDEDED] transition-colors duration-150 hover:border-[#38A3B8]/40 hover:bg-[#232325] hover:text-[#5CC2D6]"
              >
                <FolderOpen strokeWidth={1.5} className="h-3.5 w-3.5" />
                <span>Browse...</span>
              </button>
              {qbitSavePath.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setQbitSavePath("");
                    void persistSettings(
                      buildCurrentSettings({ qbittorrentSavePath: null }),
                      { silentSuccess: true },
                    );
                  }}
                  aria-label="Clear torrent save folder"
                  className="inline-flex h-9 shrink-0 items-center rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] px-2.5 text-xs text-[#A1A1A6] transition-colors duration-150 hover:bg-[#232325] hover:text-[#EDEDED]"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );

  const handleCheckForUpdates = async () => {
    if (isCheckingUpdate) return;
    setIsCheckingUpdate(true);
    setUpdateError(null);
    try {
      const result = await tauriApi.checkForUpdates(draft.githubRepo ?? null);
      setUpdateInfo(result);
      setAppVersion(result.currentVersion);
      if (result.updateAvailable) {
        addToast({
          title: `Beryl v${result.latestVersion} available`,
          description: result.assetName
            ? `Ready to download ${result.assetName}`
            : "View the release on GitHub to download",
          variant: "info",
        });
      } else {
        addToast({
          title: "Beryl is up to date",
          description: `Running latest version v${result.currentVersion}`,
          variant: "success",
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setUpdateError(msg);
      addToast({
        title: "Update check failed",
        description: msg,
        variant: "error",
      });
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!updateInfo || isInstallingUpdate) return;
    if (!updateInfo.assetDownloadUrl || !updateInfo.assetName) {
      try {
        await openUrl(updateInfo.releaseUrl);
      } catch {
        window.open(updateInfo.releaseUrl, "_blank", "noopener,noreferrer");
      }
      return;
    }

    setIsInstallingUpdate(true);
    setUpdateError(null);
    try {
      await tauriApi.installUpdate(updateInfo.assetDownloadUrl, updateInfo.assetName);
      addToast({
        title: "Launching Beryl updater",
        description: `Downloaded ${updateInfo.assetName}. Beryl will close to finish updating.`,
        variant: "success",
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setUpdateError(msg);
      addToast({
        title: "Update failed",
        description: msg,
        variant: "error",
      });
    } finally {
      setIsInstallingUpdate(false);
    }
  };

  const renderApplicationSection = () => (
    <div className="space-y-6">
      <div className="space-y-4 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-5">
        <div>
          <h2 className="text-sm font-medium text-[#EDEDED]">Behavior &amp; Tray</h2>
          <p className="mt-1 text-xs text-[#85858B]">
            Configure window closing and startup behavior
          </p>
        </div>

        <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[#EDEDED]">
          <input
            type="checkbox"
            checked={draft.minimizeToTray}
            onChange={(e) =>
              void persistSettings({ ...draft, minimizeToTray: e.target.checked })
            }
            className="h-4 w-4 rounded border-[#EDEDED]/20 bg-[#141415] accent-[#38A3B8]"
          />
          <span>Minimize to system tray on close</span>
        </label>

        <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[#EDEDED]">
          <input
            type="checkbox"
            checked={draft.launchOnStartup}
            onChange={(e) =>
              void persistSettings({ ...draft, launchOnStartup: e.target.checked })
            }
            className="h-4 w-4 rounded border-[#EDEDED]/20 bg-[#141415] accent-[#38A3B8]"
          />
          <span>Launch on Windows startup</span>
        </label>

        <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[#EDEDED]">
          <input
            type="checkbox"
            checked={Boolean(draft.startMinimized)}
            onChange={(e) =>
              void persistSettings({ ...draft, startMinimized: e.target.checked })
            }
            className="h-4 w-4 rounded border-[#EDEDED]/20 bg-[#141415] accent-[#38A3B8]"
          />
          <span>Start minimized to system tray</span>
        </label>
      </div>

      <div className="space-y-4 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-medium text-[#EDEDED]">Image Cache</h2>
            <p className="mt-1 text-xs text-[#85858B]">
              Locally cached poster and banner art for fast, reliable display
            </p>
          </div>

          <button
            type="button"
            disabled={isClearingCache}
            onClick={() => void handleClearImageCache()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5484D]/35 bg-[#E5484D]/12 px-3 text-xs font-medium text-[#E5484D] transition-colors duration-150 hover:bg-[#E5484D]/20 disabled:opacity-50"
          >
            <Trash2 strokeWidth={1.5} className="h-4 w-4" />
            <span>{isClearingCache ? "Clearing" : "Clear Image Cache"}</span>
          </button>
        </div>

        {isLoadingCache ? (
          <p className="text-xs text-[#85858B]">Loading cache statistics</p>
        ) : cacheStats ? (
          <div className="space-y-1 rounded-lg border border-[#EDEDED]/[0.06] bg-[#141415] p-4 text-xs">
            <div className="flex items-center gap-2 font-mono font-medium tabular-nums text-[#EDEDED]">
              <HardDrive strokeWidth={1.5} className="h-4 w-4 text-[#85858B]" />
              <span>
                {cacheStats.fileCount} cached files · {formatFileSize(cacheStats.totalBytes)}
              </span>
            </div>
            <p className="truncate font-mono text-xs text-[#85858B]">
              {cacheStats.cacheDir}
            </p>
          </div>
        ) : (
          <p className="text-xs text-[#85858B]">Cache statistics unavailable</p>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#EDEDED]/[0.08] pb-4">
        <div>
          <h1 className="text-2xl font-medium leading-tight text-[#EDEDED]">Settings</h1>
          <p className="mt-1 text-sm text-[#A1A1A6]">
            Configure sync services, library folders, recognition, and torrents
          </p>
        </div>
        <span
          aria-live="polite"
          className={`font-mono text-xs transition-opacity duration-150 ${
            saveIndicator === "saved"
              ? "text-[#4CC38A]"
              : saveIndicator === "saving"
                ? "text-[#5CC2D6]"
                : "text-[#85858B]"
          }`}
        >
          {saveIndicator === "saving"
            ? "Saving..."
            : saveIndicator === "saved"
              ? "Saved"
              : "Auto-saves changes"}
        </span>
      </div>

      {isLoadingSettings ? (
        <div className="h-64 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B]" />
      ) : (
        <div className="flex flex-col gap-6 md:flex-row md:items-start">
          <div className="flex shrink-0 flex-col gap-3 md:w-56">
            <nav
              aria-label="Settings sections"
              className="flex flex-row gap-1 overflow-x-auto rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-1 md:flex-col"
            >
              {SECTIONS.map((section) => {
                const Icon = section.icon;
                const active = activeSection === section.id;
                return (
                  <button
                    key={section.id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => setActiveSection(section.id)}
                    className={`flex h-9 items-center gap-2 rounded-lg px-3 text-left text-xs font-medium whitespace-nowrap transition-colors duration-150 ${
                      active
                        ? "bg-[#232325] text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                        : "text-[#A1A1A6] hover:text-[#EDEDED]"
                    }`}
                  >
                    <Icon
                      strokeWidth={1.5}
                      className={`h-4 w-4 shrink-0 ${
                        active ? "text-[#5CC2D6]" : "text-[#85858B]"
                      }`}
                    />
                    <span>{section.label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="space-y-2.5 rounded-xl border border-[#EDEDED]/[0.08] bg-[#19191B] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#EDEDED]">Beryl</span>
                <span
                  data-testid="settings-app-version"
                  className="rounded-md border border-[#38A3B8]/30 bg-[#38A3B8]/12 px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-[#5CC2D6]"
                >
                  v{appVersion}
                </span>
              </div>

              {updateInfo && (
                <div
                  className={`rounded-md border px-2 py-1 font-mono text-[11px] font-medium ${
                    updateInfo.updateAvailable
                      ? "border-[#34B37E]/35 bg-[#34B37E]/14 text-[#4CC38A]"
                      : "border-[#EDEDED]/[0.08] bg-[#141415] text-[#A1A1A6]"
                  }`}
                >
                  {updateInfo.updateAvailable
                    ? `v${updateInfo.latestVersion} available`
                    : "Up to date"}
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  disabled={isCheckingUpdate || isInstallingUpdate}
                  onClick={() => void handleCheckForUpdates()}
                  className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-3 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform,opacity] duration-150 hover:bg-[#38A3B8]/26 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RefreshCw
                    strokeWidth={1.5}
                    className={`h-3.5 w-3.5 shrink-0 ${isCheckingUpdate ? "animate-spin" : ""}`}
                  />
                  <span>{isCheckingUpdate ? "Checking..." : "Check for Updates"}</span>
                </button>

                <button
                  type="button"
                  disabled={!updateInfo?.updateAvailable || isInstallingUpdate || isCheckingUpdate}
                  onClick={() => void handleInstallUpdate()}
                  className={`inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-[background-color,transform,opacity] duration-150 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${
                    updateInfo?.updateAvailable
                      ? "border-[#34B37E]/40 bg-[#34B37E]/18 text-[#4CC38A] hover:bg-[#34B37E]/28"
                      : "border-[#EDEDED]/[0.08] bg-[#141415] text-[#85858B]"
                  }`}
                >
                  <Download strokeWidth={1.5} className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    {isInstallingUpdate
                      ? "Downloading..."
                      : updateInfo?.updateAvailable
                        ? `Update Client (v${updateInfo.latestVersion})`
                        : "Update Client"}
                  </span>
                </button>

                {updateInfo?.releaseUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      void openUrl(updateInfo.releaseUrl).catch(() => {
                        window.open(updateInfo.releaseUrl, "_blank", "noopener,noreferrer");
                      });
                    }}
                    className="inline-flex h-7 w-full items-center justify-center gap-1.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#141415] px-2.5 text-[11px] text-[#A1A1A6] transition-colors duration-150 hover:bg-[#232325] hover:text-[#EDEDED]"
                  >
                    <ExternalLink strokeWidth={1.5} className="h-3 w-3 shrink-0" />
                    <span>Release Notes</span>
                  </button>
                )}
              </div>

              {updateError && (
                <div className="rounded-lg border border-[#E5484D]/30 bg-[#E5484D]/10 px-2.5 py-2 text-[11px] text-[#EDEDED]">
                  {updateError}
                </div>
              )}

              {updateInfo?.updateAvailable && (
                <div className="space-y-1.5 rounded-lg border border-[#34B37E]/25 bg-[#141415] p-2.5 text-[11px]">
                  <div className="font-medium text-[#EDEDED]">
                    {updateInfo.releaseName ?? `Beryl v${updateInfo.latestVersion}`}
                  </div>
                  {updateInfo.assetName && (
                    <div className="truncate font-mono text-[10px] text-[#85858B]">
                      {updateInfo.assetName}
                      {updateInfo.assetSize ? ` · ${formatFileSize(updateInfo.assetSize)}` : ""}
                    </div>
                  )}
                  {updateInfo.releaseNotes && (
                    <p className="max-h-24 overflow-y-auto whitespace-pre-wrap text-[#A1A1A6]">
                      {updateInfo.releaseNotes}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="min-w-0 flex-1">
            {activeSection === "services" && renderServicesSection()}
            {activeSection === "library" && renderLibrarySection()}
            {activeSection === "recognition" && renderRecognitionSection()}
            {activeSection === "torrents" && renderTorrentsSection()}
            {activeSection === "application" && renderApplicationSection()}
          </div>
        </div>
      )}
    </div>
  );
}
