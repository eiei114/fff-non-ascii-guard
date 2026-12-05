import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const libRoot = path.join(root, "..", "lib");

const {
  formatBlockedToolReason,
  formatCompactBlockReason,
  formatDetailedBlockReason,
  hasNonAsciiRoot,
  pathSetKey,
  remediationHint,
  REMEDIATION_HINT,
  resetBlockWarningState,
} = await import(pathToFileURL(path.join(libRoot, "block-warning.ts")).href);
const { SCAN_CACHE_TTL_MS } = await import(
  pathToFileURL(path.join(libRoot, "constants.ts")).href
);

/** @param {string} relativePath @param {"file" | "directory"} [kind] */
function entry(relativePath, kind = "file") {
  return {
    relativePath,
    kind,
    dir: ".",
    basename: relativePath,
    ext: "",
  };
}

test.beforeEach(() => {
  resetBlockWarningState();
});

test("pathSetKey changes when members or count change", () => {
  const a = [entry("foo.txt"), entry("bar.txt")];
  const b = [entry("foo.txt")];
  const c = [entry("foo.txt"), entry("baz.txt")];
  assert.notEqual(pathSetKey(a), pathSetKey(b));
  assert.notEqual(pathSetKey(a), pathSetKey(c));
  assert.equal(pathSetKey(a), pathSetKey([entry("bar.txt"), entry("foo.txt")]));
});

test("first blocked emission shows detailed warning with at most 2 examples", () => {
  const entries = [
    entry("a.txt"),
    entry("b.txt"),
    entry("c.txt"),
    entry("d.txt"),
  ];
  const reason = formatBlockedToolReason("grep", entries);

  assert.match(reason, /Blocked grep: 4 non-ASCII path/);
  assert.match(reason, /a\.txt/);
  assert.match(reason, /b\.txt/);
  assert.doesNotMatch(reason, /c\.txt/);
  assert.match(reason, /\.\.\. and 2 more/);
  assert.match(reason, new RegExp(REMEDIATION_HINT.replace(/[()]/g, "\\$&")));
});

test("repeated blocked emission for same path set collapses to one line", () => {
  const entries = [entry("a.txt"), entry("b.txt"), entry("c.txt")];
  const first = formatBlockedToolReason("find_files", entries);
  const second = formatBlockedToolReason("grep", entries);

  assert.match(first, /a\.txt/);
  assert.doesNotMatch(second, /a\.txt/);
  assert.match(second, /still block/);
  assert.match(second, new RegExp(REMEDIATION_HINT.replace(/[()]/g, "\\$&")));
  assert.equal(second.split("\n").length, 1);
});

test("changed path set restores detailed warning", () => {
  const original = [entry("a.txt"), entry("b.txt")];
  formatBlockedToolReason("grep", original);
  formatBlockedToolReason("grep", original);

  const changed = [entry("a.txt"), entry("new.txt")];
  const reason = formatBlockedToolReason("grep", changed);

  assert.match(reason, /new\.txt/);
  assert.match(reason, /a\.txt/);
  assert.doesNotMatch(reason, /still block/);
});

test("formatDetailedBlockReason caps examples at MAX_DETAILED_EXAMPLES", () => {
  const entries = [entry("1"), entry("2"), entry("3")];
  const reason = formatDetailedBlockReason("fff_multi_grep", entries);
  assert.match(reason, /\.\.\. and 1 more/);
});

test("unknown fff_* tools get a conservative prefix warning", () => {
  const reason = formatBlockedToolReason("fff_search", [entry("x.txt")]);
  assert.match(reason, /unknown fff_\* tool conservatively blocked/);
  assert.match(reason, /list_non_ascii_paths/);
});

test("formatCompactBlockReason keeps remediation hint", () => {
  const reason = formatCompactBlockReason("grep", [entry("x.txt")]);
  assert.match(reason, /list_non_ascii_paths/);
  assert.match(reason, /sanitize_filenames\(dryRun=true\)/);
});

test("hasNonAsciiRoot detects the recorded workspace root entry", () => {
  assert.equal(hasNonAsciiRoot([entry(".", "directory")]), true);
  assert.equal(hasNonAsciiRoot([entry("日本語", "directory")]), false);
  assert.equal(hasNonAsciiRoot([entry("x.txt")]), false);
});

test("remediationHint keeps the sanitize_filenames hint when renamable files exist", () => {
  assert.equal(remediationHint([entry("x.txt")]), REMEDIATION_HINT);
  assert.equal(
    remediationHint([entry("x.txt"), entry("日本語", "directory")]),
    REMEDIATION_HINT
  );
});

test("detailed block for directory-only state names the manual step, not sanitize_filenames", () => {
  const entries = [entry("日本語", "directory"), entry("資料", "directory")];
  const reason = formatDetailedBlockReason("grep", entries);
  assert.match(reason, /rename directories manually/);
  assert.match(reason, new RegExp(`gate re-scans in ${SCAN_CACHE_TTL_MS}ms`));
  assert.doesNotMatch(reason, /sanitize_filenames/);
});

test("detailed block for non-ASCII workspace root says the checkout must move", () => {
  const entries = [entry(".", "directory"), entry("ok.txt")];
  const reason = formatDetailedBlockReason("grep", entries);
  assert.match(reason, /move checkout to an ASCII path/);
  assert.doesNotMatch(reason, /sanitize_filenames/);
});

test("compact block for directory-only state stays one short line without sanitize_filenames", () => {
  const reason = formatCompactBlockReason("grep", [entry("日本語", "directory")]);
  assert.equal(reason.split("\n").length, 1);
  assert.match(reason, /rename directories manually/);
  assert.doesNotMatch(reason, /sanitize_filenames/);
});

test("compact block for non-ASCII workspace root stays one short line without sanitize_filenames", () => {
  const reason = formatCompactBlockReason("grep", [entry(".", "directory")]);
  assert.equal(reason.split("\n").length, 1);
  assert.match(reason, /move checkout to an ASCII path/);
  assert.doesNotMatch(reason, /sanitize_filenames/);
});

test("collapsed repeats do not grow for directory-only and root states", () => {
  for (const entries of [
    [entry("日本語", "directory")],
    [entry(".", "directory")],
  ]) {
    resetBlockWarningState();
    const first = formatBlockedToolReason("grep", entries);
    const second = formatBlockedToolReason("grep", entries);
    const third = formatBlockedToolReason("find_files", entries);
    assert.match(first, /\n/);
    assert.equal(second.split("\n").length, 1);
    assert.equal(third.split("\n").length, 1);
    assert.ok(second.length <= first.length);
    assert.ok(third.length <= second.length + "find_files".length);
  }
});

test("directory-only detailed block still caps examples at MAX_DETAILED_EXAMPLES", () => {
  const entries = [
    entry("一", "directory"),
    entry("二", "directory"),
    entry("三", "directory"),
  ];
  const reason = formatDetailedBlockReason("grep", entries);
  assert.match(reason, /\.\.\. and 1 more/);
});
