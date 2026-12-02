import XLSX from 'xlsx-js-style';
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import { combinedRunAsSchedule, getCombinedRunOrder } from './trampolineCombinedRunRoster.js';
import { compareCourts } from './courtSort.js';

const idOf = value => String(value?._id || value || '');
const slots = { '上午': 0, '下午': 1, '晚上': 2 };
const numberText = n => ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'][n - 1] || String(n);
const parseTime = value => {
  const match = String(value || '').match(/(\d{1,2}):(\d{2})\s*[-–—~～至]\s*(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const [, h1, m1, h2, m2] = match.map(Number);
  if (h1 > 23 || h2 > 23 || m1 > 59 || m2 > 59 || h2 * 60 + m2 <= h1 * 60 + m1) return null;
  return { start: h1 * 60 + m1, end: h2 * 60 + m2, label: `${h1}:${String(m1).padStart(2, '0')}-${h2}:${String(m2).padStart(2, '0')}` };
};
const dateText = value => {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return String(value || '日期未填写');
  const [, y, m, d] = match;
  return `${Number(m)}月${Number(d)}日（星期${'日一二三四五六'[new Date(Date.UTC(Number(y), Number(m) - 1, Number(d))).getUTCDay()]}）`;
};
const ageName = value => String(value || '').match(/(?:U\d+|幼儿|小学|中学|成人|青少年)组/i)?.[0] || '';
const isTeam = p => p.isVirtualTeam || p.type === 'team';
const genderLabel = value => ({ male: '男子', female: '女子', 男: '男子', 女: '女子' }[String(value || '').toLowerCase()] || '');

// Filter only the participants already included in an independent run, keeping
// other participants in the original scheduled event intact.
export function collectTrampolineRounds(schedules, runs) {
  const byId = new Map(schedules.map(schedule => [idOf(schedule), schedule]));
  const combined = runs.map(run => ({ ...combinedRunAsSchedule(run, schedules), groups: (run.groups || []).map(group => {
    const schedule = byId.get(idOf(group.schedule));
    const roster = new Map((schedule?.participants || []).map(person => [idOf(person), person]));
    return { ...group, displayName: schedule?.name || '', roster: (group.participants || []).map(id => roster.get(idOf(id))).filter(Boolean) };
  }) }));
  const included = new Map();
  for (const run of runs.filter(item => item.scheduleDate && item.timeSlot && item.court)) for (const group of run.groups || []) {
    const key = idOf(group.schedule);
    if (!included.has(key)) included.set(key, new Set());
    for (const participant of group.participants || []) included.get(key).add(idOf(participant));
  }
  const originals = schedules.map(schedule => ({ ...schedule, participants: (schedule.participants || []).filter(p => !included.get(idOf(schedule))?.has(idOf(p))) }))
    .filter(schedule => schedule.participants.length || !included.has(idOf(schedule)));
  const items = [...originals, ...combined].filter(item => item.scheduleDate && item.timeSlot && item.court);
  items.sort((a, b) => String(a.scheduleDate).localeCompare(String(b.scheduleDate)) || (slots[a.timeSlot] ?? 99) - (slots[b.timeSlot] ?? 99)
    || compareCourts(a.court, b.court) || (parseTime(a.exactTime)?.start ?? 9999) - (parseTime(b.exactTime)?.start ?? 9999) || Number(a.order || 0) - Number(b.order || 0));
  const sections = [];
  for (const item of items) {
    const date = String(item.scheduleDate).slice(0, 10);
    let section = sections.find(s => s.date === date && s.timeSlot === item.timeSlot && s.court === item.court);
    if (!section) { section = { date, timeSlot: item.timeSlot, court: item.court, rounds: [] }; sections.push(section); }
    const time = parseTime(item.exactTime);
    let round = time && section.rounds.find(r => r.time?.start === time.start && r.time?.end === time.end);
    if (!round) { round = { time, rawTime: item.exactTime || '', entries: [] }; section.rounds.push(round); }
    round.entries.push(item);
  }
  return sections;
}

export function findPreparationGaps(sections) {
  return sections.flatMap(section => section.rounds.flatMap((round, index) => {
    const previous = section.rounds[index - 1];
    if (!previous?.time || !round.time || round.time.start <= previous.time.end) return [];
    const minutes = round.time.start - previous.time.end;
    return [{ key: `${section.date}|${section.timeSlot}|${section.court}|${index}`, date: section.date, timeSlot: section.timeSlot, court: section.court, nextRound: index + 1, minutes, from: previous.time.label.split('-')[1], to: round.time.label.split('-')[0] }];
  }));
}

export function findUnscheduledTrampolineEntries(schedules, runs) {
  const covered = new Map();
  for (const run of runs.filter(item => item.scheduleDate && item.timeSlot && item.court)) for (const group of run.groups || []) {
    const key = idOf(group.schedule);
    if (!covered.has(key)) covered.set(key, new Set());
    (group.participants || []).forEach(participant => covered.get(key).add(idOf(participant)));
  }
  const events = schedules.filter(item => !item.scheduleDate || !item.timeSlot || !item.court).filter(item => {
    const participants = item.participants || [];
    return !participants.length || participants.some(person => !covered.get(idOf(item))?.has(idOf(person)));
  }).map(item => item.name || '未命名项目');
  const unassignedRuns = runs.filter(item => !item.scheduleDate || !item.timeSlot || !item.court).map(item => `${item.name || '未命名场次'}（合并场次）`);
  return [...events, ...unassignedRuns];
}

export function makeTrampolineStartOrderWorkbook(competition, sections, selectedGaps = []) {
  const rows = [], merges = [], heights = [], kinds = [];
  const push = (values, kind = 'body', height = 23) => { rows.push([...values, ...Array(Math.max(0, 9 - values.length)).fill('')]); kinds.push(kind); heights.push({ hpt: height }); return rows.length - 1; };
  const merge = (r1, c1, r2, c2) => { if (r1 !== r2 || c1 !== c2) merges.push({ s: { r: r1, c: c1 }, e: { r: r2, c: c2 } }); };
  const full = (value, kind, height) => { const row = push([value], kind, height); merge(row, 0, row, 8); };
  full(competition?.name || '比赛', 'title', 33);
  full('运动员出场顺序', 'title', 33);
  const gapKeys = new Set(selectedGaps);
  for (const section of sections) {
    full(`${dateText(section.date)} ${section.timeSlot}  ${section.court}`, 'section', 30);
    const header = push(['轮次/时间', '组别', '项目', '比赛顺序'], 'header', 26); merge(header, 3, header, 8);
    section.rounds.forEach((round, index) => {
      const gapKey = `${section.date}|${section.timeSlot}|${section.court}|${index}`;
      if (gapKeys.has(gapKey)) {
        const previous = section.rounds[index - 1];
        full(`第${numberText(index + 1)}轮赛前准备活动 ${round.time.start - previous.time.end} 分钟`, 'gap', 25);
      }
      const roundStart = rows.length;
      for (const entry of round.entries) {
        const groups = [];
        if (entry.isCombinedRun && entry.orderMode === 'mixed') {
          const mixedPeople = [];
          const ageGroups = [];
          for (const item of getCombinedRunOrder(entry)) {
            const group = entry.groups.find(g => idOf(g.schedule) === item.schedule);
            const person = group?.roster.find(p => idOf(p) === item.participant);
            if (!person) throw new Error(`“${entry.name}”的混排名单已变更，请先核对场次`);
            const age = ageName(group.displayName) || '未注明组别';
            if (!ageGroups.includes(age)) ageGroups.push(age);
            mixedPeople.push({ ...person, displayAge: age.replace(/组$/, '') });
          }
          groups.push({ name: ageGroups.map(age => age.replace(/组$/, '')).join('/') + '组', participants: mixedPeople, mixed: true });
        } else if (entry.isCombinedRun) {
          for (const group of entry.groups || []) {
            groups.push({ name: group.displayName || '', participants: group.roster || [] });
          }
        } else groups.push({ name: entry.name, participants: entry.participants || [] });
        for (const group of groups) {
          const people = group.participants, start = rows.length, team = /蹦床操/.test(String(group.name)) || people.some(isTeam);
          const age = group.mixed ? group.name : ageName(group.name) || (team ? '蹦床操' : '未注明');
          const event = team ? '蹦床操' : `${genderLabel(entry.gender) || (/女子|女/.test(group.name) ? '女子' : /男子|男/.test(group.name) ? '男子' : '')}${/小网/.test(group.name) ? '小网' : /大网/.test(group.name) || entry.isCombinedRun ? '大网' : '个人'}`;
          if (team) {
            if (!people.length) { const r = push(['', age, event, '暂无已编排队伍']); merge(r, 3, r, 8); }
            people.forEach((person, i) => {
              const members = (person.teamMembers || []).length;
              const name = person.teamName || person.schoolName || person.name || '未命名队伍';
              const r = push(['', i ? '' : age, i ? '' : event, `${i + 1}. ${name}${members ? `  ${members}人` : '（人数未填写）'}`]); merge(r, 3, r, 8);
            });
          } else {
            const first = push(['', age, event, `${genderLabel(entry.gender) || ''}${people.length}人${group.mixed ? '（按出场顺序）' : ''}：`]); merge(first, 3, first, 8);
            for (let i = 0; i < people.length; i += 6) push(['', '', '', ...people.slice(i, i + 6).map(p => `${p.name || p.user?.name || '未命名'}${group.mixed ? `（${p.displayAge}）` : ''}`)]);
          }
          const end = rows.length - 1; merge(start, 1, end, 1); merge(start, 2, end, 2);
        }
      }
      if (rows.length === roundStart) { const r = push(['', '', '', '暂无已编排选手']); merge(r, 3, r, 8); }
      rows[roundStart][0] = `第${numberText(index + 1)}轮\n${round.time?.label || round.rawTime || '时间未填写'}`;
      merge(roundStart, 0, rows.length - 1, 0);
    });
  }
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!merges'] = merges; ws['!cols'] = [{ wch: 16 }, { wch: 11 }, { wch: 13 }, ...Array(6).fill({ wch: 13 })]; ws['!rows'] = heights;
  ws['!pageSetup'] = { orientation: 'portrait', paperSize: 9, fitToWidth: 1, fitToHeight: 0 };
  ws['!margins'] = { left: 0.25, right: 0.25, top: 0.35, bottom: 0.35, header: 0.2, footer: 0.2 };
  const border = Object.fromEntries(['top', 'bottom', 'left', 'right'].map(side => [side, { style: 'thin', color: { rgb: '000000' } }]));
  rows.forEach((row, r) => row.forEach((_, c) => {
    const addr = XLSX.utils.encode_cell({ r, c });
    if (!ws[addr]) ws[addr] = { t: 's', v: '' };
    const kind = kinds[r];
    ws[addr].s = { font: { name: '宋体', sz: kind === 'title' ? 16 : kind === 'section' ? 13 : 11, bold: ['title', 'section', 'header', 'gap'].includes(kind) }, alignment: { horizontal: c >= 3 && kind === 'body' ? 'left' : 'center', vertical: 'center', wrapText: true }, ...(['body', 'header', 'gap'].includes(kind) ? { border } : {}) };
  }));
  const workbook = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(workbook, ws, '运动员出场顺序'); return workbook;
}

// The community XLSX writer preserves margins but drops pageSetup. Add the
// standard OOXML print settings so Excel prints the wide table on one page width.
export function serializeTrampolineStartOrderWorkbook(workbook) {
  const bytes = XLSX.write(workbook, { type: 'array', bookType: 'xlsx', compression: true });
  const files = unzipSync(new Uint8Array(bytes));
  const key = 'xl/worksheets/sheet1.xml';
  if (!files[key]) throw new Error('无法设置 Excel 打印格式，请重试。');
  let xml = strFromU8(files[key]);
  xml = xml.replace('<dimension ', '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ');
  xml = xml.replace(/(<pageMargins\b[^>]*\/>)/, '$1<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/>');
  if (!xml.includes('<pageSetUpPr ') || !xml.includes('<pageSetup ')) throw new Error('无法设置 Excel 打印格式，请重试。');
  files[key] = strToU8(xml);
  return zipSync(files, { level: 6 });
}

export function saveTrampolineStartOrderWorkbook(competition, sections, selectedGaps) {
  const bytes = serializeTrampolineStartOrderWorkbook(makeTrampolineStartOrderWorkbook(competition, sections, selectedGaps));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${String(competition?.name || '比赛').replace(/[\\/:*?"<>|]/g, '_')}-运动员出场顺序.xlsx`;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
