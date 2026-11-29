import React, { useMemo, useRef, useState } from 'react';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  Link,
  TextField,
  Typography,
} from '@mui/material';
import { AutoAwesome, CloudUploadOutlined, FolderOutlined } from '@mui/icons-material';
import { Link as RouterLink } from 'react-router-dom';
import { useOptionalAuth } from '../../contexts/AuthContext';
import { IMAGE_COMPRESS_TARGET_BYTES, MEDIA_ACCEPT } from '../../lib/mediaUtils';
import { pickUploadMedia, uploadMediaBatch } from '../../lib/mediaUploadBatch';
import { setActiveProject } from '../../lib/projectManager';
import { uploadImageToR2 } from '../../lib/r2';
import { compressImage } from '../../lib/templateRequest';
import { adminProjectPath } from '../../lib/adminDeepLink';
import { importStudioTemplateMedia, isStudioLocalMode } from '../../lib/studioData';
import { pageMediaGaps, unusedLibraryFiles } from '../../lib/spSchemeMediaBrief';
import { imageDrawPlan } from '../../lib/imageDrawPlan';
import {
  appendUploadedMedia,
  cleanFolderName,
  defaultUploadFolder,
  libraryFolders,
  libraryThumbnails,
  linkUploadFolder,
  looseFileCount,
  missingPageFolders,
  pageFolders,
  pageUsesFolders,
} from '../../lib/studioProject';
import { StudioCard, useL } from './studioUi';

const MAX_FOLDERS_SHOWN = 6;

function newId() {
  return typeof window.crypto?.randomUUID === 'function'
    ? window.crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

// Photos are made smaller before upload, like the classic media library does by default.
function prepareUpload(raw, type) {
  return type === 'image' && !/\.(gif|svg)$/i.test(raw.name) ? compressImage(raw, IMAGE_COMPRESS_TARGET_BYTES) : raw;
}

/**
 * Pick a folder (or type a new one), choose files, upload. The media list is
 * saved as it goes, each time on a fresh read of the study; a folder the page
 * reads is linked to it in the same save. The folder field only shows when the
 * page reads folders.
 * @param {(task) => Promise} queue runs the upload after the study's other writes
 * @param {(change) => Promise} applyWrite one write on a fresh read (used inside the queue)
 */
export function StudioUploadDialog({ open, project, config, initialFolder = '', queue, applyWrite, onClose }) {
  const L = useL();
  const auth = useOptionalAuth();
  const inputRef = useRef(null);
  const showFolder = Boolean(initialFolder) || pageUsesFolders(config);
  const folders = useMemo(
    () => [...new Set([...pageFolders(config), ...libraryFolders(project).map((f) => f.folder)])],
    [config, project],
  );
  const [folder, setFolder] = useState(initialFolder || defaultUploadFolder(config));
  const [files, setFiles] = useState([]);
  const [skipped, setSkipped] = useState(0);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const uploading = progress !== null;
  const userId = auth?.user?.id || (isStudioLocalMode() ? 'local' : null);
  const target = showFolder ? cleanFolderName(folder) : defaultUploadFolder(config);

  const choose = (list) => {
    const picked = pickUploadMedia(list);
    setFiles(picked.files);
    setSkipped(picked.skipped);
    setError('');
  };

  const close = () => {
    if (uploading) return;
    setFiles([]);
    setSkipped(0);
    setError('');
    onClose();
  };

  const upload = async () => {
    if (!files.length || !userId || !target) return;
    setError('');
    setProgress(0);
    try {
      const result = await queue(() => uploadMediaBatch({
        files,
        prefix: `${userId}/${project.id}/`,
        folder: target,
        prepare: prepareUpload,
        upload: uploadImageToR2,
        makeId: newId,
        onProgress: ({ processed }) => setProgress(processed),
        persist: async (uploaded) => {
          const saved = await applyWrite((fresh, current) => ({
            fields: {
              preloadedImages: appendUploadedMedia(fresh.preloadedImages, uploaded),
              preloadedAt: new Date().toISOString(),
              preloadedSource: 'r2',
            },
            config: linkUploadFolder(current, target),
          }));
          if (!saved.success) throw new Error(saved.error || 'Save failed');
        },
      }));
      if (result.saveError) {
        setError(L(`The images were uploaded, but saving the list failed: ${result.saveError}`, `图片已上传，但保存图片清单失败：${result.saveError}`));
      } else if (result.failures.length) {
        const first = result.failures[0];
        setFiles(result.failures.map((f) => f.file));
        setError(L(
          `${result.failures.length} file(s) failed (for example ${first.name}: ${first.error}). They are still selected; try again.`,
          `${result.failures.length} 个文件上传失败（例如 ${first.name}：${first.error}）。它们还在待上传列表里，请再试一次。`,
        ));
      } else {
        setFiles([]);
        setSkipped(0);
        onClose();
      }
    } catch (err) {
      setError(err?.message || String(err));
    } finally {
      setProgress(null);
    }
  };

  return (
    <Dialog open={open} onClose={close} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{L('Upload images', '上传图片')}</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '8px !important' }}>
        {showFolder && (
          <Autocomplete
            freeSolo
            options={folders}
            value={folder}
            inputValue={folder}
            onInputChange={(_, value) => setFolder(value)}
            onChange={(_, value) => setFolder(value || '')}
            disabled={uploading}
            renderInput={(params) => (
              <TextField
                {...params}
                label={L('Folder', '文件夹')}
                helperText={L('Choose a folder, or type a new name.', '选一个文件夹，或者输入新的名字。')}
              />
            )}
          />
        )}
        <Box>
          <input
            ref={inputRef}
            type="file"
            accept={MEDIA_ACCEPT}
            multiple
            hidden
            data-testid="studio-upload-files"
            onChange={(e) => {
              choose(e.target.files);
              e.target.value = '';
            }}
          />
          <Button variant="outlined" onClick={() => inputRef.current?.click()} disabled={uploading}>
            {L('Choose files', '选择文件')}
          </Button>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {files.length
              ? L(`${files.length} file(s) selected.`, `已选 ${files.length} 个文件。`)
              : L('Images, video or audio. You can choose many at once.', '图片、视频或音频，可以一次选很多个。')}
            {skipped ? L(` ${skipped} file(s) are not images, video or audio and were left out.`, ` 有 ${skipped} 个文件不是图片、视频或音频，已跳过。`) : ''}
          </Typography>
        </Box>
        {!userId && <Alert severity="warning">{L('Sign in to upload images.', '请先登录再上传图片。')}</Alert>}
        {uploading && (
          <Box>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
              {L(`Uploading ${progress}/${files.length}…`, `正在上传 ${progress}/${files.length}…`)}
            </Typography>
            <LinearProgress variant="determinate" value={files.length ? (100 * progress) / files.length : 0} />
          </Box>
        )}
        {error && <Alert severity="error">{error}</Alert>}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={close} color="inherit" disabled={uploading}>{L('Cancel', '取消')}</Button>
        <Button variant="contained" onClick={upload} disabled={!files.length || !target || uploading || !userId}>
          {L('Upload', '上传')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function missingText({ folder, reason }, L) {
  if (reason === 'unlinked') {
    return L(`The page uses the folder ${folder}, but it is not linked to the page yet.`, `页面要用 ${folder} 文件夹，但它还没有连接到页面。`);
  }
  if (reason === 'slots') return L("The page's image list is still empty.", '页面的图片列表还是空的。');
  return L(`The page uses the folder ${folder}, but it has no images yet.`, `页面要用 ${folder} 文件夹，但里面还没有图片。`);
}

/** The message the image library sends to the AI assistant for the researcher. */
export function fitLibraryRequest(L) {
  return L(
    'Fit the page to the images that are in the image library now: read its folders, use its file names where the page needs particular files, and set the number of images and trials to what it holds. Keep everything else as it is.',
    '请按图片库里现在的图片调整页面：读取图片库里的文件夹；页面需要指定文件时用图片库里的文件名；图片数量和题数按图片库里有的来。其他内容保持不变。',
  );
}

export function checkLibraryRequest(L) {
  return L(
    'I changed the images in the image library. Check the page against the library as it is now: tell me which files the page will show and which it cannot use, and fit the page to the library where needed. Keep everything else as it is.',
    '我更新了图片库里的图片。请按图片库现在的内容核对页面：告诉我哪些文件页面用得上、哪些用不上；需要的话按图片库调整页面。其他内容保持不变。',
  );
}

/**
 * A page that finds its files by name (it declares `exampleFiles`) and a
 * library that changed after the page was written: nobody has checked the
 * new files against the page's rule yet.
 */
export function libraryChangedAfterPage(project, config) {
  const site = config?.spSite;
  if (!site?.html || !Array.isArray(site.exampleFiles) || !site.exampleFiles.length) return false;
  if (!(project?.preloadedImages || []).length) return false;
  const written = Date.parse(site.importedAt || '');
  const changed = Date.parse(project?.preloadedAt || '');
  return Number.isFinite(written) && Number.isFinite(changed) && changed > written;
}

function gapText(gap, L) {
  const first = gap.items[0];
  if (gap.kind === 'folders') {
    return L(`The page reads the folder ${gap.items.join(', ')}, which the image library does not have.`, `页面要读取 ${gap.items.join('、')} 文件夹，但图片库里没有。`);
  }
  return L(
    `The page asks for ${gap.items.length} file(s) by name that are not in the image library (for example ${first}).`,
    `页面按文件名要 ${gap.items.length} 个文件，图片库里没有（例如 ${first}）。`,
  );
}

/**
 * Image library: thumbnails, folders with counts, and what the survey still
 * needs. `busy` while another write of the study runs. `onAskAi(text)` sends
 * a message to the study's AI assistant (absent when there is no assistant);
 * `onReload` reads the study again after the server changed its library.
 */
export default function StudioMediaCard({ project, config, busy = false, queue, applyWrite, onAskAi = null, onReload = null }) {
  const L = useL();
  const auth = useOptionalAuth();
  const [upload, setUpload] = useState(null);
  const [copying, setCopying] = useState(null);
  const [copyError, setCopyError] = useState('');
  const folders = useMemo(() => libraryFolders(project), [project]);
  const thumbs = useMemo(() => libraryThumbnails(project, 4), [project]);
  const loose = useMemo(() => looseFileCount(project), [project]);
  const missing = useMemo(() => missingPageFolders(project, config), [project, config]);
  const total = (project?.preloadedImages || []).length;
  const pageHtml = config?.spSite?.html || '';
  const mediaPrefix = project?.userId ? `${project.userId}/${project.id}/` : null;
  const plan = useMemo(() => imageDrawPlan(config, project?.preloadedImages || [], mediaPrefix), [config, project, mediaPrefix]);
  const gaps = useMemo(
    () => (pageHtml ? pageMediaGaps(pageHtml, project?.preloadedImages || [], mediaPrefix) : []),
    [pageHtml, project, mediaPrefix],
  );
  // Files the AI that wrote the page said the page never shows (wrong name for its rule, no partner).
  const unused = useMemo(
    () => unusedLibraryFiles(config?.spSite?.unusedMedia, project?.preloadedImages || [], mediaPrefix),
    [config, project, mediaPrefix],
  );
  const canAskAi = Boolean(onAskAi && pageHtml && total > 0);
  const askAi = () => onAskAi(fitLibraryRequest(L));
  // Names the page's rule accepts, declared by its author: the pattern to follow when uploading.
  const examples = useMemo(
    () => (Array.isArray(config?.spSite?.exampleFiles) ? config.spSite.exampleFiles.filter((name) => typeof name === 'string' && name) : []),
    [config],
  );
  const uncheckedLibrary = useMemo(() => libraryChangedAfterPage(project, config), [project, config]);
  // A study made from a template, with nothing in its library yet: take the template's images in one click.
  const canUseTemplateImages = Boolean(project?.templateId && total === 0 && onReload && auth?.user?.id && !isStudioLocalMode());
  const useTemplateImages = async () => {
    setCopyError('');
    setCopying({ copied: 0 });
    const result = await queue(() => importStudioTemplateMedia(project.id, project.templateId, { onProgress: (p) => setCopying({ copied: p.copied }) }));
    setCopying(null);
    if (!result?.success) setCopyError(result?.error || 'copy failed');
    await onReload();
  };

  const link = (folder) => queue(() => applyWrite((_, current) => ({ config: linkUploadFolder(current, folder) })));

  return (
    <StudioCard
      title={L('Image library', '图片库')}
      data-testid="studio-media"
      action={(
        <Button size="small" startIcon={<CloudUploadOutlined />} onClick={() => setUpload({ folder: '' })} disabled={busy}>
          {L('Upload images', '上传图片')}
        </Button>
      )}
    >
      {thumbs.length > 0 && (
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 0.75, mb: 1 }}>
          {thumbs.map((entry) => (
            <Box
              key={entry.url}
              component="img"
              src={entry.url}
              alt={entry.name}
              loading="lazy"
              sx={{ width: '100%', aspectRatio: '1 / 1', objectFit: 'cover', borderRadius: '8px', bgcolor: 'action.hover', display: 'block' }}
            />
          ))}
        </Box>
      )}

      {total === 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {L('No images yet.', '还没有图片。')}
        </Typography>
      )}

      {total === 0 && plan.usesImages && pageHtml && (
        <Alert severity="info" sx={{ mb: 1 }} data-testid="studio-media-samples">
          {L(
            'Upload your own images before you publish (the preview uses sample pictures until then). What to upload is in the "How images are drawn" box below.',
            '发布前请上传你自己的图片（在这之前预览用的是示例图）。要上传什么见下面的“抽图说明”。',
          )}
          {examples.length > 0 && (
            <Box component="span" sx={{ display: 'block', mt: 0.5 }} data-testid="studio-media-examples">
              {L(
                `Name your files like this: ${examples.slice(0, 4).join(', ')}${examples.length > 4 ? ', …' : ''}`,
                `文件名照这样写：${examples.slice(0, 4).join('、')}${examples.length > 4 ? ' 等' : ''}`,
              )}
            </Box>
          )}
        </Alert>
      )}

      {(canUseTemplateImages || copying) && (
        <Box sx={{ mb: 1 }} data-testid="studio-template-images">
          <Button size="small" variant="outlined" onClick={useTemplateImages} disabled={busy || Boolean(copying)}>
            {copying
              ? L(`Copying the template's images… ${copying.copied}`, `正在复制模板的图片… ${copying.copied}`)
              : L("Use the template's images", '用模板自带的图片')}
          </Button>
          {copying && <LinearProgress sx={{ mt: 1 }} />}
        </Box>
      )}
      {copyError && (
        <Alert severity="warning" sx={{ mb: 1 }}>
          {L(`The template's images were not all copied (${copyError}). Click the button again to copy the rest.`, `模板的图片没有全部复制过来（${copyError}）。再点一次按钮可以接着复制。`)}
        </Alert>
      )}

      {folders.slice(0, MAX_FOLDERS_SHOWN).map(({ folder, count }) => (
        <Box key={folder} sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 0.75, borderBottom: '1px solid', borderColor: 'divider' }}>
          <FolderOutlined fontSize="small" color="action" />
          <Typography variant="body2" sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{folder}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ flexShrink: 0 }}>{L(`${count} files`, `${count} 个文件`)}</Typography>
        </Box>
      ))}
      {folders.length > MAX_FOLDERS_SHOWN && (
        <Typography variant="body2" color="text.secondary" sx={{ py: 0.75 }}>
          {L(`${folders.length - MAX_FOLDERS_SHOWN} more folders`, `还有 ${folders.length - MAX_FOLDERS_SHOWN} 个文件夹`)}
        </Typography>
      )}
      {loose > 0 && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 0.75 }}>
          <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>{L('Not in a folder', '不在文件夹里')}</Typography>
          <Typography variant="body2" color="text.secondary">{L(`${loose} files`, `${loose} 个文件`)}</Typography>
        </Box>
      )}

      {plan.need > 0 && (total === 0 || plan.short) && (
        <Alert
          severity="warning"
          sx={{ mt: 1, alignItems: 'center' }}
          data-testid="studio-image-need"
          action={<Button color="inherit" size="small" onClick={() => setUpload({ folder: '' })} disabled={busy}>{L('Upload', '上传')}</Button>}
        >
          {total === 0
            ? L(`One question of this survey shows one participant ${plan.need} different images. The image library is still empty.`, `这份问卷里有一道题，一位参与者要看 ${plan.need} 张不同的图片，图片库还是空的。`)
            : L(
              `One question shows one participant ${plan.need} different images, but only ${plan.available} can be drawn for it: participants will see some images twice in that question.`,
              `有一道题一位参与者要看 ${plan.need} 张不同的图片，现在只有 ${plan.available} 张可以抽：这道题里参与者会看到重复的图片。`,
            )}
        </Alert>
      )}

      {missing.map((item) => (
        <Alert
          key={`${item.reason}-${item.folder}`}
          severity="warning"
          sx={{ mt: 1, alignItems: 'center' }}
          data-testid="studio-missing-folder"
          action={item.reason === 'unlinked' ? (
            <Button color="inherit" size="small" onClick={() => link(item.folder)} disabled={busy}>{L('Link', '连接')}</Button>
          ) : (
            <Button color="inherit" size="small" onClick={() => setUpload({ folder: item.folder })} disabled={busy}>{L('Upload', '上传')}</Button>
          )}
        >
          {missingText(item, L)}
        </Alert>
      ))}

      {gaps.length > 0 && (
        <Alert
          severity="warning"
          sx={{ mt: 1, alignItems: 'center' }}
          data-testid="studio-media-gaps"
          action={canAskAi ? (
            <Button color="inherit" size="small" startIcon={<AutoAwesome />} onClick={askAi} disabled={busy}>{L('Let AI fit the page', '让 AI 调整页面')}</Button>
          ) : null}
        >
          {gaps.map((gap) => gapText(gap, L)).join(' ')}
        </Alert>
      )}
      {unused.length > 0 && (
        <Alert
          severity="warning"
          sx={{ mt: 1, alignItems: 'center' }}
          data-testid="studio-media-unused"
          action={canAskAi ? (
            <Button color="inherit" size="small" startIcon={<AutoAwesome />} onClick={askAi} disabled={busy}>{L('Let AI fit the page', '让 AI 调整页面')}</Button>
          ) : null}
        >
          {L(
            `The page will not show ${unused.length} of your files (${unused.slice(0, 3).join(', ')}${unused.length > 3 ? ', …' : ''}): their names do not fit the way the page finds its images. Rename them and upload again, or let the AI fit the page.`,
            `有 ${unused.length} 个文件页面用不上（${unused.slice(0, 3).join('、')}${unused.length > 3 ? ' 等' : ''}）：文件名不符合页面找图的规则。改名后重新上传，或者让 AI 调整页面。`,
          )}
        </Alert>
      )}
      {canAskAi && uncheckedLibrary && gaps.length === 0 && (
        <Alert
          severity="info"
          sx={{ mt: 1, alignItems: 'center' }}
          data-testid="studio-media-unchecked"
          action={<Button color="inherit" size="small" startIcon={<AutoAwesome />} onClick={() => onAskAi(checkLibraryRequest(L))} disabled={busy}>{L('Let AI check', '让 AI 核对')}</Button>}
        >
          {L(
            'The page finds its images by file name, and the image library changed after the page was written. Let the AI check them once: it tells you which files the page cannot use.',
            '页面是按文件名找图的，图片库在页面写好之后有变化。让 AI 核对一遍，它会告诉你哪些图片页面用不上。',
          )}
        </Alert>
      )}
      {canAskAi && !uncheckedLibrary && gaps.length === 0 && unused.length === 0 && (
        <Box sx={{ mt: 1 }}>
          <Button size="small" startIcon={<AutoAwesome />} onClick={askAi} disabled={busy} data-testid="studio-media-fit">
            {L('Let AI fit the page to these images', '让 AI 按这些图片调整页面')}
          </Button>
        </Box>
      )}

      <Link
        component={RouterLink}
        to={adminProjectPath(project.id, 'media')}
        onClick={() => setActiveProject(project.id)}
        variant="caption"
        underline="hover"
        color="text.secondary"
        sx={{ display: 'inline-block', mt: 1.25 }}
      >
        {L('Advanced image management', '高级图片管理')}
      </Link>

      {upload && (
        <StudioUploadDialog
          open
          project={project}
          config={config}
          initialFolder={upload.folder}
          queue={queue}
          applyWrite={applyWrite}
          onClose={() => setUpload(null)}
        />
      )}
    </StudioCard>
  );
}
