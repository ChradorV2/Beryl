import { useEffect, useRef } from "react";
import { AnimeDetailModal } from "./components/AnimeDetailModal";
import { CatalogPreviewModal } from "./components/CatalogPreviewModal";
import { MangaDetailModal } from "./components/MangaDetailModal";
import { Sidebar } from "./components/Sidebar";
import { ToastHost } from "./components/ToastHost";
import { TopBar } from "./components/TopBar";
import { tauriApi, tauriEvents } from "./lib/tauri";
import type { AnimeEntry, AnimePatch, AnimeStatus, PlaybackState } from "./lib/types";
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
import { TORRENT_CACHE_TTL_MS, UPDATE_BANNER_TTL_MS, useAppStore } from "./store/appStore";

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

  useEffect(() => {
    syncPreCommitSnapshot(preCommitSnapshotRef, playbackState, animeList);
  }, [playbackState, animeList]);

  // Run one silent GitHub update check on startup; show sidebar banner for 3 minutes if an update exists.
  useEffect(() => {
    if (!initialLoadDone || startupUpdateCheckedRef.current) return;
    startupUpdateCheckedRef.current = true;

    let cancelled = false;
    let hideTimer: number | null = null;

    void tauriApi
      .checkForUpdates(settings?.githubRepo ?? null)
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
  }, [initialLoadDone, settings?.githubRepo]);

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

  // Clear torrent search cache only after 10 minutes of the app being unfocused/inactive.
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

        const unlistenList = await tauriEvents.onAnimeListUpdated(() => {
          void useAppStore.getState().refreshAnimeList();
        });

        const unlistenMangaList = await tauriEvents.onMangaListUpdated(() => {
          void useAppStore.getState().refreshMangaList();
        });

        const unlistenSync = await tauriEvents.onSyncStatusChanged((payload) => {
          const store = useAppStore.getState();
          store.setSyncStatus(payload);
          if (payload.state === "error" && payload.message) {
            store.notifySyncError(payload.message);
          }
        });

        const unlistenScan = await tauriEvents.onLibraryScanComplete((report) => {
          useAppStore.getState().setLastScanReport(report);
        });

        if (disposed) {
          unlistenPlayback();
          unlistenList();
          unlistenMangaList();
          unlistenSync();
          unlistenScan();
        } else {
          unlisteners.push(
            unlistenPlayback,
            unlistenList,
            unlistenMangaList,
            unlistenSync,
            unlistenScan,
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
      <ToastHost />
    </div>
  );
}

export default App;
