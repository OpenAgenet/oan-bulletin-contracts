# OAN Bulletin Contracts

[English](README.md) | [简体中文](README.zh-CN.md)

Blockchain bulletin contracts for OpenAgenet (OAN), an open infrastructure
project for the Internet of Agents (IoA).

This repository contains the on-chain governance contract implementations and
related development packages used to publish OAN bulletin state. The bulletin
provides a blockchain-backed governance source for infrastructure
authorization, network participation, and credential-revocation events.

The bulletin is deliberately narrower than the OAN service network. It records
low-frequency governance decisions and minimal revocation notifications that
must be independently observable; high-frequency registration, discovery,
credential retrieval, package distribution, and business invocation remain in
the off-chain services built for those workloads.

The Sui package is the active production implementation and upgrade reference.
Other chain directories preserve the same governance intent using the storage,
identity, event, time, and hashing mechanisms native to each platform. The
semantic-parity document makes intentional differences explicit rather than
assuming byte-for-byte event or digest equality across chains.

This repository serves contract developers, governance operators, Trust Indexer
maintainers, auditors, and implementers porting the bulletin to another chain.
Applications and ordinary resource owners do not call these contracts directly;
they consume governance projections and Root/Registrar protocol artifacts.

## Current Capabilities

- meta-admin and admin committee governance
- proposal, voting, execution, expiry, and retained history
- Registrar, Discovery, and third-party VC issuer authorization lifecycles
- authorized-domain governance and Root authority rotation
- chained governance execution events
- upgrade-compatible Sui package state
- per-issuer credential-revocation publishing authority
- minimal `CredentialRevoked` events with monotonic issuer sequences
- Root-operated, issuer-operated, and shared revocation publication modes

Governance capabilities cover two committee layers, proposal-time voting
threshold snapshots, bounded pending and retained history, deterministic
execution status, effective and expiry windows, stale-proposal rejection, and
chained execution digests. Infrastructure subject records distinguish
Registrar, Discovery, and VC issuer roles and retain their authorized scopes.

The revocation extension adds publication authority without requiring every
authorized node to deploy a contract. Root can publish on behalf of an issuer by
default; governance can delegate publication to an issuer-owned Sui address or
allow both addresses. The authority can later be returned to Root through the
same governed configuration path.

Each credential revocation event contains only the issuer-state identifier,
credential-identifier digest, and monotonic issuer sequence. Chain-native event
position remains available from the transaction receipt rather than being
duplicated in the payload. No complete VC, subject profile, reason text, or
business record is placed on chain. Re-enabling a revoked credential is not a
state transition: the issuer creates a new credential with a new identifier.

Upgradeability is part of the implemented lifecycle. New behavior is added by
upgrading the Sui package and extending the existing shared governance object,
so committees, proposals, node identities, authorization state, and already
registered resources do not need to be recreated. Indexers accept the original
event type package and the approved upgraded emitting packages.

Cross-chain adapters follow the same state-transition intent, committee rules,
subject types, and event meaning. Platform-specific encoding and digest choices
remain documented and tested within each implementation instead of being hidden
behind an abstraction that would weaken native-chain verification.

The Sui Move package is the production reference implementation. Credential
revocation is event-oriented: the chain publishes the minimum notification
needed by observers, while complete credential records remain with the issuing
Registrar or VC issuer.

OAN is designed to support multiple blockchain environments. Each chain
adapter is kept in its own directory so that chain-specific languages,
deployment tools, package formats, and operational procedures do not leak into
the other implementations.

## Contract Implementations

- `Sui/`: Sui Move bulletin contract package.
- `Ethereum/`: Solidity implementation for Ethereum-compatible networks.
- `Astron/javascript/`: Astron/Xinghuo BIF V8 JavaScript implementation.
- `Astron/solidity/`: Astron Solidity adapter for the shared Solidity
  governance implementation. It must be compiled with the Astron platform
  compiler for production use.
- `chaincode-js/`: Hyperledger Fabric JavaScript chaincode implementation.

The Sui package is the currently used OAN contract. The other projects are
cross-platform implementations of the same governance and revocation model and
currently serve as compatibility references. They include local semantic tests
but no deployment automation or integration with other OAN modules.

See [`SEMANTIC-PARITY.md`](SEMANTIC-PARITY.md) for the shared behavior and the
intentional platform-specific adaptations.

## Repository Boundaries

This repository owns blockchain contract code and chain-specific deployment
artifacts. It does not own:

- Root, Registrar, Discovery, CDN, or Trust Indexer services;
- SDK or website application code;
- private governance keys or service-node identity material;
- production deployment secrets.

The OAN Trust Indexer and OAN service nodes consume the resulting governance
state through their own integration layers. Contract changes must preserve the
documented bulletin event and governance-state contracts used by those
consumers.

## Sui Development

The current Sui package is located at:

```text
Sui/move-package
```

From that directory, use the Sui toolchain to build and test the package:

```powershell
cd Sui/move-package
sui move build
sui move test
```

Published Sui packages are evolved through package upgrades so the existing
governance object, committees, proposals, node identities, and registered
resources continue to be used. Upgrade records and network-specific deployment
material live under the Sui directory; private transaction keys are not stored
in this repository.

Generated Move build output is ignored by the repository-level `.gitignore`.
Network deployment configuration and published package records must be handled
according to the target environment and must not contain private keys.

## Contribution Guidelines

Contract changes should include:

- Move unit tests or equivalent chain-specific tests;
- event and governance-state compatibility review;
- upgrade and migration notes when published package behavior changes;
- updates to the corresponding chain directory documentation.

All contract source files must retain the copyright header used by the Sui
implementation.

Keep chain-specific code inside its chain directory. Shared governance
semantics should be documented explicitly before introducing cross-chain
abstractions.

## License

This repository is licensed under `Apache-2.0`. Brand and official OpenAgenet
(OAN) identity rights are reserved separately.
