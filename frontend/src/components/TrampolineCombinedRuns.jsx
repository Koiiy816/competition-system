import React, { useEffect, useState } from 'react';
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, List, ListItem, ListItemText, MenuItem, Paper, TextField, Typography } from '@mui/material';
import scheduleService from '../services/scheduleService';
import { trampolineGenderGroup } from '../utils/trampolineResultGrouping';
import { groupedPerformanceOrder, getCombinedRunOrder } from '../utils/trampolineCombinedRunRoster';

const message = error => error?.response?.data?.message || error?.message || '操作失败';
const move = (items, index, offset) => {
  const next = [...items]; const target = index + offset;
  if (target >= 0 && target < next.length) [next[index], next[target]] = [next[target], next[index]];
  return next;
};

export default function TrampolineCombinedRuns({ competitionId, schedules, competition, canEdit, navigate, onRunsChange, runs }) {
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const refresh = async () => { const data = (await scheduleService.listTrampolineCombinedRuns(competitionId)).data || []; onRunsChange?.(data); };
  useEffect(() => { refresh().catch(e => setError(message(e))); }, [competitionId]);
  const byId = new Map(schedules.map(s => [String(s._id), s]));
  const candidates = schedules.filter(s => /大网/.test(s.name || ''));
  const set = changes => setDraft(current => {
    if (!changes.groups) return { ...current, ...changes };
    const available = groupedPerformanceOrder(changes.groups);
    if (current.orderMode !== 'mixed') return { ...current, ...changes, performanceOrder: available };
    const keys = new Set(available.map(item => `${item.schedule}:${item.participant}`));
    const previous = (current.performanceOrder || []).filter(item => keys.has(`${item.schedule}:${item.participant}`));
    const seen = new Set(previous.map(item => `${item.schedule}:${item.participant}`));
    return { ...current, ...changes, performanceOrder: [...previous, ...available.filter(item => !seen.has(`${item.schedule}:${item.participant}`))] };
  });
  const start = run => {
    setError('');
    setDraft(run ? { ...run, groups: run.groups.map(g => ({ schedule: String(g.schedule), participants: g.participants.map(String) })), performanceOrder: getCombinedRunOrder(run), version: run.__v }
      : { name: '', gender: 'male', scheduleDate: competition?.startDate?.slice(0, 10) || '', timeSlot: '下午', exactTime: '', court: '', groups: [], orderMode: 'grouped', performanceOrder: [] });
  };
  const toggle = schedule => {
    const id = String(schedule._id);
    if (draft.groups.some(g => g.schedule === id)) return set({ groups: draft.groups.filter(g => g.schedule !== id) });
    const label = draft.gender === 'male' ? '男子' : '女子';
    const participants = (schedule.participants || []).filter(p => trampolineGenderGroup(p.gender) === label).map(p => String(p._id));
    set({ groups: [...draft.groups, { schedule: id, participants }] });
  };
  const save = async () => {
    setSaving(true); setError('');
    try { await scheduleService.saveTrampolineCombinedRun(competitionId, draft, draft._id); setDraft(null); await refresh(); }
    catch (e) { setError(message(e)); } finally { setSaving(false); }
  };
  const remove = async run => {
    if (!window.confirm(`确定解除“${run.name}”吗？原赛程名单会保留。`)) return;
    try { await scheduleService.deleteTrampolineCombinedRun(competitionId, run._id); await refresh(); } catch (e) { setError(message(e)); }
  };
  return <Box sx={{ mb: 2 }}>
    {canEdit && <Button variant="outlined" color="secondary" onClick={() => start(null)}>创建大网合并场次</Button>}
    {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
    {runs.map(run => <Paper key={run._id} variant="outlined" sx={{ p: 2, mt: 1 }}>
      <Typography fontWeight="bold">{run.name} · {run.gender === 'male' ? '男子' : '女子'} · {run.status === 'completed' ? '已结束' : '进行中'}</Typography>
      <Typography variant="body2">{run.scheduleDate} {run.timeSlot} {run.exactTime} · {run.court} · {run.orderMode === 'mixed' ? '跨组混排' : run.groups.map(g => byId.get(String(g.schedule))?.name || '原赛程已不存在').join(' → ')}</Typography>
      {run.groups.map(group => {
        const schedule = byId.get(String(group.schedule));
        const included = new Set(group.participants.map(String));
        const missing = (schedule?.participants || []).filter(p => trampolineGenderGroup(p.gender) === (run.gender === 'male' ? '男子' : '女子') && !included.has(String(p._id)));
        const removed = group.participants.filter(pid => !(schedule?.participants || []).some(p => String(p._id) === String(pid)));
        return (missing.length || removed.length) ? <Alert key={String(group.schedule)} severity="warning">{schedule?.name || '原赛程'}：{missing.length ? `${missing.length} 名新选手未加入场次（${missing.map(p => p.name || '未命名').join('、')}）。` : ''}{removed.length ? `${removed.length} 名选手已不在原名单。` : ''}请编辑场次核对。</Alert> : null;
      })}
      {canEdit && <><Button size="small" onClick={() => start(run)}>编辑顺序及日程</Button><Button size="small" color="error" onClick={() => remove(run)}>解除合并</Button></>}
      <Button size="small" onClick={() => navigate(`/competitions/${competitionId}/combined-score/${run._id}`)}>进入合并打分</Button>
    </Paper>)}
    <Dialog open={Boolean(draft)} onClose={() => !saving && setDraft(null)} fullWidth maxWidth="md">
      <DialogTitle>{draft?._id ? '编辑大网合并场次' : '创建大网合并场次'}</DialogTitle>
      {draft && <DialogContent dividers>
        <Alert severity="info">只安排现场出场顺序；成绩保留在原年龄组，并按性别分别排名。选手名单按原出场顺序初始生成，可在下方调整。</Alert>
        {error && <Alert severity="error">{error}</Alert>}
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 2, my: 2 }}>
          <TextField label="场次名称" value={draft.name} onChange={e => set({ name: e.target.value })} />
          <TextField select label="性别" value={draft.gender} disabled={Boolean(draft._id)} onChange={e => set({ gender: e.target.value, groups: [] })}><MenuItem value="male">男子</MenuItem><MenuItem value="female">女子</MenuItem></TextField>
          <TextField type="date" label="日期" InputLabelProps={{ shrink: true }} value={draft.scheduleDate} onChange={e => set({ scheduleDate: e.target.value })} />
          <TextField select label="时间段" value={draft.timeSlot} onChange={e => set({ timeSlot: e.target.value })}>{['上午', '下午', '晚上'].map(s => <MenuItem key={s} value={s}>{s}</MenuItem>)}</TextField>
          <TextField label="场地" value={draft.court} onChange={e => set({ court: e.target.value })} />
          <TextField label="具体时间（选填）" value={draft.exactTime} onChange={e => set({ exactTime: e.target.value })} />
        </Box>
        <Typography fontWeight="bold">选择年龄组</Typography>
        <List dense>{candidates.map(s => <ListItem key={s._id}><Checkbox checked={draft.groups.some(g => g.schedule === String(s._id))} onChange={() => toggle(s)} /><ListItemText primary={s.name} /></ListItem>)}</List>
        <TextField select fullWidth label="出场排序方式" value={draft.orderMode || 'grouped'} onChange={e => set({ orderMode: e.target.value })} sx={{ mb: 2 }}>
          <MenuItem value="grouped">按年龄组依次上场</MenuItem><MenuItem value="mixed">跨年龄组混排</MenuItem>
        </TextField>
        {draft.orderMode === 'mixed' && <Paper variant="outlined" sx={{ p: 1, mt: 1 }}>
          <Alert severity="info">同一性别的选手按以下顺序上场，成绩仍归原年龄组；新增选手可在下方加入。</Alert>
          <Button size="small" onClick={() => { const shuffled = [...draft.performanceOrder]; for (let i = shuffled.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; } set({ performanceOrder: shuffled }); }}>随机打乱</Button>
          {draft.performanceOrder.map((entry, index) => { const schedule = byId.get(entry.schedule); const person = (schedule?.participants || []).find(p => String(p._id) === entry.participant); return <Box key={`${entry.schedule}:${entry.participant}`} sx={{ display: 'flex', alignItems: 'center' }}>
            <Typography variant="body2" sx={{ flex: 1 }}>{index + 1}. {person?.name || '选手已不在原名单'} · {schedule?.name || '原赛程已不存在'}</Typography>
            <Button size="small" disabled={!index} onClick={() => set({ performanceOrder: move(draft.performanceOrder, index, -1) })}>上移</Button><Button size="small" disabled={index === draft.performanceOrder.length - 1} onClick={() => set({ performanceOrder: move(draft.performanceOrder, index, 1) })}>下移</Button>
          </Box>; })}
        </Paper>}
        <Typography fontWeight="bold">{draft.orderMode === 'mixed' ? '管理各组名单' : '现场顺序（先年龄组，再选手）'}</Typography>
        {draft.groups.map((group, index) => {
          const schedule = byId.get(group.schedule); const participants = new Map((schedule?.participants || []).map(p => [String(p._id), p]));
          return <Paper key={group.schedule} variant="outlined" sx={{ p: 1, mt: 1 }}>
            <Box><b>{index + 1}. {schedule?.name || '原赛程已不存在'}</b>{draft.orderMode !== 'mixed' && <><Button size="small" disabled={!index} onClick={() => set({ groups: move(draft.groups, index, -1) })}>上移组别</Button><Button size="small" disabled={index === draft.groups.length - 1} onClick={() => set({ groups: move(draft.groups, index, 1) })}>下移组别</Button></>}</Box>
            {!group.participants.length && <Alert severity="warning">该组没有所选性别的选手，请取消选择或核对报名资料。</Alert>}
            {(schedule?.participants || []).filter(p => trampolineGenderGroup(p.gender) === (draft.gender === 'male' ? '男子' : '女子') && !group.participants.includes(String(p._id))).map(p => <Button key={p._id} size="small" onClick={() => set({ groups: draft.groups.map((g, i) => i === index ? { ...g, participants: [...g.participants, String(p._id)] } : g) })}>加入新选手：{p.name}</Button>)}
            {group.participants.map((pid, pi) => <Box key={pid} sx={{ display: 'flex', alignItems: 'center' }}><Typography variant="body2" sx={{ flex: 1 }}>{pi + 1}. {participants.get(pid)?.name || '选手已不在原名单，请取消该组并重新选择'}</Typography>
              {draft.orderMode !== 'mixed' && <><Button size="small" disabled={!pi} onClick={() => set({ groups: draft.groups.map((g, i) => i === index ? { ...g, participants: move(g.participants, pi, -1) } : g) })}>上移</Button>
              <Button size="small" disabled={pi === group.participants.length - 1} onClick={() => set({ groups: draft.groups.map((g, i) => i === index ? { ...g, participants: move(g.participants, pi, 1) } : g) })}>下移</Button></>}{!participants.has(pid) && <Button size="small" color="error" onClick={() => set({ groups: draft.groups.map((g, i) => i === index ? { ...g, participants: g.participants.filter(id => id !== pid) } : g) })}>移除失效名单</Button>}</Box>)}
          </Paper>;
        })}
      </DialogContent>}
      <DialogActions><Button onClick={() => setDraft(null)} disabled={saving}>取消</Button><Button variant="contained" onClick={save} disabled={saving || !draft || draft.groups.length < 2}>保存场次</Button></DialogActions>
    </Dialog>
  </Box>;
}
