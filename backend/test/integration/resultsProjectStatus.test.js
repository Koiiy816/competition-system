const test = require('node:test');
const assert = require('node:assert/strict');
const { createFixture } = require('../identityFixture');

test('真实HTTP：全部赛区项目状态查询支持结束和恢复，成绩版本不变时依然返回最新状态', async () => {
  const fixture = await createFixture();
  const Schedule = require('../../models/Schedule');
  const Competition = require('../../models/Competition');
  try {
    const { _id, id, __v, ...competitionFields } = fixture.competition.toObject();
    for (const [sportType, type] of [['wushu', '武术'], ['diving', '跳水'], ['trampoline', '蹦床']]) {
      const competition = await Competition.create({ ...competitionFields, sportType, type, name: `${type}状态灯测试` });
      const schedule = await Schedule.create({ competition: competition.id, name: '测试项目', status: 'ongoing', court: '第一场地',
        location: '测试场馆', startTime: new Date(), endTime: new Date() });
      const base = `/competitions/${competition.id}`;
      const version = await fixture.request(`${base}/results?fields=version`, { role: 'admin' });
      for (const status of ['completed', 'ongoing']) {
        const changed = await fixture.request(`${base}/schedules/${schedule.id}/status`, { role: 'admin', method: 'PUT', body: { status } });
        assert.equal(changed.status, 200, JSON.stringify(changed.body));
        for (const path of ['/schedules', '/schedules/public']) {
          const listing = await fixture.request(`${base}${path}?fields=navigation&limit=1000`, { role: path.endsWith('public') ? 'organization' : 'admin' });
          assert.equal(listing.status, 200);
          const item = listing.body.data.find(row => row._id === schedule.id);
          assert.equal(item.status, status);
          assert.equal(item.court, '第一场地');
          assert.equal(item.location, '测试场馆');
          assert.equal(item.participants, undefined, '轮询只查询轻量资料');
        }
        assert.equal((await fixture.request(`${base}/results?fields=version`, { role: 'admin' })).body.data.version, version.body.data.version);
      }
    }
  } finally { await fixture.close(); }
});
