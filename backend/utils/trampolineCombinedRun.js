const { normalizeParticipantGender } = require('./scheduleNaming');

// 校验每个选手确实属于原赛程、同一比赛及所选性别。
// 所有组的名单只做验证，不修改原有赛程或报名。
function validateCombinedRunGroups(groups, schedules, gender) {
  if (!['male', 'female'].includes(gender)) return '请选择男子或女子场次';
  if (!Array.isArray(groups) || groups.length < 2) return '请至少选择两个年龄组';
  const byId = new Map(schedules.map(schedule => [String(schedule._id), schedule]));
  const seenSchedules = new Set();
  const seenParticipants = new Set();
  for (const group of groups) {
    const scheduleId = String(group.schedule || '');
    const schedule = byId.get(scheduleId);
    if (!schedule || !/大网/.test(String(schedule.name || ''))) return '请选择本赛事中的大网项目';
    if (seenSchedules.has(scheduleId)) return '不能重复选择同一年龄组';
    seenSchedules.add(scheduleId);
    if (!Array.isArray(group.participants) || !group.participants.length) return '每个年龄组至少需要一名选手';
    const participants = new Map((schedule.participants || []).map(p => [String(p._id), p]));
    for (const participantId of group.participants) {
      const key = String(participantId);
      const participant = participants.get(key);
      if (!participant) return '选手名单已变更，请刷新后重新核对';
      if (normalizeParticipantGender(participant.gender) !== gender) return '选手性别与合并场次不一致，请先核对资料';
      if (seenParticipants.has(key)) return '同一选手不能重复加入合并场次';
      seenParticipants.add(key);
    }
  }
  return '';
}

function validatePerformanceOrder(groups, order) {
  if (!Array.isArray(order)) return '请设置混排出场顺序';
  const required = groups.flatMap(group => group.participants.map(id => `${group.schedule}:${id}`));
  const submitted = order.map(item => `${item?.schedule}:${item?.participant}`);
  if (submitted.length !== required.length || new Set(submitted).size !== submitted.length || submitted.some(key => !required.includes(key))) return '混排名单必须包含所选组别中的每位选手且只能出现一次';
  return '';
}

module.exports = { validateCombinedRunGroups, validatePerformanceOrder };
