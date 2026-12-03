// 本届公开赛的大网按年龄组排名，男女分场上场但共同计入成绩。
export const usesMixedGenderLargeRanking = (competition, scheduleName) => {
  const name = String(competition?.name || '').replace(/[\s()（）]/g, '');
  return name === '2026年深圳市青少年儿童蹦床公开赛'
    && /大网/.test(String(scheduleName || '')) && /U(?:14|10|8)组/i.test(String(scheduleName || ''));
};

export const trampolineGenderGroup = (gender) => {
  const value = String(gender || '').trim().toLowerCase();
  return ['male', 'm', '男', '男性'].includes(value) ? '男子'
    : ['female', 'f', '女', '女性'].includes(value) ? '女子' : '性别待核实';
};

export const trampolineResultGroupName = (result, fallbackName, competition) => {
  const scheduleName = String(fallbackName || '未命名项目');
  if (!/大网/.test(scheduleName) || result?.details?.scoringType !== 'large') return scheduleName;
  if (usesMixedGenderLargeRanking(competition, scheduleName)) return scheduleName;
  const gender = trampolineGenderGroup(result?.participant?.gender);
  // 保留原赛程名称，确保项目状态、场地及打印能够准确回查原赛程。
  return `${scheduleName} · ${gender}`;
};

// rows are from the athlete's original age-group schedule, not the merged run.
export const getLargeTrampolineRank = (rows, score, gender, competition, scheduleName) => {
  const mixed = usesMixedGenderLargeRanking(competition, scheduleName);
  return 1 + rows.filter(row => row.status === 'verified' && !row.details?.isAbsent
    && !row.participant?.isTest && (mixed || trampolineGenderGroup(row.participant?.gender) === trampolineGenderGroup(gender))
    && Number(row.score) > score).length;
};
