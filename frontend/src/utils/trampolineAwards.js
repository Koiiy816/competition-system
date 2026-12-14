export const isTrampolineRoutineSchedule = (scheduleName = '') => /蹦床操/.test(String(scheduleName));

// 蹦床操按累计比例向下取整：前30%为特等奖，前60%累计包含特等奖和一等奖，其余为二等奖。
// 3队小组保底分为特等奖、一等奖、二等奖；使用排名阈值保持同分同奖。
export const getTrampolineRoutineAward = (rank, completedCount) => {
  const numericRank = Number(rank);
  if (!Number.isInteger(numericRank) || numericRank < 1 || numericRank > completedCount || completedCount <= 0) return null;
  if (Number(completedCount) === 3) return ['特等奖', '一等奖', '二等奖'][numericRank - 1];
  const specialLimit = Math.floor(completedCount * 0.3);
  const firstLimit = Math.floor(completedCount * 0.6);
  if (numericRank <= specialLimit) return '特等奖';
  if (numericRank <= firstLimit) return '一等奖';
  return '二等奖';
};
