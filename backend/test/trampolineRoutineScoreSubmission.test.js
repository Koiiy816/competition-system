const test = require('node:test');
const assert = require('node:assert/strict');
const Schedule = require('../models/Schedule');
const Competition = require('../models/Competition');
const Participant = require('../models/Participant');
const Result = require('../models/Result');
const User = require('../models/User');
const { submitScore } = require('../controllers/resultController');

const query = value => ({ select() { return this; }, populate() { return this; },
  then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } });

const fixture = t => {
  let saved = null;
  const schedule = { _id: 'routine-schedule', competition: 'competition', name: '小学组 蹦床操',
    judgeCount: 2, status: 'ongoing', participants: ['team'] };
  const participant = { _id: 'team', competition: 'competition', checkInStatus: 'checked' };
  t.mock.method(Schedule, 'findById', () => query(schedule));
  t.mock.method(Competition, 'findById', () => query({ sportType: 'trampoline' }));
  t.mock.method(Participant, 'findById', () => query(participant));
  t.mock.method(Result, 'findOne', () => query(saved));
  t.mock.method(Result, 'create', async data => (saved = { _id: 'result', ...data }));
  t.mock.method(Result, 'findByIdAndUpdate', async (id, data) => (saved = { _id: id, ...data }));
  return {
    get saved() { return saved; },
    set saved(value) { saved = value; },
    async submit(scores, deduction = 0, user = { id: 'chief', roles: ['chief_referee'] }) {
      const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
      await submitScore({ params: { competitionId: 'competition' }, user,
        body: { scheduleId: schedule._id, participantId: participant._id, scores, deduction, finalScore: 999 } }, res, error => { throw error; });
      return res;
    }
  };
};

test('蹦床操提交按七岗位独立录分，裁判长确认时用新公式覆盖客户端总分', async t => {
  const f = fixture(t);
  const values = [8, 9, 10, 7, 8, 9, 3];
  for (const [index, position] of ['E1', 'E2', 'E3', 'A1', 'A2', 'A3', 'D'].entries()) {
    const response = await f.submit(values, 9, { id: 'referee', roles: ['referee'], sportTypes: ['trampoline'], trampolineJudgePosition: position });
    assert.equal(response.code, 200);
    assert.deepEqual(response.body.data.details.scores, values.map((v, i) => i <= index ? v : null));
    assert.equal(response.body.data.details.deduction, 0);
    assert.equal(response.body.data.status, 'pending');
  }
  const confirmed = await f.submit(values, 0.5);
  assert.equal(confirmed.code, 200);
  assert.equal(confirmed.body.data.score, 19.5);
  assert.equal(confirmed.body.data.status, 'verified');
  for (const deduction of [-1, -0.01, 'bad', Infinity]) {
    const invalid = await f.submit(values, deduction);
    assert.equal(invalid.code, 400);
    assert.equal(f.saved.score, 19.5);
  }
  const valid = await f.submit(Array(7).fill(0), 0);
  assert.equal(valid.code, 200);
  assert.equal(valid.body.data.score, 0);
  assert.equal(valid.body.data.status, 'verified');
});

test('蹦床操缺少任一评分不能发布，旧五栏成绩不会被覆盖', async t => {
  const f = fixture(t);
  for (let i = 0; i < 7; i++) {
    const scores = [8, 9, 10, 7, 8, 9, 3]; scores[i] = null;
    const response = await f.submit(scores);
    assert.equal(response.code, 200);
    assert.equal(response.body.data.score, 0);
    assert.equal(response.body.data.status, 'pending');
  }
  for (const details of [{ scoringType: 'routine', scores: [8, 9, 7.5, 8.5, 3] }, {scoringType: 'small', scores: [8, 9]}]) {
    const legacy = { _id: 'legacy', score: 35.5, details };
    f.saved = legacy;
    const response = await f.submit([8, 9, 10, 7, 8, 9, 3]);
    assert.equal(response.code, 409);
    assert.equal(f.saved, legacy);
  }
});

test('A3账号岗位通过用户模型校验，其他项目不会分配艺术岗位', async t => {
  const user = new User({ name: '艺术裁判', email: 'a3@example.com', password: 'Password123',
    roles: ['referee'], sportTypes: ['trampoline'], trampolineJudgePosition: 'A3' });
  await user.validate();
  const f = fixture(t);
  const response = await f.submit(Array(7).fill(8), 0, { id: 'referee', roles: ['referee'], sportTypes: ['trampoline'], trampolineJudgePosition: 'E4' });
  assert.equal(response.code, 403);
  assert.equal(f.saved, null);
});
