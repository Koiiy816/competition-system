import WushuFeeTable from '../components/participants/WushuFeeTable';
import MergeAthleteDialog from '../components/participants/MergeAthleteDialog';
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  Box,
  Typography,
  Grid,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Button,
  Divider,
  Chip,
  CircularProgress,
  Alert,
  TextField,
  InputAdornment,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  IconButton,
  Tooltip,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  Tabs,
  Tab,
  TablePagination,
  Accordion,
  AccordionSummary,
  AccordionDetails,
} from '@mui/material';
import {
  Search as SearchIcon,
  FilterList as FilterListIcon,
  CheckCircle as CheckCircleIcon,
  Cancel as CancelIcon,
  Delete as DeleteIcon,
  Person as PersonIcon,
  Group as GroupIcon,
  ExpandMore as ExpandMoreIcon,
  Download as DownloadIcon,
  UploadFile as UploadFileIcon,
  Edit as EditIcon,
  Photo as PhotoIcon,
  Visibility as VisibilityIcon,
  ContentCopy as ContentCopyIcon,
  Print as PrintIcon,
} from '@mui/icons-material';
import * as XLSX from 'xlsx';
import { useAuth } from '../contexts/AuthContext';
import participantService from '../services/participantService';
import competitionService from '../services/competitionService';
import PersonAddIcon from '@mui/icons-material/PersonAdd';
import ScienceIcon from '@mui/icons-material/Science'; // Import icon for test participant
import AddParticipantModal from '../components/participants/AddParticipantModal';
import DivingPlanPrintPreview from '../components/DivingPlanPrintPreview';
import EditRegistrationModal from '../components/participants/EditRegistrationModal';
import systemService from '../services/systemService';
import { getSportType } from '../utils/competitionType';
import BrandWatermark from '../components/BrandWatermark';
import { getAgeGroupDisplayName, getEventDisplayName, getParticipantGroupTitle } from '../utils/trampolineRegistration';
import TrampolineRegistrationExport from '../components/participants/TrampolineRegistrationExport';
import { createWushuRegistrationPdf, createWushuGroupedRegistrationPdf } from '../utils/wushuRegistrationPdf';

// 标签面板组件
function TabPanel(props) {
  const { children, value, index, ...other } = props;

  return (
    <div
      role="tabpanel"
      hidden={value !== index}
      id={`participants-tabpanel-${index}`}
      aria-labelledby={`participants-tab-${index}`}
      {...other}
    >
      {value === index && (
        <Box sx={{ p: 3 }}>
          {children}
        </Box>
      )}
    </div>
  );
}

const ParticipantsPage = ({ myRegistrations = false }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  
  const [registrationEditing, setRegistrationEditing] = useState(null);
  const [registrationEditEnabled, setRegistrationEditEnabled] = useState(false);
  const [registrationDocuments, setRegistrationDocuments] = useState(null);
  const [registrationDocumentsLoading, setRegistrationDocumentsLoading] = useState(false);
  const [registrationDocumentOverview, setRegistrationDocumentOverview] = useState([]);
  const [registrationDocumentOverviewLoading, setRegistrationDocumentOverviewLoading] = useState(false);
  const [registrationDocumentArchiveUserId, setRegistrationDocumentArchiveUserId] = useState('');
  const [registrationDocumentDeletingUserId, setRegistrationDocumentDeletingUserId] = useState('');
  const [registrationDocumentDeletingAttachmentId, setRegistrationDocumentDeletingAttachmentId] = useState('');
  const [registrationDocumentPreview, setRegistrationDocumentPreview] = useState(null);
  const [registrationDocumentPreviewLoading, setRegistrationDocumentPreviewLoading] = useState('');
  const [registrationDocumentAssociation, setRegistrationDocumentAssociation] = useState(null);
  const [registrationDocumentAssociationTarget, setRegistrationDocumentAssociationTarget] = useState('');
  const [registrationDocumentAssociationSaving, setRegistrationDocumentAssociationSaving] = useState(false);
  const [registrationDocumentUploading, setRegistrationDocumentUploading] = useState('');
  const [registrationDocumentParticipantId, setRegistrationDocumentParticipantId] = useState('');
  const [mergeAthleteOpen, setMergeAthleteOpen] = useState(false);
  useEffect(() => {
    let active = true;
    const refresh = () => systemService.getSettings()
      .then(response => { if (active) setRegistrationEditEnabled(response.data?.some(item => item.key === 'wushu_registration_edit_enabled' && item.value === true)); })
      .catch(() => { if (active) setRegistrationEditEnabled(false); });
    if (myRegistrations) {
      refresh();
      window.addEventListener('focus', refresh);
    }
    return () => { active = false; window.removeEventListener('focus', refresh); };
  }, [myRegistrations]);
  const registrationCompetition = participant => competitions.find(item => item._id === (participant.competition?._id || participant.competition)) || participant.competition;
  const supportsControlledRegistrationEdit = participant => ['wushu', 'trampoline'].includes(getSportType(registrationCompetition(participant)));
  const canEditRegistration = participant => {
    const competition = registrationCompetition(participant);
    return myRegistrations && user?.roles?.includes('organization') && registrationEditEnabled
      && supportsControlledRegistrationEdit(participant) && competition?.status === 'registration'
      && new Date(competition.registrationDeadline).getTime() > Date.now()
      && !participant.isVirtualTeam && !participant.isCheckedIn
      && !['checked', 'absent'].includes(participant.checkInStatus);
  };

  // 状态
  const [participants, setParticipants] = useState([]);
  const [groupedParticipants, setGroupedParticipants] = useState([]);
  const groupedRequestVersion = useRef(0);
  const [competitions, setCompetitions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingGrouped, setLoadingGrouped] = useState(false);
  const [error, setError] = useState('');
  const [tabValue, setTabValue] = useState(0);
  const [actionLoading, setActionLoading] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [divingPlanPrintOpen, setDivingPlanPrintOpen] = useState(false);
  const [divingPlanPrintParticipants, setDivingPlanPrintParticipants] = useState([]);
  const [exportingWushuPdf, setExportingWushuPdf] = useState(false);
  
  // 分页状态
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [totalCount, setTotalCount] = useState(0);
  const [uniqueParticipantCount, setUniqueParticipantCount] = useState(0);
  const [unlinkedRegistrationCount, setUnlinkedRegistrationCount] = useState(0);

  // 对话框状态
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogAction, setDialogAction] = useState(null);
  const [selectedParticipant, setSelectedParticipant] = useState(null);
  const [photoDialogOpen, setPhotoDialogOpen] = useState(false);
  const [photoDialogUrl, setPhotoDialogUrl] = useState('');
  const [photoDialogParticipant, setPhotoDialogParticipant] = useState(null);
  
  // 导入Excel相关状态
  const [importDialogOpen, setImportDialogOpen] = useState(false);

  // 手动添加参赛者模态框状态
  const [addParticipantDialogOpen, setAddParticipantDialogOpen] = useState(false);
  const [editingParticipant, setEditingParticipant] = useState(null);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState({ current: 0, total: 0, success: 0, fail: 0 });
  const [importFailureDetails, setImportFailureDetails] = useState([]);
  
  // 过滤和搜索状态
  const [filters, setFilters] = useState({
    search: '',
    competitionId: '',
    status: '',
    type: ''
  });
  
  // 显示过滤器
  const [showFilters, setShowFilters] = useState(false);
  
  // 检查用户是否是管理员或比赛主裁判
  const isAdminOrChiefReferee = user?.roles?.includes('admin') || user?.roles?.includes('chief_referee');
  const canUseDivingPlanPdf = user?.roles?.some((role) => ['admin', 'chief_referee', 'referee'].includes(role));
  const selectedCompetition = competitions.find((competition) => competition._id === filters.competitionId);
  const isDivingCompetition = /跳水|跳板|跳台/.test([selectedCompetition?.type, selectedCompetition?.name].filter(Boolean).join(' '));
  const photosEnabled = selectedCompetition?.participantRequirements?.requirePhoto === true;
  
  // 决定是否能查看标签页和列表（管理员/主裁/裁判 或 开启了"我的报名"功能）
  const canViewParticipants = canUseDivingPlanPdf || myRegistrations;
  const canViewSchoolGroups = canViewParticipants && (!myRegistrations || getSportType(selectedCompetition) === 'trampoline');
  const isTrampolineRegistration = getSportType(selectedCompetition) === 'trampoline';
  const isAdmin = user?.roles?.includes('admin');

  const registrationDocumentSlots = [
    { key: 'riskNotice', label: '盖章版自愿参赛责任及风险告知书' },
    { key: 'insurance', label: '比赛当天保险' },
    { key: 'paperRegistrationForm', label: '纸质版报名表' }
  ];
  const documentParticipantOptions = [...new Map(participants.map(participant => [participant.name || participant.teamName || participant._id, participant])).values()];
  const participantDocumentGroups = [...participants.reduce((groups, participant) => {
    const key = participant.name || participant.teamName || participant._id;
    const group = groups.get(key) || { key, name: participant.name || participant.teamName || '未命名选手', ids: [] };
    group.ids.push(String(participant._id));
    groups.set(key, group);
    return groups;
  }, new Map()).values()];
  const participantDocumentSummary = participantDocumentGroups.reduce((summary, group) => {
    const hasMissingDocument = registrationDocumentSlots.some(({ key }) => !(registrationDocuments?.attachments || []).some(document =>
      document.type === key && group.ids.includes(String(document.participant))));
    if (hasMissingDocument) summary.needSupplement += 1;
    else summary.complete += 1;
    return summary;
  }, { complete: 0, needSupplement: 0 });
  const registrationDocumentCount = (registrationDocuments?.attachments || []).length;
  const adminDocumentOverviewSummary = registrationDocumentOverview.reduce((summary, unit) => {
    if (unit.athletes.some(athlete => athlete.submittedTypes.length < registrationDocumentSlots.length)) summary.needSupplement += 1;
    else summary.complete += 1;
    return summary;
  }, { complete: 0, needSupplement: 0 });
  const activeDocumentUnits = registrationDocumentOverview.filter(unit => unit.athleteCount > 0);
  const archivedDocumentUnits = registrationDocumentOverview.filter(unit => unit.athleteCount === 0);
  const adminDocumentSections = [
    { key: 'active', title: '当前报名单位', description: '仍有参赛选手的单位', units: activeDocumentUnits },
    { key: 'archived', title: '历史留档材料', description: '报名已清空，仅保留材料归档的单位', units: archivedDocumentUnits }
  ].filter(section => section.units.length > 0);

  const uploadRegistrationDocument = async (key, file) => {
    if (!file || !filters.competitionId) return;
    if (file.size > 50 * 1024 * 1024) { setError('每份单位报名材料不能超过 50MB。'); return; }
    setRegistrationDocumentUploading(key);
    setError('');
    try {
      const formData = new FormData();
      formData.append('type', key);
      if (registrationDocumentParticipantId) formData.append('participantId', registrationDocumentParticipantId);
      formData.append('files', file);
      const response = await fetch(`/api/competitions/${filters.competitionId}/participants/registration-documents`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
        body: formData
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || '上传单位报名材料失败');
      setRegistrationDocuments(result.data || null);
      setSuccessMessage('单位报名材料已上传。');
    } catch (uploadError) {
      setError(uploadError.message || '上传单位报名材料失败');
    } finally {
      setRegistrationDocumentUploading('');
    }
  };

  const deleteRegistrationDocument = async (attachmentId) => {
    if (!filters.competitionId || !window.confirm('确定删除这份上传材料吗？')) return;
    setRegistrationDocumentUploading(attachmentId);
    try {
      const response = await fetch(`/api/competitions/${filters.competitionId}/participants/registration-documents/${attachmentId}`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || '删除材料失败');
      setRegistrationDocuments(result.data || null);
      setSuccessMessage('上传材料已删除。');
    } catch (deleteError) {
      setError(deleteError.message || '删除材料失败');
    } finally {
      setRegistrationDocumentUploading('');
    }
  };

  const downloadRegistrationDocumentArchive = async (unit) => {
    if (!filters.competitionId || !unit?.userId) return;
    setRegistrationDocumentArchiveUserId(unit.userId);
    setError('');
    try {
      const response = await fetch(`/api/competitions/${filters.competitionId}/participants/registration-documents/overview/${unit.userId}/archive`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.message || '下载单位材料失败');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${unit.organization}_报名材料.zip`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (downloadError) {
      setError(downloadError.message || '下载单位材料失败');
    } finally {
      setRegistrationDocumentArchiveUserId('');
    }
  };

  const closeRegistrationDocumentPreview = () => setRegistrationDocumentPreview(null);

  const openRegistrationDocumentAssociation = (unit, attachment) => {
    setRegistrationDocumentAssociation({ unit, attachment });
    const currentGroup = unit.athletes.find(athlete => athlete.ids.includes(String(attachment.participant)));
    setRegistrationDocumentAssociationTarget(currentGroup?.ids[0] || '');
  };

  const closeRegistrationDocumentAssociation = () => {
    if (registrationDocumentAssociationSaving) return;
    setRegistrationDocumentAssociation(null);
    setRegistrationDocumentAssociationTarget('');
  };

  const saveRegistrationDocumentAssociation = async () => {
    const unit = registrationDocumentAssociation?.unit;
    const attachment = registrationDocumentAssociation?.attachment;
    if (!filters.competitionId || !unit?.userId || !attachment?._id || !registrationDocumentAssociationTarget) return;
    setRegistrationDocumentAssociationSaving(true);
    setError('');
    try {
      const response = await fetch(`/api/competitions/${filters.competitionId}/participants/registration-documents/overview/${unit.userId}/attachments/${attachment._id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ participantId: registrationDocumentAssociationTarget })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || '关联材料失败');
      const nextAttachmentId = result.data?.attachmentId || attachment._id;
      setRegistrationDocumentOverview(previous => previous.map(item => {
        if (item.userId !== unit.userId) return item;
        const attachments = item.attachments.map(file => String(file._id) === String(attachment._id)
          ? { ...file, _id: nextAttachmentId, participant: registrationDocumentAssociationTarget }
          : file);
        return {
          ...item,
          attachments,
          athletes: item.athletes.map(athlete => ({
            ...athlete,
            submittedTypes: registrationDocumentSlots.filter(({ key }) => attachments.some(file => file.type === key && athlete.ids.includes(String(file.participant))))
          }))
        };
      }));
      setSuccessMessage(result.message || '材料关联已保存。');
      setRegistrationDocumentAssociation(null);
      setRegistrationDocumentAssociationTarget('');
    } catch (associationError) {
      setError(associationError.message || '关联材料失败');
    } finally {
      setRegistrationDocumentAssociationSaving(false);
    }
  };

  const previewRegistrationDocumentAttachment = async (unit, attachment) => {
    if (!filters.competitionId || !unit?.userId || !attachment?._id) return;
    if (!String(attachment.mimetype || '').startsWith('image/')) {
      setError('当前仅支持直接预览图片文件；PDF 等其他文件请单独下载查看。');
      return;
    }
    setRegistrationDocumentPreviewLoading(attachment._id);
    setError('');
    try {
      const response = await fetch(`/api/competitions/${filters.competitionId}/participants/registration-documents/overview/${unit.userId}/attachments/${attachment._id}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.message || '预览材料失败');
      }
      const blob = await response.blob();
      setRegistrationDocumentPreview({ name: attachment.originalName, url: URL.createObjectURL(blob) });
    } catch (previewError) {
      setError(previewError.message || '预览材料失败');
    } finally {
      setRegistrationDocumentPreviewLoading('');
    }
  };

  const downloadRegistrationDocumentAttachment = async (unit, attachment) => {
    if (!filters.competitionId || !unit?.userId || !attachment?._id) return;
    setRegistrationDocumentPreviewLoading(attachment._id);
    setError('');
    try {
      const response = await fetch(`/api/competitions/${filters.competitionId}/participants/registration-documents/overview/${unit.userId}/attachments/${attachment._id}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.message || '下载材料失败');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = attachment.originalName || '报名材料';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (downloadError) {
      setError(downloadError.message || '下载材料失败');
    } finally {
      setRegistrationDocumentPreviewLoading('');
    }
  };

  useEffect(() => () => {
    if (registrationDocumentPreview?.url) URL.revokeObjectURL(registrationDocumentPreview.url);
  }, [registrationDocumentPreview]);

  const deleteRegistrationDocumentArchive = async (unit) => {
    if (!filters.competitionId || !unit?.userId) return;
    const message = unit.athleteCount === 0
      ? `确定永久删除“${unit.organization}”的历史留档材料吗？此操作会删除服务器原文件，无法恢复。`
      : `确定永久删除“${unit.organization}”的全部报名材料吗？该单位的报名选手不会删除，但材料文件无法恢复。`;
    if (!window.confirm(message)) return;
    setRegistrationDocumentDeletingUserId(unit.userId);
    setError('');
    try {
      const response = await fetch(`/api/competitions/${filters.competitionId}/participants/registration-documents/overview/${unit.userId}`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || '删除单位材料失败');
      setRegistrationDocumentOverview(previous => previous.filter(item => item.userId !== unit.userId));
      setSuccessMessage(result.message || '该单位全部报名材料已删除。');
    } catch (deleteError) {
      setError(deleteError.message || '删除单位材料失败');
    } finally {
      setRegistrationDocumentDeletingUserId('');
    }
  };

  const deleteRegistrationDocumentAttachmentAsAdmin = async (unit, attachment) => {
    if (!filters.competitionId || !unit?.userId || !attachment?._id) return;
    if (!window.confirm(`确定删除“${attachment.originalName}”吗？只会删除这一份选手材料，无法恢复。`)) return;
    setRegistrationDocumentDeletingAttachmentId(attachment._id);
    setError('');
    try {
      const response = await fetch(`/api/competitions/${filters.competitionId}/participants/registration-documents/overview/${unit.userId}/attachments/${attachment._id}`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || '删除选手材料失败');
      setRegistrationDocumentOverview(previous => previous.map(item => {
        if (item.userId !== unit.userId) return item;
        const attachments = item.attachments.filter(file => file._id !== attachment._id);
        return {
          ...item,
          attachments,
          attachmentCount: attachments.length,
          athletes: item.athletes.map(athlete => ({
            ...athlete,
            submittedTypes: registrationDocumentSlots.filter(({ key }) => attachments.some(file => file.type === key && athlete.ids.includes(String(file.participant))))
          }))
        };
      }));
      setSuccessMessage(result.message || '选手材料已删除。');
    } catch (deleteError) {
      setError(deleteError.message || '删除选手材料失败');
    } finally {
      setRegistrationDocumentDeletingAttachmentId('');
    }
  };

  const exportRegistrationDocumentOverview = () => {
    if (!selectedCompetition) return;
    const rows = registrationDocumentOverview.flatMap(unit => unit.athletes.length ? unit.athletes.map(athlete => {
      const row = { 参赛单位: unit.organization, 选手: athlete.name, 已上传文件数: unit.attachmentCount };
      registrationDocumentSlots.forEach(({ key, label }) => { row[label] = athlete.submittedTypes.includes(key) ? '已提交' : '待补交'; });
      return row;
    }) : [{ 参赛单位: unit.organization, 选手: '无报名选手', 已上传文件数: unit.attachmentCount, 材料状态: '仅有单位材料' }]);
    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, '单位材料提交状态');
    XLSX.writeFile(workbook, `${selectedCompetition.name || '蹦床赛事'}_单位材料提交状态.xlsx`);
  };

  const handleExportWushuPdf = async () => {
    if (!selectedCompetition || getSportType(selectedCompetition) !== 'wushu') return;
    setExportingWushuPdf(true);
    setError('');
    try {
      // /me 由后端按登录账号限定范围，不使用当前列表的分页或筛选结果。
      const response = await participantService.getMyParticipations(selectedCompetition._id);
      const pdf = await createWushuRegistrationPdf(response.data || [], selectedCompetition);
      const filename = `${selectedCompetition.name}_报名明细`.replace(/[\\/:*?"<>|]/g, '_');
      pdf.save(`${filename}.pdf`);
    } catch (err) {
      setError(err.message || '导出报名 PDF 失败，请重试');
    } finally {
      setExportingWushuPdf(false);
    }
  };

  const handleExportWushuGroupedPdf = async () => {
    if (!selectedCompetition || getSportType(selectedCompetition) !== 'wushu' || loadingGrouped) return;
    setExportingWushuPdf(true);
    setError('');
    try {
      const pdf = await createWushuGroupedRegistrationPdf(groupedParticipants, selectedCompetition);
      const filename = `${selectedCompetition.name}_按项目分组报名表`.replace(/[\\/:*?"<>|]/g, '_');
      pdf.save(`${filename}.pdf`);
    } catch (err) {
      setError(err.message || '导出项目分组 PDF 失败，请重试');
    } finally {
      setExportingWushuPdf(false);
    }
  };
  
  // 导出参赛者（按单位格式，仅在按单位分组标签下有效）
  const handleExportSchoolFormat = async () => {
    if (!filters.competitionId) {
      setError('请先选择一个比赛');
      return;
    }

    try {
      setActionLoading(true);
      
      // 直接使用前端已经加载好的分组数据，避免后端路由或网络问题
      if (!groupedParticipants || groupedParticipants.length === 0) {
        throw new Error('当前没有可导出的数据，请确保列表已加载。');
      }

      // 遍历前端数据，自行组装 Excel 需要的格式
      const exportData = groupedParticipants.map(group => {
        let leader = '';
        let leaderPhone = '';
        let coach = '';
        let coachPhone = '';
        const maleNames = new Set();
        const femaleNames = new Set();

        (group.participants || []).forEach(p => {
          // 提取领队教练
          if (p.teamLeader && !leader) leader = p.teamLeader;
          if (p.leaderPhone && !leaderPhone) leaderPhone = p.leaderPhone;
          if (p.coach && !coach) coach = p.coach;
          if (p.coachPhone && !coachPhone) coachPhone = p.coachPhone;

          // 不再区分集体项目，全部按性别填入选手名单
          const name = p.name || '未知姓名';
          if (p.gender === 'male' || p.gender === '男') {
            maleNames.add(name);
          } else if (p.gender === 'female' || p.gender === '女') {
            femaleNames.add(name);
          } else {
            maleNames.add(name); // 默认放入男子
          }
        });

        return {
          '报名单位': group.schoolName || group.displayName || '未知单位',
          '领队信息': leader ? `${leader} (${leaderPhone})` : '无',
          '教练信息': coach ? `${coach} (${coachPhone})` : '无',
          '男子选手': Array.from(maleNames).join(' '),
          '女子选手': Array.from(femaleNames).join(' ')
        };
      });

      // 创建工作表
      const ws = XLSX.utils.json_to_sheet(exportData);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, '参赛代表队名单');
      
      // 获取当前比赛的名称
      const currentComp = competitions.find(c => c._id === filters.competitionId);
      const compName = currentComp ? currentComp.name : '比赛';
      
      // 设置列宽使其更美观
      const colWidths = [
        { wch: 20 }, // 报名单位
        { wch: 20 }, // 领队信息
        { wch: 20 }, // 教练信息
        { wch: 40 }, // 男子选手 (加宽一点以容纳更多名字)
        { wch: 40 }  // 女子选手 (加宽一点以容纳更多名字)
      ];
      ws['!cols'] = colWidths;

      // 导出Excel
      XLSX.writeFile(wb, `${compName}_参赛代表队名单.xlsx`);
      
      setSuccessMessage('参赛代表队名单导出成功！');
    } catch (error) {
      console.error('Export error:', error);
      setError(error.message || '导出失败');
    } finally {
      setActionLoading(false);
      setTimeout(() => setSuccessMessage(''), 3000);
    }
  };

  // 导出人员统计一览表
  const handleExportStatisticsFormat = async () => {
    if (!filters.competitionId) {
      setError('请先选择一个比赛');
      return;
    }

    try {
      setActionLoading(true);
      
      if (!groupedParticipants || groupedParticipants.length === 0) {
        throw new Error('当前没有可导出的数据，请确保列表已加载。');
      }

      const statsData = [];
      let index = 1;
      
      // 用于计算总计的变量
      let totalMaleAthletes = 0;
      let totalFemaleAthletes = 0;
      let totalMaleLeaders = 0;
      let totalMaleCoaches = 0;
      let grandTotal = 0;

      groupedParticipants.forEach(group => {
        let maleAthletes = new Set();
        let femaleAthletes = new Set();
        let leaders = new Set();
        let coaches = new Set();

        (group.participants || []).forEach(p => {
          // 统计选手
          const name = p.name || '未知姓名';
          if (p.gender === 'male' || p.gender === '男') {
            maleAthletes.add(name);
          } else if (p.gender === 'female' || p.gender === '女') {
            femaleAthletes.add(name);
          } else {
            maleAthletes.add(name); // 默认放男列
          }

          // 统计领队 (以名字区分，无性别字段，默认放男列，女列留空)
          if (p.teamLeader && p.teamLeader.trim() !== '') {
            leaders.add(p.teamLeader.trim());
          }

          // 统计教练
          if (p.coach && p.coach.trim() !== '') {
            coaches.add(p.coach.trim());
          }
        });

        const maleCount = maleAthletes.size;
        const femaleCount = femaleAthletes.size;
        const leaderCount = leaders.size;
        const coachCount = coaches.size;
        
        // 我们没有医生的数据，全部为0
        const total = maleCount + femaleCount + leaderCount + coachCount;

        if (total > 0) {
          // 累加到总计
          totalMaleAthletes += maleCount;
          totalFemaleAthletes += femaleCount;
          totalMaleLeaders += leaderCount;
          totalMaleCoaches += coachCount;
          grandTotal += total;

          statsData.push([
            index++,
            group.schoolName || group.displayName || '未知单位',
            maleCount > 0 ? maleCount : '-',
            femaleCount > 0 ? femaleCount : '-',
            leaderCount > 0 ? leaderCount : '-',
            '-', // 领队 女
            coachCount > 0 ? coachCount : '-',
            '-', // 教练 女
            '-', // 随队队医 男
            '-', // 随队队医 女
            total
          ]);
        }
      });

      // 添加总计行
      if (statsData.length > 0) {
        statsData.push([
          '总计', // 将覆盖序号和参赛队两列
          null,
          totalMaleAthletes > 0 ? totalMaleAthletes : '-',
          totalFemaleAthletes > 0 ? totalFemaleAthletes : '-',
          totalMaleLeaders > 0 ? totalMaleLeaders : '-',
          '-',
          totalMaleCoaches > 0 ? totalMaleCoaches : '-',
          '-',
          '-',
          '-',
          grandTotal
        ]);
      }

      const currentComp = competitions.find(c => c._id === filters.competitionId);
      const compName = currentComp ? currentComp.name : '比赛';
      const title = `${compName} 人员统计一览表`;

      // 构造工作表数组 (AOA - Array of Arrays)
      const wsData = [
        [title, null, null, null, null, null, null, null, null, null, null],
        ['序号', '参赛队', '选手', null, '领队', null, '教练', null, '随队队医', null, '总数'],
        [null, null, '男', '女', '男', '女', '男', '女', '男', '女', null],
        ...statsData
      ];

      const ws = XLSX.utils.aoa_to_sheet(wsData);

      // 合并单元格
      const merges = [
        { s: { r: 0, c: 0 }, e: { r: 0, c: 10 } }, // 标题跨所有列
        { s: { r: 1, c: 0 }, e: { r: 2, c: 0 } }, // 序号
        { s: { r: 1, c: 1 }, e: { r: 2, c: 1 } }, // 参赛队
        { s: { r: 1, c: 2 }, e: { r: 1, c: 3 } }, // 选手
        { s: { r: 1, c: 4 }, e: { r: 1, c: 5 } }, // 领队
        { s: { r: 1, c: 6 }, e: { r: 1, c: 7 } }, // 教练
        { s: { r: 1, c: 8 }, e: { r: 1, c: 9 } }, // 随队队医
        { s: { r: 1, c: 10 }, e: { r: 2, c: 10 } } // 总数
      ];

      // 如果有总计行，合并总计行的前两列 (序号和参赛队)
      if (statsData.length > 0) {
        const totalRowIndex = 3 + statsData.length - 1; // 标题1 + 表头2 + 数据行数 - 1 (索引从0开始)
        merges.push({ s: { r: totalRowIndex, c: 0 }, e: { r: totalRowIndex, c: 1 } });
      }

      ws['!merges'] = merges;

      // 设置列宽
      ws['!cols'] = [
        { wch: 8 },  // 序号
        { wch: 30 }, // 参赛队
        { wch: 8 },  // 选手男
        { wch: 8 },  // 选手女
        { wch: 8 },  // 领队男
        { wch: 8 },  // 领队女
        { wch: 8 },  // 教练男
        { wch: 8 },  // 教练女
        { wch: 10 }, // 医生男
        { wch: 10 }, // 医生女
        { wch: 10 }  // 总数
      ];

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, '人员统计一览表');
      
      XLSX.writeFile(wb, `${compName}_人员统计一览表.xlsx`);
      
      setSuccessMessage('人员统计一览表导出成功！');
    } catch (error) {
      console.error('Export error:', error);
      setError(error.message || '导出失败');
    } finally {
      setActionLoading(false);
      setTimeout(() => setSuccessMessage(''), 3000);
    }
  };


  // 导出项目人数统计表
  const handleExportEventStatistics = async () => {
    if (!filters.competitionId) {
      setError('请先选择一个比赛');
      return;
    }

    try {
      setActionLoading(true);
      
      if (!groupedParticipants || groupedParticipants.length === 0) {
        throw new Error('当前没有可导出的数据，请确保列表已加载。');
      }

      // 统计数据
      const eventStats = {};
      let totalParticipants = 0;
      let totalTeams = 0;

      groupedParticipants.forEach(group => {
        // displayName 示例: "初级南拳 (男子U10组)" 或 "某某学校 - 集体项目"
        const eventName = group.event || '未分类项目';
        const isCollective = eventName.includes('集体') || (group.ageGroup || '').includes('混合集体') || eventName.includes('武术操');
        
        // 我们以具体的项目名称+组别作为统计维度
        // 如果是集体项目，同一个 displayName 通常就代表一支队伍
        let key = group.displayName || eventName;
        
        // 修正集体项目的显示名称
        if (isCollective) {
          // 为了更好看，我们把集体项目归类
          // 假设我们要统计具体集体项目（如“小学组武术操”）总共有多少队，多少人
          key = `${eventName}`;
          if (group.ageGroup) {
            key += ` (${group.ageGroup})`;
          }
        }

        if (!eventStats[key]) {
          eventStats[key] = {
            name: key,
            isCollective: isCollective,
            peopleCount: 0,
            teamCount: 0
          };
        }

        const count = (group.participants || []).length;
        eventStats[key].peopleCount += count;
        totalParticipants += count;

        if (isCollective) {
          eventStats[key].teamCount += 1;
          totalTeams += 1;
        }
      });

      // 转换为数组并排序 (先个人项目，后集体项目)
      const statsArray = Object.values(eventStats).sort((a, b) => {
        if (a.isCollective && !b.isCollective) return 1;
        if (!a.isCollective && b.isCollective) return -1;
        return a.name.localeCompare(b.name, 'zh-CN');
      });

      // 构造 Excel 数据
      const wsData = [
        ['项目人数统计表'],
        ['序号', '项目名称', '参赛类型', '参赛人数', '参赛队伍数 (仅集体项目)']
      ];

      let index = 1;
      statsArray.forEach(stat => {
        wsData.push([
          index++,
          stat.name,
          stat.isCollective ? '集体项目' : '个人项目',
          stat.peopleCount,
          stat.isCollective ? stat.teamCount : '-'
        ]);
      });

      // 添加总计
      wsData.push([
        '总计',
        null,
        null,
        totalParticipants,
        totalTeams > 0 ? totalTeams : '-'
      ]);

      const ws = XLSX.utils.aoa_to_sheet(wsData);

      // 合并单元格
      const merges = [
        { s: { r: 0, c: 0 }, e: { r: 0, c: 4 } }, // 标题
        { s: { r: wsData.length - 1, c: 0 }, e: { r: wsData.length - 1, c: 2 } } // 总计行合并前三列
      ];
      ws['!merges'] = merges;

      // 列宽
      ws['!cols'] = [
        { wch: 8 },  // 序号
        { wch: 40 }, // 项目名称
        { wch: 15 }, // 参赛类型
        { wch: 15 }, // 参赛人数
        { wch: 25 }  // 队伍数
      ];

      const currentComp = competitions.find(c => c._id === filters.competitionId);
      const compName = currentComp ? currentComp.name : '比赛';
      const wb = XLSX.utils.book_new();
      
      XLSX.utils.book_append_sheet(wb, ws, '项目人数统计');
      XLSX.writeFile(wb, `${compName}_项目人数统计表.xlsx`);
      
      setSuccessMessage('项目人数统计表导出成功！');
    } catch (error) {
      console.error('Export error:', error);
      setError(error.message || '导出失败');
    } finally {
      setActionLoading(false);
      setTimeout(() => setSuccessMessage(''), 3000);
    }
  };

  // 导出完整报名表 (纯前端生成，避免后端报错)
  const handleExport = async (format) => {
    if (!filters.competitionId) {
      setError('请先选择一个比赛');
      return;
    }

    try {
      setActionLoading(true);
      
      // 直接使用前端已经加载好的所有数据进行导出，不依赖后端
      const competitionId = filters.competitionId;
      // 临时拉取该比赛所有人的列表（不分页）
      const response = await participantService.getParticipants(competitionId, { limit: 10000 });
      const allData = response.data || [];
      
      if (allData.length === 0) {
        throw new Error('没有可导出的数据');
      }

      // 先按代表单位升序排列，再按比赛项目排列，让同一单位的项目连续显示。
      // 保留原始索引作为最后的排序依据，确保相同单位及项目内的顺序稳定。
      const sortedData = allData
        .map((participant, index) => ({ participant, index }))
        .sort((a, b) => {
          const schoolComparison = (a.participant.schoolName || '').localeCompare(
            b.participant.schoolName || '',
            'zh-CN'
          );
          if (schoolComparison !== 0) return schoolComparison;

          const eventComparison = (a.participant.event || '').localeCompare(
            b.participant.event || '',
            'zh-CN'
          );
          return eventComparison !== 0 ? eventComparison : a.index - b.index;
        });

      // 将数据格式化为 Excel 需要的格式
      const exportData = sortedData.map(({ participant: p }, index) => {
        let genderStr = p.gender;
        if (genderStr === 'male') genderStr = '男';
        if (genderStr === 'female') genderStr = '女';
        
        let statusStr = p.status;
        if (statusStr === 'pending') statusStr = '待审核';
        if (statusStr === 'approved') statusStr = '已通过';
        if (statusStr === 'rejected') statusStr = '已拒绝';

        return {
          '序号': index + 1,
          '姓名': p.type === 'team' ? p.teamName : (p.name || ''),
          '性别': genderStr || '-',
          '身份证号': p.idCard || '-',
          '年龄组别': p.ageGroup || p.grade || '-',
          '比赛项目': p.event || '-',
          // 旧报名资料将具体套路写在备注；新报名资料使用 eventDetail。
          // 导出时优先保留备注，确保传统拳术／器械的具体套路不会遗漏。
          '项目详情': p.additionalInfo?.notes || p.additionalInfo?.eventDetail || '-',
          '代表单位': p.schoolName || '-',
          '队伍编号': p.groupTeam || '-',
          '领队': p.teamLeader || '-',
          '领队电话': p.leaderPhone || '-',
          '教练': p.coach || '-',
          '教练电话': p.coachPhone || '-',
          '是否测试人员': p.isTest ? '是' : '否',
          '报名状态': statusStr,
          '报名时间': new Date(p.registrationDate).toLocaleString()
        };
      });

      // 创建工作表
      const ws = XLSX.utils.json_to_sheet(exportData);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, '完整报名表');
      
      // 获取当前比赛的名称
      const currentComp = competitions.find(c => c._id === filters.competitionId);
      const compName = currentComp ? currentComp.name : '比赛';
      
      // 设置列宽
      ws['!cols'] = [
        { wch: 8 },  // 序号
        { wch: 15 }, // 姓名
        { wch: 8 },  // 性别
        { wch: 20 }, // 身份证号
        { wch: 15 }, // 年龄组别
        { wch: 25 }, // 比赛项目
        { wch: 30 }, // 项目详情
        { wch: 25 }, // 代表单位
        { wch: 15 }, // 队伍编号
        { wch: 12 }, // 领队
        { wch: 15 }, // 领队电话
        { wch: 12 }, // 教练
        { wch: 15 }, // 教练电话
        { wch: 15 }, // 是否测试人员
        { wch: 12 }, // 报名状态
        { wch: 22 }  // 报名时间
      ];

      // 导出Excel
      XLSX.writeFile(wb, `${compName}_完整报名表.xlsx`);
      
      setSuccessMessage('完整报名表导出成功！');
    } catch (error) {
      console.error('Export error:', error);
      setError(error.message || '导出完整报名表失败');
    } finally {
      setActionLoading(false);
      setTimeout(() => setSuccessMessage(''), 3000);
    }
  };

  const handleExportDivingActionPlans = async () => {
    if (!filters.competitionId) {
      setError('请先选择一个比赛');
      return;
    }

    try {
      setActionLoading(true);
      const response = await participantService.getParticipants(filters.competitionId, { limit: 10000 });
      const divingParticipants = (response.data || []).filter((participant) => /跳水|跳板|跳台|陆上|陸上|冰棍|倒下|素质/.test(String(participant.event || '')));
      if (!divingParticipants.length) throw new Error('当前比赛没有可导出的跳水报名记录');

      setDivingPlanPrintParticipants(divingParticipants);
      setDivingPlanPrintOpen(true);
    } catch (exportError) {
      console.error('跳水动作表打开失败:', exportError);
      setError(exportError.message || '跳水动作表打开失败');
    } finally {
      setActionLoading(false);
    }
  };

  // 下载导入模板
  const handleDownloadTemplate = () => {
    const templateData = [
      ['姓名', '性别(男/女)', '年龄组别', '身份证号', '比赛项目', '代表单位', '领队', '教练', '是否测试人员(是/否)', '双人配对码', '参赛者编号'],
      ['张三', '男', 'U16组', '440304201001011234', '自选长拳', '福田区代表队', '王教练', '李教练', '否'],
      ['李四', '女', '小学乙组', '440304201001011235', '初级刀术', '南山实验教育集团', '张领队', '赵教练', '是']
    ];
    
    const ws = XLSX.utils.aoa_to_sheet(templateData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '参赛名单模板');
    XLSX.writeFile(wb, '参赛名单导入模板.xlsx');
  };

  // 处理文件上传
  const handleFileUpload = async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    if (!filters.competitionId) {
      setError('请先在上方选择一个要导入的比赛！');
      return;
    }

    setImporting(true);
    setError('');
    setSuccessMessage('');
    setImportFailureDetails([]);
    
    try {
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data);
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1 });
      
      // 跳过表头
      const dataRows = rows.slice(1)
        .map((row, index) => ({ row, excelRow: index + 2 }))
        .filter(({ row }) => row.length > 0 && row[0]);
      
      if (dataRows.length === 0) {
        throw new Error('未找到有效的数据行');
      }

      setImportProgress({ current: 0, total: dataRows.length, success: 0, fail: 0 });
      
      let successCount = 0;
      let failCount = 0;
      const importedDivingPairs = new Map();
      const batchParticipants = [];
      const failureDetails = [];

      for (let i = 0; i < dataRows.length; i++) {
        const { row, excelRow } = dataRows[i];
        setImportProgress(prev => ({ ...prev, current: i + 1 }));
        
        try {
          // 根据模板映射字段
          // 判断是否是集体项目
          // 从下拉框选中的比赛信息中查找该项目是否被标记为集体项目
          let isGroupEvent = (row[4] || '').includes('集体'); 
          
          if (filters.competitionId && competitions.length > 0) {
             const currentComp = competitions.find(c => c._id === filters.competitionId);
             if (currentComp && currentComp.events) {
                const eventConfig = currentComp.events.find(e => e.name === row[4]);
                if (eventConfig && eventConfig.isGroupEvent) {
                   isGroupEvent = true;
                }
             }
          }

          // 处理特殊的年龄组别，尝试将其标准化为比赛配置的组别
          let parsedAgeGroup = row[2] || ''; // 年龄组别在第3列 (C列)
          
          // 如果比赛配置了具体的年龄组别，尝试模糊匹配
          if (filters.competitionId && competitions.length > 0) {
            const currentComp = competitions.find(c => c._id === filters.competitionId);
            if (currentComp && currentComp.ageGroups && currentComp.ageGroups.length > 0) {
              const excelStr = parsedAgeGroup;
              // 寻找包含组别名称的配置项
              const matchedGroup = currentComp.ageGroups.find(g => {
                const standardName = g.name; 
                // 提取核心关键字，如 "U16组" 或 "小学乙组"
                const coreMatch = standardName.match(/([^组]+组)/i);
                if (coreMatch && excelStr.includes(coreMatch[1])) {
                  return true;
                }
                return standardName === excelStr || standardName.includes(excelStr);
              });
              
              if (matchedGroup) {
                parsedAgeGroup = matchedGroup.name; // 替换为标准名称
              }
            }
          }
          
          const participantData = {
            name: row[0] || '',
            athleteNumber: String(row[(rows[0] || []).indexOf('参赛者编号')] || '').trim(),
            gender: row[1] === '女' ? 'female' : 'male', // 性别在第2列 (B列)
            ageGroup: parsedAgeGroup,
            grade: parsedAgeGroup, // 同时存入 grade 字段兼容
            idCard: row[3] ? String(row[3]) : '', // 身份证在第4列 (D列)
            event: row[4] || '', // 比赛项目在第5列 (E列)
            schoolName: row[5] || '', // 代表单位在第6列 (F列)
            teamLeader: row[6] || '', // 领队在第7列 (G列)
            coach: row[7] || '', // 教练在第8列 (H列)
            insuranceConfirmed: true, // 默认已确认保险
            type: 'individual',
            isTest: row[8] === '是' // 测试人员在第9列 (I列)
          };
          
          // 如果是集体项目，将其转换为队伍报名模式
          if (isGroupEvent) {
            participantData.teamName = participantData.schoolName;
            participantData.members = [{ name: participantData.name }];
            // 保留 type: 'individual' 以便复用现在的赛程聚合逻辑，或者如果必须走 team 模式则：
            // participantData.type = 'team'; 
            // （根据我们目前的架构，前台保持 individual，后台聚并即可）
          }
          
          // 如果出生日期需要从身份证推算，也可以在这里加上逻辑
          if (participantData.idCard && participantData.idCard.length >= 14) {
            const birthStr = participantData.idCard.substring(6, 14);
            const year = birthStr.substring(0, 4);
            const month = birthStr.substring(4, 6);
            const day = birthStr.substring(6, 8);
            participantData.birthDate = new Date(`${year}-${month}-${day}`);
          }

          batchParticipants.push({ ...participantData, excelRow });
          const pairCode = String(row[9] || '').trim();
          if (pairCode && /双人|雙人/.test(String(participantData.event || ''))) {
            const pairKey = [participantData.ageGroup, participantData.event, participantData.schoolName, pairCode].map(value => String(value || '').trim()).join('|');
            const members = importedDivingPairs.get(pairKey) || [];
            members.push(excelRow);
            importedDivingPairs.set(pairKey, members);
          }
        } catch (err) {
          console.error(`第 ${i + 2} 行导入失败:`, err);
          failCount++;
          failureDetails.push({
            row: excelRow,
            name: row[0] || '未填写姓名',
            event: row[4] || '未填写项目',
            reason: err.message || err?.response?.data?.message || '服务器未返回具体原因'
          });
        }
      }

      const result = await participantService.importParticipants(filters.competitionId, batchParticipants);
      const importData = result.data || {};
      successCount = importData.imported || 0;
      failureDetails.push(...(importData.errorDetails || []));
      failCount = failureDetails.length;
      const importedByRow = new Map((importData.importedDetails || []).map((item) => [item.row, item.participant?._id]));

      let pairFailCount = 0;
      for (const memberRows of importedDivingPairs.values()) {
        const memberIds = memberRows.map((rowNumber) => importedByRow.get(rowNumber)).filter(Boolean);
        if (memberRows.length !== 2 || memberIds.length !== 2) {
          pairFailCount++;
          continue;
        }
        try {
          await participantService.setDivingPair(filters.competitionId, memberIds[0], memberIds[1]);
        } catch (pairError) {
          console.error('双人跳水自动配对失败:', pairError);
          pairFailCount++;
        }
      }

      setImportProgress(prev => ({ ...prev, success: successCount, fail: failCount }));
      setImportFailureDetails(failureDetails);
      setSuccessMessage(`批量导入完成！成功: ${successCount} 条，失败: ${failCount} 条。${importedDivingPairs.size ? ` 双人自动配对: ${importedDivingPairs.size - pairFailCount} 组成功${pairFailCount ? `，${pairFailCount} 组需在编辑页面处理` : ''}。` : ''}`);
            // 刷新列表
      await refreshLists();

    } catch (err) {
      setError(err.message || '读取 Excel 文件失败');
    } finally {
      setImporting(false);
     // 重置 input
      event.target.value = null;
    }
  };

  // 刷新单个列表或全列表的方法
  const refreshLists = async () => {
    try {
      const competitionId = filters.competitionId || (competitions.length > 0 ? competitions[0]._id : null);
      if (!competitionId) return;

      // 刷新主列表
      const params = {
        search: filters.search || undefined,
        status: filters.status || undefined,
        type: filters.type || undefined,
        page: page + 1,
        limit: rowsPerPage,
        ...(myRegistrations ? { myRegistrations: true } : {})
      };
      const response = await participantService.getParticipants(competitionId, params);
      setParticipants(response.data);
      setTotalCount(response.total || 0);
      setUniqueParticipantCount(response.uniqueParticipantTotal ?? 0);
      setUnlinkedRegistrationCount(response.unlinkedRegistrationTotal ?? 0);

      // 如果按项目分组或按单位分组页签打开，刷新分组列表
      const isEventGroupTab = canViewParticipants && tabValue === 1;
      const isSchoolGroupTab = canViewSchoolGroups && tabValue === 2;
      
      if (isEventGroupTab || isSchoolGroupTab) {
        const groupParams = {
          search: filters.search || undefined,
          status: filters.status || undefined,
          type: filters.type || undefined,
          groupBy: isSchoolGroupTab ? 'school' : 'event',
          limit: 5000,
          ...(myRegistrations ? { myRegistrations: true } : {})
        };
        const version = ++groupedRequestVersion.current;
        const groupResponse = await participantService.getParticipants(competitionId, groupParams);
        if (version === groupedRequestVersion.current) {
          setGroupedParticipants(groupResponse.data || []);
          setLoadingGrouped(false);
        }
      }
    } catch (error) {
      console.error('刷新列表失败:', error);
      if (tabValue === 2) {
        setGroupedParticipants([]);
        setLoadingGrouped(false);
        setError('刷新费用汇总失败，请重新加载列表');
      }
    }
  };

  // 获取比赛列表
  useEffect(() => {
    const fetchCompetitions = async () => {
      try {
        const params = {
          limit: 100
        };
        
        // 如果是“我的报名”视图（参赛单位查看），则仅显示“报名中”和“进行中”的比赛
        if (myRegistrations) {
          params.status = ['registration', 'ongoing'];
        }
        
        const response = await competitionService.getCompetitions(params);
        setCompetitions(response.data);
      } catch (error) {
        console.error('获取比赛列表失败:', error);
      }
    };
    
    fetchCompetitions();
  }, [myRegistrations]);

  // 处理 URL 参数中的 competitionId
  useEffect(() => {
    const searchParams = new URLSearchParams(location.search);
    const competitionIdParam = searchParams.get('competitionId');
    if (competitionIdParam) {
      setFilters(prev => ({ ...prev, competitionId: competitionIdParam }));
    }
  }, [location.search]);
  
  // 当过滤器改变时重置分页
  useEffect(() => {
    setPage(0);
  }, [filters.search, filters.status, filters.type, filters.competitionId]);

  useEffect(() => {
    let active = true;
    if (!myRegistrations || !user?.roles?.includes('organization') || !filters.competitionId || !isTrampolineRegistration) {
      setRegistrationDocuments(null);
      return () => { active = false; };
    }
    setRegistrationDocumentsLoading(true);
    fetch(`/api/competitions/${filters.competitionId}/participants/registration-documents`, {
      headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
    })
      .then(async response => {
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.message || '获取单位报名材料失败');
        if (active) setRegistrationDocuments(result.data || null);
      })
      .catch(loadError => { if (active) setError(loadError.message || '获取单位报名材料失败'); })
      .finally(() => { if (active) setRegistrationDocumentsLoading(false); });
    return () => { active = false; };
  }, [myRegistrations, user?.roles, filters.competitionId, isTrampolineRegistration]);

  useEffect(() => {
    let active = true;
    if (!isAdmin || !filters.competitionId || !isTrampolineRegistration) {
      setRegistrationDocumentOverview([]);
      return () => { active = false; };
    }
    setRegistrationDocumentOverviewLoading(true);
    fetch(`/api/competitions/${filters.competitionId}/participants/registration-documents/overview`, {
      headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
    })
      .then(async response => {
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.message || '获取单位材料总览失败');
        if (active) setRegistrationDocumentOverview(result.data || []);
      })
      .catch(loadError => { if (active) setError(loadError.message || '获取单位材料总览失败'); })
      .finally(() => { if (active) setRegistrationDocumentOverviewLoading(false); });
    return () => { active = false; };
  }, [isAdmin, filters.competitionId, isTrampolineRegistration]);

  // 获取参赛者列表
  useEffect(() => {
    const fetchParticipants = async () => {
      if (!filters.competitionId && competitions.length === 0) return;
      
      setLoading(true);
      setError('');
      
      try {
        // 构建查询参数
        const params = {
          search: filters.search || undefined,
          status: filters.status || undefined,
          type: filters.type || undefined,
          page: page + 1,
          limit: rowsPerPage,
          ...(myRegistrations ? { myRegistrations: true } : {})
        };
        
        // 如果选择了比赛，获取该比赛的参赛者
        if (filters.competitionId) {
          const response = await participantService.getParticipants(filters.competitionId, params);
          setParticipants(response.data);
          setTotalCount(response.total || 0);
          setUniqueParticipantCount(response.uniqueParticipantTotal ?? 0);
          setUnlinkedRegistrationCount(response.unlinkedRegistrationTotal ?? 0);
        } else if (competitions.length > 0) {
          // 获取第一个比赛的参赛者
          const response = await participantService.getParticipants(competitions[0]._id, params);
          setParticipants(response.data);
          setTotalCount(response.total || 0);
          setUniqueParticipantCount(response.uniqueParticipantTotal ?? 0);
          setUnlinkedRegistrationCount(response.unlinkedRegistrationTotal ?? 0);
          setFilters(prev => ({ ...prev, competitionId: competitions[0]._id }));
        } else {
          setParticipants([]);
          setTotalCount(0);
          setUniqueParticipantCount(0);
          setUnlinkedRegistrationCount(0);
        }
      } catch (error) {
        setError(error.message || '获取参赛者列表失败');
        console.error('获取参赛者列表失败:', error);
      } finally {
        setLoading(false);
      }
    };
    
    fetchParticipants();
  }, [filters.competitionId, filters.status, filters.type, filters.search, competitions, page, rowsPerPage]);

  // 获取按项目或按单位分组的参赛者列表
  useEffect(() => {
    let active = true;
    const fetchGrouped = async (background = false) => {
      const version = ++groupedRequestVersion.current;
      if (!filters.competitionId && competitions.length === 0) return;
      
      // 判断当前是不是在“按项目分组(index 1)”或“按单位分组(index 2)”
      const isEventGroupTab = canViewParticipants && tabValue === 1;
      const isSchoolGroupTab = canViewSchoolGroups && tabValue === 2;
      
      if (!isEventGroupTab && !isSchoolGroupTab) return;

      if (!background) setLoadingGrouped(true);
      setError('');

      try {
        const params = {
          search: filters.search || undefined,
          status: filters.status || undefined,
          type: filters.type || undefined,
          groupBy: isSchoolGroupTab ? 'school' : 'event',
          limit: 5000, // 获取所有数据以进行分组显示
          ...(myRegistrations ? { myRegistrations: true } : {})
        };

        const competitionId = filters.competitionId || (competitions[0] && competitions[0]._id);
        if (!competitionId) {
          setGroupedParticipants([]);
        } else {
          const response = await participantService.getParticipants(competitionId, params);
          // 后端返回的数据如果不是数组，尝试从 data 属性获取
          const groupData = Array.isArray(response) ? response : (response.data || []);
          if (active && version === groupedRequestVersion.current) setGroupedParticipants(groupData);
        }
      } catch (error) {
        if (!active || version !== groupedRequestVersion.current) return;
        setGroupedParticipants([]);
        setError(error.message || '获取分组参赛者失败');
        console.error('获取分组参赛者失败:', error);
      } finally {
        if (active && version === groupedRequestVersion.current) setLoadingGrouped(false);
      }
    };

    fetchGrouped();
    if (tabValue !== 2) return () => { active = false; };
    const refresh = () => fetchGrouped(true);
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(refresh, 30000);
    return () => { active = false; window.removeEventListener('focus', refresh); window.clearInterval(timer); };
  }, [tabValue, filters.competitionId, filters.status, filters.type, filters.search, competitions, canViewParticipants, canViewSchoolGroups, myRegistrations]);
  
  // 处理标签切换
  const handleTabChange = (event, newValue) => {
    setTabValue(newValue);
  };
  
  // 处理过滤器变化
  const handleFilterChange = (e) => {
    const { name, value } = e.target;
    setFilters(prev => ({
      ...prev,
      [name]: value
    }));
  };
  
  // 处理分页变化
  const handleChangePage = (event, newPage) => {
    setPage(newPage);
  };

  const handleChangeRowsPerPage = (event) => {
    setRowsPerPage(parseInt(event.target.value, 10));
    setPage(0);
  };

  // 处理搜索
  const handleSearch = (e) => {
    e.preventDefault();
    // 搜索已经通过状态变化触发了数据获取
  };
  
  // 处理重置过滤器
  const handleResetFilters = () => {
    setFilters({
      search: '',
      status: '',
      type: ''
    });
  };
  
  // 打开确认对话框
  const openDialog = (action, participant) => {
    setDialogAction(action);
    setSelectedParticipant(participant);
    setDialogOpen(true);
  };
  
  // 关闭确认对话框
  const closeDialog = () => {
    setDialogOpen(false);
    setDialogAction(null);
    setSelectedParticipant(null);
  };
  
  // 处理下载报名表
  const handleViewPhoto = async (participant) => {
    try {
      const competitionId = typeof participant.competition === 'object' ? participant.competition._id : participant.competition;
      const blob = await participantService.getParticipantPhoto(competitionId, participant._id);
      if (photoDialogUrl) window.URL.revokeObjectURL(photoDialogUrl);
      setPhotoDialogUrl(window.URL.createObjectURL(blob));
      setPhotoDialogParticipant(participant); setPhotoDialogOpen(true);
    } catch (viewError) { setError(viewError?.message || '\u65e0\u6cd5\u8bfb\u53d6\u8fd0\u52a8\u5458\u7167\u7247'); }
  };

  const handleClosePhoto = () => { if (photoDialogUrl) window.URL.revokeObjectURL(photoDialogUrl); setPhotoDialogUrl(''); setPhotoDialogParticipant(null); setPhotoDialogOpen(false); };

  const handleExportPhotos = async () => {
    if (!filters.competitionId) { setError('\u8bf7\u5148\u9009\u62e9\u8d5b\u4e8b'); return; }
    try {
      setActionLoading(true);
      const blob = await participantService.exportParticipantsWithPhotos(filters.competitionId);
      const url = window.URL.createObjectURL(blob); const link = document.createElement('a');
      link.href = url; link.download = 'registration_photos.zip'; document.body.appendChild(link); link.click(); document.body.removeChild(link);
      // Chrome 需要時間開始讀取 Blob；立即釋放 URL 會導致大型 ZIP 沒有進入下載清單。
      window.setTimeout(() => window.URL.revokeObjectURL(url), 60 * 1000);
      setSuccessMessage('\u62a5\u540d\u8d44\u6599\u548c\u53bb\u91cd\u540e\u7684\u7167\u7247\u4e0b\u8f7d\u5df2\u5f00\u59cb');
    } catch (exportError) { setError(exportError?.message || '\u7167\u7247\u5bfc\u51fa\u5931\u8d25'); } finally { setActionLoading(false); }
  };

  const handleDownload = async (participant) => {
    try {
      // 确保有比赛ID
      const competitionId = typeof participant.competition === 'object' ? participant.competition._id : participant.competition;
      
      const blob = await participantService.downloadRegistrationForm(competitionId, participant._id);
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      
      // 获取扩展名
      let extension = 'pdf';
      if (participant.registrationFormFile) {
        const parts = participant.registrationFormFile.split('.');
        if (parts.length > 1) {
          extension = parts.pop();
        }
      }
      
      const participantName = participant.type === 'team' ? participant.teamName : (participant.name || participant.user?.name || '参赛者');
      link.setAttribute('download', `${participantName}_报名表.${extension}`);
      
      document.body.appendChild(link);
      link.click();
      link.parentNode.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (error) {
      console.error('下载失败:', error);
      setError(error.message || '下载报名表失败');
    }
  };

  // 处理切换测试人员状态
  const handleToggleTest = async (participant) => {
    setActionLoading(true);
    setError('');
    setSuccessMessage('');
    
    try {
      const competitionId = typeof participant.competition === 'object' ? participant.competition._id : participant.competition;
      const newIsTest = !participant.isTest;
      await participantService.updateParticipant(competitionId, participant._id, { isTest: newIsTest });
      
      // 更新参赛者列表
      setParticipants(prev => 
        prev.map(p => 
          p._id === participant._id ? { ...p, isTest: newIsTest } : p
        )
      );
      
      // 更新分组数据
      setGroupedParticipants(prev => {
        return prev.map(group => {
          return {
            ...group,
            participants: (group.participants || []).map(p => 
              p._id === participant._id ? { ...p, isTest: newIsTest } : p
            )
          };
        });
      });
      
      const participantName = participant.type === 'team' ? participant.teamName : (participant.name || participant.user?.name || '参赛者');
      setSuccessMessage(`已将 ${participantName} 标记为${newIsTest ? '测试人员' : '正式人员'}`);
    } catch (error) {
      setError(error.message || '更新测试状态失败');
    } finally {
      setActionLoading(false);
    }
  };

  // 处理审核通过
  const handleApprove = async (participant) => {
    setActionLoading(true);
    setError('');
    setSuccessMessage('');
    
    try {
      const competitionId = typeof participant.competition === 'object' ? participant.competition._id : participant.competition;
      await participantService.approveParticipant(competitionId, participant._id);
      if (tabValue === 2) await refreshLists();
      
      // 更新参赛者列表
      setParticipants(prev => 
        prev.map(p => 
          p._id === participant._id ? { ...p, status: 'approved' } : p
        )
      );
      
      // 同时也更新分组数据中的状态（如果需要的话）
      setGroupedParticipants(prev => {
        return prev.map(group => {
          return {
            ...group,
            participants: (group.participants || []).map(p => 
              p._id === participant._id ? { ...p, status: 'approved' } : p
            )
          };
        });
      });
      
      const participantName = participant.type === 'team' ? participant.teamName : (participant.name || participant.user?.name || '参赛者');
      setSuccessMessage(`已通过 ${participantName} 的参赛申请`);
    } catch (error) {
      setError(error.message || '审核参赛者失败');
    } finally {
      setActionLoading(false);
      closeDialog();
    }
  };
  
  // 处理审核拒绝
  const handleReject = async (participant) => {
    setActionLoading(true);
    setError('');
    setSuccessMessage('');
    
    try {
      const competitionId = typeof participant.competition === 'object' ? participant.competition._id : participant.competition;
      await participantService.rejectParticipant(competitionId, participant._id);
      if (tabValue === 2) await refreshLists();
      
      // 更新参赛者列表
      setParticipants(prev => 
        prev.map(p => 
          p._id === participant._id ? { ...p, status: 'rejected' } : p
        )
      );
      
      // 更新分组数据中的状态
      setGroupedParticipants(prev => {
        return prev.map(group => {
          return {
            ...group,
            participants: (group.participants || []).map(p => 
              p._id === participant._id ? { ...p, status: 'rejected' } : p
            )
          };
        });
      });
      
      const participantName = participant.type === 'team' ? participant.teamName : (participant.name || participant.user?.name || '参赛者');
      setSuccessMessage(`已拒绝 ${participantName} 的参赛申请`);
    } catch (error) {
      setError(error.message || '拒绝参赛者失败');
    } finally {
      setActionLoading(false);
      closeDialog();
    }
  };
  
  // 处理删除参赛者
  const handleDelete = async (participant) => {
    setActionLoading(true);
    setError('');
    setSuccessMessage('');
    
    try {
      const competitionId = typeof participant.competition === 'object' ? participant.competition._id : participant.competition;
      await participantService.deleteParticipant(competitionId, participant._id);
      if (tabValue === 2) await refreshLists();
      
      // 更新参赛者列表
      setParticipants(prev => 
        prev.filter(p => p._id !== participant._id)
      );
      
      // 更新分组数据中的状态
      setGroupedParticipants(prev => {
        return prev.map(group => {
          return {
            ...group,
            participants: (group.participants || []).filter(p => p._id !== participant._id)
          };
        });
      });
      
      const participantName = participant.type === 'team' ? participant.teamName : (participant.name || participant.user?.name || '参赛者');
      setSuccessMessage(`已删除 ${participantName} 的参赛记录`);
    } catch (error) {
      setError(error.message || '删除参赛者失败');
    } finally {
      setActionLoading(false);
      closeDialog();
    }
  };
  
  // 处理确认对话框的操作
  const handleConfirmAction = () => {
    if (!selectedParticipant && dialogAction !== 'bulk_delete' && dialogAction !== 'bulk_approve') return;
    
    switch (dialogAction) {
      case 'approve':
        handleApprove(selectedParticipant);
        break;
      case 'reject':
        handleReject(selectedParticipant);
        break;
      case 'delete':
        handleDelete(selectedParticipant);
        break;
      case 'bulk_delete':
        handleBulkDelete();
        break;
      case 'bulk_approve':
        handleBulkApprove();
        break;
      default:
        closeDialog();
    }
  };
  
  const handleBulkApprove = async () => {
    if (!filters.competitionId) return;
    setActionLoading(true);
    setError('');
    setSuccessMessage('');
    
    try {
      const response = await participantService.bulkApproveParticipants(filters.competitionId);
      setSuccessMessage(response.message || `成功通过了参赛者`);
      await refreshLists();
    } catch (error) {
      setError(error.message || '一键通过参赛者失败');
    } finally {
      setActionLoading(false);
      closeDialog();
    }
  };

  const handleBulkDelete = async () => {
    if (!filters.competitionId) return;
    setActionLoading(true);
    setError('');
    setSuccessMessage('');
    
    try {
      const response = await participantService.bulkDeleteParticipants(filters.competitionId);
      setSuccessMessage(response.message || `成功清空了参赛者`);
      await refreshLists();
    } catch (error) {
      setError(error.message || '清空参赛者失败');
    } finally {
      setActionLoading(false);
      closeDialog();
    }
  };

  // 获取参赛者状态的中文名称和颜色
  const getStatusInfo = (status) => {
    const statusMap = {
      'pending': { name: '待审核', color: 'warning' },
      'approved': { name: '已通过', color: 'success' },
      'rejected': { name: '已拒绝', color: 'error' }
    };
    
    return statusMap[status] || { name: status, color: 'default' };
  };
  
  // “个人／集体”属于比赛项目配置，不能以报名记录 type（报名载体）判断。
  const isCollectiveProject = (participant) => {
    if (participant.isGroupEvent === true) return true;
    const competitionId = participant.competition?._id || participant.competition || filters.competitionId;
    const competition = competitions.find((item) => String(item._id) === String(competitionId));
    return Boolean(competition?.events?.some((event) => event.name === participant.event && event.isGroupEvent));
  };

  // 获取参赛类型的中文名称和图标
  const getTypeInfo = (participant) => {
    if (isCollectiveProject(participant)) {
      return { name: '集体', icon: <GroupIcon /> };
    }
    return { name: '个人', icon: <PersonIcon /> };
  };

  // 获取性别的中文名称
  const getGenderLabel = (gender) => {
    const genderMap = {
      'male': '男',
      'female': '女'
    };
    return genderMap[gender] || gender || '-';
  };
  
  // 渲染参赛者列表
  const renderParticipants = () => {
    if (participants.length === 0) {
      return (
        <Box sx={{ position: 'relative', overflow: 'hidden', textAlign: 'center', py: 4 }}>
          <BrandWatermark sx={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', opacity: 0.08 }} />
          <Typography variant="body1" color="text.secondary" sx={{ position: 'relative' }}>
            没有找到符合条件的参赛者
          </Typography>
          {(filters.search || filters.status || filters.type) && (
            <Button onClick={handleResetFilters} sx={{ position: 'relative', mt: 2 }}>
              清除过滤条件
            </Button>
          )}
        </Box>
      );
    }
    
    return (
      <TableContainer component={Paper}>
        <Table sx={{ minWidth: 650 }} aria-label="参赛者表">
          <TableHead>
            <TableRow>
              <TableCell>参赛者</TableCell>
              {photosEnabled && <TableCell>照片</TableCell>}
              <TableCell>所属单位</TableCell>
              <TableCell>性别</TableCell>
              <TableCell>年龄组别</TableCell>
              <TableCell>参赛项目</TableCell>
              <TableCell>类型</TableCell>
              <TableCell>状态</TableCell>
              <TableCell>备注</TableCell>
              <TableCell>报名时间</TableCell>
              <TableCell>操作</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {participants.map((participant) => {
              const statusInfo = getStatusInfo(participant.status);
              const typeInfo = getTypeInfo(participant);
              const participantName = participant.type === 'team' ? 
                participant.teamName : 
                (participant.name || participant.user?.name || '未知参赛者');
              
              return (
                <TableRow key={participant._id}>
                  <TableCell>
                    <Box sx={{ display: 'flex', alignItems: 'center' }}>
                      {typeInfo.icon}
                      <Typography sx={{ ml: 1 }}>
                        {participantName}
                                {participant.athleteNumber && <Typography component="span" display="block" variant="caption">{participant.athleteNumber}</Typography>}
                      </Typography>
                      {participant.isTest && (
                        <Chip label="测试" color="secondary" size="small" sx={{ ml: 1, height: 20 }} />
                      )}
                    </Box>
                  </TableCell>
                  {photosEnabled && (
                    <TableCell>
                      {participant.photoFile ? (
                        <Button size="small" variant="outlined" startIcon={<VisibilityIcon />} onClick={() => handleViewPhoto(participant)}>
                          {'\u67e5\u770b\u7167\u7247'}
                        </Button>
                      ) : (
                        <Typography variant="body2" color="text.secondary">{'\u672a\u4e0a\u4f20'}</Typography>
                      )}
                    </TableCell>
                  )}
                  <TableCell>{participant.schoolName || '-'}</TableCell>
                  <TableCell>{getGenderLabel(participant.gender)}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{getAgeGroupDisplayName(registrationCompetition(participant), participant.ageGroup || participant.grade) || '-'}</TableCell>
                        <TableCell>{getEventDisplayName(registrationCompetition(participant), { name: participant.event }) || '-'}</TableCell>
                  <TableCell>{typeInfo.name}</TableCell>
                  <TableCell>
                    <Chip 
                      label={statusInfo.name} 
                      color={statusInfo.color} 
                      size="small" 
                    />
                  </TableCell>
                  <TableCell>
                    {participant.additionalInfo?.notes ? (
                      <Tooltip title={participant.additionalInfo.notes}>
                        <Typography 
                          variant="body2" 
                          sx={{ 
                            maxWidth: 150, 
                            overflow: 'hidden', 
                            textOverflow: 'ellipsis', 
                            whiteSpace: 'nowrap' 
                          }}
                        >
                          {participant.additionalInfo.notes}
                        </Typography>
                      </Tooltip>
                    ) : '-'}
                  </TableCell>
                  <TableCell>
                    {new Date(participant.registrationDate).toLocaleString()}
                  </TableCell>
                  <TableCell>
                    <Box sx={{ display: 'flex', gap: 1 }}>
                      {participant.registrationFormFile && (
                        <Tooltip title="下载报名表">
                          <IconButton
                            color="primary"
                            size="small"
                            onClick={() => handleDownload(participant)}
                          >
                            <DownloadIcon />
                          </IconButton>
                        </Tooltip>
                      )}

                      {isAdminOrChiefReferee && (
                        <Tooltip title={participant.isTest ? "设为正式人员" : "设为测试人员"}>
                          <IconButton
                            color={participant.isTest ? "secondary" : "default"}
                            size="small"
                            onClick={() => handleToggleTest(participant)}
                          >
                            <ScienceIcon />
                          </IconButton>
                        </Tooltip>
                      )}

                      {(isAdminOrChiefReferee || (myRegistrations && !supportsControlledRegistrationEdit(participant) && participant.status === 'pending')) && (
                        <Tooltip title="编辑">
                          <IconButton
                            color="primary"
                            size="small"
                            onClick={() => {
                              setEditingParticipant(participant);
                              setAddParticipantDialogOpen(true);
                            }}
                          >
                            <EditIcon />
                          </IconButton>
                        </Tooltip>
                      )}

                      {isAdminOrChiefReferee && participant.status === 'pending' && (
                        <>
                          <Tooltip title="通过">
                            <IconButton 
                              color="success" 
                              size="small"
                              onClick={() => openDialog('approve', participant)}
                            >
                              <CheckCircleIcon />
                            </IconButton>
                          </Tooltip>
                          
                          <Tooltip title="拒绝">
                            <IconButton 
                              color="error" 
                              size="small"
                              onClick={() => openDialog('reject', participant)}
                            >
                              <CancelIcon />
                            </IconButton>
                          </Tooltip>
                        </>
                      )}
                      
                      {!isAdminOrChiefReferee && canEditRegistration(participant) && (
                        <Tooltip title="编辑报名信息"><IconButton color="primary" size="small" aria-label="编辑报名信息" onClick={() => setRegistrationEditing(participant)}><EditIcon /></IconButton></Tooltip>
                      )}
                      <Tooltip title="删除">
                        <IconButton 
                          color="default" 
                          size="small"
                          onClick={() => openDialog('delete', participant)}
                        >
                          <DeleteIcon />
                        </IconButton>
                      </Tooltip>
                    </Box>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <TablePagination
          rowsPerPageOptions={[10, 25, 50, 100]}
          component="div"
          count={totalCount}
          rowsPerPage={rowsPerPage}
          page={page}
          onPageChange={handleChangePage}
          onRowsPerPageChange={handleChangeRowsPerPage}
          labelRowsPerPage="每页行数:"
          labelDisplayedRows={({ from, to, count }) => `${from}-${to} 共 ${count}`}
        />
      </TableContainer>
    );
  };
  
  // 渲染按项目分组的参赛者
  const renderGroupedActions = (participant) => (
    <Box sx={{ display: 'flex', gap: 1 }}>
      {participant.registrationFormFile && (
        <Tooltip title="下载报名表">
          <IconButton
            color="primary"
            size="small"
            onClick={() => handleDownload(participant)}
          >
            <DownloadIcon />
          </IconButton>
        </Tooltip>
      )}

      {(isAdminOrChiefReferee || (myRegistrations && !supportsControlledRegistrationEdit(participant) && participant.status === 'pending')) && (
        <Tooltip title="编辑">
          <IconButton
            color="primary"
            size="small"
            onClick={() => {
              setEditingParticipant(participant);
              setAddParticipantDialogOpen(true);
            }}
          >
            <EditIcon />
          </IconButton>
        </Tooltip>
      )}

      {isAdminOrChiefReferee && participant.status === 'pending' && (
        <>
          <Tooltip title="通过">
              <IconButton
                color="success"
                size="small"
                onClick={() => openDialog('approve', participant)}
              >
                <CheckCircleIcon />
              </IconButton>
            </Tooltip>
            <Tooltip title="拒绝">
              <IconButton
                color="error"
                size="small"
                onClick={() => openDialog('reject', participant)}
              >
                <CancelIcon />
              </IconButton>
            </Tooltip>
          </>
        )}
        {!isAdminOrChiefReferee && canEditRegistration(participant) && (
  <Tooltip title="编辑报名信息"><IconButton color="primary" size="small" aria-label="编辑报名信息" onClick={() => setRegistrationEditing(participant)}><EditIcon /></IconButton></Tooltip>
)}
<Tooltip title="删除">
          <IconButton
            color="default"
            size="small"
            onClick={() => openDialog('delete', participant)}
          >
            <DeleteIcon />
          </IconButton>
        </Tooltip>
      </Box>
  );

  const renderGroupedByEvent = () => {
    if (!groupedParticipants || groupedParticipants.length === 0) {
      return (
        <Box sx={{ textAlign: 'center', py: 4 }}>
          <Typography variant="body1" color="text.secondary">
            没有找到分组数据或没有符合条件的参赛者
          </Typography>
        </Box>
      );
    }
    
    // 计算总人数
    const totalGrouped = groupedParticipants.reduce((acc, group) => acc + (group.participants || []).length, 0);
    const feePeople = new Map(groupedParticipants.flatMap(group => group.roster || []).map(person => [person.key, person]));
    const personalFeeTotal = [...feePeople.values()].reduce((sum, person) => sum + (person.totalFee ?? person.fee ?? 0), 0);
    const unconfirmedFees = [...feePeople.values()].filter(person => person.fee === null).length;

  return (
    <Box>
        <Box sx={{ mb: 2, display: 'flex', alignItems: 'center' }}>
          <Typography variant="h6" color="primary">
            当前报名项目数: {totalGrouped}
          </Typography>
          {tabValue === 2 && feePeople.size > 0 && <Typography sx={{ ml: 2 }} color="primary">按个人去重：{feePeople.size}人｜{unconfirmedFees ? '已确认' : ''}会务费合计：{personalFeeTotal}元{unconfirmedFees > 0 && `（另有${unconfirmedFees}人待确认）`}</Typography>}
        </Box>
        {groupedParticipants.map((group) => (
          <Accordion key={group.displayName || group.event} TransitionProps={{ unmountOnExit: true }} sx={{ mb: 2 }}>
            <AccordionSummary expandIcon={<ExpandMoreIcon />}>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', minWidth: 0, gap: 2, pr: 2 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, minWidth: 0, flex: 1, flexWrap: 'wrap' }}>
                  <Typography variant="h6" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{getParticipantGroupTitle(selectedCompetition, group, tabValue === 2)}</Typography>
                  {(group.ageGroup || (getSportType(selectedCompetition) === 'trampoline' && /小学组|幼儿组/.test(group.event))) && (
                    <Chip 
                      label={getAgeGroupDisplayName(selectedCompetition, group.ageGroup || group.event.match(/小学组|幼儿组/)?.[0])}
                      color="primary" 
                      variant="outlined" 
                      size="small" 
                    />
                  )}
                  {group.schoolName && group.schoolName !== '未知单位' && tabValue !== 2 && (
                    <Chip 
                      label={group.schoolName} 
                      color="secondary" 
                      variant="outlined" 
                      size="small" 
                    />
                  )}
                  {tabValue !== 2 && getSportType(selectedCompetition) === 'wushu' && group.isCollective && (
                    <Chip
                      label={group.groupTeam ? `队伍：${group.groupTeam}` : '队伍编号：未填写'}
                      color={group.groupTeam ? 'success' : 'warning'}
                      variant="outlined"
                      size="small"
                    />
                  )}
                </Box>
                <Chip label={`人数：${group.roster ? group.roster.length : (group.participants || []).length}`} variant="outlined" size="small" sx={{ flexShrink: 0 }} />
              </Box>
            </AccordionSummary>
            <AccordionDetails>
              {tabValue === 2 && getSportType(selectedCompetition) === 'trampoline' && (isAdminOrChiefReferee || myRegistrations) && (
                <TrampolineRegistrationExport group={group} competition={selectedCompetition} myRegistrations={myRegistrations} onError={setError} />
              )}
              {tabValue === 2 && group.roster ? (
                <WushuFeeTable roster={group.roster} renderActions={renderGroupedActions} getStatusInfo={getStatusInfo} getGenderLabel={getGenderLabel} />
              ) : (group.participants || []).length === 0 ? (
                <Typography variant="body2" color="text.secondary">该项目暂无参赛者</Typography>
              ) : (
                <TableContainer component={Paper} elevation={0} variant="outlined">
                  <Table size="small" aria-label={`项目 ${group.event} 参赛者表`}>
                  <TableHead>
                    <TableRow>
                      <TableCell>参赛者</TableCell>
                      <TableCell>所属单位</TableCell>
                      {getSportType(selectedCompetition) === 'wushu' && group.isCollective && <TableCell>队伍编号</TableCell>}
                      <TableCell>性别</TableCell>
                      <TableCell>年龄组别</TableCell>
                      <TableCell>类型</TableCell>
                      <TableCell>状态</TableCell>
                      <TableCell>备注</TableCell>
                      <TableCell>报名时间</TableCell>
                      <TableCell>操作</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {group.participants.map((participant) => {
                      const statusInfo = getStatusInfo(participant.status);
                      const typeInfo = getTypeInfo(participant);
                      const participantName = participant.type === 'team' ? 
                        participant.teamName : 
                        (participant.name || participant.user?.name || '未知参赛者');

                      return (
                        <TableRow key={participant._id}>
                          <TableCell>
                            <Box sx={{ display: 'flex', alignItems: 'center' }}>
                              {typeInfo.icon}
                              <Typography sx={{ ml: 1 }}>
                                {participantName}
                              </Typography>
                            </Box>
                          </TableCell>
                          <TableCell>{participant.schoolName || '-'}</TableCell>
                          {getSportType(selectedCompetition) === 'wushu' && group.isCollective && <TableCell>{participant.groupTeam || group.groupTeam || '未填写'}</TableCell>}
                          <TableCell>{getGenderLabel(participant.gender)}</TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{getAgeGroupDisplayName(registrationCompetition(participant), participant.ageGroup || participant.grade) || '-'}</TableCell>
                          <TableCell>{typeInfo.name}</TableCell>
                          <TableCell>
                            <Chip 
                              label={statusInfo.name} 
                              color={statusInfo.color} 
                              size="small" 
                            />
                          </TableCell>
                          <TableCell>
                            {participant.additionalInfo?.notes ? (
                              <Tooltip title={participant.additionalInfo.notes}>
                                <Typography 
                                  variant="body2" 
                                  sx={{ 
                                    maxWidth: 150, 
                                    overflow: 'hidden', 
                                    textOverflow: 'ellipsis', 
                                    whiteSpace: 'nowrap' 
                                  }}
                                >
                                  {participant.additionalInfo.notes}
                                </Typography>
                              </Tooltip>
                            ) : '-'}
                          </TableCell>
                          <TableCell>
                            {new Date(participant.registrationDate).toLocaleString()}
                          </TableCell>
                          <TableCell>
                          {renderGroupedActions(participant)}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
            </AccordionDetails>
          </Accordion>
        ))}
      </Box>
    );
  };

  // 渲染确认对话框
  const renderConfirmDialog = () => {
    if (!selectedParticipant && dialogAction !== 'bulk_delete' && dialogAction !== 'bulk_approve') return null;
    
    let participantName = '未知参赛者';
    if (selectedParticipant) {
      participantName = selectedParticipant.type === 'team' ? 
        selectedParticipant.teamName : 
        (selectedParticipant.name || selectedParticipant.user?.name || '未知参赛者');
    }
    
    let title = '';
    let content = '';
    let confirmButtonText = '';
    let confirmButtonColor = 'primary';
    
    switch (dialogAction) {
      case 'approve':
        title = '通过参赛申请';
        content = `您确定要通过 ${participantName} 的参赛申请吗？`;
        confirmButtonText = '通过';
        confirmButtonColor = 'success';
        break;
      case 'reject':
        title = '拒绝参赛申请';
        content = `您确定要拒绝 ${participantName} 的参赛申请吗？`;
        confirmButtonText = '拒绝';
        confirmButtonColor = 'error';
        break;
      case 'delete':
        title = '删除参赛记录';
        content = `您确定要删除 ${participantName} 的参赛记录吗？此操作无法撤销。`;
        confirmButtonText = '删除';
        confirmButtonColor = 'error';
        break;
      case 'bulk_delete':
        title = '一键清空所有参赛者';
        content = `警告：您确定要清空当前比赛的所有参赛者吗？此操作将不可逆地删除所有已导入或已报名的参赛记录！`;
        confirmButtonText = '确认清空';
        confirmButtonColor = 'error';
        break;
      case 'bulk_approve':
        title = '一键通过所有待审核参赛者';
        content = `您确定要一键通过当前比赛的所有“待审核”参赛者吗？`;
        confirmButtonText = '确认通过';
        confirmButtonColor = 'success';
        break;
      default:
        return null;
    }
    
    return (
      <Dialog
        open={dialogOpen}
        onClose={closeDialog}
      >
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {content}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={closeDialog} disabled={actionLoading}>
            取消
          </Button>
          <Button 
            onClick={handleConfirmAction} 
            color={confirmButtonColor} 
            disabled={actionLoading}
            variant="contained"
          >
            {actionLoading ? <CircularProgress size={24} /> : confirmButtonText}
          </Button>
        </DialogActions>
      </Dialog>
    );
  };

  return (
    <Box>
      <Typography variant="h4" component="h1" gutterBottom>
        参赛管理
      </Typography>
      
      {/* 成功消息 */}
      {successMessage && (
        <Alert severity="success" sx={{ mb: 3 }} onClose={() => setSuccessMessage('')}>
          {successMessage}
        </Alert>
      )}
      
      {/* 错误提示 */}
      {error && (
        <Alert severity="error" sx={{ mb: 3 }} onClose={() => setError('')}>
          {error}
        </Alert>
      )}
      
      {/* 视图切换标签 */}
      <Paper sx={{ mb: 3 }}>
        <Tabs 
          value={tabValue} 
          onChange={handleTabChange} 
          indicatorColor="primary"
          textColor="primary"
          variant="fullWidth"
        >
          {canViewParticipants && (
            <Tab label={myRegistrations ? "我的报名名单" : "参赛者管理"} />
          )}
          {canViewParticipants && (
            <Tab label="按项目分组" />
          )}
          {canViewSchoolGroups && (
            <Tab label="按单位分组" />
          )}
        </Tabs>
      </Paper>
      
      {/* 参赛者管理标签 */}
      {canViewParticipants && (
        <TabPanel value={tabValue} index={0}>
          <Box sx={{ mb: 2, display: 'flex', alignItems: 'center' }}>
            <Typography variant="h6" color="primary">
              报名项目数: {totalCount}　｜　{unlinkedRegistrationCount ? '已关联参赛选手数' : '去重后参赛选手数'}: {uniqueParticipantCount}
              {unlinkedRegistrationCount > 0 && `　｜　待关联报名记录: ${unlinkedRegistrationCount}`}
            </Typography>
          </Box>
          {/* 搜索和过滤 */}
          <Box sx={{ mb: 4 }}>
            <form onSubmit={handleSearch}>
              <Grid container spacing={2} alignItems="center">
                <Grid item xs={12} md={4}>
                  <TextField
                    fullWidth
                    placeholder="搜索参赛者..."
                    name="search"
                    value={filters.search}
                    onChange={handleFilterChange}
                    InputProps={{
                      startAdornment: (
                        <InputAdornment position="start">
                          <SearchIcon />
                        </InputAdornment>
                      ),
                      endAdornment: filters.search && (
                        <InputAdornment position="end">
                          <IconButton
                            onClick={() => setFilters(prev => ({ ...prev, search: '' }))}
                            size="small"
                          >
                            ×
                          </IconButton>
                        </InputAdornment>
                      )
                    }}
                  />
                </Grid>
                
                <Grid item xs={12} md={4}>
                  <FormControl fullWidth>
                    <InputLabel id="competition-label">选择比赛</InputLabel>
                    <Select
                      labelId="competition-label"
                      id="competitionId"
                      name="competitionId"
                      value={filters.competitionId}
                      label="选择比赛"
                      onChange={handleFilterChange}
                    >
                      {competitions.map(competition => (
                        <MenuItem key={competition._id} value={competition._id}>
                          {competition.name}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </Grid>
                {myRegistrations && user?.roles?.includes('organization') && getSportType(selectedCompetition) === 'wushu' && (
                  <Grid item xs={12} md={4} sx={{ display: 'flex', justifyContent: { xs: 'flex-start', md: 'flex-end' } }}>
                    <Tooltip title="导出当前赛事下本账号的全部报名项目，不受搜索、筛选和分页影响。">
                      <span>
                        <Button variant="contained" startIcon={<DownloadIcon />} onClick={handleExportWushuPdf} disabled={exportingWushuPdf}>
                          {exportingWushuPdf ? '正在导出…' : '导出报名明细 PDF'}
                        </Button>
                      </span>
                    </Tooltip>
                  </Grid>
                )}
                
                <Grid item xs={12} md={5}>
                  <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                    <Tooltip title="显示更多过滤选项">
                      <Button
                        variant="outlined"
                        startIcon={<FilterListIcon />}
                        onClick={() => setShowFilters(!showFilters)}
                      >
                        过滤
                      </Button>
                    </Tooltip>
                    {isAdminOrChiefReferee && (
                      <Button
                        variant="contained"
                        color="primary"
                        startIcon={<PersonAddIcon />}
                        onClick={() => {
                          if (!filters.competitionId) {
                            setError('请先在筛选条件中选择一个比赛！');
                            setShowFilters(true);
                            return;
                          }
                          setEditingParticipant(null);
                          setAddParticipantDialogOpen(true);
                        }}
                      >
                        添加参赛者
                      </Button>
                    )}
                    {isAdminOrChiefReferee && (
                      <Button
                        variant="contained"
                        color="secondary"
                        startIcon={<UploadFileIcon />}
                        onClick={() => {
                          if (!filters.competitionId) {
                            setError('请先在筛选条件中选择一个比赛！');
                            setShowFilters(true);
                            return;
                          }
                          setImportDialogOpen(true);
                        }}
                      >
                        批量导入
                      </Button>
                    )}
                    {isAdminOrChiefReferee && photosEnabled && (
                      <Button variant="contained" color="info" startIcon={<PhotoIcon />} onClick={handleExportPhotos} disabled={actionLoading}>{'\u5bfc\u51fa\u62a5\u540d\u8d44\u6599\u53ca\u7167\u7247'}</Button>
                    )}
                    {canUseDivingPlanPdf && isDivingCompetition && (
                      <Button variant="contained" color="primary" startIcon={<PrintIcon />} onClick={handleExportDivingActionPlans} disabled={actionLoading}>
                        导出跳水动作表 (PDF)
                      </Button>
                    )}
                    {isAdminOrChiefReferee && (
                      <Button
                        variant="contained"
                        color="success"
                        startIcon={<CheckCircleIcon />}
                        onClick={() => {
                          if (!filters.competitionId) {
                            setError('请先在筛选条件中选择一个比赛！');
                            setShowFilters(true);
                            return;
                          }
                          openDialog('bulk_approve', null);
                        }}
                      >
                        一键通过
                      </Button>
                    )}
                    <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', width: '100%' }}>
                    {isAdminOrChiefReferee && (
                      <Button
                        variant="contained"
                        color="error"
                        startIcon={<DeleteIcon />}
                        onClick={() => {
                          if (!filters.competitionId) {
                            setError('请先在筛选条件中选择一个比赛！');
                            setShowFilters(true);
                            return;
                          }
                          openDialog('bulk_delete', null);
                        }}
                      >
                        一键清空
                      </Button>
                    )}
                    {!myRegistrations && user?.roles?.includes('admin') && getSportType(selectedCompetition) === 'wushu' && (
                      <Button variant="outlined" onClick={() => setMergeAthleteOpen(true)}>合并重复参赛者编号</Button>
                    )}
                    </Box>
                  </Box>
                </Grid>
              </Grid>
            </form>
            
            {/* 过滤器 */}
            {showFilters && (
              <Box sx={{ mt: 2, p: 2, bgcolor: 'background.paper', borderRadius: 1 }}>
                <Typography variant="subtitle2" gutterBottom>
                  过滤选项
                </Typography>
                <Grid container spacing={2}>
                  <Grid item xs={12} sm={6}>
                    <FormControl fullWidth size="small">
                      <InputLabel id="status-label">参赛状态</InputLabel>
                      <Select
                        labelId="status-label"
                        id="status"
                        name="status"
                        value={filters.status}
                        label="参赛状态"
                        onChange={handleFilterChange}
                      >
                        <MenuItem value="">所有状态</MenuItem>
                        <MenuItem value="pending">待审核</MenuItem>
                        <MenuItem value="approved">已通过</MenuItem>
                        <MenuItem value="rejected">已拒绝</MenuItem>
                      </Select>
                    </FormControl>
                  </Grid>
                  
                  <Grid item xs={12} sm={6}>
                    <FormControl fullWidth size="small">
                      <InputLabel id="type-label">参赛类型</InputLabel>
                      <Select
                        labelId="type-label"
                        id="type"
                        name="type"
                        value={filters.type}
                        label="参赛类型"
                        onChange={handleFilterChange}
                      >
                        <MenuItem value="">所有类型</MenuItem>
                        <MenuItem value="individual">个人</MenuItem>
                        <MenuItem value="team">团队</MenuItem>
                      </Select>
                    </FormControl>
                  </Grid>
                </Grid>
                
                <Box sx={{ mt: 2, display: 'flex', justifyContent: 'flex-end' }}>
                  <Button size="small" onClick={handleResetFilters}>
                    重置过滤器
                  </Button>
                </Box>
              </Box>
            )}

            {myRegistrations && user?.roles?.includes('organization') && selectedCompetition && isTrampolineRegistration && (
              <Accordion disableGutters elevation={0} sx={{ mt: 2, border: '1px solid', borderColor: 'divider', '&:before': { display: 'none' } }}>
                <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                  <Box>
                    <Typography variant="subtitle1">单位报名材料</Typography>
                    <Typography variant="caption" color={participantDocumentSummary.needSupplement ? 'warning.main' : 'success.main'}>
                      已上传 {registrationDocumentCount} 份 · {participantDocumentSummary.needSupplement ? `${participantDocumentSummary.needSupplement} 名选手待补交` : '选手材料已齐'}
                    </Typography>
                  </Box>
                </AccordionSummary>
                <AccordionDetails sx={{ pt: 0 }}>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                  可为每位运动员补交多份材料；新文件会追加保存，不覆盖原文件。三项均为选填，不影响已提交的报名。
                </Typography>
                <FormControl size="small" sx={{ minWidth: 260, mb: 1.5 }}>
                  <InputLabel id="document-participant-label">关联参赛者（选填）</InputLabel>
                  <Select labelId="document-participant-label" value={registrationDocumentParticipantId} label="关联参赛者（选填）" onChange={event => setRegistrationDocumentParticipantId(event.target.value)}>
                    <MenuItem value="">不关联具体参赛者</MenuItem>
                    {documentParticipantOptions.map(participant => <MenuItem key={participant._id} value={participant._id}>{participant.name || participant.teamName}</MenuItem>)}
                  </Select>
                </FormControl>
                {registrationDocumentsLoading ? <CircularProgress size={24} /> : registrationDocumentSlots.map(({ key, label }) => {
                  const documents = (registrationDocuments?.attachments || []).filter(document => document.type === key);
                  const inputId = `registration-document-${key}`;
                  const uploading = registrationDocumentUploading === key;
                  return (
                    <Box key={key} sx={{ py: 1, borderTop: '1px solid', borderColor: 'divider' }}>
                      <input accept="application/pdf,image/jpeg,image/png" style={{ display: 'none' }} id={inputId} type="file" onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        uploadRegistrationDocument(key, file);
                      }} />
                      <label htmlFor={inputId}>
                        <Button variant="outlined" component="span" startIcon={<UploadFileIcon />} disabled={Boolean(registrationDocumentUploading)}>
                          {uploading ? '上传中…' : `上传${label}`}
                        </Button>
                      </label>
                      {documents.length === 0 && <Typography variant="body2" component="span" color="text.secondary" sx={{ ml: 1 }}>暂未上传</Typography>}
                      {documents.length > 0 && <Box sx={{ maxHeight: 144, overflowY: 'auto', pr: 0.5 }}>
                        {documents.map(document => {
                          const participant = participants.find(item => String(item._id) === String(document.participant));
                          const deleting = registrationDocumentUploading === String(document._id);
                          return <Box key={String(document._id)} sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 0.75 }}>
                            <Typography variant="body2" color="success.main">已上传：{document.originalName}{participant ? `（${participant.name || participant.teamName}）` : ''}</Typography>
                            <Tooltip title="删除这份文件"><span><IconButton size="small" color="error" disabled={Boolean(registrationDocumentUploading)} onClick={() => deleteRegistrationDocument(String(document._id))}>{deleting ? <CircularProgress size={18} /> : <DeleteIcon fontSize="small" />}</IconButton></span></Tooltip>
                          </Box>;
                        })}
                      </Box>}
                    </Box>
                  );
                })}
                <Typography variant="caption" display="block" color="text.secondary" sx={{ mt: 1 }}>支持 PDF、JPG、PNG，单份不超过 50MB。</Typography>
                <Accordion disableGutters elevation={0} sx={{ mt: 2, border: '1px solid', borderColor: 'divider', '&:before': { display: 'none' } }}>
                  <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                    <Box>
                      <Typography variant="subtitle2">选手材料提交状态</Typography>
                      <Typography variant="caption" color={participantDocumentSummary.needSupplement ? 'warning.main' : 'success.main'}>
                        共 {participantDocumentGroups.length} 名选手 · {participantDocumentSummary.needSupplement ? `${participantDocumentSummary.needSupplement} 名待补交` : '全部材料已提交'}
                      </Typography>
                    </Box>
                  </AccordionSummary>
                  <AccordionDetails sx={{ pt: 0 }}>
                    {participantDocumentGroups.map(group => (
                      <Box key={group.key} sx={{ py: 0.75, borderTop: '1px solid', borderColor: 'divider' }}>
                        <Typography variant="body2" fontWeight="medium">{group.name}</Typography>
                        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', mt: 0.5 }}>
                          {registrationDocumentSlots.map(({ key, label }) => {
                            const count = (registrationDocuments?.attachments || []).filter(document => document.type === key && group.ids.includes(String(document.participant))).length;
                            return <Typography key={key} variant="caption" color={count ? 'success.main' : 'warning.main'}>{label}：{count ? `已提交 ${count} 份` : '待补交'}</Typography>;
                          })}
                        </Box>
                      </Box>
                    ))}
                  </AccordionDetails>
                </Accordion>
                </AccordionDetails>
              </Accordion>
            )}
            {isAdmin && selectedCompetition && isTrampolineRegistration && (
              <Accordion disableGutters elevation={0} sx={{ mt: 2, border: '1px solid', borderColor: 'divider', '&:before': { display: 'none' } }}>
                <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                  <Box>
                    <Typography variant="subtitle1">单位材料提交总览</Typography>
                    <Typography variant="caption" color={adminDocumentOverviewSummary.needSupplement ? 'warning.main' : 'success.main'}>
                      共 {registrationDocumentOverview.length} 个参赛单位 · {adminDocumentOverviewSummary.needSupplement ? `${adminDocumentOverviewSummary.needSupplement} 个单位存在待补交材料` : '所有单位材料已齐'}
                    </Typography>
                  </Box>
                </AccordionSummary>
                <AccordionDetails sx={{ pt: 0 }}>
                  {registrationDocumentOverviewLoading ? <CircularProgress size={24} /> : registrationDocumentOverview.length === 0 ? (
                    <Typography variant="body2" color="text.secondary">当前赛事暂未找到参赛单位报名材料。</Typography>
                  ) : (
                    <Box>
                      <Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={exportRegistrationDocumentOverview} sx={{ mb: 1 }}>
                        导出单位材料提交状态 Excel
                      </Button>
                      <Box sx={{ maxHeight: 420, overflowY: 'auto', pr: 0.5 }}>
                        {adminDocumentSections.map(section => <Box key={section.key} sx={{ mb: 1.5 }}>
                          <Typography variant="subtitle2">{section.title}</Typography>
                          <Typography variant="caption" color="text.secondary">{section.description}</Typography>
                          {section.units.map(unit => {
                            const missingAthletes = unit.athletes.filter(athlete => athlete.submittedTypes.length < registrationDocumentSlots.length).length;
                            const downloading = registrationDocumentArchiveUserId === unit.userId;
                            const deleting = registrationDocumentDeletingUserId === unit.userId;
                            return <Accordion key={unit.userId} disableGutters elevation={0} sx={{ borderTop: '1px solid', borderColor: 'divider', '&:before': { display: 'none' } }}>
                              <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                                <Box>
                                  <Typography variant="body2" fontWeight="medium">{unit.organization}</Typography>
                                  <Typography variant="caption" color={missingAthletes ? 'warning.main' : 'success.main'}>
                                    {unit.athleteCount} 名选手 · 已上传 {unit.attachmentCount} 份 · {unit.athleteCount === 0 ? '报名已清空，材料留档中' : (missingAthletes ? `${missingAthletes} 名待补交` : '材料已齐')}
                                  </Typography>
                                </Box>
                              </AccordionSummary>
                              <AccordionDetails sx={{ pt: 0 }}>
                                <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 1 }}>
                                  <Button size="small" variant="outlined" startIcon={downloading ? <CircularProgress size={16} /> : <DownloadIcon />} disabled={!unit.attachmentCount || Boolean(registrationDocumentArchiveUserId) || Boolean(registrationDocumentDeletingUserId)} onClick={() => downloadRegistrationDocumentArchive(unit)}>
                                    {downloading ? '正在打包…' : '下载本单位材料 ZIP'}
                                  </Button>
                                  <Button size="small" color="error" variant="outlined" startIcon={deleting ? <CircularProgress size={16} /> : <DeleteIcon />} disabled={Boolean(registrationDocumentArchiveUserId) || Boolean(registrationDocumentDeletingUserId)} onClick={() => deleteRegistrationDocumentArchive(unit)}>
                                    {deleting ? '正在删除…' : '删除全部材料'}
                                  </Button>
                                </Box>
                                {(() => {
                                  const participantIds = unit.athletes.flatMap(athlete => athlete.ids);
                                  const unassociatedAttachments = (unit.attachments || []).filter(file => !participantIds.includes(String(file.participant)));
                                  return unassociatedAttachments.length > 0 && <Box sx={{ mb: 1, py: 0.75, pl: 1, borderLeft: '2px solid', borderColor: 'warning.main', bgcolor: 'warning.50' }}>
                                    <Typography variant="body2" fontWeight="medium">未关联具体选手的材料（{unassociatedAttachments.length} 份）</Typography>
                                    <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>这些文件已上传，但不会计入某名选手的提交状态；可预览确认后单独删除并重新按选手上传。</Typography>
                                    {unassociatedAttachments.map(file => {
                                      const label = registrationDocumentSlots.find(slot => slot.key === file.type)?.label || file.type;
                                      const deletingFile = registrationDocumentDeletingAttachmentId === file._id;
                                      const loadingFile = registrationDocumentPreviewLoading === file._id;
                                      const imageFile = String(file.mimetype || '').startsWith('image/');
                                      return <Box key={file._id} sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
                                        {imageFile && <PhotoIcon color="primary" fontSize="small" />}
                                        <Typography variant="caption" color="text.secondary">{label}：{file.originalName}{file.uploadedAt ? `（${new Date(file.uploadedAt).toLocaleString('zh-CN')}）` : ''}</Typography>
                                        {imageFile && <Tooltip title="预览图片"><span><IconButton size="small" color="primary" disabled={Boolean(registrationDocumentPreviewLoading)} onClick={() => previewRegistrationDocumentAttachment(unit, file)}>{loadingFile ? <CircularProgress size={16} /> : <VisibilityIcon fontSize="small" />}</IconButton></span></Tooltip>}
                                        <Tooltip title="单独下载这份材料"><span><IconButton size="small" color="primary" disabled={Boolean(registrationDocumentPreviewLoading)} onClick={() => downloadRegistrationDocumentAttachment(unit, file)}>{loadingFile ? <CircularProgress size={16} /> : <DownloadIcon fontSize="small" />}</IconButton></span></Tooltip>
                                        <Tooltip title="关联到选手"><span><IconButton size="small" color="primary" disabled={registrationDocumentAssociationSaving} onClick={() => openRegistrationDocumentAssociation(unit, file)}><PersonIcon fontSize="small" /></IconButton></span></Tooltip>
                                        <Tooltip title="删除这一份材料"><span><IconButton size="small" color="error" disabled={Boolean(registrationDocumentDeletingAttachmentId) || Boolean(registrationDocumentDeletingUserId)} onClick={() => deleteRegistrationDocumentAttachmentAsAdmin(unit, file)}>{deletingFile ? <CircularProgress size={16} /> : <DeleteIcon fontSize="small" />}</IconButton></span></Tooltip>
                                      </Box>;
                                    })}
                                  </Box>;
                                })()}
                                {unit.athletes.length === 0 ? <Typography variant="caption" color="text.secondary">该单位报名已清空；如不需要继续留档，可删除全部材料。</Typography> : unit.athletes.map(athlete => {
                                  const athleteAttachments = (unit.attachments || []).filter(file => athlete.ids.includes(String(file.participant)));
                                  return <Box key={`${unit.userId}-${athlete.name}`} sx={{ py: 0.75, borderTop: '1px solid', borderColor: 'divider' }}>
                                    <Typography variant="body2" fontWeight="medium">{athlete.name}</Typography>
                                    <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', mt: 0.5 }}>
                                      {registrationDocumentSlots.map(({ key, label }) => {
                                        const submitted = athlete.submittedTypes.includes(key);
                                        return <Typography key={key} variant="caption" color={submitted ? 'success.main' : 'warning.main'}>{label}：{submitted ? '已提交' : '待补交'}</Typography>;
                                      })}
                                    </Box>
                                    {athleteAttachments.length > 0 && <Box sx={{ mt: 0.75, pl: 1, borderLeft: '2px solid', borderColor: 'divider' }}>
                                      {athleteAttachments.map(file => {
                                        const label = registrationDocumentSlots.find(slot => slot.key === file.type)?.label || file.type;
                                        const deletingFile = registrationDocumentDeletingAttachmentId === file._id;
                                        const loadingFile = registrationDocumentPreviewLoading === file._id;
                                        const imageFile = String(file.mimetype || '').startsWith('image/');
                                        return <Box key={file._id} sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
                                          {imageFile && <PhotoIcon color="primary" fontSize="small" />}
                                          <Typography variant="caption" color="text.secondary">{label}：{file.originalName}{file.uploadedAt ? `（${new Date(file.uploadedAt).toLocaleString('zh-CN')}）` : ''}</Typography>
                                          {imageFile && <Tooltip title="预览图片"><span><IconButton size="small" color="primary" disabled={Boolean(registrationDocumentPreviewLoading)} onClick={() => previewRegistrationDocumentAttachment(unit, file)}>{loadingFile ? <CircularProgress size={16} /> : <VisibilityIcon fontSize="small" />}</IconButton></span></Tooltip>}
                                          <Tooltip title="单独下载这份材料"><span><IconButton size="small" color="primary" disabled={Boolean(registrationDocumentPreviewLoading)} onClick={() => downloadRegistrationDocumentAttachment(unit, file)}>{loadingFile ? <CircularProgress size={16} /> : <DownloadIcon fontSize="small" />}</IconButton></span></Tooltip>
                                          <Tooltip title="更改关联选手"><span><IconButton size="small" color="primary" disabled={registrationDocumentAssociationSaving} onClick={() => openRegistrationDocumentAssociation(unit, file)}><PersonIcon fontSize="small" /></IconButton></span></Tooltip>
                                          <Tooltip title="删除这一份选手材料"><span><IconButton size="small" color="error" disabled={Boolean(registrationDocumentDeletingAttachmentId) || Boolean(registrationDocumentDeletingUserId)} onClick={() => deleteRegistrationDocumentAttachmentAsAdmin(unit, file)}>{deletingFile ? <CircularProgress size={16} /> : <DeleteIcon fontSize="small" />}</IconButton></span></Tooltip>
                                        </Box>;
                                      })}
                                    </Box>}
                                  </Box>;
                                })}
                              </AccordionDetails>
                            </Accordion>;
                          })}
                        </Box>)}
                      </Box>
                    </Box>
                  )}
                </AccordionDetails>
              </Accordion>
            )}
          </Box>
          
          {/* 加载中 */}
          {loading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', my: 5 }}>
              <CircularProgress />
            </Box>
          ) : (
            renderParticipants()
          )}
        </TabPanel>
      )}

      {/* 按项目分组标签 */}
      {canViewParticipants && (
        <TabPanel value={tabValue} index={1}>
          <Box sx={{ mb: 3, display: 'flex', justifyContent: 'flex-end', gap: 2 }}>
            {myRegistrations && user?.roles?.includes('organization') && getSportType(selectedCompetition) === 'wushu' && (
              <Tooltip title="按当前页面的项目分组、顺序和筛选结果导出，包含所有折叠分组。">
                <span>
                  <Button variant="contained" startIcon={<DownloadIcon />} onClick={handleExportWushuGroupedPdf} disabled={exportingWushuPdf || loadingGrouped}>
                    {exportingWushuPdf ? '正在导出…' : '导出项目分组 PDF'}
                  </Button>
                </span>
              </Tooltip>
            )}
            {isAdminOrChiefReferee && (
              <>
                <Button
                  variant="contained"
                  color="secondary"
                  startIcon={<DownloadIcon />}
                  onClick={handleExportEventStatistics}
                  disabled={!filters.competitionId || actionLoading}
                >
                  项目人数统计表 (Excel)
                </Button>
                <Button
                  variant="contained"
                  color="primary"
                  startIcon={<DownloadIcon />}
                  onClick={() => handleExport('xlsx')}
                  disabled={!filters.competitionId || actionLoading}
                >
                  导出完整报名表 (Excel)
                </Button>
              </>
            )}
          </Box>
          
          {loadingGrouped ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', my: 5 }}>
              <CircularProgress />
            </Box>
          ) : (
            renderGroupedByEvent()
          )}
        </TabPanel>
      )}

      {/* 按参赛单位分组标签 */}
      {canViewSchoolGroups && (
        <TabPanel value={tabValue} index={2}>
          <Box sx={{ mb: 3, display: 'flex', justifyContent: 'flex-end', gap: 2 }}>
            {isAdminOrChiefReferee && (
              <>
                <Button
                  variant="contained"
                  color="secondary"
                  startIcon={<DownloadIcon />}
                  onClick={handleExportStatisticsFormat}
                  disabled={!filters.competitionId || actionLoading}
                >
                  人员统计一览表 (Excel)
                </Button>
                <Button
                  variant="contained"
                  color="primary"
                  startIcon={<DownloadIcon />}
                  onClick={handleExportSchoolFormat}
                  disabled={!filters.competitionId || actionLoading}
                >
                  参赛代表队名单 (Excel)
                </Button>
              </>
            )}
          </Box>
          
          {loadingGrouped ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', my: 5 }}>
              <CircularProgress />
            </Box>
          ) : (
            renderGroupedByEvent()
          )}
        </TabPanel>
      )}
      
      {/* 确认对话框 */}
      {photosEnabled && (
        <Dialog open={photoDialogOpen} onClose={handleClosePhoto} maxWidth="sm" fullWidth>
          <DialogTitle>{'\u8fd0\u52a8\u5458\u7167\u7247'}{photoDialogParticipant ? ' - ' + (photoDialogParticipant.name || photoDialogParticipant.teamName || '') : ''}</DialogTitle>
          <DialogContent dividers sx={{ textAlign: 'center' }}>{photoDialogUrl && <Box component="img" src={photoDialogUrl} alt="participant photo" sx={{ maxWidth: '100%', maxHeight: '70vh', objectFit: 'contain' }} />}</DialogContent>
          <DialogActions><Button onClick={handleClosePhoto}>{'\u5173\u95ed'}</Button></DialogActions>
        </Dialog>
      )}

{renderConfirmDialog()}

      {/* 导入名单对话框 */}
      <Dialog
        open={importDialogOpen}
        onClose={() => !importing && setImportDialogOpen(false)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>批量导入参赛名单</DialogTitle>
        <DialogContent>
          <Box sx={{ pt: 2 }}>
            <Typography variant="body2" color="text.secondary" paragraph>
              请先下载模板，按照模板格式填写参赛者信息，然后再上传填写好的 Excel 文件。
            </Typography>
            <Button
              variant="outlined"
              onClick={handleDownloadTemplate}
              sx={{ mb: 3 }}
            >
              下载模板
            </Button>
            
            <Divider sx={{ mb: 3 }} />
            
            <Typography variant="body1" gutterBottom fontWeight="bold">
              上传数据文件
            </Typography>
            <Button
              variant="contained"
              component="label"
              disabled={importing}
              startIcon={<UploadFileIcon />}
            >
              选择 Excel 文件并导入
              <input
                type="file"
                hidden
                accept=".xlsx, .xls"
                onChange={handleFileUpload}
              />
            </Button>
            
            {importing && (
              <Box sx={{ mt: 3, textAlign: 'center' }}>
                <CircularProgress size={30} sx={{ mb: 1 }} />
                <Typography variant="body2">
                  正在导入: {importProgress.current} / {importProgress.total}
                </Typography>
              </Box>
            )}
            
            {importProgress.total > 0 && !importing && (
              <Alert 
                severity={importProgress.fail > 0 ? "warning" : "success"} 
                sx={{ mt: 2 }}
              >
                导入完成。成功: {importProgress.success} 条，失败: {importProgress.fail} 条。
              </Alert>
            )}
            {importFailureDetails.length > 0 && (
              <Alert severity="error" sx={{ mt: 2 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 0.5 }}>
                  <Typography variant="subtitle2">以下报名未导入：</Typography>
                  <Button
                    size="small"
                    startIcon={<ContentCopyIcon />}
                    onClick={async () => {
                      const text = importFailureDetails.map((item) => `第 ${item.row} 行：${item.name}／${item.event}。原因：${item.reason}`).join('\n');
                      try {
                        await navigator.clipboard.writeText(text);
                        setSuccessMessage('失败清单已复制');
                      } catch (_) {
                        setError('复制失败，请手动选择失败清单');
                      }
                    }}
                  >
                    复制失败清单
                  </Button>
                </Box>
                {importFailureDetails.map((item) => (
                  <Typography key={`${item.row}-${item.name}-${item.event}`} variant="body2">
                    第 {item.row} 行：{item.name}／{item.event}。原因：{item.reason}
                  </Typography>
                ))}
              </Alert>
            )}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setImportDialogOpen(false)} disabled={importing}>
            关闭
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(registrationDocumentPreview)} onClose={closeRegistrationDocumentPreview} maxWidth="lg" fullWidth>
        <DialogTitle>{registrationDocumentPreview?.name || '材料图片预览'}</DialogTitle>
        <DialogContent dividers sx={{ display: 'flex', justifyContent: 'center', bgcolor: 'grey.100', minHeight: 240 }}>
          {registrationDocumentPreview?.url && <Box component="img" src={registrationDocumentPreview.url} alt={registrationDocumentPreview.name} sx={{ maxWidth: '100%', maxHeight: '72vh', objectFit: 'contain' }} />}
        </DialogContent>
        <DialogActions><Button onClick={closeRegistrationDocumentPreview}>关闭</Button></DialogActions>
      </Dialog>

      <Dialog open={Boolean(registrationDocumentAssociation)} onClose={closeRegistrationDocumentAssociation} maxWidth="sm" fullWidth>
        <DialogTitle>关联材料到选手</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            {registrationDocumentAssociation?.attachment?.originalName || '该材料'} 将归入所选选手的材料记录；同一选手的多个报名项目会共同显示此材料。
          </DialogContentText>
          <FormControl fullWidth required>
            <InputLabel id="registration-document-association-label">选择选手</InputLabel>
            <Select
              labelId="registration-document-association-label"
              label="选择选手"
              value={registrationDocumentAssociationTarget}
              onChange={event => setRegistrationDocumentAssociationTarget(event.target.value)}
              disabled={registrationDocumentAssociationSaving}
            >
              {registrationDocumentAssociation?.unit?.athletes.map(athlete => (
                <MenuItem key={athlete.ids[0]} value={athlete.ids[0]}>
                  {athlete.name}{athlete.ids.length > 1 ? `（${athlete.ids.length} 个报名项目）` : ''}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        </DialogContent>
        <DialogActions>
          <Button onClick={closeRegistrationDocumentAssociation} disabled={registrationDocumentAssociationSaving}>取消</Button>
          <Button variant="contained" onClick={saveRegistrationDocumentAssociation} disabled={!registrationDocumentAssociationTarget || registrationDocumentAssociationSaving}>
            {registrationDocumentAssociationSaving ? '保存中…' : '确认关联'}
          </Button>
        </DialogActions>
      </Dialog>

      <MergeAthleteDialog open={mergeAthleteOpen} competitionId={filters.competitionId} onClose={() => setMergeAthleteOpen(false)} onSuccess={async result => {
        setSuccessMessage(`编号已统一为 ${result.target.number}；合并后 ${result.participantCount} 人，费用 ${result.fee} 元`);
        await refreshLists();
      }} />
      <EditRegistrationModal participant={registrationEditing} onClose={() => setRegistrationEditing(null)} onSuccess={result => {
        setRegistrationEditing(null);
        setSuccessMessage(result?.message || '报名信息已修改，请等待重新审核');
        refreshLists();
      }} />
      {/* 添加参赛者模态框 */}
      {filters.competitionId && (
        <AddParticipantModal
          open={addParticipantDialogOpen}
          onClose={() => {
            setAddParticipantDialogOpen(false);
            setEditingParticipant(null);
          }}
          competitionId={filters.competitionId}
          editData={editingParticipant}
          onSuccess={async (result) => {
            setSuccessMessage(result?.message || (editingParticipant ? '参赛者修改成功' : '参赛者添加成功'));
            setAddParticipantDialogOpen(false);
            setEditingParticipant(null);
            await refreshLists(); // 统一调用刷新列表方法
          }}
        />
      )}
      <DivingPlanPrintPreview
        open={divingPlanPrintOpen}
        onClose={() => setDivingPlanPrintOpen(false)}
        participants={divingPlanPrintParticipants}
        showSerialAndCompetitionDate
      />
    </Box>
  );
};

export default ParticipantsPage;
