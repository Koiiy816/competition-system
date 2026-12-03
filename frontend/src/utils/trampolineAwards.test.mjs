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
