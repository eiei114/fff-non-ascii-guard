import * as fs from "node:fs";
import * as path from "node:path";
import { EXCLUDE_DIRS } from "./constants.ts";

export function hasNonAscii(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) > 0x7f) return true;
  }
  return false;
}

export function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}

/**
 * Comparison key for the root check below: a trailing separator belongs to
 * the root itself (`/`, `C:\`) instead of naming a component, and win32
 * spells the same root `C:\` or `c:\`, so the comparison folds case there.
 */
function rootCompareKey(value: string, platform: string): string {
  const trimmed = value.replace(/[/\\]+$/, "");
  return platform === "win32" ? trimmed.toLowerCase() : trimmed;
}

/**
 * True when `target` is a filesystem root: `/` on POSIX, `C:\` or a UNC
 * share root on win32. A root is never a checkout, so a scan there cannot
 * produce an actionable result (no rename clears a non-ASCII workspace
 * root either), while the walk itself is unbounded synchronous work the
 * host waits for before it can answer any RPC: an ACP `session/new` whose
 * cwd is `/` times out. `platform` is injectable so the win32 spelling
 * stays testable on any host, in the same style as `buildRenamePlan`.
 */
export function isFilesystemRoot(
  target: string,
  platform = process.platform
): boolean {
  // The platform-specific implementation, not `path`: a win32 spelling has
  // to be recognised on a POSIX host, and a POSIX root must not be resolved
  // against a win32 working directory.
  const pathImpl = platform === "win32" ? path.win32 : path.posix;
  const resolved = pathImpl.resolve(target);
  const root = pathImpl.parse(resolved).root;
  return rootCompareKey(resolved, platform) === rootCompareKey(root, platform);
}

export type NonAsciiKind = "file" | "directory";

export interface NonAsciiEntry {
  relativePath: string;
  kind: NonAsciiKind;
  dir: string;
  basename: string;
  ext: string;
}

/** True when sanitize_filenames would change this file's basename. */
export function isRenamableFile(entry: NonAsciiEntry): boolean {
  return entry.kind === "file" && hasNonAscii(entry.basename + entry.ext);
}

export function partitionNonAsciiEntries(entries: NonAsciiEntry[]): {
  files: NonAsciiEntry[];
  directories: NonAsciiEntry[];
} {
  const files: NonAsciiEntry[] = [];
  const directories: NonAsciiEntry[] = [];
  for (const entry of entries) {
    (entry.kind === "file" ? files : directories).push(entry);
  }
  return { files, directories };
}

export function filterNonAsciiFiles(entries: NonAsciiEntry[]): NonAsciiEntry[] {
  return partitionNonAsciiEntries(entries).files;
}

export function filterNonAsciiDirectories(
  entries: NonAsciiEntry[]
): NonAsciiEntry[] {
  return partitionNonAsciiEntries(entries).directories;
}

export function countNonAsciiByKind(entries: NonAsciiEntry[]): {
  files: number;
  dirs: number;
  total: number;
} {
  const { files, directories } = partitionNonAsciiEntries(entries);
  return { files: files.length, dirs: directories.length, total: entries.length };
}

export function scanNonAsciiPaths(cwd: string): NonAsciiEntry[] {
  const results: NonAsciiEntry[] = [];
  const seen = new Set<string>();
  const cwdHasNonAscii = hasNonAscii(toPosix(cwd));

  if (cwdHasNonAscii) {
    record(".", "directory");
  }

  function record(relativePath: string, kind: NonAsciiKind) {
    if (seen.has(relativePath)) return;
    seen.add(relativePath);
    const basename = path.basename(relativePath);
    results.push({
      relativePath,
      kind,
      dir: toPosix(path.dirname(relativePath)),
      basename: path.basename(basename, path.extname(basename)),
      ext: path.extname(basename),
    });
  }

  function walk(
    dir: string,
    relativeDir = "",
    inNonAsciiSubtree = cwdHasNonAscii
  ) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (EXCLUDE_DIRS.has(entry.name)) continue;
      const flagged = inNonAsciiSubtree || hasNonAscii(entry.name);

      if (entry.isDirectory()) {
        const childRelativeDir = relativeDir
          ? `${relativeDir}/${entry.name}`
          : entry.name;
        if (flagged) record(childRelativeDir, "directory");
        walk(path.join(dir, entry.name), childRelativeDir, flagged);
      } else if (flagged) {
        const relativePath = relativeDir
          ? `${relativeDir}/${entry.name}`
          : entry.name;
        if (entry.isFile()) {
          record(relativePath, "file");
        } else if (hasNonAscii(entry.name)) {
          // Symlinks and other non-regular entries are recorded without
          // following the link. Report them as directory-like (not renamable)
          // so sanitize_filenames leaves them to the manual-rename path
          // instead of proposing a rename that would replace the link.
          // Only an entry whose own name is non-ASCII is recorded: renaming
          // an ASCII-named link would not clear the block anyway, so listing
          // it under a non-ASCII subtree would only add noise.
          record(relativePath, "directory");
        }
      }
    }
  }

  walk(cwd);
  results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return results;
}

export function formatEntryList(entries: NonAsciiEntry[], max = 12): string {
  const shown = entries.slice(0, max);
  const lines = shown.map((e) => `  - ${e.relativePath} (${e.kind})`);
  if (entries.length > max) {
    lines.push(`  ... and ${entries.length - max} more`);
  }
  return lines.join("\n");
}
