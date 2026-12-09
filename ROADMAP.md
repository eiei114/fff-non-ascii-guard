# Roadmap

> **Maintenance direction:** `oss-maintenance-roadmap-direction-v1`.
>
> This roadmap prioritizes **stabilization, execution/startup speed, token efficiency, explicit design boundaries, `pi-extension-template` compliance, and public quality** (README / CHANGELOG / SECURITY / CI / npm pack / release handoff) over new feature surface.
>
> **Constraints:** existing commands, tools, and main UX stay unless a compatibility fix is required. Secrets, publish, permissions, and production actions stay human-owned. Each seed is 30–90 minutes, independently verifiable, and carries a version-bump classification.

Current package version: **0.2.3** — npm [`pi-fff-non-ascii-guard`](https://www.npmjs.com/package/pi-fff-non-ascii-guard). Prepared, not published. Merging does not release or publish; publication requires an explicit `release_authorized` dispatch into the protected `release` environment.

## What this extension does (shipped)

- **Session-start scan** — detects non-ASCII paths when a Pi session begins, and is skipped entirely when the working directory is a filesystem root (0.2.3).
- **fff tool gate** — blocks known tools (`grep`, `find_files`, and `fff_multi_grep`) and conservatively guards unknown `fff_*` tools while non-ASCII paths remain, preventing `fff-core` panics on UTF-8 byte boundaries.
- **`list_non_ascii_paths` tool** — list files and directories with non-ASCII path segments.
- **`sanitize_filenames` tool** — preview or execute safe ASCII-slug renames for files (non-ASCII directories are listed for manual rename).
- **Smart exclusions** — skips `.git`, `.obsidian`, `.pi`, `.claude`, `.scratch`, and `node_modules`.
- **Collision disambiguation** — slug collisions get automatic `-2`, `-3`, … suffixes.
- **Rename log** — successful renames are recorded (old path, new path, timestamp) in `<Pi agent config dir>/fff-non-ascii-guard/renames.json`, so original names stay recoverable (0.2.0).

## Phased goals

### Month 1 — Public quality & release hygiene

Close the remaining `pi-extension-template` compliance gaps so every merged, publishable change can actually reach npm and the supply chain is hardened.

- ~~Pin third-party GitHub Actions to commit SHAs~~ **shipped** — the active `ci.yml` pins `actions/checkout` and `actions/setup-node` to commit SHAs.
- ~~Add a `version:check` CI gate~~ **shipped** — `ci.yml` runs `npm run version:check` on pull requests.

### Month 2 — Stabilization

Make the panic-prevention guarantee robust as the surrounding tool surface evolves.

- ~~Harden the fff tool gate against tool-name drift~~ **shipped** — known tools remain explicit while unknown `fff_*` names are conservatively guarded.

### Month 3 — Speed & token efficiency

Keep the session-start scan cheap on large workspaces and reduce recurring token cost while non-ASCII paths exist.

- ~~Add startup scan timing instrumentation to guide optimization~~ **shipped** (0.1.26) — `lib/scan-cache.ts` times each real scan with a monotonic clock and counts cache hits/misses; `readScanCacheStats()` exposes them and `list_non_ascii_paths` reports them in `details`.
- ~~Skip the session-start scan when the workspace root is a filesystem root~~ **shipped** (0.2.3) — `session_start` returns without reading a directory when the resolved cwd is `/`, `C:\` or a UNC share root (`isFilesystemRoot` in `lib/non-ascii-scan.ts`), so an ACP session started at the filesystem root answers RPC requests instead of waiting for an unbounded walk (#71). Gated fff tool calls still scan and still block in that workspace.
- ~~Reduce the recurring `before_agent_start` hint cost~~ **shipped** (0.2.1) — the first agent start of a session appends the full hint; a later start with the same blocking category and total path count appends a one-line `Still blocked` reminder instead, and a changed count or category, a clean scan, or a new session restores the full hint.

## Guard feature priorities (fff tool-gate coverage)

The extension's core guarantee is: **no fff-core-backed tool runs while a non-ASCII path exists.** Coverage today:

| fff-core-backed tool | Gated? |
|---|---|
| `grep` | ✅ (0.1.5) |
| `find_files` | ✅ (0.1.4) |
| `fff_multi_grep` | ✅ (0.1.4) |

Priority going forward: keep this list authoritative as Pi/fff-core evolve. The gated set (`FFF_TOOL_NAMES` in `lib/constants.ts`) covers the tools known today, and the 0.1.13 drift guard additionally blocks unknown tool names prefixed with `fff_`. A future fff-backed tool that uses any other name still needs an explicit `FFF_TOOL_NAMES` entry, so update this table and that set together when Pi adds tools.

## Edge-case testing strategy

The smoke tests in `tests/` cover slug conversion, collision disambiguation, and full-path (directory-segment) scanning. Planned edge-case coverage:

- ASCII-basename files that only sit under non-ASCII directories (already handled; keep a regression test).
- Rename targets that already exist on disk (already guarded; keep a regression test).
- Dry-run previews for unique renames, slug collisions, and already-existing first-choice destinations (covered in 0.1.8).
- Workspace-root (`cwd`) non-ASCII detection (already handled; keep a regression test).
- Slug suffix exhaustion / very large collision batches (shipped in 0.2.2; keep a regression test): the suffix search is bounded by one module constant, exhaustion fails with an error naming the target, the highest suffix tried and the sharing file count, and tests cover both a stubbed full-range collision and a several-hundred-file same-slug batch.
- Empty and deeply-nested non-ASCII directories (currently manual-rename only).

## Performance / speed roadmap

- `lib/scan-cache.ts` memoizes the non-ASCII scan and re-validates it every 5 seconds (`SCAN_CACHE_TTL_MS`), so the gate bounds scan cost while still noticing manual renames.
- Month 3 shipped timing instrumentation around the cached scan (`readScanCacheStats()`, surfaced in `list_non_ascii_paths` `details`); incremental/ignored-path widening is evaluated only if those numbers justify it.
- `session_start` skips the walk at a filesystem root (0.2.3): a root is never a checkout, so the scan cannot produce an actionable warning, and the host waits for it synchronously before it answers any RPC (#71). The gate keeps scanning and blocking there.

## Candidate maintenance seeds

Thin, independently verifiable work items (30–90 min) derived from the phases above. `Ready` = can be picked up automatically; `HITL` = needs a human design decision first.

| # | Seed | Phase | Bump | Blocked by | Ready |
|---|---|---|---|---|---|
| 03 | Pin GitHub Actions to commit SHAs | M1 public quality | none | — | ✅ shipped |
| 04 | Add `version:check` CI gate | M1 public quality | none | — | ✅ shipped |
| 05 | Harden fff tool gate against tool-name drift | M2 stabilization | patch | — | ✅ shipped |
| 06 | Add startup scan timing instrumentation | M3 speed | patch | — | ✅ shipped |
| 07 | Auto-rename non-ASCII directories (with reference updates) | later (feature) | minor | — | ⛔ HITL |

Suggested order: M1 (03, 04) → M2 (05) → M3 (06). 07 is a feature that needs a design decision (collision handling and cross-file reference updates) before implementation starts.

## pi-extension-template compliance checklist

Status as of **0.2.3**. Baseline: [`pi-extension-template/Docs/pi-extension-oss-rules.md`](https://github.com/eiei114/pi-extension-template).

| Area | Status | Notes |
|---|---|---|
| README (minimal-docs policy, badges) | ✅ | Restructured in 0.1.2; the seven current badges cover CI, Publish, npm version, npm downloads, License, Pi Package, and npm Trusted Publishing, and the one-line pitch sits under them. |
| CHANGELOG (Keep a Changelog) | ✅ | Maintained through 0.2.3. |
| LICENSE (MIT) | ✅ | Present. |
| SECURITY.md | ✅ | Added in 0.1.6, linked from README. |
| `package.json` minimum (`files`, `pi.extensions`, metadata) | ✅ | `files` ships README, ROADMAP, CHANGELOG, LICENSE, SECURITY, `extensions`, `lib`. |
| CI workflow (`npm run check`) | ✅ | `ci.yml` runs typecheck + test + `npm pack --dry-run`. |
| `typecheck` script | ✅ | Added in 0.1.6. |
| npm publish (Trusted Publishing / provenance, no token) | ⏸️ on hold | Publication workflow removed until maintainers establish and verify a trusted, protected authorization boundary. |
| Release handoff (manual release → publish) | ✅ | Dispatch-only `auto-release.yml` bound to the protected `release` environment (branch policy: `main` only) with a required `release_authorized` input; merges do not tag, release, publish, or dispatch publication. |
| GitHub Actions pinned to SHAs | ✅ | The active `ci.yml` pins `actions/checkout` and `actions/setup-node` to commit SHAs (seed 03). |
| `version:check` CI gate | ✅ | `ci.yml` runs `npm run version:check` on pull requests (seed 04). |
| Resource-collision / template-generic naming | ✅ | Package and tool names are `pi-fff-non-ascii-guard`-specific. |

## Later (feature track)

After the maintenance direction (03–06):

- **Auto-rename non-ASCII directories** with collision handling and cross-file reference updates (seed 07, needs design).
- Follow upstream `fff-core` once the byte-boundary panic is fixed at the source.
- Slug-collision automatic suffix policy tuning.
- Vault-wide bulk `sanitize` workflow.
