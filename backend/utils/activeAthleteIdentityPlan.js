const { createHash, randomUUID } = require('node:crypto');
const { identityKey, dateOnly } = require('./athleteIdentityKey');
const text = value => String(value || '').trim();
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function isIdentityMigrationEligible(competition, now = new Date()) {
  if (['completed', 'cancelled'].includes(competition.status)) return false;
  const end = new Date(competition.endDate).getTime();
  if (Number.isFinite(end) && end < +now) return false;
  return ['registration', 'ongoing'].includes(competition.status)
    || new Date(competition.startDate).getTime() >= +now;
}

// Only name + full birth date + document can establish an automatic match.
// An existing assigned number is never replaced by this migration.
function buildActiveAthleteIdentityPlan(competitions, participants, identities, now = new Date()) {
  const eligible = new Set(competitions.filter(c => isIdentityMigrationEligible(c, now)).map(c => text(c._id)));
  const updates = [], creates = [], conflicts = [];
  const candidates = new Map();
  for (const row of participants) {
    if (!eligible.has(text(row.competition)) || row.isVirtualTeam || text(row.athleteNumber)) continue;
    const key = identityKey(row);
    if (!key || !text(row.user) || !text(row.schoolName) || !text(row.gender)) {
      conflicts.push({ id: text(row._id), competition: text(row.competition), name: row.name, reason: '身份资料不完整，须人工核实后关联' });
      continue;
    }
    const groupKey = `${row.competition}:${key}`;
    if (!candidates.has(groupKey)) candidates.set(groupKey, []);
    candidates.get(groupKey).push(row);
  }
  for (const [groupKey, rows] of candidates) {
    const source = rows[0];
    const matches = identities.filter(i => text(i.competition) === text(source.competition)
      && !i.mergedInto && identityKey(i) === identityKey(source));
    const assigned = participants.filter(r => text(r.competition) === text(source.competition)
      && !r.isVirtualTeam && identityKey(r) === identityKey(source) && text(r.athleteNumber));
    const numbers = new Set([...matches.map(i => i.number), ...assigned.map(r => r.athleteNumber)]);
    const genders = new Set([...rows, ...matches, ...assigned].map(r => text(r.gender)).filter(Boolean));
    if (numbers.size > 1 || genders.size > 1 || (numbers.size === 1 && matches.length !== 1)) {
      for (const row of rows) conflicts.push({ id: text(row._id), competition: text(row.competition), name: row.name, reason: '已有身份编号或性别存在歧义，不自动合并' });
      continue;
    }
    const number = numbers.size ? [...numbers][0] : `AT-${randomUUID()}`;
    if (!numbers.size) creates.push({ number, competition: text(source.competition), user: text(source.user),
      name: text(source.name), schoolName: text(source.schoolName), gender: source.gender,
      birthDate: dateOnly(source.birthDate), idCard: text(source.idCard), identityKey: identityKey(source),
      requestKey: `active-migration-${digest(groupKey)}` });
    for (const row of rows) updates.push({ id: text(row._id), competition: text(row.competition), name: row.name,
      number, before: row, beforeHash: digest(row) });
  }
  return { version: 1, plannedAt: now.toISOString(), competitionIds: [...eligible], creates, updates, conflicts };
}
module.exports = { isIdentityMigrationEligible, buildActiveAthleteIdentityPlan, digest };
