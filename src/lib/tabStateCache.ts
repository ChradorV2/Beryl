import { useEffect, useRef } from "react";
import type { NavTab } from "./types";

export const TAB_STATE_TTL_MS = 5 * 60 * 1000;

interface TabCacheEntry {
  data: unknown;
  leftAt: number | null;
  timerId: ReturnType<typeof setTimeout> | null;
}

const cache = new Map<NavTab, TabCacheEntry>();

/**
 * Reads cached state for `tab` if present and not expired (>5 min out of focus).
 * Marks the tab active again and cancels any pending expiry timer.
 */
export function readTabState<T>(tab: NavTab, now: number = Date.now()): T | null {
  const entry = cache.get(tab);
  if (!entry) return null;

  if (entry.leftAt !== null && now - entry.leftAt >= TAB_STATE_TTL_MS) {
    if (entry.timerId !== null) clearTimeout(entry.timerId);
    cache.delete(tab);
    return null;
  }

  if (entry.timerId !== null) {
    clearTimeout(entry.timerId);
    entry.timerId = null;
  }
  entry.leftAt = null;
  return entry.data as T;
}

/** Updates the cached state snapshot for `tab` while it is active. */
export function writeTabState<T>(tab: NavTab, data: T): void {
  const existing = cache.get(tab);
  if (existing) {
    existing.data = data;
    return;
  }
  cache.set(tab, {
    data,
    leftAt: null,
    timerId: null,
  });
}

/**
 * Stamps `tab` as out-of-focus and schedules automatic cache eviction after `TAB_STATE_TTL_MS` (5 minutes).
 */
export function markTabLeft(tab: NavTab, now: number = Date.now()): void {
  const entry = cache.get(tab);
  if (!entry) return;
  if (entry.timerId !== null) {
    clearTimeout(entry.timerId);
  }
  entry.leftAt = now;
  entry.timerId = setTimeout(() => {
    const current = cache.get(tab);
    if (current && current.leftAt !== null && Date.now() - current.leftAt >= TAB_STATE_TTL_MS) {
      cache.delete(tab);
    }
  }, TAB_STATE_TTL_MS);
}

/** Clears cached state for a specific tab, or all tabs when omitted. */
export function clearTabState(tab?: NavTab): void {
  if (tab !== undefined) {
    const entry = cache.get(tab);
    if (entry?.timerId !== null && entry?.timerId !== undefined) {
      clearTimeout(entry.timerId);
    }
    cache.delete(tab);
    return;
  }
  for (const entry of cache.values()) {
    if (entry.timerId !== null) {
      clearTimeout(entry.timerId);
    }
  }
  cache.clear();
}

/**
 * Hook helper for pages: reads initial cached snapshot synchronously on mount,
 * keeps it updated on every state change, and stamps `markTabLeft` on unmount.
 */
export function usePersistTabState<T>(tab: NavTab, snapshot: T): void {
  const latestRef = useRef(snapshot);
  latestRef.current = snapshot;

  useEffect(() => {
    writeTabState(tab, snapshot);
  }, [tab, snapshot]);

  useEffect(() => {
    return () => {
      writeTabState(tab, latestRef.current);
      markTabLeft(tab);
    };
  }, [tab]);
}
