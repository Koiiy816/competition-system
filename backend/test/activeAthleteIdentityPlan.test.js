const test = require('node:test');
const assert = require('node:assert/strict');
const { buildActiveAthleteIdentityPlan, isIdentityMigrationEligible } = require('../utils/activeAthleteIdentityPlan');
const { summarizeParticipantIdentities } = require('../utils/participantIdentitySummary');
const now = new Date('2026-12-02T00:00:00Z');
const competition = { _id: 'c', status: 'registration', startDate: '2026-12-06', endDate: '2026-12-06T23:59:59Z' };
const person = (id, extra = {}) => ({ _id: id, competition: 'c', user: 'u', name: '选手', schoolName: '学校',
  gender: 'female', birthDate: '2019-01-01', idCard: 'TEST-DOCUMENT', ...extra });

test('migration excludes completed, cancelled, expired and past drafts even if their flags are stale', () => {
  for (const extra of [{ status: 'completed' }, { status: 'cancelled' }, { endDate: '2026-12-01' },
    { status: 'draft', startDate: '2026-12-01' }]) assert.equal(isIdentityMigrationEligible({ ...competition, ...extra }, now), false);
  for (const status of ['ongoing', 'registration', 'draft']) assert.equal(isIdentityMigrationEligible({ ...competition, status }, now), true);
});
test('mixed numbered/unnumbered personal and collective registrations reuse exactly the original number', () => {
  const existing = person('identity', { number: 'AT-existing' });
  const original = [person('a', { athleteNumber: 'AT-existing', event: '个人' }), person('b', { event: '蹦床操' })];
  const saved = JSON.stringify(original);
  const plan = buildActiveAthleteIdentityPlan([competition], original, [existing], now);
  assert.equal(plan.updates.length, 1);
  assert.equal(plan.updates[0].id, 'b');
  assert.equal(plan.updates[0].number, 'AT-existing');
  assert.equal(plan.creates.length, 0);
  assert.equal(JSON.stringify(original), saved);
});
test('same complete identity across accounts and events creates one number; existing numbered records are unchanged', () => {
  const plan = buildActiveAthleteIdentityPlan([competition], [person('a'), person('b', { user: 'other', schoolName: '其他单位' })], [], now);
  assert.equal(plan.creates.length, 1);
  assert.equal(plan.updates[0].number, plan.updates[1].number);
});
test('incomplete or ambiguous identity is held for review rather than guessed or merged', () => {
  const plan = buildActiveAthleteIdentityPlan([competition], [person('a', { idCard: '' }), person('b')],
    [person('i1', { number: 'AT-one' }), person('i2', { number: 'AT-two' })], now);
  assert.equal(plan.updates.length, 0);
  assert.equal(plan.conflicts.length, 2);
  const gender = buildActiveAthleteIdentityPlan([competition], [person('a'), person('b', { gender: 'male' })], [], now);
  assert.equal(gender.updates.length, 0);
  assert.equal(gender.conflicts.length, 2);
});
test('different people sharing a name or document are not linked and virtual teams are excluded', () => {
  const plan = buildActiveAthleteIdentityPlan([competition], [person('a'), person('b', { birthDate: '2020-01-01' }),
    person('virtual', { isVirtualTeam: true })], [], now);
  assert.equal(plan.creates.length, 2);
  assert.notEqual(plan.updates[0].number, plan.updates[1].number);
});
test('number-based count discloses unresolved registrations instead of guessing from names', () => {
  assert.deepEqual(summarizeParticipantIdentities([person('a', { athleteNumber: 'AT-one' }), person('b', { athleteNumber: 'AT-one' }),
    person('c'), person('v', { isVirtualTeam: true })]), { uniqueParticipantTotal: 1, unlinkedRegistrationTotal: 1 });
});
