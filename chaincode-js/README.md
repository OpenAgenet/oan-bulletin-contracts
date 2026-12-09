# OAN Bulletin JavaScript Chaincode

This project implements the governance semantics of the Sui OAN bulletin as
Hyperledger Fabric JavaScript chaincode. Fabric client identities replace Sui
addresses. State-changing timestamps are taken from the Fabric transaction
timestamp so that endorsing peers execute deterministically.

The project includes basic state-machine tests only. It does not include a
Fabric network, packaging/deployment scripts, endorsement-policy setup, or
integration with other OAN modules.

Actions 61--74 add governed credential-revocation publication. Revocation
configuration, issuer generations, current-generation bindings, and monotonic
issuer sequences are stored in the bulletin document. The adapter emits the
minimal `CredentialRevoked` Fabric event and exposes state queries without
placing full credentials on the ledger.

```powershell
npm install
npm test
```

The adapter uses a versioned split world-state layout: bulletin metadata stays
under `OAN_BULLETIN`, while proposals, subjects, issuer generations, and
current bindings use separate deterministic keys. A pre-extension
single-document state must be converted explicitly through `MigrateStateV2`
by a client carrying the explicitly issued `oan.migrationAdmin=true`
attribute. Business reads and writes reject the old layout with
`MIGRATION_REQUIRED`; `GetMigrationStatus` remains available before migration.
The migration is atomic for the current reference layout and cannot be applied
twice. The production endorsement policy must protect governance invocations
and migration in addition to the checks implemented by the chaincode.

Production enrollment certificates should carry a stable `oan.actorId`
attribute. When present, the contract identifies an actor as
`<MSPID>:<oan.actorId>` so routine certificate renewal does not invalidate
committee membership or publication authority. Falling back to Fabric's full
client ID is retained only for existing local fixtures and legacy states.
