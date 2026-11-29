const test = require('node:test');
const assert = require('node:assert/strict');
const Schedule = require('../models/Schedule');
const { getSchedules, updateScheduleStatus } = require('../controllers/scheduleController');
const response = () => ({ code: 200, body: null, status(code) { this.code = code; return this; }, json(body) { this.body = body; } });

test('项目可结束和恢复，接口保留原赛程及名单并返回保存后的状态', async () => {
  const originalFind = Schedule.findById;
  let saves = 0;
  const schedule = { status: 'ongoing', name: '项目', participants: ['a', 'b'], save: async () => { saves++; } };
  Schedule.findById = async () => schedule;
  try {
    for (const status of ['completed', 'ongoing']) {
      const res = response();
      await updateScheduleStatus({ params: { competitionId: 'competition', id: 'schedule' }, body: { status } }, res, assert.fail);
      assert.equal(res.code, 200);
      assert.equal(schedule.status, status);
      assert.equal(res.body.data.status, status);
      assert.deepEqual(res.body.data.participants, ['a', 'b']);
    }
    assert.equal(saves, 2);
  } finally { Schedule.findById = originalFind; }
});

test('项目状态缺少参数或赛程不存在时报错，不返回虚假的成功状态', async () => {
  const originalFind = Schedule.findById;
  Schedule.findById = async () => null;
  try {
    const missingStatus = response();
    await updateScheduleStatus({ params: { id: 'missing' }, body: {} }, missingStatus, assert.fail);
    assert.equal(missingStatus.code, 400);
    const missingSchedule = response();
    await updateScheduleStatus({ params: { id: 'missing' }, body: { status: 'completed' } }, missingSchedule, assert.fail);
    assert.equal(missingSchedule.code, 404);
  } finally { Schedule.findById = originalFind; }
});

test('状态灯轮询只读取本赛事精简资料，返回状态及场地，不展开名单', async () => {
  const originalFind = Schedule.find;
  const originalCount = Schedule.countDocuments;
  const schedule = { _id: 'schedule', name: '项目', status: 'completed', court: '第一场地', location: '体育馆' };
  let fields, query;
  Schedule.countDocuments = async () => 1;
  Schedule.find = value => {
    query = value;
    return { select(value) { fields = value; return this; }, skip() { return this; }, limit() { return this; },
      sort() { return this; }, lean: async () => [schedule] };
  };
  try {
    const res = response();
    await getSchedules({ params: { competitionId: 'competition' }, query: { fields: 'navigation', limit: '1000' } }, res, assert.fail);
    assert.equal(query.competition, 'competition');
    assert.ok(fields.split(' ').includes('status'));
    assert.ok(fields.split(' ').includes('court'));
    assert.equal(res.body.data[0].status, 'completed');
    assert.equal(res.body.data[0].participants, undefined);
  } finally { Schedule.find = originalFind; Schedule.countDocuments = originalCount; }
});
