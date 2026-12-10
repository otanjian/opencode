## 1. Reproduce and repair resource preparation

- [x] 1.1 Add table-based real filesystem tests for target-specific extensions and Windows PE resource copying; record expected RED and native macOS compatibility baseline.
- [x] 1.2 Make the extension and preparation target-aware, preserving native macOS signing; run the same tests to GREEN.

## 2. Verify and review

- [x] 2.1 Run focused packaging/config regression tests, root check, changed-file lint and strict OpenSpec validation; record actual results and environment failures.
- [x] 2.2 Independently review the actual diff and record findings, scope, and remaining installer/runtime validation limits.
