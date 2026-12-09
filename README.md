# pi-fff-non-ascii-guard

[![Join dotfield.xyz on Discord](https://img.shields.io/badge/Join%20dotfield.xyz%20on%20Discord-5865F2?logo=discord&logoColor=white)](https://discord.gg/4945dXZVW5)

[![CI](https://github.com/eiei114/pi-fff-non-ascii-guard/actions/workflows/ci.yml/badge.svg)](https://github.com/eiei114/pi-fff-non-ascii-guard/actions/workflows/ci.yml)
[![Publish](https://github.com/eiei114/pi-fff-non-ascii-guard/actions/workflows/publish.yml/badge.svg)](https://github.com/eiei114/pi-fff-non-ascii-guard/actions/workflows/publish.yml)
[![npm version](https://img.shields.io/npm/v/pi-fff-non-ascii-guard)](https://www.npmjs.com/package/pi-fff-non-ascii-guard)
[![npm downloads](https://img.shields.io/npm/dw/pi-fff-non-ascii-guard)](https://www.npmjs.com/package/pi-fff-non-ascii-guard)
[![License: MIT](https://img.shields.io/github/license/eiei114/pi-fff-non-ascii-guard)](https://github.com/eiei114/pi-fff-non-ascii-guard/blob/main/LICENSE)
![Pi Package](https://img.shields.io/badge/Pi-Package-blue)
[![Trusted Publishing](https://img.shields.io/badge/npm-Trusted%20Publishing-blue.svg)](#release)
<a href="https://buymeacoffee.com/ekawano114m"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me A Coffee" width="217" height="60"></a>

> Pi extension that prevents `fff-core` panics caused by non-ASCII filenames.

See the [Roadmap](ROADMAP.md) for the maintenance direction and planned work.

## What this is

A Pi extension that detects and renames non-ASCII filenames before `fff-core` can panic on UTF-8 byte boundaries. It scans your workspace on session start, warns about problematic filenames, and provides a tool to safely rename them to ASCII slugs.

## Problem

`fff-core` can panic when it slices UTF-8 paths at byte offsets that are not character boundaries — for example, paths containing Japanese characters:

```text
thread '<unnamed>' panicked at crates\fff-core\src\constraints.rs:73:13:
byte index 65 is not a char boundary
```

This extension prevents the known crash by keeping scanned filenames ASCII-safe.

## Features

- **Session-start scan** — automatically detects non-ASCII paths when a Pi session begins; the result is cached for a short window (5 s), so a manual rename is noticed without restarting the session. The scan is skipped when the working directory is a filesystem root (`/`, `C:\`), which is never a checkout
- **fff tool gate** — blocks known tools (`grep`, `find_files`, and `fff_multi_grep`) and conservatively guards unknown `fff_*` tools while non-ASCII paths remain (prevents fff-core panic)
- **Warning notification** — alerts the LLM when problematic paths are found
- **`list_non_ascii_paths` tool** — list files and directories with non-ASCII path segments
- **`sanitize_filenames` tool** — preview or execute safe ASCII slug renames for files
- **Smart exclusions** — skips `.git`, `.obsidian`, `.pi`, `.claude`, `.scratch`, and `node_modules`
- **Collision disambiguation** — when two files slug to the same name, appends `-2`, `-3`, … and continues

## Install

For the published npm package (recommended):

```bash
pi install npm:pi-fff-non-ascii-guard
```

For project-local install:

```bash
pi install -l npm:pi-fff-non-ascii-guard
```

To install the latest source from GitHub instead:

```bash
pi install git:github.com/eiei114/pi-fff-non-ascii-guard
```

## Quick start

1. Install the extension (see [Install](#install)).
2. Start a Pi session in a workspace that may contain non-ASCII filenames.
3. If non-ASCII filenames are detected, Pi shows a warning with the file list.
4. Ask the LLM to call `sanitize_filenames` with `dryRun: true`. Look for **Directory paths to rename manually** below the file plan, or a standalone manual-rename list if there are no renamable files.
5. If there is a file plan, call `sanitize_filenames` with `dryRun: false` to apply it. This renames files only; non-ASCII directories and symlinks still block fff and must be renamed to ASCII names manually, even if the directories are empty.
6. Call `list_non_ascii_paths` to rescan. When it reports `No non-ASCII paths found. All clear!`, known fff tools and unknown `fff_*` tools can be used again.

While non-ASCII paths exist, Pi blocks known fff search tools and unknown `fff_*` tools, returning a fix hint instead of crashing. The prefix guard is intentionally conservative so newly added fff tools cannot bypass the protection.

The system-prompt hint is progressive: the first agent start of a session appends the full paragraph (path counts, the guarded tool list, and what has to happen before the gate clears), and every later start appends only a one-line `Still blocked: N non-ASCII path(s); …` reminder while the count and the blocking category stay the same. A changed count or category, a clean scan, or a new session brings the full hint back.

The scan result is cached for 5 seconds, so after a manual directory rename the gate re-scans and unblocks within that window — no session restart needed.

The session-start scan is skipped entirely when the resolved working directory is a filesystem root (`/` on POSIX, `C:\` or a UNC share root on Windows): a root is never a checkout, so the walk cannot produce an actionable warning, and Pi waits for it synchronously before it can answer any request — an ACP client that starts a session with `/` as its working directory would otherwise stall ([issue #71](https://github.com/eiei114/pi-fff-non-ascii-guard/issues/71)). No warning is shown for such a session. This changes the startup path only: gated fff tool calls still scan and still block in a root workspace, the `before_agent_start` hint is unchanged, and `list_non_ascii_paths` / `sanitize_filenames` still scan when you call them.

## Usage summary

### `list_non_ascii_paths` tool

Scans for files and directories whose paths contain non-ASCII characters. No parameters. It runs a fresh scan, so use it after applying file renames and manually renaming directories to check for remaining paths. Long results show a count and a truncated list.

The tool's `details` also carry scan-cost diagnostics read from the gate's cache before that scan: `lastScanMs` (monotonic duration of the last real scan), `lastScanAt`, `scanCount`, and `cacheHits` / `cacheMisses` for the window since the last cache invalidation. They are single-process and in-memory only, so they let you judge whether the 5-second cache or the excluded directories need attention without adding tokens to any notification, prompt or block reason.

### `sanitize_filenames` tool

| Parameter | Type    | Default | Description                     |
|-----------|---------|---------|---------------------------------|
| `dryRun`  | boolean | `true`  | Preview renames without executing |

**Preview renames:**

```json
{ "dryRun": true }
```

Dry-run output is a stable report of each relative source path and its proposed destination path:

```text
Dry run -- 2 file(s) to rename:
  scripts/SpreadsheetToJson_wrapあり・nullなし.gs -> scripts/spreadsheettojson_wrap-null.gs
  scripts/SpreadsheetToJson_wrapなし・nullあり.gs -> scripts/spreadsheettojson_wrap-null-2.gs

No filesystem changes made.

Conflict preview (auto-suffixed -2, -3, ... when needed):
  [slug collision] scripts/spreadsheettojson_wrap-null.gs <- scripts/SpreadsheetToJson_wrapあり・nullなし.gs, scripts/SpreadsheetToJson_wrapなし・nullあり.gs; planned: scripts/spreadsheettojson_wrap-null.gs, scripts/spreadsheettojson_wrap-null-2.gs

Call with dryRun: false to execute.
```

If the scan also finds non-ASCII directories, the preview appends a **Directory paths to rename manually** section below the file plan, for example:

```text
Directory paths to rename manually (1):
  - 資料 (directory)
Applying this file plan will not clear directory-related blocks.
```

If there are no renamable files but directories remain, the tool reports `No renamable non-ASCII files.` and lists directory paths to rename manually instead of showing a file plan.

Symlinks and other non-regular entries with non-ASCII names are reported in that same manual section: links are never followed, so a rename would replace the link rather than the file it points at. Rename them yourself with `mv`/`git mv`, which keeps the link, and expect an ASCII-named link to a non-ASCII target to stay unreported.

If two files would collide after slug conversion, or if the first-choice destination already exists on disk, the conflict preview flags the risk before you run apply mode. The current behavior is to auto-suffix planned destinations (`-2`, `-3`, …) so the batch can proceed without manual renaming. Future collision-policy work may tune those suffix rules; for now, treat the preview as the source of truth and manually rename files first if the proposed suffixes are not what you want.

The suffix search is bounded by one module constant (`MAX_SUFFIX_ATTEMPTS` in `lib/rename-plan.ts`). If that whole range is already taken — a directory of files whose stems all reduce to the same slug is the realistic case — planning fails before any rename, with an error that names the slug target, the highest suffix tried, how many suffixes were tried and how many source files share the target. Rename or move some of those files and retry; nothing is applied from a failed plan.

**Execute file renames (if there is a file plan):**

```json
{ "dryRun": false }
```

Apply mode reports completed file renames and any errors. Even if all file renames succeed, fff stays blocked while non-ASCII directories remain. In the example, rename `資料` to an ASCII name such as `docs` manually (choose a name that isn't already in use), then call `list_non_ascii_paths` to verify that no non-ASCII paths remain. If only directories were listed in the preview, skip apply and go straight to the manual renames and verification.

**Recovering original names:** every successful rename is recorded in a package-owned mapping file, `<Pi agent config dir>/fff-non-ascii-guard/renames.json` (by default `~/.pi/agent/fff-non-ascii-guard/renames.json`; the Pi SDK's agent-dir setting, e.g. `--agent-dir` / `PI_CODING_AGENT_DIR`, moves it with the rest of the agent config). Each entry stores the absolute `oldPath`, `newPath` and an ISO `renamedAt` timestamp, appended newest last and capped at the 1000 most recent entries. The mapping file is never written inside your documents; dry runs write nothing, failed renames record nothing, and a failure to write the mapping is reported in the tool result instead of failing the rename. The apply result text names the mapping file and its `details.renameLog` carries the entries; `list_non_ascii_paths` also exposes the recorded mappings in `details.renameLog` (its user-facing text is unchanged). This matters most for fully Japanese names, which all slug to the `non-ascii-file` fallback: the mapping file is where you can look up what each renamed file used to be called.

Slugs are built by lowercasing the basename, collapsing separator runs into `-`, and dropping non-ASCII characters. Accented Latin letters are transliterated first (`Café résumé.md` → `cafe-resume.md`), and NFC/NFD spellings of the same name produce the same slug. Names that keep no ASCII character (pure Japanese, for example) fall back to `non-ascii-file`. A non-ASCII extension is slugged the same way while keeping its leading dot (`設定.メモ` → `non-ascii-file.non-ascii-file`), so a single apply leaves a fully ASCII path and the fff gate clears. ASCII extensions stay verbatim, case included (`.gz`, `.MD`, `.Md`).

## Package contents

The npm package contains the files below; development tooling such as `tests/`,
`scripts/`, and `docs/` remains in the repository but is not included in the
published tarball.

```
pi-fff-non-ascii-guard/
├── CHANGELOG.md
├── LICENSE
├── README.md
├── ROADMAP.md
├── SECURITY.md
├── extensions/
│   └── pi-fff-non-ascii-guard.ts
├── lib/
│   ├── ascii-slug.ts
│   ├── block-warning.ts
│   ├── constants.ts
│   ├── non-ascii-scan.ts
│   ├── rename-log.ts
│   ├── rename-plan.ts
│   └── scan-cache.ts
└── package.json
```

## Development

Clone and validate:

```bash
git clone https://github.com/eiei114/pi-fff-non-ascii-guard.git
cd pi-fff-non-ascii-guard
npm run typecheck   # type-check all TypeScript sources
npm test            # smoke tests
npm run check       # typecheck + tests + actual Pi smoke + npm pack --dry-run
BASE_REF=origin/main npm run version:check  # PR-only semver/CHANGELOG guard
npm run smoke:pi    # actual pinned Pi host and native-shell compatibility checks
node scripts/bench-scan.mjs              # compare scan performance on local fixtures
```

## Release

Planned maintenance work is tracked in [ROADMAP.md](ROADMAP.md). Merging a
version bump does not create tags or GitHub releases, publish to npm, or
dispatch a publication workflow. Releases are an explicit authorized action.

Publication requires all of the following, independently:

1. **`workflow_dispatch` only.** `auto-release.yml` has no `push` or `release`
trigger, so a merge runs CI only.
2. **The protected `release` environment.** The job declares
`environment: release`, whose deployment branch policy allows only `main`. The
environment can additionally require reviewer approval before the job starts.
3. **`release_authorized: true`.** The dispatch input is required and defaults to
false.

A `github.ref` condition inside branch-editable workflow code is not a security
boundary on its own; the environment is what makes the privileged steps
unreachable from an ordinary branch. `tests/release-hold.test.mjs` enforces this
shape and fails if any one of the three barriers is removed.

To release:

```bash
gh workflow run auto-release.yml --ref main -f release_authorized=true
```

## Security

See [SECURITY.md](SECURITY.md) for vulnerability reporting.

- No network requests.
- No secrets read. The only environment lookup is the Pi SDK's agent config dir resolution (`PI_CODING_AGENT_DIR`), used to locate the rename mapping file.
- Only renames files within the current Pi workspace directory.
- Records original filenames in `<Pi agent config dir>/fff-non-ascii-guard/renames.json`, outside your documents (see [Usage summary](#usage-summary)).
- Skips hidden and internal directories (`.git`, `.obsidian`, `.pi`, `.claude`, `.scratch`, `node_modules`).

## Links

- **Repository**: <https://github.com/eiei114/pi-fff-non-ascii-guard>
- **npm**: <https://www.npmjs.com/package/pi-fff-non-ascii-guard>
- **Issues**: <https://github.com/eiei114/pi-fff-non-ascii-guard/issues>

## License

[MIT](LICENSE) © Keisu
