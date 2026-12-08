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
const { formatBlockedFffTools } = await import(
  pathToFileURL(path.join(repoRoot, "lib", "constants.ts")).href
);
const { invalidateNonAsciiCache } = await import(
  pathToFileURL(path.join(repoRoot, "lib", "scan-cache.ts")).href
);
const { hasNonAscii } = await import(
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

// `scanNonAsciiPaths` flags the workspace root itself when the cwd path is
// non-ASCII, so a `mkdtempSync(tmpdir())` fixture would report [".", ...] on
// machines whose temp directory is non-ASCII and break the exact counts these
// tests assert. Build the fixtures under an ASCII-only scratch directory inside
// the repo (`.tmp/` is git-ignored) and fail loudly instead of producing a
// confusing assertion mismatch if that is not ASCII.
const scratchRoot = path.join(repoRoot, ".tmp", "agent-start-hint-fixtures");

function makeWorkspace() {
  if (hasNonAscii(scratchRoot.split(path.sep).join("/"))) {
    throw new Error(
      `agent-start-hint fixtures require an ASCII-only path; ${scratchRoot} contains non-ASCII characters`
    );
  }
  fs.mkdirSync(scratchRoot, { recursive: true });
  return fs.mkdtempSync(path.join(scratchRoot, "pi-fff-agent-start-"));
}

function writeNonAsciiFiles(cwd, count) {
  for (let index = 0; index < count; index += 1) {
    fs.writeFileSync(path.join(cwd, `日本語-${index}.txt`), "x");
  }
}

function agentStart(cwd) {
  return handlers["before_agent_start"]({ systemPrompt: "BASE" }, { cwd });
}

/** A new session invalidates the scan cache and clears the hint memory. */
function startSession(cwd) {
  return handlers["session_start"]({}, { cwd, ui: { notify: () => {} } });
}

const FULL_HINT = /\[pi-fff-non-ascii-guard\] This workspace has /;

test("the first agent start of a session appends the full hint", async () => {
  const cwd = makeWorkspace();
  writeNonAsciiFiles(cwd, 2);
  await startSession(cwd);

  const result = await agentStart(cwd);
  assert.match(result.systemPrompt, FULL_HINT);
  assert.match(
    result.systemPrompt,
    /This workspace has 2 non-ASCII path\(s\) \(2 file\(s\), 0 dir\(s\)\)/
  );
  assert.ok(result.systemPrompt.includes(formatBlockedFffTools()));
  assert.match(
    result.systemPrompt,
    /guarded until sanitize_filenames fixes renamable files\. Do not retry blocked fff searches\.$/
  );
});

test("a repeat agent start with the same count and category appends one line", async () => {
  const cwd = makeWorkspace();
  writeNonAsciiFiles(cwd, 2);
  await startSession(cwd);

  const first = await agentStart(cwd);
  const second = await agentStart(cwd);

  assert.equal(
    second.systemPrompt,
    "BASE\n\n[pi-fff-non-ascii-guard] Still blocked: 2 non-ASCII path(s); " +
      "sanitize_filenames fixes renamable files. Do not retry blocked fff searches."
  );
  assert.doesNotMatch(second.systemPrompt, FULL_HINT);
  assert.ok(!second.systemPrompt.includes(formatBlockedFffTools()));
  assert.ok(second.systemPrompt.length < first.systemPrompt.length);

  const third = await agentStart(cwd);
  assert.equal(third.systemPrompt, second.systemPrompt);
});

test("the one-line reminder keeps the clause of the blocking category", async () => {
  const cwd = makeWorkspace();
  fs.mkdirSync(path.join(cwd, "資料"));
  await startSession(cwd);

  await agentStart(cwd);
  const second = await agentStart(cwd);
  assert.match(second.systemPrompt, /Still blocked: 1 non-ASCII path\(s\); /);
  assert.match(second.systemPrompt, /renamed manually/);
  assert.doesNotMatch(second.systemPrompt, /sanitize_filenames fixes/);
});

test("a changed count restores the full hint", async () => {
  const cwd = makeWorkspace();
  writeNonAsciiFiles(cwd, 1);
  await startSession(cwd);

  assert.match((await agentStart(cwd)).systemPrompt, FULL_HINT);
  assert.match((await agentStart(cwd)).systemPrompt, /Still blocked: 1 /);

  writeNonAsciiFiles(cwd, 2);
  invalidateNonAsciiCache();
  const after = await agentStart(cwd);
  assert.match(
    after.systemPrompt,
    /This workspace has 2 non-ASCII path\(s\) \(2 file\(s\), 0 dir\(s\)\)/
  );
  assert.ok(after.systemPrompt.includes(formatBlockedFffTools()));
});

test("a changed blocking category restores the full hint", async () => {
  const cwd = makeWorkspace();
  writeNonAsciiFiles(cwd, 1);
  await startSession(cwd);

  assert.match((await agentStart(cwd)).systemPrompt, FULL_HINT);
  assert.match((await agentStart(cwd)).systemPrompt, /Still blocked: 1 /);

  // Same total count, different category: a directory instead of a file.
  fs.rmSync(path.join(cwd, "日本語-0.txt"));
  fs.mkdirSync(path.join(cwd, "資料"));
  invalidateNonAsciiCache();
  const after = await agentStart(cwd);
  assert.match(
    after.systemPrompt,
    /This workspace has 1 non-ASCII path\(s\) \(0 file\(s\), 1 dir\(s\)\)/
  );
  assert.match(after.systemPrompt, /renamed manually/);
});

test("session_start clears the memory so a new session gets the full hint", async () => {
  const cwd = makeWorkspace();
  writeNonAsciiFiles(cwd, 1);
  await startSession(cwd);

  assert.match((await agentStart(cwd)).systemPrompt, FULL_HINT);
  assert.match((await agentStart(cwd)).systemPrompt, /Still blocked: 1 /);

  await startSession(cwd);
  const after = await agentStart(cwd);
  assert.match(after.systemPrompt, FULL_HINT);
  assert.ok(after.systemPrompt.includes(formatBlockedFffTools()));
});

test("a clean scan clears the memory so a returning block gets the full hint", async () => {
  const cwd = makeWorkspace();
  writeNonAsciiFiles(cwd, 1);
  await startSession(cwd);

  assert.match((await agentStart(cwd)).systemPrompt, FULL_HINT);
  assert.match((await agentStart(cwd)).systemPrompt, /Still blocked: 1 /);

  fs.rmSync(path.join(cwd, "日本語-0.txt"));
  invalidateNonAsciiCache();
  assert.equal(await agentStart(cwd), undefined);

  writeNonAsciiFiles(cwd, 1);
  invalidateNonAsciiCache();
  assert.match((await agentStart(cwd)).systemPrompt, FULL_HINT);
});

test("a workspace without non-ASCII paths appends nothing", async () => {
  const cwd = makeWorkspace();
  fs.writeFileSync(path.join(cwd, "ascii.txt"), "x");
  await startSession(cwd);

  assert.equal(await agentStart(cwd), undefined);
  assert.equal(await agentStart(cwd), undefined);
});
