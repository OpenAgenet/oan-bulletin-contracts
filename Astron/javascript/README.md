# OAN Bulletin for Astron JSVM

This project ports the governance semantics of `Sui/move-package` to the
Astron/Xinghuo BIF V8 JavaScript contract model. It uses the documented
`init`, `main`, and `query` entry points, `Chain.store/load`,
`Chain.msg.sender`, `Chain.block.timestamp`, `Chain.tlog`, and
`Utils.sha256`.

State is split across metadata keys so proposals and subjects do not force one
ever-growing value toward the platform's per-value storage limit. The event
digest uses SHA-256 over canonical contract-generated JSON and is therefore not
byte-identical to the Sui BCS/SHA3-256 digest.

The same split-storage approach is used for revocation configuration, current
issuer bindings, and immutable issuer-generation records. Actions 61--74
govern Root and issuer publication authority. The `CredentialRevoked` log is
minimal and uses an independent per-generation sequence.

The bulletin metadata carries schema version 2. An earlier state rejects
business writes with `MIGRATION_REQUIRED` until `migrateStateV2` is invoked by
the first active meta-admin in the recorded committee order. Migration adds only
the schema marker and disabled revocation configuration, does not rewrite
proposals, subjects, or governance events, and cannot run twice.

```powershell
npm test
```

The tests use a local JSVM API harness. No deployment scripts or integrations
with other OAN modules are included. The contract deterministically normalizes
realistic second-, millisecond-, or microsecond-based block timestamps to the
millisecond interface used by the Sui implementation.
