// 大网同一年龄赛程可能同时包含男女选手，成绩必须按性别分别统计。
export const trampolineGenderGroup = (gender) => {
  const value = String(gender || '').trim().toLowerCase();
  return ['male', 'm', '男', '男性'].includes(value) ? '男子'
    : ['female', 'f', '女', '女性'].includes(value) ? '女子' : '性别待核实';
};

export const trampolineResultGroupName = (result, fallbackName) => {
  const scheduleName = String(fallbackName || '未命名项目');
  if (!/大网/.test(scheduleName) || result?.details?.scoringType !== 'large') return scheduleName;
  const gender = trampolineGenderGroup(result?.participant?.gender);
  // 保留原赛程名称，确保项目状态、场地及打印能够准确回查原赛程。
  return `${scheduleName} · ${gender}`;
};
