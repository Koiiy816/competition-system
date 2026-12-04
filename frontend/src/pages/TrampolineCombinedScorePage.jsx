import { canRankResult } from '../utils/checkInStatus';
import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, Box, Button, CircularProgress, Container, Typography } from '@mui/material';
import { LargeTrampolineScoreRows } from './CompetitionScoreEntryPage';
import scheduleService from '../services/scheduleService';
import resultService from '../services/resultService';
import competitionService from '../services/competitionService';
import { useAuth } from '../contexts/AuthContext';
import { getTrampolineJudgeIndex, getTrampolineScoringOptions, hasLegacyLargeScore } from '../utils/trampolineRegistration';
import { trampolineGenderGroup, usesMixedGenderLargeRanking, getLargeTrampolineRank } from '../utils/trampolineResultGrouping';
import { sortScoreNavigation, scorePagePath } from '../utils/combinedRunSort';
import { getCombinedRunOrder } from '../utils/trampolineCombinedRunRoster';

export default function TrampolineCombinedScorePage() {
  const { id, runId } = useParams(); const navigate = useNavigate(); const { user } = useAuth();
  const [run, setRun] = useState(null); const [competition, setCompetition] = useState(null);
  const [groups, setGroups] = useState([]); const [results, setResults] = useState({});
  const [error, setError] = useState(''); const [loading, setLoading] = useState(true); const [updating, setUpdating] = useState('');
  const [resetting, setResetting] = useState(false);
  const [previous, setPrevious] = useState(null); const [next, setNext] = useState(null);
  const admin = user?.roles?.includes('admin');
  const chief = user?.roles?.some(role => ['admin', 'chief_referee'].includes(role));
  const allowedIndex = chief ? -1 : getTrampolineJudgeIndex(user, 'large');
  const load = useCallback(async (initial = false) => {
    try {
      const list = await scheduleService.listTrampolineCombinedRuns(id);
      const current = (list.data || []).find(item => item._id === runId);
      if (!current) throw new Error('合并场次不存在或已解除');
      getCombinedRunOrder(current);
      const data = await Promise.all(current.groups.map(async group => {
        const [schedule, score] = await Promise.all([scheduleService.getSchedule(id, group.schedule), resultService.getResults(id, { scheduleId: group.schedule, limit: 1000 })]);
        const byId = new Map((schedule.data.participants || []).map(p => [String(p._id), p]));
        const participants = group.participants.map(pid => byId.get(String(pid)));
        if (participants.some(p => !p)) throw new Error(`“${schedule.data.name}”名单已变更，请联系管理员核对合并场次`);
        if (participants.some(p => trampolineGenderGroup(p.gender) !== (current.gender === 'male' ? '男子' : '女子'))) throw new Error(`“${schedule.data.name}”的选手性别已变更，请联系管理员核对合并场次`);
        return { schedule: schedule.data, participants, scores: score.data || [] };
      }));
      const comp = initial ? (await competitionService.getScoreContext(id)).data : null;
      if (initial) {
        const scheduleList = await scheduleService.getScheduleNavigation(id, current.court);
        const items = sortScoreNavigation([...(scheduleList.data || []), ...(list.data || []).map(item => ({ ...item, isCombinedRun: true }))], current.court);
        const index = items.findIndex(item => item.isCombinedRun && String(item._id) === String(runId));
        setPrevious(index > 0 ? items[index - 1] : null);
        setNext(index >= 0 && index < items.length - 1 ? items[index + 1] : null);
      }
      setRun(current); setGroups(data); if (comp) setCompetition(comp);
      setResults(Object.fromEntries(data.flatMap(g => g.scores.map(r => [`${g.schedule._id}:${r.participant?._id || r.participant}`, r]))));
      setError('');
    } catch (e) { setError(e?.response?.data?.message || e.message || '加载失败'); setGroups([]); }
    finally { setLoading(false); }
  }, [id, runId]);
  useEffect(() => { setLoading(true); setPrevious(null); setNext(null); load(true); const timer = window.setInterval(() => load(), 5000); return () => window.clearInterval(timer); }, [load]);
  const save = async (scheduleId, participantId, scoreData) => {
    try {
      const response = await resultService.submitScore(id, { scheduleId, participantId, ...scoreData });
      setResults(prev => ({ ...prev, [`${scheduleId}:${participantId}`]: response.data }));
    } catch (e) { window.alert(e?.response?.data?.message || e.message || '保存失败'); throw e; }
  };
  const checkIn = async (scheduleId, participant, status) => {
    setUpdating(participant._id);
    try { await scheduleService.updateParticipantCheckInStatus(id, participant._id, status, scheduleId); await load(); }
    catch (e) { setError(e?.response?.data?.message || e.message || '检录失败'); }
    finally { setUpdating(''); }
  };
  const toggleStatus = async () => {
    const status = run.status === 'completed' ? 'scheduled' : 'completed';
    if (!window.confirm(status === 'completed' ? '确认结束本合并场次？结束后需恢复场次才能修改成绩。' : '确认恢复本合并场次并允许修改成绩？')) return;
    try { await scheduleService.updateTrampolineCombinedRunStatus(id, runId, status); await load(); }
    catch (e) { setError(e?.response?.data?.message || e.message || '更新场次状态失败'); }
  };
  const resetResults = async () => {
    if (!window.confirm('确定清空本合并场次所有选手的已录入成绩吗？这会删除这些选手在对应年龄赛程的全部分数，并将本合并场次恢复为未结束。其他选手的成绩、报名和检录状态保留；此操作不可恢复。')) return;
    setResetting(true); setError('');
    try { const response = await resultService.resetTrampolineCombinedRunResults(id, runId); await load(); window.alert(response.message || '本场成绩已清空'); }
    catch (e) { setError(e?.response?.data?.message || e.message || '清空成绩失败'); }
    finally { setResetting(false); }
  };
  if (loading) return <Container sx={{ mt: 4 }}><CircularProgress /></Container>;
  const options = getTrampolineScoringOptions(competition, groups[0]?.schedule);
  const displayGroups = run?.orderMode === 'mixed' && groups.length ? getCombinedRunOrder(run).map(entry => {
    const group = groups.find(item => String(item.schedule._id) === entry.schedule);
    return { ...group, participants: group.participants.filter(person => String(person._id) === entry.participant) };
  }) : groups;
  let sequence = 0;
  return <Container maxWidth={false} sx={{ mt: 3, mb: 4 }}>
    <Button onClick={() => navigate(`/competitions/${id}/score`)}>返回场次选择</Button>
    {error && <Alert severity="error" sx={{ my: 2 }}>{error}</Alert>}
    {run && <><Typography variant="h4" sx={{ my: 2 }}>{run.name} · {run.status === 'completed' ? '已结束' : '进行中'}</Typography>
      {!chief && allowedIndex < 0 && <Alert severity="warning" sx={{ mb: 2 }}>您的蹦床裁判岗位未分配或不适用于大网，请联系管理员核对。</Alert>}
      {groups.some(group => group.participants.some(person => hasLegacyLargeScore(results[`${group.schedule._id}:${person._id}`]))) && <Alert severity="warning" sx={{ mb: 2 }}>本场有旧规则的大网测试成绩；请由管理员确认后清空本合并场次测试成绩，再按新规则重新录分。旧分数在清空前不会自动更改。</Alert>}
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 2 }}>
        {admin && <Button variant="outlined" color="error" onClick={resetResults} disabled={resetting}>{resetting ? '清空中…' : '清空本场测试成绩'}</Button>}
        {chief && <Button variant="contained" onClick={toggleStatus}>{run.status === 'completed' ? '恢复本合并场次' : '结束本合并场次'}</Button>}
      </Box>
      <Typography sx={{ mb: 2 }}>{run.scheduleDate} {run.timeSlot} {run.exactTime} · {run.court}</Typography>
      <Alert severity="info" sx={{ mb: 2 }}>按下列顺序连续打分，每位选手的成绩保存到其原年龄组。{usesMixedGenderLargeRanking(competition, groups[0]?.schedule?.name) ? '男子、女子分场上场，同年龄组男女共同排名和计算奖项。' : '成绩和奖项按年龄及性别分开计算。'}</Alert>
      <Box sx={{ minWidth: 0 }}>{displayGroups.map((group, groupIndex) => <Box key={`${group.schedule._id}-${groupIndex}`} component="section" sx={{ mb: 2, minWidth: 0 }}>
        <Typography variant="h6" sx={{ bgcolor: '#e3f2fd', p: 1.5, mb: 1, borderRadius: 1, overflowWrap: 'anywhere' }}>{group.schedule.name} · {run.gender === 'male' ? '男子' : '女子'}</Typography>
        {group.participants.map(participant => {
          const index = sequence++; const result = results[`${group.schedule._id}:${participant._id}`];
          const status = participant.checkInStatus || (participant.isCheckedIn ? 'checked' : 'not_checked');
          const score = Number(result?.score || 0);
          const eligible = status === 'checked' && canRankResult(result) && result?.status === 'verified' && score > 0 && !result?.details?.isAbsent && !participant.isTest;
          const rank = eligible ? getLargeTrampolineRank(group.scores.filter(canRankResult), score, participant.gender, competition, group.schedule.name) : '-';
          return <LargeTrampolineScoreRows key={participant._id} cardLayout participant={participant} initialResult={result} scheduleStatus={run.status === 'completed' ? 'completed' : group.schedule.status}
            canEdit onSave={(pid, data) => save(group.schedule._id, pid, data)} onCheckIn={(p, s) => checkIn(group.schedule._id, p, s)} canCheckIn={run.status !== 'completed'}
            isCheckInUpdating={updating === participant._id} index={index} displayNameContent={participant.name || participant.user?.name || '未知'}
            hideParticipantName={options.hideParticipantName} isChiefOrAdmin={chief} allowedIndex={allowedIndex} judgeCount={7} scoringType="large" currentRank={rank} checkInStatus={status} />;
        })}
      </Box>)}</Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, mt: 3 }}>
        <Box>{previous && <Button variant="outlined" onClick={() => navigate(scorePagePath(id, previous))}>上一个比赛项目：{previous.name}</Button>}</Box>
        <Box>{next && <Button variant="contained" color="secondary" onClick={() => navigate(scorePagePath(id, next))}>下一个比赛项目：{next.name}</Button>}</Box>
      </Box></>}
  </Container>;
}
