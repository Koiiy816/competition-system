import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Container,
  Dialog,
  DialogContent,
  DialogTitle,
  Pagination,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography
} from '@mui/material';
import PersonSearchIcon from '@mui/icons-material/PersonSearch';
import scheduleService from '../services/scheduleService';
import { compareCourts } from '../utils/courtSort';
import { sortSchedulesWithCombinedRuns } from '../utils/combinedRunSort';
import { combinedRunAsSchedule } from '../utils/trampolineCombinedRunRoster';

const normalizeCheckInStatus = (participant) => {
  if (!participant) return 'not_checked';
  if (['not_checked', 'checked', 'absent'].includes(participant.checkInStatus)) return participant.checkInStatus;
  return participant.isCheckedIn ? 'checked' : 'not_checked';
};

const checkInStatusOf = (participant) => {
  if (!participant?.isVirtualTeam || !Array.isArray(participant.teamMembers) || participant.teamMembers.length === 0) {
    return normalizeCheckInStatus(participant);
  }
  const statuses = participant.teamMembers.map(normalizeCheckInStatus);
  if (statuses.every((status) => status === 'checked')) return 'checked';
  if (statuses.every((status) => status === 'absent')) return 'absent';
  if (statuses.every((status) => status === 'not_checked')) return 'not_checked';
  return 'mixed';
};

const getScheduleCheckInMeta = (schedule) => {
  const participants = schedule?.participants || [];
  if (!participants.length) return { label: '暂无名单', detail: '0 人/队', bgcolor: '#f5f5f5', borderColor: '#bdbdbd', color: '#616161', badgeColor: '#757575' };
  const statuses = participants.map(checkInStatusOf);
  const finished = statuses.filter((status) => status === 'checked' || status === 'absent').length;
  if (finished === participants.length) return { label: '检录完成', detail: `已处理 ${finished}/${participants.length}`, bgcolor: '#e8f5e9', borderColor: '#81c784', color: '#2e7d32', badgeColor: '#2e7d32' };
  if (finished > 0 || statuses.includes('mixed')) return { label: '检录中', detail: `已处理 ${finished}/${participants.length}`, bgcolor: '#fff3e0', borderColor: '#ffb74d', color: '#e65100', badgeColor: '#ef6c00' };
  return { label: '待检录', detail: `待处理 ${participants.length} 人/队`, bgcolor: '#f1f5f9', borderColor: '#90a4ae', color: '#455a64', badgeColor: '#607d8b' };
};

const checkInPagePath = (competitionId, schedule) => schedule?.isCombinedRun
  ? `/competitions/${competitionId}/check-in/combined/${schedule._id}`
  : `/competitions/${competitionId}/check-in/${schedule._id}`;

const CompetitionCheckInPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const makeupMode = searchParams.get('makeup') === '1';
  const selectedCourt = searchParams.get('court') || '';
  const [loading, setLoading] = useState(true);
  const [schedules, setSchedules] = useState([]);
  const [error, setError] = useState('');
  const [datePage, setDatePage] = useState(() => {
    const savedPage = sessionStorage.getItem(`checkInDatePage_${id}_${selectedCourt || 'all'}`);
    return savedPage ? parseInt(savedPage, 10) : 1;
  });
  const [uncheckedOpen, setUncheckedOpen] = useState(false);
  const [uncheckedLoading, setUncheckedLoading] = useState(false);
  const [uncheckedError, setUncheckedError] = useState('');
  const [uncheckedRows, setUncheckedRows] = useState([]);
  const [uncheckedSearch, setUncheckedSearch] = useState('');

  useEffect(() => {
    sessionStorage.setItem(`checkInDatePage_${id}_${selectedCourt || 'all'}`, datePage.toString());
  }, [datePage, id, selectedCourt]);

  useEffect(() => {
    const savedPage = sessionStorage.getItem(`checkInDatePage_${id}_${selectedCourt || 'all'}`);
    setDatePage(savedPage ? parseInt(savedPage, 10) : 1);
  }, [id, selectedCourt]);

  useEffect(() => {
    const fetchSchedules = async () => {
      try {
        const [scheduleResponse, combinedRunsResponse] = await Promise.all([
          scheduleService.getSchedules(id, { limit: 1000 }),
          scheduleService.listTrampolineCombinedRuns(id)
        ]);
        const rawSchedules = scheduleResponse.data || [];
        const combinedRuns = combinedRunsResponse.data || [];
        const combinedScheduleIds = new Set(combinedRuns.flatMap((run) => (run.groups || []).map((group) => String(group.schedule))));
        const combinedSchedules = combinedRuns.map((run) => ({
          ...combinedRunAsSchedule(run, rawSchedules),
          isCombinedRun: true
        }));
        // 已进入合并场次的原项目没有自己的场地信息，检录页只展示合并场次卡片，避免漏项或重复检录。
        setSchedules([...rawSchedules.filter((schedule) => !combinedScheduleIds.has(String(schedule._id))), ...combinedSchedules]);
      } catch (err) {
        setError(err.message || '加载赛程失败');
      } finally {
        setLoading(false);
      }
    };

    fetchSchedules();
  }, [id]);

  const filteredUncheckedRows = useMemo(() => {
    const keyword = uncheckedSearch.trim().toLowerCase();
    if (!keyword) return uncheckedRows;
    return uncheckedRows.filter((row) => [row.name, row.schoolName, row.scheduleName, row.scheduleDate, row.court]
      .some((value) => String(value || '').toLowerCase().includes(keyword)));
  }, [uncheckedRows, uncheckedSearch]);

  const handleOpenUnchecked = async () => {
    setUncheckedOpen(true);
    setUncheckedLoading(true);
    setUncheckedError('');
    setUncheckedSearch('');
    setUncheckedRows([]);
    try {
      const detailedSchedules = await Promise.all(schedules.map(async (schedule) => {
        const response = await scheduleService.getSchedule(id, schedule._id);
        return response.data;
      }));
      // 只追踪已结束场次的漏检人员；尚未开始或正在进行的场次仍可正常检录，不列入补打名单。
      const rows = detailedSchedules
        .filter((schedule) => schedule.status === 'completed')
        .flatMap((schedule) => (schedule.participants || []).flatMap((participant) => {
        if (participant.isVirtualTeam && Array.isArray(participant.teamMembers)) {
          return participant.teamMembers
            .filter((member) => normalizeCheckInStatus(member) === 'not_checked')
            .map((member) => ({
              key: `${schedule._id}_${member._id}`,
              name: member.name,
              schoolName: member.schoolName || participant.schoolName,
              scheduleName: schedule.name,
              scheduleDate: schedule.scheduleDate,
              timeSlot: schedule.timeSlot,
              court: schedule.court
            }));
        }
        if (normalizeCheckInStatus(participant) !== 'not_checked') return [];
        return [{
          key: `${schedule._id}_${participant._id}`,
          name: participant.name || participant.teamName,
          schoolName: participant.schoolName,
          scheduleName: schedule.name,
          scheduleDate: schedule.scheduleDate,
          timeSlot: schedule.timeSlot,
          court: schedule.court
        }];
        })).sort((a, b) => String(a.scheduleDate || '').localeCompare(String(b.scheduleDate || '')) || compareCourts(a.court, b.court) || String(a.scheduleName || '').localeCompare(String(b.scheduleName || ''), 'zh-CN'));
      setUncheckedRows(rows);
    } catch (err) {
      setUncheckedError(err.message || '加载未检录选手失败');
    } finally {
      setUncheckedLoading(false);
    }
  };

  const handleMakeup = async (row) => {
    const [scheduleId, participantId] = String(row.key).split('_');
    await scheduleService.updateParticipantCheckInStatus(id, participantId, 'checked', scheduleId);
    navigate('/competitions/' + id + '/score/' + scheduleId + '?makeup=' + participantId);
  };

  if (loading) {
    return <Box sx={{ display: 'flex', justifyContent: 'center', mt: 4 }}><CircularProgress /></Box>;
  }

  if (error) {
    return <Container sx={{ mt: 4 }}><Alert severity="error">{error}</Alert></Container>;
  }

  const assigned = sortSchedulesWithCombinedRuns(schedules.filter(s => s.scheduleDate && s.timeSlot && s.court));
  const timeSlots = ['上午', '下午', '晚上'];
  const courts = [...new Set(assigned.map(s => s.court))].sort(compareCourts);
  const hasMultipleCourts = courts.length > 1;
  const activeCourt = hasMultipleCourts ? (courts.includes(selectedCourt) ? selectedCourt : '') : courts[0];
  const visibleSchedules = activeCourt ? assigned.filter((schedule) => schedule.court === activeCourt) : [];
  const visibleDates = [...new Set(visibleSchedules.map(s => s.scheduleDate))].sort();
  const totalPages = visibleDates.length;
  const safePage = Math.max(1, Math.min(datePage, totalPages || 1));
  const paginatedDates = visibleDates.slice(safePage - 1, safePage);

  const chooseCourt = (court) => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('court', court);
    setSearchParams(nextParams);
  };

  const clearCourt = () => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('court');
    setSearchParams(nextParams);
  };

  return (
    <Container maxWidth="xl" sx={{ mt: 4, mb: 4 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap', mb: 2 }}>
        <Box>
          <Typography variant="h4" component="h1" sx={{ fontWeight: 'bold' }}>{makeupMode ? '补打管理 - 未检录选手' : '参赛检录 - 场次选择'}</Typography>
          <Typography variant="body1" color="text.secondary" sx={{ mt: 1 }}>请选择要进入检录的比赛。进入后可按场次对参赛者进行检录。</Typography>
        </Box>
        <Button variant="contained" color="warning" startIcon={<PersonSearchIcon />} onClick={handleOpenUnchecked}>
          查看未检录选手
        </Button>
      </Box>

      {assigned.length === 0 ? (
        <Paper sx={{ p: 4, textAlign: 'center' }}><Typography variant="h6" color="text.secondary">暂无已排程的比赛日程。</Typography></Paper>
      ) : hasMultipleCourts && !activeCourt ? (
        <Box>
          <Alert severity="info" sx={{ mb: 3 }}>
            请先选择本次负责的场地，进入后只会显示该场地的比赛日程；需要时可返回此处切换场地。
          </Alert>
          <Typography variant="h5" sx={{ mb: 2, fontWeight: 'bold' }}>选择场地</Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 2 }}>
            {courts.map(court => {
              const courtSchedules = assigned.filter(schedule => schedule.court === court);
              const courtDates = [...new Set(courtSchedules.map(schedule => schedule.scheduleDate))].sort();
              const participantCount = courtSchedules.reduce((total, schedule) => total + (schedule.participants?.length || 0), 0);
              return <Paper key={court} variant="outlined" onClick={() => chooseCourt(court)} sx={{ p: 3, cursor: 'pointer', borderColor: 'primary.light', transition: '0.2s', '&:hover': { bgcolor: '#e8f5e9', transform: 'translateY(-2px)', boxShadow: 3 } }}>
                <Typography variant="h6" color="primary" sx={{ fontWeight: 'bold', mb: 1 }}>{court}</Typography>
                <Typography variant="body2" color="text.secondary">{courtSchedules.length} 个比赛项目 · {participantCount} 人/队</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{courtDates.join('、')}</Typography>
                <Button variant="contained" size="small" color="success" sx={{ mt: 2 }} onClick={(event) => { event.stopPropagation(); chooseCourt(court); }}>进入该场地</Button>
              </Paper>;
            })}
          </Box>
        </Box>
      ) : (
        <Box>
          {hasMultipleCourts && <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 3, gap: 2 }}>
            <Box><Typography variant="h5" sx={{ fontWeight: 'bold' }}>{activeCourt}</Typography><Typography variant="body2" color="text.secondary">仅显示该场地的比赛日程</Typography></Box>
            <Button variant="outlined" onClick={clearCourt}>切换场地</Button>
          </Box>}
          {paginatedDates.map(date => (
            <Box key={date} sx={{ mb: 5 }}>
              <Typography variant="h5" sx={{ mb: 2, fontWeight: 'bold' }}>{date}</Typography>
              <TableContainer component={Paper} variant="outlined">
                <Table sx={{ border: '1px solid #e0e0e0' }}><TableHead><TableRow sx={{ bgcolor: '#f5f5f5' }}>
                  <TableCell width="10%" sx={{ borderRight: '1px solid #e0e0e0', fontWeight: 'bold' }}>时间段</TableCell>
                  <TableCell align="center" sx={{ fontWeight: 'bold' }}>{activeCourt || '比赛项目'}</TableCell>
                </TableRow></TableHead><TableBody>{timeSlots.map(slot => {
                  const hasAnySchedule = visibleSchedules.some(s => s.scheduleDate === date && s.timeSlot === slot);
                  if (!hasAnySchedule) return null;
                  const cellSchedules = visibleSchedules.filter(s => s.scheduleDate === date && s.timeSlot === slot);
                  return <TableRow key={slot}><TableCell sx={{ borderRight: '1px solid #e0e0e0', fontWeight: 'bold', bgcolor: '#fafafa' }}>{slot}</TableCell><TableCell align="center" sx={{ verticalAlign: 'top' }}><Box sx={{ minHeight: '80px', p: 1 }}>{cellSchedules.map((s, index) => {
                    const checkInMeta = getScheduleCheckInMeta(s);
                    const participantSummary = s.participants?.length > 0 && s.participants[0].isVirtualTeam
                      ? `${s.participants.length}队 ${s.participants.reduce((acc, p) => acc + (p.teamMembers ? p.teamMembers.length : 0), 0)}人`
                      : `${s.participants?.length || 0}人`;
                    return <Paper key={s._id} elevation={1} onClick={() => navigate(checkInPagePath(id, s))} sx={{ p: 1.5, mb: 1.5, bgcolor: checkInMeta.bgcolor, border: `1px solid ${checkInMeta.borderColor}`, cursor: 'pointer', transition: '0.2s', '&:hover': { filter: 'brightness(.97)', transform: 'translateY(-2px)', boxShadow: 3 } }}><Typography variant="body2" sx={{ fontWeight: 'bold', color: checkInMeta.color, textAlign: 'left' }}><span style={{ display: 'inline-block', backgroundColor: checkInMeta.badgeColor, color: 'white', borderRadius: '4px', padding: '1px 6px', marginRight: '6px', fontSize: '0.85em' }}>{index + 1}</span>{s.isCombinedRun ? `${s.name}（合并场次）` : s.name}</Typography><Typography variant="caption" color="text.secondary" sx={{ display: 'block', textAlign: 'left' }}>{participantSummary} · {checkInMeta.label}（{checkInMeta.detail}）</Typography></Paper>;
                  })}</Box></TableCell></TableRow>;
                })}</TableBody></Table>
              </TableContainer>
            </Box>
          ))}
          {totalPages > 1 && <Box sx={{ display: 'flex', justifyContent: 'center', mt: 4, mb: 2 }}><Pagination count={totalPages} page={safePage} onChange={(e, v) => setDatePage(v)} color="primary" size="large" /></Box>}
        </Box>
      )}

      <Dialog open={uncheckedOpen} onClose={() => setUncheckedOpen(false)} maxWidth="lg" fullWidth>
        <DialogTitle>未检录选手</DialogTitle>
        <DialogContent dividers>
          <Alert severity="info" sx={{ mb: 2 }}>这里只显示已结束场次中仍未检录的选手。选手回来后，进入对应场次完成检录，即可补打。</Alert>
          <TextField fullWidth label="搜索姓名、单位、项目、日期或场地" value={uncheckedSearch} onChange={(event) => setUncheckedSearch(event.target.value)} sx={{ mb: 2 }} />
          {uncheckedError && <Alert severity="error" sx={{ mb: 2 }}>{uncheckedError}</Alert>}
          {uncheckedLoading ? <Box sx={{ display: 'flex', justifyContent: 'center', py: 5 }}><CircularProgress /></Box> : <TableContainer component={Paper} variant="outlined"><Table size="small"><TableHead><TableRow sx={{ bgcolor: '#f5f5f5' }}><TableCell>姓名</TableCell><TableCell>单位</TableCell><TableCell>比赛项目</TableCell><TableCell>日期 / 时段</TableCell><TableCell>场地</TableCell>{makeupMode && <TableCell>补打</TableCell>}</TableRow></TableHead><TableBody>{filteredUncheckedRows.map(row => <TableRow key={row.key}><TableCell>{row.name || '-'}</TableCell><TableCell>{row.schoolName || '-'}</TableCell><TableCell>{row.scheduleName || '-'}</TableCell><TableCell>{[row.scheduleDate, row.timeSlot].filter(Boolean).join(' ') || '-'}</TableCell><TableCell>{row.court || '-'}</TableCell>{makeupMode && <TableCell><Button size="small" variant="contained" onClick={() => handleMakeup(row)}>回来检录并补打</Button></TableCell>}</TableRow>)}{!filteredUncheckedRows.length && <TableRow><TableCell colSpan={5} align="center">目前没有未检录选手</TableCell></TableRow>}</TableBody></Table></TableContainer>}
        </DialogContent>
      </Dialog>
    </Container>
  );
};

export default CompetitionCheckInPage;
