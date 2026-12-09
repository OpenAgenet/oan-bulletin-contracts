# OAN Bulletin Conformance Vectors

These vectors define logical cross-platform expectations without requiring
byte-identical transaction encodings, addresses, state IDs, or parameter
digests. Each implementation maps the symbolic actors to its native identity
type and computes commitments with its documented platform encoding.

`revocation-vectors.json` covers the common credential-revocation lifecycle:
global enablement, issuer-generation creation, publication-mode changes,
minimal events, stale versions, unauthorized writers, governance deactivation,
and creation of a new generation after revocation.

`action-codes.json` is the machine-readable numbering contract, while
`revocation-event.schema.json` fixes the normalized three-field event shape
used by indexers and cross-platform test reports.
`revocation-vectors.schema.json` fixes the fixture envelope, baseline marker,
unique case identifier field, and permitted expectation fields.

Platform tests may consume these vectors directly or reproduce the same cases
with native fixtures. A conforming implementation must preserve the listed
state transitions, failure classes, event field set, and sequence behavior.
