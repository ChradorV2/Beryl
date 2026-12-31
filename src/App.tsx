import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { AnimeDetailModal } from "./components/AnimeDetailModal";
import { CatalogPreviewModal } from "./components/CatalogPreviewModal";
import { MangaDetailModal } from "./components/MangaDetailModal";
import { Sidebar } from "./components/Sidebar";
import { ToastHost } from "./components/ToastHost";
import { TopBar } from "./components/TopBar";
import { WhatsNewModal } from "./components/WhatsNewModal";
import { tauriApi, tauriEvents } from "./lib/tauri";
import type {
  AnimeEntry,
  AnimePatch,
  AnimeStatus,
  PlaybackState,
  WhatsNewInfo,
} from "./lib/types";
import { AnimeListPage } from "./pages/AnimeListPage";
import { CurrentlyReadingPage } from "./pages/CurrentlyReadingPage";
import { CurrentlyWatchingPage } from "./pages/CurrentlyWatchingPage";
import { DiscoverPage } from "./pages/DiscoverPage";
import { ForYouPage } from "./pages/ForYouPage";
import { HistoryPage } from "./pages/HistoryPage";
import { MangaListPage } from "./pages/MangaListPage";
import { SettingsPage } from "./pages/SettingsPage";
import { StatisticsPage } from "./pages/StatisticsPage";
import { TorrentsPage } from "./pages/TorrentsPage";
import {
  TORRENT_CACHE_TTL_MS,
  UPDATE_BANNER_TTL_MS,
  isTransientOutageError,
  useAppStore,
} from "./store/appStore";

interface PreCommitSnapshot {
  animeId: number;
  episode: number;
  episodesWatched: number;
  status: AnimeStatus;
}

function syncPreCommitSnapshot(
  snapshotRef: { current: PreCommitSnapshot | null },
  playback: PlaybackState | null,
  entries: AnimeEntry[],
): void {
  if (!playback) {
    snapshotRef.current = null;
    return;
  }
  if (playback.committed) {
    return;
  }
  const existing = snapshotRef.current;
  if (
    existing !== null &&
    existing.animeId === playback.animeId &&
    existing.episode === playback.episode
  ) {
    return;
  }
  const entry = entries.find((item) => item.id === playback.animeId);
  if (entry) {
    snapshotRef.current = {
      animeId: playback.animeId,
      episode: playback.episode,
      episodesWatched: entry.episodesWatched,
      status: entry.status,
    };
  }
}

export function App() {
  const activeTab = useAppStore((s) => s.activeTab);
  const animeList = useAppStore((s) => s.animeList);
  const playbackState = useAppStore((s) => s.playbackState);
  const settings = useAppStore((s) => s.settings);
  const initialLoadDone = useAppStore((s) => s.initialLoadDone);
  const loadInitialData = useAppStore((s) => s.loadInitialData);
  const preCommitSnapshotRef = useRef<PreCommitSnapshot | null>(null);
  const startupUpdateCheckedRef = useRef(false);
  const whatsNewCheckedRef = useRef(false);
  const [whatsNewInfo, setWhatsNewInfo] = useState<WhatsNewInfo | null>(null);

  const handleDismissWhatsNew = useCallback(() => {
    setWhatsNewInfo(null);
    void tauriApi.dismissPendingWhatsNew().catch(() => {
      // Ignore non-Tauri preview errors
    });
  }, []);

  useEffect(() => {
    syncPreCommitSnapshot(preCommitSnapshotRef, playbackState, animeList);
  }, [playbackState, animeList]);

  // Show one-time What's New changelog recap on first launch after an in-app update.
  useEffect(() => {
    if (!initialLoadDone || whatsNewCheckedRef.current) return;
    whatsNewCheckedRef.current = true;

    let cancelled = false;
    void tauriApi
      .getPendingWhatsNew(useAppStore.getState().settings?.githubRepo ?? null)
      .then((info) => {
        if (!cancelled && info) {
          setWhatsNewInfo(info);
        }
      })
      .catch(() => {
        // Silent failure if offline or running in browser preview
      });

    return () => {
      cancelled = true;
    };
  }, [initialLoadDone]);

  // Run one silent GitHub update check on startup; show sidebar banner for 3 minutes if an update exists.
  useEffect(() => {
    if (!initialLoadDone || startupUpdateCheckedRef.current) return;
    startupUpdateCheckedRef.current = true;

    let cancelled = false;
    let hideTimer: number | null = null;

    void tauriApi
      .checkForUpdates(useAppStore.getState().settings?.githubRepo ?? null)
      .then((result) => {
        if (cancelled || !result) return;
        const hasUpdate = Boolean(result.updateAvailable);
        useAppStore.getState().setUpdateInfo(result, hasUpdate);
        if (hasUpdate) {
          hideTimer = window.setTimeout(() => {
            useAppStore.getState().dismissUpdateBanner();
          }, UPDATE_BANNER_TTL_MS);
        }
      })
      .catch(() => {
        // Silent failure on startup when offline or rate-limited
      });

    return () => {
      cancelled = true;
      if (hideTimer !== null) {
        window.clearTimeout(hideTimer);
      }
    };
  }, [initialLoadDone]);

  // Poll qBittorrent queue globally while configured so the sidebar queue widget stays live.
  useEffect(() => {
    const qbitConfigured =
      settings?.torrentHandoffMode === "qbittorrent" &&
      Boolean(settings.qbittorrentUrl?.trim());
    if (!qbitConfigured) {
      useAppStore.getState().setQbitDownloads([]);
      return;
    }

    let cancelled = false;
    const poll = async () => {
      try {
        const list = await tauriApi.getQbittorrentDownloads();
        if (!cancelled && Array.isArray(list)) {
          useAppStore.getState().setQbitDownloads(list);
        }
      } catch {
        // Ignore offline/preview failures silently
      }
    };

    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 4000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [settings?.torrentHandoffMode, settings?.qbittorrentUrl]);

  // Clear torrent search cache only after 5 minutes of the app being unfocused/inactive.
  useEffect(() => {
    let idleTimer: number | null = null;

    const clearIdleTimer = () => {
      if (idleTimer !== null) {
        window.clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const scheduleIdleWipe = () => {
      if (!useAppStore.getState().torrentCache) return;
      if (idleTimer !== null) return;
      idleTimer = window.setTimeout(() => {
        idleTimer = null;
        useAppStore.getState().setTorrentCache(null);
      }, TORRENT_CACHE_TTL_MS);
    };

    const handleBlur = () => scheduleIdleWipe();
    const handleFocus = () => clearIdleTimer();
    const handleVisibility = () => {
      if (document.hidden) {
        scheduleIdleWipe();
      } else {
        clearIdleTimer();
      }
    };

    window.addEventListener("blur", handleBlur);
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      clearIdleTimer();
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  // Track connectivity and quietly retry sync when back online or after a transient MAL/5xx outage.
  useEffect(() => {
    const syncOfflineState = () => {
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      useAppStore.getState().setBrowserOffline(offline);
    };

    const attemptQuietRecovery = () => {
      const store = useAppStore.getState();
      const activeService = store.settings?.activeService ?? store.syncStatus.service;
      if (activeService === "localOnly" || store.syncStatus.state === "syncing") {
        return;
      }
      const inOutage =
        store.syncStatus.state === "error" &&
        isTransientOutageError(store.syncStatus.message, false);
      if (inOutage || store.pendingSyncCount > 0) {
        void store.triggerSync({ quiet: true });
      }
    };

    const handleOffline = () => {
      useAppStore.getState().setBrowserOffline(true);
    };
    const handleOnline = () => {
      useAppStore.getState().setBrowserOffline(false);
      attemptQuietRecovery();
    };

    syncOfflineState();
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    const retryTimer = window.setInterval(() => {
      const store = useAppStore.getState();
      if (store.isBrowserOffline) return;
      if (
        store.syncStatus.state === "error" &&
        isTransientOutageError(store.syncStatus.message, false)
      ) {
        attemptQuietRecovery();
      }
    }, 60_000);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.clearInterval(retryTimer);
    };
  }, []);

  // Wire native Tauri v2 OS folder drag-and-drop onto AnimeCard / AnimeDetailModal drop targets.
  useEffect(() => {
    let disposed = false;
    let unlistenDrop: (() => void) | null = null;

    const resolveDropTargetAnimeId = (pos?: { x: number; y: number }): number | null => {
      if (!pos || typeof document.elementsFromPoint !== "function") return null;
      const dpr = window.devicePixelRatio || 1;
      const candidates: Array<[number, number]> =
        dpr !== 1 ? [[pos.x / dpr, pos.y / dpr], [pos.x, pos.y]] : [[pos.x, pos.y]];
      for (const [cx, cy] of candidates) {
        const elements = document.elementsFromPoint(cx, cy);
        for (const el of elements) {
          const dropEl = (el as HTMLElement).closest?.("[data-anime-drop-id]") as HTMLElement | null;
          if (dropEl) {
            const parsed = Number.parseInt(dropEl.dataset.animeDropId ?? "", 10);
            if (Number.isFinite(parsed)) {
              return parsed;
            }
          }
        }
      }
      return null;
    };

    const registerDropListener = async () => {
      try {
        const webview = getCurrentWebview();
        if (!webview || typeof webview.onDragDropEvent !== "function") return;
        const unlisten = await webview.onDragDropEvent((event) => {
          const store = useAppStore.getState();
          const payload = event.payload;
          if (payload.type === "enter" || payload.type === "over") {
            const targetId = resolveDropTargetAnimeId(payload.position);
            store.setHoveredDropAnimeId(targetId);
          } else if (payload.type === "drop") {
            const targetId =
              resolveDropTargetAnimeId(payload.position) ??
              store.hoveredDropAnimeId ??
              store.selectedAnimeId;
            store.setHoveredDropAnimeId(null);
            const firstPath = payload.paths?.[0];
            if (targetId !== null && firstPath) {
              void store.assignAnimeFolderFromDrop(targetId, firstPath);
            }
          } else {
            store.setHoveredDropAnimeId(null);
          }
        });
        if (disposed) {
          unlisten();
        } else {
          unlistenDrop = unlisten;
        }
      } catch {
        // Ignore in browser preview or test environments without Tauri webview IPC
      }
    };

    void registerDropListener();
    return () => {
      disposed = true;
      if (unlistenDrop) unlistenDrop();
      useAppStore.getState().setHoveredDropAnimeId(null);
    };
  }, []);

  // Wire Alt+Left / Alt+Right and mouse side buttons (4/5 -> button 3/4) to Back / Forward history.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key === "ArrowLeft") {
        if (useAppStore.getState().navigateBack()) {
          event.preventDefault();
        }
      } else if (event.key === "ArrowRight") {
        if (useAppStore.getState().navigateForward()) {
          event.preventDefault();
        }
      }
    };

    const handleMouseDown = (event: MouseEvent) => {
      if (event.button === 3 || event.button === 4) {
        event.preventDefault();
      }
    };

    const handleMouseUp = (event: MouseEvent) => {
      if (event.button === 3) {
        event.preventDefault();
        useAppStore.getState().navigateBack();
      } else if (event.button === 4) {
        event.preventDefault();
        useAppStore.getState().navigateForward();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, []);

  useEffect(() => {
    void loadInitialData();

    let disposed = false;
    const unlisteners: Array<() => void> = [];

    const registerListeners = async () => {
      try {
        const unlistenPlayback = await tauriEvents.onPlaybackStateChanged((nextPlayback) => {
          const store = useAppStore.getState();
          const prevPlayback = store.playbackState;
          store.setPlaybackState(nextPlayback);
          syncPreCommitSnapshot(preCommitSnapshotRef, nextPlayback, store.animeList);

          const isNewlyRecognized =
            nextPlayback !== null &&
            (prevPlayback === null ||
              prevPlayback.animeId !== nextPlayback.animeId ||
              prevPlayback.episode !== nextPlayback.episode);

          if (isNewlyRecognized && (store.settings?.recognitionNotifyEnabled ?? true)) {
            const muted = store.settings?.recognitionNotifyMuted ?? false;
            void tauriApi
              .sendRecognitionNotification(
                `Now Watching · ${nextPlayback.animeTitle}`,
                `Episode ${nextPlayback.episode} recognized in ${nextPlayback.playerName}`,
                muted,
              )
              .catch(() => {});
            store.addToast({
              title: `Recognized ${nextPlayback.animeTitle} · Ep ${nextPlayback.episode}`,
              description: `Detected in ${nextPlayback.playerName}`,
              variant: "info",
              durationMs: 5000,
            });
          }

          const isNewCommit =
            prevPlayback === null ||
            prevPlayback.animeId !== nextPlayback?.animeId ||
            prevPlayback.episode !== nextPlayback?.episode ||
            !prevPlayback.committed;

          const justCommittedAuto =
            nextPlayback !== null &&
            nextPlayback.committed &&
            !nextPlayback.isRewatch &&
            nextPlayback.remainingSecs === 0 &&
            isNewCommit &&
            (store.settings?.recognitionSilentUpdate ?? true);

          if (justCommittedAuto) {
            const snapshot = preCommitSnapshotRef.current;
            const hasMatchingSnapshot =
              snapshot !== null &&
              snapshot.animeId === nextPlayback.animeId &&
              snapshot.episode === nextPlayback.episode;

            const undoPatch: AnimePatch = hasMatchingSnapshot
              ? {
                  episodesWatched: snapshot.episodesWatched,
                  status: snapshot.status,
                }
              : {
                  episodesWatched: Math.max(0, nextPlayback.episode - 1),
                };

            preCommitSnapshotRef.current = null;

            store.addToast({
              title: `Updated ${nextPlayback.animeTitle} · Ep ${nextPlayback.episode}`,
              description: `Auto-tracked in ${nextPlayback.playerName}`,
              variant: "success",
              durationMs: 8000,
              action: {
                label: "Undo",
                onClick: async () => {
                  try {
                    await useAppStore
                      .getState()
                      .updateAnimeProgress(nextPlayback.animeId, undoPatch);
                  } catch (err) {
                    useAppStore.getState().addToast({
                      title: "Could not undo episode update",
                      description:
                        err instanceof Error ? err.message : String(err),
                      variant: "error",
                    });
                  }
                },
              },
            });
          }
        });

        const unlistenUnmatched = await tauriEvents.onUnmatchedPlaybackChanged((nextUnmatched) => {
          useAppStore.getState().setUnmatchedPlayback(nextUnmatched);
        });

        const unlistenList = await tauriEvents.onAnimeListUpdated((payload) => {
          const prevStatuses = new Map(
            useAppStore.getState().animeList.map((entry) => [entry.id, entry.status]),
          );
          void useAppStore
            .getState()
            .refreshAnimeList()
            .then(() => {
              if (payload.reason !== "playback_committed") return;
              const store = useAppStore.getState();
              for (const entry of store.animeList) {
                const prev = prevStatuses.get(entry.id);
                if (prev && prev !== "completed" && entry.status === "completed") {
                  void store.checkSequelNudge(entry);
                }
              }
            });
        });

        const unlistenMangaList = await tauriEvents.onMangaListUpdated(() => {
          void useAppStore.getState().refreshMangaList();
        });

        const unlistenSync = await tauriEvents.onSyncStatusChanged((payload) => {
          const store = useAppStore.getState();
          store.setSyncStatus(payload);
          if (payload.state === "error" && payload.message) {
            store.notifySyncError(payload.message, { quietOutage: true });
          } else if (payload.state === "idle" && payload.summary && !payload.summary.skipped) {
            store.notifySyncComplete(payload.summary, true);
          }
        });

        const unlistenPendingSync = await tauriEvents.onPendingSyncChanged((count) => {
          useAppStore.getState().setPendingSyncCount(count);
        });

        const unlistenScan = await tauriEvents.onLibraryScanComplete((report) => {
          useAppStore.getState().setLastScanReport(report);
        });

        const unlistenSettings = await tauriEvents.onSettingsUpdated((nextSettings) => {
          useAppStore.getState().setSettings(nextSettings);
        });

        if (disposed) {
          unlistenPlayback();
          unlistenUnmatched();
          unlistenList();
          unlistenMangaList();
          unlistenSync();
          unlistenPendingSync();
          unlistenScan();
          unlistenSettings();
        } else {
          unlisteners.push(
            unlistenPlayback,
            unlistenUnmatched,
            unlistenList,
            unlistenMangaList,
            unlistenSync,
            unlistenPendingSync,
            unlistenScan,
            unlistenSettings,
          );
        }
      } catch {
        // Non-Tauri browser preview ignores native event listener registration
      }
    };

    void registerListeners();

    return () => {
      disposed = true;
      for (const unlisten of unlisteners) {
        unlisten();
      }
    };
  }, [loadInitialData]);

  const renderPage = () => {
    switch (activeTab) {
      case "currentlyWatching":
        return <CurrentlyWatchingPage />;
      case "animeList":
        return <AnimeListPage />;
      case "currentlyReading":
        return <CurrentlyReadingPage />;
      case "mangaList":
        return <MangaListPage />;
      case "history":
        return <HistoryPage />;
      case "statistics":
        return <StatisticsPage />;
      case "discover":
        return <DiscoverPage />;
      case "forYou":
        return <ForYouPage />;
      case "torrents":
        return <TorrentsPage />;
      case "settings":
        return <SettingsPage />;
    }
  };

  return (
    <div className="beryl-canvas flex h-screen w-screen overflow-hidden text-[#EDF4F7]">
      <Sidebar />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopBar />

        <main className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-6 lg:px-8 lg:py-8">
          <div
            data-testid={`page-slot-${activeTab}`}
            className="mx-auto flex w-full max-w-[1520px] flex-col gap-6"
          >
            {renderPage()}
          </div>
        </main>
      </div>

      <AnimeDetailModal />
      <MangaDetailModal />
      <CatalogPreviewModal />
      <WhatsNewModal info={whatsNewInfo} onDismiss={handleDismissWhatsNew} />
      <ToastHost />
    </div>
  );
}

export default App;
