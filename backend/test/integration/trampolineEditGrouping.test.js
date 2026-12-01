const test = require('node:test');
const assert = require('node:assert/strict');
const { createFixture } = require('../identityFixture');
const { buildTrampolineCompetition } = require('../../data/trampoline2026');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

test('真实HTTP与数据库：管理员、单位改项同步组别，大网不分性别，生日限制及编排一致', async () => {
  const f = await createFixture();
  try {
    const Competition = require('../../models/Competition');
    const Schedule = require('../../models/Schedule');
    const SystemSetting = require('../../models/SystemSetting');
    const c = await Competition.create(buildTrampolineCompetition(f.users.admin.id));
    f.users.organization.sportTypes = ['trampoline']; await f.users.organization.save();
    const api = `/competitions/${c.id}/participants`;
    const base = { name: '改项选手', idCard: 'EDIT-GROUP-01', birthDate: '2019-06-01', gender: 'female', schoolName: '改项测试单位',
      event: '大网U8组蹦床个人', ageGroup: '大网U8组', grade: '大网U8组', type: 'individual' };
    const created = await f.request(api, { method: 'POST', body: base });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = created.body.data._id;
    const edited = await f.request(`${api}/${id}`, { role: 'admin', method: 'PUT', body: {
      event: '小网U7组女子蹦床个人', ageGroup: '大网U8组', grade: '大网U8组', groupTeam: '旧队号'
    } });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.equal(edited.body.data.event, '小网U7组女子蹦床个人');
    assert.equal(edited.body.data.ageGroup, '小网U7组');
    assert.equal(edited.body.data.grade, '小网U7组');
    assert.equal(edited.body.data.category, '小网');
    assert.equal(edited.body.data.groupTeam, '');
    const invalid = await f.request(`${api}/${id}`, { role: 'admin', method: 'PUT', body: { event: '小网U8组女子蹦床个人' } });
    assert.equal(invalid.status, 400);
    assert.equal((await f.Participant.findById(id)).event, '小网U7组女子蹦床个人');
    await SystemSetting.create({ key: 'wushu_registration_edit_enabled', value: true });
    const current = await f.Participant.findById(id);
    const unitEdit = await f.request(`${api}/${id}/registration-content`, { method: 'PUT', body: {
      event: base.event, ageGroup: current.ageGroup, eventDetail: '', updatedAt: current.updatedAt.toISOString()
    } });
    assert.equal(unitEdit.status, 200, JSON.stringify(unitEdit.body));
    assert.equal(unitEdit.body.data.ageGroup, '大网U8组');
    assert.equal(unitEdit.body.data.grade, '大网U8组');
    for (const [gender, suffix] of [['male', '02'], ['female', '03']]) {
      assert.equal((await f.request(api, { method: 'POST', body: { ...base, name: `大网${suffix}`, idCard: `EDIT-GROUP-${suffix}`, gender } })).status, 201);
    }
    const groups = await f.request(`${api}?groupBy=event&limit=5000`, { role: 'admin' });
    const large = groups.body.data.filter(group => group.event === base.event);
    assert.equal(large.length, 1);
    assert.equal(large[0].participants.length, 3);
    assert.ok(!large[0].participants.some(row => row.registrationGroupWarning));
    await f.Participant.updateMany({ competition: c.id }, { $set: { status: 'approved' } });
    const generated = await f.request(`/competitions/${c.id}/schedules/generate-start-list`, { role: 'admin', method: 'POST', body: {} });
    assert.equal(generated.status, 200, JSON.stringify(generated.body));
    const schedules = await Schedule.find({ competition: c.id });
    assert.equal(schedules.length, 1);
    assert.equal(schedules[0].name, 'U8组 大网个人');
    assert.equal(schedules[0].participants.length, 3);
    const scheduledEdit = await f.request(`${api}/${id}`, { role: 'admin', method: 'PUT', body: { event: '小网U7组女子蹦床个人' } });
    assert.equal(scheduledEdit.status, 409, 'scheduled registrations cannot silently retain stale schedule links');
    assert.equal((await f.Participant.findById(id)).event, base.event);
  } finally { await f.close(); }
});

test('历史修复脚本读取隐藏唯一键，真实备份、写入、重复运行与并发保护均有效', async () => {
  const f = await createFixture();
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'trampoline-repair-test-'));
  try {
    const Competition = require('../../models/Competition');
    const { getTrampolineRegistrationKey } = require('../../utils/trampolineIdentity');
    const c = await Competition.create(buildTrampolineCompetition(f.users.admin.id));
    const data = { competition: c.id, user: f.users.organization.id, name: '历史改项测试', idCard: 'REPAIR-HIDDEN-KEY',
      gender: 'female', birthDate: '2019-06-01', schoolName: '修复测试单位', type: 'individual', status: 'approved',
      event: '小网U8组女子蹦床个人', ageGroup: '大网U8组', grade: '大网U8组' };
    const key = getTrampolineRegistrationKey(c.id, data);
    const row = await f.Participant.create({ ...data, trampolineRegistrationKey: key });
    const script = path.resolve(__dirname, '../../scripts/repairTrampolineRegistrations.js');
    const run = args => promisify(execFile)(process.execPath, [script, ...args], { env: { ...process.env, MONGO_URI: f.uri } });
    const planFile = path.join(directory, 'plan.json');
    await run(['--plan', c.id, planFile]);
    const plan = JSON.parse(await fs.readFile(planFile, 'utf8'));
    assert.equal(plan.updates.length, 1);
    assert.equal(plan.updates[0].before.trampolineRegistrationKey, key);
    await f.Participant.updateOne({ _id: row.id }, { $set: { grade: '并发修改' } });
    await assert.rejects(run(['--apply-plan', planFile]), /Registration changed since backup/);
    await f.Participant.updateOne({ _id: row.id }, { $set: { grade: data.grade } });
    const freshPlan = path.join(directory, 'fresh.json');
    await run(['--plan', c.id, freshPlan]);
    assert.match((await run(['--apply-plan', freshPlan])).stdout, /"updated":1/);
    const saved = await f.Participant.findById(row.id).select('+trampolineRegistrationKey');
    assert.equal(saved.event, '小网U7组女子蹦床个人');
    assert.equal(saved.ageGroup, '小网U7组');
    assert.equal(saved.grade, '小网U7组');
    assert.equal(saved.trampolineRegistrationKey, getTrampolineRegistrationKey(c.id, saved));
    const repeatPlan = path.join(directory, 'repeat.json');
    assert.match((await run(['--plan', c.id, repeatPlan])).stdout, /"updates":0/);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
    await f.close();
  }
});
