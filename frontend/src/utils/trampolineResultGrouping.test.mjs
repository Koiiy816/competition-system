import test from 'node:test';
import assert from 'node:assert/strict';
import { trampolineGenderGroup, trampolineResultGroupName, getLargeTrampolineRank } from './trampolineResultGrouping.js';

test('性别识别与报名资料格式一致', () => {
  assert.equal(trampolineGenderGroup('男性'), '男子');
  assert.equal(trampolineGenderGroup('女性'), '女子');
  assert.equal(trampolineGenderGroup(''), '性别待核实');
});

test('大网同年龄赛程按男女分开，未知性别不会混入排名', () => {
  const row = (gender) => ({ details: { scoringType: 'large' }, participant: { gender } });
  assert.notEqual(trampolineResultGroupName(row('male'), 'U8组 大网个人'), trampolineResultGroupName(row('female'), 'U8组 大网个人'));
  assert.match(trampolineResultGroupName(row(''), 'U8组 大网个人'), /待核实/);
});

test('小网和其他项目不改变成绩组', () => {
  assert.equal(trampolineResultGroupName({ details: { scoringType: 'small' } }, 'U8组 小网男子个人'), 'U8组 小网男子个人');
});

test('保留含性别的原赛程名称供状态和打印回查', () => {
  const result = { details: { scoringType: 'large' }, participant: { gender: 'male' } };
  assert.equal(trampolineResultGroupName(result, 'U8组 男子 大网个人'), 'U8组 男子 大网个人 · 男子');
});

test('本届公开赛的大网按年龄组统一男女排名，小网及其他赛事维持原规则', () => {
  const competition = { name: '2026年深圳市青少年（儿童）蹦床公开赛' };
  const row = gender => ({ details: { scoringType: 'large' }, participant: { gender } });
  for (const age of ['U14', 'U10', 'U8']) {
    const name = `${age}组 大网个人`;
    assert.equal(trampolineResultGroupName(row('male'), name, competition), name);
    assert.equal(trampolineResultGroupName(row('female'), name, competition), name);
  }
  assert.equal(trampolineResultGroupName({ details: { scoringType: 'small' } }, 'U8组 小网女子个人', competition), 'U8组 小网女子个人');
  assert.notEqual(trampolineResultGroupName(row('male'), 'U8组 大网个人', { name: '其他赛事' }), trampolineResultGroupName(row('female'), 'U8组 大网个人', { name: '其他赛事' }));
});

test('大网实时排名包含同年龄组异性成绩，并排除缺席、测试和待确认成绩', () => {
  const competition = { name: '2026年深圳市青少年（儿童）蹦床公开赛' };
  const rows = [
    { score: 50, status: 'verified', participant: { gender: 'female' } },
    { score: 45, status: 'verified', participant: { gender: 'male' } },
    { score: 45, status: 'verified', participant: { gender: 'female' } },
    { score: 90, status: 'pending', participant: { gender: 'female' } },
    { score: 90, status: 'verified', participant: { gender: 'female', isTest: true } },
    { score: 90, status: 'verified', participant: { gender: 'female' }, details: { isAbsent: true } }
  ];
  assert.equal(getLargeTrampolineRank(rows, 45, 'male', competition, 'U14组 大网个人'), 2);
  assert.equal(getLargeTrampolineRank(rows, 45, 'female', competition, 'U14组 大网个人'), 2);
  assert.equal(getLargeTrampolineRank(rows, 45, 'male', { name: '其他赛事' }, 'U14组 大网个人'), 1);
});
