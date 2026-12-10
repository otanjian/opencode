# Verification evidence

## Scope and environment

- Workspace: `rsmagent-desktop1`, task branch `package-mac-arm64`, base `fcf451f826` plus the preserved enterprise-build work.
- Host: macOS ARM64, Bun `1.4.5`.
- This change touches CLI resource preparation, its regression tests and these OpenSpec records. It does not install dependencies, build or package the app, touch `dist`/`out`, publish artifacts, change authentication, or alter the enterprise build flag.
- This is a build-tool repair with no product requirement changes; `.openspec.yaml` uses the supported `skip_specs: true` setting.

## Reproduction and root cause

`getCurrentCli()` chose the Windows input package correctly, while `windowsify()` and `prepareCli()` used the Mac host platform. The former omitted `.exe`; the latter set POSIX execute permissions and invoked Mac signing on the Windows file.

The first run of `bun test script/utils.test.ts --timeout 30000` from `packages/desktop` produced **4 pass / 4 fail**, exit 1: two Windows suffix assertions and two incorrect mode assertions. The macOS real-Mach-O copy/signature baseline passed. The initial suspicion that `codesign` must reject PE bytes was disproved: it accepted the minimal PE-header fixture with a generic signature. The test was strengthened to inspect the signature, and the design was corrected before implementation.

The final pre-implementation RED run of the same command produced **4 pass / 4 fail**, exit 1: two expected `.exe` failures and two unexpected Mac signature failures. `codesign --display` identified the fixture as signed instead of reporting `code object is not signed at all`. No dependency, syntax, timeout or collection failures were counted as RED.

## Implementation and checks

The extension now follows the selected target. Windows resources return from preparation unchanged. POSIX executable permissions remain for non-Windows targets, and ad hoc signing runs only when both host and target are Darwin.

| Command | Result |
| --- | --- |
| `bun test script/utils.test.ts --timeout 30000` (desktop directory, same command after repair) | Exit 0; **8 pass / 0 fail**, 24 assertions |
| `bun test script/utils.test.ts electron-builder.config.test.ts electron.vite.config.test.ts --timeout 30000` (desktop directory) | Exit 0; **36 pass / 0 fail**, 369 assertions |
| `bun run check` (repository root) | Exit 0; **40 successful / 40 total** typecheck tasks; 39 cached. Existing repository-wide lint warnings were emitted. |
| `bun run lint:changed HEAD` | Initially exit 1 for three missing blank lines introduced in this change; after whitespace-only correction, exit 0 with **0 problems**. |
| `git diff --check` | Exit 0 |
| `openspec validate cross-build-windows-desktop --strict` | Exit 0, valid |

The Windows cases copy a minimal PE-header byte fixture through the production filesystem path and compare bytes, version metadata, absence of Mac signing, and preserved POSIX mode. The native macOS case copies `/usr/bin/true` into a temporary package and checks executable permissions and a real `codesign --verify --strict` result. No copied executable is launched, and no test modifies repository resources.

## Independent review

The `implement_test_download_mode` agent independently reviewed the actual `utils.ts` diff, new test file and this change's planning documents. No concrete blocking defect was found. It confirmed target resolution, existing-suffix compatibility, host/target signing checks, real copy/version boundary coverage, target-environment restoration and absence of production test seams. The reviewer did not run builds, installation or tests; execution evidence above comes from this implementing agent.

## Limits

This proves resource preparation on the current Mac host and focused packaging configuration contracts. It does not prove a generated Windows installer installs or runs correctly; the PE fixture is not a runnable CLI. Non-Mac test execution, NSIS generation, Windows installation/login/terminal behavior, code signing and artifact distribution remain separate acceptance work in the parent packaging task. The macOS signature case intentionally skips non-Mac hosts, where Apple signing tools and the system Mach-O fixture are unavailable.

## Pre-PR verification

The user subsequently authorized committing and pushing the complete desktop packaging work and opening a PR to `rdai`. Fetch confirmed that `origin/rdai` still points to the clean-start base `fcf451f826680d3f1105ac1d1fa7d945aa17898a`.

| Command | Result |
| --- | --- |
| `bun test --timeout 30000 src/main/rsm script/utils.test.ts electron-builder.config.test.ts electron.vite.config.test.ts` (desktop directory) | Exit 0; **93 pass / 0 fail**, 553 assertions across 7 files. |
| `bun run typecheck:tsc` (desktop directory) | Exit 0; official TypeScript compiler (`tsc -b`). |
| `LINT_BASE=origin/rdai bun run lint:changed` | Exit 0; 0 problems in the 7 changed TypeScript files; the explicit base follows the user's requested PR target. |
| `openspec validate enable-enterprise-desktop-build --strict` | Exit 0. |
| `openspec validate cross-build-windows-desktop --strict` | Exit 0. |
| `git diff --check` | Exit 0. |

The independent reviewer rechecked all tracked changes, the added copy tests and both change directories. The source matched the previously reviewed implementation; no new defect, unrelated scope or evidence mismatch was found. The repository's pre-push hook still runs the full `bun run check`. Remote CI is independently required before merge; these local results are not reported as remote CI success.

## Gitea workflow candidate

The main agent approved the Gitea-specific candidate after review; the independent reviewer found no blocking issue. Bun's YAML parser and `bash -n` validated the workflow and all 8 run blocks. The real base-selection block passed six temporary-Git-repository scenarios: PR/push with valid bases, manual trigger and zero-before push succeeded; empty and missing-object PR bases failed. Turbo's real affected dry run selected only `@opencode/desktop#test`, with `--force` ensuring execution. No Turbo global dependency or branch-protection change was made. The fixed-SHA actions use full URLs supported by Gitea; custom Bun URLs suppress the alternate version-file input. Real remote CI success remains pending task 3.2.

An isolated Turbo execution then showed that strict mode drops the watcher switch and Git identity variables. The desktop package now explicitly allows those five variables through its local Turbo configuration, preserving strict mode: the real fixture received all five and rejected an unrelated sentinel variable. A fresh affected dry run still selected only `@opencode/desktop#test`; resolved inputs, outputs, cache policy and dependencies were unchanged. Changing the root Turbo configuration expanded selection to all workspaces, so that attempted approach was reverted before commit. Final remote run evidence is maintained in [PR #2](https://rd.rsmxm.com.cn/Gitea/rsmai/rsmagent-desktop/pulls/2) rather than producing a documentation-only commit that restarts CI.
