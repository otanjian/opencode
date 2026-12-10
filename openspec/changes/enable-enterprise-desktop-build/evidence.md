# Implementation evidence

## Scope and diagnosis

- Checkout: `/Users/jerrystark/rsmagent-desktop1`, branch `package-mac-arm64`, base `fcf451f826`; working tree was clean before this change.
- Runtime: macOS ARM64, Bun 1.4.5. During initial implementation this worker did not change dependencies, commit, push, build or package the full application; artifact checks below were performed through the main agent.
- Observed cause: `createRsmBroker` only read runtime `process.env.OPENCODE_FLAGS`; no enterprise default was present in the main-process build definitions. Thus a normally launched installation reported `enabled: false` and the existing account selector hid the entry.
- Fix: explicit `OPENCODE_RSM_DESKTOP=1` supplies one compiled boolean; the broker combines it with the existing runtime opt-in and opt-out logic. Authentication and tenant logic are unchanged.

## RED → GREEN

From `packages/desktop`, before changing product implementation:

```sh
bun test --timeout 30000 src/main/rsm/mode.test.ts electron.vite.config.test.ts --test-name-pattern 'enterprise build default'
```

RED: exit 1; 6 pass, 9 fail, 8 filtered out. Five cases failed because the build definition was absent; four failed because the bundled default could not enable enterprise mode. All failures were behavior assertions, not dependency or collection errors.

After implementation, the same command returned exit 0: 15 pass, 0 fail, 8 filtered out, 25 assertions. This initial targeted run excluded the existing in-memory main-build test while the main agent prepared the artifact. The complete touched config test file was subsequently run successfully, as recorded below.

## Regression and static validation

| Command | Result |
| --- | --- |
| `cd packages/desktop && bun test --timeout 30000 src/main/rsm` | Exit 0; 57 pass, 0 fail across 4 files, 184 assertions. Covers origin/client defaults, login, cancellation, tenant changes, logout, credential boundaries and package validation. |
| `cd packages/desktop && bun test --timeout 30000 electron.vite.config.test.ts` | Exit 0; complete file, 7 pass, 0 fail, 60 assertions. Includes the existing in-memory main-bundle test, channel-related packaging settings, assets and native-dependency externalization. No test-name filter. |
| `bun run check` | Exit 0; lint completed with existing warnings; 40 typecheck tasks succeeded. Desktop reported no type errors in 3,911 files across 2 projects. |
| `bun run lint:changed` | Exit 1 before linting: this checkout has no `upstream/dev`, `origin/dev` or `dev` ref. |
| `bun run lint:changed HEAD` | Exit 0; explicit clean-start base `fcf451f826`, 0 problems across the 5 changed TypeScript implementation/test files (declaration files are excluded by the repository script). |
| `git diff --check` | Exit 0. |
| `openspec validate enable-enterprise-desktop-build --strict` | Passed. |

No check failure was repaired by changing unrelated source. The plain changed-lint failure is a missing default comparison ref, not a reported code diagnostic.

## Review

Independent read-only review by `/root/implement_test_download_mode` inspected the actual diff and new OpenSpec files. No blocking defect was found. It confirmed strict build-option conversion, main-process wiring, runtime negative precedence, ordinary-build compatibility and documentation. It did not build, launch or edit files.

## Final artifact acceptance

The main agent reported the following direct artifact and GUI checks after the source fix:

- Final desktop build with the enterprise option and packaging completed successfully.
- The final application was launched in the isolated `smoke-enterprise` profile with neither `OPENCODE_FLAGS` nor `OPENCODE_RSM_DESKTOP` in its runtime environment.
- CUA observed “登录账号”, “服务器地址” and “在浏览器中登录”. This confirms that the packaged main-process default reaches the renderer without a launcher-provided feature flag.
- The DMG was mounted and the application signature check passed. The mounted application's `app.asar` hash matched the application used for the GUI check, connecting the observed behavior to the delivered archive.

Task 2.3 is complete for the Mac ARM64 artifact. During a subsequent read-only CUA observation by the main agent, the application was already signed in and its sidebar account menu was visible. The agent did not enter credentials or perform the full authorization flow. Remote account/tenant behavior, notarization and other operating systems remain outside the recorded manual verification. Passing the local signature check is not a notarization claim. This worker performed the complete config-file test and recorded the main agent's artifact observations; it did not perform that GUI session itself.

## Pre-PR verification

The user subsequently authorized committing and pushing the complete desktop packaging work and opening a PR to `rdai`. The fetched `origin/rdai` remained `fcf451f826680d3f1105ac1d1fa7d945aa17898a`, matching the clean-start base. Final affected tests, the official desktop TypeScript compiler, changed-file lint against this explicit base, both strict OpenSpec validations and independent review passed; exact commands and results are recorded in [the companion packaging change](../cross-build-windows-desktop/evidence.md#pre-pr-verification). Remote CI remains a separate requirement before merge.
