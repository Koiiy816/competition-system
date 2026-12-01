import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Module, createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { transformWithEsbuild } from 'vite';

const filename = fileURLToPath(new URL('../pages/ResultsPage.jsx', import.meta.url));
const source = fs.readFileSync(filename, 'utf8');
const names = [...source.slice(source.indexOf('const ResultsPage =')).matchAll(/const \[(\w+),\s*\w+\] = useState\(/g)].map(match => match[1]);
let state, cursor, refs, refCursor, refreshEffect, processingEffect, scheduleRows, resultReads, scheduleReads, nextScheduleRead, resultVersion;
const competition = { _id: 'competition', name: '赛事', sportType: 'wushu' };
const result = { _id: 'r', status: 'verified', finalScore: 9, dynamicRank: 1, isAwarded: true,
  participant: { _id: 'p', name: '选手', schoolName: '单位' }, schedule: { _id: 's', name: '项目' } };
const compiled = new Module(filename);
compiled.filename = filename;
compiled.paths = createRequire(import.meta.url).resolve.paths('react');
const originalRequire = compiled.require.bind(compiled);
compiled.require = spec => {
  if (spec === 'react') return { ...React, useMemo: fn => fn(), useRef: initial => {
    const index = refCursor++; return refs[index] ||= { current: initial };
  }, useState: initial => {
    const name = names[cursor++];
    if (!Object.hasOwn(state, name)) state[name] = typeof initial === 'function' ? initial() : initial;
    return [state[name], next => { state[name] = typeof next === 'function' ? next(state[name]) : next; }];
  }, useEffect: effect => {
    if (effect.toString().includes('fetchResultsAndSchedules')) refreshEffect = effect;
    if (effect.toString().includes('participantsScores')) processingEffect = effect;
  } };
  if (spec === 'react-router-dom') return { useNavigate: () => () => {} };
  if (spec.includes('AuthContext')) return { useAuth: () => ({ user: { roles: ['admin'] } }) };
  if (spec.includes('resultService')) return { getResults: async (_, params) => {
    resultReads.push(params); return params.fields === 'version' ? { data: { version: resultVersion } } : { data: [result] };
  } };
  if (spec.includes('scheduleService')) return { getSchedules: async (_, params) => {
    scheduleReads.push(params);
    if (nextScheduleRead) { const read = nextScheduleRead; nextScheduleRead = null; return read; }
    return { data: scheduleRows };
  } };
  if (spec.includes('/services/')) return {};
  if (spec.includes('/components/')) return () => null;
  return originalRequire(spec);
};
const transformed = await transformWithEsbuild(source, filename, { loader: 'jsx', format: 'cjs' });
compiled._compile(transformed.code, filename);
globalThis.sessionStorage = { getItem: () => null };
const nodes = element => Array.isArray(element) ? element.flatMap(nodes) : !element?.props ? [] : [element, ...nodes(element.props.children)];
const render = () => { cursor = 0; refCursor = 0; return nodes(compiled.exports.default()); };
const lights = () => render().filter(node => node.props.role === 'status');
const setup = (sportType = 'wushu', status = 'ongoing') => {
  refs = []; resultReads = []; scheduleReads = []; nextScheduleRead = null; resultVersion = 'unchanged';
  scheduleRows = [{ _id: 's', name: '项目', status, court: '一号场地' }];
  state = { results: [result], processedData: { groupedResults: { 项目: [result] }, teamRankings: [] },
    competitions: [{ ...competition, sportType }], schedules: scheduleRows, loading: false, filters: { competitionId: competition._id, search: '', status: '' } };
  render();
};
const flush = () => new Promise(resolve => setImmediate(resolve));

test('成绩列表与项目排名均显示带文字的绿灯或黄灯，适用于全部赛区', () => {
  for (const sport of ['wushu', 'diving', 'trampoline']) {
    for (const [status, label, color, dot] of [['completed', '已结束', 'success', '#2e7d32'], ['ongoing', '进行中', 'warning', '#fbc02d']]) {
      setup(sport, status);
      assert.equal(lights().length, 2);
      for (const light of lights()) {
        assert.equal(light.props.label, label);
        assert.equal(light.props.color, color);
        assert.equal(light.props.icon.props.sx.bgcolor, dot);
        assert.equal(light.props['aria-label'], `项目状态：${label}`);
      }
    }
  }
});

test('仅结束或恢复赛程而成绩版本未变时，三秒轮询仍更新状态灯且不重拉完整成绩', async () => {
  setup();
  const originalInterval = globalThis.setInterval;
  const originalClear = globalThis.clearInterval;
  let tick, cleanup;
  globalThis.setInterval = (callback, delay) => { assert.equal(delay, 3000); tick = callback; return 1; };
  globalThis.clearInterval = () => {};
  try {
    cleanup = refreshEffect(); await flush();
    assert.equal(lights()[0].props.label, '进行中');
    scheduleRows = [{ ...scheduleRows[0], status: 'completed' }];
    await tick();
    assert.equal(lights()[0].props.label, '已结束');
    scheduleRows = [{ ...scheduleRows[0], status: 'ongoing' }];
    await tick();
    assert.equal(lights()[0].props.label, '进行中');
    assert.equal(resultReads.filter(params => !params.fields).length, 1);
    assert.equal(scheduleReads.at(-1).fields, 'navigation');
    let resolvePending;
    nextScheduleRead = new Promise(resolve => { resolvePending = resolve; });
    const pendingTick = tick();
    cleanup();
    resolvePending({ data: [{ ...scheduleRows[0], status: 'completed' }] });
    await pendingTick;
    assert.equal(state.schedules[0].status, 'ongoing', '离开或切换赛事后，旧请求不能覆盖当前页面');
  } finally {
    cleanup?.(); globalThis.setInterval = originalInterval; globalThis.clearInterval = originalClear;
  }
});

const textOf = element => Array.isArray(element) ? element.map(textOf).join('') : element?.props ? textOf(element.props.children) : typeof element === 'string' ? element : '';
const printProject = () => render().find(node => node.props.onClick && textOf(node) === '打印成绩').props.onClick();

test('打印成绩按钮传递整个统一排名项目的全部场地及选手，不丢失未出成绩的另一批次场地', () => {
  setup();
  state.schedules = [
    { _id: 's1', name: '第一批', rankingGroupName: '集体拳', court: '第一场地' },
    { _id: 's2', name: '第二批', rankingGroupName: '集体拳', court: '第二场地' }
  ];
  const teamResult = { ...result, schedule: state.schedules[0] };
  state.processedData = { groupedResults: { 集体拳: [teamResult] }, teamRankings: [] };
  printProject();
  assert.deepEqual(state.printScheduleData.courts, ['第一场地', '第二场地']);
  assert.equal(state.printParticipantsData.length, 1);
  assert.equal(state.printResultsData[result._id], teamResult);
  assert.equal(state.printModalOpen, true);
});

test('合并子项生成综合成绩后仍保留每个子项的场地，可通过打印按钮完整显示', () => {
  setup();
  const childSchedules = [
    { _id: 's1', name: 'A组 拳', court: '第一场地', status: 'completed' },
    { _id: 's2', name: 'A组 剑', court: '第二场地', status: 'ongoing' }
  ];
  state.competitions = [{ ...competition, events: [{ name: '全能', isCombinedEvent: true, subEvents: ['拳', '剑'] }] }];
  state.schedules = childSchedules;
  state.results = childSchedules.map((schedule, index) => ({ ...result, _id: `r${index}`, schedule }));
  render(); processingEffect();
  assert.deepEqual(state.processedData.groupedResults['A组 全能'][0].schedule.courts, ['第一场地', '第二场地']);
  assert.ok(lights().every(light => light.props.label === '进行中'));
  printProject();
  assert.deepEqual(state.printScheduleData.courts, ['第一场地', '第二场地']);
  assert.equal(state.printResultsData[state.printParticipantsData[0].__printKey].finalScore, 18);
});

test('实时更新不重叠请求；有新成绩时仍刷新成绩，离开后不再写入页面', async () => {
  setup();
  const originalInterval = globalThis.setInterval;
  const originalClear = globalThis.clearInterval;
  let tick, cleanup;
  globalThis.setInterval = callback => { tick = callback; return 1; };
  globalThis.clearInterval = () => {};
  try {
    cleanup = refreshEffect(); await flush();
    resultVersion = 'new-score';
    let resolvePending;
    nextScheduleRead = new Promise(resolve => { resolvePending = resolve; });
    const pending = tick();
    const readsWhilePending = scheduleReads.length;
    await tick();
    assert.equal(scheduleReads.length, readsWhilePending);
    resolvePending({ data: [{ ...scheduleRows[0], status: 'completed' }] });
    await pending;
    assert.equal(resultReads.filter(params => !params.fields).length, 2);
    assert.ok(lights().every(light => light.props.label === '已结束'));
  } finally {
    cleanup?.(); globalThis.setInterval = originalInterval; globalThis.clearInterval = originalClear;
  }
});
