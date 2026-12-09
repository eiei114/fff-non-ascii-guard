import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(root, "..");

const { FFF_TOOL_NAMES, classifyFffToolGate } = await import(
  pathToFileURL(path.join(repoRoot, "lib", "constants.ts")).href
);

const pkg = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8"));
const roadmap = readFileSync(path.join(repoRoot, "ROADMAP.md"), "utf8");
const ci = readFileSync(path.join(repoRoot, ".github", "workflows", "ci.yml"), "utf8");

const workflowFiles = [ci];
const selectedActionRef = /uses:\s*actions\/(checkout|setup-node)@([^\s#]+)/g;

test("ROADMAP current package version matches package.json", () => {
  const expected = `Current package version: **${pkg.version}**`;
  assert.ok(roadmap.includes(expected), `ROADMAP missing "${expected}"`);
});

test("ROADMAP documents version:check CI gate as shipped", () => {
  assert.match(roadmap, /\| `version:check` CI gate \| ✅/);
  assert.match(ci, /npm run version:check/);
});

test("ROADMAP compliance checklist version matches package.json", () => {
  const expected = `Status as of **${pkg.version}**`;
  assert.ok(roadmap.includes(expected), `ROADMAP compliance checklist missing "${expected}"`);
});

test("ROADMAP documents GitHub Actions SHA pinning as shipped", () => {
  assert.match(roadmap, /\| GitHub Actions pinned to SHAs \| ✅/);
  assert.match(roadmap, /\| 03 \| Pin GitHub Actions to commit SHAs .*\| ✅ shipped \|/);
  for (const workflow of workflowFiles) {
    const refs = [...workflow.matchAll(selectedActionRef)];
    assert.ok(refs.length > 0, "workflow has no selected action references");
    for (const [, , ref] of refs) {
      assert.match(ref, /^[0-9a-f]{40}$/, `workflow uses mutable action ref: ${ref}`);
    }
  }
});

function parseGuardTableToolNames(text) {
  const lines = text.split("\n");
  const headerIndex = lines.findIndex((line) =>
    line.startsWith("| fff-core-backed tool |"),
  );
  assert.ok(
    headerIndex !== -1,
    'ROADMAP missing the "Guard feature priorities" tool table header',
  );
  const names = [];
  for (const line of lines.slice(headerIndex + 2)) {
    if (!line.startsWith("|")) break;
    const firstCell = line.split("|")[1].trim();
    const match = firstCell.match(/^`([^`]+)`$/);
    assert.ok(match, `ROADMAP tool table row has no backticked tool name: ${line}`);
    names.push(match[1]);
  }
  assert.ok(names.length > 0, "ROADMAP guard tool table has no tool rows");
  return names;
}

test("ROADMAP guard tool table matches FFF_TOOL_NAMES", () => {
  const tableNames = parseGuardTableToolNames(roadmap);
  const tableSet = new Set(tableNames);
  const missingFromTable = [...FFF_TOOL_NAMES].filter((name) => !tableSet.has(name));
  const extraInTable = tableNames.filter((name) => !FFF_TOOL_NAMES.has(name));
  assert.ok(
    missingFromTable.length === 0 && extraInTable.length === 0,
    "ROADMAP guard tool table drifted from FFF_TOOL_NAMES; " +
      `missing table rows for: [${missingFromTable.join(", ")}]; ` +
      `table rows absent from FFF_TOOL_NAMES: [${extraInTable.join(", ")}]. ` +
      "Update the ROADMAP table and FFF_TOOL_NAMES together.",
  );
});

test("ROADMAP guard tool table names hit the actual gate classification", () => {
  for (const name of parseGuardTableToolNames(roadmap)) {
    assert.equal(
      classifyFffToolGate(name),
      "known",
      `ROADMAP table tool ${name} does not classify as "known"`,
    );
  }
  const unknownFffName = "fff_unknown_drift_probe";
  assert.equal(FFF_TOOL_NAMES.has(unknownFffName), false);
  assert.equal(classifyFffToolGate(unknownFffName), "prefix");
});
