const mongoose = require('mongoose');
const Competition = require('../models/Competition');
const Schedule = require('../models/Schedule');
const Result = require('../models/Result');
const CombinedRun = require('../models/TrampolineCombinedRun');
const { getCompetitionSportType, SPORT_TYPES } = require('../utils/competitionType');
const { validateCombinedRunGroups, validatePerformanceOrder } = require('../utils/trampolineCombinedRun');
const { normalizeParticipantGender } = require('../utils/scheduleNaming');
const { acquireCollectiveLock } = require('../utils/collectiveBatches');

const scopedRun = req => ({ _id: req.params.runId, competition: req.params.competitionId });
const fail = (res, status, message) => res.status(status).json({ success: false, message });

exports.list = async (req, res, next) => {
  try {
    const runs = await CombinedRun.find({ competition: req.params.competitionId }).sort({ scheduleDate: 1, timeSlot: 1, createdAt: 1 });
    res.json({ success: true, data: runs });
  } catch (error) { next(error); }
};

exports.save = async (req, res, next) => {
  let unlock;
  try {
    unlock = await acquireCollectiveLock(`trampoline-runs:${req.params.competitionId}`);
    const competition = await Competition.findById(req.params.competitionId);
    if (!competition || getCompetitionSportType(competition) !== SPORT_TYPES.TRAMPOLINE) return fail(res, 400, '仅蹦床比赛支持大网合并场次');
    const { name, gender, groups, scheduleDate, timeSlot, exactTime, court, version, orderMode, performanceOrder } = req.body;
    if (!String(name || '').trim() || !String(scheduleDate || '').trim() || !String(timeSlot || '').trim() || !String(court || '').trim()) return fail(res, 400, '请填写场次名称、日期、时间段和场地');
    if (!Array.isArray(groups) || groups.some(group => !mongoose.isValidObjectId(group.schedule) || !Array.isArray(group.participants) || group.participants.some(id => !mongoose.isValidObjectId(id)))) return fail(res, 400, '场次名单格式无效');
    const schedules = await Schedule.find({ competition: competition._id, _id: { $in: groups.map(group => group.schedule) } }).populate('participants', 'gender');
    const validationError = validateCombinedRunGroups(groups, schedules, gender);
    if (validationError) return fail(res, 400, validationError);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(scheduleDate)) || Number.isNaN(Date.parse(scheduleDate)) || new Date(scheduleDate).toISOString().slice(0, 10) !== scheduleDate || !['上午', '下午', '晚上'].includes(timeSlot)) return fail(res, 400, '比赛日期或时间段无效');
    const current = req.params.runId ? await CombinedRun.findOne(scopedRun(req)) : null;
    if (req.params.runId && !current) return fail(res, 404, '合并场次不存在');
    if (current && (!Number.isInteger(version) || current.__v !== version)) return fail(res, 409, '场次已被其他人修改，请刷新后重新核对');
    if (current && current.gender !== gender) return fail(res, 400, '已有场次不能直接更改性别');
    if (current?.status === 'completed') return fail(res, 409, '场次已结束，请先恢复场次再修改');
    if (current?.orderMode === 'mixed' && orderMode == null) return fail(res, 409, '场次使用混排，请刷新页面后重新编辑');
    const mode = orderMode || 'grouped';
    if (!['grouped', 'mixed'].includes(mode)) return fail(res, 400, '出场排序方式无效');
    if (mode === 'mixed') { const error = validatePerformanceOrder(groups, performanceOrder); if (error) return fail(res, 400, error); }
    const others = await CombinedRun.find({ competition: competition._id, ...(current ? { _id: { $ne: current._id } } : {}) });
    const assigned = new Set(others.flatMap(run => run.groups.flatMap(group => group.participants.map(id => `${group.schedule}:${id}`))));
    if (groups.some(group => group.participants.some(id => assigned.has(`${group.schedule}:${id}`)))) return fail(res, 409, '所选选手已安排在其他合并场次，请先调整原场次');
    const data = { name: String(name).trim(), gender, scheduleDate, timeSlot, exactTime: exactTime || '', court, groups, orderMode: mode, performanceOrder: mode === 'mixed' ? performanceOrder : [] };
    let saved;
    if (current) {
      saved = await CombinedRun.findOneAndUpdate({ ...scopedRun(req), __v: version }, { $set: data, $inc: { __v: 1 } }, { new: true, runValidators: true });
      if (!saved) return fail(res, 409, '场次已被其他人修改，请刷新后重新核对');
    } else saved = await CombinedRun.create({ ...data, competition: competition._id });
    res.status(current ? 200 : 201).json({ success: true, data: saved });
  } catch (error) { next(error); } finally { if (unlock) unlock(); }
};

exports.updateStatus = async (req, res, next) => {
  let unlock;
  try {
    unlock = await acquireCollectiveLock(`trampoline-runs:${req.params.competitionId}`);
    const run = await CombinedRun.findOne(scopedRun(req));
    if (!run) return fail(res, 404, '合并场次不存在');
    if (!['scheduled', 'completed'].includes(req.body.status)) return fail(res, 400, '场次状态无效');
    if (req.body.status === 'completed') {
      const schedules = await Schedule.find({ competition: req.params.competitionId, _id: { $in: run.groups.map(g => g.schedule) } }).populate('participants', 'gender');
      const invalid = validateCombinedRunGroups(run.groups, schedules, run.gender);
      if (invalid) return fail(res, 409, invalid);
      const relatedRuns = await CombinedRun.find({ competition: req.params.competitionId, gender: run.gender });
      const assigned = new Set(relatedRuns.flatMap(item => item.groups.flatMap(group => group.participants.map(id => `${group.schedule}:${id}`))));
      if (schedules.some(schedule => schedule.participants.some(person => normalizeParticipantGender(person.gender) === run.gender && !assigned.has(`${schedule._id}:${person._id}`)))) return fail(res, 409, '原赛程有同组别、同性别的新选手尚未安排，请先核对名单');
      for (const group of run.groups) {
        const confirmed = await Result.find({ competition: req.params.competitionId, schedule: group.schedule, participant: { $in: group.participants }, status: 'verified' }).select('participant');
        if (new Set(confirmed.map(r => String(r.participant))).size !== group.participants.length) return fail(res, 409, '仍有选手的两套成绩未确认，请先完成打分或确认缺席');
      }
    }
    run.status = req.body.status;
    await run.save();
    res.json({ success: true, data: run });
  } catch (error) { next(error); } finally { if (unlock) unlock(); }
};

exports.updatePlacement = async (req, res, next) => {
  try {
    const { order, scheduleDate, timeSlot, court } = req.body;
    if (!Number.isInteger(order) || order < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(String(scheduleDate)) || Number.isNaN(Date.parse(scheduleDate)) || new Date(scheduleDate).toISOString().slice(0, 10) !== scheduleDate || !['上午', '下午', '晚上'].includes(timeSlot) || !String(court || '').trim()) return fail(res, 400, '日程排序或地点无效');
    const run = await CombinedRun.findOneAndUpdate(scopedRun(req), { $set: { order, scheduleDate, timeSlot, court: String(court).trim() }, $inc: { __v: 1 } }, { new: true, runValidators: true });
    if (!run) return fail(res, 404, '合并场次不存在');
    res.json({ success: true, data: run });
  } catch (error) { next(error); }
};

exports.remove = async (req, res, next) => {
  let unlock;
  try {
    unlock = await acquireCollectiveLock(`trampoline-runs:${req.params.competitionId}`);
    const run = await CombinedRun.findOne(scopedRun(req));
    if (!run) return fail(res, 404, '合并场次不存在');
    if (run.status === 'completed') return fail(res, 409, '请先恢复已结束的场次，再解除合并');
    await run.deleteOne();
    res.json({ success: true, message: '已解除合并，原赛程和选手保留' });
  } catch (error) { next(error); } finally { if (unlock) unlock(); }
};
