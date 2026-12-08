import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const { buildRenamePlan, formatRenamePlanReport, MAX_SUFFIX_ATTEMPTS } = await import(
  pathToFileURL(path.join(root, "..", "lib", "rename-plan.ts")).href
);
const { scanNonAsciiPaths } = await import(
  pathToFileURL(path.join(root, "..", "lib", "non-ascii-scan.ts")).href
);

function fileEntry(relativePath, dir, basename, ext) {
  return { relativePath, kind: "file", dir, basename, ext };
}

test("dry-run report shows stable source-to-destination path mapping", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-unique-"));
  try {
    fs.mkdirSync(path.join(tmp, "docs"), { recursive: true });
    const plan = buildRenamePlan(
      [fileEntry("docs/メモ.txt", "docs", "メモ", ".txt")],
      tmp
    );

    assert.deepEqual(plan.conflicts, []);
    assert.equal(plan.renames[0].oldPath, "docs/メモ.txt");
    assert.equal(plan.renames[0].newPath, "docs/non-ascii-file.txt");

    const report = formatRenamePlanReport(plan);
    assert.match(report, /docs\/メモ\.txt -> docs\/non-ascii-file\.txt/);
    assert.match(report, /No filesystem changes made\./);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("dry-run report flags slug collisions before apply mode", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-collision-"));
  try {
    fs.mkdirSync(path.join(tmp, "scripts"), { recursive: true });
    const plan = buildRenamePlan(
      [
        fileEntry(
          "scripts/SpreadsheetToJson_wrapあり・nullなし.gs",
          "scripts",
          "SpreadsheetToJson_wrapあり・nullなし",
          ".gs"
        ),
        fileEntry(
          "scripts/SpreadsheetToJson_wrapなし・nullあり.gs",
          "scripts",
          "SpreadsheetToJson_wrapなし・nullあり",
          ".gs"
        ),
      ],
      tmp
    );

    assert.equal(plan.conflicts.length, 1);
    assert.equal(plan.conflicts[0].type, "slug_collision");
    assert.equal(
      plan.conflicts[0].targetPath,
      "scripts/spreadsheettojson_wrap-null.gs"
    );

    const report = formatRenamePlanReport(plan);
    assert.match(report, /\[slug collision\]/);
    assert.match(report, /scripts\/spreadsheettojson_wrap-null-2\.gs/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

function assertWindowsCaseCollision(extensions) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-case-collision-"));
  try {
    const entries = extensions.map((ext, i) => {
      const basename = ["メモ", "ノート", "記録"][i];
      return fileEntry(basename + ext, ".", basename, ext);
    });

    const windows = buildRenamePlan(entries, tmp, "win32");
    const sources = windows.renames.map((r) => r.oldPath);
    const targets = windows.renames.map((r) => r.newPath);
    const expected = sources.map((source, i) =>
      `non-ascii-file${i === 0 ? "" : `-${i + 1}`}${path.extname(source)}`
    );
    assert.equal(sources.length, entries.length);
    assert.deepEqual(targets, expected);
    assert.deepEqual(windows.conflicts, [
      { type: "slug_collision", targetPath: expected[0], sourcePaths: sources },
    ]);
    assert.ok(formatRenamePlanReport(windows).includes(
      `[slug collision] ${expected[0]} <- ${sources.join(", ")}; planned: ${expected.join(", ")}`
    ));

    const nonWindows = buildRenamePlan(entries, tmp, "linux");
    assert.deepEqual(nonWindows.conflicts, []);
    assert.deepEqual(nonWindows.renames.map((r) => r.newPath),
      sources.map((source) => `non-ascii-file${path.extname(source)}`));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test("only Windows groups planned targets that differ by ASCII extension case", () => {
  assertWindowsCaseCollision([".md", ".MD", ".Md"]);
});

test("non-ASCII sigma extensions slug to one ASCII extension and get suffixes", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-sigma-ext-"));
  try {
    const entries = [
      fileEntry("メモ.σ", ".", "メモ", ".σ"),
      fileEntry("ノート.Σ", ".", "ノート", ".Σ"),
    ];
    for (const platform of ["win32", "linux"]) {
      const plan = buildRenamePlan(entries, tmp, platform);
      assert.deepEqual(plan.renames.map((r) => r.newPath), [
        "non-ascii-file.non-ascii-file",
        "non-ascii-file-2.non-ascii-file",
      ]);
      assert.deepEqual(plan.conflicts, [
        {
          type: "slug_collision",
          targetPath: "non-ascii-file.non-ascii-file",
          sourcePaths: ["ノート.Σ", "メモ.σ"],
        },
      ]);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("NFKD-decomposable extensions slug to ASCII before comparison", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-case-expansion-"));
  try {
    const entries = [
      fileEntry("メモ.İ", ".", "メモ", ".İ"),
      fileEntry("ノート.i\u0307", ".", "ノート", ".i\u0307"),
    ];
    for (const platform of ["win32", "linux"]) {
      const plan = buildRenamePlan(entries, tmp, platform);
      assert.deepEqual(plan.renames.map((r) => r.newPath), [
        "non-ascii-file.i",
        "non-ascii-file-2.i",
      ]);
      assert.deepEqual(plan.conflicts, [
        {
          type: "slug_collision",
          targetPath: "non-ascii-file.i",
          sourcePaths: ["ノート.i\u0307", "メモ.İ"],
        },
      ]);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("dry-run report flags already-existing destinations before apply mode", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-existing-"));
  try {
    fs.mkdirSync(path.join(tmp, "docs"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "docs", "non-ascii-file.txt"), "keep");

    const plan = buildRenamePlan(
      [fileEntry("docs/メモ.txt", "docs", "メモ", ".txt")],
      tmp
    );

    assert.equal(plan.existingDestinations.length, 1);
    assert.equal(plan.conflicts.length, 1);
    assert.equal(plan.conflicts[0].type, "existing_destination");
    assert.equal(plan.conflicts[0].targetPath, "docs/non-ascii-file.txt");
    assert.equal(plan.renames[0].newPath, "docs/non-ascii-file-2.txt");

    const report = formatRenamePlanReport(plan);
    assert.match(report, /\[existing destination\] docs\/non-ascii-file\.txt already exists/);
    assert.match(report, /planned: docs\/non-ascii-file-2\.txt/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("reserved Windows device targets get a safe numeric suffix and keep extensions", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-device-names-"));
  try {
    const reservedNames = [
      ["cön", "con"],
      ["prñ", "prn"],
      ["aüx", "aux"],
      ["nül", "nul"],
      ...Array.from({ length: 9 }, (_, i) => [`cöm${i + 1}`, `com${i + 1}`]),
      ...Array.from({ length: 9 }, (_, i) => [`lpť${i + 1}`, `lpt${i + 1}`]),
    ];
    const nearMatches = [
      ["cöm0", "com0"],
      ["lpť0", "lpt0"],
      ["ordinary-namé", "ordinary-name"],
    ];
    const entries = [...reservedNames, ...nearMatches].map(([source]) =>
      fileEntry(`${source}.txt`, ".", source, ".txt")
    );

    const plan = buildRenamePlan(entries, tmp);
    const plannedBySource = new Map(plan.renames.map((rename) => [rename.oldPath, rename.newPath]));

    assert.deepEqual(plan.existingDestinations, []);
    for (const [source, target] of reservedNames) {
      assert.equal(plannedBySource.get(`${source}.txt`), `${target}-2.txt`);
    }
    for (const [source, target] of nearMatches) {
      assert.equal(plannedBySource.get(`${source}.txt`), `${target}.txt`);
    }

    const report = formatRenamePlanReport(plan);
    assert.match(report, /cön\.txt -> con-2\.txt/);
    assert.match(report, /cöm9\.txt -> com9-2\.txt/);
    assert.match(report, /lpť9\.txt -> lpt9-2\.txt/);
    assert.match(report, /cöm0\.txt -> com0\.txt/);
    assert.match(report, /ordinary-namé\.txt -> ordinary-name\.txt/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("reserved Windows device targets with multiple dots suffix before the first dot", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-device-multidot-"));
  try {
    fs.writeFileSync(path.join(tmp, "cön.backup.txt"), "source");

    const entries = scanNonAsciiPaths(tmp);
    const plan = buildRenamePlan(entries, tmp);
    const report = formatRenamePlanReport(plan);

    assert.equal(plan.renames.length, 1);
    assert.equal(plan.renames[0].oldPath, "cön.backup.txt");
    assert.equal(plan.renames[0].newPath, "con-2.backup.txt");
    assert.match(report, /cön\.backup\.txt -> con-2\.backup\.txt/);
    assert.deepEqual(fs.readdirSync(tmp), ["cön.backup.txt"]);
    assert.deepEqual(plan.existingDestinations, []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("non-ASCII extension is slugged with a leading dot and clears the scan", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-non-ascii-ext-"));
  try {
    fs.writeFileSync(path.join(tmp, "設定.メモ"), "note");

    const plan = buildRenamePlan(scanNonAsciiPaths(tmp), tmp);
    assert.equal(plan.renames.length, 1);
    assert.equal(plan.renames[0].oldPath, "設定.メモ");
    assert.equal(plan.renames[0].newPath, "non-ascii-file.non-ascii-file");
    assert.match(plan.renames[0].newPath, /^[\x20-\x7E]+$/);

    fs.renameSync(
      path.join(tmp, plan.renames[0].oldPath),
      path.join(tmp, plan.renames[0].newPath)
    );
    assert.deepEqual(scanNonAsciiPaths(tmp), []);
    assert.deepEqual(buildRenamePlan(scanNonAsciiPaths(tmp), tmp).renames, []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("slugged extensions keep interior periods, ASCII extensions and extensionless names", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-ext-shapes-"));
  try {
    const plan = buildRenamePlan([
      fileEntry("メモ.tar.gz", ".", "メモ.tar", ".gz"),
      fileEntry("メモ.tar.メモ", ".", "メモ.tar", ".メモ"),
      fileEntry("メモ.txt", ".", "メモ", ".txt"),
      fileEntry("設定", ".", "設定", ""),
      fileEntry(".café", ".", ".café", ""),
    ], tmp);

    assert.deepEqual(plan.conflicts, []);
    assert.deepEqual(
      Object.fromEntries(plan.renames.map((r) => [r.oldPath, r.newPath])),
      {
        "メモ.tar.gz": ".tar.gz",
        "メモ.tar.メモ": ".tar.non-ascii-file",
        "メモ.txt": "non-ascii-file.txt",
        "設定": "non-ascii-file",
        ".café": ".cafe",
      }
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("an exhausted suffix range fails with the shared bound and the sharing source count", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-suffix-exhausted-"));
  try {
    const entries = ["メモ.txt", "ノート.txt"].map((name) =>
      fileEntry(name, ".", path.basename(name, ".txt"), ".txt")
    );
    let probes = 0;
    const everyTargetOccupied = () => {
      probes += 1;
      return true;
    };

    assert.throws(
      () => buildRenamePlan(entries, tmp, process.platform, everyTargetOccupied),
      (error) => {
        assert.ok(error instanceof Error);
        const highestSuffix = MAX_SUFFIX_ATTEMPTS + 1;
        assert.match(
          error.message,
          /^Could not disambiguate target path: non-ascii-file\.txt\. Tried suffixes -2 through /
        );
        assert.ok(
          error.message.includes(`Tried suffixes -2 through -${highestSuffix} `),
          `error should name the highest suffix tried (-${highestSuffix}): ${error.message}`
        );
        assert.ok(
          error.message.includes(`(${MAX_SUFFIX_ATTEMPTS} attempts)`),
          `error should name how many suffixes were tried: ${error.message}`
        );
        assert.match(error.message, /for 2 source file\(s\) that share this slug target/);
        return true;
      }
    );

    // One probe for the slug target itself, then one per suffix and no more.
    assert.equal(probes, MAX_SUFFIX_ATTEMPTS + 1);
    // The plan builder throws before returning, so the workspace stays untouched.
    assert.deepEqual(fs.readdirSync(tmp), []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("a several-hundred-entry same-slug batch plans unique ordered ASCII targets", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fff-guard-large-batch-"));
  try {
    const count = 300;
    // Every stem is fully non-ASCII, so all 300 files share one slug target.
    const entries = Array.from({ length: count }, (_, index) => {
      const basename = `ノート${String.fromCharCode(0x4e00 + index)}`;
      return fileEntry(`${basename}.txt`, ".", basename, ".txt");
    });

    const plan = buildRenamePlan(entries, tmp, process.platform, () => false);

    const targets = plan.renames.map((rename) => rename.newPath);
    const expected = Array.from({ length: count }, (_, index) =>
      `non-ascii-file${index === 0 ? "" : `-${index + 1}`}.txt`
    );
    assert.equal(targets.length, count);
    assert.deepEqual(targets, expected);
    assert.equal(new Set(targets).size, count);
    assert.equal(new Set(plan.renames.map((rename) => rename.oldPath)).size, count);
    for (const target of targets) {
      assert.match(target, /^[\x20-\x7E]+$/);
    }

    assert.deepEqual(plan.existingDestinations, []);
    assert.equal(plan.conflicts.length, 1);
    assert.equal(plan.conflicts[0].type, "slug_collision");
    assert.equal(plan.conflicts[0].targetPath, "non-ascii-file.txt");
    assert.equal(plan.conflicts[0].sourcePaths.length, count);

    const report = formatRenamePlanReport(plan);
    assert.ok(
      report.includes(
        `[slug collision] non-ascii-file.txt <- ${plan.conflicts[0].sourcePaths.join(", ")}`
      ),
      "the dry-run report should still list every colliding source"
    );
    assert.ok(report.includes(`non-ascii-file-${count}.txt`));
    assert.match(report, /No filesystem changes made\./);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
