const test = require('node:test');
const assert = require('node:assert/strict');
const { validateCombinedRunGroups } = require('../utils/trampolineCombinedRun');

const schedules = [{ _id: 'u8', name: 'U8组 大网个人', participants: [
  { _id: 'a', gender: 'male' }, { _id: 'b', gender: 'female' }
] }, { _id: 'u10', name: 'U10组 大网个人', participants: [{ _id: 'c', gender: 'male' }] }];

test('现场名单只接受原大网赛程中同性别的选手，且不能重复', () => {
  const group = participants => [{ schedule: 'u8', participants }, { schedule: 'u10', participants: ['c'] }];
  assert.equal(validateCombinedRunGroups(group(['a']), schedules, 'male'), '');
  assert.match(validateCombinedRunGroups(group(['b']), schedules, 'male'), /性别/);
  assert.match(validateCombinedRunGroups(group(['missing']), schedules, 'male'), /名单已变更/);
  assert.match(validateCombinedRunGroups(group(['a', 'a']), schedules, 'male'), /重复/);
});

test('合并场次至少包含两个非空年龄组', () => {
  assert.match(validateCombinedRunGroups([{ schedule: 'u8', participants: ['a'] }], schedules, 'male'), /两个/);
  assert.match(validateCombinedRunGroups([{ schedule: 'u8', participants: [] }, { schedule: 'u10', participants: ['c'] }], schedules, 'male'), /至少需要一名/);
});
