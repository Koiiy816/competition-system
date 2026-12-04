const test = require('node:test');
const assert = require('node:assert/strict');
const Result = require('../models/Result');
const Participant = require('../models/Participant');
const { getResults } = require('../controllers/resultController');

test('getResults version mode includes only checked-in participants and detects score deletion', async t => {
  t.mock.method(Participant, 'find', () => ({ select() {return this;}, populate() {return this;},
    lean: async () => [{_id: 'entry', checkInStatus: 'checked'}, {_id: 'unchecked', checkInStatus: 'not_checked'}] }));
  const calls = [];
  t.mock.method(Result, 'findOne', query => {
    calls.push(query);
    return {select() {return this;}, sort() {return this;},
      lean: async () => ({_id: 'latest-result', updatedAt: new Date('2026-09-19T01:02:03.000Z')})};
  });
  t.mock.method(Result, 'countDocuments', async () => 3);
  let body;
  const response = {status() {return this;}, json(value) {body = value;}};
  await getResults({params: {competitionId: '507f1f77bcf86cd799439011'}, query: {status: 'verified', fields: 'version'}}, response, assert.fail);
  assert.deepEqual(calls[0], {competition: '507f1f77bcf86cd799439011', status: 'verified', participant: {$in: ['entry']}, 'details.isAbsent': {$ne: true}});
  assert.equal(body.data.version, '3:latest-result:1789779723000');
});
