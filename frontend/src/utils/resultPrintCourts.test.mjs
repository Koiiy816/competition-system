import test from 'node:test';
import assert from 'node:assert/strict';
import { getResultPrintCourts } from './resultPrintCourts.js';

test('打印优先使用项目场地，不被赛事场馆名称覆盖', () => {
  assert.deepEqual(getResultPrintCourts([], [{ court: '第一场地', location: '体育中心' }]), ['第一场地']);
  assert.deepEqual(getResultPrintCourts([], [{ location: '历史场地' }]), ['历史场地']);
  assert.deepEqual(getResultPrintCourts([], [{ courts: [], location: '体育中心' }]), []);
  assert.deepEqual(getResultPrintCourts([{ schedule: 'unpopulated-id' }, {}]), []);
});

test('多场地和合并项目按场地编号排序去重，过滤测试选手和空值', () => {
  const rows = [
    { schedule: { court: ' 第三场地 ' } },
    { schedule: { courts: ['第二场地', '第一场地', '', null] } },
    { schedule: { court: '第二场地' } },
    { participant: { isTest: true }, schedule: { court: '测试场地' } }
  ];
  assert.deepEqual(getResultPrintCourts(rows), ['第一场地', '第二场地', '第三场地']);
  assert.deepEqual(getResultPrintCourts(rows, [{ court: '第四场地' }]), ['第一场地', '第二场地', '第三场地', '第四场地']);
});
