import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(root, "..");

const registerExtension = (
  await import(
    pathToFileURL(
      path.join(repoRoot, "extensions", "pi-fff-non-ascii-guard.ts")
    ).href
  )
).default;
const { invalidateNonAsciiCache, readScanCacheStats } = await import(
  pathToFileURL(path.join(repoRoot, "lib", "scan-cache.ts")).href
);
const { hasNonAscii, isFilesystemRoot } = await import(
  pathToFileURL(path.join(repoRoot, "lib", "non-ascii-scan.ts")).href
);

function loadHandlers() {
  const handlers = {};
  registerExtension({
    on: (event, handler) => {
      handlers[event] = handler;
    },
    registerTool: () => {},
  });
  return handlers;
}

const handlers = loadHandlers();

// Fixtures need an ASCII-only workspace root, like the other handler tests:
// `scanNonAsciiPaths` flags a non-ASCII cwd itself as "." and the assertions
// below expect one specific blocking state. `.tmp/` is git-ignored.
const scratchRoot = path.join(
  repoRoot,
  ".tmp",
  "session-start-root-skip-fixtures"
);

function makeWorkspace(prefix) {
  if (hasNonAscii(scratchRoot.split(path.sep).join("/"))) {
    throw new Error(
      `session-start fixtures require an ASCII-only path; ${scratchRoot} contains non-ASCII characters`
    );
  }
  fs.mkdirSync(scratchRoot, { recursive: true });
  return fs.mkdtempSync(path.join(scratchRoot, prefix));
}

function notifyCollector() {
  const messages = [];
  return {
    messages,
    ui: { notify: (message, type) => messages.push({ message, type }) },
  };
}

/**
 * `session_start` reaches the filesystem only through `getNonAsciiEntries`, and
 * every real scan advances `readScanCacheStats().scanCount`; a cache hit cannot
 * explain a missing scan because the handler invalidates first, and that same
 * invalidation zeroes `cacheMisses`. Those counters are the scan entry point's
 * own instrumentation, so they are what "it was never called" is asserted
 * against here: patching `node:fs` from a test is not visible to the TypeScript
 * module's `import * as fs` bindings.
 */
async function startSession(cwd, ui) {
  invalidateNonAsciiCache();
  const before = readScanCacheStats();
  await handlers["session_start"]({}, { cwd, ui });
  return { before, after: readScanCacheStats() };
}

test("session_start at a filesystem root reads no directory and notifies nothing", async () => {
  const cwd = path.parse(repoRoot).root;
  assert.equal(isFilesystemRoot(cwd), true, "fixture cwd must be a filesystem root");

  const collector = notifyCollector();
  const { before, after } = await startSession(cwd, collector.ui);

  assert.deepEqual(collector.messages, []);
  assert.equal(
    after.scanCount,
    before.scanCount,
    "a filesystem-root session must not walk the filesystem"
  );
  assert.equal(after.cacheMisses, 0, "the scan entry point must never be called");
  assert.equal(after.cacheHits, 0);
});

test("session_start in a normal workspace still scans and warns exactly once", async () => {
  const cwd = makeWorkspace("pi-fff-root-skip-files-");
  fs.writeFileSync(path.join(cwd, "\u65e5\u672c\u8a9e.txt"), "fixture\n");

  const collector = notifyCollector();
  const { before, after } = await startSession(cwd, collector.ui);

  assert.equal(after.scanCount, before.scanCount + 1);
  assert.equal(after.cacheMisses, 1);
  assert.equal(collector.messages.length, 1);
  assert.equal(collector.messages[0].type, "warning");
  assert.match(collector.messages[0].message, /non-ASCII path\(s\) detected/);
  assert.match(
    collector.messages[0].message,
    /LLM: call sanitize_filenames to rename files\./
  );
});

test("session_start keeps the move-the-checkout wording for a non-ASCII workspace root", async () => {
  // A non-ASCII workspace root is not a filesystem root: it still scans, still
  // warns, and still says the checkout has to move because sanitize_filenames
  // cannot fix a root path.
  const cwd = path.join(makeWorkspace("pi-fff-root-skip-nonascii-"), "\u65e5\u672c\u8a9eroot");
  fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(cwd, "ok.txt"), "fixture\n");
  assert.equal(isFilesystemRoot(cwd), false);

  const collector = notifyCollector();
  const { after } = await startSession(cwd, collector.ui);

  assert.equal(collector.messages.length, 1);
  assert.equal(after.cacheMisses, 1);
  assert.match(collector.messages[0].message, /move the checkout to an ASCII path/);
  assert.doesNotMatch(collector.messages[0].message, /LLM: call sanitize_filenames/);
});
