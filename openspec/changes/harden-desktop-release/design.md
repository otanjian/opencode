## Context

See proposal.md. The integrated branch retains rdai chat sync and local SAP/catalog capabilities. Existing tests passed before fixes except the full type check found three duplicate callback translation keys introduced by automatic merging.

## Goals / Non-Goals

Correct demonstrated release regressions without changing account/tenant authorization or enabling automatic updates. Native Windows installation and SAP backend integration require target machines and remain separate acceptance checks.

## Decisions

- Use the real composer content predicate for draft preservation; any non-text part counts. Empty whitespace-only drafts can still be pruned.
- Return an explicit success result from SAP save; clear transient password input only on success.
- Preserve password bytes and refuse new credential persistence without OS encryption instead of silently storing Base64. Existing insecure stored data is not treated as an encrypted credential.
- Invoke the fixed Windows npm bootstrap command through cmd.exe. Keep checkout paths in cwd and environment, not interpolated shell text.
- Reuse existing account error/retry UI for terminal catalog permission states.
- Keep incoming callback wording once per locale key. Type checking is the appropriate static check for duplicates.

## Test Design

| Contract | Coverage | Command / expected result |
| --- | --- | --- |
| Draft preservation | Real composer state with inline reference variants, empty text, attachments and context | App focused Bun tests: reference-only cases fail before fix and pass after |
| SAP failed save | Account save and form success/error result | App unit/component tests; failed save keeps credential input |
| SAP credential persistence | sap.test.ts exact whitespace and unavailable crypto | Desktop Bun tests: assertions fail before fix and pass after |
| Windows npm invocation | Production command construction/launcher contract | Desktop unit check for cmd.exe and fixed arguments; real Windows execution remains unverified |
| Permission states | Ready/loading/failed/unavailable branches | App real module/component tests: terminal states are not loading |
| Merge integration | Existing model/home/runtime/SAP/broker/sync tests plus type/lint checks | No regressions; `bun run check`, `bun run lint:changed origin/rdai`, affected official `typecheck:tsc` |

Use debug and TDD skills for reproducible defects. Record RED/GREEN commands and remaining native platform gaps in evidence.md. Existing tests for the user's implementation are regression evidence, not retrospectively claimed TDD.

## Risks / Trade-offs

Users without OS credential storage must retry when it becomes available. Preserve entered credentials on failure. Ad-hoc Mac and unsigned Windows builds remain subject to OS trust prompts.

## Migration Plan

Commit verified fixes, merge current branch into rdai, build all installers with OPENCODE_VERSION=0.0.1, verify version/architecture/container, upload a new Gitea release, then atomically update the web manifest. Keep old release files available for manual rollback.
