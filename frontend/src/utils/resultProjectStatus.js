import { getRankingProjectName } from './collectiveRanking.mjs';

export const getResultProjectStatus = (projectName, schedules = [], competition) => {
  const combinedEvent = competition?.events?.find(event => event.isCombinedEvent
    && event.subEvents?.length && (projectName === event.name || projectName.endsWith(` ${event.name}`)));
  const prefix = combinedEvent ? projectName.slice(0, -combinedEvent.name.length).trim() : '';
  const names = combinedEvent
    ? combinedEvent.subEvents.map(name => prefix ? `${prefix} ${name}` : name)
    : [projectName];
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
