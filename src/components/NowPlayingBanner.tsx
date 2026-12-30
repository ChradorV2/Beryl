import { type FormEvent, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Link2,
  MessageSquarePlus,
  Pause,
  Play,
  RotateCcw,
  Search,
  Tv,
  X,
} from "lucide-react";
import { formatCountdown } from "../lib/animeHelpers";
import { tauriApi } from "../lib/tauri";
import type { AnimeEntry } from "../lib/types";
import { useAppStore } from "../store/appStore";
import { ReliablePoster } from "./ReliablePoster";

function sortEntriesForMatcher(entries: AnimeEntry[]): AnimeEntry[] {
  const rank = (status: AnimeEntry["status"]): number => {
    switch (status) {
      case "watching":
        return 0;
      case "planToWatch":
        return 1;
      case "onHold":
        return 2;
      case "completed":
        return 3;
      case "dropped":
        return 4;
    }
  };
  return [...entries].sort(
    (a, b) => rank(a.status) - rank(b.status) || a.title.localeCompare(b.title),
  );
}

export function NowPlayingBanner() {
  const playbackState = useAppStore((s) => s.playbackState);
  const unmatchedPlayback = useAppStore((s) => s.unmatchedPlayback);
  const animeList = useAppStore((s) => s.animeList);
  const settings = useAppStore((s) => s.settings);
  const setPlaybackState = useAppStore((s) => s.setPlaybackState);
  const setUnmatchedPlayback = useAppStore((s) => s.setUnmatchedPlayback);
  const setSelectedAnimeId = useAppStore((s) => s.setSelectedAnimeId);
  const updateAnimeProgress = useAppStore((s) => s.updateAnimeProgress);
  const addToast = useAppStore((s) => s.addToast);

  const [isCommitting, setIsCommitting] = useState(false);
  const [isDismissing, setIsDismissing] = useState(false);
  const [syncAnchor, setSyncAnchor] = useState<{
    key: string;
    baseRemaining: number;
    syncedAtMs: number;
  } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Quick one-line episode note state
  const [noteDraft, setNoteDraft] = useState("");
  const [isSavingNote, setIsSavingNote] = useState(false);

  // Manual recognition matcher state
  const [showMatcher, setShowMatcher] = useState(false);
  const [matchQuery, setMatchQuery] = useState("");
  const [selectedMatchId, setSelectedMatchId] = useState<string>("");
  const [matchEpisode, setMatchEpisode] = useState<string>("1");
  const [saveAlias, setSaveAlias] = useState(true);
  const [aliasDraft, setAliasDraft] = useState("");
  const [saveEpisodeOffset, setSaveEpisodeOffset] = useState(false);
  const [isMatching, setIsMatching] = useState(false);

  const sessionSyncKey = playbackState
    ? `${playbackState.animeId}:${playbackState.episode}:${playbackState.rawTitle}:${playbackState.playerName}:${playbackState.remainingSecs}:${playbackState.isPaused}:${playbackState.committed}`
    : "";

  const mediaIdentityKey = playbackState
    ? `matched:${playbackState.animeId}:${playbackState.episode}:${playbackState.rawTitle}`
    : unmatchedPlayback
      ? `unmatched:${unmatchedPlayback.playerName}:${unmatchedPlayback.rawTitle}`
      : "";

  useEffect(() => {
    setNoteDraft("");
    setShowMatcher(false);
    setMatchQuery("");
  }, [mediaIdentityKey]);

  useEffect(() => {
    if (!playbackState) {
      setSyncAnchor(null);
      return;
    }
    const now = Date.now();
    setSyncAnchor({
      key: sessionSyncKey,
      baseRemaining: playbackState.remainingSecs,
      syncedAtMs: now,
    });
    setNowMs(now);

    if (playbackState.committed || playbackState.isPaused || playbackState.remainingSecs <= 0) {
      return;
    }

    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 200);
    return () => window.clearInterval(timer);
  }, [sessionSyncKey]);

  const sortedLibrary = useMemo(() => sortEntriesForMatcher(animeList), [animeList]);

  const filteredCandidates = useMemo(() => {
    const q = matchQuery.trim().toLowerCase();
    if (!q) return sortedLibrary;
    return sortedLibrary.filter(
      (entry) =>
        entry.title.toLowerCase().includes(q) ||
        entry.titleEnglish?.toLowerCase().includes(q) ||
        entry.synonyms.some((syn) => syn.toLowerCase().includes(q)),
    );
  }, [sortedLibrary, matchQuery]);

  const rawParsedEpisode = playbackState
    ? (playbackState.parsedEpisode ?? playbackState.episode)
    : (unmatchedPlayback?.parsedEpisode ?? null);

  const computedOffset = useMemo(() => {
    if (rawParsedEpisode === null || rawParsedEpisode < 1) return 0;
    const ep = Number.parseInt(matchEpisode, 10);
    if (!Number.isFinite(ep) || ep < 1) return 0;
    return ep - rawParsedEpisode;
  }, [matchEpisode, rawParsedEpisode]);

  const openMatcher = () => {
    const suggestedAlias = playbackState
      ? (playbackState.parsedTitle?.trim() || playbackState.rawTitle.trim())
      : (unmatchedPlayback?.parsedTitle?.trim() || unmatchedPlayback?.rawTitle?.trim() || "");
    const suggestedEp = playbackState
      ? playbackState.episode
      : (unmatchedPlayback?.parsedEpisode ?? 1);
    const defaultCandidate =
      sortedLibrary.find((entry) => !playbackState || entry.id !== playbackState.animeId) ??
      sortedLibrary[0];

    setAliasDraft(suggestedAlias);
    setSaveAlias(suggestedAlias.length > 0);
    setSaveEpisodeOffset(false);
    setMatchEpisode(String(Math.max(1, suggestedEp)));
    setMatchQuery("");
    setSelectedMatchId(defaultCandidate ? String(defaultCandidate.id) : "");
    setShowMatcher(true);
  };

  useEffect(() => {
    if (!showMatcher) return;
    if (filteredCandidates.length === 0) {
      setSelectedMatchId("");
      return;
    }
    const stillVisible = filteredCandidates.some((e) => String(e.id) === selectedMatchId);
    if (!stillVisible) {
      setSelectedMatchId(String(filteredCandidates[0].id));
    }
  }, [showMatcher, filteredCandidates, selectedMatchId]);

  const handleManualMatchSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (isMatching) return;
    const animeId = Number.parseInt(selectedMatchId, 10);
    const parsedEp = Number.parseInt(matchEpisode, 10);
    if (!Number.isFinite(animeId) || animeId <= 0) return;
    const episode = Number.isFinite(parsedEp) && parsedEp > 0 ? parsedEp : 1;

    setIsMatching(true);
    try {
      const shouldSaveOffset = saveEpisodeOffset && computedOffset !== 0;
      const next = await tauriApi.manualMatchPlayback({
        animeId,
        episode,
        saveAlias: saveAlias && aliasDraft.trim().length > 0,
        alias: saveAlias ? aliasDraft.trim() : null,
        saveEpisodeOffset: shouldSaveOffset,
        episodeOffset: shouldSaveOffset ? computedOffset : null,
      });
      if (next) {
        setPlaybackState(next);
        setUnmatchedPlayback(null);
      }
      setShowMatcher(false);
      const matchedEntry = animeList.find((e) => e.id === animeId);
      const notes: string[] = [`Episode ${episode}`];
      if (saveAlias && aliasDraft.trim()) {
        notes.push(`saved alias "${aliasDraft.trim()}"`);
      }
      if (shouldSaveOffset) {
        notes.push(`offset ${computedOffset > 0 ? `+${computedOffset}` : computedOffset}`);
      }
      addToast({
        title: `Matched to ${matchedEntry?.title ?? next?.animeTitle ?? "anime"}`,
        description: notes.join(" · "),
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Failed to match playback",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setIsMatching(false);
    }
  };

  const renderManualMatchPanel = () => {
    if (!showMatcher) return null;
    return (
      <form
        data-testid="manual-match-panel"
        onSubmit={(e) => void handleManualMatchSubmit(e)}
        className="flex flex-col gap-2.5 border-t border-[#76C6D8]/14 bg-[#0B1217]/80 px-4 py-3"
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[160px] flex-1">
            <Search
              strokeWidth={1.5}
              className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#758D9D]"
            />
            <input
              type="text"
              value={matchQuery}
              onChange={(e) => setMatchQuery(e.target.value)}
              placeholder="Filter library titles..."
              aria-label="Filter library titles for manual match"
              className="mineral-input h-8 w-full pr-2.5 pl-8 text-xs"
            />
          </div>

          <select
            aria-label="Select anime to match"
            value={selectedMatchId}
            onChange={(e) => setSelectedMatchId(e.target.value)}
            className="mineral-input h-8 min-w-[200px] flex-[1.5] px-2.5 text-xs"
          >
            {filteredCandidates.length === 0 ? (
              <option value="">No matching anime in library</option>
            ) : (
              filteredCandidates.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.title}
                </option>
              ))
            )}
          </select>

          <label className="inline-flex items-center gap-1.5 text-xs text-[#9BB0BE]">
            <span>Ep</span>
            <input
              type="number"
              min={1}
              value={matchEpisode}
              onChange={(e) => setMatchEpisode(e.target.value)}
              aria-label="Matched episode number"
              className="mineral-input h-8 w-16 px-2 text-center font-mono text-xs tabular-nums"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[#9BB0BE]">
              <input
                type="checkbox"
                checked={saveAlias}
                onChange={(e) => setSaveAlias(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#67D0E4]"
              />
              <span>Save custom alias</span>
            </label>
            {saveAlias && (
              <input
                type="text"
                value={aliasDraft}
                onChange={(e) => setAliasDraft(e.target.value)}
                aria-label="Custom alias to save"
                placeholder="Parsed title alias"
                className="mineral-input h-7 min-w-[160px] flex-1 max-w-xs px-2 font-mono text-xs"
              />
            )}
            {computedOffset !== 0 && rawParsedEpisode !== null && (
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[#8CE6F7]">
                <input
                  type="checkbox"
                  checked={saveEpisodeOffset}
                  onChange={(e) => setSaveEpisodeOffset(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#67D0E4]"
                />
                <span>
                  Save episode offset (
                  {computedOffset > 0 ? `+${computedOffset}` : computedOffset}: Ep{" "}
                  {rawParsedEpisode} → {matchEpisode})
                </span>
              </label>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowMatcher(false)}
              className="gem-btn gem-btn-sm h-7 px-2.5 text-xs"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isMatching || !selectedMatchId}
              className="gem-btn gem-btn-beryl gem-btn-sm h-7 gap-1 px-3 text-xs"
            >
              <Link2 strokeWidth={1.5} className="h-3.5 w-3.5" />
              <span>{isMatching ? "Matching..." : "Match"}</span>
            </button>
          </div>
        </div>
      </form>
    );
  };

  if (!playbackState) {
    if (unmatchedPlayback) {
      const handleDismissUnmatched = async () => {
        if (isDismissing) return;
        setIsDismissing(true);
        try {
          await tauriApi.dismissUnmatchedPlayback();
          setUnmatchedPlayback(null);
        } catch (err) {
          addToast({
            title: "Failed to dismiss unrecognized media",
            description: err instanceof Error ? err.message : String(err),
            variant: "error",
          });
        } finally {
          setIsDismissing(false);
        }
      };

      return (
        <section
          aria-label="Now Playing"
          data-testid="now-playing-unmatched"
          className="mineral-slab mineral-slab-amber mineral-reveal overflow-hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="mineral-clasp flex h-9 w-9 shrink-0 items-center justify-center bg-[#362814] text-[#ECC06D]">
                <Tv strokeWidth={1.5} className="h-4 w-4" />
              </span>
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="mineral-clasp inline-flex items-center gap-1 bg-[#362814] px-2 py-0.5 font-display font-semibold text-[#ECC06D]">
                    Unrecognized
                  </span>
                  <span className="text-[#9BB0BE]">{unmatchedPlayback.playerName}</span>
                  {unmatchedPlayback.parsedEpisode !== null && (
                    <>
                      <span className="text-[#758D9D]">·</span>
                      <span className="font-mono text-[#EDF4F7]">
                        Episode {unmatchedPlayback.parsedEpisode}
                      </span>
                    </>
                  )}
                </div>
                <p className="truncate font-display text-sm font-semibold text-[#EDF4F7]">
                  {unmatchedPlayback.parsedTitle || unmatchedPlayback.rawTitle}
                </p>
                <p
                  className="truncate font-mono text-[11px] text-[#758D9D]"
                  title={unmatchedPlayback.rawTitle}
                >
                  {unmatchedPlayback.rawTitle}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => (showMatcher ? setShowMatcher(false) : openMatcher())}
                className="gem-btn gem-btn-amber gem-btn-sm h-8 gap-1.5 px-3 text-xs"
              >
                <Link2 strokeWidth={1.5} className="h-3.5 w-3.5" />
                <span>Match Anime</span>
              </button>
              <button
                type="button"
                onClick={() => void handleDismissUnmatched()}
                disabled={isDismissing}
                className="gem-btn gem-btn-sm h-8 gap-1 px-2.5 text-xs"
              >
                <X strokeWidth={1.5} className="h-3.5 w-3.5" />
                <span>Dismiss</span>
              </button>
            </div>
          </div>
          {renderManualMatchPanel()}
        </section>
      );
    }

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
  const isActivelyCounting =
    !playbackState.committed && !playbackState.isPaused && playbackState.remainingSecs > 0;
  const elapsedSinceSyncSecs =
    isActivelyCounting && syncAnchor && syncAnchor.key === sessionSyncKey
      ? Math.max(0, (nowMs - syncAnchor.syncedAtMs) / 1000)
      : 0;
  const smoothRemainingSecs = playbackState.committed
    ? 0
    : Math.max(0, playbackState.remainingSecs - elapsedSinceSyncSecs);
  const displayRemainingSecs = Math.ceil(smoothRemainingSecs);
  const elapsedPct = playbackState.committed
    ? 100
    : Math.min(100, Math.max(0, ((totalDelay - smoothRemainingSecs) / totalDelay) * 100));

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

  const handleSaveEpisodeNote = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = noteDraft.trim();
    if (!trimmed || isSavingNote) return;

    const existingEntry = animeList.find((e) => e.id === playbackState.animeId);
    const existingNotes = existingEntry?.notes?.trimEnd() ?? "";
    const line = `Ep ${playbackState.episode}: ${trimmed}`;
    const nextNotes = existingNotes ? `${existingNotes}\n${line}` : line;

    setIsSavingNote(true);
    try {
      await updateAnimeProgress(playbackState.animeId, { notes: nextNotes });
      setNoteDraft("");
      addToast({
        title: `Saved note for Ep ${playbackState.episode}`,
        description: trimmed,
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Failed to save episode note",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setIsSavingNote(false);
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
                  data-testid="now-playing-progress-bar"
                  className={`h-full transition-[width] ease-linear ${
                    isActivelyCounting ? "duration-200" : "duration-300"
                  } ${barGradient}`}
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
                <span
                  data-testid="now-playing-countdown"
                  className="font-mono text-xs tabular-nums text-[#9BB0BE]"
                >
                  {formatCountdown(displayRemainingSecs)}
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
            onClick={() => (showMatcher ? setShowMatcher(false) : openMatcher())}
            aria-label="Fix playback match"
            title="Match this player title to a different anime"
            className="gem-btn h-9 gap-1.5 px-3 text-xs"
          >
            <Link2 strokeWidth={1.5} className="h-3.5 w-3.5" />
            <span>Wrong match?</span>
          </button>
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

      <form
        data-testid="now-playing-note-form"
        onSubmit={(e) => void handleSaveEpisodeNote(e)}
        className="flex items-center gap-2 border-t border-[#76C6D8]/12 bg-[#0A1014]/45 px-4 py-2"
      >
        <MessageSquarePlus strokeWidth={1.5} className="h-3.5 w-3.5 shrink-0 text-[#758D9D]" />
        <input
          type="text"
          value={noteDraft}
          onChange={(e) => setNoteDraft(e.target.value)}
          placeholder={`Add a one-line note for Ep ${playbackState.episode}...`}
          aria-label={`Add note for Episode ${playbackState.episode}`}
          className="mineral-input h-7 flex-1 px-2.5 text-xs"
        />
        <button
          type="submit"
          disabled={isSavingNote || noteDraft.trim().length === 0}
          className="gem-btn gem-btn-sm h-7 shrink-0 px-2.5 text-xs"
        >
          {isSavingNote ? "Saving..." : "Add Note"}
        </button>
      </form>

      {renderManualMatchPanel()}
    </section>
  );
}
