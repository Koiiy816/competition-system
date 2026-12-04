const express = require('express');
const router = express.Router({ mergeParams: true });
const { check } = require('express-validator');
const resultController = require('../controllers/resultController');
const { protect: auth, authorize } = require('../middlewares/authMiddleware');
const Competition = require('../models/Competition');
const { canUserAccessCompetitionType } = require('../utils/competitionType');

// 配置了项目的裁判只能访问该项目的评分接口；未配置的旧账号保持兼容。
router.use(auth, async (req, res, next) => {
  try {
    if (!req.params.competitionId || !req.user.roles?.some(role => ['referee', 'chief_referee'].includes(role))) return next();
    const competition = await Competition.findById(req.params.competitionId).select('sportType type');
    if (competition && !canUserAccessCompetitionType(req.user, competition)) return res.status(403).json({ success: false, message: '该账号没有此运动项目的裁判权限' });
    next();
  } catch (error) { next(error); }
});

// @route   GET api/competitions/:competitionId/results
// @desc    获取比赛的所有成绩
// @access  私有/管理员、主裁或裁判
router.get(
  '/',
  [auth, authorize('admin', 'chief_referee', 'referee')],
  resultController.getResults
);

// @route   GET api/competitions/:competitionId/results/public
// @desc    获取比赛的公开成绩
// @access  私有/所有角色均可
router.get(
  '/public',
  [auth, authorize('admin', 'organization', 'chief_referee', 'referee', 'spectator')],
  resultController.getResults
);

// @route   GET api/competitions/:competitionId/results/stream
// @desc    当前场次的评分人员接收实时成绩与检录通知
router.get(
  '/stream',
  [auth, authorize('admin', 'chief_referee', 'referee')],
  resultController.openScoreStream
);

// @route   GET api/competitions/:competitionId/results/export
// @desc    导出成绩
// @access  私有/管理员、主裁
router.get(
  '/export',
  [auth, authorize('admin', 'chief_referee')],
  resultController.exportResults
);


// @route   GET api/competitions/:competitionId/results/:id
// @desc    获取单条成绩详情
// @access  私有/管理员、主裁或裁判
router.get(
  '/:id',
  [auth, authorize('admin', 'chief_referee', 'referee')],
  resultController.getResult
);

// @route   POST api/competitions/:competitionId/results
// @desc    创建成绩
// @access  私有/管理员、主裁或裁判
router.post(
  '/',
  [
    auth,
    authorize('admin', 'chief_referee', 'referee'),
    [
      check('schedule', '赛程ID是必填项').not().isEmpty(),
      check('participant', '参赛者ID是必填项').not().isEmpty(),
      check('score', '分数是必填项').not().isEmpty(),
    ]
  ],
  resultController.createResult
);


// @route   POST api/competitions/:competitionId/results/submit-diving
// @desc    Submit diving scores by action
router.post(
  '/submit-diving',
  [
    auth,
    authorize('admin', 'chief_referee', 'referee'),
    [
      check('scheduleId', 'Schedule ID is required').not().isEmpty(),
      check('participantId', 'Participant ID is required').not().isEmpty(),
      check('dives', 'Diving scores are required').isArray()
    ]
  ],
  resultController.submitDivingScore
);

router.post('/submit-strength', [auth, authorize('admin', 'chief_referee'), [
  check('scheduleId', '赛程ID是必填项').not().isEmpty(),
  check('participantId', '参赛者ID是必填项').not().isEmpty(),
  check('events', '素质力量成绩是必填项').isArray()
]], resultController.submitStrengthScore);

// @route   POST api/competitions/:competitionId/results/reset-diving-publication
// @desc    Reset a round-based diving schedule's public confirmation progress; admin only
router.post(
  '/reset-diving-publication',
  [auth, authorize('admin'), [check('scheduleId', '赛程ID是必填项').not().isEmpty()]],
  resultController.resetDivingPublication
);

// @route   POST api/competitions/:competitionId/results/reset-schedule-results
// @desc    Clear all test results for one schedule; admin only
router.post(
  '/reset-schedule-results',
  [auth, authorize('admin'), [check('scheduleId', '赛程ID是必填项').not().isEmpty()]],
  resultController.resetScheduleResults
);
router.post('/reset-trampoline-combined-run-results', auth, authorize('admin'), resultController.resetTrampolineCombinedRunResults);

// @route   POST api/competitions/:competitionId/results/publish-diving-round
// @desc    Chief referee confirms a completed diving round for public scoreboard display
router.post(
  '/publish-diving-round',
  [auth, authorize('admin', 'chief_referee')],
  resultController.publishDivingRound
);

// @route   POST api/competitions/:competitionId/results/submit
// @desc    提交成绩
// @access  私有/管理员、主裁或裁判
router.post(
  '/submit',
  [
    auth,
    authorize('admin', 'chief_referee', 'referee'),
    [
      check('scheduleId', '赛程ID是必填项').not().isEmpty(),
      check('participantId', '参赛者ID是必填项').not().isEmpty(),
      check('scores', '分数是必填项').not().isEmpty(),
    ]
  ],
  resultController.submitScore
);

// @route   PUT api/competitions/:competitionId/results/:id
// @desc    更新成绩
// @access  私有/管理员、主裁或裁判
router.put(
  '/:id',
  [
    auth,
    authorize('admin', 'chief_referee', 'referee'),
    [
      check('score', '分数是必填项').optional().not().isEmpty(),
    ]
  ],
  resultController.updateResult
);

// @route   DELETE api/competitions/:competitionId/results/:id
// @desc    删除成绩
// @access  私有/管理员、主裁
router.delete(
  '/:id',
  [auth, authorize('admin', 'chief_referee')],
  resultController.deleteResult
);

// @route   POST api/competitions/:competitionId/results/:id/dispute
// @desc    对成绩提出异议
// @access  私有/参赛单位
router.post(
  '/:id/dispute',
  [auth, authorize('admin', 'chief_referee', 'organization')],
  resultController.disputeResult
);

// @route   POST api/competitions/:competitionId/results/import
// @desc    导入成绩
// @access  私有/管理员、主裁
router.post(
  '/import',
  [auth, authorize('admin', 'chief_referee')],
  resultController.importResults
);

module.exports = router;
