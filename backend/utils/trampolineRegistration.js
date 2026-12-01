const { getTrampolineBirthDateError } = require('./trampolineIdentity');
const dateOnly = value => value ? new Date(value).toISOString().slice(0, 10) : '';

// 列表兼容旧报名的简写和带性别前缀的组别，仅匹配当前项目已配置的组别。
const getTrampolineRegistrationAgeGroup = (value, event, { forDisplay = false } = {}) => {
  const name = String(value || '').trim();
  const label = text => String(text || '').trim().replace(/^(?:(?:混合集体|男子|女子|大网|小网)\s*)+/, '');
  if (!/^(?:U\d+组|小学组|幼儿组)$/.test(label(name))) return name;
  const category = name.match(/大网|小网/)?.[0];
  return (event?.ageGroups || []).find(group => label(group) === label(name)
    && (forDisplay || !category || !/大网|小网/.test(group) || group.includes(category))) || name;
};

// 项目已限定唯一组别时，编辑后的项目是归属依据，不能继续沿用上一项目的grade。
const resolveTrampolineRegistration = (competition, row, changes = {}) => {
  const eventName = String(changes.event ?? row.event ?? '').trim();
  const event = competition.events?.find(item => item.name === eventName);
  if (!event) return null;
  const suppliedGroup = changes.ageGroup ?? changes.grade ?? row.ageGroup ?? row.grade ?? '';
  const ageGroup = event.ageGroups?.length === 1 ? event.ageGroups[0]
    : getTrampolineRegistrationAgeGroup(suppliedGroup, event, { forDisplay: true });
  const eventChanged = event.name !== String(row.event || '').trim();
  return {
    event: event.name, ageGroup, grade: ageGroup, category: event.category || '',
    groupTeam: event.isGroupEvent ? String(changes.groupTeam ?? (eventChanged ? '' : row.groupTeam) ?? '').trim() : '',
    ...(eventChanged && (!Object.hasOwn(changes, 'manualEventGroup') || changes.manualEventGroup === row.manualEventGroup)
      ? { manualEventGroup: '' } : {})
  };
};

const validateTrampolineRegistration = (competition, body) => {
  const event = competition.events?.find(item => item.name === String(body.event || '').trim());
  if (!event) return '所选比赛项目不属于本次比赛，请重新选择';
  const birth = new Date(body.birthDate);
  if (!body.birthDate || Number.isNaN(birth.getTime()) || birth > new Date()) return '请填写有效的出生日期';
  const identityError = getTrampolineBirthDateError(body);
  if (identityError) return identityError;
  if (!['male', 'female'].includes(body.gender)) return '请选择运动员性别';
  if (event.genderRestriction !== 'both' && event.genderRestriction && event.genderRestriction !== body.gender) return '所选项目不接受当前性别报名';
  const groupName = String(body.ageGroup || body.grade || '').trim();
  const group = competition.ageGroups?.find(item => item.name === groupName && event.ageGroups.includes(item.name));
  const birthDate = dateOnly(birth);
  if (!group || (group.birthDateStart && birthDate < dateOnly(group.birthDateStart)) || (group.birthDateEnd && birthDate > dateOnly(group.birthDateEnd))) return '出生日期不符合所选项目的年龄组别';
  if (body.type !== 'individual') return '请逐名登记运动员，蹦床操按同单位、同项目及队伍编号组成团体';
  if (!String(body.schoolName || '').trim()) return '请填写参赛单位，个人参赛可填写个人';
  return null;
};

const normalizeTrampolinePerson = (value, label) => {
  const name = value?.name ?? '', phone = value?.phone ?? '';
  if (typeof name !== 'string' || name.trim().length > 50 || typeof phone !== 'string' || phone.trim().length > 30) {
    throw new Error(`${label}姓名最多50字，电话最多30字，请使用文本填写`);
  }
  return { name: name.trim(), phone: phone.trim() };
};

const normalizeTrampolineCoaches = values => {
  if (!Array.isArray(values)) throw new Error('教练资料格式不正确');
  const coaches = values.map((value, index) => normalizeTrampolinePerson(value, `教练${index + 1}`))
    .filter(value => value.name || value.phone);
  if (new Set(coaches.map(value => `${value.name.toLowerCase()}|${value.phone}`)).size !== coaches.length) throw new Error('请勿重复添加同一名教练');
  return coaches;
};

const normalizeTrampolineStaff = (staff, participants) => {
  if (!Array.isArray(participants) || !participants.length) throw new Error('请先添加运动员');
  const missing = participants.findIndex(row => !String(row?.idCard || '').trim());
  if (missing !== -1) throw new Error(`第${missing + 1}条报名（${participants[missing]?.name || '未填写姓名'}）：请填写运动员证件号码`);
  return { leader: normalizeTrampolinePerson(staff?.leader, '领队'), coaches: normalizeTrampolineCoaches(staff?.coaches ?? []) };
};

module.exports = { validateTrampolineRegistration, normalizeTrampolineStaff, normalizeTrampolineCoaches, getTrampolineRegistrationAgeGroup, resolveTrampolineRegistration };
