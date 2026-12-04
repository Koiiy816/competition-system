const test = require('node:test');
const assert = require('node:assert/strict');
const Participant = require('../models/Participant');
const Schedule = require('../models/Schedule');
const Competition = require('../models/Competition');
const Result = require('../models/Result');
const { updateParticipantCheckInStatus } = require('../controllers/participantController');
const { submitScore, getResults } = require('../controllers/resultController');
const { acquireLock, releaseLock } = require('../utils/scoringLock');
const query = value => ({ select() { return this; }, populate() { return this; }, sort() { return this; },
  skip() { return this; }, limit() { return this; }, lean() { return this; }, then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } });
const response = () => ({ code: 0, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
function fixture(t, team = false, options = {}) {
  const member = {_id: 'entry', competition: 'competition', checkInStatus: 'checked', isCheckedIn: true};
  const target = team ? {_id: 'team', competition: 'competition', isVirtualTeam: true, teamMembers: [member]} : member;
  const schedule = {_id: 'schedule', competition: 'competition', name: options.name || '小学组 蹦床操', participants: [target._id], status: 'ongoing'};
  let results = [{_id: 'score', competition: 'competition', schedule: 'schedule', participant: target._id,
    score: 19.5, status: 'verified', rank: 1, details: {scoringType: 'routine', scores: [8,9,10,7,8,9,3], deduction: 0.5}},
    {_id: 'other-project', competition: 'competition', schedule: 'other-schedule', participant: 'entry-other-project', score: 18, status: 'verified'}];
  let deleteCalled = false;
  t.mock.method(Participant, 'findOne', () => query(target));
  t.mock.method(Participant, 'findById', () => query(target));
  t.mock.method(Participant, 'find', filter => query(filter.isVirtualTeam ? (team ? [target] : []) : [member]));
  t.mock.method(Participant, 'updateMany', async (filter, update) => { assert.deepEqual(filter._id.$in.map(String), ['entry']); Object.assign(member, update.$set); });
  t.mock.method(Schedule, 'find', filter => { assert.equal(filter.competition, 'competition'); return query(filter._id === 'wrong-schedule' ? [] : [schedule]); });
  t.mock.method(Schedule, 'findById', () => query(schedule));
  t.mock.method(Competition, 'findById', () => query({sportType: options.sportType || 'trampoline'}));
  t.mock.method(Result, 'deleteMany', async filter => {
    deleteCalled = true;
    assert.equal(filter.competition, 'competition');
    results = results.filter(row => !(filter.schedule.$in.includes(row.schedule) && filter.participant.$in.includes(row.participant)));
  });
  t.mock.method(Result, 'find', filter => query(results.filter(row => row.schedule === filter.schedule)));
  t.mock.method(Result, 'findOne', () => query(results.find(row => row.schedule === 'schedule') || null));
  t.mock.method(Result, 'findByIdAndUpdate', async (id, data) => { const saved = {...data, _id: id}; results = results.map(row => row._id === id ? saved : row); return saved; });
  t.mock.method(Result, 'create', async data => { const saved = {...data, _id: 'new-score'}; results.push(saved); return saved; });
  const check = async (status, scheduleId = 'schedule') => {
    const res = response();
    await updateParticipantCheckInStatus({params: {competitionId: 'competition', id: target._id}, body: {status, scheduleId}, user: {id: 'chief'}}, res, error => { throw error; });
    return res;
  };
  const submit = async () => {
    const res = response();
    await submitScore({params: {competitionId: 'competition'}, body: {scheduleId: 'schedule', participantId: target._id, scores: [8,9,10,7,8,9,3], deduction: 0.5},
      user: {id: 'chief', roles: ['chief_referee']}}, res, error => { throw error; });
    return res;
  };
  return {check, submit, member, target, get deleted() {return deleteCalled;}, get results() {return results;}};
}
for (const team of [false, true]) for (const status of ['not_checked', 'absent']) {
  test(`${team ? '集体队' : '个人'}已保存成绩改为${status}后清空全部评分，重新检录不会恢复旧分`, async t => {
    const f = fixture(t, team);
    assert.equal((await f.check(status)).code, 200);
    assert.equal(f.member.checkInStatus, status);
    assert.deepEqual(f.results.map(row => row._id), ['other-project']);
    assert.equal((await f.submit()).code, 400);
    assert.equal((await f.check('checked')).code, 200);
    assert.deepEqual(f.results.map(row => row._id), ['other-project']);
    assert.equal((await f.submit()).code, 200);
    assert.equal(f.results.find(row => row.schedule === 'schedule').score, 19.5);
  });
}
test('重复确认已检录不清分，错误赛程不能修改检录或成绩', async t => {
  const f = fixture(t);
  assert.equal((await f.check('checked')).code, 200);
  assert.equal(f.deleted, false);
  assert.equal((await f.check('not_checked', 'wrong-schedule')).code, 400);
  assert.equal(f.member.checkInStatus, 'checked');
  assert.equal(f.results[0].score, 19.5);
});
test('未提供赛程时仍清理该报名关联场次，不按参赛者编号清除其他项目', async t => {
  const f = fixture(t);
  assert.equal((await f.check('not_checked', null)).code, 200);
  assert.deepEqual(f.results.map(row => row._id), ['other-project']);
});
test('撤销检录等待同一选手的在途录分锁，清理后后续保存被拒绝', async t => {
  const f = fixture(t);
  await acquireLock('schedule_entry');
  const operation = f.check('not_checked');
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.member.checkInStatus, 'checked');
    assert.equal(f.deleted, false);
  } finally { releaseLock('schedule_entry'); }
  assert.equal((await operation).code, 200);
  assert.equal((await f.submit()).code, 400);
  assert.deepEqual(f.results.map(row => row._id), ['other-project']);
});
test('公开成绩接口按检录筛选历史残留分，删除非最新成绩也改变版本', async t => {
  const rows = [
    {_id: 'checked', checkInStatus: 'checked'}, {_id: 'unchecked', checkInStatus: 'not_checked'},
    {_id: 'absent', checkInStatus: 'absent'}, {_id: 'team', isVirtualTeam: true, teamMembers: [{checkInStatus: 'checked'}]},
    {_id: 'mixed', isVirtualTeam: true, teamMembers: [{checkInStatus: 'checked'}, {checkInStatus: 'not_checked'}]}
  ];
  let count = 2;
  t.mock.method(Participant, 'find', () => query(rows));
  t.mock.method(Result, 'findOne', filter => {
    assert.deepEqual(filter.participant.$in, ['checked', 'team']);
    assert.deepEqual(filter['details.isAbsent'], {$ne: true});
    return query({_id: 'latest', updatedAt: new Date(1000)});
  });
  t.mock.method(Result, 'countDocuments', async () => count);
  const versions = [];
  for (const nextCount of [2, 1]) {
    count = nextCount;
    const res = response();
    await getResults({params: {competitionId: 'competition'}, query: {status: 'verified', fields: 'version'}}, res, error => {throw error;});
    assert.equal(res.code, 200); versions.push(res.body.data.version);
  }
  assert.notEqual(versions[0], versions[1]);
});

for (const [label,sportType,name,team] of [
  ['武术个人','wushu','拳术',false], ['武术集体','wushu','集体拳',true],
  ['普通赛事','other','普通项目',false], ['蹦床大网','trampoline','大网个人',false],
  ['蹦床小网','trampoline','小网个人',false], ['个人跳水','diving','跳水个人',false],
  ['双人跳水','diving','跳水双人',true], ['素质力量','diving','素质力量',false]
]) {
  test(`${label}共用清分流程：撤销检录/缺席只清当前项目，重新检录不恢复旧记录`, async t => {
    const f = fixture(t,team,{sportType,name});
    for (const status of ['not_checked','absent']) {
      assert.equal((await f.check(status)).code,200);
      assert.deepEqual(f.results.map(row => row._id),['other-project']);
      assert.equal((await f.check('checked')).code,200);
      assert.deepEqual(f.results.map(row => row._id),['other-project']);
    }
  });
}
