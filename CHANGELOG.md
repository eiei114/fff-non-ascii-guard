# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## Unreleased

## [0.2.3] - 2026-12-09

### Fixed

- `session_start` no longer scans the workspace when the resolved working
  directory is a filesystem root (`/` on POSIX, `C:\` or a UNC share root on
  Windows). A root is never a checkout, so the walk could not produce an
  actionable warning — no rename clears a non-ASCII root path either — while
  the Pi host waits for it synchronously before it can answer any request: an
  ACP client that started a session with `/` as its `session/new` cwd never
  got a response and its model refresh failed (#71). The startup warning is
  skipped in that workspace as well. Only the startup path changes: gated fff
  tool calls still scan and still block at a filesystem root, the
  `before_agent_start` hint is unchanged, and `list_non_ascii_paths` and
  `sanitize_filenames` still scan on demand. The check is exported as
  `isFilesystemRoot(target, platform?)` from `lib/non-ascii-scan.ts`, with
  win32 case folding and trailing-separator handling.

## [0.2.2] - 2026-12-09

### Fixed

- `sanitize_filenames` now bounds its numeric suffix search with one module
  constant (`MAX_SUFFIX_ATTEMPTS` in `lib/rename-plan.ts`) instead of a bare
  loop literal, and exhaustion fails with an actionable error instead of
  `Could not disambiguate target path: <basePath>`. A directory of files whose
  stems all reduce to the same ASCII slug is the realistic case: the plan now
  names the slug target, the highest suffix tried, how many suffixes were
  tried and how many source files share that target, so the fix is obvious
  (rename or move some of those files, then retry). The error is still a plain
  `Error` raised before any rename is planned, so apply never runs on a
  partial plan. The collision preview, reserved Windows device names and
  existing-destination handling are unchanged.

## [0.2.1] - 2026-12-08

### Changed

- The `before_agent_start` system-prompt hint is now progressive inside one
  session, so a workspace that stays blocked in the same way no longer pays
  for the identical paragraph on every agent start. The first start with a
  non-empty scan keeps the full hint (path counts, the guarded fff tool list,
  and what has to happen before the gate clears); a later start with the same
  blocking category (non-ASCII workspace root, directories only, or renamable
  files) and the same total count appends one line instead:
  `[pi-fff-non-ascii-guard] Still blocked: N non-ASCII path(s); <clause>. Do not retry blocked fff searches.`
  A changed count or category restores the full hint, `session_start` resets
  the memory, and a clean scan clears it, so a new session — or a block that
  returns after a fix — always starts with the full text. The gate, the
  startup notification, the tool descriptions and every block reason text are
  unchanged.

## [0.2.0] - 2026-12-07

### Added

- `sanitize_filenames` now records every successful rename in a package-owned
  mapping file, `<Pi agent config dir>/fff-non-ascii-guard/renames.json`
  (default `~/.pi/agent/fff-non-ascii-guard/renames.json`), so original
  filenames — including fully Japanese names that all slug to the
  `non-ascii-file` fallback — stay recoverable. Each entry stores the absolute
  `oldPath`, `newPath` and an ISO `renamedAt`, appended newest last and capped
  at the 1000 most recent entries (`lib/rename-log.ts`). Dry runs write
  nothing, failed renames record nothing, and a mapping write failure is
  reported in the result text and `details.renameLog` instead of failing the
  applied renames. The apply result text names the mapping file, and
  `list_non_ascii_paths` exposes the recorded mappings in
  `details.renameLog` with its user-facing text unchanged.

## [0.1.29] - 2026-12-05

### Fixed

- fff block reasons, the startup notification and the `before_agent_start`
  prompt now build their remediation hint from the blocking entries instead of
  always pointing at `sanitize_filenames`. When only non-ASCII directories
  remain, the text names the manual directory rename and notes the gate
  re-scans within `SCAN_CACHE_TTL_MS`; when the workspace root path itself is
  non-ASCII, it says the checkout must move to an ASCII path because no
  in-repo rename can clear the block. Workspaces with renamable files keep the
  existing `sanitize_filenames(dryRun=true)` hint, and collapsed repeat block
  lines stay a single short line.

## [0.1.28] - 2026-12-05

### Fixed

- `scanNonAsciiPaths` now records symlinks (and other non-directory, non-regular
  entries) whose own name contains non-ASCII characters. Previously
  `Dirent.isFile()` skipped them, so a symlink like `リンク.txt` left the fff
  gate reporting the workspace clear while a non-ASCII path still existed.
  Links are never followed: a symlink to a non-ASCII directory is reported but
  not walked, and an ASCII-named link to a non-ASCII target stays unreported.
  Non-regular entries are reported as directory-like (`kind: "directory"`) and
  only when their own name is non-ASCII, so `sanitize_filenames` leaves them to
  the existing manual-rename path instead of proposing a rename that would
  replace the link.

## [0.1.27] - 2026-12-04

### Changed

- README badges now carry the trust signals the sibling Pi packages show: a
  `Publish` workflow badge and an npm `Trusted Publishing` badge that links to
  the `## Release` section, next to the existing CI, npm version, npm
  downloads, License and Pi Package badges. The opening sentence became the
  one-line pitch (`> ...`) under the badges, so npm and GitHub render the same
  summary.
- Dropped the `## Real incidents` section, its dated crash notes and the raw
  internal vault paths. The `fff-core` byte-boundary panic that motivates the
  extension stays documented in `## Problem`; `## Usage summary`,
  `## Package contents` and `## Release` are unchanged.

## [0.1.26] - 2026-12-04

### Added

- `lib/scan-cache.ts` now measures every real scan with a monotonic clock
  (`performance.now()`, not the injectable TTL `now`) and counts cache hits
  and misses since the last `invalidateNonAsciiCache()`. The new read-only
  `readScanCacheStats()` exposes `lastScanMs`, `lastScanAt`, `scanCount`,
  `cacheHits` and `cacheMisses` so callers never reach the mutable module
  state. The diagnostics are single-process only: nothing is written to disk
  and no settings key was added.
- `list_non_ascii_paths` reports those fields in `details` on both the empty
  and the non-empty branch, so a maintainer can read the real startup scan
  cost and cache hit rate from a tool call instead of guessing whether
  `SCAN_CACHE_TTL_MS` or `EXCLUDE_DIRS` need attention. `count`, `files`,
  `dirs` and `entries` keep their meaning, the tool text output is unchanged,
  and gate behaviour (`notify`, the `before_agent_start` prompt, block
  reasons, TTL handling and the block-warning collapse) is untouched.

## [0.1.25] - 2026-12-04

### Fixed

- `sanitize_filenames` now slugs non-ASCII extensions as well as stems, keeping
  the leading dot, so a file like `設定.メモ` renames to a fully ASCII target in
  one run and the fff gate clears. Previously the non-ASCII extension stayed in
  place, the file remained flagged, and every re-run added another numeric
  suffix. ASCII extensions (case included), interior periods, extensionless
  names and dotfiles keep their existing behaviour.

## [0.1.24] - 2026-11-21

### Fixed

- The non-ASCII scan cache now expires after `SCAN_CACHE_TTL_MS` (5 s), so a
  manual rename, or a non-ASCII file created mid-session, is picked up by the
  fff tool gate without restarting the session or calling `list_non_ascii_paths`
  first. `invalidateNonAsciiCache()` and a `cwd` change still force an
  immediate re-scan. When a refresh finds the workspace clean, the block-warning
  dedupe state is reset, so a path set that returns later gets the detailed
  warning again instead of the compact "still block" line; repeats for an
  unchanged set still stay compact.

## [0.1.23] - 2026-11-16

### Changed

- Transliterate accented Latin letters in ASCII slugs (NFKD plus combining-mark
  removal) so `Café résumé.md` becomes `cafe-resume.md` instead of `caf-r-sum.md`,
  and NFC/NFD spellings of the same name produce the same slug. Pure CJK names
  still fall back to `non-ascii-file`.

### Fixed

- Sanitise Windows-reserved characters produced by NFKD compatibility
  decompositions before building the slug. Characters such as U+2100 (℀ →
  `a/c`) and U+2047 (⁇ → `??`) previously became relative paths or invalid
  filenames; they now map to `-` and collapse like other unsafe characters.
- Trim trailing periods left by NFKD compatibility decompositions (for example
  U+2026 `…` → `...`). Extensionless names such as `report…` now slug to
  `report` instead of `report...`, which Windows shells cannot reference;
  interior periods used by file extensions are preserved.

## [0.1.22] - 2026-11-03

### Changed

- Upgrade the development/test Pi SDK pins from 1.2.0 to 1.5.0 and verify the
  extension against the actual Pi 1.5.0 host. Pi 1.5.0 validates tool arguments
  with `@earendil-works/pi-schema`, but both tool schemas here stay inside
  JSON Schema, so no code change is required.

## [0.1.21] - 2026-11-02

### Changed

- Refresh the README dry-run example to match the current rename report.

## [0.1.20] - 2026-10-22

### Changed

- Skip absolute-path construction for files that the scan does not report.

## [0.1.19] - 2026-10-20

### Added

- Restore the release path with three independent authorization barriers: a
  dispatch-only trigger, the protected `release` environment restricted to
  `main`, and a required `release_authorized` input. The environment is the
  boundary that a branch-editable `github.ref` condition cannot provide.

### Changed

- `tests/release-hold.test.mjs` now enforces this protected shape instead of
  asserting that the release workflows are absent. Removing any one barrier
  fails the test.

## [0.1.18] - 2026-10-16

### Changed

- Disable release and npm publication workflows until a trusted, protected authorization boundary is established.

## [0.1.17] - 2026-10-16

### Changed

- Pin Pi SDK 1.2.0 for development and verify the extension against the real Pi host.

## [0.1.16] - 2026-10-15

### Changed

- Correct the README package contents example to match the npm tarball.

## [0.1.15] - 2026-10-12

### Changed

- Pin Pi SDK 1.1.0 for development and verify the extension against the real Pi host.
- Require an explicit main-branch release dispatch so merges cannot tag or publish automatically.

## [0.1.14] - 2026-09-30

### Changed

- Update `@earendil-works/pi-*` dependencies to `0.99.1`.

## [0.1.13] - 2026-09-22

### Added

- Hardened the fff tool gate with a conservative guard for unknown `fff_*` tool names while non-ASCII paths remain.
- Added classification and warning coverage for known, prefix-guarded, and unrelated tools.


## [0.1.12] - 2026-08-04

### Changed

- Bump package version for the Discord release webhook verification.

## [0.1.11] - 2026-07-20

### Changed

- Add Buy Me a Coffee sponsor button to README and native GitHub funding link via `.github/FUNDING.yml`.

## [0.1.10] - 2026-07-07

### Changed

- **fff tool block warnings** collapse after the first detailed emission for an unchanged non-ASCII path set; detailed output shows at most 2 example paths plus `... and N more`.
- Repeated blocks for the same path set emit a one-line summary while keeping `list_non_ascii_paths` / `sanitize_filenames(dryRun=true)` remediation guidance visible.

## [0.1.8] - 2026-06-28

### Added

- `sanitize_filenames` dry-run output now reports stable source-path → destination-path mappings.
- Dry-run conflict preview now flags slug collisions and already-existing first-choice destinations before apply mode.
- Tests cover unique rename previews, slug collision previews, and existing-destination previews.

### Changed

- README now explains how to interpret dry-run conflict previews and the current auto-suffix behavior.

## [0.1.7] - 2026-06-25

### Added

- **`ROADMAP.md`** at the repository root: maintenance direction (`oss-maintenance-roadmap-direction-v1`), Month 1–3 phased goals, fff tool-gate coverage priorities, edge-case testing strategy, performance roadmap, candidate maintenance seeds, and a `pi-extension-template` compliance checklist.
- **README** now links to `ROADMAP.md` (intro + Release section).
- `ROADMAP.md` is included in the npm package `files`.

## [0.1.6] - 2026-06-08

### Added

- **`typecheck` script** (`tsc --noEmit`) and CI wiring via `npm run check`.
- **`SECURITY.md`** with vulnerability reporting instructions.

## [0.1.5] - 2026-06-04

### Fixed

- **fff tool gate** now also blocks `grep`. Non-ASCII paths could still panic `fff-core` via content search while only `find_files` / `fff_multi_grep` were gated.

### Changed

- Blocked-tool lists in notifications and prompts are built from `FFF_TOOL_NAMES` via `formatBlockedFffTools()`.

## [0.1.4] - 2026-06-03

### Added

- **fff tool gate**: blocks `find_files` and `fff_multi_grep` while non-ASCII paths exist (prevents fff-core panic instead of only warning).
- **`list_non_ascii_paths` tool**: inspect files and directories with non-ASCII path segments.
- **Full-path scan**: flags paths when any directory segment is non-ASCII, not only the filename.
- **`before_agent_start` hint**: tells the model that fff search tools are blocked until paths are fixed.
- **lib/** modules and smoke tests for scan, slug, and collision detection.

### Changed

- Session warning now states that fff tools are blocked until sanitize completes.
- `sanitize_filenames` only renames files; non-ASCII directories are listed for manual rename.
- Slug collisions get automatic `-2`, `-3`, … suffixes instead of aborting the rename batch.

### Fixed

- Detect non-ASCII segments in the workspace root (`cwd`), not only in `path.relative()` results.
- `sanitize_filenames` skips ASCII-basename files that only sit under non-ASCII directories.
- Rename planner avoids targets that already exist on disk (prevents accidental overwrites).

## [0.1.3] - 2026-06-02

### Fixed

- Added an explicit auto-release to publish workflow handoff so npm publishing runs after a version bump is merged to `main`.
- Bumped package metadata to publish a fresh npm version after the previously tagged `0.1.2` release did not reach npm.

## [0.1.2] - 2026-06-02

### Changed

- Restructured README to match the Pi OSS minimal-docs policy: added badges, Features, Quick start, Usage summary, Package contents, Development, Release, Security, Links, and License sections.
- Preserved all pi-fff-non-ascii-guard-specific content (real incident, tool documentation).

### Added

- CI workflow (`ci.yml`) for package validation on push and PR.
- CHANGELOG.md.
