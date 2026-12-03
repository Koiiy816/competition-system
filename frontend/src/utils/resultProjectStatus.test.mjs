import test from 'node:test';
import assert from 'node:assert/strict';
import { getResultProjectStatus, mergeResultScheduleUpdates } from './resultProjectStatus.js';

test('各赛区按赛程结束状态显示信号灯，不以选手成绩审核状态判定', () => {
  for (const sportType of ['wushu', 'diving', 'trampoline']) {
    const competition = { sportType };
    assert.equal(getResultProjectStatus('项目', [{ name: '项目', status: 'completed' }], competition), 'completed');
    for (const status of ['ongoing', 'scheduled', 'postponed', 'cancelled', undefined]) {
      assert.equal(getResultProjectStatus('项目', [{ name: '项目', status }], competition), 'ongoing');
    }
    assert.equal(getResultProjectStatus('项目', [], competition), 'ongoing');
  }
});

test('统一排名的项目需全部分场结束；尚无公布成绩的批次也必须计入', () => {
  const first = { _id: 'a', name: '第一批', rankingGroupName: '集体拳', status: 'completed' };
  const second = { _id: 'b', name: '第二批', rankingGroupName: '集体拳', status: 'scheduled' };
  assert.equal(getResultProjectStatus('集体拳', [first, second]), 'ongoing');
  assert.equal(getResultProjectStatus('集体拳', [first, { ...second, status: 'completed' }]), 'completed');
});

test('本届大网男女共同成绩组在两个分场及名单全部完成后才结束', () => {
  const competition = { name: '2026年深圳市青少年（儿童）蹦床公开赛' };
  const schedules = [{ _id: 'a', name: 'U8组 大网个人', status: 'ongoing', participants: [{ _id: 'm', gender: 'male' }, { _id: 'f', gender: 'female' }] }];
  const runs = [{ gender: 'male', status: 'completed', groups: [{ schedule: 'a', participants: ['m'] }] }, { gender: 'female', status: 'scheduled', groups: [{ schedule: 'a', participants: ['f'] }] }];
  assert.equal(getResultProjectStatus('U8组 大网个人', schedules, competition, runs), 'ongoing');
  runs[1].status = 'completed';
  assert.equal(getResultProjectStatus('U8组 大网个人', schedules, competition, runs), 'completed');
  schedules[0].participants.push({ _id: 'new', gender: 'female' });
  assert.equal(getResultProjectStatus('U8组 大网个人', schedules, competition, runs), 'ongoing');
});

test('合并项目按同组别的全部子项和批次判断，缺少子项时不能显示已结束', () => {
  const competition = { events: [{ name: '全能', isCombinedEvent: true, subEvents: ['拳', '剑'] }] };
  const schedules = [
    { name: 'A组 拳', status: 'completed' },
    { name: 'A组 剑', status: 'completed' },
    { name: 'B组 剑', status: 'ongoing' }
  ];
  assert.equal(getResultProjectStatus('A组 全能', schedules, competition), 'completed');
  assert.equal(getResultProjectStatus('B组 全能', schedules, competition), 'ongoing');
  assert.equal(getResultProjectStatus('A组 全能', schedules.slice(0, 1), competition), 'ongoing');
  assert.equal(getResultProjectStatus('A组 全能', [...schedules, { name: 'A组 剑第二批', rankingGroupName: 'A组 剑', status: 'ongoing' }], competition), 'ongoing');
});

test('精简赛程更新保留原有资料，支持结束、恢复和增删赛程，无变化时复用数据', () => {
  const participants = [{ _id: 'athlete' }];
  const previous = [{ _id: 'a', name: '项目', status: 'ongoing', participants }];
  assert.equal(mergeResultScheduleUpdates(previous, [{ _id: 'a', name: '项目', status: 'ongoing' }]), previous);
  const ended = mergeResultScheduleUpdates(previous, [{ _id: 'a', name: '项目', status: 'completed' }]);
  assert.equal(ended[0].status, 'completed');
  assert.equal(ended[0].participants, participants);
  const resumed = mergeResultScheduleUpdates(ended, [{ _id: 'a', status: 'ongoing' }, { _id: 'b', name: '新项目', status: 'scheduled' }]);
  assert.equal(resumed[0].status, 'ongoing');
  assert.equal(resumed.length, 2);
  assert.deepEqual(mergeResultScheduleUpdates(resumed, []), []);
});
