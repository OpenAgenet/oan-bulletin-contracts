// Copyright (c) 2026 OpenAgenet contributors
//
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com

'use strict';

const crypto = require('node:crypto');
const { Contract } = require('fabric-contract-api');
const { BulletinStateMachine } = require('./governance');

const STATE_KEY = 'OAN_BULLETIN';
const MEMBER_PREFIX = 'OAN_MEMBER_';
const REVOCATION_CONFIG_KEY = 'OAN_REVOCATION_CONFIG';
const PROPOSAL_PREFIX = 'OAN_PROPOSAL_';
const SUBJECT_PREFIX = 'OAN_SUBJECT_';
const REVOCATION_STATE_PREFIX = 'OAN_REVOCATION_STATE_';
const REVOCATION_BINDING_PREFIX = 'OAN_REVOCATION_BINDING_';

class OanBulletinContract extends Contract {
  async Initialize(ctx, rootAuthorityDid, metaAdminsJson, adminsJson, adminThreshold) {
    const existing = await ctx.stub.getState(STATE_KEY);
    if (existing?.length) throw new Error('bulletin already initialized');
    const state = BulletinStateMachine.initialize(rootAuthorityDid, JSON.parse(metaAdminsJson), JSON.parse(adminsJson), Number(adminThreshold));
    await this.#write(ctx, state);
    ctx.stub.setEvent('BulletinInitialized', Buffer.from(JSON.stringify({
      rootAuthorityDid,
      metaAdmins: JSON.parse(metaAdminsJson),
      admins: JSON.parse(adminsJson),
      adminThreshold: Number(adminThreshold),
      publisher: this.#actorId(ctx),
    }), 'utf8'));
    return JSON.stringify(state);
  }

  async CreateProposal(ctx, proposalJson) {
    const state = await this.#read(ctx);
    const id = BulletinStateMachine.createProposal(state, JSON.parse(proposalJson), this.#actorId(ctx), this.#timestampMs(ctx));
    await this.#write(ctx, state);
    return String(id);
  }

  async Vote(ctx, proposalId, approve) {
    const state = await this.#read(ctx);
    BulletinStateMachine.vote(state, Number(proposalId), approve === true || approve === 'true', this.#actorId(ctx), this.#timestampMs(ctx));
    await this.#write(ctx, state);
  }

  async RefreshProposalStatus(ctx, proposalId) {
    const state = await this.#read(ctx);
    const event = BulletinStateMachine.refreshProposalStatus(state, Number(proposalId), this.#timestampMs(ctx));
    await this.#write(ctx, state);
    if (event) ctx.stub.setEvent('GovernanceExecution', Buffer.from(JSON.stringify(event), 'utf8'));
    return JSON.stringify(state.proposals.find((proposal) => proposal.proposalId === Number(proposalId)));
  }

  async ExecuteRevocationGlobalUpdate(ctx, proposalId, issuerAuthorizationVersion, expectedConfigVersion) {
    const state = await this.#read(ctx);
    const event = BulletinStateMachine.executeRevocationGlobalUpdate(state, Number(proposalId), Number(issuerAuthorizationVersion), Number(expectedConfigVersion), this.#timestampMs(ctx));
    await this.#write(ctx, state);
    ctx.stub.setEvent('GovernanceExecution', Buffer.from(JSON.stringify(event), 'utf8'));
  }

  async ExecuteRevocationStateCreate(ctx, proposalId, issuerAuthorizationVersion, expectedConfigVersion) {
    const state = await this.#read(ctx);
    const result = BulletinStateMachine.executeRevocationStateCreate(state, Number(proposalId), Number(issuerAuthorizationVersion), Number(expectedConfigVersion), this.#timestampMs(ctx));
    await this.#write(ctx, state);
    ctx.stub.setEvent('GovernanceExecution', Buffer.from(JSON.stringify(result.event), 'utf8'));
    return result.stateId;
  }

  async ExecuteRevocationStateUpdate(ctx, stateId, proposalId, issuerAuthorizationVersion, expectedConfigVersion) {
    const state = await this.#read(ctx);
    const event = BulletinStateMachine.executeRevocationStateUpdate(state, stateId, Number(proposalId), Number(issuerAuthorizationVersion), Number(expectedConfigVersion), this.#timestampMs(ctx));
    await this.#write(ctx, state);
    ctx.stub.setEvent('GovernanceExecution', Buffer.from(JSON.stringify(event), 'utf8'));
  }

  async PublishCredentialRevoked(ctx, stateId, credentialIdDigest) {
    const state = await this.#read(ctx);
    const event = BulletinStateMachine.publishCredentialRevoked(state, stateId, credentialIdDigest, this.#actorId(ctx), this.#timestampMs(ctx));
    await this.#write(ctx, state);
    ctx.stub.setEvent('CredentialRevoked', Buffer.from(JSON.stringify(event), 'utf8'));
    return JSON.stringify(event);
  }

  async GetRevocationConfig(ctx) { return JSON.stringify((await this.#read(ctx)).revocationConfig); }

  async GetIssuerRevocationState(ctx, stateId) {
    return JSON.stringify((await this.#read(ctx)).issuerRevocationStates[stateId] || { exists: false });
  }

  async GetCurrentIssuerState(ctx, subjectType, issuerDid) {
    const state = await this.#read(ctx);
    const issuerKey = crypto.createHash('sha256').update(issuerDid).digest('hex');
    const binding = state.currentIssuerBindings[`${Number(subjectType)}:${issuerKey}`];
    return JSON.stringify(binding ? { exists: true, ...binding } : { exists: false, active: false, stateId: '', authorizationVersion: 0 });
  }

  async GetBulletin(ctx) { return JSON.stringify(await this.#read(ctx)); }

  async GetMigrationStatus(ctx) {
    const data = await ctx.stub.getState(STATE_KEY);
    if (!data?.length) return JSON.stringify({ initialized: false, required: false, complete: false });
    const stored = JSON.parse(data.toString('utf8'));
    return JSON.stringify({ initialized: true, required: stored.storageLayoutVersion !== 2, complete: stored.storageLayoutVersion === 2 });
  }

  async MigrateStateV2(ctx) {
    const data = await ctx.stub.getState(STATE_KEY);
    if (!data?.length) throw new Error('bulletin not initialized');
    const stored = JSON.parse(data.toString('utf8'));
    if (stored.storageLayoutVersion === 2) throw new Error('migration already complete');
    const migrationAdmin = ctx.clientIdentity.getAttributeValue?.('oan.migrationAdmin') === 'true';
    if (!migrationAdmin) throw new Error('migration administrator required');
    const state = this.#normalizeState(stored);
    await this.#write(ctx, state);
    const event = { schemaVersion: 2, migratedBy: this.#actorId(ctx) };
    ctx.stub.setEvent('StateMigratedV2', Buffer.from(JSON.stringify(event), 'utf8'));
    return JSON.stringify(event);
  }

  async GetProposal(ctx, proposalId) {
    const state = await this.#read(ctx);
    const proposal = state.proposals.find((item) => item.proposalId === Number(proposalId));
    if (!proposal) throw new Error('proposal not found');
    return JSON.stringify(proposal);
  }

  async GetProposalStatus(ctx, proposalId) {
    return String(JSON.parse(await this.GetProposal(ctx, proposalId)).status);
  }

  async GetMemberStatus(ctx, committeeType, identity) {
    const state = await this.#read(ctx);
    const type = Number(committeeType);
    const members = type === 1 ? state.metaAdmins : type === 2 ? state.admins : null;
    if (!members) throw new Error('invalid committee');
    const member = members.find((item) => item.id === identity);
    if (!member) throw new Error('member not found');
    return String(member.status);
  }

  async GetSubject(ctx, subjectType, subjectDid) {
    const state = await this.#read(ctx);
    return JSON.stringify(state.subjects[`${Number(subjectType)}:${subjectDid}`] || null);
  }

  async GetSubjectStatus(ctx, subjectType, subjectDid) {
    const subject = JSON.parse(await this.GetSubject(ctx, subjectType, subjectDid));
    return String(subject ? subject.status : 0);
  }

  async GetSubjectVersion(ctx, subjectType, subjectDid) {
    const subject = JSON.parse(await this.GetSubject(ctx, subjectType, subjectDid));
    return String(subject ? subject.version : 0);
  }

  async GetSubjectDomainCount(ctx, subjectType, subjectDid) {
    const subject = JSON.parse(await this.GetSubject(ctx, subjectType, subjectDid));
    return String(subject ? subject.authorizedDomains.length : 0);
  }

  async SubjectExists(ctx, subjectType, subjectDid) {
    return String(JSON.parse(await this.GetSubject(ctx, subjectType, subjectDid)) !== null);
  }

  async GetSubjectDid(ctx, subjectType, subjectDid) {
    const subject = JSON.parse(await this.GetSubject(ctx, subjectType, subjectDid));
    return subject ? subject.subjectDid : '';
  }

  async GetSubjectPolicyHash(ctx, subjectType, subjectDid) {
    const subject = JSON.parse(await this.GetSubject(ctx, subjectType, subjectDid));
    return subject ? subject.policyHash : '';
  }

  async GetSubjectMetadataHash(ctx, subjectType, subjectDid) {
    const subject = JSON.parse(await this.GetSubject(ctx, subjectType, subjectDid));
    return subject ? subject.metadataHash : '';
  }

  async GetSubjectAuthorizedDomains(ctx, subjectType, subjectDid) {
    const subject = JSON.parse(await this.GetSubject(ctx, subjectType, subjectDid));
    return JSON.stringify(subject ? subject.authorizedDomains : []);
  }

  async GetSubjectAuthorizationAt(ctx, subjectType, subjectDid, atMs) {
    const state = await this.#read(ctx);
    return JSON.stringify(BulletinStateMachine.subjectSnapshot(state, Number(subjectType), subjectDid, Number(atMs)));
  }

  async RegistrarIsAuthorizedAt(ctx, subjectDid, atMs) {
    return String(JSON.parse(await this.GetSubjectAuthorizationAt(ctx, 1, subjectDid, atMs)).authorized);
  }

  async DiscoveryIsAuthorizedAt(ctx, subjectDid, atMs) {
    return String(JSON.parse(await this.GetSubjectAuthorizationAt(ctx, 2, subjectDid, atMs)).authorized);
  }

  async VcIssuerIsAuthorizedAt(ctx, subjectDid, atMs) {
    return String(JSON.parse(await this.GetSubjectAuthorizationAt(ctx, 3, subjectDid, atMs)).authorized);
  }

  async #read(ctx) {
    const data = await ctx.stub.getState(STATE_KEY);
    if (!data?.length) throw new Error('bulletin not initialized');
    const stored = JSON.parse(data.toString('utf8'));
    if (stored.storageLayoutVersion !== 2) throw new Error('MIGRATION_REQUIRED: run MigrateStateV2');
    const indexes = stored.indexes;
    delete stored.storageLayoutVersion;
    delete stored.indexes;
    stored.metaAdmins = [];
    for (const item of indexes.metaAdmins) stored.metaAdmins.push(await this.#readJson(ctx, item.storageKey));
    stored.admins = [];
    for (const item of indexes.admins) stored.admins.push(await this.#readJson(ctx, item.storageKey));
    stored.proposals = [];
    for (const id of indexes.proposals) stored.proposals.push(await this.#readJson(ctx, `${PROPOSAL_PREFIX}${id}`));
    stored.subjects = {};
    for (const item of indexes.subjects) stored.subjects[item.logicalKey] = await this.#readJson(ctx, item.storageKey);
    stored.issuerRevocationStates = {};
    for (const item of indexes.issuerStates) stored.issuerRevocationStates[item.logicalKey] = await this.#readJson(ctx, item.storageKey);
    stored.currentIssuerBindings = {};
    for (const item of indexes.issuerBindings) stored.currentIssuerBindings[item.logicalKey] = await this.#readJson(ctx, item.storageKey);
    stored.revocationConfig = await this.#readJson(ctx, REVOCATION_CONFIG_KEY);
    return this.#normalizeState(stored);
  }

  async #write(ctx, state) {
    const previous = await ctx.stub.getState(STATE_KEY);
    let previousProposalIds = [];
    if (previous?.length) {
      const previousMetadata = JSON.parse(previous.toString('utf8'));
      if (previousMetadata.storageLayoutVersion === 2) previousProposalIds = previousMetadata.indexes?.proposals || [];
    }
    const indexes = { metaAdmins: [], admins: [], proposals: [], subjects: [], issuerStates: [], issuerBindings: [] };
    for (const member of state.metaAdmins || []) {
      const storageKey = `${MEMBER_PREFIX}1_${this.#keyDigest(member.id)}`;
      indexes.metaAdmins.push({ storageKey });
      await this.#writeJson(ctx, storageKey, member);
    }
    for (const member of state.admins || []) {
      const storageKey = `${MEMBER_PREFIX}2_${this.#keyDigest(member.id)}`;
      indexes.admins.push({ storageKey });
      await this.#writeJson(ctx, storageKey, member);
    }
    for (const proposal of state.proposals || []) {
      indexes.proposals.push(proposal.proposalId);
      await this.#writeJson(ctx, `${PROPOSAL_PREFIX}${proposal.proposalId}`, proposal);
    }
    for (const [logicalKey, value] of Object.entries(state.subjects || {})) {
      const storageKey = `${SUBJECT_PREFIX}${this.#keyDigest(logicalKey)}`;
      indexes.subjects.push({ logicalKey, storageKey });
      await this.#writeJson(ctx, storageKey, value);
    }
    for (const [logicalKey, value] of Object.entries(state.issuerRevocationStates || {})) {
      const storageKey = `${REVOCATION_STATE_PREFIX}${logicalKey}`;
      indexes.issuerStates.push({ logicalKey, storageKey });
      await this.#writeJson(ctx, storageKey, value);
    }
    for (const [logicalKey, value] of Object.entries(state.currentIssuerBindings || {})) {
      const storageKey = `${REVOCATION_BINDING_PREFIX}${this.#keyDigest(logicalKey)}`;
      indexes.issuerBindings.push({ logicalKey, storageKey });
      await this.#writeJson(ctx, storageKey, value);
    }
    const metadata = { ...state, storageLayoutVersion: 2, indexes };
    delete metadata.metaAdmins;
    delete metadata.admins;
    delete metadata.proposals;
    delete metadata.subjects;
    delete metadata.issuerRevocationStates;
    delete metadata.currentIssuerBindings;
    delete metadata.revocationConfig;
    await this.#writeJson(ctx, REVOCATION_CONFIG_KEY, state.revocationConfig);
    await this.#writeJson(ctx, STATE_KEY, metadata);
    if (ctx.stub.deleteState) {
      const retained = new Set(indexes.proposals.map(String));
      for (const id of previousProposalIds) {
        if (!retained.has(String(id))) await ctx.stub.deleteState(`${PROPOSAL_PREFIX}${id}`);
      }
    }
  }

  async #readJson(ctx, key) {
    const data = await ctx.stub.getState(key);
    if (!data?.length) throw new Error(`bulletin state missing: ${key}`);
    return JSON.parse(data.toString('utf8'));
  }

  async #writeJson(ctx, key, value) { await ctx.stub.putState(key, Buffer.from(JSON.stringify(value), 'utf8')); }

  #keyDigest(value) { return crypto.createHash('sha256').update(value).digest('hex'); }

  #normalizeState(state) {
    if (!state.schemaVersion) state.schemaVersion = 2;
    if (!state.revocationConfig) state.revocationConfig = { exists: false, enabled: false, rootPublishAddress: '', configVersion: 0 };
    if (!state.issuerRevocationStates) state.issuerRevocationStates = {};
    if (!state.currentIssuerBindings) state.currentIssuerBindings = {};
    return state;
  }

  #actorId(ctx) {
    const actorId = ctx.clientIdentity.getAttributeValue?.('oan.actorId');
    if (actorId) {
      const mspId = ctx.clientIdentity.getMSPID?.();
      if (!mspId) throw new Error('missing MSP identity');
      if (actorId !== actorId.trim() || mspId !== mspId.trim()) throw new Error('invalid stable actor identity');
      return `${mspId}:${actorId}`;
    }
    return ctx.clientIdentity.getID();
  }

  #timestampMs(ctx) {
    const timestamp = ctx.stub.getTxTimestamp();
    const seconds = typeof timestamp.seconds === 'object' ? Number(timestamp.seconds.toString()) : Number(timestamp.seconds);
    return seconds * 1000 + Math.floor(Number(timestamp.nanos || 0) / 1_000_000);
  }
}

module.exports = { OanBulletinContract };
