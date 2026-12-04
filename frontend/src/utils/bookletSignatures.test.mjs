import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Module, createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { transformWithEsbuild } from 'vite';
import { BOOKLET_SIGNATURES_KEY } from './bookletSignatures.js';

const filename = fileURLToPath(new URL('../components/PrintAllResultsModal.jsx', import.meta.url));
const compiled = new Module(filename);
compiled.filename = filename;
compiled.paths = createRequire(import.meta.url).resolve.paths('react');
const originalRequire = compiled.require.bind(compiled);
let states, stateCursor, dependencies, effectCursor, effects, stored, readers, failSave;
compiled.require = spec => spec === 'react' ? { ...React,
  useState: initial => {
    const index = stateCursor++;
    if (!Object.hasOwn(states, index)) states[index] = typeof initial === 'function' ? initial() : initial;
    return [states[index], next => { states[index] = typeof next === 'function' ? next(states[index]) : next; }];
  },
  useEffect: (effect, nextDependencies) => {
    const index = effectCursor++;
    if (!dependencies[index] || nextDependencies.some((value, i) => value !== dependencies[index][i])) effects.push(effect);
    dependencies[index] = nextDependencies;
  }
} : originalRequire(spec);
const transformed = await transformWithEsbuild(fs.readFileSync(filename, 'utf8'), filename, { loader: 'jsx', format: 'cjs' });
compiled._compile(transformed.code, filename);
const nodes = element => Array.isArray(element) ? element.flatMap(nodes) : !element?.props ? [] : [element, ...nodes(element.props.children)];
const textOf = element => Array.isArray(element) ? element.map(textOf).join('') : element?.props ? textOf(element.props.children) : typeof element === 'string' ? element : '';
const props = { open: true, competition: { sportType: 'wushu', name: 'Booklet title' }, groupedResults: {
  Project: [{ _id: 'result', finalScore: 9, participant: { name: 'Athlete' }, schedule: { court: '第一场地' } }]
} };
const render = (overrides = {}) => {
  stateCursor = 0; effectCursor = 0; effects = [];
  const tree = nodes(compiled.exports.default({ ...props, ...overrides }));
  effects.forEach(effect => effect());
  return tree;
};
const remount = () => { states = []; dependencies = []; return render(); };
const setup = (initial = {}) => {
  stored = new Map(Object.entries(initial)); readers = []; failSave = false;
  globalThis.localStorage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => {
    if (failSave) throw new Error('Quota exceeded');
    stored.set(key, value);
  } };
  globalThis.FileReader = class {
    constructor() { readers.push(this); }
    readAsDataURL() {}
    complete(image) { this.result = image; this.onload(); this.onloadend(); }
    fail() { this.onerror(); this.onloadend(); }
  };
  remount();
};
const click = (label, index = 0) => {
  const button = render().filter(node => node.props.onClick && textOf(node) === label)[index];
  assert.ok(button, `Missing button: ${label}`);
  button.props.onClick(); render();
};
const rename = (index, value) => {
  render().filter(node => node.props.label === '签名栏目名称')[index].props.onChange({ target: { value } }); render();
};
const upload = (label, index = 1) => {
  const input = render().find(node => node.type === 'input' && node.props['aria-label'] === `${label}签名位 ${index}`);
  assert.ok(input);
  input.props.onChange({ target: { files: [{ type: 'image/png' }], value: 'signature.png' } });
  render();
  return readers.at(-1);
};
const saved = () => JSON.parse(stored.get(BOOKLET_SIGNATURES_KEY));
const signaturePage = () => render().find(node => node.props.className === 'report-page chief-signature-page');

test('旧签名自动迁移，保留每类多个图片及原始单项打印设置', () => {
  setup({ chief_signatures: JSON.stringify(['chief1', 'chief2']), deputy_chief_signatures: JSON.stringify(['deputy']), organizer_signature: 'organizer', chief_signature: 'individual' });
  assert.deepEqual(saved().map(group => group.label), ['裁判长', '副裁判长', '编排长']);
  assert.deepEqual(saved()[0].slots.map(slot => slot.image), ['chief1', 'chief2']);
  assert.equal(saved()[2].slots[0].image, 'organizer');
  assert.equal(stored.get('chief_signature'), 'individual');
});

test('自定义栏目、增删签名位与上传图片保存后重开，打印位置与名称对应', () => {
  setup();
  click('新增签名栏目'); rename(3, '技术代表');
  upload('技术代表').complete('data:image/png;base64,FIRST'); render();
  click('增加签名位', 3);
  upload('技术代表', 2).complete('data:image/png;base64,SECOND'); render();
  click('删除栏目', 2);
  const before = saved();
  remount();
  assert.deepEqual(saved(), before);
  assert.deepEqual(saved().map(group => group.label), ['裁判长', '副裁判长', '技术代表']);
  const printed = nodes(signaturePage()).filter(node => node.type === 'img');
  assert.deepEqual(printed.map(node => [node.props.alt, node.props.src]), [
    ['技术代表签名 1', 'data:image/png;base64,FIRST'], ['技术代表签名 2', 'data:image/png;base64,SECOND']
  ]);
  click('删除签名位'); remount();
  assert.deepEqual(saved().at(-1).slots.map(slot => slot.image), ['data:image/png;base64,SECOND']);
  click('清除图片'); remount();
  assert.equal(saved().at(-1).slots[0].image, '');
});

test('删除全部栏目后持久保存空格式，隐藏签名页并保留一次赛事标题', () => {
  setup({ chief_signature: 'legacy' });
  for (let i = 0; i < 3; i++) click('删除栏目');
  remount();
  assert.deepEqual(saved(), []);
  assert.equal(signaturePage(), undefined);
  assert.equal(render().filter(node => node.props.className === 'report-title').length, 1);
  assert.equal(render({ teamRankings: [{ schoolName: 'Team', totalPoints: 13 }] }).filter(node => node.props.className === 'report-title').length, 1);
  click('新增签名栏目'); remount();
  assert.equal(saved().length, 1);
  assert.ok(signaturePage());
});

test('读取图片期间修改名称和删除栏目不会被回调覆盖，已删除位置不会恢复', () => {
  setup();
  const reader = upload('裁判长');
  assert.equal(render().find(node => textOf(node) === '签名读取中…').props.disabled, true);
  rename(0, '总裁判长'); click('删除栏目', 1);
  reader.complete('data:image/png;base64,CHIEF'); render();
  assert.equal(saved()[0].label, '总裁判长');
  assert.equal(saved().length, 2);
  assert.equal(saved()[0].slots[0].image, 'data:image/png;base64,CHIEF');
  const deletedReader = upload('总裁判长'); click('删除栏目');
  deletedReader.complete('data:image/png;base64,DELETED'); render();
  assert.equal(saved().length, 1);
  assert.ok(!JSON.stringify(saved()).includes('DELETED'));
});

test('保存失败和图片读取失败显示错误，读取结束后恢复打印', () => {
  setup(); failSave = true; rename(0, '修改名称');
  assert.ok(render().some(node => node.props.severity === 'error' && textOf(node).includes('未能保存')));
  failSave = false;
  upload('修改名称').fail();
  assert.ok(render().some(node => node.props.severity === 'error' && textOf(node).includes('读取失败')));
  assert.equal(render().find(node => node.props.onClick && textOf(node) === '打印').props.disabled, false);
});

test('武术总成绩册含多个项目、团体总分及签名时，赛事标题始终只在开头出现一次', () => {
  setup();
  const tree = render({ teamRankings: [{ schoolName: '单位', totalPoints: 13 }], groupedResults: {
    '项目一': props.groupedResults.Project,
    '项目二': props.groupedResults.Project
  } });
  const printable = tree.find(node => node.props.className === 'all-results-printable');
  const sections = nodes(printable).filter(node => node.props.className?.includes('report-page'));
  assert.equal(nodes(printable).filter(node => node.props.className === 'report-title').length, 1);
  assert.ok(nodes(sections[0]).some(node => node.props.className === 'report-title'));
  assert.equal(sections.length, 4);
  assert.equal(nodes(printable).filter(node => node.props.className === 'report-subtitle').length, 3);
});

test('赛事专区属性优先于旧类型，武术奖项表、跳水及蹦床类别显示正确', () => {
  setup();
  for (const [competition, label] of [
    [{ sportType: 'wushu', type: '跳水', awardRules: { enabled: true, mode: 'wushu_floor_percentage' } }, '武术'],
    [{ type: '武术' }, '武术'], [{ sportType: 'diving' }, '跳水'], [{ sportType: 'trampoline' }, '蹦床']
  ]) {
    const tree = render({ competition: { name: '赛事', ...competition } });
    if (competition.sportType === 'trampoline') {
      assert.ok(tree.some(node => node.props.className === 'report-subtitle' && textOf(node) === '成绩公告'));
      assert.equal(tree.filter(node => node.props.className === 'report-meta').length, 0);
    } else {
      const meta = tree.find(node => node.props.className === 'report-meta');
      assert.equal(meta.props.children[0].props.children, label);
    }
    if (competition.awardRules) assert.ok(tree.some(node => node.props.align === 'center' && textOf(node) === '奖项'));
  }
});

test('总成绩册各项目显示自身场地，分场项目汇总全部场地，未配置时明确提示', () => {
  setup();
  const row = court => ({ finalScore: 9, participant: { name: '选手' }, schedule: { court } });
  const tree = render({ groupedResults: {
    '项目一': [row('一号场地')],
    '分场项目': [row('第二场地'), row('第一场地'), row('第二场地')],
    '未编排场地': [row('')]
  } });
  assert.deepEqual(tree.filter(node => node.props.className === 'report-court').map(textOf), [
    '场地：一号场地', '场地：第一场地、第二场地', '场地：未设置'
  ]);
});

test('总成绩册预览项目间有统一留白，打印保留分页、表头与行的防拆分设置', () => {
  setup();
  const printable = render().find(node => node.props.className === 'all-results-printable');
  const sx = printable.props.sx;
  assert.ok(parseFloat(sx['& > .report-page + .report-page'].mt) > 0);
  assert.equal(sx['& .report-header'].breakAfter, 'avoid');
  assert.equal(sx['& .report-table tr'].breakInside, 'avoid');
  const printStyles = nodes(printable).filter(node => node.type === 'style').map(textOf).join('');
  assert.match(printStyles, /\.report-page\s*\{[^}]*break-before:\s*page/);
  assert.match(printStyles, /\.report-page:first-child\s*\{[^}]*break-before:\s*auto/);
});

test('无效签名文件不替换原图，不进入读取状态，损坏存储回退到原签名', () => {
  setup({ [BOOKLET_SIGNATURES_KEY]: '{broken', chief_signature: 'original' });
  const before = saved();
  render().find(node => node.type === 'input').props.onChange({ target: { files: [{ type: 'text/plain' }], value: 'bad.txt' } });
  assert.deepEqual(saved(), before);
  assert.equal(readers.length, 0);
  assert.ok(render().some(node => node.props.severity === 'error' && textOf(node).includes('图片格式')));
});

