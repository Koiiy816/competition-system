const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createFixture } = require('../identityFixture');
const { buildTrampolineCompetition } = require('../../data/trampoline2026');

test('identity backfill preserves combined-run rosters, schedule references and existing results', async () => {
  const f = await createFixture();
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'combined-identity-compat-'));
  try {
    const Competition = require('../../models/Competition');
    const Schedule = require('../../models/Schedule');
    const CombinedRun = require('../../models/TrampolineCombinedRun');
    const Result = require('../../models/Result');
    f.users.organization.sportTypes = ['trampoline'];
    await f.users.organization.save();
    const competition = await Competition.create({ ...buildTrampolineCompetition(f.users.admin._id), status: 'registration',
      startDate: new Date(Date.now() + 86400000), endDate: new Date(Date.now() + 172800000) });
    const base = { competition: competition.id, user: f.users.organization.id, name: 'Identity athlete A',
      schoolName: 'Compatibility school', gender: 'female', birthDate: '2018-01-01', idCard: 'COMPAT-A',
      type: 'individual', checkInStatus: 'checked', isCheckedIn: true };
    const identity = await f.AthleteIdentity.create({ ...base, number: 'AT-compat-existing', requestKey: 'compat-existing' });
    await f.Participant.create({ ...base, athleteNumber: identity.number, event: '小网女子个人' });
    const people = await Promise.all([
      f.Participant.create({ ...base, event: '大网个人', ageGroup: 'U8组' }),
      f.Participant.create({ ...base, name: 'Identity athlete B', birthDate: '2016-01-01', idCard: 'COMPAT-B', event: '大网个人', ageGroup: 'U10组' })
    ]);
    const schedules = await Promise.all(people.map((p, index) => Schedule.create({ competition: competition.id,
      name: `${index ? 'U10' : 'U8'}组 大网个人`, startTime: new Date(), endTime: new Date(), location: 'Compatibility court',
      judgeCount: 7, participants: [p.id] })));
    const run = await CombinedRun.create({ competition: competition.id, name: 'Female combined run', gender: 'female',
      scheduleDate: '2026-12-06', timeSlot: '下午', court: 'Court A', orderMode: 'mixed',
      groups: [1, 0].map(i => ({ schedule: schedules[i].id, participants: [people[i].id] })),
      performanceOrder: [0, 1].map(i => ({ schedule: schedules[i].id, participant: people[i].id })) });
    await Promise.all(people.map((p, index) => Result.create({ competition: competition.id, schedule: schedules[index].id,
      participant: p.id, submittedBy: f.users.admin.id, status: 'verified', score: 30 + index,
      details: { scoringType: 'large', routines: [{ score: 15 }, { score: 15 + index }] } })));
    const snapshots = async () => Promise.all([Schedule, CombinedRun, Result].map(async model =>
      JSON.stringify(await model.find({ competition: competition.id }).sort({ _id: 1 }).lean())));
    const before = await snapshots();
    const plan = path.join(directory, 'plan.json');
    const invoke = async mode => {
      const result = await promisify(execFile)(process.execPath,
        [path.resolve(__dirname, '../../scripts/linkActiveAthleteIdentities.js'), mode, plan],
        { env: { ...process.env, MONGO_URI: f.uri }, timeout: 30000 });
      return JSON.parse(result.stdout.trim().split('\n').at(-1));
    };
    const preview = await invoke('--plan');
    assert.equal(preview.updates, 2);
    assert.equal(preview.newIdentities, 1);
    assert.deepEqual(preview.conflicts, []);
    // A separate editor changing a run after preview must block this plan.
    const originalRun = await CombinedRun.findById(run.id).lean();
    await CombinedRun.updateOne({ _id: run.id }, { $set: { order: 99 } });
    await assert.rejects(invoke('--apply-plan'), /Schedules, results or combined runs changed after planning/);
    await CombinedRun.collection.replaceOne({ _id: originalRun._id }, originalRun);
    assert.equal((await invoke('--apply-plan')).verified, 2);
    assert.equal((await invoke('--verify-plan')).verified, 2);
    assert.deepEqual(await snapshots(), before);
    const all = await f.Participant.find({ competition: competition.id }).lean();
    assert.equal(all.length, 3);
    assert.equal(new Set(all.map(p => p.athleteNumber)).size, 2);
    assert.equal(all.find(p => String(p._id) === people[0].id).athleteNumber, identity.number);
    const registrations = await f.request(`/competitions/${competition.id}/participants`);
    assert.equal(registrations.status, 200);
    assert.equal(registrations.body.total, 3);
    assert.equal(registrations.body.uniqueParticipantTotal, 2);
    assert.equal(registrations.body.unlinkedRegistrationTotal, 0);
    const list = await f.request(`/competitions/${competition.id}/schedules`);
    assert.equal(list.status, 200);
    assert.equal(list.body.data.length, 2);
    assert.deepEqual(list.body.data.flatMap(s => s.participants.map(p => p._id)).sort(), people.map(p => p.id).sort());
    for (const schedule of schedules) {
      const detail = await f.request(`/competitions/${competition.id}/schedules/${schedule.id}`);
      assert.equal(detail.status, 200);
      assert.deepEqual(detail.body.data.participants.map(p => p._id), [String(schedule.participants[0])]);
    }
    const results = await f.request(`/competitions/${competition.id}/results`, { role: 'admin' });
    assert.equal(results.status, 200);
    assert.equal(results.body.data.length, 2);
    assert.deepEqual(results.body.data.map(r => r.participant._id).sort(), people.map(p => p.id).sort());
    assert.deepEqual(results.body.data.map(r => [r.participant._id, r.schedule._id, r.score]).sort(),
      people.map((p, i) => [p.id, schedules[i].id, 30 + i]).sort());
    const publicResults = await f.request(`/competitions/${competition.id}/results/public`);
    assert.equal(publicResults.status, 200);
    assert.deepEqual(publicResults.body.data.map(r => r.participant._id).sort(), people.map(p => p.id).sort());
    const detail = await f.request(`/competitions/${competition.id}/results/${results.body.data[0]._id}`, { role: 'admin' });
    assert.equal(detail.status, 200);
    assert.equal(detail.body.data.participant._id, results.body.data[0].participant._id);
    assert.equal(detail.body.data.score, results.body.data[0].score);
    const runs = await f.request(`/competitions/${competition.id}/schedules/trampoline-large-combined-runs`);
    assert.equal(runs.status, 200);
    const restoredRun = runs.body.data.find(item => item._id === run.id);
    assert.deepEqual(restoredRun.groups.map(g => g.participants[0]), [people[1].id, people[0].id]);
    assert.equal(restoredRun.orderMode, 'mixed');
    assert.deepEqual(restoredRun.performanceOrder.map(p => [p.schedule, p.participant]),
      [0, 1].map(i => [schedules[i].id, people[i].id]));
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
    await f.close();
  }
});
