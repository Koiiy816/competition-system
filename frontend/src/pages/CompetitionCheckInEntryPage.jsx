import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Container,
  Paper,
  Snackbar,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import scheduleService from '../services/scheduleService';
import { sortScoreNavigation } from '../utils/combinedRunSort';
import { combinedRunAsSchedule } from '../utils/trampolineCombinedRunRoster';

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

const getStatusMeta = (status) => {
  switch (status) {
    case 'checked':
      return { label: '已检录', color: 'success' };
    case 'absent':
      return { label: '缺席', color: 'error' };
    case 'mixed':
      return { label: '状态不一致', color: 'warning' };
    default:
      return { label: '未检录', color: 'warning' };
  }
};

const formatDateTime = (value) => {
  if (!value) return '-';
  return new Date(value).toLocaleString('zh-CN');
};

// 检录接口返回的是服务端刚写入成功的参赛者资料。只合并检录相关字段，
// 避免因局部响应缺少赛程展示字段而覆盖当前列表内容。
const mergeCheckInFields = (participant, updatedParticipant) => {
  if (!updatedParticipant) return participant;

  const checkInFields = [
    'isCheckedIn',
    'checkInStatus',
    'checkedInAt',
    'checkedInBy',
    'absentAt',
    'absentBy',
    'updatedAt'
  ];

  return checkInFields.reduce((nextParticipant, field) => (
    Object.prototype.hasOwnProperty.call(updatedParticipant, field)
      ? { ...nextParticipant, [field]: updatedParticipant[field] }
      : nextParticipant
  ), participant);
};

const checkInPagePath = (competitionId, item) => item?.isCombinedRun
  ? `/competitions/${competitionId}/check-in/combined/${item._id}`
  : `/competitions/${competitionId}/check-in/${item._id}`;

const CompetitionCheckInEntryPage = () => {
  const { id, scheduleId, runId } = useParams();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [savingIds, setSavingIds] = useState([]);
  const pendingRequests = useRef(new Set());
  const listRef = useRef(null);
  const viewportRef = useRef(null);
  const [schedule, setSchedule] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [search, setSearch] = useState('');
  const [prevSchedule, setPrevSchedule] = useState(null);
  const [nextSchedule, setNextSchedule] = useState(null);

  // 在每次局部更新前记录当时的位置，避免列表布局变化使视口跳动。
  // 在响应返回时重新捕获，保留等待期间用户自己滚动到的新位置。
  const preserveViewport = () => {
    const positions = [];
    let element = listRef.current;
    while (element) {
      positions.push({ element, top: element.scrollTop, left: element.scrollLeft });
      element = element.parentElement;
    }
    viewportRef.current = positions;
  };

  useLayoutEffect(() => {
    const positions = viewportRef.current;
    viewportRef.current = null;
    positions?.forEach(({ element, top, left }) => {
      if (element.scrollTop !== top) element.scrollTop = top;
      if (element.scrollLeft !== left) element.scrollLeft = left;
    });
  });

  const fetchSchedule = async () => {
    try {
      setLoading(true);
      const combinedRunsResponse = await scheduleService.listTrampolineCombinedRuns(id);
      const combinedRuns = combinedRunsResponse.data || [];
      let currentSchedule;
      if (runId) {
        const run = combinedRuns.find((item) => String(item._id) === String(runId));
        if (!run) throw new Error('合并检录场次不存在或已解除');
        const sourceSchedules = await Promise.all((run.groups || []).map((group) => scheduleService.getSchedule(id, group.schedule).then((response) => response.data)));
        currentSchedule = { ...combinedRunAsSchedule(run, sourceSchedules), isCombinedRun: true };
      } else {
        const res = await scheduleService.getSchedule(id, scheduleId);
        currentSchedule = res.data;
      }
      setSchedule(currentSchedule);
      setError('');
      setPrevSchedule(null);
      setNextSchedule(null);
      const currentCourt = currentSchedule?.court;
      if (currentCourt) {
        const navigationResponse = await scheduleService.getScheduleNavigation(id, currentCourt);
        const courtSchedules = sortScoreNavigation([
          ...(navigationResponse?.data || []),
          ...combinedRuns.map((run) => ({ ...run, isCombinedRun: true }))
        ], currentCourt);
        const currentIndex = courtSchedules.findIndex((item) => (
          runId
            ? item.isCombinedRun && String(item._id) === String(runId)
            : !item.isCombinedRun && String(item._id) === String(scheduleId)
        ));
        if (currentIndex > 0) setPrevSchedule(courtSchedules[currentIndex - 1]);
        if (currentIndex >= 0 && currentIndex < courtSchedules.length - 1) setNextSchedule(courtSchedules[currentIndex + 1]);
      }
    } catch (err) {
      setError(err.message || '加载检录场次失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSchedule();
  }, [id, scheduleId, runId]);

  const rows = useMemo(() => {
    const participants = schedule?.participants || [];
    const keyword = search.trim().toLowerCase();

    return participants.filter(participant => {
      if (!keyword) return true;

      const fields = [
        participant.name,
        participant.teamName,
        participant.schoolName,
        ...(participant.teamMembers || []).map(member => member.name)
      ].filter(Boolean).join(' ').toLowerCase();

      return fields.includes(keyword);
    });
  }, [schedule, search]);

  const summary = useMemo(() => {
    const participants = schedule?.participants || [];
    const total = participants.length;
    let checked = 0;
    let absent = 0;
    let mixed = 0;

    participants.forEach(participant => {
      const status = getParticipantCheckInStatus(participant);
      if (status === 'checked') {
        checked += 1;
      } else if (status === 'absent') {
        absent += 1;
      } else if (status === 'mixed') {
        mixed += 1;
      }
    });

    return {
      total,
      checked,
      absent,
      mixed,
      unchecked: total - checked - absent - mixed
    };
  }, [schedule]);

  const handleUpdateStatus = async (participant, status) => {
    if (pendingRequests.current.has(participant._id)) return;
    pendingRequests.current.add(participant._id);
    const messageMap = {
      not_checked: '已恢复为未检录',
      checked: '已标记为已检录',
      absent: '已标记为缺席'
    };

    try {
      preserveViewport();
      setSavingIds(current => [...current, participant._id]);
      setError('');
      setSuccess('');
      const sourceScheduleId = participant.combinedSourceScheduleId || scheduleId;
      const response = await scheduleService.updateParticipantCheckInStatus(id, participant._id, status, sourceScheduleId);
      preserveViewport();
      const updatedParticipants = Array.isArray(response.data) ? response.data : [response.data];
      const updatesById = new Map(updatedParticipants.filter(Boolean).map(item => [item._id, item]));

      // 仅使用接口成功后的服务端返回值更新本地列表：个人项目更新当前行，
      // 集体项目则同步更新该队伍内所有被服务端更新的队员。
      setSchedule(currentSchedule => {
        if (!currentSchedule) return currentSchedule;

        return {
          ...currentSchedule,
          participants: (currentSchedule.participants || []).map(currentParticipant => {
            const currentUpdate = updatesById.get(currentParticipant._id);
            const mergedParticipant = mergeCheckInFields(currentParticipant, currentUpdate);

            if (!currentParticipant.isVirtualTeam) return mergedParticipant;

            return {
              ...mergedParticipant,
              teamMembers: (currentParticipant.teamMembers || []).map(member => (
                mergeCheckInFields(member, updatesById.get(member._id))
              ))
            };
          })
        };
      });
      setSuccess(messageMap[status] || '检录状态已更新');
    } catch (err) {
      preserveViewport();
      setError(err.message || '更新检录状态失败');
    } finally {
      pendingRequests.current.delete(participant._id);
      setSavingIds(current => current.filter(item => item !== participant._id));
    }
  };

  if (loading) {
    return <Box sx={{ display: 'flex', justifyContent: 'center', mt: 4 }}><CircularProgress /></Box>;
  }

  if (!schedule) {
    return <Container sx={{ mt: 4 }}><Alert severity="error">{error || '未找到该检录场次'}</Alert></Container>;
  }

  return (
    <Container maxWidth="xl" sx={{ mt: 4, mb: 4 }}>
      <Button
        startIcon={<ArrowBackIcon />}
        onClick={() => navigate(`/competitions/${id}/check-in`)}
        sx={{ mb: 2 }}
      >
        返回场次选择
      </Button>

      <Typography variant="h4" sx={{ fontWeight: 'bold', mb: 1 }}>
        场次检录
      </Typography>
      <Typography variant="h6" sx={{ mb: 2 }}>
        {schedule.name}
      </Typography>

      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 3 }}>
        {schedule.scheduleDate && <Chip label={schedule.scheduleDate} />}
        {schedule.timeSlot && <Chip label={schedule.timeSlot} color="secondary" />}
        {schedule.court && <Chip label={schedule.court} color="info" />}
        <Chip label={`共 ${summary.total} 项`} />
        <Chip label={`已检录 ${summary.checked}`} color="success" variant="outlined" />
        <Chip label={`缺席 ${summary.absent}`} color="error" variant="outlined" />
        <Chip label={`未检录 ${summary.unchecked}`} color="warning" variant="outlined" />
        {summary.mixed > 0 && (
          <Chip label={`待处理 ${summary.mixed}`} color="warning" />
        )}
      </Box>

      <Snackbar open={Boolean(error || success)} autoHideDuration={4000}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        onClose={(_, reason) => { if (reason !== 'clickaway') { setError(''); setSuccess(''); } }}>
        <Alert severity={error ? 'error' : 'success'} variant="filled"
          onClose={() => { setError(''); setSuccess(''); }}>{error || success}</Alert>
      </Snackbar>

      <Paper sx={{ p: 2, mb: 2 }}>
        <TextField
          fullWidth
          label="搜索参赛者、队伍或单位"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </Paper>

      <TableContainer ref={listRef} component={Paper} variant="outlined">
        <Table>
          <TableHead>
            <TableRow sx={{ bgcolor: '#f5f5f5' }}>
              <TableCell width="6%">编号</TableCell>
              <TableCell width="30%">参赛者 / 队伍</TableCell>
              <TableCell width="18%">单位</TableCell>
              <TableCell width="12%">类型</TableCell>
              <TableCell width="12%">检录状态</TableCell>
              <TableCell width="12%">检录时间</TableCell>
              <TableCell width="10%">操作</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((participant, index) => {
              const status = getParticipantCheckInStatus(participant);
              const statusMeta = getStatusMeta(status);
              const checkInTime = participant.isVirtualTeam
                ? formatDateTime(
                    (participant.teamMembers || []).reduce((latest, member) => {
                      const status = normalizeCheckInStatus(member);
                      const attendanceAt = status === 'absent' ? member.absentAt : member.checkedInAt;
                      if (!attendanceAt) return latest;
                      const currentTime = new Date(attendanceAt).getTime();
                      return !latest || currentTime > latest ? currentTime : latest;
                    }, null)
                  )
                : formatDateTime(status === 'absent' ? participant.absentAt : participant.checkedInAt);

              return (
                <TableRow key={participant._id} hover>
                  <TableCell>{index + 1}</TableCell>
                  <TableCell>
                    <Typography variant="body2" sx={{ fontWeight: 'bold' }}>
                      {participant.isVirtualTeam ? (participant.teamName || participant.schoolName || participant.name) : participant.name}
                    </Typography>
                    {participant.combinedAgeGroup && <Typography variant="caption" color="text.secondary">{participant.combinedAgeGroup}</Typography>}
                    {participant.isVirtualTeam && participant.teamMembers?.length > 0 && (
                      <Typography variant="caption" color="text.secondary">
                        成员：{participant.teamMembers.map(member => member.name).join('、')}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>{participant.schoolName || '-'}</TableCell>
                  <TableCell>
                    <Chip
                      size="small"
                      label={participant.isVirtualTeam ? '集体项目' : '个人项目'}
                      color={participant.isVirtualTeam ? 'secondary' : 'primary'}
                      variant="outlined"
                    />
                  </TableCell>
                  <TableCell>
                    <Chip size="small" label={statusMeta.label} color={statusMeta.color} />
                  </TableCell>
                  <TableCell>{checkInTime}</TableCell>
                  <TableCell>
                    <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                      <Button
                        size="small"
                        variant={status === 'not_checked' ? 'contained' : 'outlined'}
                        color="warning"
                        disabled={savingIds.includes(participant._id) || status === 'not_checked'}
                        onClick={() => handleUpdateStatus(participant, 'not_checked')}
                      >
                        未检录
                      </Button>
                      <Button
                        size="small"
                        variant={status === 'checked' ? 'contained' : 'outlined'}
                        color="success"
                        disabled={savingIds.includes(participant._id) || status === 'checked'}
                        onClick={() => handleUpdateStatus(participant, 'checked')}
                      >
                        已检录
                      </Button>
                      <Button
                        size="small"
                        variant={status === 'absent' ? 'contained' : 'outlined'}
                        color="error"
                        disabled={savingIds.includes(participant._id) || status === 'absent'}
                        onClick={() => handleUpdateStatus(participant, 'absent')}
                      >
                        缺席
                      </Button>
                    </Box>
                  </TableCell>
                </TableRow>
              );
            })}

            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} align="center">
                  暂无符合条件的参赛者
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>

      <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, mt: 3 }}>
        <Box>
          {prevSchedule && <Button variant="outlined" color="primary" onClick={() => navigate(checkInPagePath(id, prevSchedule))} sx={{ px: 4, py: 1.5, fontSize: '1.05rem', fontWeight: 'bold', boxShadow: 1 }}>
            上一个比赛项目：{prevSchedule.name}
          </Button>}
        </Box>
        <Box>
          {nextSchedule && <Button variant="contained" color="secondary" onClick={() => navigate(checkInPagePath(id, nextSchedule))} sx={{ px: 4, py: 1.5, fontSize: '1.05rem', fontWeight: 'bold', boxShadow: 3 }}>
            下一个比赛项目：{nextSchedule.name}
          </Button>}
        </Box>
      </Box>
    </Container>
  );
};

export default CompetitionCheckInEntryPage;
