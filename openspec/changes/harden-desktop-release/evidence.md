# Integration verification

Branch: desktop-rdai-polish. Local work was committed as c2704ff4da, then incoming rdai 28ea4aae84 was merged in dffe773930 before the release fixes. Four runtime conflicts preserved both SAP/catalog behavior and incoming chat synchronization. The untracked requirements workbook was excluded.

## Verification before merge

Environment: macOS Apple Silicon, Bun 1.4.5. Commands below ran from the named package or repository root and exited zero unless explicitly identified as RED.

| Scope | Command | Result |
| --- | --- | --- |
| Full lint and type checking | `bun run check` | 40/40 tasks successful |
| Official TypeScript | `bun run typecheck:tsc` | 37/37 tasks successful; app package repeated after final catalog restoration |
| Changed GUI files | `bun run lint:changed origin/rdai` | 128 files, zero diagnostics |
| Core | `bun run test test/rsm-runtime.test.ts test/worktree.test.ts test/rsm-sync.test.ts` | 41 passed, 154 assertions |
| App model/brand/settings/home | `bun test --conditions=browser --preload ../ui/test/solid-jsx.ts src/providers/models/selection-machine.test.ts src/runtime/i18n/brand-copy.test.ts src/settings/model.test.ts src/home/machine.test.ts` | 73 passed, 193 assertions |
| Composer | `bun test --conditions=browser --preload ../ui/test/solid-jsx.ts --preload ./happydom.ts ./src/composer/prompt.test.ts` | 13 passed, 30 assertions |
| Desktop | `bun test --timeout 30000 ./src/main/rsm/sap.test.ts ./src/main/rsm/mode.test.ts ./src/main/rsm/sync-machine.test.ts ./src/main/rsm/broker.test.ts ./src/main/rsm/packages.test.ts` | 84 passed, 309 assertions |
| Isolated browser components | `PLAYWRIGHT_LAB_PORT=6316 bun run test:components -- component-tests/rsm-recovery.spec.ts component-tests/settings-account.spec.ts --workers=2` | 10 passed |

The first full check found duplicate callback translation keys from automatic merging; the first official TypeScript run found an obsolete native translation import after the callback page moved. Both were corrected. Changed-file lint then identified four spacing diagnostics in SAP files, which were corrected before the final successful run.

## Regressions demonstrated before fixes

- Composer: 12 passed / 1 failed, reference-only real composer state incorrectly treated as empty. After fix, 13 passed. Coverage includes agent, skill, session, file and attachment references, path attachments, whitespace and nonblank text.
- SAP persistence/bootstrap: 8 passed / 9 failed. Exact whitespace passwords, unavailable encryption, legacy Base64 acceptance and Windows command construction failed as expected. The same focused file passed 17 tests after fixes; the wider desktop regression passed 84.
- Browser components: 6 passed / 4 failed for lost password, two terminal permission states stuck loading and an overbroad administrator badge selector. Final suite passed all 10. After correcting two locator details in the new tests, both catalog cases were rerun against the original module (2 expected failures), then the fixed module (2 passes).

Independent reviewers examined runtime and UI changes. A second reviewer checked the final UI fixes without finding additional blockers. Root reviewed the SAP persistence/launcher diff and verified raw command results.

## Limits

Desktop Gitea has no runner; no runner or CI workflow was added, per the user's earlier instruction to use local checks when desktop CI is unavailable. Queued jobs are not successful checks. Component tests use the real renderer/store with synthetic platform adapters; they do not prove live Electron IPC, real SAP backend connectivity, or Windows native execution. Windows bootstrap command construction is covered, but this host cannot execute cmd.exe. Publication evidence follows after artifact verification.

## Installer verification

Desktop PR #3 merged normally to rdai as `d21a5118c007585a641bc287923ee2eb08ad1490`. All three installers were built from that exact commit in an isolated clean worktree, using `OPENCODE_CHANNEL=latest`, `OPENCODE_VERSION=0.0.1`, and `OPENCODE_RSM_DESKTOP=1`. The merged source tree matched the tested candidate. Each target rebuilt its CLI and desktop bundle before packaging; generated CLI resources were cleared between platforms to avoid including another platform's binary.

| Target | Artifact | Bytes | SHA-256 |
| --- | --- | ---: | --- |
| mac-arm64 | RDAI-0.0.1-mac-arm64.dmg | 341425411 | `244b891e6224c60a5540b0d044088d46150f48a581220360d432e2c7df66128a` |
| mac-x64 | RDAI-0.0.1-mac-x64.dmg | 351355443 | `8218ffa1ad12428eb866ae2210f0ea645b8070c493edecead93cacf40011bc47` |
| windows-x64 | RDAI-0.0.1-windows-x64.exe | 273908137 | `2bad58a28a25d9d4870b18831a7ebb981b112df51b521353df85f279e169be84` |

Both macOS DMGs passed hdiutil integrity checks; all 298 mounted app entries matched their staged apps. Each app contained 18 native files of the correct target architecture, and `codesign --verify --deep --strict` passed for ad-hoc signatures. Info.plist, ASAR and CLI versions were 0.0.1. ARM CLI smoke ran natively and Intel CLI smoke ran under Rosetta. Minimum macOS version is 13.0. An independent review of the compiled ARM bundle confirmed the release fixes and enterprise default with explicit opt-out.

The Windows NSIS outer installer and inner app archive passed 7-Zip checks; all 98 app payload entries matched the staged app. Application/CLI/native modules are x64 (installer stub and elevate helper are x86 as expected). Both application and installer PE FileVersion/ProductVersion are 0.0.1.0, and ASAR/CLI metadata are 0.0.1. The first verifier incorrectly required NSIS's structure-version field to match Electron's; the parser was corrected to validate the actual resource type, bounds, signature and fixed fields. The product binaries were not changed or rebuilt. Final verification exited zero.

No package contains an automatic-update feed. Mac packages are not Developer ID signed or notarized; Windows has no Authenticode signature. Container/architecture/CLI checks do not establish native Intel/Windows GUI installation or SAP backend acceptance.

## Published download verification

Release: [RDAI 0.0.1](https://rd.rsmxm.com.cn/Gitea/rsmai/desktop-download-tests/releases/tag/v0.0.1), release ID 1161. Three installers and three SHA256 sidecars were uploaded as new assets without replacing the old release. All six files were downloaded anonymously from their published release/download/v0.0.1 URLs and matched the verified local sizes and hashes.

The ARM anonymous transfer encountered a slow connection. Its first 164573184 bytes were preserved and resumed using HTTP 206 with Content-Range `bytes 164573184-341425410/341425411`; the complete 341425411-byte result matched the recorded SHA256. Intel and Windows completed ordinary anonymous full downloads. Installer responses are application/octet-stream with inline dispositions and the correct filenames.

Web [PR #81](https://rd.rsmxm.com.cn/Gitea/rsmai/rsmagent/pulls/81) merged normally after required CI `Web readiness / Web required behavior` passed on exact candidate 30f9987ad07de8ae630736290dadb6c9afe69cbf (run 1510, job 2490, 12m23s). The web merge is f0512fab32a3a772cfebd746cf37ff07f7f14c72. Local rdai was fast-forwarded to it. Three nonrequired jobs remained queued; no queued check was treated as a pass.

An isolated Chromium browser loaded the actual local `/download#dl-packages` page after the merge, confirmed version 0.0.1, switched both Mac radio choices, and clicked all three real download targets. Each emitted a real browser download event with its exact 0.0.1 filename and Gitea URL. These redundant browser transfers were intentionally canceled after initiation because complete anonymous payload hashes had already been verified separately. The page had zero JavaScript errors and preserved the historical release. The in-app browser connection timed out, so this test did not alter the user's existing browser session.

![Download page showing 0.0.1](download-page.png)

Local web validation additionally passed 21 Node tests and 15 Python tests. Publication does not activate automatic updates and does not constitute native Intel Mac/Windows installer or GUI acceptance.
