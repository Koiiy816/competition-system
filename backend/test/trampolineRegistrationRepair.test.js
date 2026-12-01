const test = require('node:test');
const assert = require('node:assert/strict');
const { buildTrampolineCompetition } = require('../data/trampoline2026');
const { buildTrampolineRegistrationRepairPlan } = require('../utils/trampolineRegistrationRepair');
const { resolveTrampolineRegistration } = require('../utils/trampolineRegistration');
const { getParticipantScheduleGroup } = require('../utils/scheduleGrouping');
const competition = { ...buildTrampolineCompetition('admin'), _id: 'match' };
const row = (id, extra = {}) => ({ _id: id, name: `选手${id}`, idCard: `TEST-${id}`, schoolName: '单位',
  birthDate: '2019-06-01', gender: 'female', type: 'individual', event: '小网U8组女子蹦床个人', ageGroup: '大网U8组', grade: '大网U8组', ...extra });

test('四名2019年出生的历史改项选手修复为小网女子U7，重新规划不重复改动', () => {
  const rows = ['2019-12-01', '2019-08-05', '2019-01-01', '2019-05-26'].map((birthDate, index) => row(String(index), { birthDate }));
  const before = JSON.stringify(rows);
  const plan = buildTrampolineRegistrationRepairPlan(competition, rows);
  assert.equal(plan.updates.length, 4);
  assert.equal(plan.conflicts.length, 0);
  for (const change of plan.updates) {
    assert.equal(change.after.event, '小网U7组女子蹦床个人');
    assert.equal(change.after.ageGroup, '小网U7组');
    assert.equal(change.after.grade, '小网U7组');
    assert.equal(change.after.category, '小网');
    assert.ok(change.after.trampolineRegistrationKey);
  }
  assert.equal(JSON.stringify(rows), before);
  const repaired = rows.map(item => ({ ...item, ...plan.updates.find(change => change.id === item._id).after }));
  assert.equal(buildTrampolineRegistrationRepairPlan(competition, repaired).updates.length, 0);
});

test('不跨大小网猜项目，不合并同人重复报名，生日缺失和未知项目留出冲突说明', () => {
  const current = row('a', { event: '小网U7组女子蹦床个人', ageGroup: '小网U7组', grade: '小网U7组', category: '小网', groupTeam: '' });
  const duplicate = { ...row('b'), name: current.name, idCard: current.idCard };
  const large = row('c', { event: '大网U8组蹦床个人', ageGroup: '大网U8组', grade: '大网U8组', category: '小网' });
  const missing = row('d', { birthDate: undefined });
  const unknown = row('e', { event: '已移除的旧项目' });
  const plan = buildTrampolineRegistrationRepairPlan(competition, [current, duplicate, large, missing, unknown]);
  assert.deepEqual(plan.updates.map(change => change.id), ['c']);
  assert.equal(plan.updates[0].after.event, large.event);
  assert.ok(plan.conflicts.some(conflict => conflict.id === 'b' && /重复/.test(conflict.reason)));
  assert.ok(plan.conflicts.some(conflict => conflict.id === 'd'));
  assert.ok(plan.conflicts.some(conflict => conflict.id === 'e'));
});

test('单组项目编辑后自动更新字段；多组项目只接受能匹配的组别', () => {
  const original = row('x', { event: '大网U8组蹦床个人', groupTeam: '旧队伍', manualEventGroup: '旧人工分组' });
  const update = resolveTrampolineRegistration(competition, original, { event: '小网U7组女子蹦床个人', ageGroup: '大网U8组', grade: '小网U5组', manualEventGroup: '旧人工分组' });
  assert.deepEqual(update, { event: '小网U7组女子蹦床个人', ageGroup: '小网U7组', grade: '小网U7组', category: '小网', groupTeam: '', manualEventGroup: '' });
  assert.equal(resolveTrampolineRegistration(competition, original, { event: '未知' }), null);
  const custom = { events: [{ name: '多组项目', ageGroups: ['A组', 'B组'], category: '小网' }] };
  assert.equal(resolveTrampolineRegistration(custom, { event: '多组项目', ageGroup: 'B组' }).ageGroup, 'B组');
});

test('大网男女同龄报名、编排预览及生成使用同一个身份，小网男女保留独立项目', () => {
  for (const label of ['U8组', 'U10组', 'U14组']) {
    const male = getParticipantScheduleGroup({ event: `大网${label}蹦床个人`, ageGroup: `大网${label}`, gender: 'male' }, competition);
    const female = getParticipantScheduleGroup({ event: `大网${label}蹦床个人`, ageGroup: `小网${label}`, gender: 'female' }, competition);
    assert.equal(male.key, female.key);
    assert.equal(male.gender, 'mixed');
    assert.equal(male.ageGroup, `大网${label}`);
  }
  assert.notEqual(getParticipantScheduleGroup({ event: '小网U8组男子蹦床个人', ageGroup: '小网U8组', gender: 'male' }, competition).key,
    getParticipantScheduleGroup({ event: '小网U8组女子蹦床个人', ageGroup: '小网U8组', gender: 'female' }, competition).key);
});
