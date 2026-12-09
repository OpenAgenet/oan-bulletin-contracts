// Copyright (c) 2026 OpenAgenet contributors
//
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com

'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { OanBulletinContract } = require('../lib/bulletin-contract');
const { BulletinStateMachine } = require('../lib/governance');

function context(identity = 'meta1') {
  const state = new Map();
  const events = [];
  let currentIdentity = identity;
  const attributes = new Map();
  return {
    state,
    events,
    setIdentity: (value) => { currentIdentity = value; },
    setAttribute: (name, value) => attributes.set(name, value),
    ctx: {
      clientIdentity: {
        getID: () => currentIdentity,
        getAttributeValue: (name) => attributes.get(name) || null,
        getMSPID: () => 'Org1MSP',
      },
      stub: {
        getState: async (key) => state.get(key) || Buffer.alloc(0),
        putState: async (key, value) => state.set(key, value),
        deleteState: async (key) => state.delete(key),
        setEvent: (name, payload) => events.push({ name, payload: JSON.parse(payload.toString('utf8')) }),
        getTxTimestamp: () => ({ seconds: 1700000000, nanos: 0 }),
      },
    },
  };
}

test('Fabric adapter initializes once, emits the initialization event, and exposes member state', async () => {
  const contract = new OanBulletinContract();
  const fixture = context();
  await contract.Initialize(
    fixture.ctx,
    'did:oan:root',
    JSON.stringify(['meta1', 'meta2', 'meta3', 'meta4']),
    JSON.stringify(['admin1', 'admin2', 'admin3', 'admin4']),
    '3',
  );
  assert.equal(fixture.events[0].name, 'BulletinInitialized');
  assert.equal(fixture.events[0].payload.publisher, 'meta1');
  assert.equal(await contract.GetMemberStatus(fixture.ctx, '1', 'meta1'), '1');
  assert.equal(await contract.GetSubjectStatus(fixture.ctx, '2', 'did:oan:missing'), '0');
  assert.equal(await contract.GetSubjectDid(fixture.ctx, '2', 'did:oan:missing'), '');
  assert.equal(await contract.SubjectExists(fixture.ctx, '2', 'did:oan:missing'), 'false');
  await assert.rejects(() => contract.Initialize(fixture.ctx, 'did:oan:other', '[]', '[]', '1'), /already initialized/);
});

test('Fabric adapter uses split world-state keys and emits CredentialRevoked', async () => {
  const contract = new OanBulletinContract();
  const fixture = context();
  await contract.Initialize(fixture.ctx, 'did:oan:root', JSON.stringify(['meta1', 'meta2', 'meta3', 'meta4']), JSON.stringify(['admin1', 'admin2', 'admin3', 'admin4']), '3');
  const hash = BulletinStateMachine.revocationParamsHash(61, 0, 'did:oan:root', 0, 0);
  const proposal = { committeeType: 1, actionType: 61, targetAddress: 'root-writer', targetDid: 'did:oan:root', subjectType: 0, authorizedDomains: [], policyHash: '', metadataHash: 'metadata', paramsHash: hash, effectiveFromMs: 0, subjectExpiryMs: 0, thresholdValue: 0 };
  const id = await contract.CreateProposal(fixture.ctx, JSON.stringify(proposal));
  for (const meta of ['meta1', 'meta2', 'meta3']) {
    fixture.setIdentity(meta);
    await contract.Vote(fixture.ctx, id, 'true');
  }
  await contract.ExecuteRevocationGlobalUpdate(fixture.ctx, id, '0', '0');
  const createHash = BulletinStateMachine.revocationParamsHash(63, 0, 'did:oan:root', 1, 0);
  fixture.setIdentity('meta1');
  const createId = await contract.CreateProposal(fixture.ctx, JSON.stringify({ ...proposal, actionType: 63, targetAddress: '', paramsHash: createHash }));
  for (const meta of ['meta1', 'meta2', 'meta3']) {
    fixture.setIdentity(meta);
    await contract.Vote(fixture.ctx, createId, 'true');
  }
  const stateId = await contract.ExecuteRevocationStateCreate(fixture.ctx, createId, '1', '0');
  assert.equal(fixture.events.at(-1).name, 'GovernanceExecution');
  fixture.setIdentity('root-writer');
  const event = JSON.parse(await contract.PublishCredentialRevoked(fixture.ctx, stateId, 'ab'.repeat(32)));
  assert.equal(event.issuerSequence, 1);
  assert.equal(fixture.events.at(-1).name, 'CredentialRevoked');
  const metadata = JSON.parse(fixture.state.get('OAN_BULLETIN').toString('utf8'));
  assert.equal(metadata.storageLayoutVersion, 2);
  assert.equal(Object.hasOwn(metadata, 'proposals'), false);
  assert.equal(Object.hasOwn(metadata, 'metaAdmins'), false);
  assert.equal(Object.hasOwn(metadata, 'revocationConfig'), false);
  assert.ok([...fixture.state.keys()].some((key) => key.startsWith('OAN_MEMBER_')));
  assert.ok(fixture.state.has('OAN_REVOCATION_CONFIG'));
  assert.ok([...fixture.state.keys()].some((key) => key.startsWith('OAN_REVOCATION_STATE_')));
  assert.deepEqual(JSON.parse(await contract.GetIssuerRevocationState(fixture.ctx, 'missing')), { exists: false });
  assert.deepEqual(JSON.parse(await contract.GetCurrentIssuerState(fixture.ctx, '1', 'did:oan:missing')), { exists: false, active: false, stateId: '', authorizationVersion: 0 });
});

test('Fabric actor identity prefers the stable MSP and oan.actorId pair', async () => {
  const contract = new OanBulletinContract();
  const fixture = context('legacy-id');
  fixture.setAttribute('oan.actorId', 'meta1');
  await contract.Initialize(fixture.ctx, 'did:oan:root', JSON.stringify(['Org1MSP:meta1', 'meta2', 'meta3', 'meta4']), JSON.stringify(['admin1', 'admin2', 'admin3', 'admin4']), '3');
  assert.equal(fixture.events[0].payload.publisher, 'Org1MSP:meta1');
  assert.equal(await contract.GetMemberStatus(fixture.ctx, '1', 'Org1MSP:meta1'), '1');
});

test('legacy Fabric state requires an authorized explicit migration and cannot migrate twice', async () => {
  const contract = new OanBulletinContract();
  const fixture = context();
  await contract.Initialize(fixture.ctx, 'did:oan:root', JSON.stringify(['meta1', 'meta2', 'meta3', 'meta4']), JSON.stringify(['admin1', 'admin2', 'admin3', 'admin4']), '3');
  const aggregate = JSON.parse(await contract.GetBulletin(fixture.ctx));
  delete aggregate.schemaVersion;
  fixture.state.set('OAN_BULLETIN', Buffer.from(JSON.stringify(aggregate), 'utf8'));
  fixture.setIdentity('admin1');
  const proposal = JSON.stringify({ committeeType: 2, actionType: 21, targetAddress: 'registrar', targetDid: 'did:oan:registrar:legacy', subjectType: 1, authorizedDomains: ['example.com'], policyHash: 'policy', metadataHash: 'metadata', paramsHash: 'params', effectiveFromMs: 0, subjectExpiryMs: 0, thresholdValue: 0 });
  assert.deepEqual(JSON.parse(await contract.GetMigrationStatus(fixture.ctx)), { initialized: true, required: true, complete: false });
  await assert.rejects(() => contract.CreateProposal(fixture.ctx, proposal), /MIGRATION_REQUIRED/);
  await assert.rejects(() => contract.MigrateStateV2(fixture.ctx), /administrator/);
  fixture.setAttribute('oan.migrationAdmin', 'true');
  await contract.MigrateStateV2(fixture.ctx);
  await assert.rejects(() => contract.MigrateStateV2(fixture.ctx), /already complete/);
  fixture.setAttribute('oan.migrationAdmin', 'false');
  assert.deepEqual(JSON.parse(await contract.GetMigrationStatus(fixture.ctx)), { initialized: true, required: false, complete: true });
  await contract.CreateProposal(fixture.ctx, proposal);
  const migrated = JSON.parse(fixture.state.get('OAN_BULLETIN').toString('utf8'));
  assert.equal(migrated.storageLayoutVersion, 2);
  assert.equal(Object.hasOwn(migrated, 'proposals'), false);
  assert.equal(migrated.indexes.proposals.length, 1);
});
