import { getRankingProjectName } from './collectiveRanking.mjs';
import { usesMixedGenderLargeRanking } from './trampolineResultGrouping.js';
const resultGender = value => {
  const gender = String(value || '').trim().toLowerCase();
  return ['male', 'm', '男', '男性'].includes(gender) ? '男子' : ['female', 'f', '女', '女性'].includes(gender) ? '女子' : '性别待核实';
};

export const getResultProjectStatus = (projectName, schedules = [], competition, runs = []) => {
  if (usesMixedGenderLargeRanking(competition, projectName)) {
    const matches = schedules.filter(schedule => getRankingProjectName(schedule) === projectName);
    const related = runs.filter(run => run.groups?.some(group => matches.some(schedule => String(schedule._id) === String(group.schedule))));
    if (related.length) {
      const assigned = new Set(related.flatMap(run => (run.groups || []).flatMap(group => (group.participants || []).map(id => `${group.schedule}:${id}`))));
      const completeRoster = matches.length > 0 && matches.every(schedule => Array.isArray(schedule.participants)
        && schedule.participants.every(person => assigned.has(`${schedule._id}:${person._id}`)));
      return completeRoster && related.every(run => run.status === 'completed') ? 'completed' : 'ongoing';
    }
  }
  // 蹦床大网按性别展示时，场次状态仍由原年龄组赛程决定。
  const sourceProjectName = String(projectName || '').replace(/ · (男子|女子|性别待核实)$/, '');
  const gender = String(projectName || '').match(/ · (男子|女子)$/)?.[1];
  if (gender && /大网/.test(sourceProjectName)) {
    const matches = schedules.filter(schedule => getRankingProjectName(schedule) === sourceProjectName);
    const related = runs.filter(run => (run.gender === 'male' ? '男子' : '女子') === gender && run.groups?.some(group => matches.some(schedule => String(schedule._id) === String(group.schedule))));
    if (related.length) {
      const assigned = new Set(related.flatMap(run => run.groups.flatMap(group => group.participants.map(id => `${group.schedule}:${id}`))));
      const completeRoster = matches.every(schedule => Array.isArray(schedule.participants) && schedule.participants.filter(p => resultGender(p.gender) === gender).every(p => assigned.has(`${schedule._id}:${p._id}`)));
      return completeRoster && related.every(run => run.status === 'completed') ? 'completed' : 'ongoing';
    }
  }
  const combinedEvent = competition?.events?.find(event => event.isCombinedEvent
    && event.subEvents?.length && (projectName === event.name || projectName.endsWith(` ${event.name}`)));
  const prefix = combinedEvent ? projectName.slice(0, -combinedEvent.name.length).trim() : '';
  const names = combinedEvent
    ? combinedEvent.subEvents.map(name => prefix ? `${prefix} ${name}` : name)
    : [sourceProjectName];
  // Every batch and every configured sub-event must have ended, even when it has no published scores yet.
  const completed = names.every(name => {
    const matches = schedules.filter(schedule => getRankingProjectName(schedule) === name);
    return matches.length > 0 && matches.every(schedule => schedule.status === 'completed');
  });
  return completed ? 'completed' : 'ongoing';
};

export const mergeResultScheduleUpdates = (previous, updates) => {
  const byId = new Map(previous.map(schedule => [String(schedule._id), schedule]));
  const next = updates.map(update => {
    const existing = byId.get(String(update._id));
    return existing && Object.entries(update).every(([key, value]) => existing[key] === value)
      ? existing : { ...existing, ...update };
  });
  return next.length === previous.length && next.every((schedule, index) => schedule === previous[index]) ? previous : next;
};
