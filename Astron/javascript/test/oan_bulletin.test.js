// Copyright (c) 2026 OpenAgenet contributors
//
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com

'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function harness() {
  const storage = new Map();
  const logs = [];
  const Chain = {
    block: { timestamp: 1_700_000_000_000 }, msg: { sender: 'meta1' },
    load: (key) => storage.has(key) ? storage.get(key) : false,
    store: (key, value) => { storage.set(key, value); return true; },
    del: (key) => storage.delete(key),
    tlog: (...args) => { logs.push(args); return true; },
  };
  const Utils = {
    assert: (condition, message) => { if (!condition) throw new Error(message); return true; },
    sha256: (data) => crypto.createHash('sha256').update(data).digest('hex'),
    addressCheck: (value) => typeof value === 'string' && value.length > 0,
  };
  const context = vm.createContext({ Chain, Utils, JSON, Number, String, parseInt });
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'oan_bulletin.js'), 'utf8');
  vm.runInContext(source, context);
  const invoke = (sender, method, params, timestamp = Chain.block.timestamp) => {
    Chain.msg.sender = sender; Chain.block.timestamp = timestamp;
    return context.main(JSON.stringify({ method, params }));
  };
  const query = (method, params = {}) => JSON.parse(context.query(JSON.stringify({ method, params })));
  context.init(JSON.stringify({ rootAuthorityDid: 'did:oan:root', metaAdmins: ['meta1', 'meta2', 'meta3', 'meta4'], admins: ['admin1', 'admin2', 'admin3', 'admin4'], adminThreshold: 3 }));
  const downgradeToV1 = () => {
    const state = JSON.parse(storage.get('oan:bulletin:state'));
    delete state.schemaVersion;
    delete state.revocationConfig;
    storage.set('oan:bulletin:state', JSON.stringify(state));
  };
  return { invoke, query, logs, downgradeToV1 };
}

const registrarProposal = (overrides = {}) => ({
  committeeType: 2, actionType: 21, targetAddress: 'did:bid:registrar',
  targetDid: 'did:oan:registrar:one', subjectType: 1,
  authorizedDomains: ['example.com'], policyHash: 'policy', metadataHash: 'metadata', paramsHash: 'params',
  effectiveFromMs: 0, subjectExpiryMs: 0, thresholdValue: 0, ...overrides,
});

test('admin committee authorizes a registrar and emits a chained event', () => {
  const { invoke, query, logs } = harness();
  const id = invoke('admin1', 'createProposal', registrarProposal());
  for (const admin of ['admin1', 'admin2', 'admin3']) invoke(admin, 'vote', { proposalId: Number(id), approve: true });
  invoke('admin4', 'refreshProposalStatus', { proposalId: Number(id) });
  const subject = query('getSubject', { subjectType: 1, subjectDid: 'did:oan:registrar:one' });
  assert.equal(subject.status, 1);
  assert.equal(subject.version, 1);
  assert.deepEqual(subject.authorizedDomains, ['example.com']);
  assert.equal(logs[0][0], 'BulletinInitialized');
  assert.equal(logs[1][0], 'GovernanceExecution');
  const event = query('getExecutionEvent', { sequence: 1 });
  assert.equal(event.subjectDid, 'did:oan:registrar:one');
  assert.equal(event.subjectStatus, 1);
  assert.equal(query('getProposalStatus', { proposalId: Number(id) }), 2);
  assert.equal(query('getMemberStatus', { committeeType: 2, address: 'admin1' }), 1);
  assert.equal(query('getSubjectVersion', { subjectType: 1, subjectDid: 'did:oan:registrar:one' }), 1);
  assert.deepEqual(query('getSubjectAuthorizedDomains', { subjectType: 1, subjectDid: 'did:oan:registrar:one' }), ['example.com']);
  assert.equal(query('getSubjectStatus', { subjectType: 2, subjectDid: 'did:oan:missing' }), 0);
  assert.equal(query('getSubjectDid', { subjectType: 2, subjectDid: 'did:oan:missing' }), '');
});

test('approved stale authorization is rejected', () => {
  const { invoke, query } = harness();
  const first = Number(invoke('admin1', 'createProposal', registrarProposal()));
  const stale = Number(invoke('admin2', 'createProposal', registrarProposal()));
  for (const admin of ['admin1', 'admin2', 'admin3']) {
    invoke(admin, 'vote', { proposalId: first, approve: true });
    invoke(admin, 'vote', { proposalId: stale, approve: true });
  }
  invoke('admin4', 'refreshProposalStatus', { proposalId: first });
  invoke('admin4', 'refreshProposalStatus', { proposalId: stale });
  assert.equal(query('getProposal', { proposalId: stale }).status, 4);
});

test('domain updates preserve timing and increment the subject version', () => {
  const { invoke, query } = harness();
  const authorize = Number(invoke('admin1', 'createProposal', registrarProposal()));
  for (const admin of ['admin1', 'admin2', 'admin3']) invoke(admin, 'vote', { proposalId: authorize, approve: true });
  invoke('admin4', 'refreshProposalStatus', { proposalId: authorize });

  const update = Number(invoke('admin1', 'createProposal', registrarProposal({ actionType: 25, authorizedDomains: ['api.example.com', 'example.com'], policyHash: 'policy-2' })));
  for (const admin of ['admin1', 'admin2', 'admin3']) invoke(admin, 'vote', { proposalId: update, approve: true });
  invoke('admin4', 'refreshProposalStatus', { proposalId: update });
  const subject = query('getSubject', { subjectType: 1, subjectDid: 'did:oan:registrar:one' });
  assert.deepEqual(subject.authorizedDomains, ['api.example.com', 'example.com']);
  assert.equal(subject.policyHash, 'policy-2');
  assert.equal(subject.version, 2);
});

test('threshold changes do not alter the approval snapshot of an existing proposal', () => {
  const { invoke, query } = harness();
  const subjectId = Number(invoke('admin1', 'createProposal', registrarProposal()));
  const thresholdId = Number(invoke('meta1', 'createProposal', registrarProposal({
    committeeType: 1, actionType: 15, targetAddress: '', targetDid: '',
    subjectType: 0, authorizedDomains: [], thresholdValue: 1,
  })));
  for (const meta of ['meta1', 'meta2', 'meta3']) invoke(meta, 'vote', { proposalId: thresholdId, approve: true });
  invoke('meta4', 'refreshProposalStatus', { proposalId: thresholdId });
  invoke('admin1', 'vote', { proposalId: subjectId, approve: true });
  invoke('admin2', 'refreshProposalStatus', { proposalId: subjectId });
  const proposalState = query('getProposal', { proposalId: subjectId });
  assert.equal(proposalState.requiredApprovals, 3);
  assert.equal(proposalState.status, 1);
});

test('proposal expiration uses the Sui millisecond voting window', () => {
  const { invoke, query } = harness();
  const createdAt = 1_700_000_000_000;
  const id = Number(invoke('admin1', 'createProposal', registrarProposal(), createdAt));
  invoke('admin2', 'refreshProposalStatus', { proposalId: id }, createdAt + 864_000_001);
  assert.equal(query('getProposalStatus', { proposalId: id }), 3);
  assert.deepEqual(query('getIssuerRevocationState', { stateId: 'missing' }), { exists: false });
  assert.deepEqual(query('getCurrentIssuerState', { subjectType: 1, issuerDid: 'did:oan:missing' }), { exists: false, active: false, stateId: '', authorizationVersion: 0 });
});

test('revocation extension creates a root generation and publishes minimal events', () => {
  const { invoke, query, logs } = harness();
  const paramsHash = (action, subject, did, auth, config) => query('revocationParamsHash', { actionType: action, subjectType: subject, targetDid: did, issuerAuthorizationVersion: auth, expectedConfigVersion: config });
  const configure = Number(invoke('meta1', 'createProposal', registrarProposal({
    committeeType: 1, actionType: 61, targetAddress: 'root-writer', targetDid: 'did:oan:root', subjectType: 0,
    authorizedDomains: [], paramsHash: paramsHash(61, 0, 'did:oan:root', 0, 0),
  })));
  for (const meta of ['meta1', 'meta2', 'meta3']) invoke(meta, 'vote', { proposalId: configure, approve: true });
  invoke('meta4', 'executeRevocationGlobalUpdate', { proposalId: configure, issuerAuthorizationVersion: 0, expectedConfigVersion: 0 });
  const create = Number(invoke('meta1', 'createProposal', registrarProposal({
    committeeType: 1, actionType: 63, targetAddress: '', targetDid: 'did:oan:root', subjectType: 0,
    authorizedDomains: [], paramsHash: paramsHash(63, 0, 'did:oan:root', 1, 0),
  })));
  for (const meta of ['meta1', 'meta2', 'meta3']) invoke(meta, 'vote', { proposalId: create, approve: true });
  const stateId = invoke('meta4', 'executeRevocationStateCreate', { proposalId: create, issuerAuthorizationVersion: 1, expectedConfigVersion: 0 });
  assert.throws(() => invoke('intruder', 'publishCredentialRevoked', { stateId, credentialIdDigest: 'ab'.repeat(32) }), /unauthorized/);
  assert.throws(() => invoke('root-writer', 'publishCredentialRevoked', { stateId, credentialIdDigest: 'ab'.repeat(31) }), /digest/);
  assert.throws(() => invoke('root-writer', 'publishCredentialRevoked', { stateId, credentialIdDigest: 'ab'.repeat(33) }), /digest/);
  assert.equal(invoke('root-writer', 'publishCredentialRevoked', { stateId, credentialIdDigest: 'ab'.repeat(32) }), '1');
  assert.equal(query('getIssuerRevocationState', { stateId }).lastSequence, 1);
  const revocationLog = logs.find((entry) => entry[0] === 'CredentialRevoked');
  assert.deepEqual(revocationLog.slice(1), [stateId, 'ab'.repeat(32), '1']);
  for (const expectedConfigVersion of [1, 2]) {
    const disable = Number(invoke('meta1', 'createProposal', registrarProposal({ committeeType: 1, actionType: 62, targetAddress: '', targetDid: 'did:oan:root', subjectType: 0, authorizedDomains: [], paramsHash: paramsHash(62, 0, 'did:oan:root', 0, expectedConfigVersion) })));
    for (const meta of ['meta1', 'meta2', 'meta3']) invoke(meta, 'vote', { proposalId: disable, approve: true });
    invoke('meta4', 'executeRevocationGlobalUpdate', { proposalId: disable, issuerAuthorizationVersion: 0, expectedConfigVersion });
  }
  assert.equal(query('getRevocationConfig').configVersion, 3);
  assert.equal(query('getRevocationConfig').enabled, false);
});

test('issuer-direct mode rejects Root and governance revocation disables the binding', () => {
  const { invoke, query } = harness();
  const hash = (action, subject, did, auth, config) => query('revocationParamsHash', { actionType: action, subjectType: subject, targetDid: did, issuerAuthorizationVersion: auth, expectedConfigVersion: config });
  const approve = (id, voters) => voters.forEach((actor) => invoke(actor, 'vote', { proposalId: id, approve: true }));
  const configure = Number(invoke('meta1', 'createProposal', registrarProposal({ committeeType: 1, actionType: 61, targetAddress: 'root-writer', targetDid: 'did:oan:root', subjectType: 0, authorizedDomains: [], paramsHash: hash(61, 0, 'did:oan:root', 0, 0) })));
  approve(configure, ['meta1', 'meta2', 'meta3']);
  invoke('meta4', 'executeRevocationGlobalUpdate', { proposalId: configure, issuerAuthorizationVersion: 0, expectedConfigVersion: 0 });
  const authorize = Number(invoke('admin1', 'createProposal', registrarProposal()));
  approve(authorize, ['admin1', 'admin2', 'admin3']);
  invoke('admin4', 'refreshProposalStatus', { proposalId: authorize });
  const create = Number(invoke('admin1', 'createProposal', registrarProposal({ actionType: 71, targetAddress: '', authorizedDomains: [], paramsHash: hash(71, 1, 'did:oan:registrar:one', 1, 0) })));
  approve(create, ['admin1', 'admin2', 'admin3']);
  const stateId = invoke('admin4', 'executeRevocationStateCreate', { proposalId: create, issuerAuthorizationVersion: 1, expectedConfigVersion: 0 });
  const direct = Number(invoke('admin1', 'createProposal', registrarProposal({ actionType: 73, targetAddress: 'issuer-writer', authorizedDomains: [], paramsHash: hash(73, 1, 'did:oan:registrar:one', 1, 1) })));
  approve(direct, ['admin1', 'admin2', 'admin3']);
  invoke('admin4', 'executeRevocationStateUpdate', { stateId, proposalId: direct, issuerAuthorizationVersion: 1, expectedConfigVersion: 1 });
  assert.throws(() => invoke('root-writer', 'publishCredentialRevoked', { stateId, credentialIdDigest: 'ab'.repeat(32) }), /unauthorized/);
  assert.equal(invoke('issuer-writer', 'publishCredentialRevoked', { stateId, credentialIdDigest: 'ab'.repeat(32) }), '1');
  const suspend = Number(invoke('admin1', 'createProposal', registrarProposal({ actionType: 22, authorizedDomains: [] })));
  approve(suspend, ['admin1', 'admin2', 'admin3']);
  invoke('admin4', 'refreshProposalStatus', { proposalId: suspend });
  assert.throws(() => invoke('issuer-writer', 'publishCredentialRevoked', { stateId, credentialIdDigest: 'bc'.repeat(32) }), /inactive/);
  const recover = Number(invoke('admin1', 'createProposal', registrarProposal({ actionType: 23, authorizedDomains: [] })));
  approve(recover, ['admin1', 'admin2', 'admin3']);
  invoke('admin4', 'refreshProposalStatus', { proposalId: recover });
  assert.equal(invoke('issuer-writer', 'publishCredentialRevoked', { stateId, credentialIdDigest: 'bc'.repeat(32) }), '2');
  const revoke = Number(invoke('admin1', 'createProposal', registrarProposal({ actionType: 24, authorizedDomains: [] })));
  approve(revoke, ['admin1', 'admin2', 'admin3']);
  invoke('admin4', 'refreshProposalStatus', { proposalId: revoke });
  assert.throws(() => invoke('issuer-writer', 'publishCredentialRevoked', { stateId, credentialIdDigest: 'cd'.repeat(32) }), /state|inactive/);
});

test('revocation routing and commitment failures leave proposals and state unchanged', () => {
  const { invoke, query } = harness();
  assert.throws(() => invoke('admin1', 'createProposal', registrarProposal({ actionType: 71, subjectType: 2, targetDid: 'did:oan:discovery:one', targetAddress: '', authorizedDomains: [] })), /subject/);
  const hash = (action, subject, did, auth, config) => query('revocationParamsHash', { actionType: action, subjectType: subject, targetDid: did, issuerAuthorizationVersion: auth, expectedConfigVersion: config });
  const configure = Number(invoke('meta1', 'createProposal', registrarProposal({ committeeType: 1, actionType: 61, targetAddress: 'root-writer', targetDid: 'did:oan:root', subjectType: 0, authorizedDomains: [], paramsHash: hash(61, 0, 'did:oan:root', 0, 0) })));
  for (const meta of ['meta1', 'meta2', 'meta3']) invoke(meta, 'vote', { proposalId: configure, approve: true });
  invoke('meta4', 'executeRevocationGlobalUpdate', { proposalId: configure, issuerAuthorizationVersion: 0, expectedConfigVersion: 0 });
  const badCreate = Number(invoke('meta1', 'createProposal', registrarProposal({ committeeType: 1, actionType: 63, targetAddress: '', targetDid: 'did:oan:root', subjectType: 0, authorizedDomains: [], paramsHash: 'wrong' })));
  for (const meta of ['meta1', 'meta2', 'meta3']) invoke(meta, 'vote', { proposalId: badCreate, approve: true });
  assert.throws(() => invoke('meta4', 'executeRevocationStateCreate', { proposalId: badCreate, issuerAuthorizationVersion: 1, expectedConfigVersion: 0 }), /hash/);
  assert.equal(query('getProposalStatus', { proposalId: badCreate }), 1);
  assert.deepEqual(query('getCurrentIssuerState', { subjectType: 0, issuerDid: 'did:oan:root' }), { exists: false, active: false, stateId: '', authorizationVersion: 0 });
});

test('legacy JSVM state requires a one-time migration by the designated meta-admin', () => {
  const { invoke, query, downgradeToV1, logs } = harness();
  downgradeToV1();
  assert.deepEqual(query('getMigrationStatus'), { initialized: true, required: true, complete: false });
  assert.throws(() => invoke('admin1', 'createProposal', registrarProposal()), /MIGRATION_REQUIRED/);
  assert.throws(() => invoke('meta2', 'migrateStateV2', {}), /administrator/);
  assert.equal(invoke('meta1', 'migrateStateV2', {}), '2');
  assert.deepEqual(query('getMigrationStatus'), { initialized: true, required: false, complete: true });
  assert.throws(() => invoke('meta1', 'migrateStateV2', {}), /already complete/);
  assert.equal(logs.at(-1)[0], 'StateMigratedV2');
  assert.equal(Number(invoke('admin1', 'createProposal', registrarProposal())), 1);
});
