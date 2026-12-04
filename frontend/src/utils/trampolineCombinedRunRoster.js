export const groupedPerformanceOrder = groups => (groups || []).flatMap(group => (group.participants || []).map(participant => ({ schedule: String(group.schedule), participant: String(participant) })));

export function getCombinedRunOrder(run) {
  const grouped = groupedPerformanceOrder(run.groups);
  if (run.orderMode !== 'mixed') return grouped;
  const ordered = (run.performanceOrder || []).map(item => ({ schedule: String(item.schedule), participant: String(item.participant) }));
  const key = item => `${item.schedule}:${item.participant}`;
  const allowed = new Set(grouped.map(key));
  if (ordered.length !== grouped.length || new Set(ordered.map(key)).size !== ordered.length || ordered.some(item => !allowed.has(key(item)))) throw new Error(`“${run.name}”混排顺序与名单不一致，请先核对场次`);
  return ordered;
}

export function combinedRunAsSchedule(run, schedules) {
  const byId = new Map(schedules.map(schedule => [String(schedule._id), schedule]));
  const participants = [];
  for (const entry of getCombinedRunOrder(run)) {
    const schedule = byId.get(String(entry.schedule));
    if (!schedule) throw new Error(`“${run.name}”的原赛程已不存在，请先核对场次`);
    const roster = new Map((schedule.participants || []).map(person => [String(person._id), person]));
      const person = roster.get(String(entry.participant));
      if (!person) throw new Error(`“${run.name}”的名单已变更，请先核对场次`);
      participants.push({ ...person, combinedAgeGroup: schedule.name, combinedSourceScheduleId: String(schedule._id) });
  }
  return { ...run, isCombinedRun: true, participants };
}
