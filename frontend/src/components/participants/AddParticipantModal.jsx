import AthleteIdentitySelect from './AthleteIdentitySelect';
import RenameTrampolineUnitDialog from './RenameTrampolineUnitDialog';
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Grid,
  Typography,
  CircularProgress,
  Alert,
  FormHelperText,
  Box,
  Divider,
  FormControlLabel,
  Switch
} from '@mui/material';
import competitionService from '../../services/competitionService';
import { getSportType, isDivingCompetition, isTrampolineCompetition } from '../../utils/competitionType';
import participantService from '../../services/participantService';
import { useAuth } from '../../contexts/AuthContext';
import { parseChineseResidentIdentityNumber } from '../../utils/certificateInfo';
import { createRequestKey } from '../../utils/requestKey';
import { getAgeGroupDisplayName, getEventDisplayName, getTrampolineAdminEventGroup, getTrampolineAdminEvents, getTrampolineEventGroup, getTrampolineEvents } from '../../utils/trampolineRegistration';
import { getTrampolineParticipantCoaches, getFilledTrampolineCoaches, validateTrampolineStaff } from '../../utils/trampolineStaff';

const isDivingEntry = (competition) => isDivingCompetition(competition);
const isLandDivingEntry = (participant = {}) => /陆上|陸上/.test([participant.event, participant.category].filter(Boolean).join(' '));
const isStrengthEntry = (participant = {}) => /素质力量/.test([participant.event, participant.category].filter(Boolean).join(' '));
const supportsAthleteIdentityBinding = (competition) => ['wushu', 'trampoline', 'diving'].includes(getSportType(competition));

const AddParticipantModal = ({ open, onClose, competitionId, onSuccess, editData }) => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canManageTestStatus = user?.roles?.includes('admin') || user?.roles?.includes('chief_referee');
  const [competition, setCompetition] = useState(null);
  // 武术保留新增和编辑时的编号关联；蹦床、跳水按当前需求仅在管理员编辑已有报名时提供关联。
  const canManageAthleteIdentity = Boolean(canManageTestStatus && supportsAthleteIdentityBinding(competition)
    && (editData || getSportType(competition) === 'wushu'));
  const groupTeamRequired = !isTrampolineCompetition(competition) && !(editData && user?.roles?.includes('admin'));
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [identityReady, setIdentityReady] = useState(false);
  const [error, setError] = useState('');
  const [athleteNumber, setAthleteNumber] = useState('');
  const [athleteRequestKey, setAthleteRequestKey] = useState('');
  const [coaches, setCoaches] = useState([]);
  const [renameUnitOpen, setRenameUnitOpen] = useState(false);
  const editTrampolineCoaches = Boolean(editData && isTrampolineCompetition(competition));

  const [formData, setFormData] = useState({
    name: '',
    schoolName: '',
    event: '',
    groupTeam: '',
    manualEventGroup: '',
    grade: '',
    gender: '',
    idCard: '',
    birthDate: '',
    teamLeader: '',
    leaderPhone: '',
    coach: '',
    coachPhone: '',
    remark: '',
    insuranceConfirmed: true,
    type: 'individual',
    isTest: false
  });

  const [errors, setErrors] = useState({});
  const recognizedCertificate = isTrampolineCompetition(competition) ? parseChineseResidentIdentityNumber(formData.idCard) : null;
  const [selectedPhoto, setSelectedPhoto] = useState(null);
  const [pairCandidates, setPairCandidates] = useState([]);
  const [selectedPartnerId, setSelectedPartnerId] = useState('');
  const [pairLoading, setPairLoading] = useState(false);
  const divingPlan = editData?.additionalInfo?.divingPlan;
  const showDivingPlan = Boolean(editData && isDivingEntry(competition));
  const isDoubleDivingEvent = Boolean(editData && /双人|雙人/.test(String(formData.event || '')));
  const existingPairId = editData?.additionalInfo?.divingPair?.pairId || '';
  const sameAthleteRegistrations = pairCandidates.filter((candidate) => (
    candidate._id !== editData?._id
    && String(candidate.name || '').trim() === String(editData?.name || '').trim()
    && String(candidate.schoolName || '').trim() === String(editData?.schoolName || '').trim()
    && candidate.gender === editData?.gender
  ));
  const availablePairCandidates = pairCandidates.filter((candidate) => {
    if (!isDoubleDivingEvent || candidate._id === editData?._id || candidate.event !== formData.event) return false;
    const sameUnit = String(candidate.schoolName || '').trim() === String(formData.schoolName || '').trim();
    const sameGroup = String(candidate.ageGroup || candidate.grade || '').trim() === String(formData.grade || '').trim();
    const mixed = /混合|混雙/.test(String(formData.event || ''));
    const genderMatch = mixed ? candidate.gender !== formData.gender : candidate.gender === formData.gender;
    const pair = candidate.additionalInfo?.divingPair;
    const available = !pair || pair.partnerId === editData?._id || (existingPairId && pair.pairId === existingPairId);
    return sameUnit && sameGroup && genderMatch && available;
  });

  const gradeOptions = [
    { value: 'U10组 (7-10岁)', label: 'U10组 (7-10岁)' },
    { value: 'U13组 (11-13岁)', label: 'U13组 (11-13岁)' },
    { value: 'U16组 (14-16岁)', label: 'U16组 (14-16岁)' },
    { value: '一年级', label: '一年级' },
    { value: '二年级', label: '二年级' },
    { value: '三年级', label: '三年级' },
    { value: '四年级', label: '四年级' },
    { value: '五年级', label: '五年级' },
    { value: '六年级', label: '六年级' },
    { value: '初一', label: '初一' },
    { value: '初二', label: '初二' },
    { value: '初三', label: '初三' },
    { value: '高一', label: '高一' },
    { value: '高二', label: '高二' },
    { value: '高三', label: '高三' }
  ];

  // 获取比赛详情及初始化编辑数据
  useEffect(() => {
    if (open && competitionId) {
      setAthleteNumber(editData?.athleteNumber || '');
      setAthleteRequestKey(createRequestKey());
      const fetchCompetition = async () => {
        setLoading(true);
        setError(''); // Reset error state when fetching
        try {
          const compId = typeof competitionId === 'object' ? competitionId._id : competitionId;
          const res = await competitionService.getCompetition(compId);
          setCompetition(res.data);
          
          if (editData) {
             setCoaches(isTrampolineCompetition(res.data) ? getTrampolineParticipantCoaches(editData) : []);
             // 填充编辑数据
             setFormData({
                name: editData.type === 'team' ? (editData.members?.[0]?.name || '') : editData.name || '',
                schoolName: editData.schoolName || editData.teamName || '',
                event: editData.event || '',
                groupTeam: editData.groupTeam || '',
                manualEventGroup: editData.manualEventGroup || '',
                grade: isTrampolineCompetition(res.data)
                  ? res.data.events?.find(event => event.name === editData.event)?.ageGroups?.length === 1
                    ? res.data.events.find(event => event.name === editData.event).ageGroups[0] : editData.ageGroup || editData.grade || ''
                  : editData.grade || editData.ageGroup || '',
                gender: editData.gender || '',
                idCard: editData.idCard || '',
                birthDate: editData.birthDate ? new Date(editData.birthDate).toISOString().split('T')[0] : '',
                teamLeader: editData.teamLeader || '',
                leaderPhone: editData.leaderPhone || '',
                coach: editData.coach || '',
                coachPhone: editData.coachPhone || '',
                remark: editData.remark || '',
                insuranceConfirmed: true,
                type: editData.type || 'individual',
                isTest: editData.isTest || false
             });
          } else if (res.data.events && res.data.events.length === 1) {
             // 如果只有单个项目，自动选择
             setFormData(prev => ({ ...prev, event: res.data.events[0].name }));
          }
        } catch (err) {
          console.error("Fetch competition error:", err);
          setError('获取比赛信息失败: ' + (err.response?.data?.message || err.message));
        } finally {
          setLoading(false);
        }
      };
      fetchCompetition();
    } else if (!open) {
       // 清空表单
       setFormData({
        name: '',
        schoolName: '',
        event: '',
        groupTeam: '',
        manualEventGroup: '',
        grade: '',
        gender: '',
        idCard: '',
        birthDate: '',
        teamLeader: '',
        leaderPhone: '',
        coach: '',
        coachPhone: '',
        remark: '',
        insuranceConfirmed: true,
        type: 'individual',
        isTest: false
       });
       setErrors({});
       setCoaches([]);
       setRenameUnitOpen(false);
       setSelectedPhoto(null);
    }
  }, [open, competitionId, editData]);
  useEffect(() => {
    if (!open || !editData || !competitionId) {
      setPairCandidates([]);
      setSelectedPartnerId('');
      return;
    }
    let active = true;
    const loadPairCandidates = async () => {
      setPairLoading(true);
      try {
        const result = await participantService.getParticipants(competitionId, { page: 1, limit: 1000 });
        const entries = result?.data || [];
        if (!active) return;
        setPairCandidates(entries);
        const savedPartnerId = editData.additionalInfo?.divingPair?.partnerId;
        const savedPairId = editData.additionalInfo?.divingPair?.pairId;
        const reciprocal = entries.find((entry) => entry._id !== editData._id && (entry._id === savedPartnerId || (savedPairId && entry.additionalInfo?.divingPair?.pairId === savedPairId)));
        setSelectedPartnerId(reciprocal?._id || '');
      } catch (err) {
        if (active) setError('获取双人跳水可选搭档失败: ' + (err.message || '未知错误'));
      } finally {
        if (active) setPairLoading(false);
      }
    };
    loadPairCandidates();
    return () => { active = false; };
  }, [open, competitionId, editData]);

  // 处理输入改变
  const handleChange = (e) => {
    if (e.target.name === 'birthDate' && recognizedCertificate) return;
    const { name, value, checked, type } = e.target;
    const val = type === 'checkbox' ? checked : value;
    
    setFormData(prev => ({
      ...prev,
      [name]: val,
      ...(isTrampolineCompetition(competition) && ['grade', 'gender'].includes(name) && val !== prev[name] ? { event: '', groupTeam: '' } : {}),
      ...(isTrampolineCompetition(competition) && name === 'event' ? {
        grade: getTrampolineAdminEventGroup(competition, competition.events?.find(event => event.name === val), prev.grade) || prev.grade
      } : {}),
      // 切换比赛项目时不把上一项目的队伍编号带到新项目。
      ...(name === 'event' && val !== prev.event ? { groupTeam: '', manualEventGroup: '' } : {})
    }));
    
    if (errors[name]) {
      setErrors(prev => ({ ...prev, [name]: '' }));
    }

    if (name === 'idCard') {
       const certificateInfo = parseChineseResidentIdentityNumber(val);
       if (certificateInfo) {
          if (isTrampolineCompetition(competition)) {
            const eligible = getTrampolineEvents(competition, certificateInfo.birthDate, certificateInfo.gender);
            setFormData(prev => {
              const selected = eligible.find(event => event.name === prev.event);
              return { ...prev, idCard: val, birthDate: certificateInfo.birthDate, gender: certificateInfo.gender,
                grade: selected?.matchedGroup || eligible[0]?.matchedGroup || '', event: selected?.name || '', groupTeam: selected ? prev.groupTeam : '' };
            });
            return;
          }
          const year = certificateInfo.birthDate.substring(0, 4);
          const autoGender = certificateInfo.gender;
          
          // 自动识别年龄组别 (按2026年计算)
          const birthYear = parseInt(year, 10);
          const age = 2026 - birthYear;
          let autoGrade = '';
          if (age <= 6) autoGrade = `U6组 (6岁以下)`; // 或者是标准名称，可以只用核心词或者匹配
          else if (age <= 10) autoGrade = `U10组 (7-10岁)`;
          else if (age <= 13) autoGrade = `U13组 (11-13岁)`;
          else if (age <= 16) autoGrade = `U16组 (14-16岁)`;

          setFormData(prev => ({
            ...prev,
            idCard: val,
            birthDate: certificateInfo.birthDate,
            gender: autoGender,
            grade: autoGrade || prev.grade
          }));
       }
    }
  };

  const getAvailableEvents = () => {
    if (!competition?.events) return [];
    if (isTrampolineCompetition(competition)) return getTrampolineAdminEvents(competition, formData, editData?.event);
    
    const selectedGroup = formData.grade;
    const selectedGender = formData.gender;
    
    if (!selectedGroup) return [];

    const visibleEvents = competition.events.filter(event => {
      // 编辑时，已保存的项目始终必须可见。赛事配置后来调整时，管理员仍能看到原记录。
      if (editData && event.name === formData.event) return true;

      // 没有限制年龄组的项目（常见于集体项目）适用于所有已选组别。
      let ageMatch = !event.ageGroups || event.ageGroups.length === 0;
      if (event.ageGroups && event.ageGroups.length > 0) {
         // 模糊匹配：只要 selectedGroup 包含 U16，且 event 配置里也有 U16 就算匹配
         ageMatch = event.ageGroups.some(g => {
            const coreMatchG = g.match(/(U\d+组)/i);
            const coreMatchS = selectedGroup.match(/(U\d+组)/i);
            if (coreMatchG && coreMatchS && coreMatchG[1] === coreMatchS[1]) {
               return true;
            }
            return g === selectedGroup || selectedGroup.includes(g) || g.includes(selectedGroup);
         });
      }
      
      let genderMatch = true;
      if (selectedGender && event.genderRestriction && event.genderRestriction !== 'both') {
        genderMatch = event.genderRestriction === selectedGender;
      }
      return ageMatch && genderMatch;
    });

    // 即使该历史项目已从赛事配置移除，也要在编辑窗口明确显示其原值，避免看起来像数据丢失。
    if (editData && formData.event && !visibleEvents.some((event) => event.name === formData.event)) {
      return [{ name: formData.event, isGroupEvent: Boolean(editData.groupTeam), legacy: true }, ...visibleEvents];
    }
    return visibleEvents;
  };

  const handlePhotoChange = (event) => {
    const file = event.target.files?.[0];
    if (!file) { setSelectedPhoto(null); return; }
    if (!['image/jpeg', 'image/png', 'image/jpg'].includes(file.type)) {
      setErrors(prev => ({ ...prev, photo: '\u8bf7\u4e0a\u4f20 JPG \u6216 PNG \u683c\u5f0f\u7684\u8fd0\u52a8\u5458\u7167\u7247' }));
      setSelectedPhoto(null);
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setErrors(prev => ({ ...prev, photo: '\u7167\u7247\u5927\u5c0f\u4e0d\u80fd\u8d85\u8fc7 10MB' }));
      setSelectedPhoto(null);
      return;
    }
    setSelectedPhoto(file);
    setErrors(prev => ({ ...prev, photo: '' }));
  };

  const validate = () => {
    const newErrors = {};
    if (!formData.name.trim()) newErrors.name = '请输入姓名';
    if (!formData.schoolName.trim()) newErrors.schoolName = '请输入代表单位';
    if (!formData.gender) newErrors.gender = '请选择性别';
    if (!formData.grade) newErrors.grade = '请选择年龄组别';
    if (!formData.event) newErrors.event = '请选择比赛项目';
    const eventConfig = competition?.events?.find((event) => event.name === formData.event);
    if (isTrampolineCompetition(competition) && formData.event) {
      const group = getTrampolineAdminEventGroup(competition, eventConfig, formData.grade);
      if (!getTrampolineAdminEvents(competition, formData).some(event => event.name === formData.event)) {
        newErrors.event = '项目与当前组别或性别不匹配，请重新选择';
      } else if (!group || getTrampolineEventGroup(competition, eventConfig, formData.birthDate) !== group) {
        newErrors.event = '出生日期不符合所选项目的年龄组别';
      }
    }
    if (groupTeamRequired && eventConfig?.isGroupEvent && !formData.groupTeam.trim()) newErrors.groupTeam = '请填写队伍编号';
    if (editTrampolineCoaches) {
      const coachError = validateTrampolineStaff({ coaches }, 1);
      if (coachError) newErrors.coaches = coachError;
    }
    // 仅赛事明确要求照片时，管理员才可在此上传。
    
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async () => {
    if (canManageAthleteIdentity && !identityReady) { setError('请确认参赛者编号关联'); return; }
    if (!validate()) return;
    
    setSubmitting(true);
    setError('');
    
    try {
      // 新增记录沿用管理员直接添加即通过的规则；编辑时不改变原有审核状态。
      const eventConfig = competition.events?.find(e => e.name === formData.event);
      const submittedGroup = isTrampolineCompetition(competition)
        ? getTrampolineAdminEventGroup(competition, eventConfig, formData.grade) : formData.grade;
      const submitData = {
        ...formData,
        ...(editTrampolineCoaches ? { trampolineCoaches: coaches } : {}),
        groupTeam: eventConfig?.isGroupEvent ? formData.groupTeam.trim() : '',
        ...(canManageAthleteIdentity ? { athleteNumber, athleteRequestKey, ...(editData ? { updatedAt: editData.updatedAt } : {}) } : {}),
        grade: submittedGroup,
        ageGroup: submittedGroup,
        ...(editData ? {} : { status: 'approved' })
      };

      // 检查是否为集体项目
      if (eventConfig && eventConfig.isGroupEvent) {
         submitData.teamName = formData.schoolName;
         submitData.members = [{ name: formData.name }];
      }
      
      if (editData && selectedPhoto) {
         const multipartData = new FormData();
         Object.entries(submitData).forEach(([key, value]) => {
           if (value !== undefined && value !== null) multipartData.append(key, typeof value === 'object' ? JSON.stringify(value) : value);
         });
         multipartData.append('photo', selectedPhoto);
         await participantService.updateParticipant(competitionId, editData._id, multipartData);
      } else if (editData) {
         await participantService.updateParticipant(competitionId, editData._id, submitData);
      } else if (selectedPhoto) {
         const multipartData = new FormData();
         Object.entries(submitData).forEach(([key, value]) => {
           if (value !== undefined && value !== null) multipartData.append(key, typeof value === 'object' ? JSON.stringify(value) : value);
         });
         multipartData.append('photo', selectedPhoto);
         await participantService.addParticipant(competitionId, multipartData);
      } else {
         await participantService.addParticipant(competitionId, submitData);
      }
      const wasPaired = Boolean(editData?.additionalInfo?.divingPair?.pairId);
      if (editData && wasPaired && !isDoubleDivingEvent) {
        await participantService.setDivingPair(competitionId, editData._id, '');
      }
      if (editData && isDoubleDivingEvent) {
        await participantService.setDivingPair(competitionId, editData._id, selectedPartnerId);
      }
      onSuccess();
    } catch (err) {
      setError(err.message || (editData ? '更新参赛者失败' : '添加参赛者失败'));
    } finally {
      setSubmitting(false);
    }
  };

  const availableEvents = getAvailableEvents();
  const configuredGroups = [...new Set((competition?.events || []).flatMap(event => event.ageGroups || []))];
  const displayedGroups = isTrampolineCompetition(competition)
    ? configuredGroups.filter((group, index) => configuredGroups.findIndex(other => getAgeGroupDisplayName(competition, other) === getAgeGroupDisplayName(competition, group)) === index)
      .map(group => getAgeGroupDisplayName(competition, group) === getAgeGroupDisplayName(competition, formData.grade) ? formData.grade : group)
    : configuredGroups;
  const selectedEventConfig = competition?.events?.find((event) => event.name === formData.event);
  // legacy 标记用于保留历史资料的可见性；有队伍编号的旧记录也继续按集体项目呈现。
  const selectedEventIsGroup = Boolean(selectedEventConfig?.isGroupEvent || (editData && editData.event === formData.event && editData.groupTeam));
  const photoRequired = competition?.participantRequirements?.requirePhoto === true;

  return (
    <><Dialog open={open} onClose={!submitting ? onClose : null} maxWidth="md" fullWidth>
      <DialogTitle>{editData ? '编辑参赛者' : '添加参赛者'}</DialogTitle>
      <DialogContent dividers>
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
            <CircularProgress />
          </Box>
        ) : (
          <Grid container spacing={3} sx={{ mt: 1 }}>
            {error && (
              <Grid item xs={12}>
                <Alert severity="error">{error}</Alert>
              </Grid>
            )}

            {canManageAthleteIdentity && <Grid item xs={12}><AthleteIdentitySelect competitionId={competitionId} value={athleteNumber} onChange={setAthleteNumber} onReady={setIdentityReady} disabled={submitting} /></Grid>}
            {showDivingPlan && (
              <Grid item xs={12}>
                <Box sx={{ border: 1, borderColor: 'primary.light', borderRadius: 1, p: 2 }}>
                  <Typography variant="subtitle1" fontWeight="bold" sx={{ mb: 1 }}>跳水报名管理</Typography>
                  <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, mb: 1.5 }}>
                    <Alert severity={Array.isArray(divingPlan?.dives) && divingPlan.dives.length ? 'success' : 'warning'} sx={{ py: 0 }}>
                      动作表：{Array.isArray(divingPlan?.dives) && divingPlan.dives.length ? `已补录 ${divingPlan.dives.length} 个动作` : '尚未补录'}
                    </Alert>
                    {isDoubleDivingEvent && <Alert severity={selectedPartnerId ? 'success' : 'warning'} sx={{ py: 0 }}>
                      搭档：{selectedPartnerId ? (pairCandidates.find((candidate) => candidate._id === selectedPartnerId)?.name || editData.additionalInfo?.divingPair?.partnerName || '已配对') : '尚未配对'}
                    </Alert>}
                    <Button
                      size="small"
                      variant="contained"
                      onClick={() => {
                        onClose();
                        navigate(`/diving-action-plans?competitionId=${competitionId}&participantId=${editData._id}`);
                      }}
                    >
                      {Array.isArray(divingPlan?.dives) && divingPlan.dives.length ? '编辑动作表' : '补录动作表'}
                    </Button>
                  </Box>
                  {sameAthleteRegistrations.length > 0 && (
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                      同一运动员的其他报名：{sameAthleteRegistrations.map((item) => item.event).filter(Boolean).join('、')}
                    </Typography>
                  )}
                  <Typography variant="subtitle2" sx={{ mb: 1 }}>当前项目动作表</Typography>
                  {Array.isArray(divingPlan?.dives) && divingPlan.dives.length ? (
                    divingPlan.dives.map((dive, index) => (
                      <Box key={index} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '70px 1fr 150px' }, gap: 1, py: 0.75, borderTop: index ? 1 : 0, borderColor: 'divider' }}>
                        <Typography variant="body2">第 {index + 1} 个</Typography>
                        <Typography variant="body2">动作：{dive.actionCode || '-'}</Typography>
                        <Typography variant="body2">难度：{isStrengthEntry(editData) ? '不设难度系数' : (dive.difficulty === '' || dive.difficulty == null ? (isLandDivingEntry(editData) ? 1 : '待配置') : dive.difficulty)}</Typography>
                      </Box>
                    ))
                  ) : <Alert severity="info">该选手尚未提交跳水动作表。</Alert>}
                </Box>
              </Grid>
            )}
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="姓名 *"
                name="name"
                value={formData.name}
                onChange={handleChange}
                error={!!errors.name}
                helperText={errors.name}
              />
            </Grid>

            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="代表单位 / 学校 *"
                name="schoolName"
                value={formData.schoolName}
                onChange={handleChange}
                error={!!errors.schoolName}
                helperText={errors.schoolName || (editTrampolineCoaches && canManageTestStatus ? '此处保存仅修改当前报名；整个单位改名请使用下方入口' : '集体项目将以此作为队伍名称')}
              />
              {editTrampolineCoaches && canManageTestStatus && <Button size="small" disabled={submitting} sx={{ mt: 1 }} onClick={() => setRenameUnitOpen(true)}>整个单位统一更名</Button>}
            </Grid>

            <Grid item xs={12} sm={6}>
              <FormControl fullWidth error={!!errors.gender}>
                <InputLabel>性别 *</InputLabel>
                <Select
                  name="gender"
                  value={formData.gender}
                  label="性别 *"
                  onChange={handleChange}
                >
                  <MenuItem value="male">男</MenuItem>
                  <MenuItem value="female">女</MenuItem>
                </Select>
                {errors.gender && <FormHelperText>{errors.gender}</FormHelperText>}
              </FormControl>
            </Grid>

            <Grid item xs={12} sm={6}>
              <FormControl fullWidth error={!!errors.grade}>
                <InputLabel>年龄组别 *</InputLabel>
                <Select
                  name="grade"
                  value={formData.grade}
                  label="年龄组别 *"
                  onChange={handleChange}
                >
                  {/* 如果当前 formData.grade 不在默认选项中，将其作为额外选项加入，防止回显空白 */}
                  {formData.grade && 
                    !displayedGroups.includes(formData.grade) &&
                    !gradeOptions.some(o => o.value === formData.grade) && (
                      <MenuItem key={formData.grade} value={formData.grade}>
                        {getAgeGroupDisplayName(competition, formData.grade)}
                      </MenuItem>
                  )}
                    {displayedGroups.map(group => (
                    <MenuItem key={group} value={group}>{getAgeGroupDisplayName(competition, group)}</MenuItem>
                  ))}
                  {/* 如果比赛没有配置组别，退回默认 */}
                  {(!competition?.events || competition.events.length === 0) && gradeOptions.map(option => (
                     <MenuItem key={option.value} value={option.value}>{option.label}</MenuItem>
                  ))}
                </Select>
                {errors.grade && <FormHelperText>{errors.grade}</FormHelperText>}
              </FormControl>
            </Grid>

            <Grid item xs={12} sm={6}>
              <FormControl fullWidth error={!!errors.event}>
                <InputLabel>比赛项目 *</InputLabel>
                <Select
                  name="event"
                  value={formData.event}
                  label="比赛项目 *"
                  onChange={handleChange}
                  disabled={!formData.grade || !formData.gender}
                >
                  {availableEvents.length === 0 ? (
                    <MenuItem value="" disabled>没有符合当前组别和性别的项目</MenuItem>
                  ) : (
                    availableEvents.map(event => (
                        <MenuItem key={event.name} value={event.name} disabled={isTrampolineCompetition(competition) && event.legacy}>
                          {getEventDisplayName(competition, event)}{event.legacy ? isTrampolineCompetition(competition)
                            ? `（原报名：${(event.ageGroups || []).map(group => getAgeGroupDisplayName(competition, group)).join('、') || event.name}，请重新选择）`
                            : '（历史项目）' : ''}
                      </MenuItem>
                    ))
                  )}
                </Select>
                {errors.event && <FormHelperText>{errors.event}</FormHelperText>}
              </FormControl>
            </Grid>

            {selectedEventIsGroup && !isTrampolineCompetition(competition) && (
              <Grid item xs={12} sm={6}>
                <TextField
                  fullWidth
                  required={groupTeamRequired}
                  label="队伍编号"
                  name="groupTeam"
                  value={formData.groupTeam}
                  onChange={handleChange}
                  error={!!errors.groupTeam}
                  helperText={errors.groupTeam || (groupTeamRequired ? '集体项目同一队伍使用相同编号' : '选填；集体项目同一队伍使用相同编号')}
                  inputProps={{ maxLength: 30 }}
                />
              </Grid>
            )}

            {editData && isDoubleDivingEvent && (
              <Grid item xs={12}>
                <Box sx={{ border: 1, borderColor: 'primary.light', borderRadius: 1, p: 2, bgcolor: 'primary.50' }}>
                  <Typography variant="subtitle2" fontWeight="bold" sx={{ mb: 1 }}>双人跳水搭档</Typography>
                  <FormControl fullWidth disabled={pairLoading}>
                    <InputLabel>选择搭档</InputLabel>
                    <Select
                      value={selectedPartnerId}
                      label="选择搭档"
                      onChange={(event) => setSelectedPartnerId(event.target.value)}
                    >
                      <MenuItem value=""><em>暂不配对／解除现有搭档</em></MenuItem>
                      {availablePairCandidates.map((candidate) => (
                        <MenuItem key={candidate._id} value={candidate._id}>
                          {candidate.name}（{candidate.gender === 'female' ? '女' : '男'}）
                        </MenuItem>
                      ))}
                    </Select>
                    <FormHelperText>
                      仅显示同单位、同组别、同双人项目且性别规则匹配的报名记录。保存后双方会自动互相配对并共用动作表。
                    </FormHelperText>
                  </FormControl>
                  {!pairLoading && availablePairCandidates.length === 0 && (
                    <Alert severity="info" sx={{ mt: 1 }}>暂时没有符合条件的搭档；请先导入或添加另一位相同双人项目的选手。</Alert>
                  )}
                </Box>
              </Grid>
            )}
<Grid item xs={12}>
              <TextField
                fullWidth
                label="人工项目分组（可选）"
                name="manualEventGroup"
                value={formData.manualEventGroup}
                onChange={handleChange}
                inputProps={{ maxLength: 150 }}
                helperText="仅在管理员人工填写时用于赛程分组；不会读取备注自动分组。示例：其他传统拳术｜洪拳。留空则按上方比赛项目分组。"
              />
            </Grid>

            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="证件号码"
                name="idCard"
                value={formData.idCard}
                onChange={handleChange}
                error={!!errors.idCard}
                helperText={errors.idCard || "可填写大陆、港澳台及海外护照等任何有效证件号码。大陆居民身份证及港澳台居民居住证可自动识别生日和性别；其他证件请手动填写。"}
              />
            </Grid>

            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="出生日期"
                name="birthDate"
                type="date"
                InputLabelProps={{ shrink: true }}
                value={formData.birthDate}
                onChange={handleChange}
                InputProps={{ readOnly: Boolean(recognizedCertificate) }}
                helperText={recognizedCertificate ? '出生日期已由证件号码识别并锁定；如需更正，请修改证件号码' : ''}
              />
            </Grid>

            {canManageTestStatus && <Grid item xs={12}>
              <FormControlLabel
                control={
                  <Switch
                    checked={formData.isTest}
                    onChange={(e) => handleChange({
                      target: {
                        name: 'isTest',
                        value: e.target.checked,
                        type: 'checkbox',
                        checked: e.target.checked
                      }
                    })}
                    name="isTest"
                    color="secondary"
                  />
                }
                label="设为测试人员 (不占用正式名次和团体积分)"
              />
            </Grid>}

            <Grid item xs={12}>
              <Divider sx={{ my: 1 }} />
              <Typography variant="subtitle2" color="textSecondary" sx={{ mb: 2 }}>
                联系人信息 (可选)
              </Typography>
            </Grid>

            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="领队姓名"
                name="teamLeader"
                value={formData.teamLeader}
                onChange={handleChange}
              />
            </Grid>

            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="领队电话"
                name="leaderPhone"
                value={formData.leaderPhone}
                onChange={handleChange}
              />
            </Grid>

            {editTrampolineCoaches ? <Grid item xs={12}>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>教练资料（选填，已填写{getFilledTrampolineCoaches(coaches).length}名）</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>以下为当前报名关联的全部教练。保存仅修改当前报名，系统会核验本单位累计教练名额。</Typography>
              {coaches.length === 0 && <Typography color="text.secondary" sx={{ mb: 2 }}>未填写教练资料</Typography>}
              {coaches.map((coach, index) => <Box key={index} sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 2, mb: 2 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
                  <Typography>教练{index + 1}</Typography>
                  <Button color="error" size="small" disabled={submitting} onClick={() => setCoaches(prev => prev.filter((_, i) => i !== index))}>删除教练{index + 1}</Button>
                </Box>
                <Grid container spacing={2}>
                  {['name', 'phone'].map(field => <Grid item xs={12} sm={6} key={field}>
                    <TextField fullWidth label={`教练${index + 1}${field === 'name' ? '姓名' : '电话'}`} value={coach[field]} disabled={submitting}
                      inputProps={{ maxLength: field === 'name' ? 50 : 30 }}
                      onChange={event => setCoaches(prev => prev.map((person, i) => i === index ? { ...person, [field]: event.target.value } : person))} />
                  </Grid>)}
                </Grid>
              </Box>)}
              {errors.coaches && <Alert severity="error" sx={{ mb: 2 }}>{errors.coaches}</Alert>}
              <Button variant="outlined" disabled={submitting} onClick={() => setCoaches(prev => [...prev, { name: '', phone: '' }])}>添加教练</Button>
            </Grid> : <>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="教练姓名"
                name="coach"
                value={formData.coach}
                onChange={handleChange}
              />
            </Grid>

            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="教练电话"
                name="coachPhone"
                value={formData.coachPhone}
                onChange={handleChange}
              />
            </Grid>
            </>}
            <Grid item xs={12}>
              <TextField
                fullWidth
                label="备注"
                name="remark"
                value={formData.remark}
                onChange={handleChange}
                multiline
                minRows={3}
                inputProps={{ maxLength: 1000 }}
                helperText="仅供管理员记录，最多 1000 字"
              />
            </Grid>
            {photoRequired && (
              <Grid item xs={12}>
                <Box sx={{ border: '1px dashed', borderColor: errors.photo ? 'error.main' : 'divider', borderRadius: 1, p: 2 }}>
                  <Typography variant="subtitle2">{'\u8fd0\u52a8\u5458\u7167\u7247'} *</Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{'\u4ec5\u652f\u6301 JPG\u3001PNG\uff0c\u5355\u5f20\u4e0d\u8d85\u8fc7 10MB\u3002'}</Typography>
                  <input accept="image/jpeg,image/png" id="admin-participant-photo" type="file" style={{ display: 'none' }} onChange={handlePhotoChange} />
                  <label htmlFor="admin-participant-photo"><Button component="span" variant="outlined">{'\u4e0a\u4f20\u7167\u7247'}</Button></label>
                  {selectedPhoto && <Typography variant="body2" sx={{ mt: 1 }}>{'\u5df2\u9009\u62e9\uff1a'}{selectedPhoto.name}</Typography>}
                  {errors.photo && <FormHelperText error>{errors.photo}</FormHelperText>}
                </Box>
              </Grid>
            )}
          </Grid>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={submitting}>取消</Button>
        <Button onClick={handleSubmit} variant="contained" disabled={loading || submitting}>
          {submitting ? <CircularProgress size={24} /> : (editData ? '保存修改' : '直接添加')}
        </Button>
      </DialogActions>
    </Dialog>
    {editTrampolineCoaches && canManageTestStatus && <RenameTrampolineUnitDialog open={open && renameUnitOpen} competitionId={competitionId}
      originalName={editData.schoolName || ''} initialName={formData.schoolName} onClose={() => setRenameUnitOpen(false)} onSuccess={result => { setRenameUnitOpen(false); onSuccess(result); }} />}
    </>
  );
};

export default AddParticipantModal;
