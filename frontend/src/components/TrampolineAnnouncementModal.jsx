import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import PrintIcon from '@mui/icons-material/Print';
import { BOOKLET_SIGNATURES_KEY, loadBookletSignatures, newSignatureGroup, newSignatureSlot } from '../utils/bookletSignatures';
import { isTrampolineRoutineSchedule } from '../utils/trampolineAwards';

const scoreOf = result => Number(result?.finalScore ?? result?.score ?? 0) || 0;
const personOf = participant => participant?.isVirtualTeam ? (participant.teamMembers || []).map(item => item.name).filter(Boolean).join('、') : participant?.teamName || participant?.name || participant?.user?.name || '未知';
const unitOf = participant => participant?.schoolName || participant?.teamName || participant?.user?.schoolName || '-';
const participantNameLines = participant => {
  const names = participant?.isVirtualTeam ? (participant.teamMembers || []).map(item => item.name).filter(Boolean) : [];
  if (!names.length) return personOf(participant);
  return names.reduce((lines, name, index) => {
    const line = Math.floor(index / 3);
    if (!lines[line]) lines[line] = [];
    lines[line].push(name);
    return lines;
  }, []).map((line, index, all) => <React.Fragment key={`${line.join('-')}-${index}`}>{line.join('、')}{index < all.length - 1 && <br />}</React.Fragment>);
};
const chineseRank = rank => {
  const value = Number(rank); if (!Number.isInteger(value) || value < 1) return '';
  const names = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  return value < 10 ? `第${names[value]}名` : `第${value}名`;
};

export default function TrampolineAnnouncementModal({ open, onClose, competition, scheduleName, results = [], type = 'rank' }) {
  const [signatureGroups, setSignatureGroups] = useState(loadBookletSignatures);
  const [uploadError, setUploadError] = useState('');
  useEffect(() => { try { localStorage.setItem(BOOKLET_SIGNATURES_KEY, JSON.stringify(signatureGroups)); } catch { /* The preview still works for this session. */ } }, [signatureGroups]);
  const rows = useMemo(() => results.filter(row => !row.participant?.isTest).sort((left, right) => Number(Boolean(left.details?.isAbsent)) - Number(Boolean(right.details?.isAbsent)) || scoreOf(right) - scoreOf(left)), [results]);
  const routine = isTrampolineRoutineSchedule(scheduleName);
  const updateGroup = (id, update) => setSignatureGroups(current => current.map(group => group.id === id ? update(group) : group));
  const upload = (groupId, slotId, event) => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { setUploadError('请选择图片格式的签名文件。'); return; }
    const reader = new FileReader();
    reader.onload = () => updateGroup(groupId, group => ({ ...group, slots: group.slots.map(slot => slot.id === slotId ? { ...slot, image: String(reader.result || '') } : slot) }));
    reader.onerror = () => setUploadError('签名图片读取失败，请重新上传。');
    reader.readAsDataURL(file);
  };
  const signatureControls = <Box className="no-print" sx={{ mb: 2 }}>
    <Typography variant="body2" color="text.secondary">可增删签名栏目、填写裁判姓名；签名图片为可选项。设置会保存在当前浏览器。</Typography>
    {uploadError && <Alert severity="error" sx={{ mt: 1 }}>{uploadError}</Alert>}
    {signatureGroups.map(group => <Box key={group.id} sx={{ mt: 1, p: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}>
      <TextField size="small" label="签名栏目名称" value={group.label} onChange={event => updateGroup(group.id, item => ({ ...item, label: event.target.value }))} />
      <Button color="error" size="small" sx={{ ml: 1 }} onClick={() => setSignatureGroups(current => current.filter(item => item.id !== group.id))}>删除栏目</Button>
      {group.slots.map((slot, index) => <Box key={slot.id} sx={{ mt: 1, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}><Typography variant="body2">签名位 {index + 1}</Typography><TextField size="small" label="裁判姓名" value={slot.name || ''} onChange={event => updateGroup(group.id, item => ({ ...item, slots: item.slots.map(value => value.id === slot.id ? { ...value, name: event.target.value } : value) }))} />{slot.image && <img src={slot.image} alt="签名预览" style={{ maxWidth: 120, maxHeight: 40 }} />}<Button variant="outlined" component="label" size="small">{slot.image ? '更换签名' : '上传签名（可选）'}<input hidden type="file" accept="image/*" onChange={event => upload(group.id, slot.id, event)} /></Button>{slot.image && <Button size="small" color="error" onClick={() => updateGroup(group.id, item => ({ ...item, slots: item.slots.map(value => value.id === slot.id ? { ...value, image: '' } : value) }))}>清除图片</Button>}{group.slots.length > 1 && <Button size="small" color="error" onClick={() => updateGroup(group.id, item => ({ ...item, slots: item.slots.filter(value => value.id !== slot.id) }))}>删除签名位</Button>}</Box>)}
      <Button size="small" sx={{ mt: 1 }} onClick={() => updateGroup(group.id, item => ({ ...item, slots: [...item.slots, newSignatureSlot()] }))}>增加签名位</Button>
    </Box>)}
    <Button variant="outlined" sx={{ mt: 1 }} onClick={() => setSignatureGroups(current => [...current, newSignatureGroup()])}>新增签名栏目</Button>
  </Box>;
  const footer = signatureGroups.length ? <Box sx={{ mt: 3, display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1.5, fontFamily: 'SimSun, serif' }}>{signatureGroups.map(group => <Box key={group.id} sx={{ display: 'flex', alignItems: 'center', minHeight: 34 }}><b>{group.label}{group.label && !/[：:]$/.test(group.label) ? '：' : ''}</b><Box sx={{ ml: 1, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>{group.slots.map(slot => <Box key={slot.id} sx={{ display: 'flex', alignItems: 'center', minHeight: 26 }}><span>{slot.name || (!slot.image ? '____________' : '')}</span>{slot.image && <img src={slot.image} alt="签名" style={{ width: 120, maxHeight: 50, objectFit: 'contain', marginLeft: slot.name ? 8 : 0 }} />}</Box>)}</Box></Box>)}</Box> : null;
  const detail = () => {
    const large = rows.some(row => row.details?.scoringType === 'large' || Array.isArray(row.details?.routines));
    // 兼容旧版五项蹦床操，以及当前打分页的七项（E1–E3、A1–A3、D）结构。
    const routineSevenScores = routine && rows.some(row => (row.details?.scores || []).length >= 7);
    const scoreLabels = large ? ['E1', 'E2', 'E3', 'E4', 'D分', 'T分', 'H分'] : (routine ? (routineSevenScores ? ['E1', 'E2', 'E3', 'A1', 'A2', 'A3', 'D分'] : ['E1', 'E2', 'A1', 'A2', 'D分']) : ['E1', 'E2']);
    const headings = ['序号', '姓名', '单位', ...(large ? ['套次'] : []), ...scoreLabels, '裁判长扣分', ...(large ? ['小计'] : []), '总分'];
    // A4 竖向专用比例：避免浏览器按内容撑宽表格并截掉右侧列。
    const widths = large
      ? [4, 12, 8, 5, 6, 6, 6, 6, 6, 6, 6, 7, 7, 7]
      : (routine ? [4, 23, 11, 6, 6, 6, 6, 6, 6, 6, 8, 6] : [5, 25, 25, 12, 12, 11, 10]);
    const cellStyle = { px: 0.35, py: 0.55, fontSize: '0.67rem', lineHeight: 1.35, overflowWrap: 'anywhere', wordBreak: 'break-word' };
    return <TableContainer className="trampoline-detail-table"><Table size="small" sx={{ width: '100%', tableLayout: 'fixed', '& .MuiTableCell-root': cellStyle, '& .MuiTableCell-head': { ...cellStyle, fontWeight: 'bold' } }}><colgroup>{widths.map((width, index) => <col key={index} style={{ width: width + '%' }} />)}</colgroup><TableHead><TableRow>{headings.map(label => <TableCell key={label} align="center">{label}</TableCell>)}</TableRow></TableHead><TableBody>{rows.flatMap((row, index) => {
      const absent = row.details?.isAbsent; const routines = large ? (row.details?.routines || []) : [row.details || {}]; const count = Math.max(1, routines.length);
      return routines.map((entry, routineIndex) => <TableRow key={String(row._id) + '-' + routineIndex}>{routineIndex === 0 && <TableCell rowSpan={count} align="center">{index + 1}</TableCell>}{routineIndex === 0 && <TableCell rowSpan={count} align="center" sx={{ lineHeight: 1.7 }}>{participantNameLines(row.participant)}</TableCell>}{routineIndex === 0 && <TableCell rowSpan={count} align="center">{unitOf(row.participant)}</TableCell>}{large && <TableCell align="center">蹦床{routineIndex + 1}</TableCell>}{scoreLabels.map((_, scoreIndex) => <TableCell key={scoreIndex} align="center">{absent ? '-' : (entry.scores?.[scoreIndex] ?? '')}</TableCell>)}<TableCell align="center">{absent ? '-' : (entry.deduction || '')}</TableCell>{large && <TableCell align="center">{absent ? '-' : Number(entry.score || 0).toFixed(2)}</TableCell>}{routineIndex === 0 && <TableCell rowSpan={count} align="center">{absent ? '弃权' : scoreOf(row).toFixed(2)}</TableCell>}</TableRow>);
    })}</TableBody></Table></TableContainer>;
  };
  const detailPrintStyles = type === 'detail' ? <style>{'@media print { @page { size: A4 portrait; margin: 7mm; } .trampoline-detail-table { overflow: visible !important; width: 100% !important; } .trampoline-detail-table table { width: 100% !important; table-layout: fixed !important; } .trampoline-detail-table td, .trampoline-detail-table th { padding: 2px 1px !important; font-size: 7.5pt !important; line-height: 1.25 !important; overflow-wrap: anywhere !important; word-break: break-word !important; } }'}</style> : null;
  return <Dialog open={open} onClose={onClose} maxWidth="xl" fullWidth className="trampoline-announcement-dialog"><DialogTitle className="no-print">{type === 'detail' ? '明细成绩公告' : '成绩公告'}</DialogTitle><DialogContent dividers>{signatureControls}<Box className="trampoline-announcement-print" sx={{ p: 3, color: '#000', bgcolor: '#fff', fontFamily: 'SimSun, serif' }}><Typography align="center" sx={{ fontWeight: 'bold', fontFamily: 'SimHei, sans-serif', fontSize: 24 }}>{competition?.name || '比赛'}</Typography><Typography align="center" sx={{ fontWeight: 'bold', fontFamily: 'SimHei, sans-serif', fontSize: 22, mt: 1 }}>{type === 'detail' ? '裁判评分表' : '成绩公告'}</Typography><Typography align="center" sx={{ fontWeight: 'bold', fontSize: 20, mt: 2 }}>{scheduleName}</Typography><Typography align="right" sx={{ fontSize: 14, mb: 1 }}>{competition?.startDate ? String(competition.startDate).slice(0, 10) : ''}</Typography>{type === 'detail' ? detail() : <TableContainer><Table size="small"><TableHead><TableRow>{(routine ? ['奖项', '姓名', '代表队/学校', '最终得分'] : ['姓名', '单位', '总分', '排名']).map(label => <TableCell key={label} align="center">{label}</TableCell>)}</TableRow></TableHead><TableBody>{rows.map(row => <TableRow key={row._id}><TableCell align="center">{routine ? (row.details?.isAbsent ? '' : (row.awardLevel || '')) : personOf(row.participant)}</TableCell><TableCell align="center" sx={routine ? { minWidth: 310, lineHeight: 1.8 } : undefined}>{routine ? participantNameLines(row.participant) : unitOf(row.participant)}</TableCell><TableCell align="center">{routine ? unitOf(row.participant) : (row.details?.isAbsent ? '弃权' : scoreOf(row).toFixed(2))}</TableCell><TableCell align="center">{routine ? (row.details?.isAbsent ? '弃权' : scoreOf(row).toFixed(2)) : chineseRank(row.dynamicRank)}</TableCell></TableRow>)}</TableBody></Table></TableContainer>}{footer}</Box>{detailPrintStyles}<style>{`@media print { @page { size: A4 portrait; margin: 10mm; } body > * { display:none !important; } body > .trampoline-announcement-dialog { display:block !important; } .trampoline-announcement-dialog,.trampoline-announcement-dialog .MuiDialog-container,.trampoline-announcement-dialog .MuiPaper-root,.trampoline-announcement-dialog .MuiDialogContent-root { position:static !important; display:block !important; width:100% !important; height:auto !important; max-height:none !important; overflow:visible !important; margin:0 !important; padding:0 !important; box-shadow:none !important; } .trampoline-announcement-print { padding:0 !important; } .no-print,.MuiBackdrop-root { display:none !important; } .trampoline-announcement-print td,.trampoline-announcement-print th { border:1px solid #000 !important; color:#000 !important; } }`}</style></DialogContent><DialogActions className="no-print"><Button onClick={onClose}>取消</Button><Button variant="contained" startIcon={<PrintIcon />} onClick={() => window.print()}>打印</Button></DialogActions></Dialog>;
}

