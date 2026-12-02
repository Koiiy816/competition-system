import test from 'node:test';
import assert from 'node:assert/strict';
import { combinedRunAsSchedule } from './trampolineCombinedRunRoster.js';
import { getResultProjectStatus } from './resultProjectStatus.js';

test('导出名单按场次指定的组别和选手顺序，名单失效时拒绝导出', () => {
  const schedules = [{ _id: 'a', name: 'U8组 大网个人', participants: [{ _id: '1', gender: 'male' }, { _id: '2', gender: 'male' }] }, { _id: 'b', name: 'U10组 大网个人', participants: [{ _id: '3', gender: 'male' }] }];
  const run = { name: '男子大网', groups: [{ schedule: 'b', participants: ['3'] }, { schedule: 'a', participants: ['2', '1'] }] };
  assert.deepEqual(combinedRunAsSchedule(run, schedules).participants.map(p => p._id), ['3', '2', '1']);
  assert.throws(() => combinedRunAsSchedule({ ...run, groups: [{ schedule: 'a', participants: ['missing'] }] }, schedules), /名单已变更/);
});

test('男女成绩组根据各自场次状态分别结束，未安排的新选手阻止显示结束', () => {
  const schedules = [{ _id: 'a', name: 'U8组 大网个人', status: 'ongoing', participants: [{ _id: 'm', gender: 'male' }, { _id: 'f', gender: 'female' }] }];
  const runs = [{ gender: 'male', status: 'completed', groups: [{ schedule: 'a', participants: ['m'] }] }, { gender: 'female', status: 'scheduled', groups: [{ schedule: 'a', participants: ['f'] }] }];
  assert.equal(getResultProjectStatus('U8组 大网个人 · 男子', schedules, {}, runs), 'completed');
  assert.equal(getResultProjectStatus('U8组 大网个人 · 女子', schedules, {}, runs), 'ongoing');
  schedules[0].participants.push({ _id: 'new', gender: 'male' });
  assert.equal(getResultProjectStatus('U8组 大网个人 · 男子', schedules, {}, runs), 'ongoing');
});
