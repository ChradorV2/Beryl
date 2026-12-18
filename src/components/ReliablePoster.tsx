import { useEffect, useMemo, useState } from "react";
import { convertFileSrc, tauriApi } from "../lib/tauri";

export interface ReliablePosterProps {
  coverUrl: string | null | undefined;
  title: string;
  className?: string;
}

const assetSrcCache = new Map<string, string>();
const inFlightCache = new Map<string, Promise<string | null>>();

export function clearPosterCache(): void {
  assetSrcCache.clear();
  inFlightCache.clear();
}

export const clearPosterCacheForTesting = clearPosterCache;

const FALLBACK_GRADIENTS = [
  "from-[#1B2C38] to-[#0E171E]",
  "from-[#1D283A] to-[#0F1522]",
  "from-[#172F32] to-[#0D181B]",
  "from-[#1E2B36] to-[#101820]",
  "from-[#222B3D] to-[#101624]",
];

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "ga",
  "in",
  "ni",
  "no",
  "of",
  "on",
  "the",
  "to",
  "wa",
  "wo",
]);

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function extractInitials(title: string): string {
  const cleaned = title.replace(/[\[\](){}:;,.!?/\\|"'`~]+/g, " ").trim();
  if (!cleaned) return "??";

  const allWords = cleaned.split(/\s+/).filter(Boolean);
  const meaningful = allWords.filter((word) => !STOP_WORDS.has(word.toLowerCase()));
  const words = meaningful.length >= 2 ? meaningful : allWords;

  if (words.length === 1) {
    return words[0].slice(0, 2).toUpperCase();
  }
  return `${words[0][0] ?? ""}${words[1][0] ?? ""}`.toUpperCase();
}

function resolveCachedPosterUrl(url: string): Promise<string | null> {
  const cached = assetSrcCache.get(url);
  if (cached) {
    return Promise.resolve(cached);
  }

  const existing = inFlightCache.get(url);
  if (existing) {
    return existing;
  }

  const promise = tauriApi
    .getCachedImage(url)
    .then((localPath) => {
      if (!localPath) return null;
      const assetSrc = convertFileSrc(localPath);
      assetSrcCache.set(url, assetSrc);
      return assetSrc;
    })
    .catch(() => null)
    .finally(() => {
      inFlightCache.delete(url);
    });

  inFlightCache.set(url, promise);
  return promise;
}

interface PosterLoadState {
  forUrl: string | null;
  src: string | null;
  loading: boolean;
  errored: boolean;
}

export function ReliablePoster({
  coverUrl,
  title,
  className = "",
}: ReliablePosterProps) {
  const normalizedUrl = coverUrl?.trim() || null;

  const [state, setState] = useState<PosterLoadState>(() => {
    if (!normalizedUrl) {
      return { forUrl: null, src: null, loading: false, errored: false };
    }
    const cached = assetSrcCache.get(normalizedUrl) ?? null;
    return {
      forUrl: normalizedUrl,
      src: cached,
      loading: !cached,
      errored: false,
    };
  });

  useEffect(() => {
    if (!normalizedUrl) {
      setState({ forUrl: null, src: null, loading: false, errored: false });
      return;
    }

    const cached = assetSrcCache.get(normalizedUrl);
    if (cached) {
      setState({ forUrl: normalizedUrl, src: cached, loading: false, errored: false });
      return;
    }

    let cancelled = false;
    setState({ forUrl: normalizedUrl, src: null, loading: true, errored: false });

    resolveCachedPosterUrl(normalizedUrl).then((resolvedSrc) => {
      if (cancelled) return;
      setState({
        forUrl: normalizedUrl,
        src: resolvedSrc,
        loading: false,
        errored: !resolvedSrc,
      });
    });

    return () => {
      cancelled = true;
    };
  }, [normalizedUrl]);

  const { initials, gradientClass } = useMemo(() => {
    const idx = hashString(title) % FALLBACK_GRADIENTS.length;
    return {
      initials: extractInitials(title),
      gradientClass: FALLBACK_GRADIENTS[idx],
    };
  }, [title]);

  const isCurrentUrl = state.forUrl === normalizedUrl;
  const activeSrc = isCurrentUrl ? state.src : null;
  const isLoading = Boolean(normalizedUrl) && (!isCurrentUrl || state.loading);
  const isErrored = isCurrentUrl && state.errored;

  if (isLoading) {
    return (
      <div
        data-testid="poster-shimmer"
        aria-label={title}
        className={`poster-shimmer relative overflow-hidden ring-1 ring-inset ring-[#76C6D8]/[0.1] ${className}`.trim()}
      />
    );
  }

  if (activeSrc && !isErrored) {
    return (
      <div
        className={`relative overflow-hidden bg-[#121C24] ring-1 ring-inset ring-[#76C6D8]/[0.12] ${className}`.trim()}
      >
        <img
          src={activeSrc}
          alt={title}
          loading="lazy"
          decoding="async"
          draggable={false}
          className="h-full w-full object-cover"
          onError={() => {
            if (normalizedUrl) {
              assetSrcCache.delete(normalizedUrl);
            }
            setState({
              forUrl: normalizedUrl,
              src: null,
              loading: false,
              errored: true,
            });
          }}
        />
      </div>
    );
  }

  return (
    <div
      data-testid="poster-fallback"
      className={`relative flex flex-col justify-between overflow-hidden bg-gradient-to-b ${gradientClass} p-3 ring-1 ring-inset ring-[#76C6D8]/[0.14] ${className}`.trim()}
    >
      <div className="relative flex flex-1 items-center justify-center">
        <span className="select-none font-mono text-2xl font-medium text-[#758D9D]">
          {initials}
        </span>
      </div>
      <div className="relative">
        <p className="font-display line-clamp-2 text-xs font-semibold leading-snug text-[#EDF4F7]">
          {title}
        </p>
      </div>
    </div>
  );
}
