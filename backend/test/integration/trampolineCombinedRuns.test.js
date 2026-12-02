const test = require('node:test');
const assert = require('node:assert/strict');
const { createFixture } = require('../identityFixture');
const { buildTrampolineCompetition } = require('../../data/trampoline2026');

test('合并场次保留原赛程、按选择顺序保存并向原年龄组录分', async () => {
  const f = await createFixture();
  try {
    const Competition = require('../../models/Competition');
    const Schedule = require('../../models/Schedule');
    const Result = require('../../models/Result');
    const competition = await Competition.create(buildTrampolineCompetition(f.users.admin._id));
    const people = await Promise.all(['male', 'female', 'male', 'female'].map((gender, i) => f.Participant.create({
      competition: competition._id, user: f.users.organization._id, name: `选手${i}`, gender, type: 'individual', event: '大网U8组蹦床个人', checkInStatus: 'checked', isCheckedIn: true
    })));
    const schedules = await Promise.all([0, 1].map(i => Schedule.create({ competition: competition._id, name: `U${i ? 10 : 8}组 大网个人`,
      startTime: new Date(), endTime: new Date(), location: '测试场', judgeCount: 7, participants: people.slice(i * 2, i * 2 + 2).map(p => p._id) })));
    const path = `/competitions/${competition.id}/schedules/trampoline-large-combined-runs`;
    const body = { name: '男子大网', gender: 'male', scheduleDate: '2026-12-06', timeSlot: '下午', court: '一号场地',
      groups: [{ schedule: schedules[1].id, participants: [people[2].id] }, { schedule: schedules[0].id, participants: [people[0].id] }] };
    assert.equal((await f.request(path, { method: 'POST', role: 'organization', body })).status, 403);
    const created = await f.request(path, { method: 'POST', role: 'admin', body });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const run = created.body.data;
    assert.deepEqual(run.groups.map(g => g.schedule), [schedules[1].id, schedules[0].id]);
    assert.equal((await f.request(path, { method: 'POST', role: 'admin', body })).status, 409);
    const updated = await f.request(`${path}/${run._id}`, { method: 'PUT', role: 'admin', body: { ...body, groups: [...body.groups].reverse(), version: run.__v } });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    assert.equal((await f.request(`${path}/${run._id}`, { method: 'PUT', role: 'admin', body: { ...body, version: run.__v } })).status, 409);
    assert.equal((await f.request(`${path}/${run._id}/status`, { method: 'PUT', role: 'admin', body: { status: 'completed' } })).status, 409);
    for (let index = 0; index < 2; index++) {
      for (let routineIndex = 0; routineIndex < 2; routineIndex++) {
        const response = await f.request(`/competitions/${competition.id}/results/submit`, { role: 'admin', method: 'POST', body: {
          scheduleId: schedules[index].id, participantId: people[index * 2].id, routineIndex, scores: [6, 7, 8, 9, 1, 10, 0], deduction: 0
        } });
        assert.equal(response.status, 200, JSON.stringify(response.body));
      }
    }
    assert.equal(await Result.countDocuments({ competition: competition._id }), 2);
    for (const schedule of schedules) assert.equal((await Schedule.findById(schedule.id)).participants.length, 2);
    assert.equal((await f.request(`${path}/${run._id}/status`, { method: 'PUT', role: 'admin', body: { status: 'completed' } })).status, 200);
    assert.equal((await f.request(`/competitions/${competition.id}/results/submit`, { role: 'admin', method: 'POST', body: { scheduleId: schedules[0].id, participantId: people[0].id, routineIndex: 0, scores: [6, 7, 8, 9, 1, 10, 0] } })).status, 409);
    await Result.create({ competition: competition._id, schedule: schedules[0]._id, participant: people[1]._id, score: 20, submittedBy: f.users.admin._id });
    const resetPath = `/competitions/${competition.id}/results/reset-trampoline-combined-run-results`;
    assert.equal((await f.request(resetPath, { method: 'POST', role: 'organization', body: { runId: run._id } })).status, 403);
    const reset = await f.request(resetPath, { method: 'POST', role: 'admin', body: { runId: run._id } });
    assert.equal(reset.status, 200, JSON.stringify(reset.body));
    assert.equal(reset.body.data.resetCount, 2);
    assert.equal(await Result.countDocuments({ competition: competition._id, participant: people[1]._id }), 1);
    assert.equal(await Result.countDocuments({ competition: competition._id, participant: { $in: [people[0]._id, people[2]._id] } }), 0);
    assert.equal((await f.request(path, { role: 'admin' })).body.data[0].status, 'scheduled');
    assert.equal((await f.request(`${path}/${run._id}/status`, { method: 'PUT', role: 'admin', body: { status: 'scheduled' } })).status, 200);
    assert.equal((await f.request(`${path}/${run._id}`, { method: 'DELETE', role: 'admin' })).status, 200);
    assert.equal(await Result.countDocuments({ competition: competition._id }), 1);
  } finally { await f.close(); }
});
