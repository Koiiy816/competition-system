import test from 'node:test';
import assert from 'node:assert/strict';
import { trampolineGenderGroup, trampolineResultGroupName } from './trampolineResultGrouping.js';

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
