export const isTrampolineRoutineSchedule = (scheduleName = '') => /蹦床操/.test(String(scheduleName));

// 蹦床操按规程的特等奖 30%、一等奖 30%、二等奖 40% 录取。使用排名阈值可让同分者保持同一奖项。
export const getTrampolineRoutineAward = (rank, completedCount) => {
  const numericRank = Number(rank);
  if (!Number.isInteger(numericRank) || numericRank < 1 || numericRank > completedCount || completedCount <= 0) return null;
  const specialLimit = Math.max(1, Math.ceil(completedCount * 0.3));
  const firstLimit = Math.max(specialLimit, Math.ceil(completedCount * 0.6));
  if (numericRank <= specialLimit) return '特等奖';
  if (numericRank <= firstLimit) return '一等奖';
  return '二等奖';
};
