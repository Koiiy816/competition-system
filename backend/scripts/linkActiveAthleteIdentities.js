const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');
const { buildActiveAthleteIdentityPlan, isIdentityMigrationEligible, digest } = require('../utils/activeAthleteIdentityPlan');
const { identityKey, dateOnly } = require('../utils/athleteIdentityKey');

async function run(mode, filename) {
  if (!['--plan', '--apply-plan', '--verify-plan'].includes(mode) || !filename) throw new Error('Use --plan FILE, --apply-plan FILE or --verify-plan FILE');
  require('dotenv').config({ path: path.join(__dirname, '../config/.env') });
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI is required');
  await mongoose.connect(process.env.MONGO_URI, { autoCreate: false, autoIndex: false });
  try {
    const Competition = require('../models/Competition');
    const Participant = require('../models/Participant');
    const AthleteIdentity = require('../models/AthleteIdentity');
    const readRows = () => Participant.find().select('+trampolineRegistrationKey').sort({ _id: 1 }).lean();
    const competitions = await Competition.find().lean();
    const rows = await readRows();
    const identities = await AthleteIdentity.find().select('+idCard').lean();
    const asJson = value => JSON.parse(JSON.stringify(value));
    const readBusinessSnapshots = async () => {
      const snapshots = [];
      for (const collection of ['schedules', 'results', 'trampolinecombinedruns']) {
        const documents = await mongoose.connection.db.collection(collection).find().sort({ _id: 1 }).toArray();
        snapshots.push({ collection, count: documents.length, hash: digest(asJson(documents)) });
      }
      return snapshots;
    };
    const writePrivate = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });
    if (mode === '--plan') {
      const plan = buildActiveAthleteIdentityPlan(competitions, rows, identities);
      // Keep full originals on the server for verification and rollback, never in console output.
      plan.database = mongoose.connection.name;
      plan.participantSnapshot = rows;
      plan.identitySnapshot = identities;
      plan.snapshotHash = digest(asJson(rows));
      plan.businessSnapshots = await readBusinessSnapshots();
      writePrivate(filename, plan);
      return { mode, database: plan.database, eligibleCompetitions: plan.competitionIds.length,
        updates: plan.updates.length, newIdentities: plan.creates.length, conflicts: plan.conflicts };
    }
    const plan = JSON.parse(fs.readFileSync(filename, 'utf8'));
    if (plan.version !== 1 || plan.database !== mongoose.connection.name) throw new Error('Plan database/version mismatch');
    const findRow = new Map(rows.map(row => [String(row._id), row]));
    const findCompetition = new Map(competitions.map(c => [String(c._id), c]));
    if (mode === '--apply-plan') {
      if (fs.existsSync(filename + '.journal.json')) throw new Error('This plan was already started; verify journal before resuming');
      if (digest(asJson(rows)) !== plan.snapshotHash) throw new Error('Registrations changed after planning; create a new plan');
      if (!Array.isArray(plan.businessSnapshots) || digest(await readBusinessSnapshots()) !== digest(plan.businessSnapshots)) throw new Error('Schedules, results or combined runs changed after planning; create a new plan');
      const proposedNumbers = new Set(plan.creates.map(i => i.number));
      for (const change of plan.updates) {
        const row = findRow.get(change.id);
        if (!row || row.athleteNumber || digest(asJson(row)) !== change.beforeHash
          || !isIdentityMigrationEligible(findCompetition.get(change.competition) || {})) throw new Error(`Stale/ineligible registration: ${change.id}`);
        const identity = identities.find(i => i.number === change.number) || plan.creates.find(i => i.number === change.number);
        if (!identity || String(identity.competition) !== String(row.competition) || identityKey(identity) !== identityKey(row)
          || identity.gender !== row.gender || identity.mergedInto) throw new Error(`Identity mismatch: ${change.id}`);
      }
      for (const identity of plan.creates) {
        if (identities.some(i => i.number === identity.number || (String(i.competition) === identity.competition && i.identityKey === identity.identityKey))) throw new Error('Identity changed since planning');
        await new AthleteIdentity(identity).validate();
      }
      const journal = { plan: path.resolve(filename), startedAt: new Date(), created: [], updated: [], completed: false };
      writePrivate(filename + '.journal.json', journal);
      const checkpoint = () => fs.writeFileSync(filename + '.journal.json', JSON.stringify(journal, null, 2), { mode: 0o600 });
      for (const identity of plan.creates) {
        await AthleteIdentity.create(identity);
        journal.created.push(identity.number); checkpoint();
      }
      for (const change of plan.updates) {
        if (!isIdentityMigrationEligible(await Competition.findById(change.competition).lean())) throw new Error('Competition ended during migration');
        const result = await Participant.updateOne({ _id: change.id, competition: change.competition,
          updatedAt: change.before.updatedAt, athleteNumber: change.before.athleteNumber ?? { $in: [null, ''] } },
        { $set: { athleteNumber: change.number, updatedAt: new Date() } }, { runValidators: true });
        if (result.modifiedCount !== 1) throw new Error(`Concurrent change: ${change.id}; inspect journal`);
        journal.updated.push(change.id); checkpoint();
      }
      journal.completed = true; journal.completedAt = new Date(); checkpoint();
    }
    const after = await readRows();
    const byId = new Map(after.map(r => [String(r._id), asJson(r)]));
    const changes = new Map(plan.updates.map(c => [c.id, c]));
    let verified = 0;
    for (const original of plan.participantSnapshot) {
      const row = byId.get(original._id);
      if (!row) throw new Error(`Registration missing: ${original._id}`);
      const change = changes.get(original._id);
      if (change) {
        if (row.athleteNumber !== change.number) throw new Error(`Number not applied: ${change.id}`);
        const originalBusiness = { ...original }, afterBusiness = { ...row };
        for (const object of [originalBusiness, afterBusiness]) { delete object.athleteNumber; delete object.updatedAt; }
        if (digest(originalBusiness) !== digest(afterBusiness)) throw new Error(`Business data changed: ${change.id}`);
        const identity = await AthleteIdentity.findOne({ number: row.athleteNumber }).select('+idCard').lean();
        if (!identity || identityKey(identity) !== identityKey(row) || identity.gender !== row.gender) throw new Error(`Verification mismatch: ${change.id}`);
        verified++;
      } else if (digest(original) !== digest(row)) throw new Error(`Out-of-scope registration changed: ${original._id}`);
    }
    if (after.length !== plan.participantSnapshot.length) throw new Error('Registration count changed during migration');
    if (!Array.isArray(plan.businessSnapshots) || digest(await readBusinessSnapshots()) !== digest(plan.businessSnapshots)) throw new Error('Schedules, results or combined runs changed during migration');
    return { mode, verified, unchanged: after.length - verified, registrations: after.length,
      businessCollectionsUnchanged: plan.businessSnapshots.map(({ collection, count }) => ({ collection, count })), conflicts: plan.conflicts };
  } finally { await mongoose.disconnect(); }
}
if (require.main === module) run(...process.argv.slice(2)).then(result => console.log(JSON.stringify(result))).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { run };
