import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Module, createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformWithEsbuild } from 'vite';
import * as trampolinePlan from './trampolinePlan.js';

const filename = fileURLToPath(new URL('../pages/CompetitionScoreEntryPage.jsx', import.meta.url));
const transformed = await transformWithEsbuild(fs.readFileSync(filename, 'utf8'), filename, { loader: 'jsx', format: 'cjs' });
const compiled = new Module(filename);
compiled.filename = filename;
compiled.paths = createRequire(import.meta.url).resolve.paths('react');
const originalRequire = compiled.require.bind(compiled);
compiled.require = spec => spec === '../utils/trampolinePlan' ? trampolinePlan : spec.startsWith('../') ? {} : originalRequire(spec);
compiled._compile(transformed.code, filename);

const render = (hideParticipantName, judgeCount = 2) => renderToStaticMarkup(React.createElement('table', null,
  React.createElement('tbody', null, React.createElement(compiled.exports.ScoreRow, {
    participant: { _id: 'test', name: '不应显示的队员姓名', schoolName: '测试代表学校' },
    displayNameContent: '不应显示的队员姓名', hideParticipantName,
    judgeCount, scoringType: judgeCount === 7 ? 'large' : 'small', index: 0, isChiefOrAdmin: true, canEdit: true, checkInStatus: 'checked'
  }))));

test('蹦床操打分行只显示学校，不输出队员姓名，并仅渲染两个技术裁判输入', () => {
  const html = render(true);
  assert.ok(html.includes('测试代表学校'));
  assert.ok(!html.includes('不应显示的队员姓名'));
  // 两个裁判分数和一个裁判长扣分输入框。
  assert.equal((html.match(/<input\b/g) || []).length, 3);
});

test('其他项目打分行继续显示姓名和学校', () => {
  const html = render(false);
  assert.ok(html.includes('测试代表学校'));
  assert.ok(html.includes('不应显示的队员姓名'));
});

test('大网完整显示七个维度和一个裁判长扣分输入', () => {
  assert.equal((render(false, 7).match(/<input\b/g) || []).length, 8);
});

test('大网保留两套评分和D分输入，隐藏额外的动作表难度单元格', () => {
  const actions = Array.from({ length: 10 }, () => ({ actionCode: '30', posture: 'o', difficulty: 0.3 }));
  const html = renderToStaticMarkup(React.createElement('table', null, React.createElement('tbody', null,
    React.createElement(compiled.exports.LargeTrampolineScoreRows, {
      participant: { _id: 'test', schoolName: '测试代表学校', additionalInfo: { trampolinePlan: { routines: [
        { actions, totalDifficulty: 3 }, { actions, totalDifficulty: 5 }
      ] } } }, displayNameContent: '两套选手', judgeCount: 7, scoringType: 'large',
      index: 0, isChiefOrAdmin: true, canEdit: true, checkInStatus: 'checked'
    }))));
  assert.ok(html.includes('蹦床1') && html.includes('蹦床2'));
  assert.ok(!html.includes('3.00') && !html.includes('5.00'));
  assert.equal((html.match(/<input\b/g) || []).length, 16);
  assert.equal((html.match(/两套选手/g) || []).length, 1);
  assert.ok(html.includes('rowspan="2"'));
  assert.ok(html.includes('待两套评分'));
  // 首行 17 格、第二行 11 格，姓名单位等信息合并；不再有两格动作表难度。
  assert.equal((html.match(/<td\b/g) || []).length, 28);
});

test('合并场次卡片两套动作各有全部评分，普通裁判只能编辑自己的评分', () => {
  const html = renderToStaticMarkup(React.createElement(compiled.exports.LargeTrampolineScoreRows, {
    participant: { _id: 'test', name: '测试选手', schoolName: '测试学校' }, displayNameContent: '测试选手',
    judgeCount: 7, scoringType: 'large', cardLayout: true, index: 0, isChiefOrAdmin: false,
    allowedIndex: 1, canEdit: true, checkInStatus: 'checked'
  }));
  const inputs = html.match(/<input\b[^>]*>/g) || [];
  assert.equal(inputs.length, 16);
  assert.equal(inputs.filter(input => !/\bdisabled=/.test(input)).length, 2);
  assert.ok(html.includes('蹦床1') && html.includes('蹦床2') && html.includes('测试选手'));
  assert.ok(html.includes('蹦床1 E2 技术') && html.includes('蹦床2 裁判长扣分'));
  assert.ok(!html.includes('min-width:1600px'));
});
