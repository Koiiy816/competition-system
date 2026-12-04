const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createFixture } = require('../identityFixture');

test('production migration simulation: backed-up plan, stale-plan protection, exact reuse, ended-event exclusion and verification', async () => {
  const f = await createFixture();
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'active-identity-test-'));
  try {
    const Competition = require('../../models/Competition');
    const ended = await Competition.create({ ...f.competition.toObject(), id: undefined, _id: new f.mongoose.Types.ObjectId(), status: 'completed' });
    const base = { competition: f.competition.id, user: f.users.organization.id, name: '模拟选手', schoolName: '模拟学校',
      gender: 'female', type: 'individual', birthDate: '2019-01-01', idCard: 'MIGRATION-DOCUMENT', event: '拳术' };
    const identity = await f.AthleteIdentity.create({ ...base, number: 'AT-original-test', requestKey: 'original-test' });
    const numbered = await f.Participant.create({ ...base, athleteNumber: identity.number });
    const missing = await f.Participant.create({ ...base, event: '剑术' });
    const old = await f.Participant.create({ ...base, competition: ended.id });
    const plan = path.join(directory, 'plan.json');
    const invoke = async (mode, file = plan) => {
      const r = await promisify(execFile)(process.execPath, [path.resolve(__dirname, '../../scripts/linkActiveAthleteIdentities.js'), mode, file],
        { env: { ...process.env, MONGO_URI: f.uri }, timeout: 30000 });
      return JSON.parse(r.stdout.trim().split('\n').at(-1));
    };
    const preview = await invoke('--plan');
    assert.equal(preview.updates, 1);
    assert.equal(preview.newIdentities, 0);
    assert.equal((await f.Participant.findById(missing.id)).athleteNumber, undefined);
    await f.Participant.updateOne({ _id: missing.id }, { $set: { remark: '并发修改' } });
    await assert.rejects(invoke('--apply-plan'), /changed after planning/);
    const fresh = path.join(directory, 'fresh.json');
    await invoke('--plan', fresh);
    assert.equal((await invoke('--apply-plan', fresh)).verified, 1);
    assert.equal((await invoke('--verify-plan', fresh)).verified, 1);
    const linked = await f.Participant.findById(missing.id);
    assert.equal(linked.athleteNumber, identity.number);
    assert.equal(linked.remark, '并发修改');
    assert.equal(linked.event, '剑术');
    assert.equal((await f.Participant.findById(old.id)).athleteNumber, undefined);
    assert.equal((await f.Participant.findById(numbered.id)).athleteNumber, identity.number);
    const repeat = path.join(directory, 'repeat.json');
    assert.equal((await invoke('--plan', repeat)).updates, 0);
    assert.equal(await f.Participant.countDocuments(), 3);
  } finally { await fs.rm(directory, { recursive: true, force: true }); await f.close(); }
});
