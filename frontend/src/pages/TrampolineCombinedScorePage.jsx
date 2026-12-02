import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, Box, Button, CircularProgress, Container, Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { LargeTrampolineScoreRows } from './CompetitionScoreEntryPage';
import scheduleService from '../services/scheduleService';
import resultService from '../services/resultService';
import competitionService from '../services/competitionService';
import { useAuth } from '../contexts/AuthContext';
import { getTrampolineJudgeIndex, getTrampolineScoringOptions } from '../utils/trampolineRegistration';
import { trampolineGenderGroup } from '../utils/trampolineResultGrouping';

export default function TrampolineCombinedScorePage() {
  const { id, runId } = useParams(); const navigate = useNavigate(); const { user } = useAuth();
  const [run, setRun] = useState(null); const [competition, setCompetition] = useState(null);
  const [groups, setGroups] = useState([]); const [results, setResults] = useState({});
  const [error, setError] = useState(''); const [loading, setLoading] = useState(true); const [updating, setUpdating] = useState('');
  const chief = user?.roles?.some(role => ['admin', 'chief_referee'].includes(role));
  const allowedIndex = chief ? -1 : getTrampolineJudgeIndex(user, 'large');
  const load = useCallback(async (initial = false) => {
    try {
      const list = await scheduleService.listTrampolineCombinedRuns(id);
      const current = (list.data || []).find(item => item._id === runId);
      if (!current) throw new Error('合并场次不存在或已解除');
      const data = await Promise.all(current.groups.map(async group => {
        const [schedule, score] = await Promise.all([scheduleService.getSchedule(id, group.schedule), resultService.getResults(id, { scheduleId: group.schedule, limit: 1000 })]);
        const byId = new Map((schedule.data.participants || []).map(p => [String(p._id), p]));
        const participants = group.participants.map(pid => byId.get(String(pid)));
        if (participants.some(p => !p)) throw new Error(`“${schedule.data.name}”名单已变更，请联系管理员核对合并场次`);
        if (participants.some(p => trampolineGenderGroup(p.gender) !== (current.gender === 'male' ? '男子' : '女子'))) throw new Error(`“${schedule.data.name}”的选手性别已变更，请联系管理员核对合并场次`);
        return { schedule: schedule.data, participants, scores: score.data || [] };
      }));
      const comp = initial ? (await competitionService.getScoreContext(id)).data : null;
      setRun(current); setGroups(data); if (comp) setCompetition(comp);
      setResults(Object.fromEntries(data.flatMap(g => g.scores.map(r => [`${g.schedule._id}:${r.participant?._id || r.participant}`, r]))));
      setError('');
    } catch (e) { setError(e?.response?.data?.message || e.message || '加载失败'); setGroups([]); }
    finally { setLoading(false); }
  }, [id, runId]);
  useEffect(() => { load(true); const timer = window.setInterval(() => load(), 5000); return () => window.clearInterval(timer); }, [load]);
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
  if (loading) return <Container sx={{ mt: 4 }}><CircularProgress /></Container>;
  const options = getTrampolineScoringOptions(competition, groups[0]?.schedule);
  let sequence = 0;
  return <Container maxWidth={false} sx={{ mt: 3, mb: 4 }}>
    <Button onClick={() => navigate(`/competitions/${id}/score`)}>返回场次选择</Button>
    {error && <Alert severity="error" sx={{ my: 2 }}>{error}</Alert>}
    {run && <><Typography variant="h4" sx={{ my: 2 }}>{run.name} · {run.status === 'completed' ? '已结束' : '进行中'}</Typography>
      {chief && <Button variant="outlined" onClick={toggleStatus} sx={{ mb: 2 }}>{run.status === 'completed' ? '恢复本合并场次' : '结束本合并场次'}</Button>}
      <Typography sx={{ mb: 2 }}>{run.scheduleDate} {run.timeSlot} {run.exactTime} · {run.court}</Typography>
      <Alert severity="info" sx={{ mb: 2 }}>按下列顺序连续打分，每位选手的成绩保存到其原年龄组。成绩和奖项按年龄及性别分开计算。</Alert>
      <TableContainer component={Paper}><Table sx={{ minWidth: 1600 }}><TableHead><TableRow>
        <TableCell>序号</TableCell>{!options.hideParticipantName && <TableCell>姓名</TableCell>}<TableCell>代表队/学校</TableCell><TableCell>检录状态</TableCell><TableCell>套次</TableCell>
        {(options.judgeLabels || []).map((label, index) => <TableCell key={index} align="center">{label}</TableCell>)}
        <TableCell align="center">裁判长扣分</TableCell>{chief && <><TableCell align="center">套次得分</TableCell><TableCell align="center">两套总分</TableCell><TableCell align="center">排名</TableCell></>}<TableCell>操作</TableCell>
      </TableRow></TableHead><TableBody>{groups.map(group => <React.Fragment key={group.schedule._id}>
        <TableRow><TableCell colSpan={20} sx={{ bgcolor: '#e3f2fd', fontWeight: 'bold' }}>{group.schedule.name} · {run.gender === 'male' ? '男子' : '女子'}</TableCell></TableRow>
        {group.participants.map(participant => {
          const index = sequence++; const result = results[`${group.schedule._id}:${participant._id}`];
          const status = participant.checkInStatus || (participant.isCheckedIn ? 'checked' : 'not_checked');
          const score = Number(result?.score || 0);
          const eligible = result?.status === 'verified' && score > 0 && !result?.details?.isAbsent && !participant.isTest;
          const rank = eligible ? 1 + group.scores.filter(row => row.status === 'verified' && !row.details?.isAbsent && !row.participant?.isTest && trampolineGenderGroup(row.participant?.gender) === trampolineGenderGroup(participant.gender) && Number(row.score) > score).length : '-';
          return <LargeTrampolineScoreRows key={participant._id} participant={participant} initialResult={result} scheduleStatus={run.status === 'completed' ? 'completed' : group.schedule.status}
            canEdit onSave={(pid, data) => save(group.schedule._id, pid, data)} onCheckIn={(p, s) => checkIn(group.schedule._id, p, s)} canCheckIn={run.status !== 'completed'}
            isCheckInUpdating={updating === participant._id} index={index} displayNameContent={participant.name || participant.user?.name || '未知'}
            hideParticipantName={options.hideParticipantName} isChiefOrAdmin={chief} allowedIndex={allowedIndex} judgeCount={7} scoringType="large" currentRank={rank} checkInStatus={status} />;
        })}
      </React.Fragment>)}</TableBody></Table></TableContainer></>}
  </Container>;
}
