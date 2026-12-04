import React, { useEffect, useState } from 'react';
import { Alert, Dialog, DialogTitle, DialogContent, DialogActions, Button, Box, TextField, Typography, Table, TableBody, TableCell, TableContainer, TableHead, TableRow } from '@mui/material';
import PrintIcon from '@mui/icons-material/Print';
import { isDivingResult, rankDivingAwardEntries } from '../utils/divingAwards';
import { isStrengthResult, rankStrengthEntries } from '../utils/strengthRanking';
import { getWushuFloorAwardLevel, isWushuFloorAwardCompetition } from '../utils/awardRules';
import { getSportType, isTrampolineCompetition, SPORT_TYPES, sportTypeLabel } from '../utils/competitionType';
import { getResultPrintCourts } from '../utils/resultPrintCourts';
import { BOOKLET_SIGNATURES_KEY, loadBookletSignatures, newSignatureGroup, newSignatureSlot } from '../utils/bookletSignatures';
import { getTrampolineRoutineAward, isTrampolineRoutineSchedule } from '../utils/trampolineAwards';

const scoreOf = (result) => Number(result?.finalScore ?? result?.score ?? 0) || 0;
const athlete = (participant) => participant?.isVirtualTeam ? (participant.teamMembers || []).map((item) => item.name).filter(Boolean).join('、') || '未知' : participant?.teamName || participant?.name || participant?.user?.name || '未知';
const unit = (participant) => participant?.schoolName || participant?.teamName || participant?.user?.schoolName || '-';
const strengthActionName = (value) => String(value || '').replace(/提膝跳\s*10\s*次/g, '提膝跳').replace(/引体控\s*40\s*秒/g, '引体控');
const chineseRank = (rank) => {
  const value = Number(rank);
  const names = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  return Number.isInteger(value) && value > 0 ? (value < 10 ? '第' + names[value] + '名' : '第' + value + '名') : '';
};
const trampolineNameLines = (participant) => {
  const members = participant?.isVirtualTeam ? (participant.teamMembers || []).map(member => member.name).filter(Boolean) : [];
  if (!members.length) return athlete(participant);
  return members.reduce((lines, name, index) => {
    const lineIndex = Math.floor(index / 3);
    if (!lines[lineIndex]) lines[lineIndex] = [];
    lines[lineIndex].push(name);
    return lines;
  }, []).map((line, index, lines) => <React.Fragment key={line.join('-') + '-' + index}>{line.join('、')}{index < lines.length - 1 && <br />}</React.Fragment>);
};

const rankRows = (rows, getValue) => {
  let previousValue = null;
  let previousRank = 0;
  return rows.map((row, index) => {
    if (row.absent) return { ...row, rank: '-' };
    const value = getValue(row);
    if (previousValue === null || value !== previousValue) {
      previousRank = index + 1;
      previousValue = value;
    }
    return { ...row, rank: previousRank };
  });
};

const preparedResults = (results = []) => {
  const entries = results.filter((result) => !result.participant?.isTest)
    .map((result) => ({ result, absent: Boolean(result.details?.isAbsent), score: scoreOf(result) }))
    .sort((left, right) => Number(left.absent) - Number(right.absent) || right.score - left.score);
  if (results.some(isStrengthResult)) return rankStrengthEntries(entries, { getParticipant: (entry) => entry.result.participant, getScore: (entry) => entry.score, isAbsent: (entry) => entry.absent, getEvents: (entry) => entry.result.details?.events }).map(({ entry, rank }) => ({ ...entry, rank }));
  if (!results.some(isDivingResult)) return rankRows(entries, (row) => row.score);
  return rankDivingAwardEntries(entries, {
    getParticipant: (entry) => entry.result.participant,
    getScore: (entry) => entry.score,
    isAbsent: (entry) => entry.absent
  }).map(({ entry, rank }) => ({ ...entry, rank }));
};

const PrintAllResultsModal = ({ open, onClose, groupedResults, competition, teamRankings = [] }) => {
  const [signatureGroups, setSignatureGroups] = useState(loadBookletSignatures);
  const [signatureSaveError, setSignatureSaveError] = useState('');
  const [signatureUploadError, setSignatureUploadError] = useState('');
  const [pendingUploads, setPendingUploads] = useState(0);
  useEffect(() => {
    try {
      localStorage.setItem(BOOKLET_SIGNATURES_KEY, JSON.stringify(signatureGroups));
      setSignatureSaveError('');
    } catch {
      setSignatureSaveError('签名设置未能保存，请检查浏览器存储空间；当前预览仍可打印。');
    }
  }, [signatureGroups]);
  if (!competition) return null;

  const isWushu = getSportType(competition) === SPORT_TYPES.WUSHU;
  const isTrampoline = isTrampolineCompetition(competition);
  const disciplineLabel = sportTypeLabel(competition);
  const competitionTitle = <Typography className="report-title" sx={{ fontSize: '24px', fontWeight: 'bold', lineHeight: 1.5, textAlign: 'center', fontFamily: '"SimHei", "黑体", sans-serif' }}>{competition.name}</Typography>;
  const schedules = Object.entries(groupedResults || {}).map(([name, results]) => ({ name, schedule: { ...results.find((result) => result.schedule)?.schedule, courts: getResultPrintCourts(results) }, entries: preparedResults(results) })).filter((section) => section.entries.length);
  const reportHeader = (title, scheduleName = '', discipline = disciplineLabel, schedule = null, showCompetitionTitle = !isWushu) => <Box className="report-header" sx={{ textAlign: 'center', mb: 0.8, fontFamily: '"SimSun", "宋体", serif' }}>
    {showCompetitionTitle && competitionTitle}
    <Typography className="report-subtitle" sx={{ fontSize: '18px', fontWeight: 'bold', lineHeight: 1.35, fontFamily: '"SimHei", "黑体", sans-serif' }}>{title}</Typography>
    {scheduleName && <Box className="report-meta" sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.4fr) minmax(0, 1fr)', columnGap: 1, alignItems: 'center', fontSize: '14px', mt: 0.5 }}><span style={{ textAlign: 'left', overflowWrap: 'anywhere' }}>{discipline}</span><span style={{ textAlign: 'center', overflowWrap: 'anywhere' }}>{scheduleName}<Box component="span" className="report-court" sx={{ display: 'block', mt: 0.5 }}>场地：{schedule?.courts?.join('、') || '未设置'}</Box></span><span style={{ textAlign: 'right', overflowWrap: 'anywhere' }}>{competition.location || schedule?.location || ''}</span></Box>}
  </Box>;
  const tableStyle = { borderTop: '1px solid black', borderBottom: '1px solid black' };
  const trampolineReportHeader = (scheduleName) => <Box className="report-header" sx={{ textAlign: 'center', mb: 1, fontFamily: '"SimSun", "宋体", serif' }}>
    {competitionTitle}
    <Typography className="report-subtitle" sx={{ fontSize: '18px', fontWeight: 'bold', lineHeight: 1.35, fontFamily: '"SimHei", "黑体", sans-serif' }}>成绩公告</Typography>
    <Typography sx={{ fontSize: '16px', fontWeight: 'bold', mt: 1, fontFamily: '"SimHei", "黑体", sans-serif' }}>{scheduleName}</Typography>
    <Typography align="right" sx={{ fontSize: '12px', mt: 0.5 }}>{competition.startDate ? String(competition.startDate).slice(0, 10) : ''}</Typography>
  </Box>;
  const teamPage = !isTrampoline && teamRankings.length ? <Box className="report-page" key="team">
    {reportHeader('团体总分', '', disciplineLabel, null, !isWushu || !signatureGroups.length)}
    <TableContainer className="report-table" sx={tableStyle}><Table size="small"><TableHead><TableRow>{['名次', '单位', '总分'].map((label) => <TableCell key={label} align="center">{label}</TableCell>)}</TableRow></TableHead><TableBody>
      {teamRankings.map((team, index) => <TableRow key={team.schoolName || index}><TableCell align="center">{index + 1}</TableCell><TableCell align="center">{team.schoolName}</TableCell><TableCell align="center">{Number(team.totalPoints || 0).toFixed(2)}</TableCell></TableRow>)}
    </TableBody></Table></TableContainer>
  </Box> : null;

  const rankPage = ({ name, schedule, entries }, sectionIndex) => {
    const leader = entries.find((entry) => !entry.absent)?.score || 0;
    const discipline = entries.some(({ result }) => isStrengthResult(result)) ? `${disciplineLabel}·素质力量` : disciplineLabel;
    const wushuAwards = isWushuFloorAwardCompetition(competition);
    const completedCount = entries.filter((entry) => !entry.absent).length;
    if (isTrampoline) {
      const routine = isTrampolineRoutineSchedule(name);
      const routineCompletedCount = entries.filter(entry => !entry.absent && entry.score > 0).length;
      const headings = routine ? ['奖项', '姓名', '代表队/学校', '最终得分'] : ['排名', '姓名', '代表队/学校', '最终得分'];
      return <Box className="report-page" key={name + '-rank'}>
        {trampolineReportHeader(name)}
        <TableContainer className="report-table rank-table" sx={{ border: '1px solid black' }}><Table size="small"><TableHead><TableRow>{headings.map(label => <TableCell key={label} align="center">{label}</TableCell>)}</TableRow></TableHead><TableBody>
          {entries.map((entry, index) => <TableRow key={entry.result._id || index}>
            <TableCell align="center">{routine ? (entry.absent ? '' : (entry.result.awardLevel || getTrampolineRoutineAward(entry.rank, routineCompletedCount) || '')) : (entry.absent ? '' : chineseRank(entry.rank))}</TableCell>
            <TableCell align="center" sx={routine ? { lineHeight: 1.7 } : undefined}>{routine ? trampolineNameLines(entry.result.participant) : athlete(entry.result.participant)}</TableCell>
            <TableCell align="center">{unit(entry.result.participant)}</TableCell>
            <TableCell align="center">{entry.absent ? '弃权' : entry.score.toFixed(2)}</TableCell>
          </TableRow>)}
        </TableBody></Table></TableContainer>
      </Box>;
    }
    const headings = wushuAwards ? ['奖项', '姓名', '单位', '成绩', '备注'] : ['名次', '姓名', '单位', '成绩', '分差', '备注'];
    return <Box className="report-page" key={`${name}-rank`}>
      {reportHeader(wushuAwards ? '成绩及奖项公告' : '名次公告', name, discipline, schedule, !isWushu || (!signatureGroups.length && !teamPage && sectionIndex === 0))}
      <TableContainer className="report-table rank-table" sx={{ border: '1px solid black' }}><Table size="small"><TableHead><TableRow>{headings.map((label) => <TableCell key={label} align="center">{label}</TableCell>)}</TableRow></TableHead><TableBody>
        {entries.map((entry, index) => <TableRow key={entry.result._id || index}><TableCell align="center">{wushuAwards ? (entry.absent ? '弃权' : (getWushuFloorAwardLevel(entry.rank, completedCount, name) || '-')) : entry.rank}</TableCell><TableCell align="center">{athlete(entry.result.participant)}</TableCell><TableCell align="center">{unit(entry.result.participant)}</TableCell><TableCell align="center">{entry.absent ? '弃权' : entry.score.toFixed(2)}</TableCell>{!wushuAwards && <TableCell align="center">{entry.absent || entry.rank === 1 ? '' : (leader - entry.score).toFixed(2)}</TableCell>}<TableCell align="center">{entry.absent ? '弃权' : ''}</TableCell></TableRow>)}
      </TableBody></Table></TableContainer>
    </Box>;
  };

  const detailPage = ({ name, schedule, entries }) => {
    const strength = entries.some(({ result }) => isStrengthResult(result));
    if (strength) {
      const leader = entries.find((entry) => !entry.absent)?.score || 0;
      const headings = ['姓名', '单位', '小项', '原始成绩', '积分', '总分', '总名次', '分差'];
      return <Box className="report-page report-detail-page" key={`${name}-detail`}>
        {reportHeader('素质力量明细成绩公告', name, `${disciplineLabel}·素质力量`, schedule)}
        <TableContainer className="report-table detail-table" sx={tableStyle}><Table size="small"><TableHead><TableRow>{headings.map((label) => <TableCell key={label} align="center">{label}</TableCell>)}</TableRow></TableHead><TableBody>
          {entries.flatMap((entry, entryIndex) => {
            const events = entry.result.details?.events || [];
            const count = Math.max(1, events.length);
            const participantRows = Array.from({ length: count }, (_, eventIndex) => {
              const event = events[eventIndex];
              return <TableRow key={`${entry.result._id || entryIndex}-${eventIndex}`}>
                {eventIndex === 0 && <TableCell rowSpan={count} align="center" className="detail-name-cell">{athlete(entry.result.participant)}</TableCell>}
                {eventIndex === 0 && <TableCell rowSpan={count} align="center" className="detail-unit-cell">{unit(entry.result.participant)}</TableCell>}
                <TableCell align="center" className="detail-action-cell">{event ? strengthActionName(event.actionName) : (entry.absent ? '弃权' : '-')}</TableCell>
                <TableCell align="center">{event?.rawScore ?? '-'}</TableCell><TableCell align="center">{event?.points ?? '-'}</TableCell>
                {eventIndex === 0 && <TableCell rowSpan={count} align="center">{entry.absent ? '弃权' : entry.score.toFixed(2)}</TableCell>}
                {eventIndex === 0 && <TableCell rowSpan={count} align="center">{entry.rank}</TableCell>}
                {eventIndex === 0 && <TableCell rowSpan={count} align="center">{entry.absent || entry.rank === 1 ? '' : (leader - entry.score).toFixed(2)}</TableCell>}
              </TableRow>;
            });
            if (entryIndex < entries.length - 1) participantRows.push(<TableRow key={`${entry.result._id || entryIndex}-spacer`} sx={{ height: 14 }}><TableCell colSpan={headings.length} sx={{ border: 'none !important', p: '0 !important', fontSize: 0 }} /></TableRow>);
            return participantRows;
          })}
        </TableBody></Table></TableContainer>
      </Box>;
    }
    if (!entries.some(({ result }) => Array.isArray(result.details?.dives))) return null;
    const rounds = Math.max(1, ...entries.map(({ result }) => result.details?.dives?.length || 0));
    const totals = entries.map(() => 0);
    const roundRanks = Array.from({ length: rounds }, (_, roundIndex) => {
      entries.forEach((entry, entryIndex) => { totals[entryIndex] += Number(entry.result.details?.dives?.[roundIndex]?.score || 0); });
      const ordered = entries.map((entry, entryIndex) => ({ entryIndex, absent: entry.absent, score: totals[entryIndex] })).sort((left, right) => Number(left.absent) - Number(right.absent) || right.score - left.score);
      return new Map(rankRows(ordered, (row) => row.score).map((row) => [row.entryIndex, row.rank]));
    });
    const leader = entries.find((entry) => !entry.absent)?.score || 0;
    const headings = ['姓名', '单位', '动作', '难度', 'E1', 'E2', 'E3', 'E4', 'E5', '得分', '轮次名次', '累计分', '总名次', '分差'];
    const columnWidths = ['12%', '13%', '15.5%', '5%', '4.5%', '4.5%', '4.5%', '4.5%', '4.5%', '6%', '6%', '7%', '7%', '5%'];
    return <Box className="report-page report-detail-page" key={`${name}-detail`}>
      {reportHeader('明细成绩公告', name, disciplineLabel, schedule)}
      <TableContainer className="report-table detail-table" sx={tableStyle}><Table size="small" sx={{ tableLayout: 'fixed', width: '100%' }}><colgroup>{columnWidths.map((width, index) => <col key={index} style={{ width }} />)}</colgroup><TableHead><TableRow>{headings.map((label) => <TableCell key={label} align="center">{label === '轮次名次' ? <>轮次<br />名次</> : label}</TableCell>)}</TableRow></TableHead><TableBody>
        {entries.flatMap((entry, entryIndex) => {
          const dives = entry.result.details?.dives || [];
          const count = Math.max(1, dives.length);
          let cumulative = 0;
          const participantRows = Array.from({ length: count }, (_, roundIndex) => {
            const dive = dives[roundIndex];
            cumulative += Number(dive?.score || 0);
            return <TableRow key={`${entry.result._id || entryIndex}-${roundIndex}`}>
              {roundIndex === 0 && <TableCell rowSpan={count} align="center" className="detail-name-cell">{entry.result.participant?.isVirtualTeam ? (entry.result.participant.teamMembers || []).map((member, memberIndex) => <React.Fragment key={member._id || memberIndex}>{member.name}{memberIndex < entry.result.participant.teamMembers.length - 1 && <br />}</React.Fragment>) : athlete(entry.result.participant)}</TableCell>}{roundIndex === 0 && <TableCell rowSpan={count} align="center" className="detail-unit-cell">{unit(entry.result.participant)}</TableCell>}
              <TableCell align="center" className="detail-action-cell">{dive?.actionCode || dive?.actionName || (entry.absent ? '弃权' : '-')}</TableCell><TableCell align="center">{dive?.difficulty ?? '-'}</TableCell>{[0, 1, 2, 3, 4].map((judge) => <TableCell key={judge} align="center">{dive?.scores?.[judge] ?? '-'}</TableCell>)}<TableCell align="center">{dive ? Number(dive.score || 0).toFixed(2) : '-'}</TableCell><TableCell align="center">{dive ? roundRanks[roundIndex]?.get(entryIndex) ?? '-' : '-'}</TableCell><TableCell align="center">{dive ? cumulative.toFixed(2) : '-'}</TableCell>
              {roundIndex === 0 && <TableCell rowSpan={count} align="center">{entry.rank}</TableCell>}{roundIndex === 0 && <TableCell rowSpan={count} align="center">{entry.absent || entry.rank === 1 ? '' : (leader - entry.score).toFixed(2)}</TableCell>}
            </TableRow>;
          });
          if (entryIndex < entries.length - 1) participantRows.push(<TableRow key={`${entry.result._id || entryIndex}-spacer`} sx={{ height: 14 }}><TableCell colSpan={headings.length} sx={{ border: 'none !important', p: '0 !important', fontSize: 0 }} /></TableRow>);
          return participantRows;
        })}
      </TableBody></Table></TableContainer>
    </Box>;
  };

  const signatureGroup = ({ id, label, slots }) => <Box key={id} sx={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 3fr)', alignItems: 'center', columnGap: '8mm', breakInside: 'avoid' }}>
    <Box sx={{ fontWeight: 'bold', overflowWrap: 'anywhere' }}>{label}{label && !/[：:]$/.test(label) ? '：' : ''}</Box>
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8mm 12mm' }}>
      {slots.map((slot, index) => <Box key={slot.id} sx={{ display: 'flex', alignItems: 'center', minHeight: '30px', gap: 1 }}><span>{slot.name || (!slot.image ? '____________' : '')}</span>{slot.image && <img src={slot.image} alt={`${label || '签名栏目'}签名 ${index + 1}`} style={{ maxWidth: '100%', width: '180px', maxHeight: '70px', objectFit: 'contain' }} />}</Box>)}
    </Box>
  </Box>;
  const signaturePage = signatureGroups.length ? <Box className="report-page chief-signature-page" key="chief-signature-page">
    {isWushu && competitionTitle}
    <Typography sx={{ mt: '18mm', textAlign: 'center', fontSize: '17pt', fontWeight: 'bold', fontFamily: '"SimHei", "黑体", sans-serif' }}>签名页</Typography>
    <Box sx={{ mt: '12mm', ml: '8%', mr: '8%', display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', rowGap: '8mm', fontSize: '14pt', fontFamily: '"SimSun", "宋体", serif' }}>
      {signatureGroups.map(signatureGroup)}
    </Box>
  </Box> : null;

  const updateSignatureGroup = (id, update) => setSignatureGroups(current => current.map(group => group.id === id ? update(group) : group));
  const updateSignatureImage = (groupId, slotId, image) => updateSignatureGroup(groupId, group => ({ ...group, slots: group.slots.map(slot => slot.id === slotId ? { ...slot, image } : slot) }));
  const updateSignatureName = (groupId, slotId, name) => updateSignatureGroup(groupId, group => ({ ...group, slots: group.slots.map(slot => slot.id === slotId ? { ...slot, name } : slot) }));
  const uploadSignature = (groupId, slotId, event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setSignatureUploadError('请选择图片格式的签名文件。');
      return;
    }
    setSignatureUploadError('');
    setPendingUploads(current => current + 1);
    const reader = new FileReader();
    reader.onload = () => updateSignatureImage(groupId, slotId, String(reader.result || ''));
    reader.onerror = () => setSignatureUploadError('签名图片读取失败，请重新上传。');
    reader.onloadend = () => setPendingUploads(current => current - 1);
    reader.readAsDataURL(file);
  };
  const signatureControls = (group) => <Box key={group.id} sx={{ display: 'grid', gap: 1, mt: 2, p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}>
    <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
      <TextField size="small" label="签名栏目名称" value={group.label} inputProps={{ maxLength: 60 }} onChange={event => updateSignatureGroup(group.id, current => ({ ...current, label: event.target.value }))} />
      <Button color="error" size="small" onClick={() => setSignatureGroups(current => current.filter(item => item.id !== group.id))}>删除栏目</Button>
    </Box>
    {group.slots.map((slot, index) => <Box key={slot.id} sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
      <Typography variant="body2">签名位 {index + 1}</Typography>
      <TextField size="small" label="裁判姓名" value={slot.name || ''} inputProps={{ maxLength: 60 }} onChange={event => updateSignatureName(group.id, slot.id, event.target.value)} />
      {slot.image && <img src={slot.image} alt={`${group.label || '签名栏目'}签名 ${index + 1}预览`} style={{ maxWidth: 120, maxHeight: 45 }} />}
      <Button variant="outlined" component="label" size="small" disabled={pendingUploads > 0}>{slot.image ? '更换签名' : '上传签名（可选）'}<input type="file" hidden accept="image/*" disabled={pendingUploads > 0} aria-label={`${group.label || '签名栏目'}签名位 ${index + 1}`} onChange={event => uploadSignature(group.id, slot.id, event)} /></Button>
      {slot.image && <Button size="small" color="error" onClick={() => updateSignatureImage(group.id, slot.id, '')}>清除图片</Button>}
      {group.slots.length > 1 && <Button size="small" color="error" onClick={() => updateSignatureGroup(group.id, current => ({ ...current, slots: current.slots.filter(item => item.id !== slot.id) }))}>删除签名位</Button>}
    </Box>)}
    <Button sx={{ justifySelf: 'start' }} variant="outlined" size="small" onClick={() => updateSignatureGroup(group.id, current => ({ ...current, slots: [...current.slots, newSignatureSlot()] }))}>增加签名位</Button>
  </Box>;

  return <Dialog open={open} onClose={onClose} maxWidth="xl" fullWidth className="all-results-print-dialog" PaperProps={{ sx: { minHeight: '80vh' } }}>
    <DialogTitle className="no-print" sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><Typography variant="h6">打印总成绩册</Typography><Button variant="contained" startIcon={<PrintIcon />} disabled={pendingUploads > 0} onClick={() => window.print()}>{pendingUploads > 0 ? '签名读取中…' : '打印'}</Button></DialogTitle>
    <DialogContent dividers sx={{ bgcolor: '#f5f5f5' }}><Box className="no-print" sx={{ mb: 2 }}>
      <Typography variant="body2" color="text.secondary" gutterBottom>可增删签名栏目、修改名称并填写裁判姓名；签名图片为可选项。设置自动保存在当前浏览器，下次打开时沿用；删除全部栏目后不打印签名页。</Typography>
      {signatureSaveError && <Alert severity="error" sx={{ mt: 1 }}>{signatureSaveError}</Alert>}
      {signatureUploadError && <Alert severity="error" sx={{ mt: 1 }}>{signatureUploadError}</Alert>}
      {signatureGroups.map(signatureControls)}
      <Button sx={{ mt: 2 }} variant="outlined" onClick={() => setSignatureGroups(current => [...current, newSignatureGroup()])}>新增签名栏目</Button>
    </Box>
      <Box className="all-results-printable" sx={{ p: 3, bgcolor: 'white', color: 'black',
        '& > .report-page + .report-page': { mt: '10mm' },
        '& .report-header': { breakInside: 'avoid', breakAfter: 'avoid' },
        '& .report-table tr': { breakInside: 'avoid' },
        '@media print': { '& > .report-page + .report-page': { mt: 0 } }
      }}>{!signatureGroups.length && !teamPage && !schedules.length && isWushu && competitionTitle}{signaturePage}{teamPage}{schedules.map(rankPage)}{schedules.map(detailPage)}
        <style>{`@media print { @page { size: A4 portrait; margin: 10mm; } body > * { display: none !important; } body > .all-results-print-dialog { display: block !important; } .all-results-print-dialog { position: static !important; width: 100% !important; height: auto !important; min-height: 0 !important; overflow: visible !important; background: #fff !important; } .all-results-print-dialog .MuiDialog-container, .all-results-print-dialog .MuiPaper-root, .all-results-print-dialog .MuiDialogContent-root { display: block !important; position: static !important; width: 100% !important; height: auto !important; min-height: 0 !important; max-height: none !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; box-shadow: none !important; background: #fff !important; } .all-results-printable { position: static !important; width: 100% !important; padding: 0 !important; background: #fff !important; } .no-print, .MuiBackdrop-root { display: none !important; visibility: hidden !important; height: 0 !important; min-height: 0 !important; overflow: hidden !important; } .report-page { break-before: page; page-break-before: always; } .report-page:first-child { break-before: auto; page-break-before: auto; } .chief-signature-page { min-height: 0 !important; height: auto !important; } .report-table { overflow: visible !important; } .report-table table { width: 100%; border-collapse: collapse; } .report-title { font-size: 18pt !important; } .report-subtitle { font-size: 14pt !important; } .report-meta { font-size: 10pt !important; } .rank-table th, .rank-table td { border-bottom: 1px solid #000 !important; border-right: 1px solid #000 !important; padding: 4px 6px !important; color: #000 !important; font-family: SimSun, serif !important; font-size: 12pt !important; white-space: nowrap; } .rank-table th:last-child, .rank-table td:last-child { border-right: none !important; } .rank-table th { font-weight: bold !important; } .rank-table td:nth-child(2), .rank-table td:nth-child(3) { white-space: normal !important; word-break: break-all !important; overflow-wrap: anywhere !important; } .report-table:not(.rank-table):not(.detail-table) th, .report-table:not(.rank-table):not(.detail-table) td { border-bottom: 1px solid #000 !important; padding: 4px 5px !important; color: #000 !important; font-family: SimSun, serif !important; font-size: 10pt !important; white-space: nowrap; } .detail-table .MuiTableHead-root .MuiTableCell-root { border: 1px solid #000 !important; padding: 3px 2px !important; color: #000 !important; font-family: SimSun, serif !important; font-size: 9.5pt !important; line-height: 1.25 !important; white-space: nowrap; } .detail-table .MuiTableBody-root .MuiTableCell-root { border: none !important; padding: 3px 2px !important; color: #000 !important; font-family: SimSun, serif !important; font-size: 9.5pt !important; line-height: 1.25 !important; white-space: nowrap; } .detail-table .detail-name-cell, .detail-table .detail-unit-cell, .detail-table .detail-action-cell { white-space: normal !important; word-break: break-all !important; overflow-wrap: anywhere !important; } }`}</style>
      </Box>
    </DialogContent><DialogActions className="no-print"><Button onClick={onClose}>取消</Button></DialogActions>
  </Dialog>;
};

export default PrintAllResultsModal;

