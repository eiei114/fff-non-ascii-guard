import {
  classifyFffToolGate,
  formatBlockedFffTools,
  MAX_DETAILED_EXAMPLES,
  SCAN_CACHE_TTL_MS,
  type FffToolGate,
} from "./constants.ts";
import {
  countNonAsciiByKind,
  formatEntryList,
  type NonAsciiEntry,
} from "./non-ascii-scan.ts";

export const REMEDIATION_HINT =
  "Fix: list_non_ascii_paths / sanitize_filenames(dryRun=true)";

/**
 * scanNonAsciiPaths records the workspace root itself as "." (directory) when
 * the cwd path is non-ASCII. No in-repo rename can clear that state.
 */
export function hasNonAsciiRoot(entries: NonAsciiEntry[]): boolean {
  return entries.some((e) => e.relativePath === "." && e.kind === "directory");
}

/**
 * Pick a remediation hint that matches what is actually blocking, so the user
 * and the model are never sent to sanitize_filenames for a state it cannot fix.
 */
export function remediationHint(entries: NonAsciiEntry[]): string {
  if (hasNonAsciiRoot(entries)) {
    return "Fix: move checkout to an ASCII path (renames cannot help)";
  }
  const { files, dirs } = countNonAsciiByKind(entries);
  if (files === 0 && dirs > 0) {
    return `Fix: rename directories manually; gate re-scans in ${SCAN_CACHE_TTL_MS}ms`;
  }
  return REMEDIATION_HINT;
}

let lastPathSetKey: string | null = null;
let detailedShownForKey: string | null = null;

export function pathSetKey(entries: NonAsciiEntry[]): string {
  return entries
    .map((e) => e.relativePath)
    .sort()
    .join("\0");
}

export function resetBlockWarningState(): void {
  lastPathSetKey = null;
  detailedShownForKey = null;
}

export function formatDetailedBlockReason(
  toolName: string,
  entries: NonAsciiEntry[]
): string {
  return (
    `Blocked ${toolName}: ${entries.length} non-ASCII path(s) in workspace (fff-core may panic on UTF-8 byte boundaries).\n` +
    formatEntryList(entries, MAX_DETAILED_EXAMPLES) +
    `\n\n${remediationHint(entries)}`
  );
}

export function formatCompactBlockReason(
  toolName: string,
  entries: NonAsciiEntry[],
  gate: FffToolGate = classifyFffToolGate(toolName)
): string {
  const prefixNote = gate === "prefix"
    ? ` (unknown fff_* tool; conservatively blocked)`
    : "";
  return (
    `Blocked ${toolName}${prefixNote}: ${entries.length} non-ASCII path(s) still block ${formatBlockedFffTools()}. ` +
    remediationHint(entries)
  );
}

/** First block for a path set is detailed; repeats collapse until the set changes. */
export function formatBlockedToolReason(
  toolName: string,
  entries: NonAsciiEntry[],
  gate: FffToolGate = classifyFffToolGate(toolName)
): string {
  const key = pathSetKey(entries);
  if (key !== lastPathSetKey) {
    lastPathSetKey = key;
    detailedShownForKey = null;
  }

  if (detailedShownForKey !== key) {
    detailedShownForKey = key;
    if (gate === "prefix") {
      return (
        `Blocked ${toolName}: unknown fff_* tool conservatively blocked while ` +
        `${entries.length} non-ASCII path(s) remain (fff-core may panic on UTF-8 byte boundaries).\n` +
        `${formatEntryList(entries, MAX_DETAILED_EXAMPLES)}\n\n${remediationHint(entries)}`
      );
    }
    return formatDetailedBlockReason(toolName, entries);
  }

  return formatCompactBlockReason(toolName, entries, gate);
}
