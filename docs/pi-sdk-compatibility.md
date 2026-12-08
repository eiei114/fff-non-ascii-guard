# Pi SDK 1.8.0 compatibility

This package is developed, typechecked, and smoke-tested against the frozen
Pi SDK wave pinned in `package.json` `devDependencies`:

- `@earendil-works/pi-agent-core`: `1.8.0`
- `@earendil-works/pi-ai`: `1.8.0`
- `@earendil-works/pi-coding-agent`: `1.8.0`
- `@earendil-works/pi-tui`: `1.8.0`
- `typebox`: `1.4.7`

The package keeps its existing wildcard peer ranges for
`@earendil-works/pi-coding-agent` and `typebox`. Exact versions are
development/test pins only; `typebox` is pinned exactly for reproducible
typechecking.

## Extension APIs exercised

`extensions/pi-fff-non-ascii-guard.ts` uses the `ExtensionAPI` and
`ExtensionContext` types, the `getAgentDir()` helper, `session_start`,
`before_agent_start`, and `tool_call` event handlers, `ctx.ui.notify`, TypeBox
object/optional/boolean schemas, and `pi.registerTool()` with asynchronous
`execute()` handlers. Both tool parameter schemas stay inside JSON Schema:
`Type.Object({})` for `list_non_ascii_paths`, and a single optional `dryRun`
boolean defaulting to `true` for `sanitize_filenames`. These signatures
typecheck against SDK 1.8.0 and run in its actual host; the 1.8.0 wave left
all of these APIs unchanged.

## 1.8.0 breaking changes reviewed

The [Pi v1.8.0 release notes](https://github.com/earendil-works/pi/releases/tag/v1.8.0)
list three breaking changes. None of them applies to this package:

1. **`getShellConfig()` returns `commandTransport: "env"` for Git Bash.**
   This affects extensions that spawn a shell from `getShellConfig()`. This
   extension never imports `getShellConfig()` and never spawns a shell: its
   only imports are the SDK types/`getAgentDir()`, TypeBox, `node:fs`,
   `node:path`, and local `lib/` modules
   (`extensions/pi-fff-non-ascii-guard.ts:1-28`), and its only filesystem
   mutation is `fs.renameSync` (`extensions/pi-fff-non-ascii-guard.ts:245`).
   The smoke harness also bypasses `getShellConfig()`: it launches the Pi CLI
   with `spawn(process.execPath, ...)` (`scripts/pi-sdk-smoke.mjs:83`) and the
   `host_shell` case launches Windows PowerShell or `/bin/sh` directly
   (`scripts/pi-sdk-smoke.mjs:296`, `scripts/pi-sdk-smoke.mjs:302`). The smoke
   tool allowlist contains no shell tool (`scripts/pi-sdk-smoke.mjs:72`).
2. **`SessionManager.open(path)` default `sessionDir` behavior.** This
   affects callers of `SessionManager.open()`. Neither the extension, the
   `lib/` modules, nor the tests import `SessionManager`. The smoke harness
   runs the CLI with `--no-session` (`scripts/pi-sdk-smoke.mjs:69`) and an
   isolated `PI_CODING_AGENT_SESSION_DIR` per probe
   (`scripts/pi-sdk-smoke.mjs:78`), so no session file is opened or created
   through the changed path.
3. **OpenRouter image API rename (`openrouter-images` →
   `openrouter-chat-images`).** This affects custom `models.json` entries and
   saved image models. This package ships no `models.json` and registers no
   OpenRouter models; the only provider it registers is the offline
   deterministic faux provider with `api: "dotguard-smoke"` and text-only
   input (`tests/fixtures/pi-sdk-smoke-provider.mjs:8-21`). The extension
   itself never calls model or image APIs.

## Migration notes from 1.2.0

History: the notes in this section describe the past 1.2.0 and 1.5.0 waves,
written when the package migrated from 1.2.0 onto 1.5.0. They are kept for
reference and do not describe the current `1.8.0` pins; no extension change
was needed for the later `1.6.0`, `1.7.0`, and `1.8.0` pin bumps.

Pi 1.5.0 validates tool arguments with `@earendil-works/pi-schema` instead of
TypeBox, so TypeBox features outside JSON Schema (`Type.Refine()`,
`Type.BigInt()`, `Type.Undefined()`, codecs, `Format.Set()`) no longer apply to
tool parameters. Both tool schemas here stay inside JSON Schema:
`Type.Object({})` for `list_non_ascii_paths`, and
`Type.Object({ dryRun: Type.Optional(Type.Boolean({ default: true })) })` for
`sanitize_filenames`. No code migration is required; `params.dryRun !== false`
keeps working because the JSON Schema default is unchanged.

Pi 1.2.0 changed `before_agent_start` events to a `messageType` union: user
events carry `prompt` and `images`, while custom events carry `message` instead
of `prompt`. Handlers that read user-only fields must narrow on
`event.messageType === "user"`. This extension only reads the shared
`systemPrompt`, so that change also requires no code migration. The same
release changed startup-session busy semantics (`ctx.isIdle()` is false and
`sendUserMessage()` requires `deliverAs`); this extension does not call those
APIs from startup handlers. See the
[Pi v1.2.0 release notes](https://github.com/earendil-works/pi/releases/tag/v1.2.0).

Pi 1.5.0 also exposes each package's changelog to installed hosts
(`CHANGELOG.md` in the package root), which is why this package keeps that file
in `files`. No code change is required for it.

## Verification harness

The smoke harness starts the installed Pi 1.8.0 CLI in isolated RPC processes,
loads the real package extension and invokes its actual tools. A deterministic
offline faux provider supplies reproducible tool calls; it does not replace the
Pi loader, extension lifecycle, tool execution, guard behavior, or filesystem
feature paths. Provider inference and paid model requests are outside this
package's compatibility contract. All profile and session state is isolated
from global Pi settings.

Run `npm run smoke:pi` for the actual host checks. `npm run check` and CI execute
the same harness as well as typechecking, focused regression tests, and pack
dry-run.

The committed report `docs/verification/pi-sdk-smoke.json` verifies the
`1.8.0` wave: it is a curated full-evidence capture produced by
`node scripts/pi-sdk-smoke.mjs --update-curated-report`, recorded on a `win32`
host when the pins moved to `1.8.0`. It carries every case's observed
assertions (`extension_load`, `happy_path`, `error_path`, `reload_cleanup` and
`host_shell`), so the committed evidence is what an actual Pi 1.8.0 host
returned, not just an exit code. CI runs the same harness and `npm test` on
pushes to `main` and on pull requests targeting `main` (Ubuntu and Windows),
so the wave is re-proven on both platforms. Two guards cover
different things. `scripts/pi-sdk-smoke.mjs` fails unless both the
`package.json` `devDependencies` pins and the installed SDK packages equal the
`1.8.0` wave the harness expects, so a pin or an install that drifts from that
wave fails the run. `tests/pi-sdk-smoke-contract.test.mjs` pins the harness's
frozen SDK version list, its `pi-sdk-behavior-v2` verification contract, and
selected behavioral outcomes for its fixtures; those values and that coverage
fail `npm test` when they change without the test following. The frozen list
was moved deliberately to `1.8.0` together with the pins and the curated
report, so all three now record the same wave; a future wave move must update
them together again.
