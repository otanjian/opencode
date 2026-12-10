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
