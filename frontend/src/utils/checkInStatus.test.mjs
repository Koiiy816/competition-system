import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {canRankResult, getEffectiveCheckInStatus, clearCheckInResults} from './checkInStatus.js';
const backend = createRequire(import.meta.url)('../../../backend/utils/checkInStatus.js');

test('历史残留高分只允许已检录者排名，集体队按全体队员检录状态判断', () => {
  const participants = [
    {checkInStatus: 'checked'}, {checkInStatus: 'not_checked', isCheckedIn: true}, {checkInStatus: 'absent'}, {},
    {isCheckedIn: true}, {isVirtualTeam: true, teamMembers: [{checkInStatus: 'checked'}]},
    {isVirtualTeam: true, teamMembers: [{checkInStatus: 'checked'}, {checkInStatus: 'not_checked'}]}
  ];
  assert.deepEqual(participants.map(participant => canRankResult({participant, score: 99})), [true, false, false, false, true, true, false]);
  assert.equal(canRankResult({participant: participants[0], details: {isAbsent: true}}), false);
  for (const participant of participants) assert.equal(getEffectiveCheckInStatus(participant), backend.getEffectiveCheckInStatus(participant));
});

test('撤销检录及缺席的实时事件清除整队和队员缓存，重新检录不恢复旧分', () => {
  const current = {team: {score: 19.5}, member: {score: 20}, other: {score: 18}};
  for (const status of ['not_checked', 'absent']) {
    const cleared = clearCheckInResults(current, {status, participantId: 'team', clearedParticipantIds: ['team', 'member']});
    assert.deepEqual(cleared, {other: current.other});
    assert.deepEqual(clearCheckInResults(cleared, {status: 'checked', clearedParticipantIds: []}), cleared);
    assert.equal(current.team.score, 19.5);
  }
  assert.equal(clearCheckInResults(current, {status: 'checked', clearedParticipantIds: []}), current);
});
