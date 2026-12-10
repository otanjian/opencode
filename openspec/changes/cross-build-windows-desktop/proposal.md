## Why

Preparing a Windows desktop bundle on macOS currently copies its CLI without the `.exe` extension and then attempts to apply a macOS code signature to the PE executable. Both decisions use the build host instead of the already selected desktop target.

## What Changes

- Derive the CLI resource extension from the selected target.
- Only apply an ad hoc macOS signature when both the host and target are macOS; preserve executable permissions for non-Windows targets.
- Protect the copy and version-file boundary with regression tests and retain native macOS preparation.

## Capabilities

### New Capabilities

None. This repairs build tooling for existing desktop targets.

### Modified Capabilities

None. Product authentication, runtime behavior and installer contracts are unchanged; this tooling change uses `skip_specs: true`.

## Impact

`packages/desktop/script/utils.ts` and its focused tests. No dependency changes, publishing, signing service configuration, installer generation or artifact modification is part of this change. The existing enterprise build switch remains unchanged.
