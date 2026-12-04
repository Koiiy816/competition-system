const test = require('node:test');
const assert = require('node:assert/strict');
const { createFixture } = require('../identityFixture');
const { buildTrampolineCompetition } = require('../../data/trampoline2026');

test('蹦床操按完成与艺术各三项平均分加难度再扣分，并保护旧版成绩', async () => {
  const f = await createFixture();
  try {
    const Competition = require('../../models/Competition');
    const Schedule = require('../../models/Schedule');
    const Result = require('../../models/Result');
    const c = await Competition.create(buildTrampolineCompetition(f.users.admin._id));
    const team = await f.Participant.create({ competition: c._id, isVirtualTeam: true, name: '测试队', gender: 'mixed', type: 'team', checkInStatus: 'checked' });
    const schedule = await Schedule.create({ competition: c._id, name: '小学组 蹦床操', startTime: new Date(), endTime: new Date(), location: '测试场', participants: [team._id], judgeCount: 2 });
    f.users.other.roles = ['referee'];
    f.users.other.sportTypes = ['trampoline'];
    const path = `/competitions/${c.id}/results/submit`;
    const values = [8, 9, 10, 7, 8, 9, 3];
    for (const [index, name] of ['E1', 'E2', 'E3', 'A1', 'A2', 'A3', 'D1'].entries()) {
      f.users.other.name = name; f.users.other.trampolineJudgePosition = name === 'D1' ? 'D' : name; await f.users.other.save();
      const response = await f.request(path, { role: 'other', method: 'POST', body: { scheduleId: schedule.id, participantId: team.id, scores: values, deduction: 9 } });
      assert.equal(response.status, 200, JSON.stringify(response.body));
      assert.deepEqual(response.body.data.details.scores, values.map((value, i) => i <= index ? value : null));
      assert.equal(response.body.data.status, 'pending');
    }
    const confirmed = await f.request(path, { role: 'admin', method: 'POST', body: { scheduleId: schedule.id, participantId: team.id, scores: values, deduction: 0.5 } });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    assert.equal(confirmed.body.data.score, 19.5);
    assert.equal(confirmed.body.data.status, 'verified');
    const result = await Result.findOne({ schedule: schedule.id, participant: team.id });
    for (const deduction of [-0.1, 'bad', 'Infinity']) {
      const invalid = await f.request(path, {role: 'admin', method: 'POST', body: {scheduleId: schedule.id, participantId: team.id, scores: values, deduction}});
      assert.equal(invalid.status, 400);
      assert.equal((await Result.findById(result.id)).score, 19.5);
    }
    const incomplete = await f.request(path, {role: 'admin', method: 'POST', body: {scheduleId: schedule.id, participantId: team.id, scores: [8, 9, 10, 7, 8, null, 3], deduction: 0}});
    assert.equal(incomplete.status, 200);
    assert.equal(incomplete.body.data.status, 'pending');
    assert.equal(incomplete.body.data.score, 0);
    result.details = { scoringType: 'routine', scores: [8, 9, 7.5, 8.5, 3], deduction: 0 }; await result.save();
    const legacy = await f.request(path, { role: 'admin', method: 'POST', body: { scheduleId: schedule.id, participantId: team.id, scores: values, deduction: 0 } });
    assert.equal(legacy.status, 409);
    assert.deepEqual((await Result.findById(result.id)).details.scores, [8, 9, 7.5, 8.5, 3]);
  } finally { await f.close(); }
});
