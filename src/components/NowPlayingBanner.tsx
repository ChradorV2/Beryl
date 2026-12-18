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
        className="mineral-panel mineral-reveal flex flex-wrap items-center justify-between gap-3 px-4 py-3"
      >
        <div className="flex min-w-0 items-center gap-3">
          <span className="mineral-clasp flex h-8 w-8 shrink-0 items-center justify-center bg-[#0B1217] text-[#758D9D]">
            <Tv strokeWidth={1.5} className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="font-display text-sm font-semibold text-[#B4C6D2]">
              Nothing playing at the moment
            </p>
            <p className="text-xs text-[#758D9D]">
              {detectionEnabled
                ? "Listening for anime episodes in supported media players"
                : "Automatic playback detection is turned off in Settings"}
            </p>
          </div>
        </div>
        <span className="mineral-clasp inline-flex shrink-0 items-center gap-2 bg-[#0B1217] px-2.5 py-1 font-mono text-[11px] text-[#758D9D]">
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 rotate-45 bg-[#758D9D]/70"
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

  const barGradient =
    playbackState.isPaused && !playbackState.committed
      ? "bg-gradient-to-r from-[#C18935] to-[#ECC06D]"
      : "bg-gradient-to-r from-[#2F8FA3] to-[#67D0E4]";

  const slabTone = playbackState.committed
    ? "mineral-slab-emerald"
    : playbackState.isPaused
      ? "mineral-slab-amber"
      : "mineral-slab-beryl";

  return (
    <section
      aria-label="Now Playing"
      className={`mineral-slab mineral-reveal overflow-hidden ${slabTone}`}
    >
      <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="flex min-w-0 items-center gap-4">
          <button
            type="button"
            onClick={() => setSelectedAnimeId(playbackState.animeId)}
            aria-label={`Open ${playbackState.animeTitle} details`}
            className="h-24 w-16 shrink-0 overflow-hidden rounded border border-[#76C6D8]/25 bg-[#0A1014] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#67D0E4]/65"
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
                  <span className="mineral-clasp inline-flex items-center gap-1.5 bg-[#1F2849] px-2 py-0.5 font-display font-semibold text-[#B7C7FA]">
                    <RotateCcw strokeWidth={1.5} className="h-3.5 w-3.5" />
                    Rewatch
                  </span>
                ) : (
                  <span className="mineral-clasp inline-flex items-center gap-1.5 bg-[#14392C] px-2 py-0.5 font-display font-semibold text-[#7BE8B4]">
                    <CheckCircle2 strokeWidth={1.5} className="h-3.5 w-3.5" />
                    Tracked
                  </span>
                )
              ) : playbackState.isPaused ? (
                <span className="mineral-clasp inline-flex items-center gap-1.5 bg-[#362814] px-2 py-0.5 font-display font-semibold text-[#ECC06D]">
                  <Pause strokeWidth={1.5} className="h-3.5 w-3.5" />
                  Paused
                </span>
              ) : (
                <span className="mineral-clasp inline-flex items-center gap-1.5 bg-[#143641] px-2 py-0.5 font-display font-semibold text-[#8CE6F7]">
                  <Play strokeWidth={1.5} className="h-3.5 w-3.5 fill-current" />
                  Now Playing
                </span>
              )}

              <span className="text-[#758D9D]">·</span>

              <span className="inline-flex items-center gap-1 text-[#9BB0BE]">
                <Tv strokeWidth={1.5} className="h-3.5 w-3.5 text-[#758D9D]" />
                {playbackState.playerName}
              </span>

              <span className="text-[#758D9D]">·</span>

              <span className="font-mono font-medium tabular-nums text-[#EDF4F7]">
                Episode {playbackState.episode}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setSelectedAnimeId(playbackState.animeId)}
              className="font-display block truncate text-left text-xl font-semibold tracking-[-0.01em] text-[#F1FAFC] transition-colors duration-150 hover:text-[#67D0E4]"
            >
              {playbackState.animeTitle}
            </button>

            <p className="truncate font-mono text-xs text-[#758D9D]" title={playbackState.rawTitle}>
              {playbackState.rawTitle}
            </p>

            <div className="flex items-center gap-3 pt-1">
              <div className="mineral-well h-2 w-36 overflow-hidden rounded-xs sm:w-48">
                <div
                  className={`h-full ${barGradient}`}
                  style={{ width: `${elapsedPct}%` }}
                />
              </div>

              {playbackState.committed ? (
                <span className="text-xs font-medium text-[#72E3AD]">
                  {playbackState.isRewatch
                    ? "Rewatch detected · progress unchanged"
                    : "Episode progress saved"}
                </span>
              ) : (
                <span className="font-mono text-xs tabular-nums text-[#9BB0BE]">
                  {formatCountdown(playbackState.remainingSecs)}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 self-end sm:self-center">
          {!playbackState.committed && (
            <button
              type="button"
              onClick={() => void handleUpdateNow()}
              disabled={isCommitting}
              className="gem-btn gem-btn-beryl h-9 gap-2 px-4 text-xs"
            >
              <CheckCircle2 strokeWidth={1.5} className="h-4 w-4" />
              {isCommitting ? "Updating" : "Update Now"}
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleDismiss()}
            disabled={isDismissing}
            className="gem-btn h-9 gap-1.5 px-3.5 text-xs"
          >
            <X strokeWidth={1.5} className="h-4 w-4" />
            Dismiss
          </button>
        </div>
      </div>
    </section>
  );
}
