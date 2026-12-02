export function combinedRunAsSchedule(run, schedules) {
  const byId = new Map(schedules.map(schedule => [String(schedule._id), schedule]));
  const participants = [];
  for (const group of run.groups || []) {
    const schedule = byId.get(String(group.schedule));
    if (!schedule) throw new Error(`“${run.name}”的原赛程已不存在，请先核对场次`);
    const roster = new Map((schedule.participants || []).map(person => [String(person._id), person]));
    for (const id of group.participants) {
      const person = roster.get(String(id));
      if (!person) throw new Error(`“${run.name}”的名单已变更，请先核对场次`);
      participants.push({ ...person, combinedAgeGroup: schedule.name });
    }
  }
  return { ...run, isCombinedRun: true, participants };
}
