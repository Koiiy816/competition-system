import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Module, createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import React from 'react';
import {transformWithEsbuild} from 'vite';
import * as scoring from './trampolineRegistration.js';
import * as diving from './divingScoring.js';
const filename = fileURLToPath(new URL('../pages/CompetitionScoreEntryPage.jsx', import.meta.url));
const transformed = await transformWithEsbuild(fs.readFileSync(filename, 'utf8'), filename, {loader:'jsx', format:'cjs'});
let states = [], deps = [], pending = [], cursor = 0, effectCursor = 0;
let memos = [], memoDeps = [], memoCursor = 0;
const compiled = new Module(filename);
compiled.filename = filename;
compiled.paths = createRequire(import.meta.url).resolve.paths('react');
const originalRequire = compiled.require.bind(compiled);
compiled.require = spec => {
  if (spec === 'react') return {...React, useMemo: (fn, values) => {
    const index = memoCursor++;
    if (!memoDeps[index] || values.some((value, i) => !Object.is(value, memoDeps[index][i]))) memos[index] = fn();
    memoDeps[index] = values;
    return memos[index];
  }, useState: initial => {
    const index = cursor++;
    if (!(index in states)) states[index] = initial;
    return [states[index], value => {states[index] = typeof value === 'function' ? value(states[index]) : value;}];
  }, useEffect: (effect, values) => {
    const index = effectCursor++;
    if (!deps[index] || values.some((value, i) => !Object.is(value, deps[index][i]))) pending.push(effect);
    deps[index] = values;
  }};
  if (spec === '../utils/trampolineRegistration') return scoring;
  if (spec === '../utils/divingScoring') return diving;
  if (spec.startsWith('../')) return {};
  return originalRequire(spec);
};
compiled._compile(transformed.code, filename);
const inputs = element => {
  if (!element || typeof element !== 'object') return [];
  if (Array.isArray(element)) return element.flatMap(inputs);
  const own = element.props && Object.hasOwn(element.props, 'value') && element.props.onChange ? [element] : [];
  return [...own, ...inputs(element.props?.children)];
};
const render = (props, component = 'ScoreRow') => {
  for (let i = 0; i < 6; i++) {
    cursor = 0; effectCursor = 0; memoCursor = 0; pending = [];
    const tree = compiled.exports[component](props);
    if (!pending.length) return tree;
    pending.forEach(effect => effect());
  }
  throw new Error('Unexpected state update loop');
};
test('蹦床操撤销检录/缺席后，即使存在未保存草稿和旧缓存也清空七栏、扣分及总分', () => {
  for (const status of ['not_checked', 'absent']) {
    states = []; deps = []; memos = []; memoDeps = [];
    let props = {participant:{_id:'team',schoolName:'测试学校'},index:0,judgeCount:7,scoringType:'routine',
      isChiefOrAdmin:true,canEdit:true,checkInStatus:'checked',scheduleStatus:'ongoing',
      initialResult:{score:19.5,status:'verified',details:{scoringType:'routine',scores:[8,9,10,7,8,9,3],deduction:0.5}}};
    let tree = render(props);
    assert.deepEqual(inputs(tree).map(input => input.props.value), [8,9,10,7,8,9,3,0.5]);
    inputs(tree)[0].props.onChange({target:{value:'6'}});
    tree = render(props);
    assert.equal(inputs(tree)[0].props.value, '6');
    assert.equal(states[4], true);
    // 保留旧接口结果，复现检录已变更、成绩刷新尚未返回的时间窗口。
    props = {...props, checkInStatus:status};
    tree = render(props);
    assert.deepEqual(inputs(tree).map(input => input.props.value), Array(8).fill(''));
    assert.ok(inputs(tree).every(input => input.props.disabled));
    assert.equal(states[2], 0);
    assert.equal(states[4], false);
    props = {...props, checkInStatus:'checked',initialResult:undefined};
    tree = render(props);
    assert.deepEqual(inputs(tree).map(input => input.props.value), Array(8).fill(''));
  }
});

for (const [label,scoringType,judgeCount] of [['武术/普通项目',null,5],['小网','small',2],['大网','large',7]]) {
  test(`${label}同样清除未保存分数和扣分，重新检录不复活旧分`, () => {
    for (const checkInStatus of ['not_checked','absent']) {
      states = []; deps = []; memos = []; memoDeps = [];
      const props = {participant:{_id:'p'},index:0,scoringType,judgeCount,isChiefOrAdmin:true,canEdit:true,
        scheduleStatus:'ongoing',checkInStatus:'checked',initialResult:{score:20,status:'verified',details:{scoringType,scores:Array(judgeCount).fill(8),deduction:0.5}}};
      let tree = render(props);
      assert.equal(inputs(tree).length,judgeCount + 1);
      inputs(tree)[0].props.onChange({target:{value:'6'}});
      render(props);
      tree = render({...props,checkInStatus});
      assert.deepEqual(inputs(tree).map(input => input.props.value),Array(judgeCount + 1).fill(''));
      assert.ok(inputs(tree).every(input => input.props.disabled));
      tree = render({...props,initialResult:undefined});
      assert.deepEqual(inputs(tree).map(input => input.props.value),Array(judgeCount + 1).fill(''));
    }
  });
}
for (const component of ['DivingScoreCard','StrengthScoreCard']) {
  test(`${component}撤销检录或缺席后，清除逐动作/小项草稿并禁用输入`, () => {
    for (const checkInStatus of ['not_checked','absent']) {
      states = []; deps = []; memos = []; memoDeps = [];
      const strength = component === 'StrengthScoreCard';
      const name = strength ? '提膝跳' : '101A';
      const props = {participant:{_id:'p',additionalInfo:{divingPlan:{dives:[{actionCode:name,actionName:name,difficulty:1.2}]}}},
        schedule:{name:strength ? '素质力量' : '个人跳水'},format:'individual',isChiefOrAdmin:true,canEdit:true,
        scheduleStatus:'ongoing',checkInStatus:'checked',initialResult:{score:20,status:'verified',details:strength
          ? {events:[{actionName:name,rawScore:13,rank:1,points:20}]}
          : {dives:[{scores:[8,8,8,8,8],deduction:0}],publishedRound:0}}};
      let tree = render(props,component);
      assert.equal(inputs(tree).length,strength ? 1 : 5);
      inputs(tree)[0].props.onChange({target:{value:'6'}});
      render(props,component);
      tree = render({...props,checkInStatus},component);
      assert.ok(inputs(tree).every(input => input.props.value === '' && input.props.disabled));
      assert.equal(states[1],false);
      tree = render({...props,initialResult:undefined},component);
      assert.ok(inputs(tree).every(input => input.props.value === ''));
    }
  });
}
