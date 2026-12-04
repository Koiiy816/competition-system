export const normalizeCheckInStatus = participant => {
  if (!participant) return 'not_checked';
  if (['not_checked', 'checked', 'absent'].includes(participant.checkInStatus)) return participant.checkInStatus;
  return participant.isCheckedIn ? 'checked' : 'not_checked';
};
export const getEffectiveCheckInStatus = participant => {
  if (!participant?.isVirtualTeam || !participant.teamMembers?.length) return normalizeCheckInStatus(participant);
  const statuses = participant.teamMembers.map(normalizeCheckInStatus);
  return statuses.every(status => status === statuses[0]) ? statuses[0] : 'mixed';
};
export const canRankResult = result => !result?.details?.isAbsent && getEffectiveCheckInStatus(result?.participant) === 'checked';

export const clearCheckInResults = (current, payload) => {
  const ids = payload.clearedParticipantIds || (payload.status !== 'checked' && payload.participantId ? [payload.participantId] : []);
  if (!ids.length) return current;
  const next = { ...current };
  ids.forEach(id => { delete next[id]; });
  return next;
};
