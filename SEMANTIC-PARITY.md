# OAN Bulletin Semantic Parity

`Sui/move-package/sources/bulletin.move` is the behavioral reference for all
other implementations in this repository. Platform documentation is used only
to adapt storage, identity, time, hashing, events, and lifecycle mechanics.

## Shared governance behavior

All implementations provide:

- meta-admin and admin committees with active, disabled, and removed members;
- two-thirds-plus-one meta-admin voting and configurable admin voting;
- proposal-time threshold snapshots;
- bounded pending proposals and bounded retained proposal history;
- passed, expired, rejected, and still-pending proposal outcomes;
- Registrar, Discovery, and VC Issuer authorization lifecycles;
- canonical, sorted, unique authorized-domain validation;
- effective/expiry time checks and point-in-time authorization queries;
- root-authority DID rotation by the meta-admin committee;
- chained governance execution event digests;
- stale approved proposal rejection when its state transition is no longer
  valid;
- governance actions 61--74 for revocation publication configuration;
- Root proxy, Root-or-issuer, and issuer-direct publication modes;
- immutable issuer authorization generations and one current binding;
- optimistic configuration versions and monotonically increasing issuer
  sequences;
- a minimal `CredentialRevoked` event containing the issuer-state identifier,
  credential-identifier digest, and issuer sequence only;
- deactivation of the current Root generation after Root DID rotation and of a
  subject generation after governance revocation;
- Sui-compatible repeated global disable: action 62 may execute again when the
  configuration already exists but is disabled, provided the next expected
  configuration version and proposal commitment match.

The numeric committee, action, member, subject, and proposal status values are
kept aligned with the Sui implementation.

## Intentional platform adaptations

| Concern | Sui | Ethereum / Astron Solidity | Astron JSVM | Fabric chaincode |
| --- | --- | --- | --- | --- |
| Identity | Sui address | Solidity `address`; Astron compiler supplies BID address semantics | BID string validated by `Utils.addressCheck` | Fabric client identity string |
| Time | Sui Clock milliseconds | `block.timestamp * 1000` | seconds/ms/microseconds normalized to ms | transaction timestamp converted to ms |
| Event payload | typed Move event | indexed selectors plus ABI payload | `tlog` summary plus stored full event | Fabric event JSON |
| Digest encoding | BCS + SHA3-256 | ABI + Keccak-256 | canonical generated JSON + SHA-256 | canonical generated JSON + SHA3-256 |
| Initialization | package publisher and upgrade capability | constructor | JSVM `init` | one-time world-state initialization |
| Upgrade lifecycle | Sui `UpgradeCap` | selected proxy policy is deployment-specific | platform contract lifecycle | Fabric chaincode lifecycle |
| Revocation state identity | object ID | hash of subject type, issuer digest, and authorization generation | SHA-256 logical state ID | SHA-256 logical state ID |
| Revocation event | typed Move event | three indexed `bytes32`/`uint64` fields | three `tlog` arguments | three-field Fabric event JSON |
| Parameters commitment | Sui canonical serialization | Solidity ABI + Keccak-256 | canonical generated JSON + SHA-256 | canonical generated JSON + SHA-256 |

Digest values are deliberately chain-specific; continuity and payload binding
are preserved, but digest bytes are not expected to match across platforms.
The conformance vectors therefore compare logical inputs, transitions, failure
classes, and emitted fields rather than requiring identical transaction bytes
or hashes.

Astron JSVM and Fabric states carry schema version 2. Their legacy layouts do
not migrate as a side effect of an ordinary business call: writes are blocked
until the platform-specific explicit migration succeeds, and migration cannot
be applied twice. This preserves the Sui upgrade principle that state changes
occur through an authorized lifecycle operation rather than an implicit read.

## Validation boundary

The repository contains local unit/compile tests only. It does not contain
deployment automation or integration tests with other OAN modules. Astron
Solidity is compiled locally with the official `solc-bif` package, but it must
still be tested against the exact target BIF-Core release before production
use.
