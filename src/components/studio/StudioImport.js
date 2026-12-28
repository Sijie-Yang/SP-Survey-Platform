import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Checkbox,
  Collapse,
  FormControlLabel,
  IconButton,
  LinearProgress,
  Link,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { AddPhotoAlternateOutlined, AutoAwesome, Check, ContentCopy, ExpandMore, FileUploadOutlined } from '@mui/icons-material';
import { useOptionalAuth } from '../../contexts/AuthContext';
import { SP_SCHEME_VERSION, buildSpSchemeText } from '../../lib/spScheme';
import { spSchemeProblems, spSchemeProblemsText, summarizeSpSchemeImport } from '../../lib/spSchemeImport';
import { createStudioProject, isStudioLocalMode } from '../../lib/studioData';
import { MEDIA_ACCEPT } from '../../lib/mediaUtils';
import { pickUploadMedia } from '../../lib/mediaUploadBatch';
import { uploadIntoNewStudy } from '../../lib/studioUpload';
import { copyOrDownload, useL } from './studioUi';
import { pageForAiText, pageHtmlForAi } from '../../lib/studioProject';
import useStudioImport from './useStudioImport';
import { StudioFirstRun, handOverFirstRun, useStillShown } from './StudioAssistant';
import { useRegion } from '../../contexts/RegionContext';

const ACCEPT = '.html,.htm,.zip,text/html,application/zip';

/**
 * Copy SP-Scheme for an AI; download it when the clipboard is unavailable.
 * `text` (a string, or a function building it on click) replaces the plain spec.
 */
export function CopySpecButton({ text = null, label, filename = `sp-scheme-${SP_SCHEME_VERSION}.md`, variant = 'outlined', size = 'medium', sx = {}, iconOnly = false }) {
  const L = useL();
  const [done, setDone] = useState('');
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    const value = typeof text === 'function' ? text() : text;
    const result = await copyOrDownload(value ?? buildSpSchemeText(), filename);
    setDone(result);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setDone(''), 3000);
  };
  const shown = done === 'copied' ? L('Copied', '已复制') : done === 'downloaded' ? L('Downloaded as a file', '已下载为文件') : label;
  if (iconOnly) {
    return (
      <Tooltip title={shown}>
        <IconButton size="small" aria-label={label} onClick={copy} sx={sx}>
          {done ? <Check fontSize="small" color="success" /> : <ContentCopy fontSize="small" />}
        </IconButton>
      </Tooltip>
    );
  }
  return (
    <Button variant={variant} size={size} startIcon={done ? <Check /> : <ContentCopy />} onClick={copy} sx={sx}>
      {done === 'copied' ? L('Copied', '已复制') : done === 'downloaded' ? L('Downloaded as a file', '已下载为文件') : label}
    </Button>
  );
}

/** Dashed area to drop the page (or click to choose it). */
export function StudioDropZone({ onFiles, disabled = false, dense = false, dragging = false }) {
  const L = useL();
  const inputRef = useRef(null);
  const open = () => { if (!disabled) inputRef.current?.click(); };
  return (
    <Box
      role="button"
      tabIndex={0}
      aria-label={L('Choose the page your AI built', '选择 AI 做好的问卷文件')}
      onClick={open}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } }}
      sx={{
        border: '2px dashed',
        borderColor: dragging ? 'primary.main' : 'primary.light',
        borderRadius: '14px',
        bgcolor: (theme) => (dragging ? alpha(theme.palette.primary.main, 0.1) : theme.palette.mode === 'dark' ? theme.palette.action.hover : '#f7fafe'),
        px: 2,
        py: dense ? 2 : { xs: 2.5, sm: 3 },
        textAlign: 'center',
        cursor: disabled ? 'default' : 'pointer',
        transition: 'border-color .15s, background-color .15s',
        '&:hover, &:focus-visible': disabled ? {} : { borderColor: 'primary.main', bgcolor: 'action.hover', outline: 'none' },
      }}
    >
      <FileUploadOutlined color="primary" sx={{ fontSize: dense ? 26 : 30, mb: 0.25 }} />
      <Typography sx={{ fontWeight: 700, fontSize: dense ? 16 : 17, lineHeight: 1.4, mb: 0.5 }}>
        {dragging
          ? L('Release to upload', '松手即可上传')
          : L('Drop your SP-Scheme survey here', '把符合 SP-Scheme 的问卷拖到这里')}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {L('One .html or .zip (images can be inside), or click to choose', '一个 .html 或 .zip，可带图片；也可以点击选择文件')}
      </Typography>
      <Typography
        data-testid="studio-drop-scheme-note"
        sx={{ fontSize: 13, lineHeight: 1.5, fontWeight: 600, color: 'warning.dark', mt: 0.5 }}
      >
        {L(
          'Pages that do not follow SP-Scheme still upload, but answers are only recorded as they are, with no analysis',
          '不符合 SP-Scheme 的也能上传，但只原样记录作答，不做分析',
        )}
      </Typography>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        data-testid="studio-file"
        onChange={(e) => {
          onFiles(e.target.files);
          e.target.value = '';
        }}
      />
    </Box>
  );
}

/** A short study name from the first line of the description. */
export function studyNameFromPrompt(text, fallback) {
  const first = String(text || '').split('\n').map((line) => line.trim()).find(Boolean) || '';
  if (!first) return fallback;
  return first.length > 40 ? `${first.slice(0, 40)}…` : first;
}

/** What the AI is told when the researcher chose their images before the first version. */
export function uploadedFirstNote(count, L) {
  return L(
    `I have uploaded ${count} file(s) to the image library. Design the page for these files and their names as they are.`,
    `我已经把 ${count} 个文件上传到图片库。请按这些图片和它们现有的文件名来设计页面。`,
  );
}

/**
 * The new-study box: describe the study (or paste an existing survey) and,
 * when you have them, choose your images; the built-in Assistant (SP-Scheme
 * mode) writes the first version here for the images it finds in the library,
 * then the study opens with the same conversation. Without images the AI
 * writes the page first and says what to upload.
 */
export function StudioAiWriter({ dense = false, onStarted = () => {}, initialText = '', autoStart = false }) {
  const L = useL();
  const auth = useOptionalAuth();
  const inputRef = useRef(null);
  const [text, setText] = useState(initialText || '');
  const [files, setFiles] = useState([]);
  const [skipped, setSkipped] = useState(0);
  const [starting, setStarting] = useState(false);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [created, setCreated] = useState(null);
  const userId = auth?.user?.id || null;
  const { language } = useRegion();
  const shown = useStillShown();
  const canUpload = Boolean(userId) && !isStudioLocalMode();
  const choose = (list) => {
    const picked = pickUploadMedia(list);
    setFiles(picked.files);
    setSkipped(picked.skipped);
  };
  const start = async () => {
    const request = text.trim();
    if (!request || starting) return;
    setStarting(true);
    setError('');
    const result = await createStudioProject(studyNameFromPrompt(request, L('New study', '新研究')));
    if (!result?.success) {
      setStarting(false);
      setError(L(`The study could not be created: ${result?.error}`, `没能新建研究：${result?.error}`));
      return;
    }
    let project = result.project;
    let uploadedCount = 0;
    let failed = 0;
    if (canUpload && files.length) {
      setProgress(0);
      try {
        const done = await uploadIntoNewStudy({
          projectId: project.id,
          userId,
          files,
          onProgress: ({ processed }) => setProgress(processed),
        });
        uploadedCount = done.saveError ? 0 : done.uploaded.length;
        failed = files.length - uploadedCount;
        if (done.project) project = done.project;
      } catch {
        failed = files.length;
      }
      setProgress(null);
    }
    // The study exists either way: the AI writes for what reached the library, the rest can be uploaded again there.
    const firstRequest = uploadedCount ? `${request}\n\n${uploadedFirstNote(uploadedCount, L)}` : request;
    if (!shown.current) {
      // The researcher went elsewhere while the images were uploading: the AI still starts.
      handOverFirstRun({ project, request: firstRequest, language });
      return;
    }
    setStarting(false);
    setCreated({ project, request: firstRequest, failed });
  };
  // Described on the homepage before signing in: write it straight away, once.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoStart || autoStarted.current || !text.trim()) return;
    autoStarted.current = true;
    start();
  });
  if (created) {
    return (
      <>
        {created.failed > 0 && (
          <Alert severity="warning" sx={{ mb: 1 }} data-testid="studio-ai-writer-upload-failed">
            {L(
              `${created.failed} file(s) could not be uploaded. When the study opens, upload them again in the image library.`,
              `有 ${created.failed} 个文件没有传上去。研究打开后可以在图片库里重新上传。`,
            )}
          </Alert>
        )}
        <StudioFirstRun
          project={created.project}
          request={created.request}
          onDone={() => onStarted({ projectId: created.project.id, created: true })}
        />
      </>
    );
  }
  return (
    <Box data-testid="studio-ai-writer" sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      <TextField
        multiline
        minRows={dense ? 2 : 3}
        maxRows={10}
        fullWidth
        value={text}
        disabled={starting}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) start(); }}
        inputProps={{ 'aria-label': L('Describe your study', '描述你的研究'), maxLength: 20000 }}
        placeholder={L(
          'Describe your study, for example: participants compare two street photos and pick the one that looks safer for cycling, 20 pairs, then a few questions about themselves. You can also paste an existing survey.',
          '描述你的研究，例如：参与者两两比较街景照片，选出哪条看起来骑车更安全，做 20 组，最后问几道个人信息。也可以直接贴上已有问卷的题目。',
        )}
      />
      {canUpload && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }} data-testid="studio-ai-writer-images">
          <input
            ref={inputRef}
            type="file"
            multiple
            hidden
            accept={MEDIA_ACCEPT}
            data-testid="studio-ai-writer-files"
            onChange={(e) => {
              choose(e.target.files);
              e.target.value = '';
            }}
          />
          <Button size="small" variant="outlined" startIcon={<AddPhotoAlternateOutlined />} onClick={() => inputRef.current?.click()} disabled={starting}>
            {files.length ? L('Choose other images', '重新选择图片') : L('Add my images (optional)', '添加我的图片（可选）')}
          </Button>
          <Typography variant="caption" color="text.secondary" sx={{ flex: 1, minWidth: 200 }}>
            {files.length
              ? L(
                `${files.length} file(s) chosen: the AI designs the page for these images and their file names.${skipped ? ` ${skipped} file(s) are not images, video or audio and were left out.` : ''}`,
                `已选 ${files.length} 个文件：AI 会按这些图片和它们的文件名来设计页面。${skipped ? `有 ${skipped} 个文件不是图片、视频或音频，已跳过。` : ''}`,
              )
              : L(
                'Have your images ready? Add them now and the AI designs for them. No images yet is fine too: the AI makes the page first and tells you what to upload.',
                '图片已经准备好了？现在加进来，AI 会按你的图片来设计。还没有图片也可以：AI 先把页面做出来，再告诉你要上传什么。',
              )}
          </Typography>
        </Box>
      )}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <Button variant="contained" startIcon={<AutoAwesome />} onClick={start} disabled={starting || !text.trim()}>
          {progress !== null
            ? L(`Uploading ${progress}/${files.length}…`, `正在上传 ${progress}/${files.length}…`)
            : starting ? L('Creating…', '正在新建…') : L('Make it with AI', '让 AI 生成')}
        </Button>
        <Typography variant="caption" color="text.secondary">
          {L('The AI writes a first version here; then the study opens and you can keep chatting to change it.', 'AI 先在这里写出第一版，然后打开研究，可以继续对话修改。')}
        </Typography>
      </Box>
      {error && <Alert severity="error">{error}</Alert>}
    </Box>
  );
}

function IssueList({ items, max = 8 }) {
  return (
    <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
      {items.slice(0, max).map((item, i) => (
        <Typography component="li" variant="body2" key={`${item.path}-${i}`} sx={{ overflowWrap: 'anywhere' }}>
          {item.message}
        </Typography>
      ))}
      {items.length > max ? <Typography component="li" variant="body2" color="text.secondary">+ {items.length - max}</Typography> : null}
    </Box>
  );
}

function hostWhy(host, L) {
  if (host.source) return L("the page's own site (images, data)", '页面原来的网站（图片、数据）');
  const kinds = host.kinds || [];
  const parts = [];
  if (kinds.includes('script')) parts.push(L('loads code', '加载代码'));
  if (kinds.includes('style')) parts.push(L('loads styles', '加载样式'));
  if (kinds.includes('request')) parts.push(L('reads or sends data', '读取或发送数据'));
  return parts.join(L(', ', '、'));
}

function verdict(summary, L) {
  if (!summary.ok) {
    return {
      severity: 'error',
      text: L('This file cannot be imported yet. Send the problems below to your AI, then drop the fixed file here.', '这个文件现在导入不了。把下面的问题发给 AI 修改，再把改好的文件拖进来。'),
    };
  }
  if (summary.asIs) {
    return {
      severity: 'warning',
      text: L('Not fully SP-Scheme, so it is imported as it is: the platform only records what participants do and analyses nothing.', '不完全符合 SP-Scheme，会原样导入：平台只记录参与者的作答，不做分析。'),
    };
  }
  const n = summary.questionCount;
  if (summary.matchLevel === 'full') {
    return { severity: 'success', text: L(`Matches SP-Scheme: the platform records and analyses ${n} question(s).`, `符合 SP-Scheme：平台会记录并分析 ${n} 道题。`) };
  }
  if (summary.matchLevel === 'partial') {
    return {
      severity: 'success',
      text: L(
        `Matches SP-Scheme: ${summary.nativeCount} question(s) are recorded and analysed; ${summary.customCount} more are recorded but not analysed.`,
        `符合 SP-Scheme：${summary.nativeCount} 道题会记录并分析；另外 ${summary.customCount} 道题只记录，不分析。`,
      ),
    };
  }
  if (summary.matchLevel === 'custom') {
    return {
      severity: 'info',
      text: L(`Matches SP-Scheme: all ${n} question(s) are recorded the way the page sends them, and not analysed.`, `符合 SP-Scheme：全部 ${n} 道题按页面自己的格式记录，平台不做分析。`),
    };
  }
  return {
    severity: 'info',
    text: L('The page declares no questions: the platform records what it saves and sends, as it is, and analyses nothing.', '页面没有声明题目：平台原样记录页面保存和发出的数据，不做分析。'),
  };
}

function importErrorText(error, L) {
  if (!error) return '';
  const detail = error.message || String(error);
  switch (error.code) {
    case 'media': {
      const first = error.failures?.[0];
      const count = error.failures?.length || 1;
      return L(
        `${count} image(s) could not be uploaded (for example ${first?.name}: ${first?.error}). Nothing was imported. Try again.`,
        `${count} 张图片上传失败（例如 ${first?.name}：${first?.error}）。什么都没有导入，请再试一次。`,
      );
    }
    case 'save':
      return L(`Saving failed: ${detail}. Nothing was imported. Try again.`, `保存失败：${detail}。什么都没有导入，请再试一次。`);
    case 'create':
      return L(`The study could not be created: ${detail}`, `没能新建研究：${detail}`);
    case 'signin':
      return L('Sign in first to import a page with images.', '请先登录，再导入带图片的页面。');
    case 'missing':
      return L('This study was not found.', '找不到这个研究。');
    default:
      return L(`Import failed: ${detail}`, `导入失败：${detail}`);
  }
}

/** What the dropped file becomes, in plain words, with 导入 / 取消. */
export function StudioImportResult({ importer, replacing = false, onImport, onCancel }) {
  const L = useL();
  const { prepared, report, allowed, readError, importError, importing, progress } = importer;
  const summary = useMemo(
    () => (prepared && report ? summarizeSpSchemeImport({ ...prepared, report, allowed }) : null),
    [prepared, report, allowed],
  );
  // The list of sites appears only when the page reaches a site that is not allowed by default.
  const showHosts = Boolean(prepared?.hosts?.some((h) => !prepared.allowed.includes(h.host)));
  const problems = summary?.problems || [];
  const fixText = () => buildSpSchemeText() + spSchemeProblemsText(spSchemeProblems(report, prepared.upload));

  if (readError) {
    return (
      <Box data-testid="studio-import-result">
        <Alert severity="error" sx={{ mb: 2 }}>
          {L(`This file could not be read: ${readError} Drop the .html or .zip your AI gave you.`, `读不出这个文件：${readError} 请拖入 AI 给你的 .html 或 .zip。`)}
        </Alert>
        <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button onClick={onCancel} color="inherit">{L('Back', '返回')}</Button>
        </Box>
      </Box>
    );
  }
  if (!summary) return null;
  const { severity, text } = verdict(summary, L);
  const folders = summary.media.folders;

  return (
    <Box data-testid="studio-import-result" sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <Alert severity={severity} data-testid="studio-import-verdict">
        {summary.title ? <Typography sx={{ fontWeight: 700, mb: 0.25, overflowWrap: 'anywhere' }}>{summary.title}</Typography> : null}
        {text}
      </Alert>

      {problems.length > 0 && (
        <Box data-testid="studio-import-problems">
          <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
            {summary.ok ? L('What your AI can fix so the platform can analyse it', '让 AI 修改下面这些，平台就能分析') : L('Problems to fix', '需要修改的问题')}
          </Typography>
          <IssueList items={problems} />
          <CopySpecButton
            text={fixText}
            size="small"
            label={L('Copy the instructions and these problems for your AI', '复制说明和这些问题给 AI 修改')}
            sx={{ mt: 1 }}
          />
        </Box>
      )}

      {summary.media.files > 0 && (
        <Typography variant="body2" color="text.secondary">
          {L(
            `${summary.media.files} image(s) in the file go into the image library: ${folders.map((f) => `${f.full} (${f.count})`).join(', ')}.`,
            `文件里的 ${summary.media.files} 张图片会放进图片库：${folders.map((f) => `${f.full}（${f.count}）`).join('、')}。`,
          )}
        </Typography>
      )}

      {showHosts && (
        <Box data-testid="studio-import-hosts">
          <Typography variant="subtitle2">{L('Other sites this page uses', '这个页面还会连接的网站')}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
            {L('Only ticked sites can be reached by the page. If unsure, keep the defaults.', '勾选的网站页面才能连接。不确定就保持默认。')}
          </Typography>
          {summary.hosts.map((h) => (
            <FormControlLabel
              key={h.host}
              sx={{ display: 'flex', mr: 0 }}
              control={<Checkbox size="small" checked={h.allowed} onChange={() => importer.toggleHost(h.host)} disabled={importing} />}
              label={<Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{h.host} <Typography component="span" variant="caption" color="text.secondary">· {hostWhy(h, L)}</Typography></Typography>}
            />
          ))}
        </Box>
      )}

      {replacing && summary.ok && (
        <Alert severity="info">
          {L('Importing replaces the current survey page. Responses already collected are kept.', '导入会替换现在的问卷页面。已经收集的回答不受影响。')}
        </Alert>
      )}

      {importing && (
        <Box>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
            {progress?.total
              ? L(`Uploading images ${progress.done}/${progress.total}…`, `正在上传图片 ${progress.done}/${progress.total}…`)
              : L('Importing…', '正在导入…')}
          </Typography>
          <LinearProgress
            variant={progress?.total ? 'determinate' : 'indeterminate'}
            value={progress?.total ? (100 * progress.done) / progress.total : undefined}
          />
        </Box>
      )}

      {importError && <Alert severity="error">{importErrorText(importError, L)}</Alert>}

      <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1 }}>
        <Button onClick={onCancel} color="inherit" disabled={importing}>{L('Cancel', '取消')}</Button>
        <Button variant="contained" onClick={onImport} disabled={!summary.ok || importing}>
          {importing ? L('Importing…', '正在导入…') : L('Import', '导入')}
        </Button>
      </Box>
    </Box>
  );
}

/** One numbered step: what to do, with its button beside it. */
function StepRow({ n, text, children = null }) {
  return (
    <Box component="li" sx={{ display: 'flex', gap: 1, alignItems: 'flex-start', minWidth: 0 }}>
      <Box sx={{
        width: 22, height: 22, mt: '1px', borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center',
        bgcolor: 'primary.main', color: 'primary.contrastText', fontSize: 12, fontWeight: 700,
      }}
      >
        {n}
      </Box>
      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', columnGap: 1.5, rowGap: 0.75, flexWrap: 'wrap' }}>
        <Typography variant="body2" sx={{ fontWeight: 700, lineHeight: '24px' }}>{text}</Typography>
        {children}
      </Box>
    </Box>
  );
}

/**
 * The three steps for your own AI (copy instructions, tell it, drop the file)
 * with the drop zone and "start from the example"; after a drop,
 * the result in plain words and the import. `project` null creates a project.
 * `runImport(task)` runs the import (the project screen queues it behind its
 * other writes); it resolves to the task's result.
 */
export default function StudioImportFlow({ project = null, onImported, runImport = (task) => task(), dense = false, initialPrompt = '', autoStart = false }) {
  const L = useL();
  const importer = useStudioImport();
  const auth = useOptionalAuth();
  const [dragging, setDragging] = useState(false);
  const active = Boolean(importer.prepared || importer.readError);
  const userId = auth?.user?.id || (isStudioLocalMode() ? 'local' : null);
  // The built-in AI runs on the server, so it needs a signed-in researcher.
  // Inside a study the AI assistant card does this, so the box is only on the new-study screen.
  const canUseAi = Boolean(auth?.user?.id) && !isStudioLocalMode() && !project;
  const readFiles = (files) => importer.readFiles(files);
  const spSite = project?._surveyConfig?.spSite;
  const hasPage = Boolean(spSite?.html);
  // One filled button per card: beside the built-in AI's button the copy button is outlined.
  const primaryCopy = !canUseAi;
  // Beside the built-in AI box the "your own AI" steps start folded; a file dragged
  // over the card opens them, so the drop zone is there to drop on.
  const [ownAiOpen, setOwnAiOpen] = useState(false);
  const ownAiShown = !canUseAi || ownAiOpen;

  const doImport = async () => {
    const result = await runImport(() => importer.runImport({ project, userId, fallbackName: L('New study', '新研究') }));
    if (result) {
      importer.reset();
      onImported?.(result);
    }
  };

  const dropProps = {
    onDragOver: (e) => {
      if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
      e.preventDefault();
      setDragging(true);
      setOwnAiOpen(true);
    },
    onDragLeave: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false);
    },
    onDrop: (e) => {
      if (!e.dataTransfer?.files?.length) return;
      e.preventDefault();
      e.stopPropagation();
      setDragging(false);
      if (!importer.importing) readFiles(e.dataTransfer.files);
    },
  };

  return (
    <Box
      {...dropProps}
      data-testid="studio-import"
      sx={{ borderRadius: '14px', outline: dragging && active ? '3px solid' : 'none', outlineColor: 'primary.light', outlineOffset: 4 }}
    >
      {active ? (
        <StudioImportResult
          importer={importer}
          replacing={Boolean(project && (project._surveyConfig?.spSite?.html || (project._surveyConfig?.pages || []).some((p) => (p.elements || []).length)))}
          onImport={doImport}
          onCancel={importer.reset}
        />
      ) : (
        <>
          {canUseAi && (
            <>
              <StudioAiWriter dense={dense} onStarted={(result) => onImported?.(result)} initialText={initialPrompt} autoStart={autoStart} />
              {/* The second way stays one line until it is asked for: the box above is the main way. */}
              <Box sx={{ mt: 2.5, pt: 1, borderTop: '1px solid', borderColor: 'divider' }}>
                <ButtonBase
                  onClick={() => setOwnAiOpen((open) => !open)}
                  aria-expanded={ownAiShown}
                  aria-controls="studio-own-ai"
                  data-testid="studio-own-ai-toggle"
                  sx={{
                    width: '100%',
                    justifyContent: 'space-between',
                    gap: 1,
                    py: 1,
                    px: 0.75,
                    mx: -0.75,
                    borderRadius: '8px',
                    textAlign: 'left',
                    '&:hover': { bgcolor: 'action.hover' },
                  }}
                >
                  <Typography variant="body2" component="span" color="text.secondary">
                    {L('Or use your own AI (ChatGPT, Claude, …)', '或者用你自己的 AI（ChatGPT、Claude 等）')}
                  </Typography>
                  <ExpandMore sx={{ color: 'text.secondary', transition: 'transform .2s', transform: ownAiShown ? 'rotate(180deg)' : 'none' }} />
                </ButtonBase>
              </Box>
            </>
          )}
          <Collapse in={ownAiShown} id="studio-own-ai" unmountOnExit={canUseAi}>
          {canUseAi && <Box sx={{ height: 6 }} />}
          <Box component="ol" data-testid="studio-own-ai-steps" sx={{ listStyle: 'none', p: 0, m: 0, mb: 1.25, display: 'grid', gap: 1 }}>
            <StepRow n={1} text={hasPage
              ? L('Copy the SP-Scheme instructions and your current page, and paste them to your AI', '复制 SP-Scheme 说明和当前页面，粘贴给你的 AI')
              : L('Copy the SP-Scheme instructions and paste them to your AI', '复制 SP-Scheme 说明，粘贴给你的 AI')}
            >
              {hasPage ? (
                <CopySpecButton
                  size="small"
                  variant={primaryCopy ? 'contained' : 'outlined'}
                  text={() => pageForAiText(buildSpSchemeText(), pageHtmlForAi(spSite))}
                  filename="sp-scheme-and-page.md"
                  label={L('Copy instructions + page', '复制说明和页面')}
                />
              ) : (
                <CopySpecButton size="small" variant={primaryCopy ? 'contained' : 'outlined'} label={L('Copy SP-Scheme instructions', '复制 SP-Scheme 说明')} />
              )}
            </StepRow>
            <StepRow n={2} text={hasPage
              ? L('Tell your AI what to change', '告诉 AI 要怎么改')
              : L('Tell your AI the survey you want, or paste one you already have', '告诉 AI 想做的问卷，或贴上已有问卷')}
            />
            <StepRow n={3} text={L('Drop the file your AI makes below', '把 AI 生成的文件拖到下面')} />
          </Box>
          <StudioDropZone onFiles={readFiles} dense={dense || canUseAi} dragging={dragging} />
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {L('No file yet? ', '还没有文件？')}
            <Link component="button" type="button" onClick={importer.startExample} sx={{ verticalAlign: 'baseline', fontWeight: 600 }}>
              {L('Start from the example', '从示例开始')}
            </Link>
          </Typography>
          </Collapse>
        </>
      )}
    </Box>
  );
}
