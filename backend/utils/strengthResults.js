const Result = require('../models/Result');
const {canRankResult} = require('./checkInStatus');
const {pointsForRank} = require('./strengthScoring');
const {broadcastScoreEvent} = require('./scoreUpdateStream');
const idOf = value => String(value?._id || value);
// 调用方须持有 strength_<scheduleId> 锁，与检录和录分同步。
async function recalculateStrengthResults(competitionId, scheduleId, userId) {
    const stored = await Result.find({ schedule: scheduleId }).populate({ path: 'participant',
      select: 'isVirtualTeam teamMembers isCheckedIn checkInStatus',
      populate: {path: 'teamMembers', select: 'isCheckedIn checkInStatus'} });
    const allResults = stored.filter(canRankResult);
    const invalid = stored.filter(result => !canRankResult(result));
    if (invalid.length) {
      await Result.deleteMany({ _id: {$in: invalid.map(result => result._id)}, schedule: scheduleId });
      broadcastScoreEvent(competitionId, scheduleId, 'scores-reset', {participantIds: invalid.map(result => idOf(result.participant))});
    }
    const eventNames = [...new Set(allResults.flatMap((result) => (result.details?.events || []).map((event) => event.actionName)))];
    const ranksByParticipant = new Map(allResults.map((result) => [idOf(result.participant), {}]));
    for (const actionName of eventNames) {
      const rows = allResults.map((result) => ({ result, event: (result.details?.events || []).find((item) => item.actionName === actionName) }))
        .filter((row) => row.event && !row.result.details?.isAbsent)
        .sort((a, b) => a.event.direction === 'asc' ? a.event.rawScore - b.event.rawScore : b.event.rawScore - a.event.rawScore);
      let rank = 0; let previous;
      rows.forEach((row, index) => {
        if (index === 0 || row.event.rawScore !== previous) rank = index + 1;
        previous = row.event.rawScore;
        ranksByParticipant.get(idOf(row.result.participant))[actionName] = { rank, points: pointsForRank(rank) };
      });
    }
    for (const result of allResults) {
      const details = { ...(result.details || {}) };
      details.events = (details.events || []).map((event) => ({ ...event, ...(ranksByParticipant.get(idOf(result.participant))[event.actionName] || { rank: null, points: 0 }) }));
      const totalPoints = details.isAbsent ? 0 : details.events.reduce((sum, event) => sum + Number(event.points || 0), 0);
      details.totalPoints = totalPoints;
      result.details = details; result.score = totalPoints; result.status = 'verified'; result.verifiedBy = userId; result.verifiedAt = new Date();
      await result.save();
    }
    const strengthRank = (left, right) => {
      if (left.details?.isAbsent !== right.details?.isAbsent) return left.details?.isAbsent ? 1 : -1;
      if (right.score !== left.score) return Number(right.score || 0) - Number(left.score || 0);
      for (let place = 1; place <= eventNames.length; place += 1) {
        const leftCount = (left.details?.events || []).filter((event) => event.rank === place).length;
        const rightCount = (right.details?.events || []).filter((event) => event.rank === place).length;
        if (leftCount !== rightCount) return rightCount - leftCount;
      }
      return 0;
    };
    const rankedResults = [...allResults].sort(strengthRank);
    for (let index = 0; index < rankedResults.length; index += 1) {
      rankedResults[index].rank = rankedResults[index].details?.isAbsent ? null : index + 1;
      await rankedResults[index].save();
    }
    allResults.forEach(result => broadcastScoreEvent(competitionId, scheduleId, 'score-updated', {
      participantId: idOf(result.participant), result
    }));
    return allResults;
}
module.exports = {recalculateStrengthResults};
