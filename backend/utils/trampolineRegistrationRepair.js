const { resolveTrampolineRegistration, validateTrampolineRegistration } = require('./trampolineRegistration');
const { getTrampolineRegistrationKey } = require('./trampolineIdentity');

const day = value => {
  const date = new Date(value);
  return value && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 10) : '';
};
const matchingGroups = (competition, event, row) => (competition.ageGroups || []).filter(group => {
  const birth = day(row.birthDate);
  return birth && event.ageGroups?.includes(group.name)
    && (!group.birthDateStart || birth >= day(group.birthDateStart))
    && (!group.birthDateEnd || birth <= day(group.birthDateEnd));
});

// 仅在同一类别、同一项目类型和同一性别限制内按生日修复，不猜测跨类别意图。
function buildTrampolineRegistrationRepairPlan(competition, rows) {
  const updates = [], conflicts = [], finalRows = [];
  for (const row of rows.filter(row => !row.isVirtualTeam)) {
    const event = competition.events?.find(event => event.name === String(row.event || '').trim());
    if (!event) { conflicts.push({ id: String(row._id), reason: '原项目不在赛事配置中' }); finalRows.push(row); continue; }
    let target = event;
    let groups = matchingGroups(competition, target, row);
    if (groups.length !== 1) {
      const category = event.category || event.name.match(/^(大网|小网)/)?.[0];
      const kind = item => item.subcategory || (item.name.includes('蹦床操') ? '蹦床操' : '蹦床个人');
      const alternatives = category ? competition.events.filter(item =>
        (item.category || item.name.match(/^(大网|小网)/)?.[0]) === category
        && kind(item) === kind(event) && Boolean(item.isGroupEvent) === Boolean(event.isGroupEvent)
        && item.genderRestriction === event.genderRestriction && matchingGroups(competition, item, row).length === 1) : [];
      if (alternatives.length !== 1) {
        conflicts.push({ id: String(row._id), reason: '无法按出生日期唯一确定同类项目' }); finalRows.push(row); continue;
      }
      target = alternatives[0];
      groups = matchingGroups(competition, target, row);
    }
    const after = resolveTrampolineRegistration(competition, row, { event: target.name, ageGroup: groups[0].name });
    const final = { ...row, ...after };
    const error = validateTrampolineRegistration(competition, final);
    if (error) { conflicts.push({ id: String(row._id), reason: error }); finalRows.push(row); continue; }
    const changed = Object.keys(after).some(key => (key !== 'category' || row.category)
      && String(row[key] || '') !== String(after[key] || ''));
    if (changed) {
      const key = getTrampolineRegistrationKey(competition._id, final);
      if (key) after.trampolineRegistrationKey = key;
      updates.push({ id: String(row._id), before: Object.fromEntries([...new Set([...Object.keys(after), 'updatedAt'])].map(key => [key, row[key] ?? null])), after });
    }
    finalRows.push(final);
  }
  const identities = new Map();
  for (const row of finalRows) {
    const key = getTrampolineRegistrationKey(competition._id, row);
    if (key) (identities.get(key) || identities.set(key, []).get(key)).push(String(row._id));
  }
  const duplicateIds = new Set([...identities.values()].filter(ids => ids.length > 1).flat());
  for (const id of duplicateIds) conflicts.push({ id, reason: '修复后与已有同一选手、同一项目报名重复' });
  return { competitionId: String(competition._id), updates: updates.filter(update => !duplicateIds.has(update.id)), conflicts };
}

module.exports = { buildTrampolineRegistrationRepairPlan };
