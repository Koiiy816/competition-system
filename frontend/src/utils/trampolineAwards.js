export const isTrampolineRoutineSchedule = (scheduleName = '') => /蹦床操/.test(String(scheduleName));

// 蹦床操：特等奖、一等奖各按总数的 30% 分别向下取整，其余全部列为二等奖。
// 使用排名阈值让同分者保持同一奖项；不设置最低一个名额。
export const getTrampolineRoutineAward = (rank, completedCount) => {
  const numericRank = Number(rank);
  if (!Number.isInteger(numericRank) || numericRank < 1 || numericRank > completedCount || completedCount <= 0) return null;
  const specialLimit = Math.floor(completedCount * 0.3);
  const firstLimit = specialLimit + Math.floor(completedCount * 0.3);
  if (numericRank <= specialLimit) return '特等奖';
  if (numericRank <= firstLimit) return '一等奖';
  return '二等奖';
};
