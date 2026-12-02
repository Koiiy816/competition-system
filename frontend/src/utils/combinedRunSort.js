// A combined run is a presentation/scoring sequence only. Its child schedules
// still calculate results independently, but must stay together in the chosen order.
export const compareCombinedRunSchedules = (left, right) => {
  const leftRun = left?.combinedRunId ? String(left.combinedRunId) : '';
  const rightRun = right?.combinedRunId ? String(right.combinedRunId) : '';
  if (leftRun && leftRun === rightRun) {
    return Number(left.combinedRunOrder || 0) - Number(right.combinedRunOrder || 0)
      || Number(left.order || 0) - Number(right.order || 0);
  }
  return Number(left.order || 0) - Number(right.order || 0);
};

export const combinedRunLabel = (schedule) => (
  schedule?.combinedRunName
    ? `${schedule.combinedRunName} · 第${schedule.combinedRunOrder || 1}组`
    : ''
);

// Sort the whole list rather than comparing a pair only: this keeps every
// segment of one combined run contiguous even when their former schedule order
// had other projects in between.
export const sortSchedulesWithCombinedRuns = (schedules = []) => {
  const anchors = new Map();
  schedules.forEach((schedule) => {
    const runId = schedule?.combinedRunId ? String(schedule.combinedRunId) : '';
    if (!runId) return;
    const order = Number(schedule.order || 0);
    anchors.set(runId, Math.min(anchors.get(runId) ?? order, order));
  });
  return [...schedules].sort((left, right) => {
    const leftRun = left?.combinedRunId ? String(left.combinedRunId) : '';
    const rightRun = right?.combinedRunId ? String(right.combinedRunId) : '';
    const leftAnchor = leftRun ? anchors.get(leftRun) : Number(left.order || 0);
    const rightAnchor = rightRun ? anchors.get(rightRun) : Number(right.order || 0);
    if (leftAnchor !== rightAnchor) return leftAnchor - rightAnchor;
    if (leftRun && rightRun && leftRun !== rightRun) {
      return String(left.combinedRunName || '').localeCompare(String(right.combinedRunName || ''), 'zh-CN');
    }
    return compareCombinedRunSchedules(left, right);
  });
};

// 场次选择和评分页导航共享同一日期、时段与场地内的顺序。
export const sortScoreNavigation = (schedules = [], court) => {
  const slots = { '上午': 1, '下午': 2, '晚上': 3 };
  const groups = new Map();
  schedules.filter(item => item.scheduleDate && item.timeSlot && item.court && (!court || item.court === court)).forEach(item => {
    const key = `${item.scheduleDate}\u0000${item.timeSlot}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  });
  return [...groups.entries()].sort(([a], [b]) => {
    const [dateA, slotA] = a.split('\u0000'); const [dateB, slotB] = b.split('\u0000');
    return dateA.localeCompare(dateB) || (slots[slotA] || 99) - (slots[slotB] || 99);
  }).flatMap(([, entries]) => sortSchedulesWithCombinedRuns(entries));
};

export const scorePagePath = (competitionId, item) => item?.isCombinedRun
  ? `/competitions/${competitionId}/combined-score/${item._id}`
  : `/competitions/${competitionId}/score/${item._id}`;
