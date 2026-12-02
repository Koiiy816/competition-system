import test from 'node:test';
import assert from 'node:assert/strict';
import XLSX from 'xlsx-js-style';
import { unzipSync, strFromU8 } from 'fflate';
import { collectTrampolineRounds, findPreparationGaps, findUnscheduledTrampolineEntries, makeTrampolineStartOrderWorkbook, serializeTrampolineStartOrderWorkbook } from './trampolineStartOrderExcel.js';

test('蹦床表按时间分轮，合并场次保留组内顺序，准备活动须明确选择', () => {
  const placement = { scheduleDate: '2026-12-06', timeSlot: '下午', court: '一号场地' };
  const u14 = { _id: 'u14', name: 'U14组 大网个人', participants: [{ _id: 'a', name: '甲' }, { _id: 'b', name: '乙' }] };
  const u8 = { _id: 'u8', name: 'U8组 大网个人', participants: [{ _id: 'c', name: '丙' }] };
  const runs = [
    { ...placement, name: '男子大网', gender: 'male', exactTime: '14:30-15:10', groups: [{ schedule: 'u14', participants: ['b', 'a'] }, { schedule: 'u8', participants: ['c'] }] },
    { ...placement, name: '女子大网', gender: 'female', exactTime: '15:30-16:00', groups: [] }
  ];
  const sections = collectTrampolineRounds([u14, u8], runs);
  assert.equal(sections.length, 1);
  const gaps = findPreparationGaps(sections);
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].minutes, 20);
  const book = makeTrampolineStartOrderWorkbook({ name: '测试赛' }, sections, [gaps[0].key]);
  const sheet = book.Sheets[book.SheetNames[0]];
  const text = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' }).map(row => row.join(' ')).join('\n');
  assert.match(text, /第二轮赛前准备活动 20 分钟/);
  assert.match(text, /第一轮\n14:30-15:10/);
  assert.match(text, /第二轮\n15:30-16:00/);
  assert.ok(text.indexOf('乙') < text.indexOf('甲'));
  assert.ok(text.indexOf('甲') < text.indexOf('丙'));
  const noGaps = makeTrampolineStartOrderWorkbook({}, sections, []);
  assert.doesNotMatch(JSON.stringify(noGaps.Sheets[noGaps.SheetNames[0]]), /赛前准备/);
  const binary = serializeTrampolineStartOrderWorkbook(book);
  const restored = XLSX.read(binary, { type: 'buffer', cellStyles: true });
  assert.ok(restored.Sheets[restored.SheetNames[0]]['!merges'].length);
  const xml = strFromU8(unzipSync(binary)['xl/worksheets/sheet1.xml']);
  assert.match(xml, /fitToWidth="1"/);
  assert.match(xml, /fitToPage="1"/);
});

test('未排程且未全部加入已排程合并场次的项目会被列出', () => {
  const schedules = [{ _id: 'a', name: 'U14组', participants: [{ _id: 'p1' }, { _id: 'p2' }] }];
  const runs = [{ name: '男子', scheduleDate: '2026-12-06', timeSlot: '下午', court: '一号', groups: [{ schedule: 'a', participants: ['p1'] }] }];
  assert.deepEqual(findUnscheduledTrampolineEntries(schedules, runs), ['U14组']);
  runs[0].groups[0].participants.push('p2');
  assert.deepEqual(findUnscheduledTrampolineEntries(schedules, runs), []);
});

test('已排程原赛程只保留未纳入合并场次的选手', () => {
  const schedule = { _id: 'a', name: 'U14组 大网个人', scheduleDate: '2026-12-06', timeSlot: '下午', court: '一号', exactTime: '14:00-14:20', participants: [{ _id: 'p1', name: '甲' }, { _id: 'p2', name: '乙' }] };
  const run = { name: '男子', gender: 'male', scheduleDate: '2026-12-06', timeSlot: '下午', court: '一号', exactTime: '14:30-15:10', groups: [{ schedule: 'a', participants: ['p1'] }] };
  const sections = collectTrampolineRounds([schedule], [run]);
  assert.deepEqual(sections[0].rounds[0].entries[0].participants.map(p => p.name), ['乙']);
  assert.deepEqual(sections[0].rounds[1].entries[0].participants.map(p => p.name), ['甲']);
});

test('混排 Excel 保持跨年龄组顺序并显示各自组别', () => {
  const schedules = [{ _id: 'u14', name: 'U14组 大网个人', participants: [{ _id: 'a', name: '甲' }, { _id: 'b', name: '乙' }] }, { _id: 'u8', name: 'U8组 大网个人', participants: [{ _id: 'c', name: '丙' }] }];
  const run = { name: '男子混排', gender: 'male', scheduleDate: '2026-12-06', timeSlot: '下午', court: '一号', exactTime: '14:30-15:10', orderMode: 'mixed', groups: [{ schedule: 'u14', participants: ['a', 'b'] }, { schedule: 'u8', participants: ['c'] }], performanceOrder: [{ schedule: 'u14', participant: 'a' }, { schedule: 'u8', participant: 'c' }, { schedule: 'u14', participant: 'b' }] };
  const sections = collectTrampolineRounds(schedules, [run]);
  const sheet = makeTrampolineStartOrderWorkbook({}, sections).Sheets['运动员出场顺序'];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  const text = rows.map(row => row.join(' ')).join('\n');
  assert.ok(text.indexOf('甲') < text.indexOf('丙') && text.indexOf('丙') < text.indexOf('乙'));
  assert.equal(rows.filter(row => row[1] === 'U14/U8组').length, 1);
  assert.match(text, /男子3人（按出场顺序）/);
  assert.match(text, /甲（U14）/);
  assert.match(text, /丙（U8）/);
  assert.match(text, /乙（U14）/);
});

test('混排名单超过六人时按从左到右、从上到下延续', () => {
  const schedules = [{ _id: 'a', name: 'U14组 大网个人', participants: Array.from({ length: 4 }, (_, i) => ({ _id: `a${i}`, name: `甲${i}` })) }, { _id: 'b', name: 'U8组 大网个人', participants: Array.from({ length: 4 }, (_, i) => ({ _id: `b${i}`, name: `乙${i}` })) }];
  const order = Array.from({ length: 8 }, (_, i) => ({ schedule: i % 2 ? 'b' : 'a', participant: `${i % 2 ? 'b' : 'a'}${Math.floor(i / 2)}` }));
  const run = { name: '男子混排', gender: 'male', scheduleDate: '2026-12-06', timeSlot: '下午', court: '一号', exactTime: '14:30-15:10', orderMode: 'mixed', groups: schedules.map(s => ({ schedule: s._id, participants: s.participants.map(p => p._id) })), performanceOrder: order };
  const sheet = makeTrampolineStartOrderWorkbook({}, collectTrampolineRounds(schedules, [run])).Sheets['运动员出场顺序'];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  const names = rows.flatMap(row => row.slice(3, 9)).filter(value => /^(甲|乙)\d/.test(value));
  assert.deepEqual(names, ['甲0（U14）', '乙0（U8）', '甲1（U14）', '乙1（U8）', '甲2（U14）', '乙2（U8）', '甲3（U14）', '乙3（U8）']);
});

test('相同时段合并为一轮，队伍人数来源于队员，已合并选手不重复', () => {
  const base = { scheduleDate: '2026-12-06', timeSlot: '上午', court: '一号场地', exactTime: '9:20-10:00' };
  const events = [
    { ...base, _id: 'team', name: '小学组 蹦床操', order: 1, participants: [{ _id: 't', isVirtualTeam: true, teamName: '南油小学队', teamMembers: [{ name: '甲' }, { name: '乙' }] }] },
    { ...base, _id: 'solo', name: 'U8组 小网男子个人', order: 2, participants: [{ _id: 'p', name: '王小明' }] }
  ];
  const sections = collectTrampolineRounds(events, []);
  assert.equal(sections[0].rounds.length, 1);
  const sheet = makeTrampolineStartOrderWorkbook({}, sections).Sheets['运动员出场顺序'];
  const text = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' }).map(row => row.join(' ')).join('\n');
  assert.match(text, /南油小学队  2人/);
  assert.match(text, /王小明/);
  assert.ok(sheet['!merges'].some(m => m.s.c === 0 && m.e.r > m.s.r));
});
