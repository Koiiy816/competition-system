import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Module, createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { transformWithEsbuild } from 'vite';

const filename = fileURLToPath(new URL('../components/PrintPreviewModal.jsx', import.meta.url));
const compiled = new Module(filename);
compiled.filename = filename;
compiled.paths = createRequire(import.meta.url).resolve.paths('react');
const originalRequire = compiled.require.bind(compiled);
let states, cursor, stored, printCalls;
compiled.require = spec => spec === 'react' ? { ...React, useEffect: () => {}, useState: initial => {
  const index = cursor++;
  if (!Object.hasOwn(states, index)) states[index] = typeof initial === 'function' ? initial() : initial;
  return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
} } : originalRequire(spec);
const transformed = await transformWithEsbuild(fs.readFileSync(filename, 'utf8'), filename, { loader: 'jsx', format: 'cjs' });
compiled._compile(transformed.code, filename);
const nodes = element => Array.isArray(element) ? element.flatMap(nodes) : !element?.props ? [] : [element, ...nodes(element.props.children)];
const textOf = element => Array.isArray(element) ? element.map(textOf).join('') : element?.props ? textOf(element.props.children) : typeof element === 'string' ? element : '';
const baseProps = { open: true, schedule: { name: '项目', courts: ['第一场地', '第二场地'] }, participants: [], results: {} };
const render = (overrides = {}) => { cursor = 0; return nodes(compiled.exports.default({ ...baseProps, ...overrides })); };
const setup = () => {
  states = []; stored = new Map(); printCalls = 0;
  globalThis.localStorage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) };
  globalThis.window = { print: () => { printCalls++; } };
};
const printable = tree => tree.find(node => node.props.className === 'printable-content');
const court = tree => nodes(printable(tree)).find(node => node.props.className === 'result-print-court');
const checkbox = tree => tree.find(node => node.props.label === '显示项目场地')?.props.control;

test('场地默认隐藏，勾选后同时进入预览与打印内容，取消即隐藏且开关不参与打印', () => {
  setup();
  assert.equal(checkbox(render()).props.checked, false);
  assert.equal(court(render()), undefined);
  checkbox(render()).props.onChange({ target: { checked: true } });
  assert.equal(textOf(court(render())), '场地：第一场地、第二场地');
  assert.ok(!nodes(printable(render())).some(node => node.props.label === '显示项目场地'));
  render().find(node => node.props.onClick && textOf(node) === '打印').props.onClick();
  assert.equal(printCalls, 1);
  checkbox(render()).props.onChange({ target: { checked: false } });
  assert.equal(court(render()), undefined);
});

test('普通、跳水、素质力量的名次与明细打印均支持场地开关，团体总分不出现项目场地', () => {
  setup(); checkbox(render()).props.onChange({ target: { checked: true } });
  for (const schedule of [
    { name: '武术项目' }, { name: '跳水项目', scoringMode: 'diving' },
    { name: '跳水项目', scoringMode: 'diving', divingPrintType: 'detail' },
    { name: '素质力量' }, { name: '素质力量', divingPrintType: 'detail' }
  ]) {
    assert.equal(textOf(court(render({ schedule: { ...schedule, court: '一号场地' } }))), '场地：一号场地');
  }
  assert.equal(checkbox(render({ isTeamRanking: true })), undefined);
  assert.equal(court(render({ isTeamRanking: true })), undefined);
});

test('勾选后优先显示场地而非场馆，兼容旧字段、合并成绩、测试数据排除及未设置', () => {
  setup(); checkbox(render()).props.onChange({ target: { checked: true } });
  assert.equal(textOf(court(render({ schedule: { court: '第一场地', location: '体育馆' } }))), '场地：第一场地');
  assert.equal(textOf(court(render({ schedule: { location: '历史场地' } }))), '场地：历史场地');
  assert.equal(textOf(court(render({ schedule: { courts: [], location: '体育馆' } }))), '场地：未设置');
  const results = { a: { schedule: { courts: ['第二场地', '第一场地'] } }, b: { schedule: { court: '第二场地' } },
    test: { participant: { isTest: true }, schedule: { court: '测试场地' } } };
  assert.equal(textOf(court(render({ schedule: { courts: [] }, results }))), '场地：第一场地、第二场地');
});

test('自定义签名栏文字自动保存，重开后保留，留空隐藏且不影响场地选择', () => {
  setup();
  const labelInput = () => render().find(node => node.props.label === '签名栏文字');
  labelInput().props.onChange({ target: { value: '技术监督签名：' } });
  assert.equal(stored.get('results_print_signature_label'), '技术监督签名：');
  states = [];
  assert.equal(labelInput().props.value, '技术监督签名：');
  assert.ok(nodes(printable(render())).some(node => node.props.className === 'chief-signature' && textOf(node).includes('技术监督签名：')));
  labelInput().props.onChange({ target: { value: '' } });
  assert.ok(!nodes(printable(render())).some(node => node.props.className === 'chief-signature'));
  assert.equal(checkbox(render()).props.checked, false);
});

test('打印标题、副标题可手工编辑，勾选场地不会覆盖输入内容', () => {
  setup();
  for (const [label, value] of [['打印标题', '自定义成绩标题'], ['副标题（时间/地点）', '自定义副标题']]) {
    render().find(node => node.props.label === label).props.onChange({ target: { value } });
  }
  checkbox(render()).props.onChange({ target: { checked: true } });
  assert.ok(textOf(printable(render())).includes('自定义成绩标题'));
  assert.ok(textOf(printable(render())).includes('自定义副标题'));
});
