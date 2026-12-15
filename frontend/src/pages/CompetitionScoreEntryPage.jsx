import React, { useState, useEffect } from 'react';
import { clearCheckInResults } from '../utils/checkInStatus';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Box, Typography, Button, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, Paper, Container, CircularProgress, Alert, Chip,
  TextField, InputAdornment
} from '@mui/material';
import PrintIcon from '@mui/icons-material/Print';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import DownloadIcon from '@mui/icons-material/Download';
import * as XLSX from 'xlsx';
import competitionService from '../services/competitionService';
import scheduleService from '../services/scheduleService';
import resultService from '../services/resultService';
import { sortScoreNavigation, scorePagePath } from '../utils/combinedRunSort';
import { trampolineGenderGroup, usesMixedGenderLargeRanking } from '../utils/trampolineResultGrouping';
import { useAuth } from '../contexts/AuthContext';
import PrintPreviewModal from '../components/PrintPreviewModal';
import { calculateDivingDiveScore } from '../utils/divingScoring';
import { getScheduleDisplayName, getTrampolineScoringOptions, calculateTrampolineScore, getTrampolineJudgeIndex, hasLegacyLargeScore, hasLegacyRoutineScore } from '../utils/trampolineRegistration';
import { getTrampolineRoutineD } from '../utils/trampolinePlan';
import { getWushuFloorAwardLevel, isWushuFloorAwardCompetition } from '../utils/awardRules';
import { isTrampolineCompetition } from '../utils/competitionType';

const normalizeCheckInStatus = (participant) => {
  if (!participant) return 'not_checked';
  if (['not_checked', 'checked', 'absent'].includes(participant.checkInStatus)) {
    return participant.checkInStatus;
  }
  return participant.isCheckedIn ? 'checked' : 'not_checked';
};

const getParticipantCheckInStatus = (participant) => {
  if (!participant?.isVirtualTeam) {
    return normalizeCheckInStatus(participant);
  }

  const teamMembers = participant.teamMembers || [];
  if (teamMembers.length === 0) return normalizeCheckInStatus(participant);

  const statuses = teamMembers.map(normalizeCheckInStatus);
  if (statuses.every(status => status === 'checked')) return 'checked';
  if (statuses.every(status => status === 'absent')) return 'absent';
  if (statuses.every(status => status === 'not_checked')) return 'not_checked';
  return 'mixed';
};

const getCheckInStatusMeta = (status) => {
  switch (status) {
    case 'checked':
      return { label: '已检录', color: 'success' };
    case 'absent':
      return { label: '缺席/弃权', color: 'error' };
    case 'mixed':
      return { label: '状态不一致', color: 'warning' };
    default:
      return { label: '未检录', color: 'warning' };
  }
};

const getUndoCheckInLabel = (status) => status === 'absent' ? '撤销缺席' : '撤销检录';

const isParticipantAbsent = (participant, result) => (
  getParticipantCheckInStatus(participant) === 'absent' || !!result?.details?.isAbsent
);

const getResultScore = (result) => (
  typeof result?.finalScore === 'number'
    ? result.finalScore
    : (typeof result?.score === 'number' ? result.score : 0)
);

const isStrengthSchedule = (schedule) => /素质力量|素質力量/.test(String(schedule?.name || ''));
const isLandNetOrBoardSchedule = (schedule, participant) => /陆上[网板]|陸上[網板]/.test(`${schedule?.name || ''} ${participant?.event || ''}`);

const getParticipantDivingPlan = (participant) => {
  if (participant?.additionalInfo?.divingPlan) return participant.additionalInfo.divingPlan;
  return (participant?.teamMembers || []).find((member) => member.additionalInfo?.divingPlan)?.additionalInfo?.divingPlan || null;
};

const sameDivingPlan = (left, right) => JSON.stringify((left?.dives || []).map((dive) => ({
  actionCode: String(dive?.actionCode || '').trim().toUpperCase(),
  difficulty: Number(dive?.difficulty)
}))) === JSON.stringify((right?.dives || []).map((dive) => ({
  actionCode: String(dive?.actionCode || '').trim().toUpperCase(),
  difficulty: Number(dive?.difficulty)
})));

const hasUsableDivingPlan = (participant, format) => {
  if (format !== 'synchronized') return Boolean(getParticipantDivingPlan(participant)?.dives?.length);
  const members = participant?.teamMembers || [];
  const [first, second] = members.map((member) => member.additionalInfo?.divingPlan);
  return members.length === 2 && Boolean(first?.dives?.length) && Boolean(second?.dives?.length) && sameDivingPlan(first, second);
};

const getParticipantDivingProgram = (participant) => {
  const plan = getParticipantDivingPlan(participant);
  if (plan && Array.isArray(plan.dives) && plan.dives.length) {
    return plan.dives.map((dive) => ({
      actionCode: dive?.actionCode || '',
      actionName: dive?.actionName || dive?.posture || dive?.actionCode || '',
      difficulty: dive?.difficulty === '' || dive?.difficulty == null ? (/陆上|陸上/.test(String(participant?.event || '')) ? 1 : dive?.difficulty) : dive.difficulty,
      source: 'participant-plan'
    }));
  }
  return [];
};

const getStrengthEvents = (participant, schedule) => {
  const configured = Array.isArray(schedule?.divingProgram) && schedule.divingProgram.length
    ? schedule.divingProgram
    : getParticipantDivingProgram(participant);
  return configured.map((action, index) => ({
    actionCode: action.actionCode || '', actionName: String(action.actionName || action.actionCode || `小项${index + 1}`)
      .replace(/提膝跳\s*10\s*次/g, '提膝跳')
      .replace(/引体控\s*40\s*秒/g, '引体控'),
    order: index + 1,
    direction: /立定跳远|立定跳遠|提膝跳|引体控|引體控/.test(String(action.actionName || action.actionCode || '')) ? 'desc' : 'asc'
  }));
};

const strengthUnit = (actionName) => {
  const name = String(actionName);
  if (/立定跳远|立定跳遠/.test(name)) return '米';
  if (/提膝跳/.test(name)) return '次';
  return '秒';
};

const strengthRankingBasis = (actionName) => {
  const name = String(actionName);
  if (/立定跳远|立定跳遠/.test(name)) return '距离';
  if (/提膝跳/.test(name)) return '完成次数';
  if (/引体控|引體控/.test(name)) return '坚持时间';
  return '完成用时';
};

const formatScheduleTime = (schedule) => {
  if (schedule?.scheduleDate) {
    const [year, month, day] = schedule.scheduleDate.split('-');
    const dateText = `${year}/${Number(month)}/${Number(day)}`;
    const timeText = [schedule.timeSlot, schedule.exactTime].filter(Boolean).join(' ');
    return timeText ? `${dateText} | ${timeText}` : dateText;
  }

  return schedule?.startTime ? new Date(schedule.startTime).toLocaleDateString() : '';
};

export const ScoreRow = ({ participant, initialResult, scheduleStatus, makeupParticipantId, canEdit, onSave, onCheckIn, canCheckIn, isCheckInUpdating, index, displayNameContent, isChiefOrAdmin, allowedIndex, judgeCount, currentRank, isDuplicateScore, checkInStatus, hideParticipantName, scoringType, routineLabel, showIdentity = true, identityRowSpan = 1, combinedScore, cardLayout = false }) => {
  const scoringEnabled = checkInStatus === 'checked';
  const hasLegacyRoutine = scoringType === 'routine' && hasLegacyRoutineScore(initialResult);
  const [scores, setScores] = useState(Array(Math.max(5, judgeCount)).fill(''));
  const [deduction, setDeduction] = useState('');
  const [finalScore, setFinalScore] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [isAbsent, setIsAbsent] = useState(false);

  useEffect(() => {
    if (!scoringEnabled) {
      setScores(Array(Math.max(5, judgeCount)).fill(''));
      setDeduction('');
      setFinalScore(0);
      setIsDirty(false);
      setIsAbsent(checkInStatus === 'absent');
      return;
    }
    if (initialResult) {
      const savedScores = hasLegacyRoutine || (scoringType && initialResult.details?.scoringType !== scoringType) ? [] : initialResult.details?.scores || initialResult.scores || [];
      const newScores = savedScores.map(score => score ?? '');
      while (newScores.length < Math.max(5, judgeCount)) newScores.push('');
      // 如果当前行没有在被编辑，才用后端的最新数据覆盖，防止打断用户输入
      if (!isDirty) {
        setScores(newScores.slice(0, Math.max(5, judgeCount)));
        setDeduction(hasLegacyRoutine || (scoringType && initialResult.details?.scoringType !== scoringType) ? '' : initialResult.details?.deduction ?? initialResult.deduction ?? '');
        setFinalScore(hasLegacyRoutine || (scoringType && initialResult.details?.scoringType !== scoringType) ? 0 : initialResult.score ?? initialResult.finalScore ?? 0);
        setIsAbsent(checkInStatus === 'absent' || initialResult.details?.isAbsent || false);
      }
    } else {
      if (!isDirty) {
        setScores(Array(Math.max(5, judgeCount)).fill(''));
        setDeduction('');
        setFinalScore(0);
        setIsAbsent(checkInStatus === 'absent');
      }
    }
  }, [initialResult, isDirty, checkInStatus, judgeCount, scoringType, hasLegacyRoutine, scoringEnabled]);

  useEffect(() => {
    if (!isDirty || !scoringEnabled) return;
    if (scoringType) {
      setFinalScore(calculateTrampolineScore(scores, deduction, scoringType));
      return;
    }
    let totalCalculated = 0;
    const activeScores = scores.slice(0, judgeCount);
    const filledScores = activeScores.filter(s => s !== '').map(parseFloat);
    
    if (filledScores.length > 0) {
      // 所有已填寫裁判分數直接取平均；5 位裁判時亦不去除最高、最低分。
      const sum = filledScores.reduce((a, b) => a + b, 0);
      totalCalculated = (sum / filledScores.length);
    }
    const numericDeduction = parseFloat(deduction) || 0;
    // 这里把 deduction 的逻辑改成直接相加，因为我们要支持加分（正数）和减分（负数）
    const finalCalculated = totalCalculated + numericDeduction;
    setFinalScore(Math.round(finalCalculated * 100) / 100);
  }, [scores, deduction, isDirty, judgeCount, scoringType, hasLegacyRoutine]);

  const handleScoreChange = (idx, value) => {
    const newScores = [...scores];
    newScores[idx] = value;
    setScores(newScores);
    setIsDirty(true);
  };

  const handleDeductionChange = (value) => {
    if (scoringType && value !== '' && (!Number.isFinite(Number(value)) || Number(value) < 0)) return;
    setDeduction(value);
    setIsDirty(true);
  };

  const handleSave = async () => {
    setIsSaving(true);
    // 把空字符串转为0，而不是 null，这样后端接收到的依然是数字数组，方便过滤
    const flatScores = scores.map(s => s === '' || s == null ? (scoringType ? null : 0) : parseFloat(s));
    try {
      await onSave(participant._id, {
        scores: flatScores,
        deduction: deduction === '' ? 0 : parseFloat(deduction),
        finalScore: finalScore,
        isAbsent: false
      });
      setIsDirty(false);
      setIsAbsent(false);
    } catch (err) {
      // Error handled by parent
    } finally {
      setIsSaving(false);
    }
  };

  const isCompleted = scheduleStatus === 'completed';
  const isNotChecked = checkInStatus === 'not_checked';
  const isMixed = checkInStatus === 'mixed';
  const checkInMeta = getCheckInStatusMeta(checkInStatus);
  
  // 检查普通裁判是否已经提交过有效分数（大于0则锁定）
  // 并且检查这个成绩是否已经被裁判长确认（如果已经被 verified，普通裁判也不能再改了）
  // 但是，如果裁判长把分数退回（比如把分数改成了 0），普通裁判就应该被解锁，可以重新打分
  const myInitialScore = (!isChiefOrAdmin && allowedIndex !== -1 && initialResult?.details?.scores) 
    ? parseFloat(initialResult.details.scores[allowedIndex]) || 0
    : 0;
  // 只有当自己打的分数大于 0 时，或者裁判长已经确认（verified）时才锁定
  // 如果分数是 0，说明被重置了，应该解锁
  const isLockedForMe = !isChiefOrAdmin && ((scoringType ? initialResult?.details?.scoringType === scoringType && initialResult?.details?.scores?.[allowedIndex] != null && !(allowedIndex === 4 && initialResult?.details?.autoDifficulty) : myInitialScore > 0) || ((!scoringType || initialResult?.details?.scoringType === scoringType) && initialResult?.status === 'verified'));

  const isMakeupTarget = makeupParticipantId && String(participant._id) === String(makeupParticipantId);
  const disabled = hasLegacyRoutine || (isCompleted && !isMakeupTarget) || !canEdit || isLockedForMe || isAbsent || isNotChecked || isMixed;
  
  const renderIndices = Array.from({ length: judgeCount }, (_, index) => index);

  if (cardLayout) {
    const labels = ['E1 技术', 'E2 技术', 'E3 技术', 'E4 技术', 'D分 难度', 'T分 位移', 'H分 高度'];
    return <Box component="section" aria-label={routineLabel} sx={{ p: { xs: 1.25, sm: 1.5 }, border: '1px solid', borderColor: 'divider', borderRadius: 1.5, bgcolor: isAbsent ? '#ffebee' : (isNotChecked || isMixed ? '#fffaf0' : 'background.paper'), minWidth: 0 }}>
      <Typography fontWeight={700} sx={{ mb: 1 }}>{routineLabel}</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(4, minmax(0, 1fr))' }, gap: 1 }}>
        {renderIndices.map(idx => {
          const isMyField = isChiefOrAdmin || allowedIndex === idx;
          return <TextField key={idx} label={labels[idx]} size="small" fullWidth
            value={scoringEnabled ? (isMyField ? scores[idx] : '***') : ''} onChange={e => handleScoreChange(idx, e.target.value)}
            disabled={disabled || !isMyField} inputProps={{ step: '0.01', min: '0', inputMode: 'decimal', 'aria-label': `${routineLabel} ${labels[idx]}` }}
            sx={{ minWidth: 0, bgcolor: isDirty && isMyField && scores[idx] !== '' ? '#fff8e1' : 'inherit' }} />;
        })}
        <TextField label="裁判长扣分" size="small" fullWidth value={scoringEnabled ? (isChiefOrAdmin ? deduction : '***') : ''}
          onChange={e => handleDeductionChange(e.target.value)} disabled={disabled || !isChiefOrAdmin}
          inputProps={{ min: 0, step: '0.01', inputMode: 'decimal', 'aria-label': `${routineLabel} 裁判长扣分` }} sx={{ minWidth: 0 }} />
      </Box>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap', mt: 1.5 }}>
        {isChiefOrAdmin && <Typography fontWeight={700} color="primary">套次得分：{isAbsent ? '缺席/弃权' : (scoringEnabled && (finalScore > 0 || (scoringType && (isDirty || initialResult?.details?.scoringType === scoringType))) ? finalScore.toFixed(2) : '-')}</Typography>}
        {!isAbsent && !isNotChecked && !isMixed && <Button variant="contained" size="small" onClick={handleSave}
          disabled={disabled || isSaving || (!isDirty && !isChiefOrAdmin && !(allowedIndex === 4 && initialResult?.details?.autoDifficulty && scores[4] !== '' && scores[4] != null))}
          color={isDirty ? 'warning' : (isChiefOrAdmin && initialResult?.status === 'verified' ? 'success' : 'primary')}>
          {isSaving ? '保存中…' : (isDirty ? '保存' : (isChiefOrAdmin ? (initialResult?.status === 'verified' ? '已确认' : initialResult?.status === 'pending' ? '确认' : '保存') : (isLockedForMe ? '已锁定' : '保存')))}
        </Button>}
        {(isAbsent || isNotChecked || isMixed) && <Typography variant="body2" color={isAbsent ? 'error' : 'warning.main'}>{isAbsent ? '检录已判定缺席' : (isMixed ? '请先统一检录状态' : '请先完成检录')}</Typography>}
      </Box>
    </Box>;
  }

  return (
    <TableRow
      hover
      sx={{
        bgcolor: isAbsent ? '#ffebee' : (isNotChecked || isMixed ? '#fff8e1' : 'inherit')
      }}
    >
      {showIdentity && <><TableCell rowSpan={identityRowSpan} sx={{ verticalAlign: 'middle' }}>{index + 1}</TableCell>
      {!hideParticipantName && <TableCell rowSpan={identityRowSpan} sx={{ whiteSpace: 'normal', wordBreak: 'break-word', maxWidth: '250px', lineHeight: '1.8', verticalAlign: 'middle', py: 1.5 }}>
        {displayNameContent}
        {participant.isTest && (
          <Chip label="测试" color="secondary" size="small" sx={{ ml: 1, height: 20, verticalAlign: 'middle' }} />
        )}
      </TableCell>}
      <TableCell rowSpan={identityRowSpan} sx={{ verticalAlign: 'middle' }}>{participant.schoolName || (participant.user && participant.user.schoolName) || (hideParticipantName && participant.teamName) || '-'}</TableCell>
      <TableCell rowSpan={identityRowSpan} align="center" sx={{ verticalAlign: 'middle' }}>
        <Chip size="small" label={checkInMeta.label} color={checkInMeta.color} />
        {canCheckIn && (
          <Box sx={{ display: 'flex', justifyContent: 'center', gap: 0.5, mt: 0.75, flexWrap: 'wrap' }} className="no-print">
            {checkInStatus === 'not_checked' && (
              <>
                <Button size="small" variant="contained" color="success" disabled={isCheckInUpdating} onClick={() => onCheckIn(participant, 'checked')}>检录</Button>
                <Button size="small" variant="outlined" color="error" disabled={isCheckInUpdating} onClick={() => onCheckIn(participant, 'absent')}>缺席</Button>
              </>
            )}
            {['checked', 'absent'].includes(checkInStatus) && (
              <Button size="small" variant="text" disabled={isCheckInUpdating} onClick={() => onCheckIn(participant, 'not_checked')}>{getUndoCheckInLabel(checkInStatus)}</Button>
            )}
          </Box>
        )}
      </TableCell></>}
      {routineLabel && <TableCell align="center" sx={{ whiteSpace: 'nowrap', fontWeight: 700 }}>{routineLabel}</TableCell>}
      
      {renderIndices.map(idx => {
        // isMyField 决定了这个格子是否属于当前登录的裁判
        const isMyField = isChiefOrAdmin || allowedIndex === idx;
        
        // 关键逻辑：
        // 1. 如果是裁判长或管理员 (isChiefOrAdmin)，能看到真实分数 (scores[idx])
        // 2. 如果是普通裁判，且是自己的格子 (isMyField)，能看到真实分数 (scores[idx])
        // 3. 如果是普通裁判，但不是自己的格子，统统显示 '***'，无视里面到底有没有分数
        const displayValue = scoringEnabled ? ((isChiefOrAdmin || isMyField) ? scores[idx] : '***') : '';

        return (
          <TableCell key={idx} align="center" sx={{ verticalAlign: 'middle', px: 0.5, minWidth: '55px' }}>
            <TextField
              variant="outlined"
              size="small"
              value={displayValue}
              onChange={(e) => handleScoreChange(idx, e.target.value)}
              disabled={disabled || !isMyField}
              inputProps={{ step: "0.01", min: "0", ...(scoringType ? {} : { max: "10" }), style: { textAlign: 'center', padding: '6px 2px' } }}
              sx={{ width: '100%', minWidth: '45px', bgcolor: isDirty && isMyField && scores[idx] !== '' ? '#fff8e1' : 'inherit' }}
              className="no-print"
            />
            <Box sx={{ display: 'none', '@media print': { display: 'block' } }}>
              {displayValue || '-'}
            </Box>
          </TableCell>
        );
      })}

      <TableCell align="center" sx={{ verticalAlign: 'middle', px: 0.5, minWidth: '55px' }}>
        <TextField
          variant="outlined"
          size="small"
          value={scoringEnabled ? (isChiefOrAdmin ? deduction : '***') : ''}
          onChange={(e) => handleDeductionChange(e.target.value)}
          disabled={disabled || !isChiefOrAdmin}
          color={parseFloat(deduction) > 0 ? "success" : "error"}
          inputProps={{ step: "0.01", ...(scoringType ? { min: 0 } : {}), style: { textAlign: 'center', padding: '6px 2px', color: parseFloat(deduction) > 0 ? '#2e7d32' : '#d32f2f' } }}
          sx={{ width: '100%', minWidth: '45px', bgcolor: isDirty && deduction !== '' ? (parseFloat(deduction) > 0 ? '#e8f5e9' : '#ffebee') : 'inherit' }}
          className="no-print"
        />
        <Box sx={{ display: 'none', '@media print': { display: 'block', color: 'red' } }}>
          {scoringEnabled ? (isChiefOrAdmin ? (deduction || '-') : '***') : '-'}
        </Box>
      </TableCell>

      {isChiefOrAdmin && <TableCell align="center" sx={{ verticalAlign: 'middle' }}>
        <Typography 
          variant="h6" 
          fontWeight="bold" 
          color={isAbsent ? "error" : "primary"} 
          sx={{ 
            fontSize: '1.1rem',
            // 【修改点】：如果存在相同分数，给最后得分加上醒目的红色背景高亮
            backgroundColor: (isDuplicateScore && finalScore > 0 && !isAbsent) ? '#ffebee' : 'transparent',
            color: (isDuplicateScore && finalScore > 0 && !isAbsent) ? '#d32f2f' : (isAbsent ? "error.main" : "primary.main"),
            padding: (isDuplicateScore && finalScore > 0 && !isAbsent) ? '4px 8px' : '0',
            borderRadius: '4px',
            display: 'inline-block'
          }}
        >
          {isAbsent ? '缺席/弃权' : (scoringEnabled && (finalScore > 0 || (scoringType && (isDirty || initialResult?.details?.scoringType === scoringType))) ? finalScore.toFixed(2) : '-')}
        </Typography>
      </TableCell>}

      {isChiefOrAdmin && showIdentity && combinedScore !== undefined && <TableCell rowSpan={identityRowSpan} align="center" sx={{ fontWeight: 800 }}>{combinedScore}</TableCell>}
      {isChiefOrAdmin && showIdentity && <TableCell rowSpan={identityRowSpan} align="center" sx={{ verticalAlign: 'middle' }}>
        <Typography variant="h6" fontWeight="bold" color="secondary" sx={{ fontSize: '1.1rem' }}>
          {scoringEnabled ? (currentRank || '-') : '-'}
        </Typography>
      </TableCell>}

      <TableCell align="center" className="no-print" sx={{ verticalAlign: 'middle', px: 0.5, whiteSpace: 'nowrap' }}>
        {!isAbsent && !isNotChecked && !isMixed && (
          <Button 
            variant="contained" 
            color={
              // 状态显示逻辑更新：
              // 如果是裁判长/管理员看，如果后端是 pending，说明裁判打完分了，可以显示"待审核/待确认"等提示
              // 如果是普通裁判看，自己保存后就显示"已保存"
              isDirty ? "warning" : 
              (isChiefOrAdmin ? 
                (initialResult?.status === 'verified' ? "success" : (initialResult?.status === 'pending' ? "info" : "primary")) 
                : (finalScore > 0 ? "success" : "primary"))
            }
            size="small"
            onClick={handleSave}
            disabled={disabled || isSaving || (!isDirty && !isChiefOrAdmin && !(allowedIndex === 4 && initialResult?.details?.autoDifficulty && scores[4] !== '' && scores[4] != null))}
            sx={{ minWidth: '50px', px: 1, py: 0.5, fontSize: '0.8rem', mr: 0.5 }}
          >
            {isSaving ? '中' : 
             (isDirty ? '保存' : 
              (isChiefOrAdmin ? 
                (initialResult?.status === 'verified' ? '已确认' : (initialResult?.status === 'pending' ? '确认' : '保存'))
                : (isLockedForMe ? '已锁定' : (finalScore > 0 ? '已存' : '保存'))
              )
             )
            }
          </Button>
        )}
        {(isAbsent || isNotChecked || isMixed) && (
          <Typography
            variant="caption"
            sx={{
              color: isAbsent ? 'error.main' : 'warning.dark',
              fontWeight: 'bold'
            }}
          >
            {isAbsent ? '检录已判定缺席' : (isMixed ? '请先统一检录状态' : '请先完成检录')}
          </Typography>
        )}
      </TableCell>
    </TableRow>
  );
};

export const LargeTrampolineScoreRows = (props) => {
  const { participant, initialResult, onSave } = props;
  const routines = participant.additionalInfo?.trampolinePlan?.routines;
  const rowResults = React.useMemo(() => [0, 1].map(index => {
    const saved = initialResult?.details?.routines?.[index];
    const scores = [...(saved?.scores || Array(7).fill(null))];
    const autoDifficulty = saved?.autoDifficulty ?? true;
    if (autoDifficulty) scores[4] = getTrampolineRoutineD(routines?.[index]);
    return { score: saved?.score || 0, status: saved?.status,
      details: { ...saved, scoringType: 'large', scores, autoDifficulty, isAbsent: initialResult?.details?.isAbsent } };
  }), [initialResult, routines]);
  const combinedScore = props.checkInStatus === 'checked' && initialResult?.details?.routines
    ? `${Number(initialResult.score || 0).toFixed(2)}${initialResult.status === 'verified' ? '' : '（待确认）'}` : '待两套评分';
  if (props.cardLayout) {
    const checkInMeta = getCheckInStatusMeta(props.checkInStatus);
    return <Paper variant="outlined" component="article" sx={{ p: { xs: 1.5, sm: 2 }, mb: 2, minWidth: 0 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap', mb: 1.5 }}>
        <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}><Typography fontWeight={700}>{props.index + 1}. {props.displayNameContent} {participant.isTest && <Chip label="测试" size="small" />}</Typography><Typography variant="body2" color="text.secondary">{participant.schoolName || participant.user?.schoolName || '-'}</Typography></Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
          <Chip size="small" label={checkInMeta.label} color={checkInMeta.color} />
          {props.canCheckIn && props.checkInStatus === 'not_checked' && <><Button size="small" variant="contained" color="success" disabled={props.isCheckInUpdating} onClick={() => props.onCheckIn(participant, 'checked')}>检录</Button><Button size="small" variant="outlined" color="error" disabled={props.isCheckInUpdating} onClick={() => props.onCheckIn(participant, 'absent')}>缺席</Button></>}
          {props.canCheckIn && ['checked', 'absent'].includes(props.checkInStatus) && <Button size="small" disabled={props.isCheckInUpdating} onClick={() => props.onCheckIn(participant, 'not_checked')}>{getUndoCheckInLabel(props.checkInStatus)}</Button>}
        </Box>
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1 }}>
        {[0, 1].map(index => <ScoreRow {...props} key={index} cardLayout initialResult={rowResults[index]} routineLabel={`蹦床${index + 1}`} onSave={(participantId, data) => onSave(participantId, { ...data, routineIndex: index })} />)}
      </Box>
      {props.isChiefOrAdmin && <Typography sx={{ mt: 1.5 }} fontWeight={700}>两套总分：{combinedScore}　 本年龄组排名：{props.currentRank || '-'}</Typography>}
    </Paper>;
  }
  return <>{[0, 1].map(index => <ScoreRow {...props} key={index} initialResult={rowResults[index]}
    routineLabel={`蹦床${index + 1}`}
    showIdentity={index === 0} identityRowSpan={2} combinedScore={combinedScore}
    onSave={(participantId, data) => onSave(participantId, { ...data, routineIndex: index })} />)}</>;
};

export const DivingScoreCard = ({ participant, schedule, initialResult, format, scheduleStatus, canEdit, isChiefOrAdmin, allowedIndex, onSave, currentRank, checkInStatus, canCheckIn, onCheckIn, isCheckInUpdating }) => {
  const [dives, setDives] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const participantProgram = React.useMemo(() => getParticipantDivingProgram(participant), [participant]);
  const hasParticipantPlan = hasUsableDivingPlan(participant, format);
  useEffect(() => {
    if (dirty && checkInStatus === 'checked') return;
    if (checkInStatus !== 'checked') setDirty(false);
    const saved = checkInStatus === 'checked' ? initialResult?.details?.dives || [] : [];
    setDives((participantProgram || []).map((action, index) => ({
      ...action,
      scores: Array.from({ length: 5 }, (_, judgeIndex) => saved[index]?.scores?.[judgeIndex] ?? ''),
      deduction: saved[index]?.deduction ?? ''
    })));
  }, [initialResult, participantProgram, dirty, checkInStatus]);

  const isAbsent = checkInStatus === 'absent' || initialResult?.details?.isAbsent;
  const canEnter = canEdit && scheduleStatus !== 'completed' && checkInStatus === 'checked' && !isAbsent && hasParticipantPlan;
  const supportsRoundDeduction = isLandNetOrBoardSchedule(schedule, participant);
  const participantName = participant.isVirtualTeam && participant.teamMembers?.length
    ? participant.teamMembers.map((member) => member.name || member.user?.name).filter(Boolean).join('、')
    : (participant.name || participant.user?.name || '未知选手');
  const calcDive = (dive) => {
    const rawScores = dive.scores || [];
    if (rawScores.length !== 5 || rawScores.some((value) => value === '' || value === null || value === undefined)) return 0;
    const values = rawScores.map(Number);
    if (values.some((value) => !Number.isFinite(value))) return 0;
    return calculateDivingDiveScore(values, dive.difficulty, supportsRoundDeduction ? Number(dive.deduction || 0) : 0);
  };
  const total = dives.reduce((sum, dive) => sum + calcDive(dive), 0);
  const updateScore = (diveIndex, judgeIndex, value) => {
    setDives((current) => current.map((dive, index) => index === diveIndex
      ? { ...dive, scores: dive.scores.map((score, scoreIndex) => scoreIndex === judgeIndex ? value : score) }
      : dive));
    setDirty(true);
  };
  const updateDeduction = (diveIndex, value) => {
    setDives((current) => current.map((dive, index) => index === diveIndex ? { ...dive, deduction: value } : dive));
    setDirty(true);
  };
  const publishedRound = Number(initialResult?.details?.publishedRound || 0);
  const nextRoundReady = Boolean(dives[publishedRound]?.scores?.length === 5 && dives[publishedRound].scores.every((score) => score !== '' && score !== null && score !== undefined && Number.isFinite(Number(score))));
  const save = async (confirmNextRound = false) => {
    setSaving(true);
    try {
      await onSave(participant._id, dives.map((dive) => ({
        scores: dive.scores.map((score) => score === '' ? null : Number(score)),
        deduction: supportsRoundDeduction ? Number(dive.deduction || 0) : 0
      })), { confirmNextRound });
      setDirty(false);
    } finally { setSaving(false); }
  };

  const formatDifficulty = (difficulty) => {
    const value = Number(difficulty);
    return Number.isFinite(value) ? value.toFixed(1) : '-';
  };

  return <Paper variant="outlined" sx={{ mb: 2, overflow: 'hidden' }}>
    <Box sx={{ p: 1.5, bgcolor: 'primary.50', display: 'flex', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap' }}>
      <Box><Typography fontWeight="bold">{participantName}</Typography><Typography variant="body2" color="text.secondary">{participant.schoolName || participant.teamName || '-'} · {format === 'synchronized' ? '双人跳水' : '个人跳水'}</Typography></Box>
      {isChiefOrAdmin && <Box sx={{ textAlign: 'right' }}><Typography variant="body2">实时总分</Typography><Typography variant="h6" color={isAbsent ? 'error.main' : 'primary.main'}>{isAbsent ? '缺席/弃权' : checkInStatus === 'checked' ? total.toFixed(2) : '-'}</Typography><Typography variant="caption">排名：{checkInStatus === 'checked' ? (currentRank || '-') : '-'}</Typography></Box>}
    </Box>
    {canCheckIn && <Box className="no-print" sx={{ px: 1.5, pt: 1, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
      <Typography variant="body2">检录状态：</Typography><Chip size="small" label={getCheckInStatusMeta(checkInStatus).label} color={getCheckInStatusMeta(checkInStatus).color} />
      {checkInStatus === 'not_checked' && <><Button size="small" variant="contained" color="success" disabled={isCheckInUpdating} onClick={() => onCheckIn(participant, 'checked')}>检录</Button><Button size="small" variant="outlined" color="error" disabled={isCheckInUpdating} onClick={() => onCheckIn(participant, 'absent')}>缺席</Button></>}
      {['checked', 'absent'].includes(checkInStatus) && <Button size="small" variant="text" disabled={isCheckInUpdating} onClick={() => onCheckIn(participant, 'not_checked')}>{getUndoCheckInLabel(checkInStatus)}</Button>}
    </Box>}
    {!isAbsent && checkInStatus !== 'checked' && <Alert severity="warning" sx={{ m: 1.5 }}>请先完成检录后再打分。</Alert>}
    {!hasParticipantPlan && <Alert severity="warning" sx={{ m: 1.5 }}>{format === 'synchronized' ? '该双人组合需要两位搭档共用完全一致的动作表，请先完成配对并补录动作表后再打分。' : '该参赛对象还没有跳水动作表，请先补录动作表后再打分。'}</Alert>}
    <TableContainer><Table size="small"><TableHead><TableRow><TableCell>轮次／动作</TableCell><TableCell>难度</TableCell>{[1,2,3,4,5].map((number) => <TableCell key={number} align="center">裁{number}</TableCell>)}<TableCell align="center">实得分</TableCell>{supportsRoundDeduction && <TableCell align="center">扣分</TableCell>}</TableRow></TableHead>
      <TableBody>{dives.map((dive, diveIndex) => <TableRow key={diveIndex}><TableCell>{diveIndex + 1}. {dive.actionCode && dive.actionCode !== dive.actionName ? `[${dive.actionCode}] ` : ''}{dive.actionName || dive.actionCode}</TableCell><TableCell align="center">{formatDifficulty(dive.difficulty)}</TableCell>{[0,1,2,3,4].map((judgeIndex) => { const mine = isChiefOrAdmin || allowedIndex === judgeIndex; return <TableCell key={judgeIndex} align="center" sx={{ p: 0.5 }}><TextField size="small" type="number" value={mine ? (dive.scores?.[judgeIndex] ?? '') : '***'} disabled={!canEnter || !mine} onChange={(event) => updateScore(diveIndex, judgeIndex, event.target.value)} inputProps={{ min: 0, max: 10, step: 0.1, style: { width: 52, textAlign: 'center' } }} /></TableCell>; })}<TableCell align="center" sx={{ fontWeight: 'bold' }}>{calcDive(dive) ? calcDive(dive).toFixed(2) : '-'}</TableCell>{supportsRoundDeduction && <TableCell align="center" sx={{ p: 0.5 }}><TextField size="small" type="number" value={isChiefOrAdmin ? dive.deduction : '***'} disabled={!canEnter || !isChiefOrAdmin} onChange={(event) => updateDeduction(diveIndex, event.target.value)} inputProps={{ min: 0, step: 0.1, style: { width: 52, textAlign: 'center' } }} /></TableCell>}</TableRow>)}</TableBody>
    </Table></TableContainer>
    <Box className="no-print" sx={{ p: 1.5, display: 'flex', justifyContent: 'flex-end' }}><Button variant="contained" onClick={() => save(isChiefOrAdmin)} disabled={!canEnter || saving || (isChiefOrAdmin ? !nextRoundReady : !dirty)}>{saving ? '保存中…' : (isChiefOrAdmin ? `确认并上屏第${publishedRound + 1}轮` : '保存本次打分')}</Button></Box>
  </Paper>;
};

export const StrengthScoreCard = ({ participant, schedule, initialResult, scheduleStatus, canEdit, isChiefOrAdmin, onSave, currentRank, checkInStatus, canCheckIn, onCheckIn, isCheckInUpdating }) => {
  const configuredEvents = React.useMemo(() => getStrengthEvents(participant, schedule), [participant, schedule]);
  const [events, setEvents] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (dirty && checkInStatus === 'checked') return;
    if (checkInStatus !== 'checked') setDirty(false);
    const saved = checkInStatus === 'checked' ? initialResult?.details?.events || [] : [];
    setEvents(configuredEvents.map((item) => ({ ...item, rawScore: saved.find((event) => event.actionName === item.actionName)?.rawScore ?? '' })));
  }, [configuredEvents, initialResult, dirty, checkInStatus]);
  const isAbsent = checkInStatus === 'absent' || initialResult?.details?.isAbsent;
  const canEnter = canEdit && isChiefOrAdmin && scheduleStatus !== 'completed' && checkInStatus === 'checked' && !isAbsent;
  const name = participant.name || participant.user?.name || '未知选手';
  const save = async () => {
    const enteredEvents = events
      .filter((event) => String(event.rawScore ?? '').trim() !== '' && Number.isFinite(Number(event.rawScore)))
      .map((event) => ({ ...event, rawScore: Number(event.rawScore) }));
    setSaving(true);
    try {
      await onSave(participant._id, enteredEvents);
      setDirty(false);
    } finally { setSaving(false); }
  };
  return <Paper variant="outlined" sx={{ mb: 2, overflow: 'hidden' }}>
    <Box sx={{ p: 1.5, bgcolor: 'primary.50', display: 'flex', justifyContent: 'space-between', gap: 2 }}>
      <Box><Typography fontWeight="bold">{name}</Typography><Typography variant="body2" color="text.secondary">{participant.schoolName || participant.teamName || '-'}</Typography></Box>
      {isChiefOrAdmin && <Box sx={{ textAlign: 'right' }}><Typography variant="body2">小项积分总分</Typography><Typography variant="h6" color={isAbsent ? 'error.main' : 'primary.main'}>{isAbsent ? '弃权' : checkInStatus === 'checked' ? Number(initialResult?.score || 0) : '-'}</Typography><Typography variant="caption">总排名：{checkInStatus === 'checked' ? (currentRank || '-') : '-'}</Typography></Box>}
    </Box>
    {canCheckIn && <Box className="no-print" sx={{ px: 1.5, pt: 1, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
      <Typography variant="body2">检录状态：</Typography><Chip size="small" label={getCheckInStatusMeta(checkInStatus).label} color={getCheckInStatusMeta(checkInStatus).color} />
      {checkInStatus === 'not_checked' && <><Button size="small" variant="contained" color="success" disabled={isCheckInUpdating} onClick={() => onCheckIn(participant, 'checked')}>检录</Button><Button size="small" variant="outlined" color="error" disabled={isCheckInUpdating} onClick={() => onCheckIn(participant, 'absent')}>缺席</Button></>}
      {['checked', 'absent'].includes(checkInStatus) && <Button size="small" variant="text" disabled={isCheckInUpdating} onClick={() => onCheckIn(participant, 'not_checked')}>{getUndoCheckInLabel(checkInStatus)}</Button>}
    </Box>}
    {!isChiefOrAdmin && <Alert severity="info" sx={{ m: 1.5 }}>素质力量成绩仅由裁判长录入。</Alert>}
    {!isAbsent && checkInStatus !== 'checked' && <Alert severity="warning" sx={{ m: 1.5 }}>请先完成检录后再录入。</Alert>}
    <TableContainer><Table size="small"><TableHead><TableRow><TableCell>小项/动作</TableCell><TableCell align="center">排名依据</TableCell><TableCell align="center">原始成绩</TableCell><TableCell align="center">小项名次</TableCell><TableCell align="center">积分</TableCell></TableRow></TableHead>
      <TableBody>{events.map((event, index) => { const saved = checkInStatus === 'checked' ? initialResult?.details?.events?.find((item) => item.actionName === event.actionName) : null; return <TableRow key={`${event.actionName}-${index}`}><TableCell>{index + 1}. {event.actionName}</TableCell><TableCell align="center">{strengthRankingBasis(event.actionName)}</TableCell><TableCell align="center"><TextField size="small" type="number" value={event.rawScore} disabled={!canEnter} onChange={(e) => { setEvents((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, rawScore: e.target.value } : item)); setDirty(true); }} InputProps={{ endAdornment: <InputAdornment position="end">{strengthUnit(event.actionName)}</InputAdornment> }} inputProps={{ min: 0, step: 0.01, style: { width: 90, textAlign: 'center' } }} /></TableCell><TableCell align="center">{saved?.rank || '-'}</TableCell><TableCell align="center">{saved?.points ?? '-'}</TableCell></TableRow>; })}</TableBody>
    </Table></TableContainer>
    <Box className="no-print" sx={{ p: 1.5, display: 'flex', justifyContent: 'flex-end' }}><Button variant="contained" onClick={save} disabled={!canEnter || saving || !dirty || events.every((event) => String(event.rawScore ?? '').trim() === '')}>{saving ? '保存中…' : '保存已录入小项并重算排名'}</Button></Box>
  </Paper>;
};

const CompetitionScoreEntryPage = () => {
  const { id, scheduleId } = useParams(); // id is competitionId
  const navigate = useNavigate();
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const makeupParticipantId = searchParams.get('makeup');
  
  const [loading, setLoading] = useState(true);
  const [schedule, setSchedule] = useState(null);
  const [competition, setCompetition] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [results, setResults] = useState({});
  const [error, setError] = useState('');
  const [nextSchedule, setNextSchedule] = useState(null);
  const [prevSchedule, setPrevSchedule] = useState(null);
  const [checkInUpdatingId, setCheckInUpdatingId] = useState(null);
  
  const [printModalOpen, setPrintModalOpen] = useState(false);
  const [divingPrintType, setDivingPrintType] = useState('rank');

  // Permission check: Admin, Chief Referee, Referee
  const hasPermission = (roles) => {
    return user && user.roles && user.roles.some(role => roles.includes(role));
  };
  
  const canEdit = hasPermission(['admin', 'chief_referee', 'referee']);
  const isAdmin = hasPermission(['admin']);
  const isChiefOrAdmin = hasPermission(['admin', 'chief_referee']);
  const canCheckIn = hasPermission(['admin', 'chief_referee', 'referee']);
  
  let allowedIndex = -1;
  // 依然限制普通裁判只能填写自己的格子，不影响他们看到最后得分
  // 检查 user 是否存在，以及提取正确的姓名或角色信息
  if (!isChiefOrAdmin && user) {
    const userName = user.name || user.username || '';
    const match = userName.match(/\d+/);
    if (match) {
      const num = parseInt(match[0], 10);
      // 支持多场地：1-5对应裁1-5，6-10也对应裁1-5
      allowedIndex = (num - 1) % 5;
    }
  }

  // 判断是否是特定日期的比赛，或者是南山区中小学教育集团联盟比赛，以此开启 3裁判模式
  const isThreeRefereesMode = 
    schedule?.scheduleDate?.includes('05-30') || 
    schedule?.scheduleDate?.includes('05-31') || 
    schedule?.scheduleDate?.includes('06-13') || 
    schedule?.name?.includes('5月30') || 
    schedule?.name?.includes('5月31') ||
    schedule?.name?.includes('6月13') ||
    competition?.name?.includes('第五届南山区中小学教育集团联盟');
  const { scoringType, judgeLabels, hideParticipantName } = getTrampolineScoringOptions(competition, schedule);
  const configuredJudgeCount = [3, 4, 5].includes(Number(competition?.standardJudgeCount)) ? Number(competition.standardJudgeCount) : null;
  const judgeCount = judgeLabels?.length || configuredJudgeCount || (isThreeRefereesMode ? 3 : (schedule?.judgeCount || 5));
  if (!isChiefOrAdmin && user && scoringType) allowedIndex = getTrampolineJudgeIndex(user, scoringType);
  
  useEffect(() => {
    fetchData();
  }, [id, scheduleId, isChiefOrAdmin]);

  useEffect(() => {
    // 所有打开同一评分场次的账号都连接实时通知流；没有业务变动时不轮询或查库。
    if (!id || !scheduleId) return undefined;

    let active = true;
    let controller;
    let reconnectTimer;

    const connect = async () => {
      controller = new AbortController();
      try {
        const token = localStorage.getItem('token');
        const response = await fetch(`/api/competitions/${id}/results/stream?scheduleId=${encodeURIComponent(scheduleId)}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          signal: controller.signal
        });
        if (!response.ok || !response.body) throw new Error(`实时成绩连接失败：${response.status}`);

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let pending = '';
        while (active) {
          const { value, done } = await reader.read();
          if (done) break;
          pending += decoder.decode(value, { stream: true });
          const messages = pending.split('\n\n');
          pending = messages.pop() || '';
          messages.forEach((message) => {
            const eventLine = message.split('\n').find((line) => line.startsWith('event: '));
            const dataLine = message.split('\n').find((line) => line.startsWith('data: '));
            if (!dataLine) return;
            try {
              const payload = JSON.parse(dataLine.slice(6));
              if (eventLine === 'event: score-updated' && payload.participantId && payload.result) {
                setResults((current) => ({ ...current, [payload.participantId]: payload.result }));
              }
              if (eventLine === 'event: scores-reset') {
                setResults(current => { const next = { ...current }; (payload.participantIds || []).forEach(id => delete next[id]); return next; });
              }
              if (eventLine === 'event: check-in-updated') {
                const updates = new Map((payload.updates || []).map((entry) => [String(entry._id), entry]));
                setParticipants((current) => current.map((participant) => {
                  const direct = updates.get(String(participant._id));
                  const teamMembers = (participant.teamMembers || []).map((member) => {
                    const update = updates.get(String(member._id));
                    return update ? { ...member, ...update } : member;
                  });
                  if (direct) return { ...participant, ...direct, teamMembers };
                  if (teamMembers.some((member, index) => member !== (participant.teamMembers || [])[index])) {
                    return { ...participant, teamMembers };
                  }
                  return participant;
                }));
                setResults(current => clearCheckInResults(current, payload));
              }
              if (eventLine === 'event: schedule-status-updated') {
                setSchedule((current) => current ? { ...current, status: payload.status } : current);
              }
            } catch (error) {
              console.error('实时评分页面消息解析失败:', error);
            }
          });
        }
      } catch (error) {
        if (active && error.name !== 'AbortError') console.error('实时成绩连接失败:', error);
      } finally {
        if (active) reconnectTimer = window.setTimeout(connect, 1000);
      }
    };

    connect();
    return () => {
      active = false;
      window.clearTimeout(reconnectTimer);
      controller?.abort();
    };
  }, [id, scheduleId]);

  // 仅用于检录、重置等管理员主动操作后的单次重读；不参与任何定时刷新。
  const fetchResultsOnce = async () => {
    const response = await resultService.getResults(id, { scheduleId, limit: 1000 });
    const nextResults = {};
    (response.data || []).forEach((result) => {
      const participantId = result.participant?._id || result.participant;
      if (participantId) nextResults[participantId] = result;
    });
    setResults(nextResults);
  };

  // 分场项目的其他场地也会改变本场队伍的总名次，主裁需同步读取全项目名次。
  useEffect(() => {
    if (!schedule?.rankingGroupId || !isChiefOrAdmin) return undefined;
    let active = true;
    let inFlight = false;
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const response = await resultService.getResults(id, { scheduleId, limit: 1000 });
        if (active) setResults(Object.fromEntries((response.data || []).map(result => [result.participant?._id || result.participant, result])));
      } catch (err) { console.error('同步项目总排名失败:', err); }
      finally { inFlight = false; }
    };
    const timer = window.setInterval(refresh, 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [id, scheduleId, schedule?.rankingGroupId, isChiefOrAdmin]);

  const fetchScheduleOnly = async () => {
    try {
      const schedRes = await scheduleService.getSchedule(id, scheduleId);
      const schedData = schedRes?.data;
      if (!schedData) return;

      setParticipants(prev => {
        const prevKey = JSON.stringify((prev || []).map(p => ({
          _id: p._id,
          isCheckedIn: p.isCheckedIn,
          checkInStatus: p.checkInStatus,
          teamMembers: (p.teamMembers || []).map(m => ({
            _id: m._id,
            isCheckedIn: m.isCheckedIn,
            checkInStatus: m.checkInStatus
          }))
        })));
        const nextParticipants = schedData.participants || [];
        const nextKey = JSON.stringify(nextParticipants.map(p => ({
          _id: p._id,
          isCheckedIn: p.isCheckedIn,
          checkInStatus: p.checkInStatus,
          teamMembers: (p.teamMembers || []).map(m => ({
            _id: m._id,
            isCheckedIn: m.isCheckedIn,
            checkInStatus: m.checkInStatus
          }))
        })));
        if (prevKey !== nextKey) return nextParticipants;
        return prev;
      });

      setSchedule(prev => {
        if (!prev) return schedData;
        const nextSchedule = {
          ...prev,
          status: schedData.status,
          participants: prev.participants,
          updatedAt: schedData.updatedAt,
          startTime: schedData.startTime,
          endTime: schedData.endTime,
          scheduleDate: schedData.scheduleDate,
          timeSlot: schedData.timeSlot,
          exactTime: schedData.exactTime,
          court: schedData.court,
          name: schedData.name,
          judgeCount: schedData.judgeCount
        };
        const prevKey = JSON.stringify({
          status: prev.status,
          updatedAt: prev.updatedAt,
          startTime: prev.startTime,
          endTime: prev.endTime,
          scheduleDate: prev.scheduleDate,
          timeSlot: prev.timeSlot,
          exactTime: prev.exactTime,
          court: prev.court,
          name: prev.name,
          judgeCount: prev.judgeCount
        });
        const nextKey = JSON.stringify({
          status: nextSchedule.status,
          updatedAt: nextSchedule.updatedAt,
          startTime: nextSchedule.startTime,
          endTime: nextSchedule.endTime,
          scheduleDate: nextSchedule.scheduleDate,
          timeSlot: nextSchedule.timeSlot,
          exactTime: nextSchedule.exactTime,
          court: nextSchedule.court,
          name: nextSchedule.name,
          judgeCount: nextSchedule.judgeCount
        });
        if (prevKey !== nextKey) return nextSchedule;
        return prev;
      });
    } catch (err) {
      console.error('Auto fetch schedule failed:', err);
    }
  };

  const fetchData = async () => {
    setLoading(true);
    setError('');
    try {
      // These reads do not depend on one another.  Loading them together avoids
      // adding one public-network round trip for every score-page navigation.
      const [schedRes, compRes, resRes] = await Promise.all([
        scheduleService.getSchedule(id, scheduleId),
        competitionService.getScoreContext(id),
        resultService.getResults(id, { scheduleId: scheduleId, limit: 1000 })
      ]);
      
      if (!schedRes || !schedRes.data) {
        throw new Error('赛程数据加载失败');
      }
      
      // We only need the compact score context for the fallback location and
      // print title, rather than the full competition payload.
      if (compRes && compRes.data) {
        // Overlay the competition's location onto the schedule if schedule doesn't have a distinct one
        schedRes.data.location = compRes.data.location || schedRes.data.location;
        setCompetition(compRes.data);
      }
      
      setSchedule(schedRes.data);
      
      // Map results by participant ID for easy lookup
      const resMap = {};
      if (resRes.data && Array.isArray(resRes.data)) {
        resRes.data.forEach(r => {
          const pId = r.participant?._id || r.participant;
          if (pId) resMap[pId] = r;
        });
      }
      setResults(resMap);

      // Participants are populated in schedule
      setParticipants(schedRes.data.participants || []);

      // 仅获取同场地赛程的导航字段，用于计算“下一个比赛项目”。
      try {
        const currentCourt = schedRes.data.court || '一号场地';
        const allSchedRes = await scheduleService.getScheduleNavigation(id, currentCourt);
        if (allSchedRes && allSchedRes.data) {
          const combined = isTrampolineCompetition(compRes?.data)
            ? (await scheduleService.listTrampolineCombinedRuns(id)).data.map(run => ({ ...run, isCombinedRun: true })) : [];
          const courtSchedules = sortScoreNavigation([...allSchedRes.data, ...combined], currentCourt);
          const currentIndex = courtSchedules.findIndex(s => s._id === scheduleId);
          if (currentIndex !== -1 && currentIndex < courtSchedules.length - 1) {
            setNextSchedule(courtSchedules[currentIndex + 1]);
          } else {
            setNextSchedule(null);
          }
          if (currentIndex > 0) {
            setPrevSchedule(courtSchedules[currentIndex - 1]);
          } else {
            setPrevSchedule(null);
          }
        }
      } catch (err) {
        console.error('Failed to fetch next schedule', err);
      }

    } catch (err) {
      setError(err.message || '加载数据失败');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleInlineSave = async (participantId, scoreData) => {
    try {
      const data = {
        scheduleId: scheduleId,
        participantId: participantId,
        scores: scoreData.scores,
        deduction: scoreData.deduction,
        finalScore: scoreData.finalScore,
        isAbsent: scoreData.isAbsent,
        ...(scoreData.routineIndex !== undefined ? { routineIndex: scoreData.routineIndex } : {})
      };
      
      const res = await resultService.submitScore(id, data);
      
      setResults(prev => ({
        ...prev,
        [participantId]: res.data
      }));
      if (schedule?.rankingGroupId && isChiefOrAdmin) await fetchResultsOnce();
    } catch (err) {
      alert(err.message || '保存失败');
      throw err;
    }
  };

  const handleDivingSave = async (participantId, dives, options = {}) => {
    try {
      const response = await resultService.submitDivingScore(id, { scheduleId, participantId, dives, confirmNextRound: Boolean(options.confirmNextRound) });
      setResults((current) => ({ ...current, [participantId]: response.data }));
    } catch (err) {
      alert(err.message || '保存跳水成绩失败');
      throw err;
    }
  };

  const handleInlineCheckIn = async (participant, status) => {
    setCheckInUpdatingId(participant._id);
    setError('');
    try {
      await scheduleService.updateParticipantCheckInStatus(id, participant._id, status, scheduleId);
      await Promise.all([fetchScheduleOnly(), fetchResultsOnce()]);
    } catch (err) {
      setError(err.message || '检录状态更新失败');
    } finally {
      setCheckInUpdatingId(null);
    }
  };

  const handleToggleSessionStatus = async () => {
    if (schedule?.status === 'completed') {
      if (!window.confirm('确定要恢复本场比赛吗？恢复后将可以重新修改成绩。')) return;
      try {
        await scheduleService.updateScheduleStatus(id, scheduleId, 'ongoing');
        setSchedule(prev => ({ ...prev, status: 'ongoing' }));
      } catch (err) {
        alert('操作失败');
      }
    } else {
      if (!window.confirm('确定要结束本场比赛吗？结束将锁定成绩。')) return;
      try {
        await scheduleService.updateScheduleStatus(id, scheduleId, 'completed');
        setSchedule(prev => ({ ...prev, status: 'completed' }));
      } catch (err) {
        alert('操作失败');
      }
    }
  };

  const handleResetDivingPublication = async () => {
    if (!window.confirm('确定重置本场所有选手的已公开轮次吗？大屏会从第1轮重新开始显示；原始裁判分、动作表和报名资料不会删除。')) return;
    try {
      const response = await resultService.resetDivingPublication(id, scheduleId);
      await fetchResultsOnce();
      alert(response.message || '本场已公开轮次已重置');
    } catch (err) {
      alert(err.message || '重置已公开轮次失败');
    }
  };

  const handleResetScheduleResults = async () => {
    const confirmed = window.confirm(
      '确定清空本项目的全部测试成绩吗？这会删除所有已录入分数、排名及跳水已公开轮次，并将本场恢复为未开始状态。报名名单、检录状态和跳水动作表会保留；此操作不可恢复。'
    );
    if (!confirmed) return;
    try {
      const response = await resultService.resetScheduleResults(id, scheduleId);
      await fetchResultsOnce();
      setSchedule((current) => current ? { ...current, status: 'scheduled' } : current);
      alert(response.message || '本项目测试成绩已清空');
    } catch (err) {
      alert(err.message || '清空测试成绩失败');
    }
  };

  const handlePrint = (printType = 'rank') => {
    setDivingPrintType(printType);
    setPrintModalOpen(true);
  };

  const handleStrengthSave = async (participantId, events) => {
    try {
      const response = await resultService.submitStrengthScore(id, { scheduleId, participantId, events });
      // 后台已一次重算全场名次；直接采用同一响应中的完整结果，保存者也无需等待额外请求或手动刷新。
      const updatedResults = response.results || (response.data ? [response.data] : []);
      if (updatedResults.length) {
        setResults((current) => updatedResults.reduce((next, result) => {
          const resultParticipantId = result.participant?._id || result.participant;
          return resultParticipantId ? { ...next, [resultParticipantId]: result } : next;
        }, current));
      } else {
        await fetchResultsOnce();
      }
    } catch (err) {
      alert(err.message || '保存素质力量成绩失败');
      throw err;
    }
  };

  const handleExportScoreSheetExcel = () => {
    const completedCount = participants.filter((participant) => !participant.isTest && !isParticipantAbsent(participant, results[participant._id]) && getResultScore(results[participant._id]) > 0).length;
    const isWushuAwards = isWushuFloorAwardCompetition(competition);
    const rows = participants.filter((participant) => !participant.isTest).map((participant) => {
      const result = results[participant._id];
      const absent = isParticipantAbsent(participant, result);
      const score = getResultScore(result);
      const rank = participantRanks[participant._id] || '-';
      const name = participant.isVirtualTeam
        ? (participant.teamMembers || []).map((member) => member.name).filter(Boolean).join('、')
        : (participant.teamName || participant.name || '未知');
      const row = {
        '排名': absent ? '-' : rank,
        '姓名/队伍': name,
        '单位': participant.schoolName || participant.teamName || '-',
        '最终得分': absent ? '弃权' : (score > 0 ? score.toFixed(2) : '-')
      };
      if (isWushuAwards) row['奖项'] = absent ? '-' : (getWushuFloorAwardLevel(rank, completedCount, getScheduleDisplayName(competition, schedule)) || '-');
      return row;
    });
    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, '成绩公告');
    XLSX.writeFile(workbook, `${getScheduleDisplayName(competition, schedule)} - 成绩公告.xlsx`);
  };

  // 计算当前的实时排名 (必须放在所有 return 之前，遵循 Hooks 规则)
  const participantRanks = React.useMemo(() => {
    if (schedule?.rankingGroupId) {
      return Object.fromEntries(participants.map(participant => [participant._id,
        participant.isTest || getParticipantCheckInStatus(participant) !== 'checked' || results[participant._id]?.status !== 'verified' ? '-' : (results[participant._id]?.rank ?? '-')
      ]));
    }
    // 排除测试人员，不让他们参与排名计算
    const scoresList = participants.filter(p => !p.isTest && getParticipantCheckInStatus(p) === 'checked' && (scoringType !== 'large'
      || (results[p._id]?.status === 'verified' && results[p._id]?.details?.routines?.length === 2
        && results[p._id].details.routines.every(routine => routine?.status === 'verified')))).map(p => {
      const res = results[p._id];
      const isAbsent = isParticipantAbsent(p, res);
      const score = getResultScore(res);
      return { id: p._id, score, isAbsent, gender: trampolineGenderGroup(p.gender) };
    });
    
    // 按分数降序排列
    const strength = isStrengthSchedule(schedule);
    const sorted = [...scoresList].sort((a, b) => {
      if (a.isAbsent && b.isAbsent) return 0;
      if (a.isAbsent) return 1;
      if (b.isAbsent) return -1;
      if (b.score !== a.score) return b.score - a.score;
      if (strength) {
        for (let place = 1; place <= 20; place += 1) {
          const count = (id) => (results[id]?.details?.events || []).filter((event) => event.rank === place).length;
          if (count(b.id) !== count(a.id)) return count(b.id) - count(a.id);
        }
      }
      return 0;
    });
    
    const ranks = {};
    const rankStates = new Map();
    
    sorted.forEach((item) => {
      if (item.isAbsent || item.score === 0) {
        ranks[item.id] = '-';
        return;
      }
      const group = scoringType === 'large' && !usesMixedGenderLargeRanking(competition, schedule?.name) ? item.gender : 'all';
      const state = rankStates.get(group) || { count: 0, rank: 0, score: null };
      state.count += 1;
      if (state.score !== item.score || strength) state.rank = state.count;
      state.score = item.score;
      ranks[item.id] = state.rank;
      rankStates.set(group, state);
    });

    // 给测试人员手动分配 '-' 作为排名
    participants.forEach(p => {
      if (p.isTest) {
        ranks[p._id] = '-';
      }
    });

    return ranks;
  }, [participants, results, schedule, scoringType, competition]);

  const isSynchronizedDiving = schedule?.scoringMode === 'diving' && schedule?.divingFormat === 'synchronized';
  const scoringParticipants = isSynchronizedDiving
    ? participants.filter((participant) => participant.isVirtualTeam && (participant.teamMembers || []).length === 2)
    : participants;
  const unpairedSynchronizedCount = isSynchronizedDiving ? participants.length - scoringParticipants.length : 0;
  // 找出所有发生重复（并列）的分数
  const duplicateScores = React.useMemo(() => {
    const scoreCounts = {};
    participants.forEach(p => {
      const res = results[p._id];
      if (!isParticipantAbsent(p, res)) {
        const score = getResultScore(res);
        if (score > 0) {
          scoreCounts[score] = (scoreCounts[score] || 0) + 1;
        }
      }
    });
    // 返回所有出现次数大于 1 的分数
    return Object.keys(scoreCounts).filter(score => scoreCounts[score] > 1).map(Number);
  }, [participants, results]);

  const checkInSummary = React.useMemo(() => {
    return participants.reduce((acc, participant) => {
      const status = getParticipantCheckInStatus(participant);
      acc[status] = (acc[status] || 0) + 1;
      return acc;
    }, { checked: 0, absent: 0, not_checked: 0, mixed: 0 });
  }, [participants]);

  if (loading) return <Box sx={{ display: 'flex', justifyContent: 'center', mt: 4 }}><CircularProgress /></Box>;

  return (
    <Container maxWidth="xl" sx={{ mt: 4, mb: 4 }} className="print-container">
      <Button startIcon={<ArrowBackIcon />} onClick={() => navigate(`/competitions/${id}/score`)} sx={{ mb: 2 }} className="no-print">
        返回赛程列表
      </Button>

      {error && <Alert severity="error" sx={{ mb: 2 }} className="no-print">{error}</Alert>}
      {scoringType === 'large' && Object.values(results).some(hasLegacyLargeScore) && <Alert severity="warning" sx={{ mb: 2 }}>本场有旧规则的大网测试成绩；请由管理员确认后清空本场测试成绩，再按新规则重新录分。旧分数在清空前不会自动更改。</Alert>}
      {scoringType === 'routine' && Object.values(results).some(hasLegacyRoutineScore) && <Alert severity="warning" sx={{ mb: 2 }}>本场有旧版蹦床操成绩。旧成绩不会自动转换或覆盖；请先备份并核对，确认可以清空后再使用七项平均计分。</Alert>}
      {scoringType && !isChiefOrAdmin && allowedIndex < 0 && <Alert severity="warning" sx={{ mb: 2 }}>您的蹦床裁判岗位未分配或不适用于当前项目，请联系管理员核对。</Alert>}
      {checkInSummary.not_checked > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }} className="no-print">
          当前有 {checkInSummary.not_checked} 个参赛对象尚未检录，已禁止打分。
        </Alert>
      )}
      {checkInSummary.mixed > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }} className="no-print">
          当前有 {checkInSummary.mixed} 个集体项目检录状态不一致，请先到检录页面统一状态。
        </Alert>
      )}

      <Paper sx={{ p: 3, mb: 3 }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }} className="no-print">
          <Box>
            <Typography variant="h5" component="h1" gutterBottom>
              {getScheduleDisplayName(competition, schedule)} - 成绩录入
            </Typography>
            <Typography variant="subtitle1" color="text.secondary">
              {formatScheduleTime(schedule)}
            </Typography>
          </Box>
          <Box>
            {isTrampolineCompetition(competition) ? null : schedule?.scoringMode === 'diving' && isStrengthSchedule(schedule) ? <>
              <Button variant="outlined" startIcon={<PrintIcon />} onClick={() => handlePrint('detail')} sx={{ mr: 1 }}>
                明细成绩公告
              </Button>
              <Button variant="outlined" startIcon={<PrintIcon />} onClick={() => handlePrint('rank')} sx={{ mr: 1 }}>
                名次公告
              </Button>
            </> : schedule?.scoringMode === 'diving' ? <>
              <Button variant="outlined" startIcon={<PrintIcon />} onClick={() => handlePrint('detail')} sx={{ mr: 1 }}>
                明细成绩公告
              </Button>
              <Button variant="outlined" startIcon={<PrintIcon />} onClick={() => handlePrint('rank')} sx={{ mr: 1 }}>
                名次公告
              </Button>
            </> : <Button
              variant="outlined" 
              startIcon={<PrintIcon />} 
              onClick={handlePrint}
              sx={{ mr: 1 }}
            >
              成绩打印
            </Button>}
            {!isTrampolineCompetition(competition) && <Button
              variant="outlined" 
              startIcon={<DownloadIcon />} 
              onClick={handleExportScoreSheetExcel}
              sx={{ mr: 1 }}
            >
              导出 Excel
            </Button>}
            {isAdmin && schedule?.scoringMode === 'diving' && !isStrengthSchedule(schedule) && <Button
              variant="outlined"
              color="warning"
              onClick={handleResetDivingPublication}
              sx={{ mr: 1 }}
            >
              重置已公开轮次
            </Button>}
            {isAdmin && <Button
              variant="outlined"
              color="error"
              onClick={handleResetScheduleResults}
              sx={{ mr: 1 }}
            >
              清空本场测试成绩
            </Button>}
            <Button 
              variant="contained" 
              color={schedule?.status === 'completed' ? 'warning' : 'primary'}
              startIcon={<CheckCircleIcon />}
              onClick={handleToggleSessionStatus}
            >
              {schedule?.status === 'completed' ? '恢复修改成绩' : '本场结束'}
            </Button>
          </Box>
        </Box>

        <div id="printable-area" style={{ padding: '20px' }}>
          {schedule?.scoringMode === 'diving' && isStrengthSchedule(schedule) ? <Box sx={{ p: 1 }}>
            <Alert severity="info" sx={{ mb: 2 }}>素质力量按各动作小项录入一次原始成绩并自动排名换算积分：第1名20分、第2名18分、第3名17分，之后依次递减。总分相同时，以取得小项第一名较多者优先。</Alert>
            {participants.map((participant) => <StrengthScoreCard key={participant._id} participant={participant} schedule={schedule} initialResult={results[participant._id]} scheduleStatus={schedule?.status} canEdit={canEdit} isChiefOrAdmin={isChiefOrAdmin} onSave={handleStrengthSave} currentRank={participantRanks[participant._id]} checkInStatus={getParticipantCheckInStatus(participant)} canCheckIn={canCheckIn} onCheckIn={handleInlineCheckIn} isCheckInUpdating={checkInUpdatingId === participant._id} />)}
          </Box> : schedule?.scoringMode === 'diving' ? <Box sx={{ p: 1 }}>
            <Box className="diving-score-sheet-header">
              <Typography variant="h4" component="h1">{getScheduleDisplayName(competition, schedule)} - 成绩录入</Typography>
              <Typography variant="subtitle1">{formatScheduleTime(schedule)}</Typography>
            </Box>
            <Alert severity="info" sx={{ mb: 2 }}>计分规则：去掉一个最高分及一个最低分后的三位裁判分数总和 × 难度系数。每一轮须由五位裁判全部录入后才会产生有效得分。</Alert>
            {isChiefOrAdmin && <Alert severity="info" sx={{ mb: 2 }}>每位选手完成当前轮五位裁判打分后，点击该选手的“确认并上屏”即可立即公开该轮累计分；无需等待其他选手。</Alert>}
            {unpairedSynchronizedCount > 0 && <Alert severity="warning" sx={{ mb: 2 }}>有 {unpairedSynchronizedCount} 条报名尚未组成有效双人组合，已从打分名单隐藏；请先完成双方配对。</Alert>}
            {scoringParticipants.map((participant) => <DivingScoreCard key={participant._id} participant={participant} schedule={schedule} initialResult={results[participant._id]} format={schedule?.divingFormat || 'individual'} scheduleStatus={schedule?.status} canEdit={canEdit} isChiefOrAdmin={isChiefOrAdmin} allowedIndex={allowedIndex} onSave={handleDivingSave} currentRank={participantRanks[participant._id]} checkInStatus={getParticipantCheckInStatus(participant)} canCheckIn={canCheckIn} onCheckIn={handleInlineCheckIn} isCheckInUpdating={checkInUpdatingId === participant._id} />)}
          </Box> : <Box sx={{ p: 2 }}>
            {schedule?.rankingGroupId && <Alert severity="info" sx={{ mb: 2 }}>本场仅录入分配到当前批次的队伍。项目总排名汇总所有场地已确认成绩，其他场地成绩确认后自动更新。</Alert>}
            {scoringType && <Alert severity="info" sx={{ mb: 2 }}>{scoringType === 'large'
              ? '大网：每套得分为 E1–E4 去掉一个最高分和一个最低分后，剩余两项加 D分难度、T分位移、H分高度，再减裁判长扣分；两套得分相加。'
              : scoringType === 'routine' ? '蹦床操：（E1完成＋E2完成＋E3完成）÷3＋（A1艺术＋A2艺术＋A3艺术）÷3＋D分难度－裁判长扣分。'
              : '小网：E1＋E2－裁判长扣分。'}扣分请输入非负数。</Alert>}
            {/* Print Header - Visible only in print */}
            <Box sx={{ display: 'none', '@media print': { display: 'block', mb: 3, textAlign: 'center' } }}>
               <Typography variant="h4" align="center" gutterBottom>{getScheduleDisplayName(competition, schedule)} - 成绩单</Typography>
               <Typography variant="subtitle1" align="center" gutterBottom>
                 日期及時間：{formatScheduleTime(schedule)}
               </Typography>
            </Box>

            <TableContainer><Table sx={scoringType === 'large' ? { minWidth: 1600, '& th': { width: 'auto', whiteSpace: 'nowrap' } } : undefined}>
              <TableHead>
                <TableRow>
                  <TableCell width="5%">序号</TableCell>
                  {!hideParticipantName && <TableCell width="23%">姓名</TableCell>}
                  <TableCell width="14%">代表队/学校</TableCell>
                  <TableCell width="9%" align="center">检录状态</TableCell>
                  {scoringType === 'large' && <TableCell align="center">套次</TableCell>}
                  {Array.from({ length: judgeCount }, (_, index) => (
                    <TableCell key={index} width="7%" align="center" sx={scoringType ? { minWidth: 64, fontWeight: 'bold' } : undefined}>
                      {judgeLabels?.[index] ? judgeLabels[index].split('\n').map((line, lineIndex) => (
                        <Box component="span" key={lineIndex} sx={{ display: 'block', whiteSpace: 'nowrap' }}>{line}</Box>
                      )) : `裁${index + 1}`}
                    </TableCell>
                  ))}
                  <TableCell width="7%" align="center" sx={scoringType ? { whiteSpace: 'nowrap', minWidth: 110, fontWeight: 'bold' } : undefined}>{scoringType ? '裁判长扣分' : '裁判长加减分'}</TableCell>
                  {isChiefOrAdmin && <TableCell width="8%" align="center">{scoringType === 'large' ? '套次得分' : '最后得分'}</TableCell>}
                  {isChiefOrAdmin && scoringType === 'large' && <TableCell align="center" sx={{ minWidth: 100 }}>两套总分</TableCell>}
                  {isChiefOrAdmin && <TableCell width="5%" align="center">{schedule?.rankingGroupId ? '项目总排名' : '实时排名'}</TableCell>}
                  <TableCell width="5%" align="center" className="no-print">操作</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {participants.length === 0 && <TableRow><TableCell colSpan={20}>
                  <Alert severity="warning" action={<Button color="inherit" onClick={fetchData}>重新加载</Button>}>
                    本场赛程暂无参赛者，无法显示评分输入框。请在赛程编排中添加参赛者或更新出场名单。
                  </Alert>
                </TableCell></TableRow>}
                {participants.map((p, index) => {
                  const result = results[p._id];
                  const checkInStatus = getParticipantCheckInStatus(p);
                  
                  // 集体项目人员姓名换行逻辑 (与赛程页保持一致)
                  let displayNameContent = p.name || (p.user && p.user.name) || '未知';
                  if (p.isVirtualTeam && p.teamMembers && p.teamMembers.length > 0) {
                    const names = p.teamMembers.map(m => m.name);
                    const chunks = [];
                    for (let i = 0; i < names.length; i += 3) {
                      let chunkStr = names.slice(i, i + 3).join('、');
                      if (i + 3 < names.length) {
                        chunkStr += '、';
                      }
                      chunks.push(chunkStr);
                    }
                    displayNameContent = chunks.map((chunk, idx) => (
                      <React.Fragment key={idx}>
                        {chunk}
                        {idx < chunks.length - 1 && <br />}
                      </React.Fragment>
                    ));
                  }
                  
                  const RowComponent = scoringType === 'large' ? LargeTrampolineScoreRows : ScoreRow;
                  return (
                    <RowComponent
                      key={p._id}
                      participant={p}
                      initialResult={result}
                      scheduleStatus={schedule?.status}
                      makeupParticipantId={makeupParticipantId}
                      canEdit={canEdit}
                      onSave={handleInlineSave}
                      onCheckIn={handleInlineCheckIn}
                      canCheckIn={canCheckIn}
                      isCheckInUpdating={checkInUpdatingId === p._id}
                      index={index}
                      displayNameContent={displayNameContent}
                      hideParticipantName={hideParticipantName}
                      isChiefOrAdmin={isChiefOrAdmin}
                      allowedIndex={allowedIndex}
                      judgeCount={judgeCount}
                      scoringType={scoringType}
                      currentRank={participantRanks[p._id]}
                      isDuplicateScore={duplicateScores.includes(getResultScore(result))}
                      checkInStatus={checkInStatus}
                    />
                  );
                })}
              </TableBody>
            </Table></TableContainer>
          </Box>}

          {/* 上一个/下一个比赛项目按钮 */}
          <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 3, mx: 2 }} className="no-print">
            <Box>
              {prevSchedule && (
                <Button 
                  variant="outlined" 
                  color="primary"
                  onClick={() => navigate(scorePagePath(id, prevSchedule))}
                  sx={{ px: 4, py: 1.5, fontSize: '1.1rem', fontWeight: 'bold', boxShadow: 1 }}
                >
                  上一个比赛项目：{getScheduleDisplayName(competition, prevSchedule)}
                </Button>
              )}
            </Box>
            <Box>
              {nextSchedule && (
                <Button 
                  variant="contained" 
                  color="secondary"
                  onClick={() => navigate(scorePagePath(id, nextSchedule))}
                  sx={{ px: 4, py: 1.5, fontSize: '1.1rem', fontWeight: 'bold', boxShadow: 3 }}
                >
                  下一个比赛项目：{getScheduleDisplayName(competition, nextSchedule)}
                </Button>
              )}
            </Box>
          </Box>
        </div>
      </Paper>

      {/* 成绩预览打印 (可选) */}

      <PrintPreviewModal
        open={printModalOpen}
        onClose={() => setPrintModalOpen(false)}
        schedule={schedule ? { ...schedule, name: getScheduleDisplayName(competition, schedule), competitionName: competition?.name || schedule?.competitionName, awardRules: competition?.awardRules, showPrizeLevels: isWushuFloorAwardCompetition(competition), divingPrintType } : schedule}
        participants={(schedule?.scoringMode === 'diving' ? scoringParticipants : participants).filter(p => !p.isTest || (divingPrintType === 'detail' && schedule?.scoringMode === 'diving' && !isStrengthSchedule(schedule)))}
        results={results}
        user={user}
      />
      
      <style>{`
        @media print {
          @page { size: A4; margin: 10mm; }
          body * { visibility: hidden !important; }
          .print-container, .print-container #printable-area, .print-container #printable-area * { visibility: visible !important; }
          .print-container { width: 100% !important; max-width: none !important; margin: 0 !important; padding: 0 !important; }
          .print-container > .MuiPaper-root { box-shadow: none !important; padding: 0 !important; margin: 0 !important; }
          #printable-area { padding: 0 !important; }
          .no-print { display: none !important; }
          .diving-score-sheet-header { display: block !important; margin: 0 0 8mm; text-align: left; }
          #printable-area .MuiPaper-root { box-shadow: none !important; break-inside: avoid; page-break-inside: avoid; }
          #printable-area .MuiTableCell-root { color: #000 !important; }
        }
        .diving-score-sheet-header { display: none; }
      `}</style>
    </Container>
  );
};

export default CompetitionScoreEntryPage;
