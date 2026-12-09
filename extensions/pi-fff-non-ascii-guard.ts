import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import * as fs from "node:fs";
import * as path from "node:path";
import { formatBlockedToolReason, hasNonAsciiRoot } from "../lib/block-warning.ts";
import {
  classifyFffToolGate,
  formatBlockedFffTools,
  MAX_BLOCK_LIST,
  SCAN_CACHE_TTL_MS,
} from "../lib/constants.ts";
import { buildRenamePlan, formatRenamePlanReport } from "../lib/rename-plan.ts";
import {
  appendRenameLog,
  readRenameLog,
  renameLogPath,
  type RenameLogEntry,
} from "../lib/rename-log.ts";
import {
  countNonAsciiByKind,
  filterNonAsciiDirectories,
  formatEntryList,
  isFilesystemRoot,
  isRenamableFile,
  scanNonAsciiPaths,
  type NonAsciiEntry,
} from "../lib/non-ascii-scan.ts";
import { getNonAsciiEntries, invalidateNonAsciiCache, readScanCacheStats } from "../lib/scan-cache.ts";

/** Which fix clears the fff gate: the workspace root, directories, or files. */
type BlockingCategory = "root" | "dirs" | "files";

function blockingCategory(entries: NonAsciiEntry[]): BlockingCategory {
  if (hasNonAsciiRoot(entries)) return "root";
  if (countNonAsciiByKind(entries).files === 0) return "dirs";
  return "files";
}

/** What has to happen before the fff gate clears, matching the blocking state. */
function guardedUntilClause(entries: NonAsciiEntry[]): string {
  switch (blockingCategory(entries)) {
    case "root":
      return "the checkout moves to an ASCII path (sanitize_filenames cannot fix a non-ASCII workspace root)";
    case "dirs":
      return `the non-ASCII directories are renamed manually (sanitize_filenames only renames files; the gate re-scans within ${SCAN_CACHE_TTL_MS}ms)`;
    case "files":
      return "sanitize_filenames fixes renamable files";
  }
}

/**
 * `before_agent_start` fires on every agent start, so a workspace that stays
 * blocked in the same way would re-inject the identical paragraph for no new
 * information. Remember the last blocking state and collapse the repeat to one
 * line. `session_start` clears it, and so does a clean scan, so the next
 * blocking state a session sees always starts with the full hint.
 */
let lastHintState: string | null = null;

function notifyNonAscii(ctx: ExtensionContext) {
  const entries = getNonAsciiEntries(ctx.cwd);
  if (entries.length === 0) return;

  const llmHint = hasNonAsciiRoot(entries)
    ? "the workspace root path is non-ASCII; move the checkout to an ASCII path (sanitize_filenames cannot help)."
    : countNonAsciiByKind(entries).files === 0
      ? "only non-ASCII directories remain; ask the user to rename them manually (sanitize_filenames only renames files)."
      : "call sanitize_filenames to rename files.";

  ctx.ui.notify(
    "Warning: " +
      entries.length +
      " non-ASCII path(s) detected (fff-core may panic). Known fff tools (" +
      formatBlockedFffTools() +
      ") and unknown fff_* tools are guarded until paths are ASCII-safe.\n" +
      formatEntryList(entries, MAX_BLOCK_LIST) +
      "\n\nLLM: " +
      llmHint,
    "warning"
  );
}

export default function (pi: ExtensionAPI) {
  pi.on("session_start", async (_event, ctx) => {
    lastHintState = null;
    invalidateNonAsciiCache();
    // A filesystem root is never a checkout, so the walk cannot produce an
    // actionable warning while the host waits for it synchronously before it
    // answers any RPC: an ACP client whose `session/new` cwd is `/` times out
    // (eiei114/pi-fff-non-ascii-guard#71). Skip the scan and its notification.
    // The gate keeps its guarantee: `before_agent_start` and a gated fff
    // `tool_call` in a root workspace still scan and still block.
    if (isFilesystemRoot(ctx.cwd)) return;
    notifyNonAscii(ctx);
  });

  pi.on("before_agent_start", async (_event, ctx) => {
    const entries = getNonAsciiEntries(ctx.cwd);
    if (entries.length === 0) {
      lastHintState = null;
      return;
    }

    const hintState = `${ctx.cwd}\0${blockingCategory(entries)}\0${entries.length}`;
    const unchanged = hintState === lastHintState;
    lastHintState = hintState;

    if (unchanged) {
      return {
        systemPrompt:
          _event.systemPrompt +
          "\n\n[pi-fff-non-ascii-guard] Still blocked: " +
          entries.length +
          " non-ASCII path(s); " +
          guardedUntilClause(entries) +
          ". Do not retry blocked fff searches.",
      };
    }

    const { files: fileCount, dirs: dirCount } = countNonAsciiByKind(entries);

    return {
      systemPrompt:
        _event.systemPrompt +
        "\n\n[pi-fff-non-ascii-guard] This workspace has " +
        entries.length +
        " non-ASCII path(s) (" +
        fileCount +
        " file(s), " +
        dirCount +
        " dir(s)). Known fff tools (" +
        formatBlockedFffTools() +
        ") and unknown fff_* tools are guarded until " +
        guardedUntilClause(entries) +
        ". Do not retry blocked fff searches.",
    };
  });

  pi.on("tool_call", async (event, ctx) => {
    const gate = classifyFffToolGate(event.toolName);
    if (gate === null) return;

    const entries = getNonAsciiEntries(ctx.cwd);
    if (entries.length === 0) return;

    return { block: true, reason: formatBlockedToolReason(event.toolName, entries, gate) };
  });

  pi.registerTool({
    name: "list_non_ascii_paths",
    label: "List Non-ASCII Paths",
    description:
      "List files and directories whose path contains non-ASCII characters (fff-core panic risk).",
    promptSnippet: "List non-ASCII paths in the workspace",
    promptGuidelines: [
      "Use list_non_ascii_paths to inspect fff-core risk paths before renaming.",
    ],
    parameters: Type.Object({}),

    async execute(_toolCallId, _params, _signal, _onUpdate, ctx) {
      // Read the diagnostics before invalidating: they describe the gate's scan
      // cost and cache hit rate for the session so far, which this tool's own
      // invalidation would otherwise zero out. Maintainer-facing only, so they
      // stay in `details` and never reach notify, prompt or block text.
      const scanCache = readScanCacheStats();
      invalidateNonAsciiCache();
      const entries = scanNonAsciiPaths(ctx.cwd);

      // Recorded old names stay maintainer-facing in `details`; the user-facing
      // text is unchanged, including when no mappings exist yet.
      const recordedRenames = readRenameLog(getAgentDir());
      const renameLog =
        recordedRenames.length > 0
          ? { path: renameLogPath(getAgentDir()), entries: recordedRenames }
          : undefined;

      if (entries.length === 0) {
        return {
          content: [{ type: "text", text: "No non-ASCII paths found. All clear!" }],
          details: { count: 0, ...scanCache, ...(renameLog ? { renameLog } : {}) },
        };
      }

      const { files, dirs } = countNonAsciiByKind(entries);

      return {
        content: [
          {
            type: "text",
            text:
              entries.length +
              " non-ASCII path(s): " +
              files +
              " file(s), " +
              dirs +
              " dir(s).\n" +
              formatEntryList(entries) +
              "\n\nRenamable files: sanitize_filenames. Non-empty non-ASCII dirs must be renamed manually.",
          },
        ],
        details: { count: entries.length, files, dirs, entries, ...scanCache, ...(renameLog ? { renameLog } : {}) },
      };
    },
  });

  pi.registerTool({
    name: "sanitize_filenames",
    label: "Sanitize Filenames",
    description:
      "Rename non-ASCII files to ASCII slugs to prevent fff-core panics. " +
      "Scans the project, shows a preview of renames, and renames files.",
    promptSnippet: "Rename non-ASCII filenames to ASCII slugs",
    promptGuidelines: [
      "Use sanitize_filenames when non-ASCII filenames are detected or when fff-core panics occur.",
      formatBlockedFffTools() + " stay blocked until renamable files are fixed.",
    ],
    parameters: Type.Object({
      dryRun: Type.Optional(
        Type.Boolean({
          default: true,
          description: "Preview renames without executing (default: true)",
        })
      ),
    }),

    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      invalidateNonAsciiCache();
      const entries = scanNonAsciiPaths(ctx.cwd);
      const files = entries.filter(isRenamableFile);

      if (files.length === 0) {
        const dirs = filterNonAsciiDirectories(entries);
        if (dirs.length > 0) {
          return {
            content: [
              {
                type: "text",
                text:
                  "No renamable non-ASCII files. " +
                  dirs.length +
                  " non-ASCII director(ies) remain — rename manually:\n" +
                  formatEntryList(dirs),
              },
            ],
            details: { scanned: true, fileCount: 0, dirCount: dirs.length },
          };
        }
        return {
          content: [
            { type: "text", text: "No non-ASCII paths found. All clear!" },
          ],
          details: { scanned: true, count: 0 },
        };
      }

      const plan = buildRenamePlan(files, ctx.cwd);
      const { renames, collisions } = plan;

      if (params.dryRun !== false) {
        let text = formatRenamePlanReport(plan);
        const dirs = filterNonAsciiDirectories(entries);
        if (dirs.length > 0) {
          text +=
            `\n\nDirectory paths to rename manually (${dirs.length}):\n` +
            formatEntryList(dirs, MAX_BLOCK_LIST) +
            "\nApplying this file plan will not clear directory-related blocks.";
        }
        return {
          content: [{ type: "text", text }],
          details: {
            dryRun: true,
            renames,
            collisions,
            existingDestinations: plan.existingDestinations,
            conflicts: plan.conflicts,
          },
        };
      }

      const results: {
        oldPath: string;
        newPath: string;
        status: string;
        error?: string;
      }[] = [];

      for (const r of renames) {
        try {
          const oldFull = path.resolve(ctx.cwd, r.oldPath);
          const newFull = path.resolve(ctx.cwd, r.newPath);
          fs.renameSync(oldFull, newFull);
          results.push({ oldPath: r.oldPath, newPath: r.newPath, status: "ok" });
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          results.push({
            oldPath: r.oldPath,
            newPath: r.newPath,
            status: "error",
            error: message,
          });
        }
      }

      invalidateNonAsciiCache();

      const ok = results.filter((r) => r.status === "ok");
      const errors = results.filter((r) => r.status === "error");
      const remaining = getNonAsciiEntries(ctx.cwd);

      // Record only successful renames, in plan order, in the package-owned
      // mapping file under the agent config dir. Best-effort: a write failure
      // is reported in text and details, never thrown.
      let renameLog:
        | { path: string; entries: RenameLogEntry[]; recorded: number; error?: string }
        | undefined;
      if (ok.length > 0) {
        const logEntries: RenameLogEntry[] = ok.map((r) => ({
          oldPath: path.resolve(ctx.cwd, r.oldPath),
          newPath: path.resolve(ctx.cwd, r.newPath),
          renamedAt: new Date().toISOString(),
        }));
        const appended = appendRenameLog(getAgentDir(), logEntries);
        renameLog = {
          path: appended.path,
          entries: logEntries,
          recorded: appended.recorded,
          ...(appended.error !== undefined ? { error: appended.error } : {}),
        };
      }

      let text = "Renamed " + ok.length + " file(s).";
      if (errors.length > 0) {
        text +=
          "\n" +
          errors.length +
          " error(s):\n" +
          errors.map((e) => "  " + e.oldPath + ": " + e.error).join("\n");
      }
      if (remaining.length > 0) {
        text +=
          "\n\n" +
          remaining.length +
          " non-ASCII path(s) still remain (dirs or new files). fff tools stay blocked:\n" +
          formatEntryList(remaining, MAX_BLOCK_LIST);
      } else {
        text += "\n\nAll paths ASCII-safe. " + formatBlockedFffTools() + " unblocked.";
      }
      if (renameLog) {
        text +=
          renameLog.error !== undefined
            ? "\n\nCould not record original names in " + renameLog.path + ": " + renameLog.error
            : "\n\nOriginal names recorded in " + renameLog.path + " (" + renameLog.recorded + " entries).";
      }

      return {
        content: [{ type: "text", text }],
        details: {
          renamed: ok.length,
          errors: errors.length,
          remaining: remaining.length,
          results,
          ...(renameLog ? { renameLog } : {}),
        },
      };
    },
  });
}
