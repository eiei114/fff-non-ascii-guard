import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import registerExtension from "../extensions/pi-fff-non-ascii-guard.ts";
import { MAX_RENAME_LOG_ENTRIES, renameLogPath } from "../lib/rename-log.ts";

function scratch(t, prefix) {
  fs.mkdirSync(".tmp", { recursive: true });
  const cwd = fs.mkdtempSync(path.join(".tmp", prefix));
  const agentDir = fs.mkdtempSync(path.join(".tmp", "fff-guard-agent-"));
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  t.after(() => {
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(agentDir, { recursive: true, force: true });
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  });
  return { cwd, agentDir };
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

function readLog(agentDir) {
  return JSON.parse(fs.readFileSync(renameLogPath(agentDir), "utf8"));
}

// A filename with invalid UTF-8 bytes: the scanner sees U+FFFD, but
// renameSync on that decoded name fails with ENOENT, giving a real
// per-file apply error without mocking fs. POSIX-only: Windows filesystems
// cannot hold such raw byte names.
const posixOnly = process.platform === "win32" ? "invalid UTF-8 filenames are POSIX-only" : false;

function writeInvalidUtf8File(cwd) {
  fs.writeFileSync(path.join(cwd, "bad.tmp"), "broken");
  fs.renameSync(path.join(cwd, "bad.tmp"), Buffer.concat([
    Buffer.from(path.join(cwd, "a")),
    Buffer.from([0xff]),
    Buffer.from(".txt"),
  ]));
}

test("apply records one entry per successful rename, in plan order, and names the mapping file", async (t) => {
  const { cwd, agentDir } = scratch(t, "fff-rename-log-apply-");
  fs.writeFileSync(path.join(cwd, "メモ.txt"), "one");
  fs.writeFileSync(path.join(cwd, "日本語.md"), "two");

  const { content: [{ text }], details } = await sanitize(cwd, { dryRun: false });

  assert.equal(details.renamed, 2);
  assert.equal(details.errors, 0);

  const logFile = renameLogPath(agentDir);
  assert.equal(details.renameLog.path, logFile);
  assert.equal(details.renameLog.recorded, 2);
  assert.ok(!("error" in details.renameLog));
  assert.match(text, /Original names recorded in /);
  assert.ok(text.includes(logFile));

  const entries = readLog(agentDir);
  assert.deepEqual(entries, details.renameLog.entries);
  assert.equal(entries.length, 2);
  const okResults = details.results.filter((r) => r.status === "ok");
  entries.forEach((entry, i) => {
    assert.equal(entry.oldPath, path.resolve(cwd, okResults[i].oldPath));
    assert.equal(entry.newPath, path.resolve(cwd, okResults[i].newPath));
    assert.ok(!Number.isNaN(Date.parse(entry.renamedAt)));
    assert.ok(fs.existsSync(entry.newPath));
    assert.ok(!fs.existsSync(entry.oldPath));
  });
});

test("dry run writes no mapping file and creates no directory", async (t) => {
  const { cwd, agentDir } = scratch(t, "fff-rename-log-dry-");
  fs.writeFileSync(path.join(cwd, "メモ.txt"), "one");

  const { details } = await sanitize(cwd, { dryRun: true });

  assert.equal(details.dryRun, true);
  assert.ok(!("renameLog" in details));
  assert.ok(!fs.existsSync(renameLogPath(agentDir)));
  assert.ok(!fs.existsSync(path.join(agentDir, "fff-non-ascii-guard")));
});

test("a failed rename records nothing while successful ones in the same batch are recorded", { skip: posixOnly }, async (t) => {
  const { cwd, agentDir } = scratch(t, "fff-rename-log-partial-");
  writeInvalidUtf8File(cwd);
  fs.writeFileSync(path.join(cwd, "メモ.txt"), "ok");

  const { content: [{ text }], details } = await sanitize(cwd, { dryRun: false });

  assert.equal(details.renamed, 1);
  assert.equal(details.errors, 1);
  const failed = details.results.find((r) => r.status === "error");
  assert.ok(failed);

  const entries = readLog(agentDir);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].oldPath, path.resolve(cwd, "メモ.txt"));
  assert.equal(entries[0].newPath, path.resolve(cwd, "non-ascii-file.txt"));
  assert.ok(!entries.some((entry) => entry.oldPath === path.resolve(cwd, failed.oldPath)));
  assert.equal(details.renameLog.recorded, 1);
  assert.ok(text.includes(renameLogPath(agentDir)));
});

test("a batch with no successful rename writes no mapping file", { skip: posixOnly }, async (t) => {
  const { cwd, agentDir } = scratch(t, "fff-rename-log-all-fail-");
  writeInvalidUtf8File(cwd);

  const { details } = await sanitize(cwd, { dryRun: false });

  assert.equal(details.renamed, 0);
  assert.equal(details.errors, 1);
  assert.ok(!("renameLog" in details));
  assert.ok(!fs.existsSync(renameLogPath(agentDir)));
  assert.ok(!fs.existsSync(path.join(agentDir, "fff-non-ascii-guard")));
});

test("a mapping write failure leaves renames applied and reports the failure instead of throwing", async (t) => {
  const { cwd, agentDir } = scratch(t, "fff-rename-log-write-fail-");
  fs.writeFileSync(path.join(cwd, "メモ.txt"), "one");
  // Point the agent dir under a regular file so mkdir for the log fails.
  const blocker = path.join(agentDir, "not-a-dir");
  fs.writeFileSync(blocker, "file");
  process.env.PI_CODING_AGENT_DIR = path.join(blocker, "agent");

  const { content: [{ text }], details } = await sanitize(cwd, { dryRun: false });

  assert.equal(details.renamed, 1);
  assert.equal(details.errors, 0);
  assert.ok(fs.existsSync(path.join(cwd, "non-ascii-file.txt")));
  assert.equal(details.renameLog.recorded, 0);
  assert.equal(typeof details.renameLog.error, "string");
  assert.ok(details.renameLog.error.length > 0);
  assert.match(text, /Could not record original names in /);
  assert.ok(text.includes(details.renameLog.path));
});

test("list_non_ascii_paths exposes recorded mappings in details with unchanged text", async (t) => {
  const { cwd, agentDir } = scratch(t, "fff-rename-log-list-");
  fs.writeFileSync(path.join(cwd, "メモ.txt"), "one");

  const before = await listPaths(cwd);
  assert.ok(!("renameLog" in before.details));
  assert.equal(
    before.content[0].text,
    "1 non-ASCII path(s): 1 file(s), 0 dir(s).\n" +
      "  - メモ.txt (file)\n\n" +
      "Renamable files: sanitize_filenames. Non-empty non-ASCII dirs must be renamed manually.",
  );

  await sanitize(cwd, { dryRun: false });

  const after = await listPaths(cwd);
  assert.equal(after.content[0].text, "No non-ASCII paths found. All clear!");
  assert.equal(after.details.renameLog.path, renameLogPath(agentDir));
  assert.deepEqual(after.details.renameLog.entries, readLog(agentDir));
});

test("appends across applies keep earlier entries with newest last and stay bounded", async (t) => {
  const { cwd, agentDir } = scratch(t, "fff-rename-log-append-");
  const logFile = renameLogPath(agentDir);
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const old = Array.from({ length: MAX_RENAME_LOG_ENTRIES }, (_, i) => ({
    oldPath: `/old/メモ-${i}.txt`,
    newPath: `/old/non-ascii-file-${i}.txt`,
    renamedAt: "2026-01-01T00:00:00.000Z",
  }));
  fs.writeFileSync(logFile, JSON.stringify(old));

  fs.writeFileSync(path.join(cwd, "メモ.txt"), "one");
  await sanitize(cwd, { dryRun: false });
  fs.writeFileSync(path.join(cwd, "日本語.md"), "two");
  await sanitize(cwd, { dryRun: false });

  const entries = readLog(agentDir);
  assert.equal(entries.length, MAX_RENAME_LOG_ENTRIES);
  assert.equal(entries[0].oldPath, old[2].oldPath);
  assert.equal(entries.at(-2).oldPath, path.resolve(cwd, "メモ.txt"));
  assert.equal(entries.at(-1).oldPath, path.resolve(cwd, "日本語.md"));
});

test("a corrupt mapping file reads as empty and is replaced by the next apply", async (t) => {
  const { cwd, agentDir } = scratch(t, "fff-rename-log-corrupt-");
  const logFile = renameLogPath(agentDir);
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  fs.writeFileSync(logFile, "{not json");

  const before = await listPaths(cwd);
  assert.ok(!("renameLog" in before.details));

  fs.writeFileSync(path.join(cwd, "メモ.txt"), "one");
  const { details } = await sanitize(cwd, { dryRun: false });

  assert.equal(details.renameLog.recorded, 1);
  const entries = readLog(agentDir);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].oldPath, path.resolve(cwd, "メモ.txt"));
});
