const test = require('node:test');
const assert = require('node:assert/strict');
const { applyTrampolineJudgeCount, hasLegacyLargeScore, hasLegacyRoutineScore } = require('../utils/trampolineScoring');

test('识别旧规则成绩，但不将缺席占位记录视为旧成绩', () => {
  assert.equal(hasLegacyLargeScore({ score: 0, details: { isAbsent: true } }), false);
  assert.equal(hasLegacyLargeScore({ score: 18, details: { scores: [9, 9] } }), true);
  assert.equal(hasLegacyLargeScore({ details: { routines: [{ scores: [9] }] } }), true);
  assert.equal(hasLegacyLargeScore({ details: { routines: [{ scores: [9], scoringVersion: 2 }] } }), false);
});

test('小网两项、蹦床操七项、大网七项独立计分', () => {
  for (const name of ['小网U7组男子蹦床个人']) {
    assert.equal(applyTrampolineJudgeCount({ sportType: 'trampoline' }, { name, judgeCount: 5 }).judgeCount, 2);
  }
  for (const name of ['混合集体 小网小学组蹦床操', '幼儿组蹦床操']) assert.equal(applyTrampolineJudgeCount({ sportType: 'trampoline' }, { name, judgeCount: 2 }).judgeCount, 7);
  assert.equal(applyTrampolineJudgeCount({ sportType: 'trampoline' }, { name: '大网U8组蹦床个人', judgeCount: 5 }).judgeCount, 7);
});

test('蹦床操完成与艺术各三项取平均加难度减扣分，未填任何一项不得作为完整成绩', () => {
  assert.equal(calculateTrampolineScore([8, 9, 10, 7, 8, 9, 3], 0.5, 'routine'), 19.5);
  assert.equal(calculateTrampolineScore([8, 9, 10, 7, 8, 9, null], 0, 'routine'), 0);
  assert.equal(calculateTrampolineScore([0, 0, 0, 0, 0, 0, 0], 0, 'routine'), 0);
  for (const [name, index] of [['E1', 0], ['E2', 1], ['E3', 2], ['A1', 3], ['A2', 4], ['A3', 5], ['D1', 6], ['D分', 6], ['裁判7', 6]]) assert.equal(getTrampolineJudgeIndex({ name }, 'routine'), index);
  assert.equal(getTrampolineJudgeIndex({ name: 'E4' }, 'routine'), -1);
});

test('非蹦床赛事即使含有相似项目名称，也不改变裁判人数', () => {
  for (const sportType of ['wushu', 'diving', 'other']) {
    const schedule = { name: '小网蹦床操', judgeCount: 5 };
    assert.deepEqual(applyTrampolineJudgeCount({ sportType }, { ...schedule }), schedule);
  }
});

const { calculateTrampolineScore, getTrampolineJudgeIndex } = require('../utils/trampolineScoring');
test('大网去掉技术分的最高和最低，加难度位移高度再扣分', () => {
  assert.equal(calculateTrampolineScore([6.5, 7.3, 8.3, 4.4, 8.6, 8.5, 8.3], 0, 'large'), 39.2);
  assert.equal(calculateTrampolineScore([5.5, 8.1, 7.8, 8, 8.2, 7.9, 6], 0, 'large'), 37.9);
  assert.equal(calculateTrampolineScore([6, 9, 8, 7, 99, 98, 97], 0.5, 'large'), 308.5);
  assert.equal(calculateTrampolineScore([8, 8, 8, 8, 0, 0, 0], 1, 'large'), 15);
  assert.equal(calculateTrampolineScore([8, 8, 8, 8, null, 0, 0], 0, 'large'), 0);
});
test('小网相加再扣分，零分有效，未填技术分不计算', () => {
  assert.equal(calculateTrampolineScore([8, 9], 0.3, 'small'), 16.7);
  assert.equal(calculateTrampolineScore([0, 8], 1, 'small'), 7);
  assert.equal(calculateTrampolineScore([null, 8], 1, 'small'), 0);
  assert.equal(calculateTrampolineScore([1, 2, 3], 0, 'large'), 0);
});
test('按维度名称分配评分栏位，拒绝小网多余裁判', () => {
  for (const [name, index] of [['E1',0],['E4（技术分）',3],['D1',4],['T1',5],['H1',6],['裁判7',6]]) {
    assert.equal(getTrampolineJudgeIndex({ name }, 'large'), index);
  }
  for (const name of ['E3','D1','H1','裁判3','未知']) assert.equal(getTrampolineJudgeIndex({ name }, 'small'), -1);
});

test('已配置蹦床岗位优先于账号名称，未配置岗位的新版账号不评分', () => {
  assert.equal(getTrampolineJudgeIndex({ name: 'E1', sportTypes: ['trampoline'], trampolineJudgePosition: 'A2' }, 'routine'), 4);
  assert.equal(getTrampolineJudgeIndex({ name: 'E1', sportTypes: ['trampoline'], trampolineJudgePosition: 'A2' }, 'large'), -1);
  assert.equal(getTrampolineJudgeIndex({ name: 'E1', sportTypes: ['trampoline'] }, 'large'), -1);
  assert.equal(getTrampolineJudgeIndex({ name: 'E1' }, 'large'), 0);
});


test('蹦床操最后统一保留两位小数，七项齐全才计算，兼容字符串和零分', () => {
  assert.equal(calculateTrampolineScore([8, 8, 9, 7, 7, 8, 3], 0, 'routine'), 18.67);
  assert.equal(calculateTrampolineScore(['8', '9', '10', '7', '8', '9', '3'], '0.5', 'routine'), 19.5);
  for (let index = 0; index < 7; index++) {
    for (const missing of [null, '', undefined, NaN, Infinity]) {
      const scores = [8, 9, 10, 7, 8, 9, 3]; scores[index] = missing;
      assert.equal(calculateTrampolineScore(scores, 0, 'routine'), 0);
    }
  }
  assert.equal(calculateTrampolineScore([8, 9, 7, 8, 3], 0, 'routine'), 0);
  assert.equal(hasLegacyRoutineScore(null), false);
  assert.equal(hasLegacyRoutineScore({details: {scoringType: 'routine', scores: [8, 9, 7, 8, 3]}}), true);
  assert.equal(hasLegacyRoutineScore({details: {scoringType: 'routine', scores: Array(7).fill(null)}}), false);
  for (const [index, position] of ['E1', 'E2', 'E3', 'A1', 'A2', 'A3', 'D'].entries()) {
    assert.equal(getTrampolineJudgeIndex({sportTypes: ['trampoline'], trampolineJudgePosition: position}, 'routine'), index);
  }
});
