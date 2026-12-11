## Purpose

Preserve user drafts and credential edits during desktop navigation and failed configuration operations, with explicit failure states and safe cross-platform bootstrap behavior.

## ADDED Requirements

### Requirement: Preserve meaningful drafts
Opening another draft SHALL preserve an existing draft containing nonblank text, an inline reference, an attachment, or context.

#### Scenario: Reference without free text
- **WHEN** a draft contains only an agent, skill, session, file, or attachment reference and another draft opens
- **THEN** the original draft remains available with its contents intact

### Requirement: Recoverable SAP settings
Failed SAP settings saves SHALL retain unsaved credential input. Persisted passwords SHALL preserve exact bytes and MUST NOT fall back to reversible encoding when system credential encryption is unavailable.

#### Scenario: Save fails and user retries
- **WHEN** a save fails and the user retries after correcting another field
- **THEN** the originally entered password is still submitted

#### Scenario: Encryption unavailable
- **WHEN** a nonempty password is saved without system encryption
- **THEN** the operation reports failure without persisting the password

#### Scenario: Significant whitespace
- **WHEN** a password includes leading or trailing spaces
- **THEN** encryption and retrieval preserve those spaces

### Requirement: Windows SAP bootstrap
The Windows desktop SHALL start the dependency installer through a compatible Windows command interpreter when SAP dependencies are missing.

#### Scenario: First SAP startup
- **WHEN** the Windows SAP checkout needs npm dependencies
- **THEN** the installer is invoked as a command script using the Windows interpreter rather than as a native executable

### Requirement: Catalog permission failures are actionable
Skills and tools SHALL display a recoverable account or permission state when permissions fail or are unavailable, and MUST NOT display an indefinite loading state for a terminal permission result.

#### Scenario: Failed permission refresh
- **WHEN** a signed-in account cannot load its permissions
- **THEN** the catalog displays the failure and an appropriate recovery action
