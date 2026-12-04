import { performance } from "node:perf_hooks";
import { resetBlockWarningState } from "./block-warning.ts";
import { SCAN_CACHE_TTL_MS } from "./constants.ts";
import type { NonAsciiEntry } from "./non-ascii-scan.ts";
import { scanNonAsciiPaths } from "./non-ascii-scan.ts";

let cached: { cwd: string; entries: NonAsciiEntry[]; cachedAt: number } | null =
  null;

/**
 * Single-process scan-cost diagnostics. They exist so a maintainer can decide
 * whether `SCAN_CACHE_TTL_MS` or `EXCLUDE_DIRS` need attention from real numbers
 * instead of intuition. Nothing here is persisted, and none of it belongs in
 * notify, prompt or block text, which are user-facing token costs.
 */
export interface ScanCacheStats {
  /** Monotonic duration of the most recent real scan in fractional milliseconds. */
  lastScanMs: number;
  /** Wall-clock epoch ms of the most recent real scan; `0` before the first scan. */
  lastScanAt: number;
  /** Real scans since process start. */
  scanCount: number;
  /** Cache hits since the last `invalidateNonAsciiCache()`. */
  cacheHits: number;
  /** Real scans since the last `invalidateNonAsciiCache()`. */
  cacheMisses: number;
}

let lastScanMs = 0;
let lastScanAt = 0;
let scanCount = 0;
let cacheHits = 0;
let cacheMisses = 0;

/**
 * Serve the cached scan while it is within `SCAN_CACHE_TTL_MS`, otherwise re-scan.
 * The bounded window lets the fff gate notice manual renames (or new non-ASCII
 * paths) without a session restart, while still capping directory walks.
 * `now` is injectable so tests stay deterministic without fake timers.
 */
export function getNonAsciiEntries(
  cwd: string,
  now = Date.now()
): NonAsciiEntry[] {
  if (
    cached?.cwd === cwd &&
    now - cached.cachedAt < SCAN_CACHE_TTL_MS
  ) {
    cacheHits += 1;
    return cached.entries;
  }
  cacheMisses += 1;
  // A monotonic clock, not the injectable `now`, so sub-millisecond scans stay
  // visible and a fake TTL clock cannot invent a duration.
  const scanStartedAt = performance.now();
  const entries = scanNonAsciiPaths(cwd);
  lastScanMs = performance.now() - scanStartedAt;
  lastScanAt = Date.now();
  scanCount += 1;

  // A workspace that became clean must forget the previous path set, otherwise a
  // path set that returns after the next TTL would match the stale dedupe key and
  // collapse to the compact "still block" line, losing the detailed warning.
  // Non-empty refreshes keep the dedupe state so repeats stay compact.
  if (entries.length === 0) resetBlockWarningState();

  cached = { cwd, entries, cachedAt: now };
  return entries;
}

/**
 * Read-only snapshot of the scan-cost diagnostics, so callers never reach the
 * mutable module state. The hit/miss counters cover the window since the last
 * `invalidateNonAsciiCache()`; the scan history covers the whole process.
 */
export function readScanCacheStats(): ScanCacheStats {
  return Object.freeze({
    lastScanMs,
    lastScanAt,
    scanCount,
    cacheHits,
    cacheMisses,
  });
}

export function invalidateNonAsciiCache(): void {
  cached = null;
  cacheHits = 0;
  cacheMisses = 0;
  resetBlockWarningState();
}
