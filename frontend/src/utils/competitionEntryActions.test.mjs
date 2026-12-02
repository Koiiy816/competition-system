import test from 'node:test';
import assert from 'node:assert/strict';
import { getCompetitionEntryActions } from './competitionEntryActions.js';

test('裁判和主裁判打分入口适用于所有运动项目', () => {
  for (const sport of ['wushu', 'diving', 'trampoline']) for (const role of ['referee', 'chief_referee', 'admin']) {
    const actions = getCompetitionEntryActions({ roles: [role], sportTypes: [sport] }, 'scoring', 'registration');
    assert.equal(actions.canScore, true);
    assert.equal(actions.showDetails, false);
    assert.equal(actions.showRegistration, false);
  }
});

test('单位正常报名，多角色账号在打分视图不显示报名', () => {
  assert.equal(getCompetitionEntryActions({ roles: ['organization'] }, '', 'registration').showRegistration, true);
  assert.equal(getCompetitionEntryActions({ roles: ['referee'] }, '', 'registration').showRegistration, false);
  assert.equal(getCompetitionEntryActions({ roles: ['organization', 'referee'] }, 'scoring', 'registration').showRegistration, false);
  assert.equal(getCompetitionEntryActions({ roles: ['organization'] }, 'scoring', 'registration').showRegistration, true);
});
