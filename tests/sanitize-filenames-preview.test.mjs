import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import registerExtension from "../extensions/pi-fff-non-ascii-guard.ts";
import { MAX_BLOCK_LIST } from "../lib/constants.ts";
import { getNonAsciiEntries, invalidateNonAsciiCache } from "../lib/scan-cache.ts";

function scratch(t, prefix) {
  // Pass a relative path to the scanner so host path names aren't part of the fixture.
  fs.mkdirSync(".tmp", { recursive: true });
  const cwd = fs.mkdtempSync(path.join(".tmp", prefix));
  // Isolate the rename log too: apply writes under the agent config dir, and
  // list_non_ascii_paths reports it, so tests must not touch the real one.
  const agentDir = fs.mkdtempSync(path.join(".tmp", "fff-guard-agent-"));
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  t.after(() => {
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(agentDir, { recursive: true, force: true });
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  });
  return cwd;
}

function workspace(t) {
  const cwd = scratch(t, "fff-guard-preview-");
  fs.writeFileSync(path.join(cwd, "メモ.txt"), "original");
  return cwd;
}

function cleanWorkspace(t) {
  const cwd = scratch(t, "fff-guard-clean-");
  fs.writeFileSync(path.join(cwd, "notes.txt"), "original");
  return cwd;
}

function registeredTool(name) {
  const tools = new Map();
  registerExtension({
    on() {},
    registerTool(tool) {
      tools.set(tool.name, tool);
    },
  });
  return tools.get(name);
}

async function sanitize(cwd, params = {}) {
  return registeredTool("sanitize_filenames").execute("sanitize", params, undefined, undefined, { cwd });
}

async function listPaths(cwd) {
  return registeredTool("list_non_ascii_paths").execute("list", {}, undefined, undefined, { cwd });
}

test("default mixed preview shows the file rename and manual directory work without changing either path", async (t) => {
  const cwd = workspace(t);
  const dir = path.join(cwd, "資料");
  fs.mkdirSync(dir);

  const { content: [{ text }], details } = await sanitize(cwd);

  assert.equal(details.dryRun, true);
  assert.match(text, /メモ\.txt -> non-ascii-file\.txt/);
  assert.match(text, /No filesystem changes made\./);
  assert.match(text, /Directory paths to rename manually \(1\):/);
  assert.match(text, /Applying this file plan will not clear directory-related blocks\./);
  assert.match(text, /資料 \(directory\)/);
  assert.deepEqual(fs.readdirSync(cwd).sort(), ["メモ.txt", "資料"].sort());
  assert.equal(fs.readFileSync(path.join(cwd, "メモ.txt"), "utf8"), "original");
  assert.ok(fs.statSync(dir).isDirectory());
});

test("mixed apply renames the file but reports that the remaining directory keeps fff tools blocked", async (t) => {
  const cwd = workspace(t);
  const dir = path.join(cwd, "資料");
  fs.mkdirSync(dir);

  const { content: [{ text }], details } = await sanitize(cwd, { dryRun: false });

  assert.deepEqual(fs.readdirSync(cwd).sort(), ["non-ascii-file.txt", "資料"].sort());
  assert.equal(fs.readFileSync(path.join(cwd, "non-ascii-file.txt"), "utf8"), "original");
  assert.ok(fs.statSync(dir).isDirectory());
  assert.deepEqual(fs.readdirSync(dir), []);

  assert.equal(details.renamed, 1);
  assert.equal(details.errors, 0);
  assert.equal(details.remaining, 1);
  assert.deepEqual(details.results, [
    { oldPath: "メモ.txt", newPath: "non-ascii-file.txt", status: "ok" },
  ]);
  assert.match(text, /fff tools stay blocked:/);
  assert.match(text, /資料 \(directory\)/);
  assert.doesNotMatch(text, /All (?:paths ASCII-safe|clear)|\bunblocked\b/i);
});

test("mixed preview caps the directory list and shows the omitted count", async (t) => {
  const cwd = workspace(t);
  for (let i = 0; i < MAX_BLOCK_LIST + 2; i++) {
    fs.mkdirSync(path.join(cwd, `資料-${i}`));
  }

  const { content: [{ text }] } = await sanitize(cwd);

  assert.equal(text.split("\n").filter((line) => line.endsWith(" (directory)")).length, MAX_BLOCK_LIST);
  assert.match(text, /\.\.\. and 2 more/);
});

test("file-only preview keeps destination conflict reporting and shows no manual directory note", async (t) => {
  const cwd = workspace(t);
  fs.writeFileSync(path.join(cwd, "non-ascii-file.txt"), "keep");

  const { content: [{ text }], details } = await sanitize(cwd);

  assert.match(text, /メモ\.txt -> non-ascii-file-2\.txt/);
  assert.match(text, /\[existing destination\] non-ascii-file\.txt already exists/);
  assert.equal(details.conflicts[0].type, "existing_destination");
  assert.doesNotMatch(text, /rename manually|directory-related blocks/);
});

test("list_non_ascii_paths details carry the scan cost and cache counters with unchanged text", async (t) => {
  const cwd = workspace(t);

  // Prime the gate cache the way session_start (a real scan) and the next gated
  // tool call (a TTL hit) would, without any wall-clock sleeping.
  invalidateNonAsciiCache();
  getNonAsciiEntries(cwd);
  getNonAsciiEntries(cwd);

  const { content: [{ text }], details } = await listPaths(cwd);

  assert.deepEqual(Object.keys(details).sort(), [
    "cacheHits",
    "cacheMisses",
    "count",
    "dirs",
    "entries",
    "files",
    "lastScanAt",
    "lastScanMs",
    "scanCount",
  ]);
  assert.equal(details.count, 1);
  assert.equal(details.files, 1);
  assert.equal(details.dirs, 0);
  assert.deepEqual(details.entries.map((entry) => entry.relativePath), ["メモ.txt"]);
  assert.equal(details.cacheMisses, 1);
  assert.equal(details.cacheHits, 1);
  assert.ok(details.scanCount >= 1);
  assert.ok(details.lastScanMs >= 0);
  assert.ok(details.lastScanAt > 0);
  assert.equal(
    text,
    "1 non-ASCII path(s): 1 file(s), 0 dir(s).\n" +
      "  - メモ.txt (file)\n\n" +
      "Renamable files: sanitize_filenames. Non-empty non-ASCII dirs must be renamed manually.",
  );
});

test("list_non_ascii_paths keeps the timing fields on the empty branch", async (t) => {
  const cwd = cleanWorkspace(t);

  invalidateNonAsciiCache();
  getNonAsciiEntries(cwd);

  const { content: [{ text }], details } = await listPaths(cwd);

  assert.equal(text, "No non-ASCII paths found. All clear!");
  assert.deepEqual(Object.keys(details).sort(), [
    "cacheHits",
    "cacheMisses",
    "count",
    "lastScanAt",
    "lastScanMs",
    "scanCount",
  ]);
  assert.equal(details.count, 0);
  assert.equal(details.cacheMisses, 1);
  assert.equal(details.cacheHits, 0);
  assert.ok(details.scanCount >= 1);
  assert.ok(details.lastScanMs >= 0);
  assert.ok(details.lastScanAt > 0);
});

test("list_non_ascii_paths reports the pre-invalidation window, not its own fresh scan", async (t) => {
  const cwd = workspace(t);

  invalidateNonAsciiCache();
  getNonAsciiEntries(cwd);
  await listPaths(cwd);

  // The tool invalidated the cache, so a second call starts from an empty window.
  const { details } = await listPaths(cwd);
  assert.equal(details.cacheHits, 0);
  assert.equal(details.cacheMisses, 0);
  assert.ok(details.scanCount >= 1);
  assert.ok(details.lastScanMs >= 0);
});
