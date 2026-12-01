const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.join(__dirname, '../config/.env') });
const Competition = require('../models/Competition');
const Participant = require('../models/Participant');
const Schedule = require('../models/Schedule');
const Result = require('../models/Result');
const { buildTrampolineRegistrationRepairPlan } = require('../utils/trampolineRegistrationRepair');

async function main() {
  const [mode, idOrFile, output] = process.argv.slice(2);
  if (!['--plan', '--apply-plan'].includes(mode) || !idOrFile) throw new Error('Use --plan competitionId output.json or --apply-plan backed-up-plan.json');
  await mongoose.connect(process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/competition_system');
  try {
    if (mode === '--plan') {
      if (!output) throw new Error('Specify a private plan file before applying any changes');
      const competition = await Competition.findById(idOrFile).lean();
      if (competition?.sportType !== 'trampoline') throw new Error('Only trampoline competitions may be repaired');
      const rows = await Participant.find({ competition: competition._id, isVirtualTeam: { $ne: true } }).select('+trampolineRegistrationKey').lean();
      const plan = buildTrampolineRegistrationRepairPlan(competition, rows);
      const eligible = [];
      for (const change of plan.updates) {
        const id = change.id;
        if (await Schedule.exists({ competition: competition._id, participants: id })
          || await Result.exists({ competition: competition._id, participant: id })
          || await Participant.exists({ competition: competition._id, isVirtualTeam: true, teamMembers: id })) {
          plan.conflicts.push({ id, reason: '已关联赛程、成绩或集体队伍，不自动迁移' });
        } else eligible.push(change);
      }
      plan.updates = eligible;
      fs.writeFileSync(output, JSON.stringify(plan, null, 2), { mode: 0o600, flag: 'wx' });
      console.log(JSON.stringify({ planFile: output, updates: plan.updates.length, conflicts: plan.conflicts, assignments: plan.updates.map(change => ({ id: change.id, from: change.before.event, to: change.after.event, group: change.after.ageGroup })) }));
      return;
    }
    const plan = JSON.parse(fs.readFileSync(idOrFile, 'utf8'));
    const competition = await Competition.findById(plan.competitionId).lean();
    if (competition?.sportType !== 'trampoline') throw new Error('Invalid competition');
    const rows = await Participant.find({ competition: competition._id, isVirtualTeam: { $ne: true } }).select('+trampolineRegistrationKey').lean();
    const current = buildTrampolineRegistrationRepairPlan(competition, rows);
    const proposed = new Map(current.updates.map(change => [change.id, change]));
    // Validate the complete saved plan before the first write.
    for (const change of plan.updates) {
      if (JSON.stringify(proposed.get(change.id)) !== JSON.stringify(change)) throw new Error(`Registration changed since backup: ${change.id}`);
      if (await Schedule.exists({ competition: competition._id, participants: change.id })
        || await Result.exists({ competition: competition._id, participant: change.id })
        || await Participant.exists({ competition: competition._id, isVirtualTeam: true, teamMembers: change.id })) throw new Error(`Registration became scheduled: ${change.id}`);
    }
    let updated = 0;
    for (const change of plan.updates) {
      const filter = { _id: change.id, competition: competition._id, ...change.before };
      const result = await Participant.updateOne(filter, { $set: { ...change.after, updatedAt: new Date() } });
      if (result.matchedCount !== 1) throw new Error(`Concurrent change after ${updated} updates; remaining records were not changed`);
      updated++;
    }
    console.log(JSON.stringify({ updated, conflicts: plan.conflicts.length, total: rows.length }));
  } finally { await mongoose.disconnect(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
