import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Loader2, Mic2, Users } from "lucide-react";
import { tauriApi } from "../lib/tauri";
import type { AnimeCharacterItem } from "../lib/types";
import { ReliablePoster } from "./ReliablePoster";

interface AnimeCharactersSectionProps {
  malId: number | null;
}

export function AnimeCharactersSection({ malId }: AnimeCharactersSectionProps) {
  const [expandedMalId, setExpandedMalId] = useState<number | null>(null);
  const [state, setState] = useState<{
    malId: number | null;
    loading: boolean;
    error: string | null;
    characters: AnimeCharacterItem[] | null;
  }>({
    malId: null,
    loading: false,
    error: null,
    characters: null,
  });
  const loadedMalIdRef = useRef<number | null>(null);

  const expanded = malId !== null && expandedMalId === malId;
  const activeState = state.malId === malId ? state : null;
  const loading = activeState?.loading ?? false;
  const error = activeState?.error ?? null;
  const characters = activeState?.characters ?? null;

  useEffect(() => {
    if (!expanded || malId === null || loadedMalIdRef.current === malId) return;
    let cancelled = false;
    loadedMalIdRef.current = null;
    setState({ malId, loading: true, error: null, characters: null });
    void tauriApi
      .getAnimeCharacters(malId)
      .then((items) => {
        if (cancelled) return;
        loadedMalIdRef.current = malId;
        setState({ malId, loading: false, error: null, characters: items });
      })
      .catch((err) => {
        if (cancelled) return;
        setState({
          malId,
          loading: false,
          error: err instanceof Error ? err.message : String(err),
          characters: null,
        });
      });
    return () => {
      cancelled = true;
      setState((prev) =>
        prev.malId === malId && prev.loading ? { ...prev, loading: false } : prev,
      );
    };
  }, [expanded, malId]);

  if (malId === null) return null;

  return (
    <section
      data-testid="anime-characters-section"
      className="rounded-xl border border-[#76C6D8]/16 bg-[#0F1820]/80"
    >
      <button
        type="button"
        onClick={() => setExpandedMalId((prev) => (prev === malId ? null : malId))}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition hover:bg-[#142029]/60"
      >
        <div className="flex items-center gap-2">
          <Users strokeWidth={1.5} className="h-4 w-4 text-[#67D0E4]" />
          <span className="font-display text-sm font-semibold text-[#EDF4F7]">
            Characters &amp; Voice Actors (Seiyuu)
          </span>
          {characters !== null && (
            <span className="rounded-md border border-[#76C6D8]/20 bg-[#142029] px-1.5 py-0.5 font-mono text-[11px] text-[#9BB0BE]">
              {characters.length}
            </span>
          )}
        </div>
        {expanded ? (
          <ChevronDown strokeWidth={1.5} className="h-4 w-4 text-[#758D9D]" />
        ) : (
          <ChevronRight strokeWidth={1.5} className="h-4 w-4 text-[#758D9D]" />
        )}
      </button>

      {expanded && (
        <div className="border-t border-[#76C6D8]/12 px-4 py-3">
          {loading ? (
            <div className="flex items-center gap-2 py-2 text-xs text-[#9BB0BE]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#67D0E4]" />
              <span>Fetching characters &amp; Japanese voice actors...</span>
            </div>
          ) : error ? (
            <p className="text-xs text-[#FCA5A9]">{error}</p>
          ) : !characters || characters.length === 0 ? (
            <p className="text-xs text-[#758D9D]">
              No character information found for this title.
            </p>
          ) : (
            <div className="grid max-h-72 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
              {characters.map((ch) => (
                <div
                  key={ch.characterMalId}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#76C6D8]/12 bg-[#0B1217]/80 p-2"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <ReliablePoster
                      coverUrl={ch.imageUrl}
                      title={ch.name}
                      className="h-11 w-8 shrink-0 rounded object-cover"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-[#EDF4F7]">
                        {ch.name}
                      </p>
                      <span
                        className={`inline-block rounded px-1.5 py-0.5 text-[10px] ${
                          ch.role.toLowerCase() === "main"
                            ? "bg-[#143641] text-[#8CE6F7]"
                            : "bg-[#142029] text-[#9BB0BE]"
                        }`}
                      >
                        {ch.role}
                      </span>
                    </div>
                  </div>

                  {ch.voiceActorName && (
                    <div className="flex min-w-0 items-center gap-2 text-right">
                      <div className="min-w-0">
                        <p className="truncate text-xs text-[#C7D7E0]">
                          {ch.voiceActorName}
                        </p>
                        <span className="inline-flex items-center gap-1 text-[10px] text-[#758D9D]">
                          <Mic2 strokeWidth={1.5} className="h-2.5 w-2.5" />
                          JP
                        </span>
                      </div>
                      {ch.voiceActorImageUrl && (
                        <ReliablePoster
                          coverUrl={ch.voiceActorImageUrl}
                          title={ch.voiceActorName}
                          className="h-11 w-8 shrink-0 rounded object-cover"
                        />
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
