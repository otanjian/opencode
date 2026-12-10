## 1. Reproduce and repair resource preparation

- [x] 1.1 Add table-based real filesystem tests for target-specific extensions and Windows PE resource copying; record expected RED and native macOS compatibility baseline.
- [x] 1.2 Make the extension and preparation target-aware, preserving native macOS signing; run the same tests to GREEN.

## 2. Verify and review

- [x] 2.1 Run focused packaging/config regression tests, root check, changed-file lint and strict OpenSpec validation; record actual results and environment failures.
- [x] 2.2 Independently review the actual diff and record findings, scope, and remaining installer/runtime validation limits.

## 3. Gitea validation follow-up

- [x] 3.1 Add the native Gitea check and its scope documentation; statically validate YAML, Bash blocks and affected/base behavior; obtain independent review and main-agent candidate approval before committing.
- [ ] 3.2 Push the reviewed workflow to the existing PR and verify a successful actual Gitea run for its final head, recording any platform or baseline failures without bypassing checks.

Final remote evidence and the merge gate are tracked in [PR #2](https://rd.rsmxm.com.cn/Gitea/rsmai/rsmagent-desktop/pulls/2); this source checkbox is not a remote CI status and is not updated with a commit solely to restart CI.
