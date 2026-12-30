import { type ComponentType, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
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
import { clearPosterCache } from "../components/ReliablePoster";
import { formatFileSize } from "../lib/animeHelpers";
import { readTabState, usePersistTabState } from "../lib/tabStateCache";
import { tauriApi } from "../lib/tauri";
import {
  type AppSettings,
  type CacheStats,
  SERVICE_LABELS,
  type ServiceKind,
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
  libraryIgnorePatterns: ["PV", "CM", "Menu", "Trailer"],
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
  qbittorrentAnimeCategory: null,
  qbittorrentMangaCategory: null,
  qbittorrentAnimeTag: null,
  qbittorrentMangaTag: null,
  minimizeToTray: true,
  launchOnStartup: false,
  startMinimized: false,
  startupTab: "currentlyWatching",
  githubRepo: null,
};

const STARTUP_TAB_OPTIONS: Array<{ value: NonNullable<AppSettings["startupTab"]>; label: string }> = [
  { value: "last", label: "Remember last active tab" },
  { value: "currentlyWatching", label: "Currently Watching" },
  { value: "animeList", label: "Anime List" },
  { value: "currentlyReading", label: "Currently Reading" },
  { value: "mangaList", label: "Manga List" },
  { value: "discover", label: "Discover" },
  { value: "forYou", label: "For You" },
  { value: "torrents", label: "Torrents" },
  { value: "history", label: "History" },
  { value: "statistics", label: "Statistics" },
];

interface RecognitionSourcePreset {
  id: string;
  label: string;
  processes: string[];
  defaultEnabled: boolean;
}

const RECOGNITION_VIDEO_PLAYERS: RecognitionSourcePreset[] = [
  { id: "mpc-hc", label: "MPC-HC", processes: ["mpc-hc64.exe", "mpc-hc.exe"], defaultEnabled: true },
  { id: "mpc-be", label: "MPC-BE", processes: ["mpc-be64.exe", "mpc-be.exe"], defaultEnabled: true },
  { id: "mpv", label: "mpv", processes: ["mpv.exe"], defaultEnabled: true },
  { id: "mpvnet", label: "mpv.net", processes: ["mpvnet.exe"], defaultEnabled: true },
  { id: "vlc", label: "VLC", processes: ["vlc.exe"], defaultEnabled: true },
  {
    id: "potplayer",
    label: "PotPlayer",
    processes: ["potplayermini64.exe", "potplayermini.exe"],
    defaultEnabled: true,
  },
  {
    id: "wmp",
    label: "Windows Media Player",
    processes: ["microsoft.media.player.exe", "wmplayer.exe"],
    defaultEnabled: true,
  },
  { id: "smplayer", label: "SMPlayer", processes: ["smplayer.exe"], defaultEnabled: true },
  { id: "mpc-qt", label: "MPC-QT", processes: ["mpc-qt.exe"], defaultEnabled: true },
  {
    id: "kmplayer",
    label: "KMPlayer",
    processes: ["kmplayer.exe", "kmplayer64.exe"],
    defaultEnabled: true,
  },
  { id: "gom", label: "GOM Player", processes: ["gom.exe", "gom64.exe"], defaultEnabled: true },
  { id: "kodi", label: "Kodi", processes: ["kodi.exe"], defaultEnabled: true },
  { id: "screenbox", label: "Screenbox", processes: ["screenbox.exe"], defaultEnabled: true },
  { id: "haruna", label: "Haruna", processes: ["haruna.exe"], defaultEnabled: true },
  {
    id: "jellyfin",
    label: "Jellyfin Media Player",
    processes: ["jellyfinmediaplayer.exe"],
    defaultEnabled: true,
  },
  { id: "plex", label: "Plex", processes: ["plex.exe"], defaultEnabled: true },
];

const RECOGNITION_BROWSERS: RecognitionSourcePreset[] = [
  { id: "chrome", label: "Google Chrome", processes: ["chrome.exe"], defaultEnabled: false },
  { id: "msedge", label: "Microsoft Edge", processes: ["msedge.exe"], defaultEnabled: false },
  { id: "firefox", label: "Mozilla Firefox", processes: ["firefox.exe"], defaultEnabled: false },
  { id: "brave", label: "Brave", processes: ["brave.exe"], defaultEnabled: false },
  { id: "opera", label: "Opera", processes: ["opera.exe"], defaultEnabled: false },
  { id: "vivaldi", label: "Vivaldi", processes: ["vivaldi.exe"], defaultEnabled: false },
  { id: "zen", label: "Zen Browser", processes: ["zen.exe"], defaultEnabled: false },
  { id: "floorp", label: "Floorp", processes: ["floorp.exe"], defaultEnabled: false },
];

function normalizeProcessStem(raw: string): string {
  const trimmed = raw.trim();
  const base = trimmed.split(/[\\/]/).pop()?.trim().toLowerCase() ?? "";
  return base.endsWith(".exe") ? base.slice(0, -4) : base;
}

function hasAnyProcess(list: string[], targets: string[]): boolean {
  const stems = new Set(list.map(normalizeProcessStem).filter(Boolean));
  return targets.some((t) => stems.has(normalizeProcessStem(t)));
}

function removeProcesses(list: string[], targets: string[]): string[] {
  const targetStems = new Set(targets.map(normalizeProcessStem));
  return list.filter((item) => !targetStems.has(normalizeProcessStem(item)));
}

function addProcesses(list: string[], targets: string[]): string[] {
  const existing = new Set(list.map(normalizeProcessStem).filter(Boolean));
  const next = [...list];
  for (const target of targets) {
    const stem = normalizeProcessStem(target);
    if (stem && !existing.has(stem)) {
      next.push(target);
      existing.add(stem);
    }
  }
  return next;
}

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
  const refreshMangaList = useAppStore((s) => s.refreshMangaList);
  const refreshAuthStatus = useAppStore((s) => s.refreshAuthStatus);
  const lastScanReport = useAppStore((s) => s.lastScanReport);
  const setLastScanReport = useAppStore((s) => s.setLastScanReport);
  const updateInfo = useAppStore((s) => s.updateInfo);
  const setUpdateInfo = useAppStore((s) => s.setUpdateInfo);
  const addToast = useAppStore((s) => s.addToast);

  const cached = useMemo(
    () =>
      readTabState<{
        activeSection: SettingsSection;
        serviceTab: RemoteServiceTab;
      }>("settings"),
    [],
  );

  const [activeSection, setActiveSection] = useState<SettingsSection>(
    cached?.activeSection ?? "services",
  );
  const [serviceTab, setServiceTab] = useState<RemoteServiceTab>(
    cached?.serviceTab ?? "myAnimeList",
  );

  const tabSnapshot = useMemo(
    () => ({ activeSection, serviceTab }),
    [activeSection, serviceTab],
  );
  usePersistTabState("settings", tabSnapshot);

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
  const [libraryIgnorePatternsText, setLibraryIgnorePatternsText] = useState(
    (storeSettings?.libraryIgnorePatterns ?? DEFAULT_SETTINGS.libraryIgnorePatterns ?? []).join(", "),
  );
  const [qbitAnimeCategory, setQbitAnimeCategory] = useState(
    storeSettings?.qbittorrentAnimeCategory ?? "",
  );
  const [qbitMangaCategory, setQbitMangaCategory] = useState(
    storeSettings?.qbittorrentMangaCategory ?? "",
  );
  const [qbitAnimeTag, setQbitAnimeTag] = useState(
    storeSettings?.qbittorrentAnimeTag ?? "",
  );
  const [qbitMangaTag, setQbitMangaTag] = useState(
    storeSettings?.qbittorrentMangaTag ?? "",
  );

  // Application cache & updater state
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [isLoadingCache, setIsLoadingCache] = useState(false);
  const [isClearingCache, setIsClearingCache] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<"json" | "malXml" | null>(null);
  const [appVersion, setAppVersion] = useState("1.1.6");
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [isInstallingUpdate, setIsInstallingUpdate] = useState(false);

  const syncLocalInputs = useCallback((next: AppSettings) => {
    setDraft(next);
    setAnilistClientId(next.anilistClientId ?? "");
    setVideoExtensionsText(next.videoExtensions.join(", "));
    setLibraryIgnorePatternsText(
      (next.libraryIgnorePatterns ?? DEFAULT_SETTINGS.libraryIgnorePatterns ?? []).join(", "),
    );
    setAllowedPlayersText(next.allowedPlayers.join(", "));
    setBlockedProcessesText(next.blockedProcesses.join(", "));
    setNyaaBaseUrl(next.nyaaBaseUrl);
    setQbitUrl(next.qbittorrentUrl ?? "");
    setQbitUsername(next.qbittorrentUsername ?? "");
    setQbitPassword(next.qbittorrentPassword ?? "");
    setQbitSavePath(next.qbittorrentSavePath ?? "");
    setQbitAnimeCategory(next.qbittorrentAnimeCategory ?? "");
    setQbitMangaCategory(next.qbittorrentMangaCategory ?? "");
    setQbitAnimeTag(next.qbittorrentAnimeTag ?? "");
    setQbitMangaTag(next.qbittorrentMangaTag ?? "");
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
    libraryIgnorePatterns: parseCsvList(libraryIgnorePatternsText),
    allowedPlayers: parseCsvList(allowedPlayersText),
    blockedProcesses: parseCsvList(blockedProcessesText),
    nyaaBaseUrl: nyaaBaseUrl.trim() || "https://nyaa.si",
    qbittorrentUrl: qbitUrl.trim() || null,
    qbittorrentUsername: qbitUsername.trim() || null,
    qbittorrentPassword: qbitPassword || null,
    qbittorrentSavePath: qbitSavePath.trim() || null,
    qbittorrentAnimeCategory: qbitAnimeCategory.trim() || null,
    qbittorrentMangaCategory: qbitMangaCategory.trim() || null,
    qbittorrentAnimeTag: qbitAnimeTag.trim() || null,
    qbittorrentMangaTag: qbitMangaTag.trim() || null,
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
    const nextSettings = buildCurrentSettings({ activeService: nextService });
    const ok = await persistSettings(nextSettings, {
      successMessage: `Switched provider to ${SERVICE_LABELS[nextService]}`,
    });
    if (ok) {
      if (nextService === "myAnimeList" || nextService === "aniList" || nextService === "kitsu") {
        setServiceTab(nextService);
      }
      await Promise.all([refreshAnimeList(), refreshMangaList(), refreshAuthStatus()]);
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
    const next = buildCurrentSettings({
      libraryFolders: [...draft.libraryFolders, trimmed],
    });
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
    const next = buildCurrentSettings({
      libraryFolders: draft.libraryFolders.filter((f) => f !== folderToRemove),
    });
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

  const handleExportBackup = async (format: "json" | "malXml") => {
    if (exportingFormat !== null) return;
    setExportingFormat(format);
    try {
      const dateStamp = new Date().toISOString().slice(0, 10);
      const isJson = format === "json";
      const chosenPath = await saveDialog({
        title: isJson ? "Export Beryl JSON Backup" : "Export MyAnimeList XML",
        defaultPath: isJson
          ? `beryl-backup-${dateStamp}.json`
          : `beryl-mal-export-${dateStamp}.xml`,
        filters: isJson
          ? [{ name: "JSON Backup", extensions: ["json"] }]
          : [{ name: "MAL XML Export", extensions: ["xml"] }],
      });
      if (!chosenPath || typeof chosenPath !== "string") {
        return;
      }
      const summary = await tauriApi.exportLocalBackup(format, chosenPath);
      addToast({
        title: isJson ? "JSON backup exported" : "MAL XML exported",
        description: isJson
          ? `Saved ${summary.animeCount} anime, ${summary.mangaCount} manga, and ${summary.overrideCount} overrides`
          : `Saved ${summary.animeCount} anime entries to XML`,
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Backup export failed",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleClearImageCache = async () => {
    if (isClearingCache) return;
    setIsClearingCache(true);
    try {
      await tauriApi.clearImageCache();
      clearPosterCache();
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

  const inputClass = "mineral-input h-9 px-3 text-sm";

  const renderServicesSection = () => {
    const currentTabAuth = authStatus?.[serviceTab];
    const isConnected = Boolean(currentTabAuth?.authenticated);

    return (
      <div className="space-y-6">
        <div className="mineral-panel space-y-4 p-5">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#EDF4F7]">
              Active Metadata &amp; Sync Provider
            </h2>
            <p className="mt-1 text-xs text-[#758D9D]">
              Choose which service stores your anime list, history, and catalog searches
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 sm:items-center">
            <label className="flex flex-col gap-2 text-xs text-[#9BB0BE]">
              <span>Active service and metadata provider</span>
              <select
                aria-label="Active service and metadata provider"
                value={draft.activeService}
                disabled={isSaving}
                onChange={(e) =>
                  void handleActiveServiceChange(e.target.value as ServiceKind)
                }
                className="mineral-input h-9 px-3 text-sm"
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

            <label className="flex cursor-pointer items-center gap-2.5 pt-4 text-sm text-[#EDF4F7] sm:pt-5">
              <input
                type="checkbox"
                checked={draft.autoSyncOnStartup}
                onChange={(e) => {
                  const next = buildCurrentSettings({ autoSyncOnStartup: e.target.checked });
                  void persistSettings(next);
                }}
                className="h-4 w-4 rounded border-[#76C6D8]/30 bg-[#0B1217] accent-[#38A3B8]"
              />
              <span>Synchronize automatically at startup</span>
            </label>
          </div>
        </div>

        <div className="mineral-panel space-y-5 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#EDF4F7]">Account Credentials</h2>
              <p className="mt-1 text-xs text-[#758D9D]">
                Configure authentication for MyAnimeList, AniList, or Kitsu
              </p>
            </div>

            <div
              role="tablist"
              aria-label="Service accounts"
              className="mineral-well flex flex-wrap items-center gap-1 p-1"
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
                    className={`h-8 gap-2 px-3 text-xs transition-colors duration-150 ${
                      comingSoon
                        ? "inline-flex cursor-not-allowed items-center rounded font-display font-medium text-[#758D9D]/60 opacity-60"
                        : selected
                          ? "gem-btn gem-btn-beryl gem-btn-sm"
                          : "inline-flex items-center rounded font-display font-medium text-[#9BB0BE] hover:text-[#EDF4F7]"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rotate-45 ${
                        comingSoon
                          ? "bg-[#758D9D]/30"
                          : tabAuthed
                            ? "bg-[#4CC38A]"
                            : "bg-[#758D9D]/55"
                      }`}
                    />
                    <span>{SERVICE_LABELS[tab]}</span>
                    {comingSoon && (
                      <span className="font-mono text-[10px] text-[#758D9D]">
                        Coming soon
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mineral-well flex items-center justify-between px-4 py-2.5">
            <div className="flex items-center gap-2 text-xs">
              {isConnected ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-[#72E3AD]">
                  <CheckCircle2 strokeWidth={1.5} className="h-4 w-4" />
                  <span>
                    Connected
                    {currentTabAuth?.username ? ` as ${currentTabAuth.username}` : ""}
                  </span>
                </span>
              ) : (
                <span className="text-[#758D9D]">Not connected</span>
              )}
            </div>

            {isConnected && (
              <button
                type="button"
                disabled={authBusyService !== null}
                onClick={() => void handleLogout(serviceTab)}
                className="gem-btn gem-btn-garnet gem-btn-sm h-7 gap-1.5 px-2.5 text-xs"
              >
                <LogOut strokeWidth={1.5} className="h-3.5 w-3.5" />
                <span>Disconnect</span>
              </button>
            )}
          </div>

          {serviceTab === "myAnimeList" && (
            <div className="space-y-4">
              <div className="mineral-well flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <div className="text-xs text-[#758D9D]">Username</div>
                  <div className="mt-0.5 text-sm font-medium text-[#EDF4F7]">
                    {currentTabAuth?.username ?? "Not signed in"}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={authBusyService !== null}
                  onClick={() => void handleStartMalAuth()}
                  className="gem-btn gem-btn-beryl h-9 gap-2 px-4 text-xs"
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

              <p className="text-xs text-[#758D9D]">
                Authorization opens MyAnimeList in your browser via OAuth 2.0. Beryl never sees or
                stores your password.
              </p>
            </div>
          )}

          {serviceTab === "aniList" && (
            <div className="space-y-4">
              <div className="mineral-well flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <div className="text-xs text-[#758D9D]">Username</div>
                  <div className="mt-0.5 text-sm font-medium text-[#EDF4F7]">
                    {currentTabAuth?.username ?? "Not signed in"}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={authBusyService !== null}
                  onClick={() => void handleOpenAniListAuth()}
                  className="gem-btn gem-btn-beryl h-9 gap-2 px-4 text-xs"
                >
                  <ExternalLink strokeWidth={1.5} className="h-4 w-4" />
                  <span>{isConnected ? "Re-authorize..." : "Authorize..."}</span>
                </button>
              </div>

              {anilistAuthUrl && (
                <p className="mineral-well break-all px-3 py-2 font-mono text-xs text-[#758D9D]">
                  Auth URL: {anilistAuthUrl}
                </p>
              )}

              <div className="space-y-3 border-t border-[#76C6D8]/[0.1] pt-4">
                <label className="flex flex-col gap-2 text-xs text-[#9BB0BE]">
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
                  className="gem-btn gem-btn-beryl h-9 gap-2 px-4 text-xs"
                >
                  <Save strokeWidth={1.5} className="h-4 w-4" />
                  <span>
                    {authBusyService === "aniList" ? "Verifying" : "Save Token"}
                  </span>
                </button>
              </div>

              <div className="mineral-well">
                <button
                  type="button"
                  aria-expanded={showAnilistAdvanced}
                  onClick={() => setShowAnilistAdvanced((prev) => !prev)}
                  className="flex h-9 w-full items-center gap-2 px-3 text-left text-xs font-medium text-[#758D9D] transition-colors duration-150 hover:text-[#EDF4F7]"
                >
                  {showAnilistAdvanced ? (
                    <ChevronDown strokeWidth={1.5} className="h-4 w-4" />
                  ) : (
                    <ChevronRight strokeWidth={1.5} className="h-4 w-4" />
                  )}
                  <span>Advanced (Custom Client ID)</span>
                </button>

                {showAnilistAdvanced && (
                  <div className="space-y-3 border-t border-[#76C6D8]/[0.1] p-4">
                    <label className="flex flex-col gap-2 text-xs text-[#9BB0BE]">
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
                        className="mineral-input h-9 px-3 font-mono text-sm placeholder:font-sans"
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
                <label className="flex flex-col gap-2 text-xs text-[#9BB0BE]">
                  <span>Email or Username</span>
                  <input
                    type="text"
                    value={kitsuUsername}
                    onChange={(e) => setKitsuUsername(e.target.value)}
                    placeholder="user@example.com"
                    className={inputClass}
                  />
                </label>

                <label className="flex flex-col gap-2 text-xs text-[#9BB0BE]">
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
                className="gem-btn gem-btn-beryl h-9 gap-2 px-4 text-xs"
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
      <div className="mineral-panel space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#EDF4F7]">Library Folders</h2>
            <p className="mt-1 text-xs text-[#758D9D]">
              Folders scanned for local episodes matched against your anime list
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleBrowseFolder()}
              className="gem-btn gem-btn-beryl gem-btn-sm h-8 gap-1.5 px-3 text-xs"
            >
              <FolderPlus strokeWidth={1.5} className="h-4 w-4" />
              <span>Add Folder</span>
            </button>

            <button
              type="button"
              disabled={isRescanning}
              onClick={() => void handleRescanLibrary()}
              className="gem-btn gem-btn-sm h-8 gap-1.5 px-3 text-xs"
            >
              <RefreshCw
                strokeWidth={1.5}
                className={`h-4 w-4 text-[#9BB0BE] ${isRescanning ? "animate-spin" : ""}`}
              />
              <span>{isRescanning ? "Scanning" : "Rescan Library Now"}</span>
            </button>
          </div>
        </div>

        {draft.libraryFolders.length === 0 ? (
          <div className="mineral-well px-4 py-6 text-center text-xs text-[#758D9D]">
            No library folders configured yet
          </div>
        ) : (
          <ul className="space-y-2">
            {draft.libraryFolders.map((folder) => (
              <li
                key={folder}
                className="mineral-well flex items-center justify-between gap-3 px-3 py-2"
              >
                <span className="truncate font-mono text-xs text-[#EDF4F7]">{folder}</span>
                <button
                  type="button"
                  onClick={() => void handleRemoveFolder(folder)}
                  aria-label={`Remove ${folder}`}
                  className="gem-btn gem-btn-garnet gem-btn-sm h-7 shrink-0 gap-1.5 px-2.5 text-xs"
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
            className="mineral-input h-9 flex-1 px-3 font-mono text-xs placeholder:font-sans"
          />
          <button
            type="button"
            disabled={!manualFolderPath.trim()}
            onClick={() => {
              const value = manualFolderPath;
              setManualFolderPath("");
              void addFolderPath(value);
            }}
            className="gem-btn h-9 gap-1.5 px-3 text-xs"
          >
            <Plus strokeWidth={1.5} className="h-4 w-4 text-[#9BB0BE]" />
            <span>Add</span>
          </button>
        </div>

        {lastScanReport && (
          <div className="mineral-clasp border border-[#4CC38A]/35 bg-[#14392C] px-4 py-2.5 font-mono text-xs tabular-nums text-[#7BE8B4]">
            Last scan: {lastScanReport.filesScanned} files scanned ·{" "}
            {lastScanReport.matchedFiles} matched · {lastScanReport.unmatchedFiles}{" "}
            unmatched · {lastScanReport.animeUpdated} anime updated
          </div>
        )}
      </div>

      <div className="mineral-panel space-y-4 p-5">
        <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[#EDF4F7]">
          <input
            type="checkbox"
            checked={draft.liveWatchEnabled}
            onChange={(e) =>
              void persistSettings(
                buildCurrentSettings({ liveWatchEnabled: e.target.checked }),
                { silentSuccess: true },
              )
            }
            className="h-4 w-4 rounded border-[#76C6D8]/30 bg-[#0B1217] accent-[#38A3B8]"
          />
          <span>Live filesystem watcher</span>
        </label>

        <label className="flex flex-col gap-2 text-xs text-[#9BB0BE]">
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

        <label className="flex flex-col gap-2 text-xs text-[#9BB0BE]">
          <span>Ignore filename patterns (comma-separated, skips extras during scan)</span>
          <input
            type="text"
            aria-label="Global filename ignore patterns"
            value={libraryIgnorePatternsText}
            onChange={(e) => {
              const value = e.target.value;
              setLibraryIgnorePatternsText(value);
              scheduleAutoSave(
                buildCurrentSettings({ libraryIgnorePatterns: parseCsvList(value) }),
              );
            }}
            onBlur={(e) =>
              persistIfChanged(
                buildCurrentSettings({ libraryIgnorePatterns: parseCsvList(e.target.value) }),
              )
            }
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            placeholder="PV, CM, Menu, Trailer"
            className={`${inputClass} font-mono`}
          />
        </label>
      </div>
    </div>
  );

  const renderRecognitionSection = () => {
    const currentAllowed = parseCsvList(allowedPlayersText);
    const currentBlocked = parseCsvList(blockedProcessesText);

    const isSourceEnabled = (source: RecognitionSourcePreset): boolean => {
      if (hasAnyProcess(currentBlocked, source.processes)) {
        return false;
      }
      if (source.defaultEnabled) {
        return true;
      }
      return hasAnyProcess(currentAllowed, source.processes);
    };

    const handleToggleRecognitionSource = (
      source: RecognitionSourcePreset,
      checked: boolean,
    ) => {
      let nextAllowed = currentAllowed;
      let nextBlocked = currentBlocked;

      if (source.defaultEnabled) {
        if (checked) {
          nextBlocked = removeProcesses(nextBlocked, source.processes);
        } else {
          nextBlocked = addProcesses(nextBlocked, source.processes);
          nextAllowed = removeProcesses(nextAllowed, source.processes);
        }
      } else {
        if (checked) {
          nextAllowed = addProcesses(nextAllowed, source.processes);
          nextBlocked = removeProcesses(nextBlocked, source.processes);
        } else {
          nextAllowed = removeProcesses(nextAllowed, source.processes);
        }
      }

      setAllowedPlayersText(nextAllowed.join(", "));
      setBlockedProcessesText(nextBlocked.join(", "));
      void persistSettings(
        buildCurrentSettings({
          allowedPlayers: nextAllowed,
          blockedProcesses: nextBlocked,
        }),
        { silentSuccess: true },
      );
    };

    const enabledVideoCount = RECOGNITION_VIDEO_PLAYERS.filter(isSourceEnabled).length;
    const enabledBrowserCount = RECOGNITION_BROWSERS.filter(isSourceEnabled).length;

    return (
      <div className="mineral-panel space-y-5 p-5">
      <div>
        <h2 className="font-display text-sm font-semibold text-[#EDF4F7]">
          Automatic Media Player Recognition
        </h2>
        <p className="mt-1 text-xs text-[#758D9D]">
          Detect active anime episodes playing in desktop media players
        </p>
      </div>

      <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[#EDF4F7]">
        <input
          type="checkbox"
          checked={draft.recognitionEnabled}
          onChange={(e) =>
            void persistSettings(
              buildCurrentSettings({ recognitionEnabled: e.target.checked }),
              { silentSuccess: true },
            )
          }
          className="h-4 w-4 rounded border-[#76C6D8]/30 bg-[#0B1217] accent-[#38A3B8]"
        />
        <span>Enable automatic playback detection</span>
      </label>

      <div className="mineral-well space-y-2.5 p-3.5">
        <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[#EDF4F7]">
          <input
            type="checkbox"
            checked={draft.recognitionNotifyEnabled ?? true}
            onChange={(e) =>
              void persistSettings(
                buildCurrentSettings({ recognitionNotifyEnabled: e.target.checked }),
                { silentSuccess: true },
              )
            }
            className="h-4 w-4 rounded border-[#76C6D8]/30 bg-[#142029] accent-[#38A3B8]"
          />
          <span>Show notification when an episode is recognized</span>
        </label>

        <label
          className={`flex items-center gap-2.5 pl-6 text-xs ${
            (draft.recognitionNotifyEnabled ?? true)
              ? "cursor-pointer text-[#9BB0BE]"
              : "cursor-not-allowed text-[#758D9D] opacity-60"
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
            className="h-3.5 w-3.5 rounded border-[#76C6D8]/30 bg-[#142029] accent-[#38A3B8] disabled:cursor-not-allowed"
          />
          <span>Mute recognition notification sound</span>
        </label>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs text-[#9BB0BE]">
          <label htmlFor="recognition-delay-number">Update delay (seconds)</label>
          <span className="font-mono tabular-nums text-[#67D0E4]">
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
            className="mineral-input h-9 w-24 px-3 font-mono text-sm tabular-nums"
          />
        </div>
      </div>

      <div className="space-y-2">
        <span className="block text-xs text-[#9BB0BE]">When countdown reaches zero</span>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="mineral-well flex cursor-pointer items-start gap-2.5 p-3 text-xs">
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
              <span className="font-medium text-[#EDF4F7]">
                Silent auto-update with Undo toast
              </span>
              <p className="mt-1 text-[#758D9D]">
                Marks episode watched automatically and offers a quick Undo toast
              </p>
            </div>
          </label>

          <label className="mineral-well flex cursor-pointer items-start gap-2.5 p-3 text-xs">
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
              <span className="font-medium text-[#EDF4F7]">
                Wait for manual confirmation
              </span>
              <p className="mt-1 text-[#758D9D]">
                Hold at 00:00 until you click Update Now in the banner
              </p>
            </div>
          </label>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-medium text-[#9BB0BE]">Detected players &amp; browsers</span>
          <span className="font-mono text-[11px] text-[#758D9D]">
            {enabledVideoCount}/{RECOGNITION_VIDEO_PLAYERS.length} players ·{" "}
            {enabledBrowserCount}/{RECOGNITION_BROWSERS.length} browsers
          </span>
        </div>

        <div className="mineral-well overflow-hidden p-px">
          <div
            data-testid="recognition-sources-list"
            className="max-h-56 space-y-4 overflow-y-auto p-3.5"
          >
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-[#758D9D]">
              <span>Video Players</span>
              <span>On by default</span>
            </div>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {RECOGNITION_VIDEO_PLAYERS.map((player) => (
                <label
                  key={player.id}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 text-xs text-[#EDF4F7] transition-colors hover:bg-[#142029]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={player.label}
                      checked={isSourceEnabled(player)}
                      onChange={(e) => handleToggleRecognitionSource(player, e.target.checked)}
                      className="h-3.5 w-3.5 shrink-0 rounded border-[#76C6D8]/30 bg-[#0B1217] accent-[#38A3B8]"
                    />
                    <span className="truncate">{player.label}</span>
                  </span>
                  <span aria-hidden="true" className="shrink-0 font-mono text-[10px] text-[#758D9D]">
                    {player.processes[0]}
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-2 border-t border-[#76C6D8]/10 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] uppercase tracking-wider text-[#758D9D]">
              <span>Web Browsers</span>
              <span className="normal-case tracking-normal text-[#758D9D]">
                Off by default to prevent YouTube/music CPU spikes
              </span>
            </div>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {RECOGNITION_BROWSERS.map((browser) => (
                <label
                  key={browser.id}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 text-xs text-[#EDF4F7] transition-colors hover:bg-[#142029]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={browser.label}
                      checked={isSourceEnabled(browser)}
                      onChange={(e) => handleToggleRecognitionSource(browser, e.target.checked)}
                      className="h-3.5 w-3.5 shrink-0 rounded border-[#76C6D8]/30 bg-[#0B1217] accent-[#38A3B8]"
                    />
                    <span className="truncate">{browser.label}</span>
                  </span>
                  <span aria-hidden="true" className="shrink-0 font-mono text-[10px] text-[#758D9D]">
                    {browser.processes[0]}
                  </span>
                </label>
              ))}
            </div>
          </div>
          </div>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-2 text-xs text-[#9BB0BE]">
          <span>Custom allowed players (comma-separated)</span>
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
            placeholder="customplayer, chrome"
            className={`${inputClass} font-mono`}
          />
        </label>

        <label className="flex flex-col gap-2 text-xs text-[#9BB0BE]">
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
            placeholder="vlc, wmplayer"
            className={`${inputClass} font-mono`}
          />
        </label>
      </div>
    </div>
    );
  };

  const renderTorrentsSection = () => (
    <div className="mineral-panel space-y-5 p-5">
      <div>
        <h2 className="font-display text-sm font-semibold text-[#EDF4F7]">
          Torrent Search &amp; Client Handoff
        </h2>
        <p className="mt-1 text-xs text-[#758D9D]">
          Configure your nyaa.si mirror and how magnet/.torrent links are delivered
        </p>
      </div>

      <label className="flex flex-col gap-2 text-xs text-[#9BB0BE]">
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
        <span className="block text-xs text-[#9BB0BE]">Handoff Mode</span>
        <div className="space-y-2">
          <label className="mineral-well flex cursor-pointer items-center gap-2.5 px-4 py-2.5 text-xs text-[#EDF4F7]">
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

          <label className="mineral-well flex cursor-pointer items-center gap-2.5 px-4 py-2.5 text-xs text-[#EDF4F7]">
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

          <label className="mineral-well flex cursor-not-allowed items-center justify-between gap-2.5 px-4 py-2.5 text-xs text-[#758D9D] opacity-65">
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
            <span className="font-mono text-xs text-[#758D9D]">Planned</span>
          </label>
        </div>
      </div>

      {draft.torrentHandoffMode === "qbittorrent" && (
        <div className="mineral-well grid gap-3 p-4 sm:grid-cols-2">
          <label className="flex flex-col gap-2 text-xs text-[#9BB0BE] sm:col-span-2">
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
              className="mineral-input h-9 px-3 font-mono text-sm"
            />
          </label>

          <label className="flex flex-col gap-2 text-xs text-[#9BB0BE]">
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
              className="mineral-input h-9 px-3 text-sm"
            />
          </label>

          <label className="flex flex-col gap-2 text-xs text-[#9BB0BE]">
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
              className="mineral-input h-9 px-3 text-sm"
            />
          </label>

          <div className="flex flex-col gap-2 text-xs text-[#9BB0BE] sm:col-span-2">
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
                className="mineral-input h-9 min-w-0 flex-1 px-3 font-mono text-sm"
              />
              <button
                type="button"
                onClick={() => void handleBrowseQbitSavePath()}
                aria-label="Browse torrent save folder"
                className="gem-btn h-9 shrink-0 gap-1.5 px-3 text-xs"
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
                  className="gem-btn h-9 shrink-0 px-2.5 text-xs"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <label className="flex flex-col gap-2 text-xs text-[#9BB0BE]">
            <span>Anime Category (optional)</span>
            <input
              type="text"
              aria-label="qBittorrent Anime Category"
              value={qbitAnimeCategory}
              onChange={(e) => {
                const value = e.target.value;
                setQbitAnimeCategory(value);
                scheduleAutoSave(
                  buildCurrentSettings({ qbittorrentAnimeCategory: value.trim() || null }),
                );
              }}
              onBlur={(e) =>
                persistIfChanged(
                  buildCurrentSettings({ qbittorrentAnimeCategory: e.target.value.trim() || null }),
                )
              }
              placeholder="beryl-anime"
              className={`${inputClass} font-mono`}
            />
          </label>

          <label className="flex flex-col gap-2 text-xs text-[#9BB0BE]">
            <span>Manga Category (optional)</span>
            <input
              type="text"
              aria-label="qBittorrent Manga Category"
              value={qbitMangaCategory}
              onChange={(e) => {
                const value = e.target.value;
                setQbitMangaCategory(value);
                scheduleAutoSave(
                  buildCurrentSettings({ qbittorrentMangaCategory: value.trim() || null }),
                );
              }}
              onBlur={(e) =>
                persistIfChanged(
                  buildCurrentSettings({ qbittorrentMangaCategory: e.target.value.trim() || null }),
                )
              }
              placeholder="beryl-manga"
              className={`${inputClass} font-mono`}
            />
          </label>

          <label className="flex flex-col gap-2 text-xs text-[#9BB0BE]">
            <span>Anime Tag (optional, added alongside beryl)</span>
            <input
              type="text"
              aria-label="qBittorrent Anime Tag"
              value={qbitAnimeTag}
              onChange={(e) => {
                const value = e.target.value;
                setQbitAnimeTag(value);
                scheduleAutoSave(
                  buildCurrentSettings({ qbittorrentAnimeTag: value.trim() || null }),
                );
              }}
              onBlur={(e) =>
                persistIfChanged(
                  buildCurrentSettings({ qbittorrentAnimeTag: e.target.value.trim() || null }),
                )
              }
              placeholder="beryl-anime"
              className={`${inputClass} font-mono`}
            />
          </label>

          <label className="flex flex-col gap-2 text-xs text-[#9BB0BE]">
            <span>Manga Tag (optional, added alongside beryl)</span>
            <input
              type="text"
              aria-label="qBittorrent Manga Tag"
              value={qbitMangaTag}
              onChange={(e) => {
                const value = e.target.value;
                setQbitMangaTag(value);
                scheduleAutoSave(
                  buildCurrentSettings({ qbittorrentMangaTag: value.trim() || null }),
                );
              }}
              onBlur={(e) =>
                persistIfChanged(
                  buildCurrentSettings({ qbittorrentMangaTag: e.target.value.trim() || null }),
                )
              }
              placeholder="beryl-manga"
              className={`${inputClass} font-mono`}
            />
          </label>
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
      <div className="mineral-panel space-y-4 p-5">
        <div>
          <h2 className="font-display text-sm font-semibold text-[#EDF4F7]">Behavior &amp; Tray</h2>
          <p className="mt-1 text-xs text-[#758D9D]">
            Configure window closing and startup behavior
          </p>
        </div>

        <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[#EDF4F7]">
          <input
            type="checkbox"
            checked={draft.minimizeToTray}
            onChange={(e) =>
              void persistSettings(buildCurrentSettings({ minimizeToTray: e.target.checked }))
            }
            className="h-4 w-4 rounded border-[#76C6D8]/30 bg-[#0B1217] accent-[#38A3B8]"
          />
          <span>Minimize to system tray on close</span>
        </label>

        <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[#EDF4F7]">
          <input
            type="checkbox"
            checked={draft.launchOnStartup}
            onChange={(e) =>
              void persistSettings(buildCurrentSettings({ launchOnStartup: e.target.checked }))
            }
            className="h-4 w-4 rounded border-[#76C6D8]/30 bg-[#0B1217] accent-[#38A3B8]"
          />
          <span>Launch on Windows startup</span>
        </label>

        <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[#EDF4F7]">
          <input
            type="checkbox"
            checked={Boolean(draft.startMinimized)}
            onChange={(e) =>
              void persistSettings(buildCurrentSettings({ startMinimized: e.target.checked }))
            }
            className="h-4 w-4 rounded border-[#76C6D8]/30 bg-[#0B1217] accent-[#38A3B8]"
          />
          <span>Start minimized to system tray</span>
        </label>

        <label className="flex flex-wrap items-center justify-between gap-3 pt-2 text-sm text-[#EDF4F7]">
          <div>
            <span>Startup tab</span>
            <p className="text-xs text-[#758D9D]">
              Choose which view opens on launch or restore your last active tab
            </p>
          </div>
          <select
            aria-label="Startup tab"
            value={draft.startupTab ?? "currentlyWatching"}
            onChange={(e) =>
              void persistSettings(
                buildCurrentSettings({
                  startupTab: e.target.value as AppSettings["startupTab"],
                }),
              )
            }
            className="mineral-input h-9 min-w-[210px] px-3 text-xs font-medium"
          >
            {STARTUP_TAB_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mineral-panel space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#EDF4F7]">
              Local Backup &amp; Export
            </h2>
            <p className="mt-1 text-xs text-[#758D9D]">
              Export your local anime &amp; manga lists, notes, custom manga read URLs, and folder
              overrides
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={exportingFormat !== null}
              onClick={() => void handleExportBackup("json")}
              className="gem-btn gem-btn-beryl gem-btn-sm h-8 gap-1.5 px-3 text-xs"
            >
              <Download strokeWidth={1.5} className="h-3.5 w-3.5" />
              <span>{exportingFormat === "json" ? "Exporting" : "Export JSON"}</span>
            </button>
            <button
              type="button"
              disabled={exportingFormat !== null}
              onClick={() => void handleExportBackup("malXml")}
              className="gem-btn gem-btn-sm h-8 gap-1.5 px-3 text-xs"
            >
              <Download strokeWidth={1.5} className="h-3.5 w-3.5" />
              <span>{exportingFormat === "malXml" ? "Exporting" : "Export MAL XML"}</span>
            </button>
          </div>
        </div>
      </div>

      <div className="mineral-panel space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#EDF4F7]">Image Cache</h2>
            <p className="mt-1 text-xs text-[#758D9D]">
              Locally cached poster and banner art for fast, reliable display
            </p>
          </div>

          <button
            type="button"
            disabled={isClearingCache}
            onClick={() => void handleClearImageCache()}
            className="gem-btn gem-btn-garnet gem-btn-sm h-8 gap-1.5 px-3 text-xs"
          >
            <Trash2 strokeWidth={1.5} className="h-4 w-4" />
            <span>{isClearingCache ? "Clearing" : "Clear Image Cache"}</span>
          </button>
        </div>

        {isLoadingCache ? (
          <p className="text-xs text-[#758D9D]">Loading cache statistics</p>
        ) : cacheStats ? (
          <div className="mineral-well space-y-1 p-4 text-xs">
            <div className="flex items-center gap-2 font-mono font-medium tabular-nums text-[#EDF4F7]">
              <HardDrive strokeWidth={1.5} className="h-4 w-4 text-[#758D9D]" />
              <span>
                {cacheStats.fileCount} cached files · {formatFileSize(cacheStats.totalBytes)}
              </span>
            </div>
            <p className="truncate font-mono text-xs text-[#758D9D]">
              {cacheStats.cacheDir}
            </p>
          </div>
        ) : (
          <p className="text-xs text-[#758D9D]">Cache statistics unavailable</p>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#76C6D8]/[0.12] pb-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-[-0.01em] leading-tight text-[#EDF4F7]">Settings</h1>
          <p className="mt-1 text-sm text-[#9BB0BE]">
            Configure sync services, library folders, recognition, and torrents
          </p>
        </div>
        <span
          aria-live="polite"
          className={`font-mono text-xs transition-opacity duration-150 ${
            saveIndicator === "saved"
              ? "text-[#72E3AD]"
              : saveIndicator === "saving"
                ? "text-[#67D0E4]"
                : "text-[#758D9D]"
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
        <div className="mineral-panel h-64" />
      ) : (
        <div className="flex flex-col gap-6 md:flex-row md:items-start">
          <div className="flex shrink-0 flex-col gap-3 md:w-56">
            <div className="mineral-well overflow-hidden p-px">
              <nav
                aria-label="Settings sections"
                className="flex flex-row gap-1 overflow-x-auto p-1 md:flex-col"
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
                      className={`flex h-9 items-center gap-2 whitespace-nowrap px-3 text-left text-xs transition-colors duration-150 ${
                        active
                          ? "mineral-nav-active font-display font-semibold text-[#F1FAFC]"
                          : "rounded font-display font-medium text-[#9BB0BE] hover:bg-[#142029] hover:text-[#EDF4F7]"
                      }`}
                    >
                      <Icon
                        strokeWidth={1.5}
                        className={`h-4 w-4 shrink-0 ${
                          active ? "text-[#79E1F4]" : "text-[#758D9D]"
                        }`}
                      />
                      <span>{section.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>

            <div className="mineral-panel space-y-2.5 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-xs font-semibold text-[#EDF4F7]">Beryl</span>
                <span
                  data-testid="settings-app-version"
                  className="mineral-clasp border border-[#38A3B8]/40 bg-[#143641] px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-[#8CE6F7]"
                >
                  v{appVersion}
                </span>
              </div>

              {updateInfo && (
                <div
                  className={`mineral-clasp border px-2 py-1 font-mono text-[11px] font-medium ${
                    updateInfo.updateAvailable
                      ? "border-[#4CC38A]/40 bg-[#14392C] text-[#7BE8B4]"
                      : "border-[#76C6D8]/16 bg-[#0B1217] text-[#9BB0BE]"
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
                  className="gem-btn gem-btn-beryl gem-btn-sm h-8 w-full gap-1.5 px-3 text-xs"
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
                  className={`gem-btn gem-btn-sm h-8 w-full gap-1.5 px-3 text-xs ${
                    updateInfo?.updateAvailable ? "gem-btn-emerald" : ""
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
                    className="gem-btn gem-btn-sm h-7 w-full gap-1.5 px-2.5 text-[11px]"
                  >
                    <ExternalLink strokeWidth={1.5} className="h-3 w-3 shrink-0" />
                    <span>Release Notes</span>
                  </button>
                )}
              </div>

              {updateError && (
                <div className="mineral-well mineral-well-garnet px-2.5 py-2 text-[11px] text-[#EDF4F7]">
                  {updateError}
                </div>
              )}

              {updateInfo?.updateAvailable && (
                <div className="mineral-well mineral-well-emerald space-y-1.5 p-2.5 text-[11px]">
                  <div className="font-display font-semibold text-[#EDF4F7]">
                    {updateInfo.releaseName ?? `Beryl v${updateInfo.latestVersion}`}
                  </div>
                  {updateInfo.assetName && (
                    <div className="truncate font-mono text-[10px] text-[#758D9D]">
                      {updateInfo.assetName}
                      {updateInfo.assetSize ? ` · ${formatFileSize(updateInfo.assetSize)}` : ""}
                    </div>
                  )}
                  {updateInfo.releaseNotes && (
                    <p className="max-h-24 overflow-y-auto whitespace-pre-wrap text-[#9BB0BE]">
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
