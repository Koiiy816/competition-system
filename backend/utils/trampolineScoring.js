const { getCompetitionSportType, SPORT_TYPES } = require('./competitionType');

const isSmallNetSchedule = (competition, schedule) => getCompetitionSportType(competition) === SPORT_TYPES.TRAMPOLINE
  && /小网|蹦床操/.test(String(schedule?.name || ''));

const applyTrampolineJudgeCount = (competition, schedule) => {
  const type = getTrampolineScoringType(competition, schedule);
  if (type) schedule.judgeCount = type === 'small' ? 2 : 7;
  return schedule;
};

const getTrampolineScoringType = (competition, schedule) => {
  if (getCompetitionSportType(competition) !== SPORT_TYPES.TRAMPOLINE) return null;
  if (/蹦床操/.test(String(schedule?.name || ''))) return 'routine';
  if (isSmallNetSchedule(competition, schedule)) return 'small';
  return /大网/.test(String(schedule?.name || '')) ? 'large' : null;
};

const hasLegacyRoutineScore = (result) => Boolean(result && (result.details?.scoringType !== 'routine'
  || !Array.isArray(result.details?.scores) || result.details.scores.length !== 7));

const hasLegacyLargeScore = (result) => {
  if (!result) return false;
  const details = result.details || {};
  if (Array.isArray(details.routines)) return details.routines.some(routine => routine && routine.scoringVersion !== 2);
  // 检录缺席可创建没有裁判评分的零分占位记录，不属于旧成绩。
  return Boolean(details.legacySingleRoutine || (Array.isArray(details.scores) && details.scores.length) || Number(result.score || 0) !== 0);
};

const calculateTrampolineScore = (scores, deduction, type) => {
  if (type === 'large') {
    const values = scores.slice(0, 7);
    if (values.length !== 7 || values.some(value => value === '' || value == null || !Number.isFinite(Number(value)))) return 0;
    const technical = values.slice(0, 4).map(Number).sort((a, b) => a - b);
    return Math.round((technical[1] + technical[2] + Number(values[4]) + Number(values[5]) + Number(values[6]) - Number(deduction || 0)) * 100) / 100;
  }
  if (type === 'routine') {
    const values = scores.slice(0, 7);
    if (values.length !== 7 || values.some(value => value === '' || value == null || !Number.isFinite(Number(value)))) return 0;
    const completion = values.slice(0, 3).reduce((sum, value) => sum + Number(value), 0) / 3;
    const artistry = values.slice(3, 6).reduce((sum, value) => sum + Number(value), 0) / 3;
    return Math.round((completion + artistry + Number(values[6]) - Number(deduction || 0)) * 100) / 100;
  }
  const technical = scores.slice(0, type === 'large' ? 4 : 2);
  if (technical.length !== (type === 'large' ? 4 : 2)
    || technical.some(value => value === '' || value == null || !Number.isFinite(Number(value)))) return 0;
  const values = technical.map(Number).sort((a, b) => a - b);
  const counted = type === 'large' ? values.slice(1, -1) : values;
  return Math.round((counted.reduce((sum, value) => sum + value, 0) - Number(deduction || 0)) * 100) / 100;
};

const getTrampolineJudgeIndex = (user, type) => {
  if (user?.trampolineJudgePosition) {
    const positions = type === 'routine' ? ['E1', 'E2', 'E3', 'A1', 'A2', 'A3', 'D'] : type === 'small' ? ['E1', 'E2'] : ['E1', 'E2', 'E3', 'E4', 'D', 'T', 'H'];
    return positions.indexOf(user.trampolineJudgePosition);
  }
  if (Array.isArray(user?.sportTypes) && user.sportTypes.includes('trampoline')) return -1;
  const name = String(user.name || user.username || '').trim();
  if (type === 'routine' && /(?:^|[^A-Za-z])D\s*(?:分|难度)/i.test(name)) return 6;
  const named = name.match(/(?:^|[^A-Za-z])([EADTH])\s*([1-4])(?:\D|$)/i);
  if (named) {
    const role = named[1].toUpperCase();
    const number = Number(named[2]);
    if (type === 'routine') {
      if (role === 'E' && number <= 3) return number - 1;
      if (role === 'A' && number <= 3) return number + 2;
      if (role === 'D' && number === 1) return 6;
      return -1;
    }
    if (role === 'E' && number <= (type === 'large' ? 4 : 2)) return number - 1;
    if (type === 'large' && number === 1) return { D: 4, T: 5, H: 6 }[role] ?? -1;
    return -1;
  }
  const number = Number(name.match(/\d+/)?.[0]);
  return number >= 1 && number <= (type === 'large' ? 7 : type === 'routine' ? 7 : 2) ? number - 1 : -1;
};

module.exports = { isSmallNetSchedule, applyTrampolineJudgeCount, getTrampolineScoringType, calculateTrampolineScore, getTrampolineJudgeIndex, hasLegacyLargeScore, hasLegacyRoutineScore };
