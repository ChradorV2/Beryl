import { useState } from "react";
import { CheckCircle2, Pause, Play, RotateCcw, Tv, X } from "lucide-react";
import { formatCountdown } from "../lib/animeHelpers";
import { tauriApi } from "../lib/tauri";
import { useAppStore } from "../store/appStore";
import { ReliablePoster } from "./ReliablePoster";

export function NowPlayingBanner() {
  const playbackState = useAppStore((s) => s.playbackState);
  const settings = useAppStore((s) => s.settings);
  const setPlaybackState = useAppStore((s) => s.setPlaybackState);
  const setSelectedAnimeId = useAppStore((s) => s.setSelectedAnimeId);
  const addToast = useAppStore((s) => s.addToast);

  const [isCommitting, setIsCommitting] = useState(false);
  const [isDismissing, setIsDismissing] = useState(false);

  if (!playbackState) {
    const detectionEnabled = settings?.recognitionEnabled ?? true;
    return (
      <section
        aria-label="Now Playing"
        data-testid="now-playing-idle"
        className="relative flex flex-wrap items-center justify-between gap-3 overflow-hidden rounded-xl border border-[#EDEDED]/[0.08] bg-[#141415] px-4 py-3 pl-5"
      >
        <span
          aria-hidden="true"
          className="absolute inset-y-0 left-0 w-1 bg-[#EDEDED]/15"
        />
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#EDEDED]/[0.06] bg-[#19191B] text-[#85858B]">
            <Tv strokeWidth={1.5} className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium text-[#A1A1A6]">
              Nothing playing at the moment
            </p>
            <p className="text-xs text-[#85858B]">
              {detectionEnabled
                ? "Listening for anime episodes in supported media players"
                : "Automatic playback detection is turned off in Settings"}
            </p>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[#EDEDED]/[0.06] bg-[#19191B] px-2.5 py-1 font-mono text-[11px] text-[#85858B]">
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 rounded-full bg-[#85858B]/60"
          />
          {detectionEnabled ? "Idle" : "Paused"}
        </span>
      </section>
    );
  }

  const totalDelay = Math.max(1, playbackState.totalDelaySecs);
  const elapsedPct = playbackState.committed
    ? 100
    : Math.min(100, Math.max(0, ((totalDelay - playbackState.remainingSecs) / totalDelay) * 100));

  const handleUpdateNow = async () => {
    if (isCommitting || playbackState.committed) return;
    setIsCommitting(true);
    try {
      const next = await tauriApi.commitPlaybackNow();
      setPlaybackState(next);
    } catch (err) {
      addToast({
        title: "Failed to commit playback progress",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setIsCommitting(false);
    }
  };

  const handleDismiss = async () => {
    if (isDismissing) return;
    setIsDismissing(true);
    try {
      await tauriApi.dismissPlayback();
      setPlaybackState(null);
    } catch (err) {
      addToast({
        title: "Failed to dismiss playback banner",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setIsDismissing(false);
    }
  };

  const railColor =
    playbackState.isPaused && !playbackState.committed ? "bg-[#D9A14A]" : "bg-[#38A3B8]";

  return (
    <section
      aria-label="Now Playing"
      className="relative overflow-hidden rounded-2xl border border-[#EDEDED]/[0.1] bg-[#19191B]"
    >
      <span
        aria-hidden="true"
        className={`absolute inset-y-0 left-0 w-1 ${railColor}`}
      />

      <div className="flex flex-col gap-4 p-4 pl-5 sm:flex-row sm:items-center sm:justify-between sm:p-5 sm:pl-6">
        <div className="flex min-w-0 items-center gap-4">
          <button
            type="button"
            onClick={() => setSelectedAnimeId(playbackState.animeId)}
            aria-label={`Open ${playbackState.animeTitle} details`}
            className="h-24 w-16 shrink-0 overflow-hidden rounded-lg border border-[#EDEDED]/[0.08] bg-[#0F0F10] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5CC2D6]/60"
          >
            <ReliablePoster
              coverUrl={playbackState.coverUrl}
              title={playbackState.animeTitle}
              className="h-full w-full"
            />
          </button>

          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {playbackState.committed ? (
                playbackState.isRewatch ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#94A7EB]">
                    <RotateCcw strokeWidth={1.5} className="h-3.5 w-3.5" />
                    Rewatch
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#4CC38A]">
                    <CheckCircle2 strokeWidth={1.5} className="h-3.5 w-3.5" />
                    Tracked
                  </span>
                )
              ) : playbackState.isPaused ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-[#D9A14A]">
                  <Pause strokeWidth={1.5} className="h-3.5 w-3.5" />
                  Paused
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-medium text-[#5CC2D6]">
                  <Play strokeWidth={1.5} className="h-3.5 w-3.5 fill-current" />
                  Now Playing
                </span>
              )}

              <span className="text-[#85858B]">·</span>

              <span className="inline-flex items-center gap-1 text-[#A1A1A6]">
                <Tv strokeWidth={1.5} className="h-3.5 w-3.5 text-[#85858B]" />
                {playbackState.playerName}
              </span>

              <span className="text-[#85858B]">·</span>

              <span className="font-mono font-medium tabular-nums text-[#EDEDED]">
                Episode {playbackState.episode}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setSelectedAnimeId(playbackState.animeId)}
              className="block truncate text-left text-lg font-medium text-[#EDEDED] transition-colors duration-150 hover:text-[#5CC2D6]"
            >
              {playbackState.animeTitle}
            </button>

            <p className="truncate font-mono text-xs text-[#85858B]" title={playbackState.rawTitle}>
              {playbackState.rawTitle}
            </p>

            <div className="flex items-center gap-3 pt-1">
              <div className="h-1.5 w-36 overflow-hidden rounded bg-[#232325] sm:w-48">
                <div
                  className={`h-full rounded-l ${railColor}`}
                  style={{ width: `${elapsedPct}%` }}
                />
              </div>

              {playbackState.committed ? (
                <span className="text-xs font-medium text-[#4CC38A]">
                  {playbackState.isRewatch
                    ? "Rewatch detected · progress unchanged"
                    : "Episode progress saved"}
                </span>
              ) : (
                <span className="font-mono text-xs tabular-nums text-[#A1A1A6]">
                  {formatCountdown(playbackState.remainingSecs)}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
          {!playbackState.committed && (
            <button
              type="button"
              onClick={() => void handleUpdateNow()}
              disabled={isCommitting}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#38A3B8]/35 bg-[#38A3B8]/16 px-4 text-xs font-medium text-[#5CC2D6] transition-[background-color,transform,opacity] duration-150 hover:bg-[#38A3B8]/26 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CheckCircle2 strokeWidth={1.5} className="h-4 w-4" />
              {isCommitting ? "Updating" : "Update Now"}
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleDismiss()}
            disabled={isDismissing}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#EDEDED]/[0.08] bg-[#232325] px-3 text-xs font-medium text-[#A1A1A6] transition-colors duration-150 hover:bg-[#2B2B2E] hover:text-[#EDEDED] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <X strokeWidth={1.5} className="h-4 w-4" />
            Dismiss
          </button>
        </div>
      </div>
    </section>
  );
}
