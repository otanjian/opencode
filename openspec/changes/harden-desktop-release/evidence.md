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
