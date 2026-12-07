import * as fs from "node:fs";
import * as path from "node:path";

/** One successful rename, recorded so the original name stays recoverable. */
export interface RenameLogEntry {
  oldPath: string;
  newPath: string;
  renamedAt: string;
}

/** Oldest entries are dropped past this cap so the log stays small. */
export const MAX_RENAME_LOG_ENTRIES = 1000;

/** Package-owned mapping file, never inside the user's documents. */
export function renameLogPath(agentDir: string): string {
  return path.join(agentDir, "fff-non-ascii-guard", "renames.json");
}

function isRenameLogEntry(value: unknown): value is RenameLogEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.oldPath === "string" &&
    typeof entry.newPath === "string" &&
    typeof entry.renamedAt === "string"
  );
}

/** Best-effort read: a missing or corrupt log reads as empty. */
export function readRenameLog(agentDir: string): RenameLogEntry[] {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(renameLogPath(agentDir), "utf8"));
    return Array.isArray(parsed) ? parsed.filter(isRenameLogEntry) : [];
  } catch {
    return [];
  }
}

export interface RenameLogAppendResult {
  path: string;
  recorded: number;
  error?: string;
}

/**
 * Append successful renames (newest last), bounded by MAX_RENAME_LOG_ENTRIES.
 * Never throws: a failure to record must not turn applied renames into a tool
 * error, so the caller reports `error` in `details` instead.
 */
export function appendRenameLog(
  agentDir: string,
  entries: RenameLogEntry[]
): RenameLogAppendResult {
  const file = renameLogPath(agentDir);
  try {
    const combined = [...readRenameLog(agentDir), ...entries].slice(-MAX_RENAME_LOG_ENTRIES);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(combined, null, 2) + "\n", "utf8");
    return { path: file, recorded: entries.length };
  } catch (err: unknown) {
    return {
      path: file,
      recorded: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
