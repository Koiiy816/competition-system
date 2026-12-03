const test = require('node:test');
const assert = require('node:assert/strict');
const { createFixture } = require('../identityFixture');
const { buildTrampolineCompetition } = require('../../data/trampoline2026');

test('all sports: new registration, import and batch use one identity across events without changing ownership', async () => {
  const f = await createFixture();
  try {
    const Competition = require('../../models/Competition');
    f.users.organization.sportTypes = ['wushu', 'diving', 'trampoline'];
    await f.users.organization.save();
    for (const sportType of ['wushu', 'diving', 'trampoline', 'other']) {
      const c = sportType === 'trampoline' ? await Competition.create(buildTrampolineCompetition(f.users.admin._id))
        : await Competition.create({ ...f.competition.toObject(), id: undefined, _id: new f.mongoose.Types.ObjectId(), sportType, name: `${sportType}身份测试` });
      const firstEvent = sportType === 'trampoline' ? '大网U8组蹦床个人' : '拳术';
      const secondEvent = sportType === 'trampoline' ? '小网U7组男子蹦床个人' : '剑术';
      const group1 = sportType === 'trampoline' ? '大网U8组' : 'A组';
      const group2 = sportType === 'trampoline' ? '小网U7组' : 'A组';
      const base = { name: `${sportType}选手`, schoolName: '模拟学校', birthDate: '2019-01-02', idCard: `${sportType}-DOCUMENT`,
        gender: 'male', type: 'individual', event: firstEvent, ageGroup: group1, grade: group1 };
      const url = `/competitions/${c.id}/participants`;
      const first = await f.request(url, { role: sportType === 'other' ? 'admin' : 'organization', method: 'POST', body: base });
      assert.equal(first.status, 201, JSON.stringify(first.body));
      const number = first.body.data.athleteNumber;
      assert.match(number, /^AT-/);
      const imported = await f.request(`${url}/import`, { role: 'admin', method: 'POST',
        body: { participants: [{ ...base, event: secondEvent, ageGroup: group2, grade: group2 }] } });
      assert.equal(imported.status, 201, JSON.stringify(imported.body));
      assert.equal(imported.body.data.imported, 1, JSON.stringify(imported.body));
      assert.equal(imported.body.data.participants[0].athleteNumber, number);
      assert.equal(String(imported.body.data.participants[0].user), f.users.admin.id);
      if (sportType === 'trampoline') {
        const batch = await f.request(`${url}/trampoline-batch`, { method: 'POST', body: { staff: {}, participants: [
          { ...base, event: '小网小学组蹦床操', ageGroup: '小网小学组', grade: '小网小学组' }] } });
        assert.equal(batch.status, 201, JSON.stringify(batch.body));
        assert.equal(batch.body.data[0].athleteNumber, number);
      }
      const list = await f.request(url, { role: 'admin' });
      assert.equal(list.body.uniqueParticipantTotal, 1);
      assert.equal(list.body.unlinkedRegistrationTotal, 0);
    }
  } finally { await f.close(); }
});
