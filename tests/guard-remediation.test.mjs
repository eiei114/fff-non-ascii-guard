import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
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
const { invalidateNonAsciiCache } = await import(
  pathToFileURL(path.join(repoRoot, "lib", "scan-cache.ts")).href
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

/** @param {"files" | "dirs" | "root"} state */
function makeWorkspace(state) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-hint-"));
  if (state === "files") {
    fs.writeFileSync(path.join(tmp, "日本語.txt"), "x");
    return tmp;
  }
  if (state === "dirs") {
    fs.mkdirSync(path.join(tmp, "日本語"));
    return tmp;
  }
  const nonAsciiRoot = path.join(tmp, "日本語root");
  fs.mkdirSync(nonAsciiRoot);
  fs.writeFileSync(path.join(nonAsciiRoot, "ok.txt"), "x");
  return nonAsciiRoot;
}

test.beforeEach(() => {
  invalidateNonAsciiCache();
});

test("before_agent_start prompt keeps sanitize_filenames wording for file-only workspaces", async () => {
  const cwd = makeWorkspace("files");
  const handlers = loadHandlers();
  const result = await handlers["before_agent_start"](
    { systemPrompt: "BASE" },
    { cwd }
  );
  assert.match(
    result.systemPrompt,
    /guarded until sanitize_filenames fixes renamable files/
  );
  assert.match(result.systemPrompt, /Do not retry blocked fff searches/);
});

test("before_agent_start prompt names the manual directory step for directory-only workspaces", async () => {
  const cwd = makeWorkspace("dirs");
  const handlers = loadHandlers();
  const result = await handlers["before_agent_start"](
    { systemPrompt: "BASE" },
    { cwd }
  );
  assert.match(result.systemPrompt, /renamed manually/);
  assert.match(result.systemPrompt, /sanitize_filenames only renames files/);
  assert.doesNotMatch(
    result.systemPrompt,
    /guarded until sanitize_filenames fixes/
  );
  assert.match(result.systemPrompt, /Do not retry blocked fff searches/);
});

test("before_agent_start prompt says the checkout must move for a non-ASCII workspace root", async () => {
  const cwd = makeWorkspace("root");
  const handlers = loadHandlers();
  const result = await handlers["before_agent_start"](
    { systemPrompt: "BASE" },
    { cwd }
  );
  assert.match(result.systemPrompt, /checkout moves to an ASCII path/);
  assert.doesNotMatch(
    result.systemPrompt,
    /guarded until sanitize_filenames fixes/
  );
});

test("session_start notification matches the blocking state", async () => {
  const handlers = loadHandlers();
  const expectations = [
    ["files", /LLM: call sanitize_filenames to rename files\./, null],
    [
      "dirs",
      /rename them manually/,
      /LLM: call sanitize_filenames/,
    ],
    [
      "root",
      /move the checkout to an ASCII path/,
      /LLM: call sanitize_filenames/,
    ],
  ];
  for (const [state, expected, forbidden] of expectations) {
    invalidateNonAsciiCache();
    const cwd = makeWorkspace(state);
    const messages = [];
    await handlers["session_start"](
      {},
      {
        cwd,
        ui: {
          notify: (message, type) => messages.push({ message, type }),
        },
      }
    );
    assert.equal(messages.length, 1);
    assert.equal(messages[0].type, "warning");
    assert.match(messages[0].message, /non-ASCII path\(s\) detected/);
    assert.match(messages[0].message, expected);
    if (forbidden) assert.doesNotMatch(messages[0].message, forbidden);
  }
});

test("tool_call block reason matches the directory-only state", async () => {
  const cwd = makeWorkspace("dirs");
  const handlers = loadHandlers();
  const result = await handlers["tool_call"]({ toolName: "grep" }, { cwd });
  assert.equal(result.block, true);
  assert.match(result.reason, /rename directories manually/);
  assert.doesNotMatch(result.reason, /sanitize_filenames/);
});
