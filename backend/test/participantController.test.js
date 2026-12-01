const assert = require('node:assert/strict');
const test = require('node:test');
const Participant = require('../models/Participant');
const Competition = require('../models/Competition');
const { getMyParticipations, getParticipants } = require('../controllers/participantController');

test('Participant persists an absent check-in status and keeps its timestamp separate', () => {
  const participant = new Participant({
    user: '507f1f77bcf86cd799439011',
    competition: '507f1f77bcf86cd799439011',
    name: '缺席选手',
    gender: 'male',
    type: 'individual',
    insuranceConfirmed: true,
    checkInStatus: 'absent',
    isCheckedIn: false,
    absentAt: new Date('2026-09-18T00:00:00.000Z')
  });

  const data = participant.toObject();
  assert.equal(data.checkInStatus, 'absent');
  assert.equal(data.absentAt.toISOString(), '2026-09-18T00:00:00.000Z');
  assert.equal(data.checkedInAt, undefined);
});

test('getMyParticipations only queries the current unit account records', async () => {
  const originalFind = Participant.find;
  let query;
  Participant.find = (value) => {
    query = value;
    return { populate() { return this; }, sort: async () => [{ name: '本单位选手' }] };
  };
  const response = { statusCode: 0, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
  try {
    await getMyParticipations({ user: { id: 'unit-user-id' }, params: { competitionId: 'all' } }, response, assert.fail);
    assert.deepEqual(query, { user: 'unit-user-id' });
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.count, 1);
  } finally {
    Participant.find = originalFind;
  }
});

test('wushu collective event grouping separates same-school teams by their team number', async () => {
  const originalFind = Participant.find;
  const originalCount = Participant.countDocuments;
  const originalCompetitionFind = Competition.findById;
  const rows = [
    { name: '甲', schoolName: '同一单位', event: '太极扇十八式', ageGroup: 'A1组', gender: 'male', groupTeam: '1队' },
    { name: '乙', schoolName: '同一单位', event: '太极扇十八式', ageGroup: 'B组', gender: 'female', groupTeam: '2队' },
    { name: '丙', schoolName: '同一单位', event: '太极扇十八式', ageGroup: 'C组', gender: 'male', groupTeam: '1队' }
  ];
  let findCalls = 0;
  Participant.countDocuments = async () => rows.length;
  Participant.find = () => {
    findCalls += 1;
    if (findCalls === 1) return { select() { return this; }, lean: async () => rows };
    return {
      populate() { return this; },
      skip() { return this; },
      limit() { return this; },
      sort: async () => rows
    };
  };
  Competition.findById = () => ({ select: async () => ({ sportType: 'wushu', events: [{ name: '太极扇十八式', isGroupEvent: true }] }) });
  const response = { statusCode: 0, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
  try {
    await getParticipants({ params: { competitionId: '507f1f77bcf86cd799439011' }, query: { groupBy: 'event' } }, response, assert.fail);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.groupCount, 2);
    assert.equal(response.body.data[0].schoolName, '同一单位');
    assert.equal(response.body.data[0].participants.length, 2);
    assert.equal(response.body.data[0].groupTeam, '1队');
    assert.equal(response.body.data[1].groupTeam, '2队');
    assert.equal(response.body.data[0].isCollective, true);
    assert.equal(response.body.data[0].participants[0].isGroupEvent, true);
  } finally {
    Participant.find = originalFind;
    Participant.countDocuments = originalCount;
    Competition.findById = originalCompetitionFind;
  }
});

test('trampoline uses the project group without warnings and unifies unisex large events', async () => {
  const originals = { find: Participant.find, count: Participant.countDocuments, competition: Competition.findById };
  const { buildTrampolineCompetition } = require('../data/trampoline2026');
  const event = '小网U8组女子蹦床个人';
  const rows = [
    // 线上实际组合：同为小网U8项目，后录入4人误存为大网U8，既有8人为小网U8。
    ...Array.from({ length: 4 }, (_, i) => ({ name: `甲${i}`, event, ageGroup: '大网U8组', gender: 'female' })),
    ...Array.from({ length: 8 }, (_, i) => ({ name: `乙${i}`, event, ageGroup: '小网U8组', gender: 'female' })),
    { name: '男子', event: '小网U8组男子蹦床个人', ageGroup: '小网U8组', gender: 'male' },
    { name: 'U7', event: '小网U7组女子蹦床个人', ageGroup: '小网U7组', gender: 'female' },
    { name: '大网', event: '大网U8组蹦床个人', ageGroup: '大网U8组', gender: 'female' },
    { name: '大网男', event: '大网U8组蹦床个人', ageGroup: '大网U8组', gender: 'male' },
    { name: '队员甲', event: '小网小学组蹦床操', ageGroup: '小网小学组', schoolName: '学校甲', gender: 'male' },
    { name: '队员乙', event: '小网小学组蹦床操', ageGroup: '小网小学组', schoolName: '学校乙', gender: 'female' }
  ];
  const before = JSON.stringify(rows);
  let findCalls = 0;
  Participant.countDocuments = async () => rows.length;
  Participant.find = () => ++findCalls === 1
    ? { select() { return this; }, lean: async () => rows }
    : { populate() { return this; }, skip() { return this; }, limit() { return this; }, sort: async () => rows };
  Competition.findById = () => ({ select: async () => buildTrampolineCompetition('test') });
  const response = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
  try {
    await getParticipants({ params: { competitionId: '507f1f77bcf86cd799439011' }, query: { groupBy: 'event', limit: '5000' } }, response, assert.fail);
    assert.equal(response.statusCode, 200);
    const femaleU8 = response.body.data.filter(group => group.event === event);
    assert.equal(femaleU8.length, 1);
    assert.equal(femaleU8[0].participants.length, 12);
    assert.equal(femaleU8[0].ageGroup, '女子小网U8组');
    assert.equal(femaleU8[0].participants.filter(row => row.registrationGroupWarning).length, 0);
    assert.equal(femaleU8[0].participants[0].ageGroup, '大网U8组');
    const large = response.body.data.filter(group => group.event === '大网U8组蹦床个人');
    assert.equal(large.length, 1);
    assert.equal(large[0].participants.length, 2);
    assert.equal(response.body.groupCount, 6);
    assert.equal(response.body.data.reduce((sum, group) => sum + group.participants.length, 0), rows.length);
    assert.deepEqual(response.body.data.filter(group => group.isCollective).map(group => group.schoolName), ['学校甲', '学校乙']);
    assert.equal(JSON.stringify(rows), before, 'view grouping must not rewrite registration records');
  } finally {
    Participant.find = originals.find;
    Participant.countDocuments = originals.count;
    Competition.findById = originals.competition;
  }
});
