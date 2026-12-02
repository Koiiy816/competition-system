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
