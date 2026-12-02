const test = require('node:test');
const assert = require('node:assert/strict');
const { createFixture } = require('../identityFixture');
const { buildTrampolineCompetition } = require('../../data/trampoline2026');

test('项目分区、蹦床裁判岗位和跨项目评分权限', async () => {
  const f = await createFixture();
  try {
    const Competition = require('../../models/Competition');
    const Schedule = require('../../models/Schedule');
    const c = await Competition.create(buildTrampolineCompetition(f.users.admin._id));
    const p = await f.Participant.create({ competition: c.id, user: f.users.organization.id,
      name: '测试选手', event: c.events[2].name, ageGroup: '大网U8组', type: 'individual',
      gender: 'male', schoolName: '测试单位', checkInStatus: 'checked', isCheckedIn: true });
    const s = await Schedule.create({ competition: c.id, name: c.events[2].name, participants: [p.id],
      startTime: c.startDate, endTime: c.endDate, location: c.location, judgeCount: 7 });
    f.users.other.roles = ['referee']; f.users.other.name = '不含岗位的姓名';
    await f.users.other.save();
    const assignment = await f.request(`/users/${f.users.other.id}`, { role: 'admin', method: 'PUT', body: { sportTypes: ['trampoline'], trampolineJudgePosition: 'E2' } });
    assert.equal(assignment.status, 200, JSON.stringify(assignment.body));
    assert.equal(assignment.body.data.trampolineJudgePosition, 'E2');
    const path = `/competitions/${c.id}/results/submit`;
    const body = { scheduleId: s.id, participantId: p.id, routineIndex: 0, scores: [9, 7, 9, 9, 9, 9, 9] };
    const scored = await f.request(path, { role: 'other', method: 'POST', body });
    assert.equal(scored.status, 200, JSON.stringify(scored.body));
    assert.deepEqual(scored.body.data.details.routines[0].scores, [null, 7, null, null, null, null, null]);
    assert.equal((await f.request(`/competitions/${f.competition.id}/results`, { role: 'other' })).status, 403);
    assert.equal((await f.request(`/competitions/${c.id}/results`, { role: 'other', method: 'POST', body: { schedule: s.id, participant: p.id, score: 99 } })).status, 403);
    assert.equal((await f.request(`/users/${f.users.other.id}`, { role: 'other', method: 'PUT', body: { trampolineJudgePosition: 'E1' } })).status, 403);
    const users = await f.request('/users', { role: 'admin' });
    const unit = users.body.data.find(user => String(user._id) === String(f.users.organization.id));
    assert.deepEqual(unit.sportTypes, ['wushu']);
    assert.ok(unit.registeredSportTypes.includes('trampoline'));
    await f.request(`/users/${f.users.other.id}`, { role: 'admin', method: 'PUT', body: { trampolineJudgePosition: '' } });
    assert.equal((await f.request(path, { role: 'other', method: 'POST', body })).status, 403);
  } finally { await f.close(); }
});
