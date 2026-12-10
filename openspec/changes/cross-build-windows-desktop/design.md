## Context

`getCurrentCli()` already resolves `OPENCODE_TARGET` independently from the build host. CLI copying uses that target to locate the input package, but `windowsify()` and `prepareCli()` switch back to `process.platform`. The selected target must remain authoritative through the resource preparation boundary.

## Goals / Non-Goals

**Goals:** Produce the expected target-specific CLI resource name and preserve its bytes and version metadata. Keep native macOS executable permissions and ad hoc signing.

**Non-Goals:** Cross-platform compilation, dependency installation, NSIS generation, application runtime behavior, authentication, signing certificates, publishing, or Windows runtime acceptance.

## Decisions

1. Reuse `getCurrentCli().os`; do not add another target parser or a test-only host/target parameter. `windowsify()` preserves an existing `.exe` suffix and otherwise follows the target OS.
2. Prepare executable permissions for non-Windows targets on POSIX hosts. Invoke `codesign` only when both host and target are Darwin. Applying a Mac signature to a Windows resource is unnecessary and may create generic signature metadata; bypassing all preparation would regress Mac delivery.
3. Own regression coverage in `script/utils.test.ts`, since current packaging-config tests do not exercise CLI copying. Use real temporary directories, a minimal PE-header byte fixture, actual copying and metadata reads; no module mocks. A macOS-only case copies `/usr/bin/true` and verifies the resulting real ad hoc signature.

## Test Design

| Boundary | Cases | Observable assertion | Pre-fix expectation |
| --- | --- | --- | --- |
| Resource naming | Windows x64/ARM64; Darwin x64/ARM64; Linux x64; existing `.exe` | Target extension and no duplicate suffix | Windows targets fail on this Mac |
| Copy preparation | Windows x64/ARM64 package directories with PE-header fixtures | Copy resolves; destination bytes and version match; no Mac signature; POSIX permissions remain unchanged | Unexpected Mac generic signature and executable permissions on this Mac |
| Native Mac preparation | Host architecture, real system Mach-O copied into temporary package | Mode is executable; `codesign --verify` succeeds; version retained | Existing behavior passes |

Run `bun test script/utils.test.ts --timeout 30000` from `packages/desktop` before implementation (RED) and afterward (GREEN). Regress packaging and Vite config tests, then run root `bun run check`, `bun run lint:changed HEAD`, and strict OpenSpec validation. The Mac signature test explicitly skips non-Mac hosts because they lack Apple signing tools. No test launches the copied executables or touches repository resources/dist/out.

## Risks / Trade-offs

- Cross-target resource preparation is only one stage → installer generation and Windows runtime validation remain separate evidence owned by the packaging task.
- Tests change `OPENCODE_TARGET` → save and restore it after each test; do not run the table concurrently.
- Existing task changes share this branch → retain the enterprise build switch and do not rewrite its change artifacts.

## Gitea validation follow-up

The user requires successful remote CI before merging to `rdai`. The instance only has a Windows runner labelled `rsmagent-web-sync`; upstream Blacksmith labels cannot run there, and the upstream typecheck workflow does not target `rdai`.

Add `.gitea/workflows/desktop-readiness.yml` as the Gitea entry point. Preserve the safe `/Gitea` checkout pattern used by the Web repository, with full history, LF checkout, the exact event SHA and a job token restricted to process-level Git configuration. Gitea uses a PR head rather than a synthetic merge commit: comparison bases must use the event's base SHA. PR and normal push tests use Turbo's affected selection; manual/new-branch runs test all suites.

Retain repository lint, full official TypeScript checking, changed GUI lint and unit tests without `continue-on-error`. Use fixed-SHA official Node/Bun actions via full GitHub URLs, a frozen lockfile install and the upstream Windows file-watcher setting. Use `--force` to rerun affected tests without expanding selection to unrelated packages; do not change Turbo's root configuration. A package-local `packages/desktop/turbo.json` retains strict mode and explicitly passes the watcher switch and four Git identity variables only to the desktop test task.

The first-existing-directory rule makes `.gitea/workflows` replace `.github/workflows` for this Gitea instance. Record that upstream triage, release and deployment automation is no longer scheduled here; those files remain untouched. This adapts unavailable upstream runners rather than reporting queued jobs as passing, and changes no branch protection.

Validate YAML structure, every Bash run block, event/base selection and real Turbo affected discovery before push. Obtain independent review and the main agent's candidate approval. The task stays incomplete until the real Gitea run succeeds; Windows tooling or baseline test failures must be recorded and diagnosed, not masked.
