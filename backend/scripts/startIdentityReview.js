// Disposable local review environment; never connects to the production database.
const path = require('node:path');
const fs = require('node:fs/promises');
const { promisify } = require('node:util');
const { execFile } = require('node:child_process');
const { createFixture } = require('../test/identityFixture');
const { buildTrampolineCompetition } = require('../data/trampoline2026');

async function main() {
  const port = Number(process.argv[2] || 5003);
  const f = await createFixture(port);
  try {
    const Competition = require('../models/Competition');
    f.users.organization.sportTypes = ['wushu', 'diving', 'trampoline'];
    await f.users.organization.save();
    const c = await Competition.create(buildTrampolineCompetition(f.users.admin.id));
    c.name = '编号关联本地模拟赛（9组记录）'; await c.save();
    for (let i = 1; i <= 9; i++) {
      const base = { name: `模拟选手${i}`, schoolName: '模拟测试学校', gender: 'male', birthDate: '2019-01-01',
        idCard: `LOCAL-REVIEW-${i}`, type: 'individual', event: '小网U7组男子蹦床个人', ageGroup: '小网U7组', grade: '小网U7组' };
      const result = await f.request(`/competitions/${c.id}/participants`, { method: 'POST', body: base });
      if (result.status !== 201) throw new Error(JSON.stringify(result.body));
      await f.Participant.create({ ...base, event: '小网小学组蹦床操', ageGroup: '小网小学组', grade: '小网小学组',
        competition: c.id, user: f.users.organization.id });
    }
    const directory = path.resolve(__dirname, '../../.tmp/identity-review');
    await fs.mkdir(directory, { recursive: true });
    const plan = path.join(directory, `plan-${Date.now()}.json`);
    for (const mode of ['--plan', '--apply-plan', '--verify-plan']) {
      const result = await promisify(execFile)(process.execPath, [path.join(__dirname, 'linkActiveAthleteIdentities.js'), mode, plan],
        { env: { ...process.env, MONGO_URI: f.uri }, timeout: 60000 });
      console.log(result.stdout.trim());
    }
    console.log(JSON.stringify({ ready: true, api: f.base, competitionId: c.id,
      organization: f.users.organization.email, admin: f.users.admin.email, password: f.password }));
    const close = async () => { await f.close(); process.exit(0); };
    process.on('SIGINT', close); process.on('SIGTERM', close);
  } catch (error) { await f.close(); throw error; }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
