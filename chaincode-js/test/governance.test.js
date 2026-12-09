// Copyright (c) 2026 OpenAgenet contributors
//
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { BulletinStateMachine, C } = require('../lib/governance');

const metas = ['meta1', 'meta2', 'meta3', 'meta4'];
const admins = ['admin1', 'admin2', 'admin3', 'admin4'];
const baseProposal = (overrides = {}) => ({
  committeeType: C.COMMITTEE_ADMIN,
  actionType: C.ACTION_REGISTRAR_AUTHORIZE,
  targetAddress: 'registrar-account',
  targetDid: 'did:oan:registrar:one',
  subjectType: C.SUBJECT_REGISTRAR,
  authorizedDomains: ['example.com'],
  policyHash: 'policy', metadataHash: 'metadata', paramsHash: 'params',
  effectiveFromMs: 0, subjectExpiryMs: 0, thresholdValue: 0,
  ...overrides,
});

test('shared conformance action and mode numbers match the Fabric implementation', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'conformance', 'action-codes.json'), 'utf8'));
  const vectors = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'conformance', 'revocation-vectors.json'), 'utf8'));
  assert.equal(C.ACTION_ROOT_REVOCATION_ADDRESS_SET, manifest.revocationActions.rootAddressSet);
  assert.equal(C.ACTION_ISSUER_REVOCATION_DISABLE, manifest.revocationActions.issuerDisable);
  assert.equal(C.REVOCATION_MODE_ROOT_PROXY, manifest.publishModes.rootProxy);
  assert.equal(C.REVOCATION_MODE_ISSUER_DIRECT, manifest.publishModes.issuerDirect);
  assert.equal(vectors.baselineVersion, 'sui-3cb3d55');
  assert.equal(new Set(vectors.cases.map((item) => item.caseId)).size, vectors.cases.length);
  assert.deepEqual(vectors.eventFields, ['issuerStateId', 'credentialIdDigest', 'issuerSequence']);
  const ethereumSource = fs.readFileSync(path.join(__dirname, '..', '..', 'Ethereum', 'contracts', 'OanBulletin.sol'), 'utf8');
  const astronSource = fs.readFileSync(path.join(__dirname, '..', '..', 'Astron', 'javascript', 'src', 'oan_bulletin.js'), 'utf8');
  for (const [name, value] of Object.entries(manifest.revocationActions)) {
    const constant = ({ rootAddressSet: 'ACTION_ROOT_REVOCATION_ADDRESS_SET', rootAddressDisable: 'ACTION_ROOT_REVOCATION_ADDRESS_DISABLE', rootStateCreate: 'ACTION_ROOT_ISSUER_STATE_CREATE', issuerRootProxy: 'ACTION_ISSUER_ROOT_PROXY', issuerRootOrIssuer: 'ACTION_ISSUER_ROOT_OR_ISSUER', issuerDirect: 'ACTION_ISSUER_DIRECT', issuerDisable: 'ACTION_ISSUER_REVOCATION_DISABLE' })[name];
    assert.match(ethereumSource, new RegExp(`${constant}\\s*=\\s*${value}\\s*;`));
    assert.match(astronSource, new RegExp(`${constant}\\s*=\\s*${value}\\s*;`));
  }
});

test('admin votes authorize and then suspend a registrar', () => {
  const state = BulletinStateMachine.initialize('did:oan:root', metas, admins, 3);
  const id = BulletinStateMachine.createProposal(state, baseProposal(), 'admin1', 1000);
  for (const actor of admins.slice(0, 3)) BulletinStateMachine.vote(state, id, true, actor, 1000);
  const event = BulletinStateMachine.refreshProposalStatus(state, id, 1000);
  assert.equal(event.sequence, 1);
  assert.deepEqual(BulletinStateMachine.subjectSnapshot(state, C.SUBJECT_REGISTRAR, 'did:oan:registrar:one', 1000), {
    exists: true, authorized: true, status: C.SUBJECT_ACTIVE, version: 1, effectiveFromMs: 0, expiresAtMs: 0,
  });

  const updateId = BulletinStateMachine.createProposal(state, baseProposal({ actionType: C.ACTION_REGISTRAR_DOMAINS_UPDATE, authorizedDomains: ['api.example.com', 'example.com'], policyHash: 'policy-2' }), 'admin1', 1001);
  for (const actor of admins.slice(0, 3)) BulletinStateMachine.vote(state, updateId, true, actor, 1001);
  BulletinStateMachine.refreshProposalStatus(state, updateId, 1001);
  assert.deepEqual(state.subjects['1:did:oan:registrar:one'].authorizedDomains, ['api.example.com', 'example.com']);
  assert.equal(state.subjects['1:did:oan:registrar:one'].version, 2);

  const suspendId = BulletinStateMachine.createProposal(state, baseProposal({ actionType: C.ACTION_REGISTRAR_SUSPEND, authorizedDomains: [] }), 'admin1', 1002);
  for (const actor of admins.slice(0, 3)) BulletinStateMachine.vote(state, suspendId, true, actor, 1002);
  BulletinStateMachine.refreshProposalStatus(state, suspendId, 1002);
  const snapshot = BulletinStateMachine.subjectSnapshot(state, C.SUBJECT_REGISTRAR, 'did:oan:registrar:one', 1002);
  assert.equal(snapshot.status, C.SUBJECT_SUSPENDED);
  assert.equal(snapshot.authorized, false);
  assert.equal(snapshot.version, 3);
});

test('stale approved proposals are rejected instead of mutating invalid state', () => {
  const state = BulletinStateMachine.initialize('did:oan:root', metas, admins, 3);
  const first = BulletinStateMachine.createProposal(state, baseProposal(), 'admin1', 2000);
  const stale = BulletinStateMachine.createProposal(state, baseProposal(), 'admin2', 2000);
  for (const actor of admins.slice(0, 3)) {
    BulletinStateMachine.vote(state, first, true, actor, 2000);
    BulletinStateMachine.vote(state, stale, true, actor, 2000);
  }
  BulletinStateMachine.refreshProposalStatus(state, first, 2000);
  BulletinStateMachine.refreshProposalStatus(state, stale, 2000);
  assert.equal(state.proposals.find((p) => p.proposalId === stale).status, C.PROPOSAL_REJECTED);
});

test('canonical domain validation rejects uppercase and unsorted domains', () => {
  const state = BulletinStateMachine.initialize('did:oan:root', metas, admins, 3);
  assert.throws(() => BulletinStateMachine.createProposal(state, baseProposal({ authorizedDomains: ['Example.com'] }), 'admin1', 3000), /canonical/);
  assert.throws(() => BulletinStateMachine.createProposal(state, baseProposal({ authorizedDomains: ['z.example', 'a.example'] }), 'admin1', 3000), /unsorted/);
});

test('lowering the admin threshold does not change an existing proposal snapshot', () => {
  const state = BulletinStateMachine.initialize('did:oan:root', metas, admins, 3);
  const subjectProposal = BulletinStateMachine.createProposal(state, baseProposal(), 'admin1', 4000);
  const thresholdProposal = BulletinStateMachine.createProposal(state, baseProposal({
    committeeType: C.COMMITTEE_META_ADMIN,
    actionType: C.ACTION_ADMIN_THRESHOLD_UPDATE,
    targetAddress: '', targetDid: '', subjectType: C.SUBJECT_NONE,
    authorizedDomains: [], thresholdValue: 1,
  }), 'meta1', 4000);
  for (const actor of metas.slice(0, 3)) BulletinStateMachine.vote(state, thresholdProposal, true, actor, 4000);
  BulletinStateMachine.refreshProposalStatus(state, thresholdProposal, 4000);
  assert.equal(state.adminThreshold, 1);

  BulletinStateMachine.vote(state, subjectProposal, true, 'admin1', 4000);
  BulletinStateMachine.refreshProposalStatus(state, subjectProposal, 4000);
  assert.equal(state.proposals.find((p) => p.proposalId === subjectProposal).status, C.PROPOSAL_PENDING);
  assert.equal(state.proposals.find((p) => p.proposalId === subjectProposal).requiredApprovals, 3);
});

test('root DID rotation uses the meta committee and preserves the previous root in the event', () => {
  const state = BulletinStateMachine.initialize('did:oan:root', metas, admins, 3);
  const id = BulletinStateMachine.createProposal(state, baseProposal({
    committeeType: C.COMMITTEE_META_ADMIN,
    actionType: C.ACTION_ROOT_DID_ROTATE,
    targetAddress: '', targetDid: 'did:oan:root:next', subjectType: C.SUBJECT_NONE,
    authorizedDomains: [],
  }), 'meta1', 5000);
  for (const actor of metas.slice(0, 3)) BulletinStateMachine.vote(state, id, true, actor, 5000);
  const event = BulletinStateMachine.refreshProposalStatus(state, id, 5000);
  assert.equal(state.rootAuthorityDid, 'did:oan:root:next');
  assert.equal(event.rootAuthorityDid, 'did:oan:root');
  assert.equal(event.subjectDid, 'did:oan:root:next');
});

test('revocation governance creates a generation and emits minimal monotonic events', () => {
  const state = BulletinStateMachine.initialize('did:oan:root', metas, admins, 3);
  const hash = (action, subject, did, auth, config) => BulletinStateMachine.revocationParamsHash(action, subject, did, auth, config);
  const configure = BulletinStateMachine.createProposal(state, baseProposal({
    committeeType: C.COMMITTEE_META_ADMIN, actionType: C.ACTION_ROOT_REVOCATION_ADDRESS_SET,
    targetAddress: 'root-writer', targetDid: 'did:oan:root', subjectType: C.SUBJECT_NONE,
    authorizedDomains: [], paramsHash: hash(61, 0, 'did:oan:root', 0, 0),
  }), 'meta1', 6000);
  for (const actor of metas.slice(0, 3)) BulletinStateMachine.vote(state, configure, true, actor, 6000);
  BulletinStateMachine.executeRevocationGlobalUpdate(state, configure, 0, 0, 6000);
  assert.equal(state.revocationConfig.configVersion, 1);

  const create = BulletinStateMachine.createProposal(state, baseProposal({
    committeeType: C.COMMITTEE_META_ADMIN, actionType: C.ACTION_ROOT_ISSUER_STATE_CREATE,
    targetAddress: '', targetDid: 'did:oan:root', subjectType: C.SUBJECT_NONE,
    authorizedDomains: [], paramsHash: hash(63, 0, 'did:oan:root', 1, 0),
  }), 'meta1', 6001);
  for (const actor of metas.slice(0, 3)) BulletinStateMachine.vote(state, create, true, actor, 6001);
  const stateId = BulletinStateMachine.executeRevocationStateCreate(state, create, 1, 0, 6001).stateId;
  assert.throws(() => BulletinStateMachine.publishCredentialRevoked(state, stateId, '00', 'root-writer', 6002), /digest/);
  assert.throws(() => BulletinStateMachine.publishCredentialRevoked(state, stateId, 'ab'.repeat(31), 'root-writer', 6002), /digest/);
  assert.throws(() => BulletinStateMachine.publishCredentialRevoked(state, stateId, 'ab'.repeat(33), 'root-writer', 6002), /digest/);
  const first = BulletinStateMachine.publishCredentialRevoked(state, stateId, 'ab'.repeat(32), 'root-writer', 6002);
  const second = BulletinStateMachine.publishCredentialRevoked(state, stateId, 'cd'.repeat(32), 'root-writer', 6003);
  assert.deepEqual(Object.keys(first), ['issuerStateId', 'credentialIdDigest', 'issuerSequence']);
  assert.equal(first.issuerSequence, 1);
  assert.equal(second.issuerSequence, 2);
});

test('direct issuer mode rejects the root writer and subject revocation disables publishing', () => {
  const state = BulletinStateMachine.initialize('did:oan:root', metas, admins, 3);
  const hash = BulletinStateMachine.revocationParamsHash.bind(BulletinStateMachine);
  const configure = BulletinStateMachine.createProposal(state, baseProposal({ committeeType: 1, actionType: 61, targetAddress: 'root-writer', targetDid: 'did:oan:root', subjectType: 0, authorizedDomains: [], paramsHash: hash(61, 0, 'did:oan:root', 0, 0) }), 'meta1', 7000);
  for (const actor of metas.slice(0, 3)) BulletinStateMachine.vote(state, configure, true, actor, 7000);
  BulletinStateMachine.executeRevocationGlobalUpdate(state, configure, 0, 0, 7000);
  const authorize = BulletinStateMachine.createProposal(state, baseProposal({ subjectExpiryMs: 7007 }), 'admin1', 7001);
  for (const actor of admins.slice(0, 3)) BulletinStateMachine.vote(state, authorize, true, actor, 7001);
  BulletinStateMachine.refreshProposalStatus(state, authorize, 7001);
  const create = BulletinStateMachine.createProposal(state, baseProposal({ actionType: 71, targetAddress: '', authorizedDomains: [], paramsHash: hash(71, 1, 'did:oan:registrar:one', 1, 0) }), 'admin1', 7002);
  for (const actor of admins.slice(0, 3)) BulletinStateMachine.vote(state, create, true, actor, 7002);
  const stateId = BulletinStateMachine.executeRevocationStateCreate(state, create, 1, 0, 7002).stateId;
  const direct = BulletinStateMachine.createProposal(state, baseProposal({ actionType: 73, targetAddress: 'issuer-writer', authorizedDomains: [], paramsHash: hash(73, 1, 'did:oan:registrar:one', 1, 1) }), 'admin1', 7003);
  for (const actor of admins.slice(0, 3)) BulletinStateMachine.vote(state, direct, true, actor, 7003);
  BulletinStateMachine.executeRevocationStateUpdate(state, stateId, direct, 1, 1, 7003);
  assert.throws(() => BulletinStateMachine.publishCredentialRevoked(state, stateId, 'ab'.repeat(32), 'root-writer', 7004), /unauthorized/);
  BulletinStateMachine.publishCredentialRevoked(state, stateId, 'ab'.repeat(32), 'issuer-writer', 7004);
  const suspend = BulletinStateMachine.createProposal(state, baseProposal({ actionType: 22, authorizedDomains: [] }), 'admin1', 7005);
  for (const actor of admins.slice(0, 3)) BulletinStateMachine.vote(state, suspend, true, actor, 7005);
  BulletinStateMachine.refreshProposalStatus(state, suspend, 7005);
  assert.throws(() => BulletinStateMachine.publishCredentialRevoked(state, stateId, 'bc'.repeat(32), 'issuer-writer', 7005), /inactive/);
  const recover = BulletinStateMachine.createProposal(state, baseProposal({ actionType: 23, authorizedDomains: [] }), 'admin1', 7006);
  for (const actor of admins.slice(0, 3)) BulletinStateMachine.vote(state, recover, true, actor, 7006);
  BulletinStateMachine.refreshProposalStatus(state, recover, 7006);
  assert.equal(BulletinStateMachine.publishCredentialRevoked(state, stateId, 'bc'.repeat(32), 'issuer-writer', 7006).issuerSequence, 2);
  assert.throws(() => BulletinStateMachine.publishCredentialRevoked(state, stateId, 'bd'.repeat(32), 'issuer-writer', 7007), /inactive/);
  const revoke = BulletinStateMachine.createProposal(state, baseProposal({ actionType: 24, authorizedDomains: [] }), 'admin1', 7007);
  for (const actor of admins.slice(0, 3)) BulletinStateMachine.vote(state, revoke, true, actor, 7007);
  BulletinStateMachine.refreshProposalStatus(state, revoke, 7007);
  assert.throws(() => BulletinStateMachine.publishCredentialRevoked(state, stateId, 'cd'.repeat(32), 'issuer-writer', 7008), /state|inactive/);
});

test('shared mode accepts both writers and disabled state is replaced by a new generation', () => {
  const state = BulletinStateMachine.initialize('did:oan:root', metas, admins, 3);
  const hash = BulletinStateMachine.revocationParamsHash.bind(BulletinStateMachine);
  const approve = (id, voters) => voters.forEach((actor) => BulletinStateMachine.vote(state, id, true, actor, 8000));
  const configure = BulletinStateMachine.createProposal(state, baseProposal({ committeeType: 1, actionType: 61, targetAddress: 'root-writer', targetDid: 'did:oan:root', subjectType: 0, authorizedDomains: [], paramsHash: hash(61, 0, 'did:oan:root', 0, 0) }), 'meta1', 8000);
  approve(configure, metas.slice(0, 3)); BulletinStateMachine.executeRevocationGlobalUpdate(state, configure, 0, 0, 8000);
  const authorize = BulletinStateMachine.createProposal(state, baseProposal(), 'admin1', 8000);
  approve(authorize, admins.slice(0, 3)); BulletinStateMachine.refreshProposalStatus(state, authorize, 8000);
  const create = BulletinStateMachine.createProposal(state, baseProposal({ actionType: 71, targetAddress: '', authorizedDomains: [], paramsHash: hash(71, 1, 'did:oan:registrar:one', 1, 0) }), 'admin1', 8000);
  approve(create, admins.slice(0, 3)); const firstStateId = BulletinStateMachine.executeRevocationStateCreate(state, create, 1, 0, 8000).stateId;
  const shared = BulletinStateMachine.createProposal(state, baseProposal({ actionType: 72, targetAddress: 'issuer-writer', authorizedDomains: [], paramsHash: hash(72, 1, 'did:oan:registrar:one', 1, 1) }), 'admin1', 8000);
  approve(shared, admins.slice(0, 3)); BulletinStateMachine.executeRevocationStateUpdate(state, firstStateId, shared, 1, 1, 8000);
  assert.equal(BulletinStateMachine.publishCredentialRevoked(state, firstStateId, 'ab'.repeat(32), 'root-writer', 8000).issuerSequence, 1);
  assert.equal(BulletinStateMachine.publishCredentialRevoked(state, firstStateId, 'cd'.repeat(32), 'issuer-writer', 8000).issuerSequence, 2);
  const disable = BulletinStateMachine.createProposal(state, baseProposal({ actionType: 74, targetAddress: '', authorizedDomains: [], paramsHash: hash(74, 1, 'did:oan:registrar:one', 1, 2) }), 'admin1', 8000);
  approve(disable, admins.slice(0, 3)); BulletinStateMachine.executeRevocationStateUpdate(state, firstStateId, disable, 1, 2, 8000);
  const recreate = BulletinStateMachine.createProposal(state, baseProposal({ actionType: 71, targetAddress: '', authorizedDomains: [], paramsHash: hash(71, 1, 'did:oan:registrar:one', 2, 0) }), 'admin1', 8000);
  approve(recreate, admins.slice(0, 3)); const secondStateId = BulletinStateMachine.executeRevocationStateCreate(state, recreate, 2, 0, 8000).stateId;
  assert.notEqual(secondStateId, firstStateId);
  assert.equal(state.issuerRevocationStates[secondStateId].lastSequence, 0);
});

test('proposal expires only after the voting window', () => {
  const state = BulletinStateMachine.initialize('did:oan:root', metas, admins, 3);
  const id = BulletinStateMachine.createProposal(state, baseProposal(), 'admin1', 6000);
  BulletinStateMachine.refreshProposalStatus(state, id, 6000 + C.MAX_VOTING_WINDOW_MS + 1);
  assert.equal(state.proposals.find((p) => p.proposalId === id).status, C.PROPOSAL_EXPIRED);
});

test('a pre-extension bulletin can enable revocation without rewriting governance state', () => {
  const state = BulletinStateMachine.initialize('did:oan:root', metas, admins, 3);
  delete state.revocationConfig;
  delete state.issuerRevocationStates;
  delete state.currentIssuerBindings;
  const paramsHash = BulletinStateMachine.revocationParamsHash(61, 0, 'did:oan:root', 0, 0);
  const id = BulletinStateMachine.createProposal(state, baseProposal({ committeeType: 1, actionType: 61, targetAddress: 'root-writer', targetDid: 'did:oan:root', subjectType: 0, authorizedDomains: [], paramsHash }), 'meta1', 9000);
  for (const actor of metas.slice(0, 3)) BulletinStateMachine.vote(state, id, true, actor, 9000);
  BulletinStateMachine.executeRevocationGlobalUpdate(state, id, 0, 0, 9000);
  assert.equal(state.revocationConfig.enabled, true);
  assert.equal(state.subjects && Object.keys(state.subjects).length, 0);
});

test('global disable follows the Sui baseline and may be repeated with the next config version', () => {
  const state = BulletinStateMachine.initialize('did:oan:root', metas, admins, 3);
  const createAndApprove = (actionType, expectedConfigVersion, targetAddress) => {
    const paramsHash = BulletinStateMachine.revocationParamsHash(actionType, 0, 'did:oan:root', 0, expectedConfigVersion);
    const id = BulletinStateMachine.createProposal(state, baseProposal({ committeeType: 1, actionType, targetAddress, targetDid: 'did:oan:root', subjectType: 0, authorizedDomains: [], paramsHash }), 'meta1', 10000);
    for (const actor of metas.slice(0, 3)) BulletinStateMachine.vote(state, id, true, actor, 10000);
    return id;
  };
  BulletinStateMachine.executeRevocationGlobalUpdate(state, createAndApprove(61, 0, 'root-writer'), 0, 0, 10000);
  BulletinStateMachine.executeRevocationGlobalUpdate(state, createAndApprove(62, 1, ''), 0, 1, 10000);
  BulletinStateMachine.executeRevocationGlobalUpdate(state, createAndApprove(62, 2, ''), 0, 2, 10000);
  assert.equal(state.revocationConfig.enabled, false);
  assert.equal(state.revocationConfig.configVersion, 3);
});

test('revocation routing, parameter commitments, and stale versions fail without partial state', () => {
  const state = BulletinStateMachine.initialize('did:oan:root', metas, admins, 3);
  assert.throws(() => BulletinStateMachine.createProposal(state, baseProposal({ actionType: 71, subjectType: C.SUBJECT_DISCOVERY, targetDid: 'did:oan:discovery:one', targetAddress: '', authorizedDomains: [] }), 'admin1', 11000), /subject/);
  const configureHash = BulletinStateMachine.revocationParamsHash(61, 0, 'did:oan:root', 0, 0);
  const configure = BulletinStateMachine.createProposal(state, baseProposal({ committeeType: 1, actionType: 61, subjectType: 0, targetDid: 'did:oan:root', targetAddress: 'root-writer', authorizedDomains: [], paramsHash: configureHash }), 'meta1', 11000);
  for (const actor of metas.slice(0, 3)) BulletinStateMachine.vote(state, configure, true, actor, 11000);
  BulletinStateMachine.executeRevocationGlobalUpdate(state, configure, 0, 0, 11000);

  const badCreate = BulletinStateMachine.createProposal(state, baseProposal({ committeeType: 1, actionType: 63, subjectType: 0, targetDid: 'did:oan:root', targetAddress: '', authorizedDomains: [], paramsHash: 'not-the-commitment' }), 'meta1', 11000);
  for (const actor of metas.slice(0, 3)) BulletinStateMachine.vote(state, badCreate, true, actor, 11000);
  assert.throws(() => BulletinStateMachine.executeRevocationStateCreate(state, badCreate, 1, 0, 11000), /hash/);
  assert.equal(state.proposals.find((item) => item.proposalId === badCreate).status, C.PROPOSAL_PENDING);
  assert.equal(Object.keys(state.issuerRevocationStates).length, 0);

  const makeUpdate = (writer) => {
    const paramsHash = BulletinStateMachine.revocationParamsHash(61, 0, 'did:oan:root', 0, 1);
    const id = BulletinStateMachine.createProposal(state, baseProposal({ committeeType: 1, actionType: 61, subjectType: 0, targetDid: 'did:oan:root', targetAddress: writer, authorizedDomains: [], paramsHash }), 'meta1', 11000);
    for (const actor of metas.slice(0, 3)) BulletinStateMachine.vote(state, id, true, actor, 11000);
    return id;
  };
  const first = makeUpdate('root-writer-2');
  const stale = makeUpdate('root-writer-stale');
  BulletinStateMachine.executeRevocationGlobalUpdate(state, first, 0, 1, 11000);
  assert.throws(() => BulletinStateMachine.executeRevocationGlobalUpdate(state, stale, 0, 1, 11000), /version/);
  assert.equal(state.revocationConfig.rootPublishAddress, 'root-writer-2');
  assert.equal(state.revocationConfig.configVersion, 2);
  assert.equal(state.proposals.find((item) => item.proposalId === stale).status, C.PROPOSAL_PENDING);
});

test('root DID rotation permanently deactivates the previous Root issuer generation', () => {
  const state = BulletinStateMachine.initialize('did:oan:root', metas, admins, 3);
  const approve = (id) => metas.slice(0, 3).forEach((actor) => BulletinStateMachine.vote(state, id, true, actor, 12000));
  const configure = BulletinStateMachine.createProposal(state, baseProposal({ committeeType: 1, actionType: 61, subjectType: 0, targetDid: 'did:oan:root', targetAddress: 'root-writer', authorizedDomains: [], paramsHash: BulletinStateMachine.revocationParamsHash(61, 0, 'did:oan:root', 0, 0) }), 'meta1', 12000);
  approve(configure); BulletinStateMachine.executeRevocationGlobalUpdate(state, configure, 0, 0, 12000);
  const create = BulletinStateMachine.createProposal(state, baseProposal({ committeeType: 1, actionType: 63, subjectType: 0, targetDid: 'did:oan:root', targetAddress: '', authorizedDomains: [], paramsHash: BulletinStateMachine.revocationParamsHash(63, 0, 'did:oan:root', 1, 0) }), 'meta1', 12000);
  approve(create); const stateId = BulletinStateMachine.executeRevocationStateCreate(state, create, 1, 0, 12000).stateId;
  const rotate = BulletinStateMachine.createProposal(state, baseProposal({ committeeType: 1, actionType: 51, subjectType: 0, targetDid: 'did:oan:root:next', targetAddress: '', authorizedDomains: [] }), 'meta1', 12000);
  approve(rotate); BulletinStateMachine.refreshProposalStatus(state, rotate, 12000);
  assert.equal(Object.values(state.currentIssuerBindings)[0].active, false);
  assert.throws(() => BulletinStateMachine.publishCredentialRevoked(state, stateId, 'ab'.repeat(32), 'root-writer', 12000), /state|inactive/);
});
