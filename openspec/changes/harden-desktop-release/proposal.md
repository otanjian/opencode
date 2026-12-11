## Why

Release 0.0.1 integrates desktop-rdai-polish with the latest rdai. Review found draft loss and SAP/permission error paths that must be corrected before distributing the merged desktop.

## What Changes

- Preserve drafts containing inline references when opening another draft.
- Retain SAP form credentials after failed saves and preserve exact password bytes.
- Refuse insecure credential persistence when system encryption is unavailable.
- Run Windows npm bootstrap through the command interpreter.
- Show an actionable state when catalog permissions cannot be read.
- Resolve merged localization keys and validate the integrated source before packaging.

## Capabilities

### New Capabilities
- `desktop-release-reliability`: Draft preservation and recoverable catalog/SAP failure paths for the integrated desktop release.

### Modified Capabilities
None. Existing authentication and catalog contracts remain in force.

## Impact

App composer, catalog and account settings; desktop SAP launcher and credential persistence. No new dependencies, server protocol changes, automatic update activation, or database migration. The release still requires platform-specific installer verification.
