import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const libRoot = path.join(root, "..", "lib");

const {
  countNonAsciiByKind,
  filterNonAsciiDirectories,
  filterNonAsciiFiles,
  hasNonAscii,
  isFilesystemRoot,
  isRenamableFile,
  partitionNonAsciiEntries,
  scanNonAsciiPaths,
} = await import(pathToFileURL(path.join(libRoot, "non-ascii-scan.ts")).href);
const { toAsciiSlug } = await import(
  pathToFileURL(path.join(libRoot, "ascii-slug.ts")).href
);
const { buildRenamePlan } = await import(
  pathToFileURL(path.join(libRoot, "rename-plan.ts")).href
);
const { EXCLUDE_DIRS } = await import(
  pathToFileURL(path.join(libRoot, "constants.ts")).href
);

test("hasNonAscii detects multibyte characters", () => {
  assert.equal(hasNonAscii("hello.gs"), false);
  assert.equal(hasNonAscii("あり.gs"), true);
  assert.equal(hasNonAscii("wrapあり・nullなし"), true);
});

test("isFilesystemRoot folds case and separators for a win32 drive root", () => {
  assert.equal(isFilesystemRoot("C:\\", "win32"), true);
  assert.equal(isFilesystemRoot("c:\\", "win32"), true);
  assert.equal(isFilesystemRoot("C:/", "win32"), true);
  assert.equal(isFilesystemRoot("c:/", "win32"), true);
  assert.equal(isFilesystemRoot("C:\\Users\\project", "win32"), false);
  assert.equal(isFilesystemRoot("C:\\Users\\project\\", "win32"), false);
});

test("isFilesystemRoot recognises a win32 UNC share root only", () => {
  assert.equal(isFilesystemRoot("\\\\server\\share", "win32"), true);
  assert.equal(isFilesystemRoot("\\\\server\\share\\", "win32"), true);
  assert.equal(isFilesystemRoot("\\\\server\\share\\vault", "win32"), false);
});

test("isFilesystemRoot accepts the POSIX root and rejects a normal directory", () => {
  assert.equal(isFilesystemRoot("/", "posix"), true);
  assert.equal(isFilesystemRoot("//", "posix"), true);
  assert.equal(isFilesystemRoot("/home/user/project", "posix"), false);
  assert.equal(isFilesystemRoot("/home/user/project/", "posix"), false);
});

// The extension calls the helper with the host platform and an absolute
// `ctx.cwd`, so pin that path too: the repository root is never a filesystem
// root, and the root it lives under always is.
test("isFilesystemRoot answers for the host platform and real paths", () => {
  const repoRoot = path.resolve(root, "..");
  assert.equal(isFilesystemRoot(repoRoot), false);
  assert.equal(isFilesystemRoot(path.parse(repoRoot).root), true);
});

test("toAsciiSlug converts mixed script basenames", () => {
  assert.equal(
    toAsciiSlug("SpreadsheetToJson_wrapあり・nullなし"),
    "spreadsheettojson_wrap-null"
  );
});

test("scanNonAsciiPaths flags file and parent directory segments", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-"));
  try {
    const scripts = path.join(tmp, "scripts");
    fs.mkdirSync(scripts, { recursive: true });
    fs.writeFileSync(
      path.join(scripts, "SpreadsheetToJson_wrapあり・nullなし.gs"),
      "// test"
    );
    const asciiDir = path.join(tmp, "docs", "ok");
    fs.mkdirSync(asciiDir, { recursive: true });
    fs.writeFileSync(path.join(asciiDir, "readme.txt"), "ok");
    const nonAsciiDir = path.join(tmp, "日本語", "nested");
    fs.mkdirSync(nonAsciiDir, { recursive: true });
    fs.writeFileSync(path.join(nonAsciiDir, "readme.txt"), "ok");

    const entries = scanNonAsciiPaths(tmp);
    const paths = entries.map((e) => e.relativePath);
    assert.ok(
      paths.some((p) => p.includes("SpreadsheetToJson_wrap")),
      "expected non-ASCII file path"
    );
    assert.ok(paths.includes("日本語"), "expected non-ASCII directory path");
    assert.ok(
      paths.includes("日本語/nested"),
      "expected nested directory path"
    );
    assert.ok(
      paths.includes("日本語/nested/readme.txt"),
      "expected file path under non-ASCII directory"
    );
    assert.ok(!paths.some((p) => p.endsWith("docs/ok/readme.txt")));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("scanNonAsciiPaths detects non-ASCII workspace root", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-root-"));
  const nested = path.join(tmp, "日本語");
  try {
    fs.mkdirSync(nested, { recursive: true });
    fs.writeFileSync(path.join(nested, "readme.txt"), "ok");

    const entries = scanNonAsciiPaths(nested);
    assert.ok(
      entries.some((e) => e.relativePath === "." && e.kind === "directory"),
      "expected workspace root flagged when cwd path is non-ASCII"
    );
    assert.ok(
      entries.some((e) => e.relativePath === "readme.txt" && e.kind === "file"),
      "expected file under non-ASCII cwd"
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("scanNonAsciiPaths reports an empty non-ASCII directory", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-empty-"));
  try {
    fs.mkdirSync(path.join(tmp, "空フォルダ"));
    fs.mkdirSync(path.join(tmp, "empty-ascii"));

    const entries = scanNonAsciiPaths(tmp);
    assert.deepEqual(
      entries.map((e) => ({ relativePath: e.relativePath, kind: e.kind })),
      [{ relativePath: "空フォルダ", kind: "directory" }]
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("scanNonAsciiPaths reports every non-ASCII segment in a deeply nested tree", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-deep-"));
  try {
    const deepest = path.join(tmp, "日本語", "ascii-mid", "データ", "深い", "leaf");
    fs.mkdirSync(deepest, { recursive: true });
    fs.mkdirSync(path.join(tmp, "plain", "ascii-only"), { recursive: true });

    const entries = scanNonAsciiPaths(tmp);
    // Once a non-ASCII segment is entered the whole subtree is flagged
    // (ASCII-named descendants included); ASCII-only siblings are not.
    const expected = [
      "日本語",
      "日本語/ascii-mid",
      "日本語/ascii-mid/データ",
      "日本語/ascii-mid/データ/深い",
      "日本語/ascii-mid/データ/深い/leaf",
    ];
    assert.deepEqual(
      entries.map((e) => e.relativePath).sort(),
      [...expected].sort()
    );
    for (const e of entries) {
      assert.equal(e.kind, "directory", `expected directory ${e.relativePath}`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("isRenamableFile ignores ASCII files under non-ASCII directories", () => {
  const entry = {
    relativePath: "日本語/foo.txt",
    kind: "file",
    dir: "日本語",
    basename: "foo",
    ext: ".txt",
  };
  assert.equal(isRenamableFile(entry), false);
});

test("countNonAsciiByKind and filters partition scan entries", () => {
  const entries = [
    {
      relativePath: "docs/あり.txt",
      kind: "file",
      dir: "docs",
      basename: "あり",
      ext: ".txt",
    },
    {
      relativePath: "日本語",
      kind: "directory",
      dir: ".",
      basename: "日本語",
      ext: "",
    },
    {
      relativePath: "日本語/readme.txt",
      kind: "file",
      dir: "日本語",
      basename: "readme",
      ext: ".txt",
    },
  ];

  assert.deepEqual(partitionNonAsciiEntries(entries), {
    files: [entries[0], entries[2]],
    directories: [entries[1]],
  });
  assert.deepEqual(countNonAsciiByKind(entries), { files: 2, dirs: 1, total: 3 });
  assert.equal(filterNonAsciiFiles(entries).length, 2);
  assert.equal(filterNonAsciiDirectories(entries).length, 1);
  assert.equal(filterNonAsciiDirectories(entries)[0].relativePath, "日本語");
});

test("buildRenamePlan disambiguates slug collisions", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-plan-"));
  try {
    const scripts = path.join(tmp, "scripts");
    fs.mkdirSync(scripts, { recursive: true });
  const entries = [
    {
      relativePath: "scripts/SpreadsheetToJson_wrapあり・nullなし.gs",
      kind: "file",
      dir: "scripts",
      basename: "SpreadsheetToJson_wrapあり・nullなし",
      ext: ".gs",
    },
    {
      relativePath: "scripts/SpreadsheetToJson_wrapなし・nullあり.gs",
      kind: "file",
      dir: "scripts",
      basename: "SpreadsheetToJson_wrapなし・nullあり",
      ext: ".gs",
    },
  ];
  const { renames, collisions } = buildRenamePlan(entries, tmp);
  assert.equal(collisions.length, 1);
  assert.equal(collisions[0][0], "scripts/spreadsheettojson_wrap-null.gs");
  const targets = new Set(renames.map((r) => r.newPath));
  assert.equal(targets.size, 2);
  assert.ok(
    renames.some((r) => r.newPath === "scripts/spreadsheettojson_wrap-null-2.gs")
  );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("buildRenamePlan avoids existing on-disk targets", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-exists-"));
  try {
    const scripts = path.join(tmp, "scripts");
    fs.mkdirSync(scripts, { recursive: true });
    fs.writeFileSync(
      path.join(scripts, "spreadsheettojson_wrap-null.gs"),
      "// existing"
    );
    const entries = [
      {
        relativePath: "scripts/SpreadsheetToJson_wrapあり・nullなし.gs",
        kind: "file",
        dir: "scripts",
        basename: "SpreadsheetToJson_wrapあり・nullなし",
        ext: ".gs",
      },
    ];
    const { renames } = buildRenamePlan(entries, tmp);
    assert.equal(renames.length, 1);
    assert.equal(renames[0].newPath, "scripts/spreadsheettojson_wrap-null-2.gs");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("isRenamableFile flags an ASCII stem with a non-ASCII extension", () => {
  const entry = {
    relativePath: "config.メモ",
    kind: "file",
    dir: ".",
    basename: "config",
    ext: ".メモ",
  };
  assert.equal(isRenamableFile(entry), true);
});

test("applying a plan for a non-ASCII extension leaves nothing renamable", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-ext-clear-"));
  try {
    fs.writeFileSync(path.join(tmp, "設定.メモ"), "note");

    const entries = scanNonAsciiPaths(tmp);
    assert.equal(entries.length, 1);
    assert.equal(isRenamableFile(entries[0]), true);

    const plan = buildRenamePlan(entries, tmp);
    assert.equal(plan.renames.length, 1);
    const target = plan.renames[0].newPath;
    assert.equal(hasNonAscii(target), false);
    fs.renameSync(
      path.join(tmp, plan.renames[0].oldPath),
      path.join(tmp, target)
    );

    const after = scanNonAsciiPaths(tmp);
    assert.deepEqual(after.filter(isRenamableFile), []);
    assert.deepEqual(after, []);
    assert.deepEqual(buildRenamePlan(scanNonAsciiPaths(tmp), tmp).renames, []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

function symlinkOrSkip(t, target, linkPath, type = "file") {
  try {
    fs.symlinkSync(target, linkPath, type);
    return true;
  } catch (err) {
    t.skip(`symlinks unavailable on this platform: ${err.message}`);
    return false;
  }
}

// These fixtures assert that ASCII-named entries stay unreported, so they need a
// workspace whose root and ancestors are ASCII-only: `scanNonAsciiPaths` flags
// the root itself (".") when the cwd path is non-ASCII, which would make every
// child flagged. os.tmpdir() is non-ASCII on some machines (Windows profiles with
// non-ASCII user names), so build the fixtures under the repo's ASCII-only
// `.tmp/` scratch dir like tests/scan-cache.test.mjs does, and fail loudly if it
// is not ASCII instead of producing a confusing assertion mismatch.
const symlinkScratchRoot = path.join(root, "..", ".tmp", "non-ascii-scan-symlink-fixtures");

function symlinkWorkspace(t, name) {
  if (hasNonAscii(symlinkScratchRoot.split(path.sep).join("/"))) {
    throw new Error(
      `symlink fixtures require an ASCII-only path; ${symlinkScratchRoot} contains non-ASCII characters`
    );
  }
  fs.mkdirSync(symlinkScratchRoot, { recursive: true });
  return fs.mkdtempSync(path.join(symlinkScratchRoot, name));
}

test("scanNonAsciiPaths records a non-ASCII symlink name without following it", (t) => {
  const tmp = symlinkWorkspace(t, "fff-guard-symlink-name-");
  try {
    fs.writeFileSync(path.join(tmp, "target.txt"), "ok");
    if (!symlinkOrSkip(t, "target.txt", path.join(tmp, "リンク.txt"))) return;

    const entries = scanNonAsciiPaths(tmp);
    const link = entries.find((e) => e.relativePath === "リンク.txt");
    assert.ok(link, "expected non-ASCII symlink name to be reported");
    // Directory-like on purpose: sanitize_filenames must not replace the link.
    assert.equal(link.kind, "directory");
    assert.equal(isRenamableFile(link), false);
    assert.deepEqual(buildRenamePlan(entries, tmp).renames, []);
    assert.ok(!entries.some((e) => e.relativePath === "target.txt"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("scanNonAsciiPaths does not walk a symlink to a non-ASCII directory", (t) => {
  const tmp = symlinkWorkspace(t, "fff-guard-symlink-dir-");
  try {
    const realDir = path.join(tmp, "日本語");
    fs.mkdirSync(realDir);
    fs.writeFileSync(path.join(realDir, "readme.txt"), "ok");
    if (!symlinkOrSkip(t, "日本語", path.join(tmp, "リンク"), "dir")) return;

    const entries = scanNonAsciiPaths(tmp);
    const paths = entries.map((e) => e.relativePath);
    const link = entries.find((e) => e.relativePath === "リンク");
    assert.ok(link, "expected non-ASCII directory symlink to be reported");
    assert.equal(link.kind, "directory");
    assert.ok(paths.includes("日本語"), "real directory still reported");
    assert.ok(paths.includes("日本語/readme.txt"), "target files reported via the real path");
    assert.ok(
      !paths.includes("リンク/readme.txt"),
      "target files must not be recorded through the link"
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("scanNonAsciiPaths does not report ASCII-named symlinks themselves", (t) => {
  const tmp = symlinkWorkspace(t, "fff-guard-symlink-ascii-");
  try {
    fs.writeFileSync(path.join(tmp, "ノート.txt"), "note");
    const realDir = path.join(tmp, "日本語");
    fs.mkdirSync(realDir);
    fs.writeFileSync(path.join(realDir, "readme.txt"), "ok");
    if (!symlinkOrSkip(t, "ノート.txt", path.join(tmp, "alias.txt"))) return;
    if (!symlinkOrSkip(t, "日本語", path.join(tmp, "alias-dir"), "dir")) return;

    const paths = scanNonAsciiPaths(tmp).map((e) => e.relativePath);
    assert.ok(paths.includes("ノート.txt"), "real non-ASCII file still reported");
    assert.ok(paths.includes("日本語/readme.txt"));
    assert.ok(!paths.includes("alias.txt"), "ASCII link to a non-ASCII file stays unreported");
    assert.ok(!paths.includes("alias-dir"), "ASCII link name is not flagged");
    assert.ok(!paths.includes("alias-dir/readme.txt"), "ASCII directory link is not walked");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("scanNonAsciiPaths does not list an ASCII-named link inside a non-ASCII directory", (t) => {
  const tmp = symlinkWorkspace(t, "fff-guard-symlink-nested-");
  try {
    const realDir = path.join(tmp, "日本語");
    fs.mkdirSync(realDir);
    fs.writeFileSync(path.join(realDir, "readme.txt"), "ok");
    if (!symlinkOrSkip(t, "readme.txt", path.join(realDir, "alias.txt"))) return;

    const paths = scanNonAsciiPaths(tmp).map((e) => e.relativePath);
    assert.ok(paths.includes("日本語"), "non-ASCII directory still reported");
    assert.ok(paths.includes("日本語/readme.txt"), "regular file under it still reported");
    assert.ok(
      !paths.includes("日本語/alias.txt"),
      "an ASCII-named link is never listed: renaming it would not clear the block"
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// The walk skips a fixed set of dependency and tooling directories
// (EXCLUDE_DIRS in lib/constants.ts). These fixtures pin that branch: without
// the `EXCLUDE_DIRS.has(entry.name)` guard, list_non_ascii_paths starts
// reporting paths inside node_modules/ or .git/ - files the user does not own
// and must not rename - so the fff gate stays blocked behind a
// sanitize_filenames hint that cannot clear it. Like the symlink fixtures
// above they need an ASCII-only fixture root, otherwise scanNonAsciiPaths
// flags the workspace root as "." and an empty-scan assertion is meaningless.
// The excluded names are created as ordinary directories: no case depends on
// a real git repository or on the CI platform.
const excludeScratchRoot = path.join(
  root,
  "..",
  ".tmp",
  "non-ascii-scan-exclude-fixtures"
);

function excludeWorkspace(prefix) {
  if (hasNonAscii(excludeScratchRoot.split(path.sep).join("/"))) {
    throw new Error(
      `exclusion fixtures require an ASCII-only path; ${excludeScratchRoot} contains non-ASCII characters`
    );
  }
  fs.mkdirSync(excludeScratchRoot, { recursive: true });
  return fs.mkdtempSync(path.join(excludeScratchRoot, prefix));
}

test("scanNonAsciiPaths walks no directory named in EXCLUDE_DIRS", () => {
  const tmp = excludeWorkspace("fff-guard-exclude-names-");
  try {
    // Iterating the set keeps a newly added exclusion name covered.
    for (const name of EXCLUDE_DIRS) {
      const excluded = path.join(tmp, name);
      fs.mkdirSync(excluded, { recursive: true });
      fs.writeFileSync(path.join(excluded, "日本語.txt"), "fixture\n");
    }

    // Nothing outside the excluded directories exists, so an unguarded walk
    // would report one non-ASCII file per excluded name.
    assert.deepEqual(scanNonAsciiPaths(tmp), []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("scanNonAsciiPaths skips an excluded directory nested in the tree", () => {
  const tmp = excludeWorkspace("fff-guard-exclude-nested-");
  try {
    fs.mkdirSync(path.join(tmp, "node_modules", "pkg"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, "node_modules", "pkg", "日本語.txt"),
      "fixture\n"
    );
    fs.mkdirSync(path.join(tmp, "node_modules", "日本語"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, "node_modules", "日本語", "readme.txt"),
      "ok"
    );
    fs.writeFileSync(path.join(tmp, "日本語.txt"), "fixture\n");

    const paths = scanNonAsciiPaths(tmp).map((e) => e.relativePath);
    assert.deepEqual(paths, ["日本語.txt"], "only the owned file is reported");
    assert.ok(
      !paths.some((p) => p.startsWith("node_modules")),
      "no path inside the excluded directory may be reported"
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("scanNonAsciiPaths excludes by entry name, not as a global stop", () => {
  const tmp = excludeWorkspace("fff-guard-exclude-entry-name-");
  try {
    // An excluded name inside a non-ASCII directory: the outer segment stays
    // the actionable finding, the dependency file below it is not walked.
    fs.mkdirSync(path.join(tmp, "日本語", "node_modules"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, "日本語", "node_modules", "日本語.txt"),
      "fixture\n"
    );
    // An excluded name inside an ASCII directory must not stop the walk of its
    // siblings.
    fs.mkdirSync(path.join(tmp, "src", "node_modules"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, "src", "node_modules", "日本語.txt"),
      "fixture\n"
    );
    fs.writeFileSync(path.join(tmp, "src", "日本語.txt"), "fixture\n");

    assert.deepEqual(
      scanNonAsciiPaths(tmp)
        .map((e) => e.relativePath)
        .sort(),
      ["src/日本語.txt", "日本語"].sort()
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("scanNonAsciiPaths stays silent for an ASCII-only excluded directory", () => {
  const tmp = excludeWorkspace("fff-guard-exclude-ascii-");
  try {
    for (const name of EXCLUDE_DIRS) {
      fs.mkdirSync(path.join(tmp, name, "pkg"), { recursive: true });
      fs.writeFileSync(path.join(tmp, name, "ascii.txt"), "fixture\n");
      fs.writeFileSync(path.join(tmp, name, "pkg", "ascii.txt"), "fixture\n");
    }

    // `node_modules/ascii.txt` and friends never appear, so an ASCII-only tree
    // under an excluded name yields an empty scan.
    assert.deepEqual(scanNonAsciiPaths(tmp), []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
