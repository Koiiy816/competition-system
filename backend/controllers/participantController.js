const Participant = require('../models/Participant');
const { acquireLock, releaseLock } = require('../utils/scoringLock');
const { getEffectiveCheckInStatus } = require('../utils/checkInStatus');
const { isStrengthSchedule } = require('../utils/strengthScoring');
const { recalculateStrengthResults } = require('../utils/strengthResults');
const { resolveAthleteNumber } = require('../utils/athleteIdentity');
const { summarizeParticipantIdentities } = require('../utils/participantIdentitySummary');
const { validateTrampolineRegistration, normalizeTrampolineStaff, resolveTrampolineRegistration } = require('../utils/trampolineRegistration');
const { getScheduleGender } = require('../utils/scheduleNaming');
const { getTrampolineRegistrationKey, findTrampolineDuplicate, isTrampolineDuplicateError, getTrampolineBirthDateError, findTrampolineIdentityConflict } = require('../utils/trampolineIdentity');
const { bindTrampolineIdentities } = require('../utils/trampolineIdentityBinding');
const { getTrampolineQuotaPreview, getTrampolineUnitQuota, withTrampolineCoachQuota, withTrampolineUnitLocks, syncTrampolineCoachContacts, normalizeTrampolineUnit } = require('../utils/trampolineCoachQuota');
const { normalizeTrampolinePlan, isLargeTrampolineEvent } = require('../utils/trampolinePlan');
const Competition = require('../models/Competition');
const RegistrationDocument = require('../models/RegistrationDocument');
const fs = require('fs');
const path = require('path');
const archiver = require('archiver');
const { broadcastScoreEvent } = require('../utils/scoreUpdateStream');
const { getCompetitionSportType, SPORT_TYPES, canUserAccessCompetitionType } = require('../utils/competitionType');

// 校验重复及身份一致性；首次校验通过时持久化证件绑定。
const checkTrampolineDuplicates = async (competitionId, rows, excludeId) => {
  const existing = await Participant.find({ competition: competitionId, isVirtualTeam: { $ne: true },
    ...(excludeId ? { _id: { $ne: excludeId } } : {}) }).select('name gender idCard birthDate event').lean();
  const error = findTrampolineIdentityConflict(rows, existing) || findTrampolineDuplicate(rows, existing);
  return error || await bindTrampolineIdentities(rows);
};

const removeStoredRegistrationDocument = (filename) => {
  if (!filename) return;
  const filePath = path.join(__dirname, '..', 'uploads', 'registration-documents', path.basename(filename));
  fs.unlink(filePath, () => {});
};

const REGISTRATION_DOCUMENT_TYPES = ['riskNotice', 'insurance', 'paperRegistrationForm'];
const serializeRegistrationDocuments = (document) => {
  if (!document) return { attachments: [] };
  const value = document.toObject ? document.toObject() : document;
  const legacyAttachments = REGISTRATION_DOCUMENT_TYPES
    .filter(type => value[type]?.filename)
    .map(type => ({ ...value[type], _id: `legacy-${type}`, type, legacy: true }));
  return { ...value, attachments: [...legacyAttachments, ...(value.attachments || [])] };
};

const normalizeRuleValue = (value) => String(typeof value === 'object' ? value?.name : value || '').trim();
const isSynchronizedDivingEventName = (value) => /双人|雙人/.test(String(value || ''));
const dateOnly = (value) => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
};

// 报名页面的筛选只是辅助；这里才是所有报名入口都必须遵守的最终规则。
const validateRegistrationAgainstCompetition = ({ competition, body }) => {
  if (competition.registrationDeadline && new Date() > new Date(competition.registrationDeadline)) return '报名已截止，只有管理员或主裁判可以代为修改报名资料';
  if (getCompetitionSportType(competition) === SPORT_TYPES.TRAMPOLINE) return validateTrampolineRegistration(competition, body);
  const birthDate = dateOnly(body.birthDate);
  const configuredAgeGroups = (competition.ageGroups || []).filter((group) => group.birthDateStart || group.birthDateEnd);
  if (configuredAgeGroups.length) {
    if (!birthDate) return '本赛事已按出生日期设置年龄组别，请填写出生日期';
    const matchedGroup = configuredAgeGroups.find((group) => {
      const start = dateOnly(group.birthDateStart);
      const end = dateOnly(group.birthDateEnd);
      return (!start || birthDate >= start) && (!end || birthDate <= end);
    });
    if (!matchedGroup) return '出生日期不属于本赛事已设置的任何年龄组别';
    const submittedGroup = normalizeRuleValue(body.ageGroup || body.grade);
    if (submittedGroup !== normalizeRuleValue(matchedGroup.name)) return `出生日期应报名“${matchedGroup.name}”，不能选择“${submittedGroup || '未填写'}”`;
  }
  if (!Array.isArray(competition.events) || !competition.events.length) return null;
  const event = competition.events.find((item) => normalizeRuleValue(item.name) === normalizeRuleValue(body.event));
  if (!event) return '所选比赛项目不属于本次比赛，请重新选择';
  const submittedGroup = normalizeRuleValue(body.ageGroup || body.grade);
  const allowedGroups = (event.ageGroups || []).map(normalizeRuleValue).filter(Boolean);
  if (allowedGroups.length && !allowedGroups.includes(submittedGroup)) return `项目“${event.displayName || event.name}”不接受“${submittedGroup || '未填写'}”报名`;
  if (event.genderRestriction && event.genderRestriction !== 'both' && event.genderRestriction !== body.gender) return `项目“${event.displayName || event.name}”不接受当前性别报名`;
  return null;
};

const validateWushuEventLimits = async (competition, body, excludeId) => {
  if (!competition.name?.includes('罗湖区') || !competition.name.includes('传统武术')) return null;
  const participantName = body.name;

  // 查找该选手已报名的项目 (仅按姓名识别，因为身份证非必填)
  const query = { competition: competition._id, status: { $ne: 'rejected' }, ...(body.athleteNumber ? { athleteNumber: body.athleteNumber } : { name: participantName }) };

  if (excludeId) query._id = { $ne: excludeId };
  const existingRegistrations = await Participant.find(query);
  const existingEvents = existingRegistrations.map(r => r.event);

  // 加上当前要报名的项目
  const allEvents = [...existingEvents, body.event];

  // 项目分类定义
  const fistEvents = ['三路长拳', '少年规定拳', '初级南拳', '传统拳术', '第三套国际规定长拳', '五步拳', '自选长拳', '第三套国际规定南拳', '自选南拳', '第一套国际规定南拳', '自选太极拳', '42式太极拳', '四十二式太极拳'];
  const shortEvents = ['初级刀术', '初级剑术', '42式太极剑', '四十二式太极剑', '自选太极剑', '第三套国际规定剑术', '自选剑术', '第三套国际规定刀术', '自选刀术', '第三套国际规定南刀', '自选南刀'];
  const longEvents = ['初级棍术', '初级枪术', '第三套国际规定枪术', '自选枪术', '第三套国际规定棍术', '自选棍术', '第三套国际规定南棍', '自选南棍'];
  const traditionalEvents = ['传统器械'];
  // 集体项目不计入 3 项个人项目限制
  const groupEvents = ['幼儿集体拳', '集体武术操'];

  let fistCount = 0;
  let shortCount = 0;
  let longCount = 0;
  let tradCount = 0;
  let individualEventCount = 0;

  allEvents.forEach(e => {
    if (!e) return;

    // 如果是集体项目，直接跳过统计
    if (groupEvents.includes(e) || e.includes('集体') || e.includes('操')) {
      return;
    }

    // 只有非集体项目才计入个人总数
    individualEventCount++;

    if (fistEvents.includes(e)) fistCount++;
    else if (shortEvents.includes(e)) shortCount++;
    else if (longEvents.includes(e)) longCount++;
    else if (traditionalEvents.includes(e)) tradCount++;
    // 对于未能完全匹配名称的，根据字眼做后备判断
    else if (e.includes('拳')) fistCount++;
    else if (e.includes('刀') || e.includes('剑')) shortCount++;
    else if (e.includes('棍') || e.includes('枪')) longCount++;
  });

  if (individualEventCount > 3) {
    return `报名失败：每个人最多只能报名3个个人比赛项目（集体项目不计入）。当前已选或已报个人项目总数超出限制。`;
  }

  if (fistCount > 1) {
    return `报名失败：拳术大项只能报名1个。当前已选或已报拳术：${fistCount}个`;
  }

  if (shortCount > 1) {
    return `报名失败：短器械大项只能报名1个。当前已选或已报短器械：${shortCount}个`;
  }

  if (longCount > 1) {
    return `报名失败：长器械大项只能报名1个。当前已选或已报长器械：${longCount}个`;
  }

  if (tradCount > 1) {
    return `报名失败：传统器械只能报名1个。当前已选或已报传统器械：${tradCount}个`;
  }

  // 核心逻辑：传统器械占短器械或长器械的一个名额
  // 也就是 短器械 + 长器械 + 传统器械 的总数不能超过2
  if ((shortCount + longCount + tradCount) > 2) {
    return `报名失败：如果报名了“传统器械”，则会占用一个器械名额（长器械或短器械不能再同时报名）。您当前的选择超出了器械类总名额。`;
  }
  return null;
};

const validateDivingPairPayload = (body) => {
  const pair = body.additionalInfo?.divingPair;
  const synchronized = isSynchronizedDivingEventName(body.event);
  if (!synchronized && pair) return '只有双人跳水项目可以提交双人配对资料';
  if (!synchronized) return null;
  if (!pair || !String(pair.pairId || '').trim() || !String(pair.pairKey || '').trim() || !String(pair.partnerName || '').trim()) return '双人跳水必须先完成配对后才能报名';
  const mixed = /混合|混雙/.test(String(body.event || ''));
  if ((mixed && pair.type !== 'mixed') || (!mixed && pair.type !== 'same-gender')) return '双人跳水配对类型与报名项目不一致';
  if (String(pair.event || '').trim() !== String(body.event || '').trim() || String(pair.ageGroup || '').trim() !== String(body.ageGroup || body.grade || '').trim()) return '双人跳水配对资料与当前项目或年龄组不一致';
  return null;
};
/**
 * @desc    获取所有参赛者
 * @route   GET /api/competitions/:competitionId/participants
 * @access  Public
 */
exports.getParticipants = async (req, res, next) => {
  try {
    const ownSchoolRegistrations = req.query.groupBy === 'school' && req.user?.roles?.includes('organization')
      && !req.user.roles.some(role => ['admin', 'chief_referee', 'referee', 'checkin_clerk'].includes(role));
    const exportSchoolRegistrations = req.query.groupBy === 'school' && req.query.exportPdf === 'true';
    // 独立的只读汇总分支。每次请求读取开关，关闭后完整沿用原列表逻辑。
    if (req.query.groupBy === 'school' && req.params.competitionId) {
      const setting = await require('../models/SystemSetting').findOne({ key: 'wushu_fee_summary_enabled' });
      if (setting?.value === true) {
        const competition = await Competition.findById(req.params.competitionId);
        if (getCompetitionSportType(competition) === SPORT_TYPES.WUSHU) {
          const query = { competition: req.params.competitionId, isVirtualTeam: { $ne: true } };
          const groupEventNames = new Set((competition.events || [])
            .filter((event) => event.isGroupEvent)
            .map((event) => event.name));
          const rows = (await Participant.find(query)
            .populate('user', 'name email')
            .populate('competition', 'name type sportType startDate endDate')
            .sort({ registrationDate: -1 }).lean())
            // type 是报名载体，项目“个人／集体”必须取自赛事项目配置。
            .map((row) => ({ ...row, isGroupEvent: groupEventNames.has(row.event) }));
          const displayRows = (req.query.myRegistrations === 'true' || ownSchoolRegistrations) && req.user
            ? rows.filter(row => String(row.user?._id || row.user) === req.user.id) : rows;
          const groups = require('../utils/wushuFees').buildWushuFeeGroups(displayRows, req.query, rows);
          const count = groups.reduce((sum, group) => sum + group.participants.length, 0);
          return res.status(200).json({ success: true, feeSummaryEnabled: true, grouped: true,
            count, total: count, groupCount: groups.length, pagination: {},
            uniqueParticipantTotal: new Set(groups.flatMap(group => group.roster.map(person => person.key))).size, data: groups });
        }
      }
    }
    let query = {};
    
    // 如果URL中包含competitionId，则按比赛ID过滤
    if (req.params.competitionId) {
      query.competition = req.params.competitionId;
    }

    // 默认在前端展示列表中过滤掉虚拟队伍记录 (后台专门生成的赛程辅助数据)
    if (req.query.includeVirtual !== 'true') {
      query.isVirtualTeam = { $ne: true };
    }

    // 过滤
    if (req.query.status) {
      query.status = req.query.status;
    }

    if (req.query.type) {
      query.type = req.query.type;
    }

    // 按项目(event)过滤
    if (req.query.event) {
      query.event = req.query.event;
    }

    // 搜索 (姓名或团队名称)
    if (req.query.search) {
      const searchRegex = new RegExp(req.query.search, 'i');
      query.$or = [
        { name: searchRegex },
        { teamName: searchRegex },
        { schoolName: searchRegex }
      ];
    }

    // 只查看自己的报名 (参赛单位功能)
    if ((req.query.myRegistrations === 'true' || ownSchoolRegistrations) && req.user) {
      query.user = req.user.id;
    }

    // 如果指定了 limit 并且是一个大数字（如1000），则允许获取全部数据
    const limitParam = parseInt(req.query.limit, 10);
    const limit = limitParam > 0 ? limitParam : 10;
    const page = parseInt(req.query.page, 10) || 1;
    const startIndex = (page - 1) * limit;
    const endIndex = page * limit;
    const total = await Participant.countDocuments(query);
    const identityRows = await Participant.find(query).select('athleteNumber isVirtualTeam').lean();
    const { uniqueParticipantTotal, unlinkedRegistrationTotal } = summarizeParticipantIdentities(identityRows);

    // 执行查询
    const participants = await Participant.find(query)
      .populate('user', 'name email')
      .populate('checkedInBy', 'name email')
      .populate('competition', 'name type sportType startDate endDate')
      .skip(exportSchoolRegistrations ? 0 : startIndex)
      .limit(exportSchoolRegistrations ? 0 : limit)
      .sort({ registrationDate: -1 });

    // 分页结果
    const pagination = {};

    if (!exportSchoolRegistrations && endIndex < total) {
      pagination.next = {
        page: page + 1,
        limit
      };
    }

    if (!exportSchoolRegistrations && startIndex > 0) {
      pagination.prev = {
        page: page - 1,
        limit
      };
    }

    // 支持按项目分组返回
    if (req.query.groupBy === 'event' || req.query.groupBy === 'school') {
      const competition = req.query.groupBy === 'event' && req.params.competitionId
        ? await Competition.findById(req.params.competitionId).select('events.name events.category events.isGroupEvent events.ageGroups events.genderRestriction type sportType')
        : null;
      const groupEvents = new Set((competition?.events || []).filter(event => event.isGroupEvent).map(event => event.name));
      // 只有武术集体项目使用“队伍编号”拆分同一代表单位的多支队伍。
      // 其他项目继续沿用原分组方式，避免改变既有查看与导出结果。
      const splitWushuCollectiveTeams = getCompetitionSportType(competition) === SPORT_TYPES.WUSHU;
      const isTrampoline = getCompetitionSportType(competition) === SPORT_TYPES.TRAMPOLINE;
      const groupsMap = {};
      // 把项目配置带到分组结果中；前端“类型”列不再误用报名载体 type。
      participants.map((participant) => {
        const row = typeof participant.toObject === 'function' ? participant.toObject() : participant;
        return { ...row, isGroupEvent: groupEvents.has(isTrampoline ? row.event?.trim() : row.event) };
      }).forEach(p => {
        let eventName = (p.event && p.event.trim()) ? p.event : '未分类项目';
        let ageGroup = (p.ageGroup && p.ageGroup.trim()) ? p.ageGroup : (p.grade && p.grade.trim() ? p.grade : '');
        let schoolName = (p.schoolName && p.schoolName.trim()) ? p.schoolName : '未知单位';
        const groupTeam = (p.groupTeam && p.groupTeam.trim()) ? p.groupTeam.trim() : '';
        if (isTrampoline) eventName = eventName.trim();
        const trampolineEvent = isTrampoline ? competition.events?.find(event => event.name === eventName) : null;
        if (isTrampoline) {
          ageGroup = resolveTrampolineRegistration(competition, p)?.ageGroup || ageGroup;
        }
        
        // 如果原本报名的项目名里写了“集体混合”，把它统一规范化为“集体项目”
        if (eventName.includes('集体混合')) {
          eventName = eventName.replace('集体混合', '集体项目');
        }

        if (req.query.groupBy === 'school') {
          // ========================
          // 新增逻辑：完全按照参赛单位（学校）分组
          // ========================
          const key = schoolName;
          
          if (!groupsMap[key]) {
             groupsMap[key] = {
               event: undefined,
               schoolName: schoolName,
               displayName: key, // 用作手风琴的标题
               ageGroup: '',
               participants: []
             };
          }
          groupsMap[key].participants.push(p);

        } else {
          // ========================
          // 原有逻辑：按照比赛项目分组
          // ========================
          // 检查是否为集体项目 (根据名称或组别判断)
          const isCollective = groupEvents.has(eventName) || eventName.includes('集体') || ageGroup.includes('集体混合') || ageGroup.includes('混合集体') || eventName.includes('武术操');
          
          if (isCollective) {
             // 集体项目以“单位 + 项目”为基础；武术额外以队伍编号区分同单位的不同队。
             const teamSegment = splitWushuCollectiveTeams ? groupTeam : '';
             const key = `${schoolName}\u0000${teamSegment}\u0000${eventName}`;
             
             if (!groupsMap[key]) {
               groupsMap[key] = {
                 event: eventName,
                 schoolName: schoolName,
                 groupTeam: teamSegment,
                 isCollective: true,
                 displayName: [schoolName, teamSegment, eventName].filter(Boolean).join(' - '),
                 ageGroup: '',
                 participants: []
               };
             }
             groupsMap[key].participants.push(p);
          } else {
             // 2. 如果是普通个人项目，按“项目 + 年龄组别 + 性别”归类
             let genderStr = '';
             const gender = isTrampoline
               ? getScheduleGender({ eventName, eventConfig: trampolineEvent, participantGender: p.gender }) : p.gender;
             if (gender === 'male' || gender === '男') genderStr = '男子';
             if (gender === 'female' || gender === '女') genderStr = '女子';
             
             const isMixed = eventName.includes('男女混合') || ageGroup.includes('男女混合');
             
             if (!isMixed && genderStr && ageGroup && !ageGroup.includes('男') && !ageGroup.includes('女')) {
               ageGroup = `${genderStr}${ageGroup}`;
             }
             
             const key = ageGroup ? `${eventName} (${ageGroup})` : eventName;
          
             if (!groupsMap[key]) {
               groupsMap[key] = {
                 event: eventName,
                 ageGroup: ageGroup,
                 displayName: key,
                 participants: []
               };
             }
             groupsMap[key].participants.push(p);
          }
        }
      });
      
      const groups = Object.keys(groupsMap).map(key => ({
        event: groupsMap[key].event, 
        displayName: groupsMap[key].displayName || key,
        ageGroup: groupsMap[key].ageGroup,
        schoolName: groupsMap[key].schoolName,
        groupTeam: groupsMap[key].groupTeam || '',
        isCollective: groupsMap[key].isCollective === true,
        participants: groupsMap[key].participants
      }));

      // 如果是按单位分组，根据单位名称进行字母排序
      if (req.query.groupBy === 'school') {
        groups.sort((a, b) => a.displayName.localeCompare(b.displayName, 'zh-CN'));
      }

      return res.status(200).json({
        success: true,
        count: participants.length,
        groupCount: groups.length,
        grouped: true,
        pagination,
        total,
        uniqueParticipantTotal,
        unlinkedRegistrationTotal,
        data: groups
      });
    }

    res.status(200).json({
      success: true,
      count: participants.length,
      pagination,
      total,
      uniqueParticipantTotal,
      unlinkedRegistrationTotal,
      data: participants
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    获取单个参赛者
 * @route   GET /api/competitions/:competitionId/participants/:id
 * @access  Public
 */

exports.getParticipantPhoto = async (req, res, next) => {
  try {
    const participant = await Participant.findOne({ _id: req.params.id, competition: req.params.competitionId });
    if (!participant || !participant.photoFile) return res.status(404).json({ success: false, message: '\u7167\u7247\u4e0d\u5b58\u5728' });
    const photoPath = path.join(__dirname, '..', 'uploads', 'participant-photos', participant.photoFile);
    if (!fs.existsSync(photoPath)) return res.status(404).json({ success: false, message: '\u7167\u7247\u6587\u4ef6\u4e0d\u5b58\u5728' });
    return res.sendFile(photoPath);
  } catch (error) { return next(error); }
};

exports.exportParticipantsWithPhotos = async (req, res, next) => {
  try {
    const competition = await Competition.findById(req.params.competitionId).select('name');
    if (!competition) return res.status(404).json({ success: false, message: '\u672a\u627e\u5230\u8d5b\u4e8b' });
    const participants = await Participant.find({ competition: competition._id }).sort({ schoolName: 1, name: 1, registrationDate: 1 });
    const safeName = String(competition.name || 'competition').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
    // 相片多為已壓縮的 JPG；使用快速壓縮可大幅縮短大型匯出的等待時間，
    // 不會改動照片內容或 CSV 資料。
    const archive = archiver('zip', { zlib: { level: 1 } });
    res.attachment(safeName + '_registration_photos.zip');
    archive.on('error', next);
    archive.pipe(res);
    const quote = (value) => '"' + String(value ?? '').replace(/"/g, '""') + '"';
    const csvRows = [['\u5e8f\u53f7', '\u59d3\u540d', '\u6240\u5c5e\u5355\u4f4d', '\u6027\u522b', '\u5e74\u9f84\u7ec4\u522b', '\u53c2\u8d5b\u9879\u76ee', '\u9886\u961f', '\u6559\u7ec3', '\u62a5\u540d\u72b6\u6001', '\u7167\u7247\u6587\u4ef6']];
    let photoNumber = 0;
    const uniqueParticipants = new Set();
    // 同一选手可报名多个项目，系统可能为每条项目记录保存不同的照片文件名。
    // 导出照片按选手名册身分（姓名＋单位＋性别）去重，与页面显示的选手数一致。
    const photoEntryByParticipant = new Map();
    participants.forEach((participant, index) => {
      let photoEntry = '';
      const rosterKey = participantRosterKey(participant);
      uniqueParticipants.add(rosterKey);
      const existingPhotoEntry = photoEntryByParticipant.get(rosterKey) || '';
      const photoAlreadyExported = Boolean(existingPhotoEntry);
      if (participant.photoFile && !photoAlreadyExported) {
        const photoPath = path.join(__dirname, '..', 'uploads', 'participant-photos', participant.photoFile);
        if (fs.existsSync(photoPath)) {
          photoNumber += 1;
          const extension = path.extname(participant.photoFile) || '.jpg';
          const displayName = String(participant.name || participant.teamName || ('participant_' + (index + 1))).replace(/[\\/:*?"<>|]/g, '_');
          photoEntry = 'photos/' + String(photoNumber).padStart(3, '0') + '_' + displayName + extension;
          archive.file(photoPath, { name: photoEntry });
          photoEntryByParticipant.set(rosterKey, photoEntry);
        }
      }
      const photoStatus = photoEntry || existingPhotoEntry || (participant.photoFile ? '\u7167\u7247\u6587\u4ef6\u4e0d\u5b58\u5728' : '\u672a\u4e0a\u4f20');
      csvRows.push([index + 1, participant.name || participant.teamName || '', participant.schoolName || '', participant.gender || '', participant.ageGroup || participant.grade || '', participant.event || '', participant.teamLeader || '', participant.coach || '', participant.status || '', photoStatus]);
    });
    archive.append('\uFEFF' + csvRows.map((row) => row.map(quote).join(',')).join('\r\n'), { name: '\u62a5\u540d\u8d44\u6599\u6e05\u5355.csv' });
    archive.append('\u8d5b\u4e8b\uff1a' + competition.name + '\n\u62a5\u540d\u9879\u76ee\u8bb0\u5f55\uff1a' + participants.length + '\n\u53bb\u91cd\u540e\u53c2\u8d5b\u9009\u624b\uff1a' + uniqueParticipants.size + '\n\u5df2\u6253\u5305\u9009\u624b\u7167\u7247\uff1a' + photoNumber + '\n\u8bf4\u660e\uff1a\u62a5\u540d\u8d44\u6599\u6e05\u5355\u4fdd\u7559\u6bcf\u4e2a\u62a5\u540d\u9879\u76ee\uff0c\u7167\u7247\u6309\u9009\u624b\u8eab\u5206\uff08\u59d3\u540d\uff0b\u5355\u4f4d\uff0b\u6027\u522b\uff09\u4ec5\u5bfc\u51fa\u4e00\u4efd\u3002\n', { name: 'README.txt' });
    await archive.finalize();
  } catch (error) { return next(error); }
};

exports.getParticipant = async (req, res, next) => {
  try {
    const participant = await Participant.findById(req.params.id)
      .populate('user', 'name email profile')
      .populate('competition', 'name startDate endDate location')
      .populate('checkedInBy', 'name email')
      .populate('members.user', 'name email');

    if (!participant) {
      return res.status(404).json({
        success: false,
        message: `未找到ID为${req.params.id}的参赛者`
      });
    }

    res.status(200).json({
      success: true,
      data: participant
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    创建参赛者
 * @route   POST /api/competitions/:competitionId/participants
 * @access  Private
 */
// 先验证整批名单及共享随队人员，再保存；教练名额由实际证件去重人数计算。
exports.checkTrampolineRegistration = async (req, res, next) => {
  try {
    const competition = await Competition.findById(req.params.competitionId);
    if (!competition) return res.status(404).json({ success: false, message: '比赛不存在' });
    if (getCompetitionSportType(competition) !== SPORT_TYPES.TRAMPOLINE || !canUserAccessCompetitionType(req.user, competition)) return res.status(403).json({ success: false, message: '此入口仅适用于获授权的蹦床参赛单位' });
    if (competition.status !== 'registration') return res.status(400).json({ success: false, message: '该比赛当前不在报名阶段' });
    if (!Array.isArray(req.body.participants) || !req.body.participants.length) return res.status(400).json({ success: false, message: '请填写运动员资料' });
    const rows = req.body.participants.map(row => ({ ...row, isVirtualTeam: false }));
    for (const row of rows) {
      if (!row?.name || !row?.idCard) return res.status(400).json({ success: false, message: '请填写姓名和证件号码' });
      const error = validateRegistrationAgainstCompetition({ competition, body: row });
      if (error) return res.status(400).json({ success: false, message: `${row.name}：${error}` });
    }
    const duplicate = await checkTrampolineDuplicates(competition._id, rows);
    if (duplicate) return res.status(409).json({ success: false, message: duplicate });
    return res.status(200).json({ success: true });
  } catch (error) { next(error); }
};

exports.getTrampolineCoachQuota = async (req, res, next) => {
  try {
    const competition = await Competition.findById(req.params.competitionId);
    if (!competition) return res.status(404).json({ success: false, message: '比赛不存在' });
    if (getCompetitionSportType(competition) !== SPORT_TYPES.TRAMPOLINE || !canUserAccessCompetitionType(req.user, competition)) return res.status(403).json({ success: false, message: '此入口仅适用于获授权的蹦床参赛单位' });
    const rows = req.body.participants;
    if (!Array.isArray(rows) || !rows.length || rows.some(row => !normalizeTrampolineUnit(row?.schoolName))
      || new Set(rows.map(row => normalizeTrampolineUnit(row.schoolName))).size !== 1) return res.status(400).json({ success: false, message: '请提交同一单位的运动员名单' });
    const staff = normalizeTrampolineStaff(req.body.staff, rows);
    const data = await getTrampolineQuotaPreview(competition._id, rows.map(row => ({ ...row, status: 'pending', isVirtualTeam: false,
      additionalInfo: { trampolineStaff: staff }, coach: '', coachPhone: '' })));
    return res.status(200).json({ success: true, data });
  } catch (error) { res.status(400); next(error); }
};

exports.createTrampolineBatch = async (req, res, next) => {
  let documents = [];
  let saved = false;
  try {
    const competition = await Competition.findById(req.params.competitionId);
    if (!competition) return res.status(404).json({ success: false, message: '比赛不存在' });
    if (getCompetitionSportType(competition) !== SPORT_TYPES.TRAMPOLINE || !canUserAccessCompetitionType(req.user, competition)) {
      return res.status(403).json({ success: false, message: '此入口仅适用于获授权的蹦床参赛单位' });
    }
    if (competition.status !== 'registration') return res.status(400).json({ success: false, message: '该比赛当前不在报名阶段' });
    let rows, staff;
    try {
      rows = typeof req.body.participants === 'string' ? JSON.parse(req.body.participants) : req.body.participants;
      const input = typeof req.body.staff === 'string' ? JSON.parse(req.body.staff) : req.body.staff;
      staff = normalizeTrampolineStaff(input, rows);
    } catch (error) { return res.status(400).json({ success: false, message: error.message }); }
    rows = rows.map(row => ({ ...row, isVirtualTeam: false }));
    const units = new Set(rows.map(row => String(row.schoolName || '').trim()));
    if (units.size !== 1) return res.status(400).json({ success: false, message: '同一批名单须属于同一参赛单位，请分别报名' });
    const fields = ['name', 'idCard', 'schoolName', 'birthDate', 'gender', 'type', 'event', 'grade', 'ageGroup', 'groupTeam'];
    for (const [index, row] of rows.entries()) {
      const label = `第${index + 1}条报名（${row.name || '未填写姓名'}）`;
      if (!String(row.name || '').trim()) return res.status(400).json({ success: false, message: `${label}：请填写运动员姓名` });
      const error = validateRegistrationAgainstCompetition({ competition, body: row });
      if (error) return res.status(400).json({ success: false, message: `${label}：${error}` });
      const photo = row.photoIndex == null ? null : req.files?.[row.photoIndex];
      if (row.photoIndex != null && (!Number.isInteger(row.photoIndex) || !photo)) return res.status(400).json({ success: false, message: `${label}：运动员照片关联无效` });
      if (competition.participantRequirements?.requirePhoto === true && !photo) return res.status(400).json({ success: false, message: `${label}：请上传运动员照片` });
      if (photo && (!['image/jpeg', 'image/png', 'image/jpg'].includes(photo.mimetype) || photo.size > 10 * 1024 * 1024)) return res.status(400).json({ success: false, message: `${label}：运动员照片须为不超过10MB的JPG或PNG图片` });
      documents.push(new Participant({
        ...Object.fromEntries(fields.filter(key => row[key] !== undefined).map(key => [key, row[key]])),
        user: req.user.id, competition: competition._id, photoFile: photo?.filename,
        trampolineRegistrationKey: getTrampolineRegistrationKey(competition._id, row),
        teamLeader: staff.leader.name, leaderPhone: staff.leader.phone,
        coach: staff.coaches[0]?.name || '', coachPhone: staff.coaches[0]?.phone || '',
        additionalInfo: { eventDetail: '', trampolineStaff: staff }
      }));
    }
    try {
      await Promise.all(documents.map(async (document, index) => {
        try { await document.validate(); }
        catch (error) { throw new Error(`第${index + 1}条报名（${document.name}）：${error.message}`); }
      }));
    }
    catch (error) { return res.status(400).json({ success: false, message: error.message }); }
    const duplicate = await checkTrampolineDuplicates(competition._id, rows);
    if (duplicate) return res.status(409).json({ success: false, message: duplicate });
    await withTrampolineCoachQuota(competition, documents.map(document => document.toObject()), [], async () => {
      try {
        for (const document of documents) {
          document.athleteNumber = await resolveAthleteNumber(document.toObject(), req.user);
          await document.save();
        }
      } catch (error) {
        await Participant.deleteMany({ _id: { $in: documents.map(document => document._id) }, user: req.user.id });
        throw error;
      }
    });
    saved = true;
    return res.status(201).json({ success: true, data: documents });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
    if (isTrampolineDuplicateError(error)) return res.status(409).json({ success: false, message: '该运动员已报名同一项目，请勿重复报名' });
    next(error);
  }
  finally {
    if (!saved) for (const file of req.files || []) fs.unlink(file.path, () => {});
  }
};

exports.createParticipant = async (req, res, next) => {
  try {
    // Synthetic teams are created only by schedule generation, never by registration clients.
    req.body.isVirtualTeam = false;
    // 处理报名表文件上传（可选）
    if (req.file) {
      // 将文件路径保存到请求体中
      req.body.photoFile = req.file.filename;
    }

    // 处理 multipart/form-data 传来的 JSON 字符串字段
    if (req.body.additionalInfo && typeof req.body.additionalInfo === 'string') {
      try {
        req.body.additionalInfo = JSON.parse(req.body.additionalInfo);
      } catch (e) {
        console.error('解析 additionalInfo 失败:', e);
        req.body.additionalInfo = {};
      }
    }

    if (req.body.members) {
      if (typeof req.body.members === 'string') {
        try {
          // 如果是空字符串，设为空数组
          if (req.body.members.trim() === '') {
            req.body.members = [];
          } else {
            req.body.members = JSON.parse(req.body.members);
          }
        } catch (e) {
          console.error('解析 members 失败:', e);
          req.body.members = [];
        }
      }
    } else {
      // 如果未提供 members，默认为空数组
      req.body.members = [];
    }

    // 设置比赛ID
    req.body.competition = req.params.competitionId;
    // 设置用户ID
    req.body.user = req.user.id;

    // 检查比赛是否存在
    const competition = await Competition.findById(req.params.competitionId);

    if (!competition) {
      return res.status(404).json({
        success: false,
        message: `未找到ID为${req.params.competitionId}的比赛`
      });
    }

    if (!canUserAccessCompetitionType(req.user, competition)) {
      return res.status(403).json({ success: false, message: '该单位未获授权参与此赛事类型' });
    }

    // 管理员或主裁手动添加可暂不上传照片；参赛单位自主报名仍遵循比赛的照片要求。
    const isAdmin = req.user.roles && (req.user.roles.includes('admin') || req.user.roles.includes('chief_referee'));
    if (!isAdmin && getCompetitionSportType(competition) === SPORT_TYPES.TRAMPOLINE) req.body.isVirtualTeam = false;
    if (isAdmin && getCompetitionSportType(competition) === SPORT_TYPES.TRAMPOLINE) {
      const error = validateTrampolineRegistration(competition, req.body);
      if (error) return res.status(400).json({ success: false, message: error });
    }
    if (!isAdmin && !String(req.body.idCard || '').trim()) {
      return res.status(400).json({ success: false, message: '请填写证件号码' });
    }
    if (competition.participantRequirements?.requirePhoto === true && !req.body.photoFile && !isAdmin) {
      return res.status(400).json({ success: false, message: '\u8bf7\u4e0a\u4f20\u8fd0\u52a8\u5458\u7167\u7247' });
    }
    // 管理员和主裁可在截止后代报名；单位提交必须同时满足截止时间、项目、年龄组及性别限制。
    if (!isAdmin) {
      const registrationError = validateRegistrationAgainstCompetition({ competition, body: req.body });
      if (registrationError) return res.status(400).json({ success: false, message: registrationError });
      const pairError = getCompetitionSportType(competition) === SPORT_TYPES.DIVING ? validateDivingPairPayload(req.body) : null;
      if (getCompetitionSportType(competition) !== SPORT_TYPES.DIVING && req.body.additionalInfo?.divingPair) {
        return res.status(400).json({ success: false, message: '只有跳水比赛可以提交双人跳水配对资料' });
      }
      if (pairError) return res.status(400).json({ success: false, message: pairError });
      const pair = req.body.additionalInfo?.divingPair;
      if (pair) {
        const existingPairMembers = await Participant.find({ competition: competition._id, 'additionalInfo.divingPair.pairId': pair.pairId, isVirtualTeam: { $ne: true } }).select('name schoolName grade ageGroup gender event additionalInfo.divingPair');
        if (existingPairMembers.length > 1) return res.status(400).json({ success: false, message: '该双人跳水配对已满，不能重复报名' });
        if (existingPairMembers.length === 1) {
          const partner = existingPairMembers[0];
          const existingPair = partner.additionalInfo?.divingPair || {};
          const sameUnit = normalizeRuleValue(partner.schoolName) === normalizeRuleValue(req.body.schoolName);
          const sameGroup = normalizeRuleValue(partner.ageGroup || partner.grade) === normalizeRuleValue(req.body.ageGroup || req.body.grade);
          const sameEvent = normalizeRuleValue(partner.event) === normalizeRuleValue(req.body.event);
          const gendersMatch = /混合|混雙/.test(String(req.body.event || '')) ? partner.gender !== req.body.gender : partner.gender === req.body.gender;
          if (!sameUnit || !sameGroup || !sameEvent || !gendersMatch || existingPair.partnerName !== req.body.name || pair.partnerName !== partner.name) return res.status(400).json({ success: false, message: '双人跳水搭档资料不匹配；须为同单位、同组别、同项目且符合性别规则的双方互相配对' });
        }
      }
    }

    // 检查比赛状态
    if (!isAdmin && competition.status !== 'registration') {
      return res.status(400).json({
        success: false,
        message: '该比赛当前不在报名阶段'
      });
    }

    await new Participant(req.body).validate();
    // Preserve existing trampoline document-conflict validation before creating an identity.
    if (getCompetitionSportType(competition) === SPORT_TYPES.TRAMPOLINE) {
      const duplicate = await checkTrampolineDuplicates(competition._id, [req.body]);
      if (duplicate) return res.status(409).json({ success: false, message: duplicate });
    }
    try { req.body.athleteNumber = await resolveAthleteNumber(req.body, req.user, { allowOwnerSelection: true }); }
    catch (error) { return res.status(error.statusCode || 500).json({ success: false, message: error.message }); }

    if (!isAdmin) {
      const limitError = await validateWushuEventLimits(competition, req.body);
      if (limitError) return res.status(400).json({ success: false, message: limitError });
    }

    delete req.body.trampolineRegistrationKey;
    if (getCompetitionSportType(competition) === SPORT_TYPES.TRAMPOLINE) {
      const duplicate = await checkTrampolineDuplicates(competition._id, [req.body]);
      if (duplicate) return res.status(409).json({ success: false, message: duplicate });
      req.body.trampolineRegistrationKey = getTrampolineRegistrationKey(competition._id, req.body);
    }

    // 创建参赛者
    const participant = await withTrampolineCoachQuota(competition, [req.body], [], () => Participant.create(req.body));

    res.status(201).json({
      success: true,
      data: participant
    });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
    if (isTrampolineDuplicateError(error)) return res.status(409).json({ success: false, message: '该运动员已报名同一项目，请勿重复报名' });
    next(error);
  }
};

/**
 * @desc    更新参赛者
 * @route   PUT /api/competitions/:competitionId/participants/:id
 * @access  Private
 */
// 独立入口只更新项目资料；开关每次从数据库读取，不缓存。
exports.updateRegistrationContent = async (req, res, next) => {
  try {
    const fail = (code, message) => res.status(code).json({ success: false, message });
    const participant = await Participant.findById(req.params.id);
    if (!participant || String(participant.competition) !== req.params.competitionId) return fail(404, '未找到该比赛的报名记录');
    if (!req.user.roles?.includes('organization') || String(participant.user) !== req.user.id) return fail(403, '只能编辑本单位账号提交的报名');
    const competition = await Competition.findById(participant.competition);
    if (!competition) return fail(404, '比赛不存在');
    const sportType = getCompetitionSportType(competition);
    if (![SPORT_TYPES.WUSHU, SPORT_TYPES.TRAMPOLINE].includes(sportType) || !canUserAccessCompetitionType(req.user, competition)) return fail(403, '此功能仅适用于获授权的武术或蹦床赛事');
    const setting = await require('../models/SystemSetting').findOne({ key: 'wushu_registration_edit_enabled' });
    if (setting?.value !== true) return fail(403, '管理员尚未开启报名项目编辑功能');
    const deadline = new Date(competition.registrationDeadline).getTime();
    if (!competition.registrationDeadline || !Number.isFinite(deadline) || Date.now() >= deadline) return fail(400, '报名已截止或未设置有效截止时间');
    if (competition.status !== 'registration') return fail(400, '该比赛当前不在报名阶段');
    if (participant.isVirtualTeam || participant.isCheckedIn || ['checked', 'absent'].includes(participant.checkInStatus)) return fail(409, '该记录已进入比赛流程，请联系管理员');
    if (sportType === SPORT_TYPES.WUSHU && !participant.athleteNumber) return fail(409, '历史报名尚未关联参赛者编号，请联系管理员完成补号');
    if (sportType === SPORT_TYPES.WUSHU && req.body.athleteNumber !== participant.athleteNumber) return fail(409, '参赛者编号不匹配，请刷新后重试');
    if (sportType === SPORT_TYPES.WUSHU && participant.athleteNumber) {
      try { await resolveAthleteNumber({ ...participant.toObject(), user: participant.user }, req.user, { allowRegistrationSnapshot: true }); }
      catch (error) { return fail(error.statusCode || 500, error.message); }
    }
    const contactFields = ['teamLeader', 'leaderPhone', 'coach', 'coachPhone'];
    const optionalFields = ['schoolName', 'groupTeam', ...contactFields];
    const allowed = ['event', 'ageGroup', 'eventDetail', 'updatedAt', 'athleteNumber', ...optionalFields, ...(sportType === SPORT_TYPES.TRAMPOLINE ? ['trampolineCoaches'] : [])];
    if (!req.body || Object.keys(req.body).some(key => !allowed.includes(key))) return fail(400, '提交了不允许修改的字段');
    const required = allowed.filter(key => !optionalFields.includes(key) && key !== 'trampolineCoaches' && (sportType === SPORT_TYPES.WUSHU || key !== 'athleteNumber'));
    if (required.some(key => typeof req.body[key] !== 'string') || optionalFields.some(key => req.body[key] !== undefined && typeof req.body[key] !== 'string')) return fail(400, '请提交完整的项目资料及记录版本');
    if (new Date(req.body.updatedAt).getTime() !== new Date(participant.updatedAt).getTime()) return fail(409, '报名已被修改，请刷新后重试');
    const eventName = req.body.event.trim();
    const event = competition.events.find(item => item.name === eventName);
    if (!event) return fail(400, '所选比赛项目不属于本次比赛');
    const storedGroup = normalizeRuleValue(participant.ageGroup || participant.grade);
    const requestedGroup = req.body.ageGroup.trim();
    const assigned = sportType === SPORT_TYPES.TRAMPOLINE ? resolveTrampolineRegistration(competition, participant.toObject(), { event: eventName }) : null;
    const ageGroup = assigned?.ageGroup || requestedGroup;
    if (sportType === SPORT_TYPES.TRAMPOLINE
      ? ![storedGroup, ageGroup].includes(requestedGroup)
      : ageGroup !== storedGroup) return fail(400, '参赛单位不能修改组别，如需更正请联系管理员');
    if (competition.ageGroups?.length && !competition.ageGroups.some(group => normalizeRuleValue(group) === ageGroup)) return fail(400, '请选择本赛事的年龄组别');
    const schoolName = String(req.body.schoolName ?? participant.schoolName ?? '').trim();
    if (!schoolName) return fail(400, '请填写代表单位 / 学校');
    if (schoolName.length > 100) return fail(400, '代表单位 / 学校不能超过100个字符');
    const ruleError = validateRegistrationAgainstCompetition({ competition, body: { ...participant.toObject(), event: eventName, ageGroup, grade: ageGroup, schoolName } });
    if (ruleError) return fail(400, ruleError);
    const detail = req.body.eventDetail.trim();
    if (event.registrationDetail?.required && !detail) return fail(400, '请填写项目补充说明');
    if (detail.length > (event.registrationDetail?.maxLength || 100)) return fail(400, '项目补充说明超过长度限制');
    const groupTeam = event.isGroupEvent ? (req.body.groupTeam ?? (eventName === participant.event ? participant.groupTeam || '' : '')).trim() : '';
    const contacts = Object.fromEntries(contactFields.filter(key => req.body[key] !== undefined).map(key => [key, req.body[key].trim()]));
    if ((contacts.teamLeader?.length || 0) > 50 || (contacts.coach?.length || 0) > 50) return fail(400, '领队和教练姓名不能超过50个字符');
    if (groupTeam.length > 30) return fail(400, '队伍编号不能超过30个字符');
    const limitError = await validateWushuEventLimits(competition, { ...participant.toObject(), event: eventName }, participant._id);
    if (limitError) return fail(400, limitError);
    const trampolineData = { ...participant.toObject(), event: eventName };
    if (sportType === SPORT_TYPES.TRAMPOLINE) {
      const duplicate = await checkTrampolineDuplicates(competition._id, [trampolineData], participant._id);
      if (duplicate) return fail(409, duplicate);
    }
    // 项目去重只依据已确认的参赛者编号。
    if (sportType === SPORT_TYPES.WUSHU && eventName !== participant.event && await Participant.exists({
      _id: { $ne: participant._id }, competition: participant.competition,
      athleteNumber: participant.athleteNumber,
      event: eventName, status: { $ne: 'rejected' }, isVirtualTeam: { $ne: true }
    })) return fail(409, '该选手已报名目标项目');
    const Schedule = require('../models/Schedule');
    const Result = require('../models/Result');
    const [scheduled, result, virtualTeam] = await Promise.all([
      Schedule.exists({ competition: participant.competition, participants: participant._id }),
      Result.exists({ competition: participant.competition, participant: participant._id }),
      Participant.exists({ competition: participant.competition, isVirtualTeam: true, teamMembers: participant._id })
    ]);
    if (scheduled || result || virtualTeam) return fail(409, '报名已关联赛程、成绩或集体队伍，请联系管理员');
    let changes = { event: eventName, groupTeam, schoolName, ...contacts,
      ...(sportType === SPORT_TYPES.TRAMPOLINE ? { ageGroup, grade: ageGroup } : {}),
      ...(sportType === SPORT_TYPES.TRAMPOLINE ? { trampolineRegistrationKey: getTrampolineRegistrationKey(competition._id, trampolineData) } : {}),
      category: event.category || '', manualEventGroup: '', status: 'pending',
      additionalInfo: { ...participant.additionalInfo, eventDetail: detail, eventDetailLabel: event.registrationDetail?.label || '' },
      updatedAt: new Date(Math.max(Date.now(), new Date(participant.updatedAt).getTime() + 1)) };
    if (sportType === SPORT_TYPES.TRAMPOLINE) changes = syncTrampolineCoachContacts(participant.toObject(), {
      ...changes, ...(Object.hasOwn(req.body, 'trampolineCoaches') ? { trampolineCoaches: req.body.trampolineCoaches } : {})
    });
    const updated = await withTrampolineCoachQuota(competition, [{ ...participant.toObject(), ...changes }], [participant.toObject()], () => Participant.findOneAndUpdate(
      { _id: participant._id, user: req.user.id, competition: participant.competition,
        updatedAt: participant.updatedAt, status: participant.status, athleteNumber: participant.athleteNumber,
        isCheckedIn: { $ne: true }, checkInStatus: { $nin: ['checked', 'absent'] } },
      { $set: changes },
      { new: true, runValidators: true }
    ));
    if (!updated) return fail(409, '报名状态已变化，请刷新后重试');
    return res.status(200).json({ success: true, data: updated });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
    if (isTrampolineDuplicateError(error)) return res.status(409).json({ success: false, message: '该运动员已报名同一项目，请勿重复报名' });
    next(error);
  }
};

// 每次上传均作为独立材料保留，不覆盖已有文件；可选关联至某位运动员。
exports.uploadRegistrationDocuments = async (req, res, next) => {
  try {
    const competition = await Competition.findById(req.params.competitionId);
    if (!competition) return res.status(404).json({ success: false, message: '比赛不存在' });
    if (getCompetitionSportType(competition) !== SPORT_TYPES.TRAMPOLINE) return res.status(403).json({ success: false, message: '报名材料功能仅适用于蹦床赛事' });
    if (!canUserAccessCompetitionType(req.user, competition)) return res.status(403).json({ success: false, message: '该单位未获授权参与此赛事类型' });
    if (competition.status !== 'registration' && !await Participant.exists({ competition: competition._id, user: req.user.id })) {
      return res.status(400).json({ success: false, message: '该比赛当前不在报名阶段，且未找到本单位已提交的报名' });
    }
    const type = String(req.body.type || '').trim();
    if (!REGISTRATION_DOCUMENT_TYPES.includes(type)) return res.status(400).json({ success: false, message: '请选择正确的材料类别' });
    const files = req.files?.files || [];
    if (!files.length) return res.status(400).json({ success: false, message: '请选择至少一份材料' });
    let participant = null;
    if (req.body.participantId) {
      participant = await Participant.findOne({ _id: req.body.participantId, competition: competition._id, user: req.user.id });
      if (!participant) return res.status(400).json({ success: false, message: '所关联的报名记录不存在或不属于本单位' });
    }
    const attachments = files.map(file => ({ type, participant: participant?._id, filename: file.filename, originalName: file.originalname, mimetype: file.mimetype, size: file.size }));
    const document = await RegistrationDocument.findOneAndUpdate(
      { competition: competition._id, user: req.user.id },
      { $push: { attachments: { $each: attachments } } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    return res.status(200).json({ success: true, data: serializeRegistrationDocuments(document) });
  } catch (error) { next(error); }
};

exports.getRegistrationDocuments = async (req, res, next) => {
  try {
    const competition = await Competition.findById(req.params.competitionId);
    if (!competition) return res.status(404).json({ success: false, message: '比赛不存在' });
    if (getCompetitionSportType(competition) !== SPORT_TYPES.TRAMPOLINE) return res.status(403).json({ success: false, message: '报名材料功能仅适用于蹦床赛事' });
    if (!canUserAccessCompetitionType(req.user, competition)) return res.status(403).json({ success: false, message: '该单位未获授权参与此赛事类型' });
    const document = await RegistrationDocument.findOne({ competition: competition._id, user: req.user.id });
    return res.status(200).json({ success: true, data: serializeRegistrationDocuments(document) });
  } catch (error) { next(error); }
};

// 管理员查看蹦床赛事各参赛单位的材料提交情况；只返回提交状态，不开放代传或删除。
exports.getRegistrationDocumentOverview = async (req, res, next) => {
  try {
    const competition = await Competition.findById(req.params.competitionId);
    if (!competition) return res.status(404).json({ success: false, message: '比赛不存在' });
    if (getCompetitionSportType(competition) !== SPORT_TYPES.TRAMPOLINE) return res.status(403).json({ success: false, message: '报名材料功能仅适用于蹦床赛事' });

    const [documents, participants] = await Promise.all([
      RegistrationDocument.find({ competition: competition._id }).populate('user', 'name email profile.organization').lean(),
      Participant.find({ competition: competition._id, isVirtualTeam: { $ne: true } }).select('user name teamName schoolName').lean()
    ]);
    const documentsByUser = new Map(documents.map(document => [String(document.user?._id || document.user), serializeRegistrationDocuments(document)]));
    const participantsByUser = participants.reduce((groups, participant) => {
      const userId = String(participant.user || '');
      if (!userId) return groups;
      const group = groups.get(userId) || [];
      group.push(participant);
      groups.set(userId, group);
      return groups;
    }, new Map());
    const userIds = new Set([...participantsByUser.keys(), ...documentsByUser.keys()]);
    const units = [...userIds].map(userId => {
      const unitParticipants = participantsByUser.get(userId) || [];
      const document = documentsByUser.get(userId) || { attachments: [] };
      const athleteGroups = [...unitParticipants.reduce((groups, participant) => {
        const key = participant.name || participant.teamName || String(participant._id);
        const group = groups.get(key) || { name: participant.name || participant.teamName || '未命名选手', ids: [] };
        group.ids.push(String(participant._id));
        groups.set(key, group);
        return groups;
      }, new Map()).values()].map(group => ({
        ...group,
        submittedTypes: REGISTRATION_DOCUMENT_TYPES.filter(type => document.attachments.some(attachment => attachment.type === type && group.ids.includes(String(attachment.participant))))
      }));
      const profileOrganization = document.user?.profile?.organization;
      return {
        userId,
        organization: unitParticipants.find(participant => participant.schoolName)?.schoolName || profileOrganization || document.user?.name || document.user?.email || '未命名单位',
        athleteCount: athleteGroups.length,
        attachmentCount: document.attachments.length,
        attachments: document.attachments.map(attachment => ({
          _id: String(attachment._id), type: attachment.type, participant: attachment.participant,
          originalName: attachment.originalName, mimetype: attachment.mimetype, size: attachment.size,
          uploadedAt: attachment.uploadedAt
        })),
        athletes: athleteGroups
      };
    }).sort((a, b) => a.organization.localeCompare(b.organization, 'zh-CN'));
    return res.status(200).json({ success: true, data: units });
  } catch (error) { next(error); }
};

// 管理员按参赛单位下载全部报名材料，作为赛事资料留档。
exports.downloadRegistrationDocumentArchive = async (req, res, next) => {
  try {
    const competition = await Competition.findById(req.params.competitionId);
    if (!competition) return res.status(404).json({ success: false, message: '比赛不存在' });
    if (getCompetitionSportType(competition) !== SPORT_TYPES.TRAMPOLINE) return res.status(403).json({ success: false, message: '报名材料功能仅适用于蹦床赛事' });
    const document = await RegistrationDocument.findOne({ competition: competition._id, user: req.params.userId }).populate('user', 'name email profile.organization').lean();
    if (!document) return res.status(404).json({ success: false, message: '该单位尚未提交报名材料' });
    const attachments = serializeRegistrationDocuments(document).attachments || [];
    if (!attachments.length) return res.status(404).json({ success: false, message: '该单位尚未提交可归档的报名材料' });

    const participantIds = attachments.map(attachment => attachment.participant).filter(Boolean);
    const participants = participantIds.length ? await Participant.find({ _id: { $in: participantIds } }).select('name teamName').lean() : [];
    const participantNames = new Map(participants.map(participant => [String(participant._id), participant.name || participant.teamName || '未命名选手']));
    const labels = { riskNotice: '盖章版自愿参赛责任及风险告知书', insurance: '比赛当天保险', paperRegistrationForm: '纸质版报名表' };
    const safeName = value => String(value || '未命名').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
    const organization = document.user?.profile?.organization || document.user?.name || document.user?.email || '参赛单位';
    const archive = archiver('zip', { zlib: { level: 1 } });
    archive.on('error', next);
    res.attachment(`${safeName(competition.name)}_${safeName(organization)}_报名材料.zip`);
    archive.pipe(res);
    const manifest = ['材料类别,关联选手,原始文件名,上传时间'];
    const usedNames = new Set();
    attachments.forEach((attachment, index) => {
      const filePath = path.join(__dirname, '..', 'uploads', 'registration-documents', path.basename(attachment.filename || ''));
      const participantName = participantNames.get(String(attachment.participant)) || '未关联具体选手';
      manifest.push([labels[attachment.type] || attachment.type, participantName, attachment.originalName || attachment.filename, attachment.uploadedAt ? new Date(attachment.uploadedAt).toISOString() : ''].map(value => `"${String(value).replace(/"/g, '""')}"`).join(','));
      if (!fs.existsSync(filePath)) return;
      let archiveName = `${String(index + 1).padStart(2, '0')}_${safeName(attachment.originalName || attachment.filename)}`;
      while (usedNames.has(archiveName)) archiveName = `副本_${archiveName}`;
      usedNames.add(archiveName);
      archive.file(filePath, { name: archiveName });
    });
    archive.append('\ufeff' + manifest.join('\n'), { name: '材料清单.csv' });
    archive.finalize();
  } catch (error) { next(error); }
};

// 管理员在线查看或单独下载某一份报名材料。图片可在总览中直接预览，其他文件保持下载处理。
exports.viewRegistrationDocumentAttachmentAsAdmin = async (req, res, next) => {
  try {
    const competition = await Competition.findById(req.params.competitionId);
    if (!competition) return res.status(404).json({ success: false, message: '比赛不存在' });
    if (getCompetitionSportType(competition) !== SPORT_TYPES.TRAMPOLINE) return res.status(403).json({ success: false, message: '报名材料功能仅适用于蹦床赛事' });

    const document = await RegistrationDocument.findOne({ competition: competition._id, user: req.params.userId });
    if (!document) return res.status(404).json({ success: false, message: '未找到该单位的报名材料' });
    const attachmentId = String(req.params.attachmentId || '');
    const legacyType = attachmentId.replace(/^legacy-/, '');
    const attachment = attachmentId.startsWith('legacy-') && REGISTRATION_DOCUMENT_TYPES.includes(legacyType)
      ? document[legacyType]
      : document.attachments.id(attachmentId);
    if (!attachment?.filename) return res.status(404).json({ success: false, message: '未找到该材料' });

    const filePath = path.join(__dirname, '..', 'uploads', 'registration-documents', path.basename(attachment.filename || ''));
    if (!fs.existsSync(filePath)) return res.status(404).json({ success: false, message: '服务器上的材料文件不存在' });

    const safeName = String(attachment.originalName || attachment.filename || '报名材料').replace(/[\r\n"]/g, '_');
    res.setHeader('Content-Type', attachment.mimetype || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(safeName)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(filePath);
  } catch (error) { next(error); }
};

// 管理员可在核验后把已有材料关联（或改关联）到同一参赛单位的指定选手，不必删除重传。
exports.assignRegistrationDocumentAttachmentAsAdmin = async (req, res, next) => {
  try {
    const competition = await Competition.findById(req.params.competitionId);
    if (!competition) return res.status(404).json({ success: false, message: '比赛不存在' });
    if (getCompetitionSportType(competition) !== SPORT_TYPES.TRAMPOLINE) return res.status(403).json({ success: false, message: '报名材料功能仅适用于蹦床赛事' });

    const participantId = String(req.body.participantId || '').trim();
    if (!participantId) return res.status(400).json({ success: false, message: '请选择要关联的选手' });
    const participant = await Participant.findOne({ _id: participantId, competition: competition._id, user: req.params.userId, isVirtualTeam: { $ne: true } }).select('_id name teamName');
    if (!participant) return res.status(400).json({ success: false, message: '所选选手不属于该单位或本次比赛' });

    const document = await RegistrationDocument.findOne({ competition: competition._id, user: req.params.userId });
    if (!document) return res.status(404).json({ success: false, message: '未找到该单位的报名材料' });
    const attachmentId = String(req.params.attachmentId || '');
    const legacyType = attachmentId.replace(/^legacy-/, '');
    let attachment = document.attachments.id(attachmentId);
    if (attachmentId.startsWith('legacy-') && REGISTRATION_DOCUMENT_TYPES.includes(legacyType) && document[legacyType]?.filename) {
      const legacyAttachment = document[legacyType];
      document.attachments.push({
        type: legacyType, participant: participant._id, filename: legacyAttachment.filename,
        originalName: legacyAttachment.originalName, mimetype: legacyAttachment.mimetype,
        size: legacyAttachment.size, uploadedAt: document.updatedAt || new Date()
      });
      document.set(legacyType, undefined);
      attachment = document.attachments[document.attachments.length - 1];
    }
    if (!attachment) return res.status(404).json({ success: false, message: '未找到该材料' });

    attachment.participant = participant._id;
    await document.save();
    return res.status(200).json({ success: true, message: `材料已关联到${participant.name || participant.teamName || '该选手'}`, data: {
      oldAttachmentId: attachmentId, attachmentId: String(attachment._id), participantId: String(participant._id)
    } });
  } catch (error) { next(error); }
};

// 管理员删除某参赛单位在本赛事留下的全部材料及服务器原文件。
exports.deleteRegistrationDocumentArchive = async (req, res, next) => {
  try {
    const competition = await Competition.findById(req.params.competitionId);
    if (!competition) return res.status(404).json({ success: false, message: '比赛不存在' });
    if (getCompetitionSportType(competition) !== SPORT_TYPES.TRAMPOLINE) return res.status(403).json({ success: false, message: '报名材料功能仅适用于蹦床赛事' });
    const document = await RegistrationDocument.findOne({ competition: competition._id, user: req.params.userId });
    if (!document) return res.status(404).json({ success: false, message: '未找到该单位的报名材料' });
    const filenames = [
      ...REGISTRATION_DOCUMENT_TYPES.map(type => document[type]?.filename),
      ...(document.attachments || []).map(attachment => attachment.filename)
    ].filter(Boolean);
    await document.deleteOne();
    filenames.forEach(removeStoredRegistrationDocument);
    return res.status(200).json({ success: true, message: '该单位全部报名材料已删除' });
  } catch (error) { next(error); }
};

// 管理员删除某单位内一名选手的一份材料，不影响同单位的其他留档。
exports.deleteRegistrationDocumentAttachmentAsAdmin = async (req, res, next) => {
  try {
    const competition = await Competition.findById(req.params.competitionId);
    if (!competition) return res.status(404).json({ success: false, message: '比赛不存在' });
    if (getCompetitionSportType(competition) !== SPORT_TYPES.TRAMPOLINE) return res.status(403).json({ success: false, message: '报名材料功能仅适用于蹦床赛事' });
    const document = await RegistrationDocument.findOne({ competition: competition._id, user: req.params.userId });
    if (!document) return res.status(404).json({ success: false, message: '未找到该单位的报名材料' });
    const attachmentId = String(req.params.attachmentId || '');
    const legacyType = attachmentId.replace(/^legacy-/, '');
    if (attachmentId.startsWith('legacy-') && REGISTRATION_DOCUMENT_TYPES.includes(legacyType) && document[legacyType]?.filename) {
      const filename = document[legacyType].filename;
      document.set(legacyType, undefined);
      await document.save();
      removeStoredRegistrationDocument(filename);
      return res.status(200).json({ success: true, message: '历史材料已删除' });
    }
    const attachment = document.attachments.id(attachmentId);
    if (!attachment) return res.status(404).json({ success: false, message: '未找到该材料' });
    const filename = attachment.filename;
    attachment.deleteOne();
    await document.save();
    removeStoredRegistrationDocument(filename);
    return res.status(200).json({ success: true, message: '选手材料已删除' });
  } catch (error) { next(error); }
};

exports.deleteRegistrationDocument = async (req, res, next) => {
  try {
    const competition = await Competition.findById(req.params.competitionId);
    if (!competition) return res.status(404).json({ success: false, message: '比赛不存在' });
    if (getCompetitionSportType(competition) !== SPORT_TYPES.TRAMPOLINE) return res.status(403).json({ success: false, message: '报名材料功能仅适用于蹦床赛事' });
    const document = await RegistrationDocument.findOne({ competition: competition._id, user: req.user.id });
    if (!document) return res.status(404).json({ success: false, message: '未找到单位报名材料' });
    const legacyType = String(req.params.attachmentId || '').replace(/^legacy-/, '');
    if (String(req.params.attachmentId).startsWith('legacy-') && REGISTRATION_DOCUMENT_TYPES.includes(legacyType) && document[legacyType]?.filename) {
      const filename = document[legacyType].filename;
      document.set(legacyType, undefined);
      await document.save();
      removeStoredRegistrationDocument(filename);
      return res.status(200).json({ success: true, data: serializeRegistrationDocuments(document) });
    }
    const attachment = document.attachments.id(req.params.attachmentId);
    if (!attachment) return res.status(404).json({ success: false, message: '未找到该材料' });
    const filename = attachment.filename;
    attachment.deleteOne();
    await document.save();
    removeStoredRegistrationDocument(filename);
    return res.status(200).json({ success: true, data: serializeRegistrationDocuments(document) });
  } catch (error) { next(error); }
};

// 整个单位更名先锁定原名和新名，再按最终名单核验，不逐名搬移。
exports.renameTrampolineUnit = async (req, res, next) => {
  try {
    const { oldSchoolName, newSchoolName } = req.body;
    if ([oldSchoolName, newSchoolName].some(value => typeof value !== 'string' || !value.trim() || value.trim().length > 100)) {
      return res.status(400).json({ success: false, message: '请填写原单位和新单位名称，名称最多100字' });
    }
    const competition = await Competition.findById(req.params.competitionId);
    if (!competition) return res.status(404).json({ success: false, message: '比赛不存在' });
    if (getCompetitionSportType(competition) !== SPORT_TYPES.TRAMPOLINE) return res.status(403).json({ success: false, message: '整单位更名仅适用于蹦床赛事' });
    const isPrivileged = req.user.roles?.some(role => ['admin', 'chief_referee'].includes(role));
    if (!isPrivileged && (!req.user.roles?.includes('organization') || !canUserAccessCompetitionType(req.user, competition))) {
      return res.status(403).json({ success: false, message: '此功能仅适用于获授权的蹦床单位账号' });
    }
    const source = normalizeTrampolineUnit(oldSchoolName), target = normalizeTrampolineUnit(newSchoolName);
    const data = await withTrampolineUnitLocks(competition._id, [source, target], async () => {
      const fail = (code, message) => { const error = new Error(message); error.statusCode = code; throw error; };
      const existing = await Participant.find({ competition: competition._id }).lean();
      const sourceRows = existing.filter(row => normalizeTrampolineUnit(row.schoolName) === source);
      const rows = isPrivileged ? sourceRows : sourceRows.filter(row => String(row.user) === req.user.id);
      if (!rows.length) fail(404, '未找到原单位可更名的报名，请刷新后重试');
      if (!isPrivileged) {
        const setting = await require('../models/SystemSetting').findOne({ key: 'wushu_registration_edit_enabled' });
        if (setting?.value !== true) fail(403, '管理员尚未开启报名项目编辑功能');
        const deadline = new Date(competition.registrationDeadline).getTime();
        if (!competition.registrationDeadline || !Number.isFinite(deadline) || Date.now() >= deadline) fail(400, '报名已截止或未设置有效截止时间');
        if (competition.status !== 'registration') fail(400, '该比赛当前不在报名阶段');
        const entered = rows.find(row => row.isVirtualTeam || row.isCheckedIn || ['checked', 'absent'].includes(row.checkInStatus));
        if (entered) fail(409, `${entered.name}的报名已进入比赛流程，请联系管理员统一更名`);
        const ids = rows.map(row => row._id);
        const [scheduled, result, virtualTeam] = await Promise.all([
          require('../models/Schedule').findOne({ competition: competition._id, participants: { $in: ids } }).select('participants'),
          require('../models/Result').findOne({ competition: competition._id, participant: { $in: ids } }).select('participant'),
          Participant.findOne({ competition: competition._id, isVirtualTeam: true, teamMembers: { $in: ids } }).select('teamMembers')
        ]);
        if (scheduled || result || virtualTeam) {
          const linked = new Set([...(scheduled?.participants || []), ...(result ? [result.participant] : []), ...(virtualTeam?.teamMembers || [])].map(String));
          const row = rows.find(item => linked.has(String(item._id)));
          fail(409, `${row.name}的报名已关联${scheduled ? '赛程' : result ? '成绩' : '集体队伍'}，请联系管理员统一更名`);
        }
        if (source !== target) {
          const remaining = getTrampolineUnitQuota(sourceRows, [], ids);
          if (remaining.error) fail(409, `更名后原单位名额不符合要求：${remaining.error}；请联系管理员统一更名`);
        }
      }
      if (source !== target && existing.some(row => normalizeTrampolineUnit(row.schoolName) === target)) {
        const error = new Error('新名称已存在对应的参赛单位，请核对名称；统一更名不能合并两个单位'); error.statusCode = 409; throw error;
      }
      const nextRows = isPrivileged ? rows : rows.map(row => ({ ...row, status: 'pending' }));
      const quota = getTrampolineUnitQuota(source === target ? sourceRows : [], nextRows, rows.map(row => row._id));
      if (quota.error) { const error = new Error(quota.error); error.statusCode = 409; throw error; }
      const name = newSchoolName.trim();
      const updatedAt = new Date(Math.max(Date.now(), ...rows.map(row => new Date(row.updatedAt || 0).getTime() + 1)));
      await Participant.updateMany({ competition: competition._id, _id: { $in: rows.map(row => row._id) }, ...(!isPrivileged ? { user: req.user.id } : {}) }, [{ $set: {
        schoolName: { $literal: name }, updatedAt: { $literal: updatedAt },
        ...(!isPrivileged ? { status: 'pending' } : {}),
        // 保留自定义队名与队员姓名，仅同步由单位名称生成的队名。
        teamName: { $cond: [{ $eq: ['$teamName', '$schoolName'] }, { $literal: name }, '$teamName'] },
        name: { $cond: [{ $and: [{ $eq: ['$isVirtualTeam', true] }, { $eq: ['$name', '$schoolName'] }] }, { $literal: name }, '$name'] }
      } }]);
      return { schoolName: name, registrationCount: rows.filter(row => !row.isVirtualTeam).length, athleteCount: quota.athleteCount, coachCount: quota.coachCount };
    });
    return res.status(200).json({ success: true, data, message: `单位已统一更名为“${data.schoolName}”，已更新${data.registrationCount}条报名${isPrivileged ? '' : '，请等待重新审核'}` });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
    next(error);
  }
};

exports.updateParticipant = async (req, res, next) => {
  try {
    let participant = await Participant.findById(req.params.id);

    if (!participant) {
      return res.status(404).json({
        success: false,
        message: `未找到ID为${req.params.id}的参赛者`
      });
    }

    const isPrivileged = req.user.roles?.includes('admin') || req.user.roles?.includes('chief_referee');
    const isOrganization = req.user.roles?.includes('organization');
    // 武术、蹦床单位报名统一走可开关的专用接口，避免旧接口绕过限制。
    if (isOrganization && !isPrivileged) {
      const competition = await Competition.findById(participant.competition);
      if ([SPORT_TYPES.WUSHU, SPORT_TYPES.TRAMPOLINE].includes(getCompetitionSportType(competition))) {
        return res.status(403).json({ success: false, message: '请使用我的报名中的项目编辑功能' });
      }
    }
    // 参赛单位只能编辑自己提交、且尚未审核的报名。
    if (
      participant.user?.toString() !== req.user.id &&
      !isPrivileged
    ) {
      return res.status(403).json({
        success: false,
        message: '没有权限更新此参赛信息'
      });
    }
    if (isOrganization && !isPrivileged && participant.status !== 'pending') {
      return res.status(400).json({ success: false, message: '报名审核后不能自行修改，请联系赛事管理员处理' });
    }

    // 管理员也必须遵守蹦床项目、性别与出生日期规则，校验先于身份绑定等写操作。
    if (isPrivileged && !participant.isVirtualTeam) {
      const competition = await Competition.findById(participant.competition);
      if (getCompetitionSportType(competition) === SPORT_TYPES.TRAMPOLINE) {
        const data = { ...participant.toObject(), ...req.body };
        const resolved = resolveTrampolineRegistration(competition, participant.toObject(), req.body);
        const registrationError = validateTrampolineRegistration(competition, { ...data, ...resolved });
        if (registrationError) return res.status(400).json({ success: false, message: registrationError });
        const groupingChanged = ['event', 'ageGroup', 'grade', 'gender', 'schoolName', 'groupTeam', 'manualEventGroup']
          .some(field => String(({ ...req.body, ...resolved })[field] ?? participant[field] ?? '') !== String(participant[field] ?? ''));
        if (groupingChanged) {
          const [scheduled, scored, inTeam] = await Promise.all([
            require('../models/Schedule').exists({ competition: participant.competition, participants: participant._id }),
            require('../models/Result').exists({ competition: participant.competition, participant: participant._id }),
            Participant.exists({ competition: participant.competition, isVirtualTeam: true, teamMembers: participant._id })
          ]);
          if (scheduled || scored || inTeam) return res.status(409).json({ success: false, message: '报名已关联赛程、成绩或集体队伍，请先调整相关赛程后再修改项目组别' });
        }
        Object.assign(req.body, resolved);
      }
    }

    // 身份关联只能由管理员明确选择；单位修改不能更换编号。
    if (Object.hasOwn(req.body, 'athleteNumber')) {
      if (!isPrivileged && req.body.athleteNumber !== participant.athleteNumber) return res.status(403).json({ success: false, message: '不能更换参赛者编号' });
      if (isPrivileged && req.body.athleteNumber !== participant.athleteNumber) {
        if (new Date(req.body.updatedAt).getTime() !== new Date(participant.updatedAt).getTime()) return res.status(409).json({ success: false, message: '报名已变化，请刷新后重新关联' });
        try { req.body.athleteNumber = await resolveAthleteNumber({ ...participant.toObject(), ...req.body, competition: participant.competition, user: participant.user }, req.user, { allowRegistrationSnapshot: true }); }
        catch (error) { return res.status(error.statusCode || 500).json({ success: false, message: error.message }); }
      }
    }
    if (participant.athleteNumber && !Object.hasOwn(req.body, 'athleteNumber') &&
        ['name', 'gender', 'birthDate', 'idCard'].some(key => Object.hasOwn(req.body, key))) {
      try { await resolveAthleteNumber({ ...participant.toObject(), ...req.body, competition: participant.competition, user: participant.user }, req.user, { allowRegistrationSnapshot: true }); }
      catch (error) { return res.status(error.statusCode || 500).json({ success: false, message: error.message }); }
    }
    if (participant.athleteNumber && req.body.athleteNumber === participant.athleteNumber) {
      try { await resolveAthleteNumber({ ...participant.toObject(), ...req.body, competition: participant.competition, user: participant.user }, req.user, { allowRegistrationSnapshot: true }); }
      catch (error) { return res.status(error.statusCode || 500).json({ success: false, message: error.message }); }
    }
    delete req.body.athleteRequestKey;

    // 管理员编辑时可选择上传／替换照片；未选择则保留原照片。
    if (req.file) req.body.photoFile = req.file.filename;

    // 不允许更改比赛和用户ID
    delete req.body.competition;
    delete req.body.user;
    delete req.body.trampolineRegistrationKey;
    if (isPrivileged) {
      const competition = await Competition.findById(participant.competition);
      if (getCompetitionSportType(competition) === SPORT_TYPES.TRAMPOLINE && !participant.isVirtualTeam) {
        const data = { ...participant.toObject(), ...req.body };
        const identityError = getTrampolineBirthDateError(data);
        if (identityError) return res.status(400).json({ success: false, message: identityError });
        const duplicate = await checkTrampolineDuplicates(competition._id, [data], participant._id);
        if (duplicate) return res.status(409).json({ success: false, message: duplicate });
        req.body.trampolineRegistrationKey = getTrampolineRegistrationKey(competition._id, data);
      }
    }

    // 所有角色的检录变更均走专用接口，以同步清分、排名和实时通知。
    for (const key of ['checkInStatus', 'isCheckedIn', 'checkedInAt', 'checkedInBy', 'absentAt', 'absentBy']) delete req.body[key];

    // 参赛单位不能借由通用更新接口修改审核、检录、测试或双人配对状态。
    if (!isPrivileged) {
      delete req.body.status;
      delete req.body.checkInStatus;
      delete req.body.isTest;
      delete req.body.additionalInfo;
      const allowedFields = new Set(['name', 'teamName', 'groupTeam', 'members', 'schoolName', 'event', 'manualEventGroup', 'grade', 'ageGroup', 'gender', 'idCard', 'birthDate', 'teamLeader', 'leaderPhone', 'coach', 'coachPhone', 'remark', 'photoFile']);
      Object.keys(req.body).forEach((key) => {
        if (!allowedFields.has(key)) delete req.body[key];
      });

      const competition = await Competition.findById(participant.competition);
      const registrationError = validateRegistrationAgainstCompetition({ competition, body: { ...participant.toObject(), ...req.body } });
      if (registrationError) return res.status(400).json({ success: false, message: registrationError });

      const pairingFields = ['schoolName', 'event', 'grade', 'ageGroup', 'gender'];
      const pairingChanged = pairingFields.some((field) => req.body[field] !== undefined && String(req.body[field]) !== String(participant[field] || ''));
      const pairId = participant.additionalInfo?.divingPair?.pairId;
      if (pairingChanged && pairId) {
        await Participant.updateMany(
          { competition: participant.competition, 'additionalInfo.divingPair.pairId': pairId, isVirtualTeam: { $ne: true } },
          { $unset: { 'additionalInfo.divingPair': '' }, $set: { updatedAt: new Date() } }
        );
      }
    }

    req.body.updatedAt = new Date(Math.max(Date.now(), new Date(participant.updatedAt).getTime() + 1));
    const quotaCompetition = await Competition.findById(participant.competition);
    if (getCompetitionSportType(quotaCompetition) === SPORT_TYPES.TRAMPOLINE) {
      const contacts = syncTrampolineCoachContacts(participant.toObject(), req.body);
      delete req.body.trampolineCoaches;
      Object.assign(req.body, contacts);
    }
    participant = await withTrampolineCoachQuota(quotaCompetition, [{ ...participant.toObject(), ...req.body }], [participant.toObject()], () => Participant.findOneAndUpdate({ _id: req.params.id, updatedAt: participant.updatedAt }, req.body, {
      new: true,
      runValidators: true
    }));
    if (!participant) return res.status(409).json({ success: false, message: '报名已变化，请刷新后重试' });

    res.status(200).json({
      success: true,
      data: participant
    });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
    if (isTrampolineDuplicateError(error)) return res.status(409).json({ success: false, message: '该运动员已报名同一项目，请勿重复报名' });
    next(error);
  }
};

/**
 * @desc    删除参赛者
 * @route   DELETE /api/competitions/:competitionId/participants/:id
 * @access  Private
 */
exports.deleteParticipant = async (req, res, next) => {
  try {
    const participant = await Participant.findById(req.params.id);

    if (!participant) {
      return res.status(404).json({
        success: false,
        message: `未找到ID为${req.params.id}的参赛者`
      });
    }

    // 确保用户是参赛者本人或管理员/主裁判
    if (
      participant.user?.toString() !== req.user.id &&
      !req.user.roles?.includes('admin') &&
      !req.user.roles?.includes('chief_referee')
    ) {
      return res.status(403).json({
        success: false,
        message: `没有权限删除此参赛信息 (当前角色: ${req.user.roles?.join(', ')})`
      });
    }

    const competition = await Competition.findById(participant.competition);
    if (getCompetitionSportType(competition) === SPORT_TYPES.TRAMPOLINE) {
      const deleted = await withTrampolineCoachQuota(competition, [], [participant.toObject()], () => Participant.findOneAndDelete({ _id: participant._id, updatedAt: participant.updatedAt }));
      if (!deleted) return res.status(409).json({ success: false, message: '报名已变化，请刷新后重试' });
    } else { await participant.deleteOne(); }

    res.status(200).json({
      success: true,
      data: {}
    });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
    next(error);
  }
};

/**
 * @desc    审核通过参赛者
 * @route   PUT /api/competitions/:competitionId/participants/:id/approve
 * @access  Private/Admin/Organizer
 */
exports.approveParticipant = async (req, res, next) => {
  try {
    const participant = await Participant.findById(req.params.id);

    if (!participant) {
      return res.status(404).json({
        success: false,
        message: `未找到ID为${req.params.id}的参赛者`
      });
    }

    participant.status = 'approved';
    await participant.save();

    res.status(200).json({
      success: true,
      data: participant
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    更新参赛者检录状态
 * @route   PUT /api/competitions/:competitionId/participants/:id/check-in
 * @access  Private/Admin/ChiefReferee/CheckinClerk
 */
exports.updateParticipantCheckInStatus = async (req, res, next) => {
  const lockedKeys = [];
  try {
    const { competitionId, id } = req.params;
    const { status, scheduleId } = req.body;

    if (!['not_checked', 'checked', 'absent'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: '检录状态无效'
      });
    }

    const participant = await Participant.findOne({
      _id: id,
      competition: competitionId
    }).populate('teamMembers', '_id');

    if (!participant) {
      return res.status(404).json({
        success: false,
        message: `未找到ID为${id}的参赛者`
      });
    }

    const targetIds = participant.isVirtualTeam
      ? (participant.teamMembers || []).map(member => member._id || member)
      : [participant._id];
    if (targetIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: '该集体项目队伍下没有可检录的真实参赛者'
      });
    }

    const Schedule = require('../models/Schedule');
    const Result = require('../models/Result');
    const parentTeams = await Participant.find({ competition: competitionId, isVirtualTeam: true,
      teamMembers: { $in: targetIds } }).select('_id');
    const affectedIds = [...new Set([participant._id, ...targetIds, ...parentTeams.map(team => team._id)].map(String))];
    const schedules = await Schedule.find({ competition: competitionId,
      ...(scheduleId ? { _id: scheduleId } : {}), participants: { $in: affectedIds } }).select('_id participants name');
    if (scheduleId && !schedules.length) return res.status(400).json({ success: false, message: '参赛对象不属于当前比赛赛程' });
    const keys = [...new Set(schedules.flatMap(schedule => [
      `strength_${schedule._id}`,
      ...affectedIds.flatMap(pid => [`${schedule._id}_${pid}`, `diving_${schedule._id}_${pid}`])
    ]))].sort();
    for (const key of keys) { await acquireLock(key); lockedKeys.push(key); }
    // 等待在途录分结束后再改变检录状态并清除成绩。
    const previous = await Participant.findById(id).populate('teamMembers', 'isCheckedIn checkInStatus');
    const clearScores = status !== 'checked' || getEffectiveCheckInStatus(previous) !== 'checked';
    if (clearScores && schedules.length) {
      await Result.deleteMany({ competition: competitionId, schedule: { $in: schedules.map(schedule => schedule._id) },
        participant: { $in: affectedIds } });
    }

    const now = new Date();
    const updateData = status === 'checked'
      ? {
          isCheckedIn: true,
          checkInStatus: 'checked',
          checkedInAt: now,
          checkedInBy: req.user.id,
          absentAt: null,
          absentBy: null,
          updatedAt: now
        }
      : status === 'absent'
        ? {
            isCheckedIn: false,
            checkInStatus: 'absent',
            absentAt: now,
            absentBy: req.user.id,
            updatedAt: now
          }
        : {
            isCheckedIn: false,
            checkInStatus: 'not_checked',
            checkedInAt: null,
            checkedInBy: null,
            absentAt: null,
            absentBy: null,
            updatedAt: now
          };

    await Participant.updateMany(
      {
        _id: { $in: targetIds },
        competition: competitionId,
        isVirtualTeam: { $ne: true }
      },
      { $set: updateData }
    );

    const updatedTargets = await Participant.find({
      _id: { $in: targetIds }
    }).populate('checkedInBy', 'name email');

    for (const schedule of schedules) {
      if (clearScores && isStrengthSchedule(schedule)) await recalculateStrengthResults(competitionId, String(schedule._id), req.user.id);
      broadcastScoreEvent(competitionId, String(schedule._id), 'check-in-updated', {
        clearedParticipantIds: clearScores ? affectedIds : [],
        participantId: String(participant._id),
        status,
        updates: updatedTargets.map((target) => ({
          _id: String(target._id),
          isCheckedIn: target.isCheckedIn,
          checkInStatus: target.checkInStatus,
          checkedInAt: target.checkedInAt,
          absentAt: target.absentAt
        }))
      });
    }

    res.status(200).json({
      success: true,
      message:
        status === 'checked'
          ? '已标记为已检录'
          : status === 'absent'
            ? '已标记为缺席'
            : '已恢复为未检录',
      data: participant.isVirtualTeam ? updatedTargets : updatedTargets[0]
    });
  } catch (error) {
    next(error);
  } finally {
    lockedKeys.reverse().forEach(releaseLock);
  }
};

/**
 * @desc    批量通过指定比赛的所有待审核参赛者 (一键通过)
 * @route   PUT /api/competitions/:competitionId/participants/approve-all
 * @access  Private/Admin/Organizer
 */
exports.bulkApproveParticipants = async (req, res, next) => {
  try {
    const competitionId = req.params.competitionId;

    if (!competitionId) {
      return res.status(400).json({
        success: false,
        message: '未提供比赛ID'
      });
    }

    // 执行更新操作，只更新状态为 pending 的参赛者
    const result = await Participant.updateMany(
      { competition: competitionId, status: 'pending' },
      { $set: { status: 'approved' } }
    );

    res.status(200).json({
      success: true,
      message: `成功通过了 ${result.modifiedCount} 名参赛者`,
      modifiedCount: result.modifiedCount
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    拒绝参赛者
 * @route   PUT /api/competitions/:competitionId/participants/:id/reject
 * @access  Private/Admin/Organizer
 */
exports.rejectParticipant = async (req, res, next) => {
  try {
    const participant = await Participant.findById(req.params.id);

    if (!participant) {
      return res.status(404).json({
        success: false,
        message: `未找到ID为${req.params.id}的参赛者`
      });
    }

    participant.status = 'rejected';
    await participant.save();

    res.status(200).json({
      success: true,
      data: participant
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    获取当前用户的所有参赛记录
 * @route   GET /api/competitions/:competitionId/participants/me
 * @access  Private
 */
exports.getMyParticipations = async (req, res, next) => {
  try {
    let query = { user: req.user.id };
    
    // 如果URL中包含competitionId，则按比赛ID过滤
    if (req.params.competitionId && req.params.competitionId !== 'all') {
      query.competition = req.params.competitionId;
    }

    const participants = await Participant.find(query)
      .populate('competition', 'name type sportType startDate endDate location status registrationDeadline')
      .sort({ registrationDate: -1 });

    res.status(200).json({
      success: true,
      count: participants.length,
      data: participants
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    批量导入参赛者
 * @route   POST /api/competitions/:competitionId/participants/import
 * @access  Private/Organizer
 */
exports.importParticipants = async (req, res, next) => {
  try {
    const { participants } = req.body;
    const competitionId = req.params.competitionId;

    if (!participants || !Array.isArray(participants)) {
      return res.status(400).json({
        success: false,
        message: '请提供有效的参赛者数据'
      });
    }

    const competition = await Competition.findById(competitionId).select('_id sportType type events ageGroups');
    if (!competition) return res.status(404).json({ success: false, message: '比赛不存在' });

    const createdParticipants = [];
    const errorDetails = [];
    const importedDetails = [];
    const importedKeys = new Set();
    const normalize = (value) => String(value || '').trim().replace(/\s+/g, '').toLowerCase();
    const duplicateKey = (participant) => {
      if (getCompetitionSportType(competition) === SPORT_TYPES.TRAMPOLINE) return getTrampolineRegistrationKey(competition._id, participant);
      if (participant.athleteNumber) return `athlete:${participant.athleteNumber}:${normalize(participant.event)}`;
      const idCard = normalize(participant.idCard);
      if (idCard) return getCompetitionSportType(competition) === SPORT_TYPES.TRAMPOLINE ? `id:${idCard}:${normalize(participant.event)}` : `id:${idCard}`;
      return `person:${[participant.name, participant.schoolName || participant.teamName, participant.gender, participant.ageGroup || participant.grade, participant.event].map(normalize).join('|')}`;
    };
    const readableError = (error) => {
      if (isTrampolineDuplicateError(error)) return '该运动员已报名同一项目，请勿重复报名';
      if (error?.name === 'ValidationError') return Object.values(error.errors || {}).map((item) => item.message).filter(Boolean).join('；') || '资料格式不正确';
      if (error?.code === 11000) return '报名编号重复，请重新导入';
      return error?.message || '导入失败';
    };

    for (let i = 0; i < participants.length; i++) {
      const source = participants[i] || {};
      const row = Number(source.excelRow) || i + 2;
      const name = String(source.name || '').trim();
      const event = String(source.event || '').trim();
      try {
        const { excelRow, ...sourceData } = source;
        const participantData = {
          ...sourceData,
          isVirtualTeam: false,
          competition: competitionId,
          user: req.user.id,
          members: Array.isArray(sourceData.members) ? sourceData.members : []
        };
        delete participantData.trampolineRegistrationKey;
        await new Participant(participantData).validate();
        if (!participantData.isVirtualTeam) participantData.athleteNumber = await resolveAthleteNumber(participantData, req.user);
        if (getCompetitionSportType(competition) === SPORT_TYPES.TRAMPOLINE) participantData.isVirtualTeam = false;
        const key = duplicateKey(participantData);
        if (getCompetitionSportType(competition) === SPORT_TYPES.TRAMPOLINE) {
          const error = validateTrampolineRegistration(competition, participantData);
          if (error) throw new Error(error);
          const duplicate = await checkTrampolineDuplicates(competition._id, [participantData]);
          if (duplicate) throw new Error(duplicate);
          participantData.trampolineRegistrationKey = getTrampolineRegistrationKey(competition._id, participantData);
        }
        if (importedKeys.has(key)) throw new Error('与本次 Excel 中已成功导入的报名重复');
        const existingQuery = participantData.athleteNumber
          ? { competition: competitionId, athleteNumber: participantData.athleteNumber, event: participantData.event }
          : participantData.idCard && getCompetitionSportType(competition) !== SPORT_TYPES.TRAMPOLINE
          ? { competition: competitionId, idCard: participantData.idCard }
          : { competition: competitionId, name: participantData.name, schoolName: participantData.schoolName, gender: participantData.gender, ageGroup: participantData.ageGroup || participantData.grade, event: participantData.event };
        if (getCompetitionSportType(competition) !== SPORT_TYPES.TRAMPOLINE && await Participant.exists(existingQuery)) throw new Error('该报名已成功导入，不能重复导入');
        const participant = await withTrampolineCoachQuota(competition, [participantData], [], () => Participant.create(participantData));
        createdParticipants.push(participant);
        importedKeys.add(key);
        importedDetails.push({ row, participant });
      } catch (error) {
        errorDetails.push({
          row,
          name: name || '未填写姓名',
          event: event || '未填写项目',
          reason: readableError(error)
        });
      }
    }

    res.status(201).json({
      success: true,
      data: {
        imported: createdParticipants.length,
        failed: errorDetails.length,
        errors: errorDetails.length,
        participants: createdParticipants,
        importedDetails,
        errorDetails
      }
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    下载参赛者报名表
 * @route   GET /api/competitions/:competitionId/participants/:id/download-form
 * @access  Private/Admin/Organizer
 */
exports.downloadRegistrationForm = async (req, res, next) => {
  try {
    const participant = await Participant.findById(req.params.id);

    if (!participant) {
      return res.status(404).json({
        success: false,
        message: `未找到ID为${req.params.id}的参赛者`
      });
    }

    // 检查是否有报名表文件
    if (!participant.registrationFormFile) {
      return res.status(404).json({
        success: false,
        message: '该参赛者未上传报名表'
      });
    }

    // 检查权限 (管理员、主裁判或本人)
    if (
      participant.user?.toString() !== req.user.id &&
      !req.user.roles?.includes('admin') &&
      !req.user.roles?.includes('chief_referee')
    ) {
      return res.status(403).json({
        success: false,
        message: '没有权限下载此文件'
      });
    }

    const path = require('path');
    const fs = require('fs');
    
    // 构建文件路径
    const filePath = path.join(__dirname, '..', 'uploads', 'registration-forms', participant.registrationFormFile);
    
    // 检查文件是否存在
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({
        success: false,
        message: '文件在服务器上不存在'
      });
    }
    
    // 获取文件扩展名
    const fileExtension = path.extname(participant.registrationFormFile);
    const fileName = `${participant.name}_报名表${fileExtension}`;
    
    // 下载文件
    res.download(filePath, fileName);
    
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    导出参赛者数据
 * @route   GET /api/competitions/:competitionId/participants/export
 * @access  Private/Organizer
 */
exports.exportParticipants = async (req, res, next) => {
  try {
    const competitionId = req.params.competitionId;
    
    const participants = await Participant.find({ competition: competitionId })
      .populate('user', 'name email')
      .populate('competition', 'name')
      .sort({ registrationDate: -1 });

    const exportData = participants.map(participant => ({
      姓名: participant.name,
      身份证号: participant.idCard,
      电话: participant.phone,
      邮箱: participant.email,
      性别: participant.gender,
      年龄: participant.age,
      团队名称: participant.teamName,
      参赛项目: participant.event,
      状态: participant.status,
      注册时间: participant.registrationDate
    }));

    res.status(200).json({
      success: true,
      data: exportData
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    按单位格式导出参赛者数据 (给 Excel 使用)
 * @route   GET /api/competitions/:competitionId/participants/export-school
 * @access  Private/Organizer
 */
exports.exportParticipantsBySchool = async (req, res, next) => {
  try {
    const competitionId = req.params.competitionId;
    
    // 获取比赛信息，因为需要知道是否是集体项目
    const competition = await Competition.findById(competitionId);
    
    // 获取该比赛下所有的参赛者，排除被拒绝的
    const participants = await Participant.find({ 
      competition: competitionId,
      status: { $ne: 'rejected' }
    });

    const schoolGroups = {};

    participants.forEach(p => {
      const schoolName = p.schoolName || '未知单位';
      
      if (!schoolGroups[schoolName]) {
        schoolGroups[schoolName] = {
          schoolName: schoolName,
          leader: p.teamLeader || '',
          leaderPhone: p.leaderPhone || '',
          coach: p.coach || '',
          coachPhone: p.coachPhone || '',
          maleNames: new Set(),
          femaleNames: new Set(),
          collectiveEvents: new Set()
        };
      }
      
      // 更新领队教练信息（如果当前记录有的话）
      if (p.teamLeader && !schoolGroups[schoolName].leader) schoolGroups[schoolName].leader = p.teamLeader;
      if (p.leaderPhone && !schoolGroups[schoolName].leaderPhone) schoolGroups[schoolName].leaderPhone = p.leaderPhone;
      if (p.coach && !schoolGroups[schoolName].coach) schoolGroups[schoolName].coach = p.coach;
      if (p.coachPhone && !schoolGroups[schoolName].coachPhone) schoolGroups[schoolName].coachPhone = p.coachPhone;

      // 区分个人和集体项目
      const eventName = p.event || '';
      const ageGroup = p.ageGroup || p.grade || '';
      const isCollective = competition?.events?.some(event => event.name === eventName && event.isGroupEvent) || eventName.includes('集体') || ageGroup.includes('混合集体');
      
      if (isCollective) {
        // 如果是集体项目，记录队伍名称
        const teamName = p.groupTeam || p.teamName || p.name || '未知队伍';
        schoolGroups[schoolName].collectiveEvents.add(`${eventName}(${teamName})`);
      } else {
        // 个人项目，按性别分类姓名
        const name = p.name || '未知姓名';
        if (p.gender === 'male' || p.gender === '男') {
          schoolGroups[schoolName].maleNames.add(name);
        } else if (p.gender === 'female' || p.gender === '女') {
          schoolGroups[schoolName].femaleNames.add(name);
        } else {
          // 如果没填性别，暂时放进男子里
          schoolGroups[schoolName].maleNames.add(name);
        }
      }
    });

    // 格式化为数组，供前端转 Excel
    const exportData = Object.values(schoolGroups).map(group => ({
      '报名单位': group.schoolName,
      '领队信息': group.leader ? `${group.leader} (${group.leaderPhone})` : '无',
      '教练信息': group.coach ? `${group.coach} (${group.coachPhone})` : '无',
      '男子选手': Array.from(group.maleNames).join(' '),
      '女子选手': Array.from(group.femaleNames).join(' '),
      '集体项目': Array.from(group.collectiveEvents).join('; ')
    }));
    
    // 按单位名称排序
    exportData.sort((a, b) => a['报名单位'].localeCompare(b['报名单位'], 'zh-CN'));

    res.status(200).json({
      success: true,
      data: exportData
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    批量删除指定比赛的参赛者 (一键清空)
 * @route   DELETE /api/competitions/:competitionId/participants
 * @access  Private/Admin/Organizer
 */
exports.bulkDeleteParticipants = async (req, res, next) => {
  try {
    const competitionId = req.params.competitionId;

    if (!competitionId) {
      return res.status(400).json({
        success: false,
        message: '未提供比赛ID'
      });
    }

    // 执行删除操作
    const result = await Participant.deleteMany({ competition: competitionId });

    res.status(200).json({
      success: true,
      message: `成功清空 ${result.deletedCount} 名参赛者`,
      deletedCount: result.deletedCount
    });
  } catch (error) {
    next(error);
  }
};

const getDivingPlanRule = (participant) => {
  const group = ['U12', 'U10', 'U8', 'U7'].find((key) => String(participant.ageGroup || participant.grade || '').includes(key)) || '';
  return { maxDives: 20 };
};

const isLandDiving = (participant) => /陆上|陸上/.test(String(participant?.event || ''));
const isStrengthEvent = (participant) => /素质力量/.test(String(participant?.event || ''));

const normalizeDivingPlan = (plan, participant) => {
  const rule = getDivingPlanRule(participant);
  if (!plan || !Array.isArray(plan.dives) || !plan.dives.length || plan.dives.length > rule.maxDives) throw new Error(`请至少填写 1 个动作，最多 ${rule.maxDives} 个`);
  return {
    takeoffOrHeight: String(plan.takeoffOrHeight || '').trim().slice(0, 100),
    dives: plan.dives.map((dive, index) => {
      const actionCode = String(dive?.actionCode || '').normalize('NFKC').trim().toUpperCase().replace(/\s+/g, '');
      if (!actionCode) throw new Error(`第 ${index + 1} 个动作不能为空`);
      const difficulty = isStrengthEvent(participant) ? undefined : (isLandDiving(participant) && (dive?.difficulty === '' || dive?.difficulty == null) ? 1 : (dive?.difficulty === '' || dive?.difficulty == null ? undefined : Number(dive.difficulty)));
      if (difficulty !== undefined && (!Number.isFinite(difficulty) || difficulty <= 0 || difficulty > 10)) throw new Error(`第 ${index + 1} 轮难度系数无效`);
      return { actionCode, ...(difficulty === undefined ? {} : { difficulty }) };
    })
  };
};

exports.saveDivingPlan = async (req, res, next) => {
  try {
    const participant = await Participant.findOne({ _id: req.params.id, competition: req.params.competitionId, isVirtualTeam: { $ne: true } });
    if (!participant) return res.status(404).json({ success: false, message: '未找到该报名记录' });
    if (!/跳水|跳板|跳台|陆上|陸上|冰棍|倒下|素质/.test(String(participant.event || ''))) return res.status(400).json({ success: false, message: '仅跳水项目可以补录动作表' });
    if (participant.user?.toString() !== req.user.id && !req.user.roles?.some((role) => ['admin', 'chief_referee'].includes(role))) return res.status(403).json({ success: false, message: '没有权限补录该报名的动作表' });

    let divingPlan;
    try { divingPlan = normalizeDivingPlan(req.body, participant); } catch (error) { return res.status(400).json({ success: false, message: error.message }); }
    const pairId = participant.additionalInfo?.divingPair?.pairId;
    let syncedCount = 0;
    if (pairId) {
      const pairMembers = await Participant.find({ competition: participant.competition, 'additionalInfo.divingPair.pairId': pairId, isVirtualTeam: { $ne: true } }).select('_id name additionalInfo.divingPair');
      const reciprocal = pairMembers.length === 2 && pairMembers.every((member) => pairMembers.some((other) => other._id.toString() !== member._id.toString() && member.additionalInfo?.divingPair?.partnerName === other.name));
      if (!reciprocal) return res.status(400).json({ success: false, message: '双人跳水配对资料不完整，暂不能保存共用动作表' });
      const result = await Participant.updateMany({ _id: { $in: pairMembers.map((member) => member._id) } }, { $set: { 'additionalInfo.divingPlan': divingPlan, updatedAt: new Date() } });
      syncedCount = result.modifiedCount || 0;
    } else {
      participant.additionalInfo = { ...(participant.additionalInfo || {}), divingPlan };
      await participant.save();
    }
    res.status(200).json({ success: true, message: pairId ? '双人共用动作表已保存并同步到两位搭档' : '动作表已保存', data: participant, syncedCount });  } catch (error) {
    next(error);
  }
};

exports.saveTrampolinePlan = async (req, res, next) => {
  try {
    const participant = await Participant.findOne({ _id: req.params.id, competition: req.params.competitionId, isVirtualTeam: { $ne: true } });
    if (!participant) return res.status(404).json({ success: false, message: '未找到该报名记录' });
    const competition = await Competition.findById(participant.competition).select('sportType type');
    if (!competition || getCompetitionSportType(competition) !== SPORT_TYPES.TRAMPOLINE) return res.status(400).json({ success: false, message: '仅蹦床项目可以补录动作表' });
    if (!isLargeTrampolineEvent(participant)) return res.status(400).json({ success: false, message: '仅大网项目需要补录蹦床动作表，小网及蹦床操无需填写' });

    const roles = req.user.roles || [];
    const canManageAll = roles.some((role) => ['admin', 'chief_referee', 'referee'].includes(role));
    const isTrampolineOrganization = roles.includes('organization') && Array.isArray(req.user.sportTypes) && req.user.sportTypes.includes(SPORT_TYPES.TRAMPOLINE);
    if (!canManageAll && (!isTrampolineOrganization || participant.user?.toString() !== req.user.id)) return res.status(403).json({ success: false, message: '没有权限补录该蹦床动作表' });

    let trampolinePlan;
    try { trampolinePlan = normalizeTrampolinePlan(req.body); } catch (error) { return res.status(400).json({ success: false, message: error.message }); }
    participant.additionalInfo = { ...(participant.additionalInfo || {}), trampolinePlan };
    await participant.save();
    return res.status(200).json({ success: true, message: `蹦床动作表已保存，预计难度总分 ${trampolinePlan.totalDifficulty.toFixed(2)}`, data: participant });
  } catch (error) {
    return next(error);
  }
};
