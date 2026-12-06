import assert from 'node:assert/strict';
import test from 'node:test';
import { getTrampolineRoutineAward, isTrampolineRoutineSchedule } from './trampolineAwards.js';

test('蹦床操按 30%、30%、40% 录取，同分排名保持相同奖项', () => {
  assert.equal(getTrampolineRoutineAward(1, 10), '特等奖');
  assert.equal(getTrampolineRoutineAward(3, 10), '特等奖');
  assert.equal(getTrampolineRoutineAward(4, 10), '一等奖');
  assert.equal(getTrampolineRoutineAward(6, 10), '一等奖');
  assert.equal(getTrampolineRoutineAward(7, 10), '二等奖');
  assert.equal(getTrampolineRoutineAward(10, 10), '二等奖');
});

test('只将蹦床操识别为比例奖项项目', () => {
  assert.equal(isTrampolineRoutineSchedule('小学组 蹦床操'), true);
  assert.equal(isTrampolineRoutineSchedule('U14组大网男子个人'), false);
});


test('七人或七队按每档分别向下取整，特等奖2个、一等奖2个、二等奖3个', () => {
  assert.deepEqual(Array.from({ length: 7 }, (_, index) => getTrampolineRoutineAward(index + 1, 7)),
    ['特等奖', '特等奖', '一等奖', '一等奖', '二等奖', '二等奖', '二等奖']);
});

test('每档独立取整，六人或六队为1、1、4，其余名额全部归二等奖', () => {
  assert.deepEqual(Array.from({ length: 6 }, (_, index) => getTrampolineRoutineAward(index + 1, 6)),
    ['特等奖', '一等奖', '二等奖', '二等奖', '二等奖', '二等奖']);
  for (const total of [1, 2, 3, 4, 5, 8, 9, 10, 11, 13, 17, 20]) {
    const awards = Array.from({ length: total }, (_, index) => getTrampolineRoutineAward(index + 1, total));
    assert.equal(awards.filter(award => award === '特等奖').length, Math.floor(total * 0.3));
    assert.equal(awards.filter(award => award === '一等奖').length, Math.floor(total * 0.3));
    assert.equal(awards.filter(award => award === '二等奖').length, total - 2 * Math.floor(total * 0.3));
  }
});

test('取整名额为零时不保底发特等奖或一等奖，无效名次不分奖', () => {
  for (const total of [1, 2, 3]) assert.equal(getTrampolineRoutineAward(1, total), '二等奖');
  for (const rank of [0, -1, 1.5, 8, NaN]) assert.equal(getTrampolineRoutineAward(rank, 7), null);
  assert.equal(getTrampolineRoutineAward(1, 0), null);
});

test('分界处同分同奖，按既有跳位名次判断下一档', () => {
  assert.deepEqual([1, 2, 2, 4, 5, 6, 7].map(rank => getTrampolineRoutineAward(rank, 7)),
    ['特等奖', '特等奖', '特等奖', '一等奖', '二等奖', '二等奖', '二等奖']);
});
