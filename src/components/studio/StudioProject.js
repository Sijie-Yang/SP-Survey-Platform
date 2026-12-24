import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Link,
  ListItemIcon,
  Menu,
  MenuItem,
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { AutoAwesome, Check, EditOutlined, GavelOutlined, History, MoreHoriz, PhoneIphone, SettingsOutlined, SwapHoriz, ViewListOutlined, DesktopWindowsOutlined } from '@mui/icons-material';
import EthicsPackDialog from '../admin/EthicsPackDialog';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';
import SurveyPreview from '../admin/SurveyPreview';
import { addPointed } from '../../lib/spSitePick';
import { noteMarks, orderNotes } from '../../lib/studyNotes';
import { retypePageText } from '../../lib/agentApi';
import StudioWalkCheck, { walkVerdict } from './StudioWalkCheck';
import ConfirmDialog from '../layout/ConfirmDialog';
import { useOptionalAuth } from '../../contexts/AuthContext';
import { useToast } from '../layout/ToastProvider';
import { buildSpSchemeText } from '../../lib/spScheme';
import { setActiveProject } from '../../lib/projectManager';
import { adminProjectPath, studioPathForProject } from '../../lib/adminDeepLink';
import {
  isStudioLocalMode,
  loadStudioProject,
  loadStudioRelease,
  publishStudioProject,
  removeStudioProject,
  restoreStudioVersion,
  writeStudioProject,
} from '../../lib/studioData';
import {
  pageForAiText,
  pageHtmlForAi,
  projectConfig,
  projectKind,
  projectStatus,
} from '../../lib/studioProject';
import { studioPublishProblems } from '../../lib/studioPublish';
import { studioNextStep } from '../../lib/studioNextStep';
import { legacySurveyShareUrl, surveyShareUrl } from '../../lib/publicSlug';
import { classicHasUnsavedEdits } from '../../lib/studioState';
import { loadProjectMetadata } from '../../lib/aiQuestionAnalysisStore';
import StudioImportFlow, { CopySpecButton } from './StudioImport';
import StudioMediaTab from './StudioMediaTab';
import StudioAssistant from './StudioAssistant';
import StudioComments from './StudioComments';
import OneLineAlert from './OneLineAlert';
import ProjectCollaboratorsBar from '../admin/ProjectCollaboratorsBar';
import StudioLinkCard from './StudioLinkCard';
import { imageDrawPlan } from '../../lib/imageDrawPlan';
import StudioResultsTab, { useStudioResponseCounts } from './StudioResultsTab';
import StudioSettingsDialog from './StudioSettingsDialog';
import StudioVersionsDialog from './StudioVersionsDialog';
import { StatusChip, StudioCard, useL, useWriteQueue } from './studioUi';


const STUDIO_TABS = ['survey', 'media', 'results'];
const AI_PANEL_WIDTH = 400;
// The column for the contents and comments beside the survey; it opens by itself only where the survey keeps enough room.
const SIDE_COLUMN_WIDTH = 320;
const ROOMY = '(min-width:1500px)';
// The site header above Studio.
const HEADER_HEIGHT = 64;

/** The tab a link asks for (?tab=media|results), else the survey. */
function studioTabFrom(search) {
  const asked = new URLSearchParams(search || '').get('tab');
  return STUDIO_TABS.includes(asked) ? asked : 'survey';
}

function timeAgo(value, L) {
  const t = Date.parse(value || '');
  if (!Number.isFinite(t)) return '';
  const minutes = Math.round((Date.now() - t) / 60000);
  if (minutes < 1) return L('just now', '刚刚');
  if (minutes < 60) return L(`${minutes} min ago`, `${minutes} 分钟前`);
  const hours = Math.round(minutes / 60);
  if (hours < 24) return L(`${hours} h ago`, `${hours} 小时前`);
  return new Date(t).toLocaleDateString();
}

/** The project name; click to rename, saved on Enter or when leaving the field. */
function ProjectName({ name, onRename, disabled = false }) {
  const L = useL();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  useEffect(() => { if (!editing) setValue(name); }, [name, editing]);

  const finish = () => {
    setEditing(false);
    const next = value.trim();
    if (next && next !== name) onRename(next);
    else setValue(name);
  };
  const start = () => { if (!disabled) setEditing(true); };

  if (editing) {
    return (
      <TextField
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={finish}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.querySelector('input')?.blur();
          if (e.key === 'Escape') { setValue(name); setEditing(false); }
        }}
        autoFocus
        size="small"
        inputProps={{ 'aria-label': L('Study name', '研究名称'), maxLength: 120 }}
        sx={{ maxWidth: 480, width: '100%', '& input': { fontSize: 20, fontWeight: 700, py: 0.5 } }}
      />
    );
  }
  return (
    <Tooltip title={disabled ? '' : L('Click to rename', '点击改名')}>
      <Typography
        component="h1"
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled || undefined}
        onClick={start}
        onKeyDown={(e) => { if (e.key === 'Enter') start(); }}
        data-testid="studio-project-name"
        sx={{
          fontSize: { xs: 20, sm: 22 },
          fontWeight: 700,
          lineHeight: 1.3,
          cursor: disabled ? 'default' : 'text',
          overflowWrap: 'anywhere',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.75,
          '& .studio-rename': { opacity: 0, transition: 'opacity .15s' },
          '&:hover .studio-rename, &:focus-visible .studio-rename': { opacity: disabled ? 0 : 1 },
        }}
      >
        {name || L('Untitled study', '未命名研究')}
        <EditOutlined className="studio-rename" fontSize="small" color="action" />
      </Typography>
    </Tooltip>
  );
}

function problemText(problem, L) {
  switch (problem.code) {
    case 'empty':
      return L('There is no survey yet. Drop the page your AI built, or build questions in the classic editor.', '还没有问卷。先把 AI 做好的页面拖进来，或者用经典编辑器搭题。');
    case 'folder-empty':
      return L(`The page uses the folder ${problem.folder}, but it has no images yet. Upload images first.`, `页面要用 ${problem.folder} 文件夹，但里面还没有图片。请先上传图片。`);
    case 'folder-unlinked':
      return L(`The page uses the folder ${problem.folder}, but the folder is not linked to the page yet. Click "Link" in the image library.`, `页面要用 ${problem.folder} 文件夹，但它还没有连接到页面。请在图片库里点「连接」。`);
    case 'slots-empty':
      return L("The page's image list is still empty. Upload images first.", '页面的图片列表还是空的。请先上传图片。');
    case 'media':
      return L(`The question "${problem.question}" does not have enough images. Add images in the image library.`, `题目「${problem.question}」的图片不够。请在图片库里补充图片。`);
    case 'media-many':
      return L(
        `${problem.count} questions do not have enough images (for example "${problem.question}"). Add images in the image library.`,
        `有 ${problem.count} 道题的图片不够（例如「${problem.question}」）。请在图片库里补充图片。`,
      );
    case 'config':
      return L(`The survey settings have an error: ${problem.message}`, `问卷设置有错：${problem.message}`);
    default:
      return problem.message || '';
  }
}

function publishErrorText(result, L) {
  if (result.code === 'site-pages-sql') {
    return L('To publish this page, run supabase/release_site_pages.sql once in Supabase first.', '这个页面要发布，需要先在 Supabase 里运行一次 supabase/release_site_pages.sql。');
  }
  if (result.code === 'site-pages-unsupported') {
    return L('This kind of page cannot be published yet. Please contact the administrator.', '暂时不能发布这种页面，请联系管理员。');
  }
  return L(`Publishing failed: ${result.error}`, `发布失败：${result.error}`);
}

function writeErrorText(result, L) {
  if (result.error === 'not found') return L('This study was not found.', '找不到这个研究。');
  if (result.code === 'PAGE_CHANGED') {
    return L(
      'Not saved: the page has been changed since (by the AI or an upload), and the older version was not put back over it. The current page is shown.',
      '没有保存：页面在这之后已经改过了（AI 或上传），所以没有用旧版本盖掉它。现在显示的是当前页面。',
    );
  }
  return L(`Saving failed: ${result.error}`, `保存失败：${result.error}`);
}

function importedText(result, replaced, L) {
  const done = replaced ? L('The page was replaced.', '页面已替换。') : L('Imported.', '已导入。');
  const { uploaded = 0, unchanged = 0, replaced: swapped = 0 } = result || {};
  const parts = [
    uploaded ? L(`${uploaded} new image(s) uploaded.`, `新上传了 ${uploaded} 张图片。`) : '',
    swapped ? L(`${swapped} image(s) with the same name replaced the old ones.`, `${swapped} 张同名图片替换了旧的。`) : '',
    unchanged ? L(`${unchanged} image(s) were already in the image library and were not uploaded again.`, `图片库里已经有其中 ${unchanged} 张，没有重复上传。`) : '',
  ];
  return [done, ...parts.filter(Boolean)].join(' ');
}

/**
 * One study on one screen: what participants see, images, link, results.
 * Every write goes through one queue and works on a fresh read of the study;
 * Publish, Settings, rename and upload wait while a write runs.
 */
export default function StudioProject({ projectId, onProjectsChanged = () => {}, onProjectSaved = () => {} }) {
  const L = useL();
  const navigate = useNavigate();
  const auth = useOptionalAuth();
  const { toastSuccess, toastError } = useToast();
  const localMode = isStudioLocalMode();
  const { busy, queue } = useWriteQueue();
  const [project, setProject] = useState(null);
  // The version participants get: undefined while unknown or not release-managed, null when it could not be read.
  const [release, setRelease] = useState(undefined);
  const [loading, setLoading] = useState(true);
  const [viewport, setViewport] = useState('desktop');
  const [dialog, setDialog] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [publishIssue, setPublishIssue] = useState(null);
  // '' | 'running' | 'stuck': the walk-through has not passed, so publishing asks first.
  const [publishAsk, setPublishAsk] = useState('');
  // A message another card sends to the AI assistant for the researcher.
  const [assistantAsk, setAssistantAsk] = useState(null);
  const [assistantDraft, setAssistantDraft] = useState(null);
  // What the researcher pointed at in the preview, waiting to go with their next message to the AI.
  const [pointed, setPointed] = useState([]);
  // The AI's latest answer says the researcher's own model account refused (StudioAssistant reports it).
  const [modelAccount, setModelAccount] = useState(null);
  // The image library is asked to open its upload window ({ id, folder }).
  const [uploadAsk, setUploadAsk] = useState(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const location = useLocation();
  const [tab, setTab] = useState(() => studioTabFrom(location.search));
  const [menuAnchor, setMenuAnchor] = useState(null);
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up('lg'), { noSsr: true });
  const roomy = useMediaQuery(ROOMY, { noSsr: true });
  const savedRef = useRef(onProjectSaved);
  savedRef.current = onProjectSaved;

  const refresh = useCallback(async () => {
    const next = await loadStudioProject(projectId);
    setProject(next);
    setLoading(false);
    setRelease(undefined);
    if (next?.releaseManaged && !localMode) setRelease(await loadStudioRelease(projectId, next));
    return next;
  }, [projectId, localMode]);

  useEffect(() => {
    setLoading(true);
    setProject(null);
    setDialog('');
    setPublishIssue(null);
    refresh();
  }, [refresh]);

  const config = useMemo(() => projectConfig(project), [project]);
  const counts = useStudioResponseCounts(project, config);
  const kind = projectKind(config);
  const status = projectStatus(project, release || null);
  // A live study that shows images while its library is empty: the link shows the platform's sample images.
  const linkShowsSamples = useMemo(
    () => !localMode && status.state === 'live' && !(project?.preloadedImages || []).length && imageDrawPlan(config, []).usesImages,
    [localMode, status.state, project, config],
  );
  // The one next thing to do, read from what is stored: upload images, publish, send the link out.
  const nextStep = useMemo(
    () => (localMode || !project ? null : studioNextStep(project, { config, status, responses: counts.count })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [localMode, project, config, status.state, counts.count],
  );
  const releaseUnknown = Boolean(project?.releaseManaged) && release === null;
  // Read each render: the classic editor of this tab may hold edits Studio must not hide.
  const classicUnsaved = classicHasUnsavedEdits(projectId);
  // The built-in Assistant: one conversation per study, the same one the classic editor shows.
  const aiChat = Boolean(auth?.user?.id) && !localMode;
  // Someone else has this study open now (the circles beside Settings): the shared AI
  // conversation is then watched, so their messages and the AI's work on them show here.
  const [othersPresent, setOthersPresent] = useState(false);
  // Comments on the study (kept with the study's conversation by the assistant, shown in their own panel).
  const [comments, setComments] = useState([]);
  const commentsApi = useRef(null);
  const [commentAt, setCommentAt] = useState(null);
  // For the comments panel: where the preview is now and its contents, a screen a comment asks to open,
  // and from the assistant whether the AI is at work and what became of the last round handed to it.
  const [previewAt, setPreviewAt] = useState({ where: null, screens: [] });
  const [previewGoTo, setPreviewGoTo] = useState(null);
  const [notesState, setNotesState] = useState({ busy: false, lastRound: null });
  // Wide screens keep a column beside the survey for the contents and comments, so the survey is never covered.
  const sideColumn = Boolean(wide && aiChat && !localMode);
  const [sideHost, setSideHost] = useState(null);
  const [sideOpen, setSideOpen] = useState(false);
  // The preview's "Contents" button opens and folds the contents-and-comments panel (StudioComments owns the panel).
  const [sideAsk, setSideAsk] = useState(null);
  const noteMarksList = useMemo(() => noteMarks(orderNotes(comments, previewAt.screens)), [comments, previewAt.screens]);
  const onPreviewWhere = useCallback((where, screens) => setPreviewAt({ where: where || null, screens: Array.isArray(screens) ? screens : [] }), []);
  // On a phone the assistant is a tab of its own; on a wide screen it is always beside the tabs.
  useEffect(() => { if (wide && tab === 'ai') setTab('survey'); }, [wide, tab]);
  // "Open preview" under a change the AI saved (the chat sends this; the classic editor opens its own preview).
  useEffect(() => {
    const openPreview = () => setTab('survey');
    window.addEventListener('sp-assistant-open-preview', openPreview);
    return () => window.removeEventListener('sp-assistant-open-preview', openPreview);
  }, []);
  // An analysis the AI saved to Results: the saved analyses are read again, and "Open Results" under the reply goes there.
  useEffect(() => {
    const openResults = () => setTab('results');
    const analysisSaved = async (event) => {
      if (event?.detail?.projectId !== projectId) return;
      const metadata = await loadProjectMetadata(projectId);
      if (metadata) setProject((prev) => (prev && prev.id === projectId ? { ...prev, metadata } : prev));
    };
    window.addEventListener('sp-assistant-open-results', openResults);
    window.addEventListener('sp-results-analysis-saved', analysisSaved);
    return () => {
      window.removeEventListener('sp-assistant-open-results', openResults);
      window.removeEventListener('sp-results-analysis-saved', analysisSaved);
    };
  }, [projectId]);

  // The AI published the study or changed a setting (name, description, response limit): read the study again,
  // so the name, "Published" and the note next to the link are right without a reload.
  const reloadRef = useRef(() => {});
  useEffect(() => {
    const studyChanged = (event) => {
      if (event?.detail?.projectId !== projectId) return;
      reloadRef.current();
    };
    window.addEventListener('sp-study-changed', studyChanged);
    return () => window.removeEventListener('sp-study-changed', studyChanged);
  }, [projectId]);

  /** Apply one change to a fresh read and show the result. Run it inside `queue`. */
  const applyWrite = useCallback(async (change, options = {}) => {
    const result = await writeStudioProject(projectId, change, options);
    if (result.success) {
      setProject(result.project);
      if (!result.unchanged) savedRef.current(result.project);
    } else if (result.code === 'PAGE_CHANGED' && result.project) {
      // The study as it is stored now: what was on screen was older.
      setProject(result.project);
    }
    return result;
  }, [projectId]);

  // `quiet`: the caller shows the error itself (the settings dialog).
  const write = (change, { quiet = false, replacesPage = null } = {}) => queue(async () => {
    const result = await applyWrite(change, { replacesPage });
    if (!result.success && !quiet) toastError(writeErrorText(result, L));
    return result.success ? result : { ...result, error: writeErrorText(result, L) };
  });
  const saveFields = (fields, options) => write(() => ({ fields }), options);
  const saveConfigPatch = (patch, options) => write((_, current) => ({ config: { ...current, ...patch } }), options);

  const runImport = (task) => queue(async () => {
    const result = await task();
    if (result) {
      const next = await refresh();
      if (next) savedRef.current(next);
    }
    return result;
  });

  const openClassic = (tab = null) => {
    setActiveProject(project.id);
    navigate(adminProjectPath(project.id, tab));
  };

  const publish = () => queue(async () => {
    setPublishing(true);
    setPublishIssue(null);
    try {
      // Check and publish what is stored now, after every write before this one.
      const fresh = await loadStudioProject(projectId);
      if (!fresh) {
        setPublishIssue({ error: L('This study was not found.', '找不到这个研究。') });
        return;
      }
      setProject(fresh);
      const problems = await studioPublishProblems(fresh, projectConfig(fresh));
      if (problems.length) {
        setPublishIssue({ problems });
        return;
      }
      const result = await publishStudioProject(projectId);
      if (!result.success) {
        setPublishIssue({ error: publishErrorText(result, L) });
        return;
      }
      const next = await refresh();
      if (next) savedRef.current(next);
      toastSuccess(L('Published. The participant link is ready.', '已发布，参与者链接已经可以用了。'));
    } catch (err) {
      setPublishIssue({ error: L(`Publishing failed: ${err?.message || err}`, `发布失败：${err?.message || err}`) });
    } finally {
      setPublishing(false);
    }
  });

  // The walk-through is the only check that a participant can reach the end: while it
  // runs, or after it failed, publishing asks once instead of going ahead silently.
  const askPublish = () => {
    const verdict = walkVerdict(project, config);
    if (['running', 'stuck', 'unsure', 'long', 'unmet'].includes(verdict)) setPublishAsk(verdict);
    else publish();
  };

  // Publish an earlier version again; it also replaces the draft, page and media list.
  const restoreVersion = (version) => queue(async () => {
    const result = await restoreStudioVersion(projectId, version);
    if (!result.success) {
      const error = {
        old: L('This version is too old to restore.', '这个版本太旧，不能恢复。'),
        conflict: L('The study changed just now. Close this window and try again.', '研究刚刚被改过。请关掉窗口再试一次。'),
      }[result.code] || L(`Restoring failed: ${result.error}`, `恢复失败：${result.error}`);
      return { success: false, error };
    }
    const next = await refresh();
    if (next) savedRef.current(next);
    toastSuccess(L(`Restored v${version}. Participants now see it as v${result.publishedVersion}.`, `已恢复 v${version}，参与者现在看到的是 v${result.publishedVersion}。`));
    return { success: true };
  });

  const remove = () => queue(async () => {
    const result = await removeStudioProject(project.id, { userId: project.userId || auth?.user?.id || null });
    if (!result.success) return result;
    onProjectsChanged();
    navigate(studioPathForProject(), { replace: true });
    return result;
  });

  if (loading) {
    return <Box sx={{ display: 'flex', justifyContent: 'center', py: 10 }}><CircularProgress aria-label={L('Loading', '加载中')} /></Box>;
  }
  if (!project) {
    return (
      <Box sx={{ maxWidth: 520, mx: 'auto', px: 2, py: 8, textAlign: 'center' }}>
        <Typography variant="h6" sx={{ fontWeight: 700, mb: 1 }}>{L('This study was not found.', '找不到这个研究。')}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {L('It may have been deleted, or it belongs to another account.', '它可能已经被删除，或者属于别的账号。')}
        </Typography>
        <Button component={RouterLink} to={studioPathForProject()} variant="contained">{L('New study', '新建研究')}</Button>
      </Box>
    );
  }

  const libraryCount = (project.preloadedImages || []).length;
  // Which version the link gives and where a new fill counts, said in words (the preview always shows the draft).
  const linkLine = localMode ? '' : {
    live: L('Preview and link show the draft; responses count as "before publishing"', '预览和链接都是草稿，回答算“发布前”'),
    published: L(`The link gives v${status.version}; new responses count as v${status.version}`, `链接给的是 v${status.version}，新回答算 v${status.version}`),
    pending: L(`Preview shows the draft; the link still gives v${status.version} and new responses count as v${status.version}`, `预览是草稿；链接仍是 v${status.version}，新回答算 v${status.version}`),
  }[status.state] || '';
  const meta = [
    { page: L('AI page', 'AI 页面'), classic: L('Question by question', '逐题问卷'), empty: L('No survey yet', '还没有问卷') }[kind],
    project.lastModified ? L(`changed ${timeAgo(project.lastModified, L)}`, `上次修改 ${timeAgo(project.lastModified, L)}`) : '',
    linkLine,
  ].filter(Boolean).join(' · ');

  const upToDate = status.state === 'published' && !releaseUnknown;
  const publishLabel = publishing
    ? L('Publishing…', '正在发布…')
    : {
      live: L('Publish a fixed version', '发布正式版本'),
      pending: L('Publish new version', '发布新版本'),
      published: L('Publish new version', '发布新版本'),
    }[status.state] || L('Publish and get the link', '发布并获取链接');
  const publishHelp = status.state === 'live'
    ? L('After you publish, participants see only this version. Later changes take effect when you publish again.', '发布后参与者只看到这个版本，之后的修改要再发布才生效。')
    : status.state === 'pending'
      ? L(`Participants now see v${status.version}. Your changes take effect after you publish.`, `参与者现在看到的是 v${status.version}；你的修改发布后才生效。`)
      : '';
  const publishButton = localMode ? (
    <Typography variant="body2" color="text.secondary" data-testid="studio-local-note">
      {L('Local mode: saved changes are live right away.', '本地模式：保存后即上线。')}
    </Typography>
  ) : upToDate ? (
    <Button variant="contained" disabled startIcon={<Check />} data-testid="studio-publish" sx={{ whiteSpace: 'nowrap' }}>{L('Published', '已发布')}</Button>
  ) : (
    <Tooltip title={publishHelp}>
      <span>
        <Button variant="contained" disableElevation onClick={askPublish} disabled={busy} data-testid="studio-publish" sx={{ px: 2.25, whiteSpace: 'nowrap' }}>
          {publishLabel}
        </Button>
      </span>
    </Tooltip>
  );

  // A message for the assistant from another part of the study; on a phone the AI tab opens to show it.
  const askAi = aiChat ? (text) => { setAssistantAsk({ id: Date.now(), text }); if (!wide) setTab('ai'); } : null;
  const draftAi = aiChat ? (text) => { setAssistantDraft({ id: Date.now(), text }); if (!wide) setTab('ai'); } : null;
  // "Point it out to the AI": the clicked thing becomes a label over the message box, where the researcher
  // says what to do with it.
  const pointAi = aiChat && kind === 'page' ? (target) => {
    setPointed((list) => addPointed(list, target));
    if (!wide) setTab('ai');
    // The message box may only just be on screen (narrow screens switch to the AI tab first).
    [60, 400].forEach((ms) => window.setTimeout(() => {
      const box = document.querySelector('[data-testid="studio-assistant"] textarea');
      if (box && document.activeElement !== box) box.focus();
    }, ms));
  } : null;
  const reloadStudy = async () => {
    const next = await refresh();
    if (next) savedRef.current(next);
  };
  reloadRef.current = () => queue(reloadStudy);
  // Open the image library; with `ask` its upload window opens too (for that folder).
  const goUpload = (folder = '', ask = true) => {
    setTab('media');
    if (ask) setUploadAsk({ id: Date.now(), folder });
  };
  const shareUrl = () => {
    const origin = window.location.origin;
    return localMode ? legacySurveyShareUrl(origin, project.id) : surveyShareUrl(origin, { id: project.id, publicSlug: project.publicSlug });
  };
  // Fill the study once through its link, in a new tab. While the library is empty this is a test fill.
  const tryFill = () => { window.open(shareUrl(), '_blank', 'noopener'); };
  const copyLink = async () => {
    const url = shareUrl();
    try {
      await navigator.clipboard.writeText(url);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 1500);
    } catch {
      toastError(L(`Copying failed. The link is: ${url}`, `复制失败。链接是：${url}`));
    }
  };

  // Publishing stopped because images are missing: the window offers the upload itself.
  const publishNeedsImages = (publishIssue?.problems || []).find((p) => ['folder-empty', 'slots-empty', 'media'].includes(p.code)) || null;

  // Several questions short of images are one thing to do: one line, not one per question.
  const publishProblemList = (() => {
    const all = publishIssue?.problems || [];
    const media = all.filter((p) => p.code === 'media');
    if (media.length < 2) return all;
    return [...all.filter((p) => p.code !== 'media'), { code: 'media-many', count: media.length, question: media[0].question }];
  })();

  const countLabel = (n) => (Number.isFinite(n) ? (
    <Box component="span" sx={{ ml: 0.75, px: 0.75, minWidth: 20, borderRadius: '10px', fontSize: 12, fontWeight: 700, lineHeight: '20px', bgcolor: 'action.selected', color: 'text.secondary', display: 'inline-block', textAlign: 'center' }}>
      {n}
    </Box>
  ) : null);

  const tabs = (
    <Tabs
      value={tab}
      onChange={(_, value) => setTab(value)}
      variant="scrollable"
      scrollButtons={false}
      aria-label={L('Study sections', '研究的几个部分')}
      sx={{
        minHeight: 44,
        '& .MuiTab-root': { minHeight: 44, textTransform: 'none', fontWeight: 600, fontSize: 15, px: { xs: 1.25, sm: 2 }, minWidth: 0 },
        '& .MuiTabs-indicator': { height: 3, borderRadius: '3px 3px 0 0' },
      }}
    >
      {!wide && aiChat && <Tab value="ai" label={L('AI', 'AI')} icon={<AutoAwesome sx={{ fontSize: 18 }} />} iconPosition="start" data-testid="studio-tab-ai" />}
      <Tab value="survey" label={L('Survey', '问卷')} data-testid="studio-tab-survey" />
      <Tab value="media" label={<span>{L('Images', '图片库')}{countLabel(libraryCount)}</span>} data-testid="studio-tab-media" />
      <Tab value="results" label={<span>{L('Results', '结果')}{countLabel(counts.count)}</span>} data-testid="studio-tab-results" />
    </Tabs>
  );

  const sizeToggle = (
    <ToggleButtonGroup
      size="small"
      exclusive
      value={viewport}
      onChange={(_, value) => value && setViewport(value)}
      aria-label={L('Preview size', '预览尺寸')}
    >
      <Tooltip title={L('Computer', '电脑')}>
        <ToggleButton value="desktop" aria-label={L('Computer', '电脑')} sx={{ px: 1, py: 0.5 }}>
          <DesktopWindowsOutlined sx={{ fontSize: 16 }} />
        </ToggleButton>
      </Tooltip>
      <Tooltip title={L('Phone', '手机')}>
        <ToggleButton value="mobile" aria-label={L('Phone', '手机')} sx={{ px: 1, py: 0.5 }}>
          <PhoneIphone sx={{ fontSize: 16 }} />
        </ToggleButton>
      </Tooltip>
    </ToggleButtonGroup>
  );
  const previewPane = (
    <StudioCard data-testid="studio-preview" sx={{ p: { xs: 1.5, sm: 2 } }}>
      {kind === 'empty' ? (
        <Box sx={{ p: { xs: 0.5, sm: 1 } }}>
          {aiChat && modelAccount && (
            <Alert severity="warning" sx={{ mb: 2 }} data-testid="studio-empty-model-account">
              {modelAccount.shared
                ? L(
                  'The AI has not written the first version yet: the free platform model is not available right now (see the AI panel). Nothing is wrong with the study itself. Send your request again later.',
                  'AI 还没写出第一版：平台免费模型暂时不可用（原因见 AI 对话框）。研究本身没有问题，稍后再发一次请求即可。',
                )
                : L(
                  'The AI has not written the first version yet: your own model account refused the request (see the AI panel). Nothing is wrong with the study itself. Fix the model, then send your request again.',
                  'AI 还没写出第一版：你自己的模型账户拒绝了请求（原因见 AI 对话框）。研究本身没有问题。换好模型或充值后，再发一次请求即可。',
                )}
            </Alert>
          )}
          {aiChat && !modelAccount && (
            <Alert icon={<AutoAwesome fontSize="inherit" />} severity="info" sx={{ mb: 2 }} data-testid="studio-empty-ask-ai">
              {wide
                ? L('Describe the study you want to the AI assistant on the left: it writes the first version here. Or use your own AI:', '在左边的 AI 助手里说说你想做的研究，它会把第一版写在这里。也可以用你自己的 AI：')
                : (
                  <>
                    {L('Describe the study you want in the ', '在 ')}
                    <Link component="button" type="button" onClick={() => setTab('ai')} sx={{ verticalAlign: 'baseline', fontSize: 'inherit' }}>{L('AI tab', 'AI 页')}</Link>
                    {L(': it writes the first version here. Or use your own AI:', ' 里说说你想做的研究，它会把第一版写在这里。也可以用你自己的 AI：')}
                  </>
                )}
            </Alert>
          )}
          <StudioImportFlow
            project={project}
            dense
            runImport={runImport}
            onImported={(result) => toastSuccess(importedText(result, false, L))}
          />
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            {L('Or build it question by question: ', '也可以一题一题地搭：')}
            <Link component="button" type="button" onClick={() => openClassic('builder')} sx={{ verticalAlign: 'baseline' }}>
              {L('open the classic editor', '打开经典编辑器')}
            </Link>
          </Typography>
        </Box>
      ) : (
        <>
          {kind !== 'page' && (
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center', mb: 1.25 }}>
              <Button variant="outlined" size="small" startIcon={<ViewListOutlined />} onClick={() => openClassic('builder')}>
                {L('Edit in the classic editor', '在经典编辑器里编辑')}
              </Button>
              <Box sx={{ flex: 1 }} />
              {sizeToggle}
            </Box>
          )}
          {kind === 'page' && (
            <StudioWalkCheck project={project} config={config} onAskAi={askAi} />
          )}
          {kind !== 'page' && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.25 }}>
              {L('Try it yourself. A finished fill is kept as a test fill, not part of the results.', '自己填一遍试试。填完会存为试填，不计入结果。')}
            </Typography>
          )}
          <Box sx={{ minWidth: 0 }}>
            <SurveyPreview
              config={config}
              currentProject={project}
              interactive
              viewport={viewport}
              showMediaAssignment={false}
              hideSiteImportNotice
              saveFills
              onFillSaved={counts.reload}
              onPointSite={pointAi}
              onCommentSite={aiChat && kind === 'page' && !localMode ? setCommentAt : null}
              onSiteContents={aiChat && kind === 'page' && !localMode ? () => setSideAsk({ key: Date.now(), open: 'toggle' }) : null}
              siteContentsOpen={sideOpen}
              siteCommentCount={aiChat && kind === 'page' && !localMode ? comments.length : 0}
              siteMarks={aiChat && kind === 'page' && !localMode ? noteMarksList : null}
              onSiteWhere={onPreviewWhere}
              siteGoTo={previewGoTo}
              siteQuiet
              siteBarEnd={kind === 'page' ? (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, ml: 'auto' }} data-testid="studio-preview-tools">
                  <Tooltip title={L('Use another page', '换一个页面')}>
                    <span>
                      <IconButton size="small" aria-label={L('Use another page', '换一个页面')} onClick={() => setDialog('replace')} disabled={busy}>
                        <SwapHoriz fontSize="small" />
                      </IconButton>
                    </span>
                  </Tooltip>
                  <CopySpecButton
                    iconOnly
                    text={() => pageForAiText(buildSpSchemeText(), pageHtmlForAi(config.spSite))}
                    filename="sp-scheme-and-page.md"
                    label={L('Copy for your AI to edit', '复制给 AI 修改')}
                  />
                  {sizeToggle}
                </Box>
              ) : null}
            />
          </Box>
        </>
      )}
    </StudioCard>
  );

  const assistant = aiChat ? (
    <StudioAssistant
      key={project.id}
      project={project}
      config={config}
      defaultMode={kind === 'classic' ? 'agent' : 'spscheme'}
      onSaved={() => queue(reloadStudy)}
      onSaveConfig={(next, options) => write(() => ({ config: next }), options)}
      ask={assistantAsk}
      draft={assistantDraft}
      pointed={pointed}
      onPointedChange={setPointed}
      onModelAccount={setModelAccount}
      othersPresent={othersPresent}
      commentsApi={commentsApi}
      onCommentsChange={setComments}
      onNotesState={setNotesState}
      bare
      card={!wide}
    />
  ) : null;

  const tabBody = (
    <>
      <Box hidden={tab !== 'survey'} sx={{ minWidth: 0 }}>{previewPane}</Box>
      {tab === 'media' && (
        <StudioMediaTab
          project={project}
          config={config}
          busy={busy}
          queue={queue}
          applyWrite={applyWrite}
          onSaveConfig={saveConfigPatch}
          onAskAi={kind === 'page' ? askAi : null}
          onDraftAi={draftAi}
          onReload={reloadStudy}
          uploadAsk={uploadAsk}
          onUploadAskTaken={() => setUploadAsk(null)}
        />
      )}
      {tab === 'results' && (
        <StudioResultsTab
          project={project}
          config={config}
          liveConfig={release?.config || null}
          counts={counts}
          published={localMode || status.state !== 'draft'}
          onTryFill={linkShowsSamples ? tryFill : null}
          onProjectUpdated={(patch) => setProject((prev) => (prev ? { ...prev, ...patch } : prev))}
        />
      )}
    </>
  );

  const header = (
    <Box
      sx={{
        px: { xs: 2, sm: 3 },
        pt: { xs: 1.5, sm: 2 },
        bgcolor: 'background.paper',
        borderBottom: '1px solid',
        borderColor: 'divider',
      }}
    >
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 2, rowGap: 1 }}>
        <Box sx={{ flex: '1 1 240px', minWidth: 0 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <ProjectName name={project.name} disabled={busy} onRename={(name) => saveFields({ name })} />
            {!localMode && <StatusChip
              status={status}
              long
              size="small"
              onClick={project.releaseManaged && status.version > 0 && !busy ? () => setDialog('versions') : null}
              title={project.releaseManaged && status.version > 0 ? L('Versions', '历史版本') : ''}
            />}
          </Box>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }} data-testid="studio-meta">{meta}</Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
          {/* Who else has the study open, and (for its owner) the invite button: the classic editor's own. */}
          {!localMode && (
            <ProjectCollaboratorsBar
              projectId={project.id}
              ownerUserId={project.userId}
              accessRole={project.accessRole}
              currentUserId={auth?.user?.id}
              onOthersChange={(people) => setOthersPresent(people.length > 0)}
            />
          )}
          {aiChat && !localMode && (
            <StudioComments
              comments={comments}
              api={commentsApi}
              picked={commentAt}
              onPickedDone={() => setCommentAt(null)}
              onAskedAi={() => { if (!wide) setTab('ai'); }}
              where={kind === 'page' ? previewAt.where : null}
              screens={previewAt.screens}
              busy={notesState.busy}
              lastRound={notesState.lastRound}
              onGoTo={(place) => { setTab('survey'); setPreviewGoTo({ screenId: place.screenId, round: place.round ?? null, step: place.step ?? null, key: Date.now() }); }}
              side={sideColumn}
              host={sideHost}
              openAtStart={roomy && kind === 'page'}
              onOpenChange={setSideOpen}
              openAsk={sideAsk}
              ownButton={kind !== 'page'}
              onRetype={kind === 'page' ? async (original, replacement) => {
                const made = await retypePageText(projectId, original, replacement);
                if (made?.changed) queue(reloadStudy);
                return made;
              } : null}
            />
          )}
          <Tooltip title={L('Settings', '设置')}>
            <span>
              <IconButton onClick={() => setDialog('settings')} disabled={busy} aria-label={L('Settings', '设置')}>
                <SettingsOutlined />
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title={L('More', '更多')}>
            <IconButton onClick={(e) => setMenuAnchor(e.currentTarget)} aria-label={L('More', '更多')} data-testid="studio-more">
              <MoreHoriz />
            </IconButton>
          </Tooltip>
          {publishButton}
        </Box>
      </Box>
      <Box
        data-testid="studio-bar"
        sx={{ display: 'flex', alignItems: 'center', columnGap: 2, rowGap: 1, flexWrap: { xs: 'wrap', md: 'nowrap' }, mt: 1 }}
      >
        <Box sx={{ order: { xs: 2, md: 1 }, flex: { xs: '1 1 100%', md: '0 0 auto' }, minWidth: 0, mb: '-1px' }}>{tabs}</Box>
        <Box sx={{ order: { xs: 1, md: 2 }, flex: '1 1 auto', minWidth: 0, display: 'flex', justifyContent: 'flex-end', pb: { md: 0.5 } }}>
          <StudioLinkCard
            project={project}
            config={config}
            status={status}
            localMode={localMode}
            compact
            onSaveConfig={saveConfigPatch}
            onProjectPatched={(patch) => setProject((prev) => (prev ? { ...prev, ...patch } : prev))}
          />
        </Box>
      </Box>
    </Box>
  );

  const alerts = (
    <>
      {nextStep?.step === 'upload' && tab !== 'media' && (
        <OneLineAlert
          severity="warning"
          data-testid="studio-next-step"
          data-step="upload"
          sx={{ mb: 2, alignItems: 'center' }}
          action={(
            <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 1 }}>
              <Button color="inherit" size="small" variant="outlined" onClick={() => goUpload(nextStep.folder, !nextStep.template)} disabled={busy} data-testid="studio-next-step-button" sx={{ whiteSpace: 'nowrap' }}>
                {nextStep.template ? L('Open the image library', '去图片库') : L('Upload images', '上传图片')}
              </Button>
              {linkShowsSamples && tab !== 'results' && (
                <Button color="inherit" size="small" onClick={tryFill} data-testid="studio-next-step-try" sx={{ whiteSpace: 'nowrap' }}>
                  {L('Try it first', '先试填一份')}
                </Button>
              )}
            </Box>
          )}
        >
          <strong>{L('Next: upload your images. ', '下一步：上传你的图片。')}</strong>
          {nextStep.need > 0 && L(`One participant sees ${nextStep.need} different images in one question. `, `一位参与者在一道题里要看 ${nextStep.need} 张不同的图片。`)}
          {nextStep.need === 0 && nextStep.folder && L(`The page takes them from the folder ${nextStep.folder}. `, `页面从 ${nextStep.folder} 文件夹取图。`)}
          {nextStep.template && L("You can also take the template's images there in one click. ", '也可以在图片库里一键用模板自带的图片。')}
          {/* The Results tab says the same about a first fill itself. */}
          {nextStep.libraryEmpty && tab !== 'results' && (linkShowsSamples
            ? L(
              'No images at hand? Fill it once yourself first: the link now shows the platform\'s sample images, and the Results tab then shows what the analysis looks like. That fill is a test fill, not counted in the results.',
              '手头还没有图片？可以先自己试填一份：链接里现在是平台的示例图片，填完到“结果”页就能看到分析的样子。这一份只算试填，不计入正式结果。',
            )
            : L(
              'Until then the preview shows the platform\'s sample images.',
              '在这之前，预览里是平台的示例图片。',
            ))}
        </OneLineAlert>
      )}
      {nextStep?.step === 'publish' && (
        <OneLineAlert
          severity="info"
          data-testid="studio-next-step"
          data-step="publish"
          sx={{ mb: 2, alignItems: 'center' }}
          action={(
            <Button color="inherit" size="small" variant="outlined" onClick={askPublish} disabled={busy} data-testid="studio-next-step-button" sx={{ whiteSpace: 'nowrap' }}>
              {L('Publish', '发布')}
            </Button>
          )}
        >
          <strong>{L('Next: publish, then send the link to participants. ', '下一步：发布，然后把链接发给参与者。')}</strong>
          {L('Once published, participants get that version; later changes take effect when you publish again.', '发布后参与者看到的就是这个版本，之后的修改要再发布才生效。')}
        </OneLineAlert>
      )}
      {nextStep?.step === 'share' && (
        <OneLineAlert
          severity="info"
          data-testid="studio-next-step"
          data-step="share"
          sx={{ mb: 2, alignItems: 'center' }}
          action={(
            <Button color="inherit" size="small" variant="outlined" onClick={copyLink} data-testid="studio-next-step-button" sx={{ whiteSpace: 'nowrap' }}>
              {linkCopied ? L('Copied', '已复制') : L('Copy the link', '复制链接')}
            </Button>
          )}
        >
          <strong>{L('Next: send the link to participants. ', '下一步：把链接发给参与者。')}</strong>
          {L('Their answers show up on the Results tab as they come in.', '有人提交后，回答会出现在“结果”页。')}
        </OneLineAlert>
      )}
      {linkShowsSamples && tab === 'media' && (
        <OneLineAlert severity="warning" data-testid="studio-link-no-images" sx={{ mb: 2 }}>
          {L(
            'The image library is empty: the link now shows the platform\'s sample images, and a fill is kept only as a test fill, not counted in the results. Fills count as responses once you have uploaded your images.',
            '图片库还是空的：现在打开链接看到的是平台示例图片，这时填的只算试填，不计入结果。上传自己的图片后，填的才算正式回答。',
          )}
        </OneLineAlert>
      )}
      {classicUnsaved && (
        <OneLineAlert severity="warning" data-testid="studio-classic-unsaved" sx={{ mb: 2 }}>
          {L('The classic editor still has changes that are not saved. ', '经典编辑器里还有未保存的修改，')}
          <Link component="button" type="button" onClick={() => openClassic()} sx={{ verticalAlign: 'baseline' }}>
            {L('Open the classic editor', '打开经典编辑器')}
          </Link>
          {L(' to save or drop them.', '保存或放弃。')}
        </OneLineAlert>
      )}
    </>
  );

  const content = (
    <Box sx={{ p: { xs: 2, sm: 3 }, minWidth: 0 }}>
      {alerts}
      {/* On narrow screens the assistant stays mounted behind the other tabs: it also keeps the comments. */}
      {!wide && assistant ? <Box hidden={tab !== 'ai'}>{assistant}</Box> : null}
      {wide || tab !== 'ai' || !assistant ? tabBody : null}
    </Box>
  );

  // Wide screens: the assistant on the left for the whole height, the study on the right.
  // Narrower screens: one column, the assistant is the first tab.
  const layoutBody = wide && aiChat ? (
    <Box sx={{ display: 'grid', gridTemplateColumns: `${AI_PANEL_WIDTH}px minmax(0, 1fr)${sideColumn && sideOpen ? ` ${SIDE_COLUMN_WIDTH}px` : ''}`, minHeight: '100%' }}>
      <Box
        component="aside"
        aria-label={L('AI assistant', 'AI 助手')}
        sx={{ borderRight: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', position: 'sticky', top: HEADER_HEIGHT, height: `calc(100vh - ${HEADER_HEIGHT}px)`, display: 'flex', flexDirection: 'column', minHeight: 0 }}
      >
        {assistant}
      </Box>
      <Box sx={{ minWidth: 0 }}>{header}{content}</Box>
      {/* The contents and comments, as a column of their own beside the survey (StudioComments draws into it). */}
      {sideColumn && (
        <Box
          component="aside"
          ref={setSideHost}
          aria-label={L('Contents and comments', '目录和评论')}
          data-testid="studio-side-column"
          sx={{ display: sideOpen ? 'block' : 'none', borderLeft: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', position: 'sticky', top: HEADER_HEIGHT, height: `calc(100vh - ${HEADER_HEIGHT}px)`, minWidth: 0, overflow: 'hidden' }}
        />
      )}
    </Box>
  ) : (<>{header}{content}</>);

  return (
    <Box data-testid="studio-project" sx={{ minHeight: '100%', display: 'flex', flexDirection: 'column' }}>
      {layoutBody}

      <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={() => setMenuAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        {!localMode && project.releaseManaged && status.version > 0 && (
          <MenuItem onClick={() => { setMenuAnchor(null); setDialog('versions'); }} disabled={busy} data-testid="studio-versions-button">
            <ListItemIcon><History fontSize="small" /></ListItemIcon>
            {L('Versions', '历史版本')}
          </MenuItem>
        )}
        {kind !== 'empty' && (
          <MenuItem onClick={() => { setMenuAnchor(null); setDialog('ethics'); }} data-testid="studio-ethics">
            <ListItemIcon><GavelOutlined fontSize="small" /></ListItemIcon>
            {L('Ethics application documents', '伦理审批材料')}
          </MenuItem>
        )}
        <MenuItem onClick={() => { setMenuAnchor(null); openClassic(); }}>
          <ListItemIcon><ViewListOutlined fontSize="small" /></ListItemIcon>
          {L('Open in the classic editor', '在经典编辑器中打开')}
        </MenuItem>
      </Menu>

      <EthicsPackDialog
        open={dialog === 'ethics'}
        onClose={() => setDialog('')}
        project={project}
        config={config}
        onSaveApproval={(value) => saveConfigPatch({ ethics: value }, { quiet: true })}
      />

      <StudioSettingsDialog
        open={dialog === 'settings'}
        project={project}
        config={config}
        onClose={() => setDialog('')}
        onSaveProject={(fields) => saveFields(fields, { quiet: true })}
        onSaveConfig={(patch) => saveConfigPatch(patch, { quiet: true })}
        onDelete={remove}
      />

      <StudioVersionsDialog
        open={dialog === 'versions'}
        projectId={project.id}
        liveVersion={status.version}
        hasChanges={status.state === 'pending'}
        onClose={() => setDialog('')}
        onRestore={restoreVersion}
      />

      <Dialog open={dialog === 'replace'} onClose={() => { if (!busy) setDialog(''); }} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{L('Use another page', '换一个页面')}</DialogTitle>
        <DialogContent>
          {dialog === 'replace' && (
            <StudioImportFlow
              project={project}
              dense
              runImport={runImport}
              onImported={(result) => {
                setDialog('');
                toastSuccess(importedText(result, true, L));
              }}
            />
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDialog('')} color="inherit" disabled={busy}>{L('Close', '关闭')}</Button>
        </DialogActions>
      </Dialog>

      <ConfirmDialog
        open={Boolean(publishAsk)}
        title={publishAsk === 'running'
          ? L('The page is still being checked', '页面还在自动检查')
          : publishAsk === 'unmet'
            ? L('Some questions were never recorded in the walk-through', '有几道题在自动试走中没有被记录')
            : L('The walk-through did not reach the end', '自动试走没有走到提交')}
        message={(
          <span data-testid="studio-publish-ask">
            {publishAsk === 'running'
              ? L('The platform is walking through the page to see whether a participant can reach the end. It usually takes about a minute; you can wait for the result and publish then.', '平台正在把页面走一遍，检查参与者能不能走到提交，一般一分钟左右就有结果。可以等它结束再发布。')
              : publishAsk === 'unmet'
                ? L('The platform walked through the page to the end, but some declared questions were never recorded on the way and the page showed a sign of trouble (a script error, or no image on screen); the note above the page on the Survey tab names them. The page probably skips that part, and participants would not answer it. If you have clicked through it yourself and that part is there, you can publish.', '平台自动把页面走到了提交，但有几道声明了的题一路上都没有被记录，而且页面有出错的迹象（脚本错误，或者没有图片出现），是哪几道见“问卷”页上方的提示。页面很可能跳过了那一部分，参与者不会答到。如果你自己点过一遍、那一部分是在的，可以直接发布。')
              : publishAsk === 'unsure'
                ? L('The automatic walk-through could not get past one screen; the note above the page on the Survey tab names it. It may simply not manage that screen. If you have not clicked through the page to the end yourself, do that first.', '自动试走没走过其中一屏，是哪一屏见“问卷”页上方的提示。可能只是它不会操作那一屏。如果你还没有自己从头点到提交，请先点一遍。')
              : publishAsk === 'long'
                ? L('The platform pressed through the page many times and had not reached the end. The study may simply be long, or the page may be going round at one place. If you have not clicked through it to the end yourself, do that first.', '平台自动把页面点了很多步，还没有走到提交。可能是问卷本来就长，也可能是页面在某个地方打转。如果你还没有自己点到过提交，建议先点一遍。')
              : L('The platform walked through the page and could not reach the end; the note above the page on the Survey tab says where it stopped. If you publish now, participants may get stuck there.', '平台自动把页面走了一遍，没能走到提交；停在哪里见“问卷”页上方的提示。现在发布，参与者可能会卡在那里。')}
          </span>
        )}
        confirmLabel={L('Publish anyway', '仍然发布')}
        cancelLabel={publishAsk === 'running' ? L('Wait for the check', '等检查结束') : L('Not now', '先不发布')}
        confirmColor="warning"
        onConfirm={() => { setPublishAsk(''); publish(); }}
        onCancel={() => setPublishAsk('')}
      />

      <Dialog open={Boolean(publishIssue)} onClose={() => setPublishIssue(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{L('Not ready to publish yet', '还不能发布')}</DialogTitle>
        <DialogContent data-testid="studio-publish-problems">
          {publishIssue?.error && <Alert severity="error">{publishIssue.error}</Alert>}
          {publishIssue?.problems?.length > 0 && (
            <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
              {publishProblemList.map((problem, i) => (
                <Typography component="li" variant="body2" key={`${problem.code}-${i}`} sx={{ mb: 0.5, overflowWrap: 'anywhere' }}>
                  {problemText(problem, L)}
                </Typography>
              ))}
            </Box>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          {publishNeedsImages ? (
            <>
              <Button onClick={() => setPublishIssue(null)}>{L('Not now', '先不传')}</Button>
              <Button
                variant="contained"
                disableElevation
                data-testid="studio-publish-upload"
                onClick={() => { const folder = publishNeedsImages.folder || ''; setPublishIssue(null); goUpload(folder); }}
              >
                {L('Upload images', '上传图片')}
              </Button>
            </>
          ) : (
            <Button onClick={() => setPublishIssue(null)} variant="contained">{L('OK', '知道了')}</Button>
          )}
        </DialogActions>
      </Dialog>
    </Box>
  );
}
