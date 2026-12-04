const normalizeCheckInStatus = participant => {
  if (!participant) return 'not_checked';
  if (['not_checked', 'checked', 'absent'].includes(participant.checkInStatus)) return participant.checkInStatus;
  return participant.isCheckedIn ? 'checked' : 'not_checked';
};
const getEffectiveCheckInStatus = participant => {
  if (!participant?.isVirtualTeam || !participant.teamMembers?.length) return normalizeCheckInStatus(participant);
  const statuses = participant.teamMembers.map(normalizeCheckInStatus);
  return statuses.every(status => status === statuses[0]) ? statuses[0] : 'mixed';
};
const canRankResult = result => !result?.details?.isAbsent && getEffectiveCheckInStatus(result?.participant) === 'checked';
// 通用创建、编辑、导入入口也必须校验项目归属和真实检录状态。
async function validateScoringEntry(competitionId, scheduleId, participantId) {
  const Schedule = require('../models/Schedule');
  const Participant = require('../models/Participant');
  const schedule = await Schedule.findById(scheduleId);
  const participant = await Participant.findById(participantId).populate('teamMembers', 'isCheckedIn checkInStatus');
  if (!schedule || !participant || String(schedule.competition) !== String(competitionId)
    || String(participant.competition) !== String(competitionId)
    || !(schedule.participants || []).some(id => String(id) === String(participantId))) {
    return '参赛对象不属于当前比赛赛程';
  }
  return getEffectiveCheckInStatus(participant) === 'checked' ? null : '参赛对象未检录、缺席或队员状态不一致，不能录入成绩';
}
module.exports = { normalizeCheckInStatus, getEffectiveCheckInStatus, canRankResult, validateScoringEntry };
