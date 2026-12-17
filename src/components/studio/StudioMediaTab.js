import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  InputAdornment,
  InputBase,
  Link,
  ListItemIcon,
  Menu,
  MenuItem,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import {
  AudiotrackOutlined,
  Close,
  CloudUploadOutlined,
  CreateNewFolderOutlined,
  DeleteOutline,
  DriveFileMoveOutlined,
  FileDownloadOutlined,
  FolderOffOutlined,
  FolderOutlined,
  MovieOutlined,
  PhotoLibraryOutlined,
  Search,
} from '@mui/icons-material';
import { Link as RouterLink } from 'react-router-dom';
import MediaFilePreviewDialog from '../admin/MediaFilePreviewDialog';
import { setActiveProject } from '../../lib/projectManager';
import { adminProjectPath } from '../../lib/adminDeepLink';
import { addStudioMediaFolder, deleteStudioMedia, moveStudioMedia, removeStudioMediaFolder } from '../../lib/studioData';
import { cleanFolderName, libraryFolders } from '../../lib/studioProject';
import { ALL_FILES, filesInFolder, libraryFiles, searchFiles } from '../../lib/studioMedia';
import { downloadMediaEntriesZip } from '../../lib/mediaLibraryDownload';
import StudioMediaNotices, { StudioUploadDialog } from './StudioMediaNotices';
import StudioImageUseCard from './StudioImageUseCard';
import { StudioCard, useL } from './studioUi';

const PAGE = 60;

function FileTile({ file, selected, selecting, onToggle, onOpen }) {
  const L = useL();
  const icon = file.type === 'video' ? <MovieOutlined /> : file.type === 'audio' ? <AudiotrackOutlined /> : null;
  return (
    <Box
      data-testid="studio-media-file"
      sx={{
        position: 'relative',
        minWidth: 0,
        '&:hover .tile-check, & .tile-check.on': { opacity: 1 },
      }}
    >
      <ButtonBase
        onClick={() => (selecting ? onToggle() : onOpen())}
        aria-label={file.name}
        sx={{
          display: 'block',
          width: '100%',
          borderRadius: '10px',
          overflow: 'hidden',
          outline: selected ? '3px solid' : 'none',
          outlineColor: 'primary.main',
          outlineOffset: -3,
          bgcolor: 'action.hover',
        }}
      >
        {icon ? (
          <Box sx={{ aspectRatio: '4 / 3', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'text.secondary' }}>{icon}</Box>
        ) : (
          <Box component="img" src={file.url} alt="" loading="lazy" sx={{ width: '100%', aspectRatio: '4 / 3', objectFit: 'cover', display: 'block' }} />
        )}
      </ButtonBase>
      <Checkbox
        className={`tile-check${selected || selecting ? ' on' : ''}`}
        size="small"
        checked={selected}
        onChange={onToggle}
        inputProps={{ 'aria-label': L(`Select ${file.name}`, `选择 ${file.name}`) }}
        sx={{
          position: 'absolute',
          top: 4,
          left: 4,
          p: 0.25,
          opacity: 0,
          transition: 'opacity .15s',
          bgcolor: (t) => alpha(t.palette.background.paper, 0.9),
          borderRadius: '6px',
          '&:hover': { bgcolor: 'background.paper' },
        }}
      />
      <Typography variant="caption" color="text.secondary" noWrap title={file.name} sx={{ display: 'block', mt: 0.5, px: 0.25 }}>
        {file.name}
      </Typography>
    </Box>
  );
}

/**
 * The image library as a tab of the study: what the survey still needs, how
 * images are drawn, then the files by folder. Click a file to look at it;
 * tick files to move them to a folder, download them as a ZIP or delete
 * them. Search by file name, add a folder, upload into the open folder (or
 * drop files on the tab). Tagging, pre-annotation and image features stay in
 * the classic editor's library.
 */
export default function StudioMediaTab({ project, config, busy, queue, applyWrite, onSaveConfig, onAskAi = null, onDraftAi = null, onReload, uploadAsk = null, onUploadAskTaken = () => {} }) {
  const L = useL();
  const [folder, setFolder] = useState(ALL_FILES);
  const [shown, setShown] = useState(PAGE);
  const [selected, setSelected] = useState(() => new Set());
  const [upload, setUpload] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const [query, setQuery] = useState('');
  const [moveAnchor, setMoveAnchor] = useState(null);
  // The "new folder" box: { move: true } also puts the ticked files into it.
  const [naming, setNaming] = useState(null);
  const [folderName, setFolderName] = useState('');
  const [working, setWorking] = useState(false);
  const [zip, setZip] = useState(null);
  const [note, setNote] = useState('');

  // Another part of the study (the "next step" line, the publish window) asks for the upload window.
  const askId = uploadAsk?.id;
  useEffect(() => {
    if (!askId) return;
    setUpload({ folder: uploadAsk.folder || '' });
    onUploadAskTaken();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askId]);

  const files = useMemo(() => libraryFiles(project), [project]);
  const folders = useMemo(() => libraryFolders(project), [project]);
  const loose = useMemo(() => files.filter((f) => !f.folder).length, [files]);
  const open = folder === ALL_FILES || folder === '' || folders.some((f) => f.folder === folder) ? folder : ALL_FILES;
  const inFolder = useMemo(() => filesInFolder(files, open), [files, open]);
  const list = useMemo(() => searchFiles(inFolder, query), [inFolder, query]);
  const picked = useMemo(() => files.filter((f) => selected.has(f.ref)), [files, selected]);

  const choose = (next) => {
    setFolder(next);
    setShown(PAGE);
    setQuery('');
  };
  const say = (text) => { setError(''); setNote(text); };
  const fail = (text) => { setNote(''); setError(text); };
  const toggle = (ref) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(ref)) next.delete(ref); else next.add(ref);
    return next;
  });
  const uploadFolder = open === ALL_FILES ? '' : open;

  const remove = async () => {
    setDeleting(true);
    setError('');
    const result = await queue(() => deleteStudioMedia(project.id, picked.map((f) => f.ref)));
    setDeleting(false);
    setConfirm(false);
    if (!result?.success) {
      fail(L(`Deleting failed: ${result?.error || ''}`, `删除失败：${result?.error || ''}`));
      return;
    }
    const count = picked.length;
    setSelected(new Set());
    await onReload?.();
    say(L(`Deleted ${count} file(s).`, `已删除 ${count} 个文件。`));
  };

  const move = async (target) => {
    setMoveAnchor(null);
    setWorking(true);
    const result = await queue(() => moveStudioMedia(project.id, picked.map((f) => f.ref), target));
    setWorking(false);
    if (!result?.success) {
      fail(L(`Moving failed: ${result?.error || ''}`, `移动失败：${result?.error || ''}`));
      return false;
    }
    setSelected(new Set());
    await onReload?.();
    say(target
      ? L(`Moved ${result.moved || 0} file(s) to "${target}".`, `已把 ${result.moved || 0} 个文件移到「${target}」。`)
      : L(`Took ${result.moved || 0} file(s) out of their folder.`, `已把 ${result.moved || 0} 个文件移出文件夹。`));
    return true;
  };

  const cleanName = cleanFolderName(folderName);
  const nameTaken = Boolean(cleanName) && folders.some((f) => f.folder === cleanName);
  const createFolder = async () => {
    if (!cleanName) return;
    const withFiles = Boolean(naming?.move);
    if (withFiles) {
      setNaming(null);
      if (await move(cleanName)) choose(cleanName);
      return;
    }
    setWorking(true);
    const result = await queue(() => addStudioMediaFolder(project.id, cleanName));
    setWorking(false);
    setNaming(null);
    if (!result?.success) {
      fail(L(`The folder could not be added: ${result?.error || ''}`, `没能新建文件夹：${result?.error || ''}`));
      return;
    }
    await onReload?.();
    choose(cleanName);
    say(L(`Folder "${cleanName}" added. Upload or move files into it.`, `已新建文件夹「${cleanName}」，可以上传或把文件移进来。`));
  };

  const removeFolder = async () => {
    setWorking(true);
    const result = await queue(() => removeStudioMediaFolder(project.id, open));
    setWorking(false);
    if (!result?.success) {
      fail(L(`The folder could not be removed: ${result?.error || ''}`, `没能删除文件夹：${result?.error || ''}`));
      return;
    }
    const gone = open;
    await onReload?.();
    choose(ALL_FILES);
    say(L(`Folder "${gone}" removed.`, `已删除文件夹「${gone}」。`));
  };

  // A ZIP of the ticked files, else of the files shown; folders are kept inside it.
  const download = async () => {
    const entries = picked.length ? picked : list;
    if (!entries.length || zip) return;
    setZip({ done: 0, total: entries.length });
    try {
      const part = picked.length || open === ALL_FILES || open === '' ? 'images' : open.replace(/\//g, '-');
      const result = await downloadMediaEntriesZip(entries, {
        filename: `${cleanFolderName(project.name || '') || 'study'}-${part}.zip`,
        projectPrefix: project.userId && project.id ? `${project.userId}/${project.id}/` : '',
        onProgress: (done, total) => setZip({ done, total }),
      });
      say(result.failed
        ? L(`ZIP saved with ${result.succeeded} file(s); ${result.failed} could not be fetched.`, `ZIP 已保存，共 ${result.succeeded} 个文件；有 ${result.failed} 个没能取到。`)
        : L(`ZIP saved with ${result.succeeded} file(s).`, `ZIP 已保存，共 ${result.succeeded} 个文件。`));
    } catch (err) {
      fail(L(`Download failed: ${err?.message || ''}`, `下载失败：${err?.message || ''}`));
    }
    setZip(null);
  };
  const zipLabel = zip ? L(`Packing ${zip.done}/${zip.total}…`, `正在打包 ${zip.done}/${zip.total}…`) : '';

  const onDrop = (event) => {
    event.preventDefault();
    setDragging(false);
    const dropped = Array.from(event.dataTransfer?.files || []);
    if (dropped.length && !busy) setUpload({ folder: uploadFolder, files: dropped });
  };

  const folderButton = (value, label, count, icon = <FolderOutlined fontSize="small" />) => {
    const active = open === value;
    return (
      <ButtonBase
        key={`f-${value}`}
        onClick={() => choose(value)}
        data-testid="studio-media-folder"
        aria-pressed={active}
        sx={{
          width: '100%',
          justifyContent: 'flex-start',
          gap: 1,
          px: 1.25,
          py: 0.875,
          borderRadius: '8px',
          textAlign: 'left',
          color: active ? 'primary.main' : 'text.primary',
          bgcolor: active ? (t) => alpha(t.palette.primary.main, 0.08) : 'transparent',
          fontWeight: active ? 700 : 500,
          '&:hover': { bgcolor: active ? undefined : 'action.hover' },
        }}
      >
        <Box component="span" sx={{ display: 'inline-flex', color: active ? 'primary.main' : 'action.active' }}>{icon}</Box>
        <Typography component="span" variant="body2" sx={{ flex: 1, minWidth: 0, fontWeight: 'inherit', overflowWrap: 'anywhere' }}>{label}</Typography>
        <Typography component="span" variant="caption" color="text.secondary">{count}</Typography>
      </ButtonBase>
    );
  };

  // Folders get a column only when there are any to choose from.
  const showFolders = folders.length > 0;
  const title = open === ALL_FILES ? L('All files', '全部文件') : open === '' ? L('Not in a folder', '不在文件夹里') : open;

  return (
    <Box
      data-testid="studio-media-tab"
      onDragOver={(e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); }}
      onDrop={onDrop}
      sx={{ display: 'flex', flexDirection: 'column', gap: 2, position: 'relative' }}
    >
      <StudioMediaNotices
        project={project}
        config={config}
        busy={busy}
        queue={queue}
        applyWrite={applyWrite}
        onUpload={(f) => setUpload({ folder: f })}
        onAskAi={onAskAi}
        onReload={onReload}
      />
      <StudioImageUseCard project={project} config={config} busy={busy} onSaveConfig={onSaveConfig} onDraftAi={onDraftAi} />

      <StudioCard
        sx={{ p: 0, overflow: 'hidden', outline: dragging ? '2px dashed' : 'none', outlineColor: 'primary.main', outlineOffset: -2 }}
      >
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: showFolders ? '200px minmax(0, 1fr)' : 'minmax(0, 1fr)' }, minHeight: 320 }}>
          {/* Folders: a column on wide screens, one scrolling row on phones. */}
          <Box
            component="nav"
            aria-label={L('Folders', '文件夹')}
            sx={{
              borderRight: { sm: '1px solid' },
              borderBottom: { xs: '1px solid', sm: 'none' },
              borderColor: 'divider',
              p: 1,
              display: { xs: 'none', sm: showFolders ? 'flex' : 'none' },
              flexDirection: 'column',
              gap: 0.25,
              bgcolor: 'background.default',
            }}
          >
            {folderButton(ALL_FILES, L('All files', '全部文件'), files.length, <PhotoLibraryOutlined fontSize="small" />)}
            {folders.map(({ folder: name, count }) => folderButton(name, name, count))}
            {loose > 0 && folders.length > 0 && folderButton('', L('Not in a folder', '不在文件夹里'), loose)}
          </Box>
          <Box sx={{ display: { xs: showFolders ? 'flex' : 'none', sm: 'none' }, gap: 0.75, overflowX: 'auto', px: 1.5, pt: 1.5 }}>
            {[{ v: ALL_FILES, l: L('All', '全部'), c: files.length }, ...folders.map((f) => ({ v: f.folder, l: f.folder, c: f.count })),
              ...(loose > 0 && folders.length > 0 ? [{ v: '', l: L('No folder', '无文件夹'), c: loose }] : [])].map((f) => (
                <Chip
                  key={`c-${f.v}`}
                  label={`${f.l} · ${f.c}`}
                  onClick={() => choose(f.v)}
                  color={open === f.v ? 'primary' : 'default'}
                  variant={open === f.v ? 'filled' : 'outlined'}
                  sx={{ flexShrink: 0 }}
                />
            ))}
          </Box>

          <Box sx={{ p: { xs: 1.5, sm: 2 }, minWidth: 0 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 1.5, minHeight: 36 }}>
              {picked.length > 0 ? (
                <>
                  <Typography sx={{ fontWeight: 700, flex: { xs: '1 1 100%', sm: 1 }, minWidth: 0 }}>{L(`${picked.length} selected`, `已选 ${picked.length} 个`)}</Typography>
                  <Button size="small" color="inherit" onClick={() => setSelected(new Set())}>{L('Cancel', '取消')}</Button>
                  <Button size="small" variant="outlined" startIcon={<DriveFileMoveOutlined />} onClick={(e) => setMoveAnchor(e.currentTarget)} disabled={busy || working} data-testid="studio-media-move">
                    {L('Move to', '移动到')}
                  </Button>
                  <Button size="small" variant="outlined" startIcon={<FileDownloadOutlined />} onClick={download} disabled={Boolean(zip)} data-testid="studio-media-download">
                    {zipLabel || L('Download', '下载')}
                  </Button>
                  <Button size="small" color="error" variant="outlined" startIcon={<DeleteOutline />} onClick={() => setConfirm(true)} disabled={busy || working} data-testid="studio-media-delete">
                    {L('Delete', '删除')}
                  </Button>
                </>
              ) : (
                <>
                  <Typography sx={{ fontWeight: 700, flex: { xs: '1 1 100%', sm: 1 }, minWidth: 0, overflowWrap: 'anywhere' }}>
                    {title}
                    <Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 1 }}>{L(`${list.length} files`, `${list.length} 个文件`)}</Typography>
                  </Typography>
                  {inFolder.length > 0 && (
                    <InputBase
                      value={query}
                      onChange={(e) => { setQuery(e.target.value); setShown(PAGE); }}
                      placeholder={L('Search by file name', '按文件名搜索')}
                      inputProps={{ 'aria-label': L('Search by file name', '按文件名搜索'), 'data-testid': 'studio-media-search' }}
                      startAdornment={<InputAdornment position="start"><Search fontSize="small" color="action" /></InputAdornment>}
                      endAdornment={query ? (
                        <IconButton size="small" onClick={() => setQuery('')} aria-label={L('Clear the search', '清空搜索')} sx={{ p: 0.25 }}>
                          <Close sx={{ fontSize: 16 }} />
                        </IconButton>
                      ) : null}
                      sx={{ width: { xs: '100%', sm: 200 }, order: { xs: 5, sm: 0 }, height: 32, px: 1, fontSize: 14, borderRadius: '8px', border: '1px solid', borderColor: 'divider', '&.Mui-focused': { borderColor: 'primary.main' } }}
                    />
                  )}
                  {list.length > 0 && (
                    <Button size="small" color="inherit" onClick={() => setSelected(new Set(list.map((f) => f.ref)))} data-testid="studio-media-select-all">
                      {L('Select all', '全选')}
                    </Button>
                  )}
                  {list.length > 0 && (
                    <Tooltip title={zipLabel || L('Download these files as a ZIP', '把这些文件打包下载（ZIP）')}>
                      <span>
                        <IconButton size="small" onClick={download} disabled={Boolean(zip)} aria-label={L('Download these files as a ZIP', '把这些文件打包下载（ZIP）')} data-testid="studio-media-download">
                          <FileDownloadOutlined fontSize="small" />
                        </IconButton>
                      </span>
                    </Tooltip>
                  )}
                  <Tooltip title={L('New folder', '新建文件夹')}>
                    <span>
                      <IconButton size="small" onClick={() => { setFolderName(''); setNaming({ move: false }); }} disabled={busy || working} aria-label={L('New folder', '新建文件夹')} data-testid="studio-media-new-folder">
                        <CreateNewFolderOutlined fontSize="small" />
                      </IconButton>
                    </span>
                  </Tooltip>
                  <Button size="small" variant="contained" disableElevation startIcon={<CloudUploadOutlined />} onClick={() => setUpload({ folder: uploadFolder })} disabled={busy} data-testid="studio-media-upload">
                    {L('Upload images', '上传图片')}
                  </Button>
                </>
              )}
            </Box>
            {zip && picked.length === 0 && <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: -1, mb: 1.5 }}>{zipLabel}</Typography>}
            {note && !error && <Alert severity="success" onClose={() => setNote('')} sx={{ mb: 1.5 }} data-testid="studio-media-note">{note}</Alert>}
            {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}

            {list.length === 0 && query ? (
              <Typography color="text.secondary" sx={{ py: 6, textAlign: 'center' }} data-testid="studio-media-no-match">
                {L(`No file name here contains "${query}".`, `这里没有文件名包含「${query}」的文件。`)}
              </Typography>
            ) : list.length === 0 ? (
              <>
              <ButtonBase
                onClick={() => setUpload({ folder: uploadFolder })}
                disabled={busy}
                sx={{
                  width: '100%',
                  py: 6,
                  px: 2,
                  border: '2px dashed',
                  borderColor: 'divider',
                  borderRadius: '12px',
                  flexDirection: 'column',
                  gap: 1,
                  color: 'text.secondary',
                  '&:hover': { borderColor: 'primary.main', color: 'primary.main' },
                }}
              >
                <CloudUploadOutlined sx={{ fontSize: 36 }} />
                <Typography sx={{ fontWeight: 700 }}>{L('Drop images here, or click to upload', '把图片拖到这里，或点击上传')}</Typography>
                <Typography variant="body2">{L('Images, video or audio. You can choose many at once.', '图片、视频或音频，可以一次选很多个。')}</Typography>
              </ButtonBase>
              {open !== ALL_FILES && open !== '' && (
                <Box sx={{ mt: 1, textAlign: 'right' }}>
                  <Button size="small" color="inherit" startIcon={<DeleteOutline />} onClick={removeFolder} disabled={busy || working} data-testid="studio-media-remove-folder">
                    {L('Remove this empty folder', '删除这个空文件夹')}
                  </Button>
                </Box>
              )}
              </>
            ) : (
              <>
                <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(112px, 1fr))', gap: 1.25 }}>
                  {list.slice(0, shown).map((file) => (
                    <FileTile
                      key={file.ref || file.url}
                      file={file}
                      selected={selected.has(file.ref)}
                      selecting={picked.length > 0}
                      onToggle={() => toggle(file.ref)}
                      onOpen={() => setViewing(file)}
                    />
                  ))}
                </Box>
                {list.length > shown && (
                  <Box sx={{ textAlign: 'center', mt: 2 }}>
                    <Button onClick={() => setShown((n) => n + PAGE * 2)}>
                      {L(`Show more (${list.length - shown} left)`, `显示更多（还有 ${list.length - shown} 个）`)}
                    </Button>
                  </Box>
                )}
              </>
            )}

            <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 2, mb: 0 }}>
              {L('Tagging, pre-annotation and image features are in the ', '标注、预标注和图像特征在')}
              <Link
                component={RouterLink}
                to={adminProjectPath(project.id, 'media')}
                onClick={() => setActiveProject(project.id)}
                underline="hover"
              >
                {L('classic image library', '经典编辑器的图片库')}
              </Link>
              {L('.', '。')}
            </Typography>
          </Box>
        </Box>
      </StudioCard>

      {upload && (
        <StudioUploadDialog
          open
          project={project}
          config={config}
          initialFolder={upload.folder}
          initialFiles={upload.files || null}
          queue={queue}
          applyWrite={applyWrite}
          onClose={() => setUpload(null)}
        />
      )}

      <Menu anchorEl={moveAnchor} open={Boolean(moveAnchor)} onClose={() => setMoveAnchor(null)}>
        {folders.map(({ folder: name }) => (
          <MenuItem key={`m-${name}`} onClick={() => move(name)} data-testid="studio-media-move-target">
            <ListItemIcon><FolderOutlined fontSize="small" /></ListItemIcon>
            {name}
          </MenuItem>
        ))}
        {picked.some((f) => f.folder) && (
          <MenuItem onClick={() => move('')} data-testid="studio-media-move-out">
            <ListItemIcon><FolderOffOutlined fontSize="small" /></ListItemIcon>
            {L('Out of any folder', '移出文件夹')}
          </MenuItem>
        )}
        {folders.length > 0 && <Divider />}
        <MenuItem onClick={() => { setMoveAnchor(null); setFolderName(''); setNaming({ move: true }); }} data-testid="studio-media-move-new">
          <ListItemIcon><CreateNewFolderOutlined fontSize="small" /></ListItemIcon>
          {L('New folder…', '新建文件夹…')}
        </MenuItem>
      </Menu>

      <Dialog open={Boolean(naming)} onClose={() => setNaming(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>
          {naming?.move ? L(`Move ${picked.length} file(s) to a new folder`, `把 ${picked.length} 个文件移到新文件夹`) : L('New folder', '新建文件夹')}
        </DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            size="small"
            margin="dense"
            label={L('Folder name', '文件夹名')}
            value={folderName}
            onChange={(e) => setFolderName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && cleanName && !nameTaken && !e.nativeEvent.isComposing) createFolder(); }}
            error={nameTaken}
            helperText={nameTaken
              ? L('There is already a folder with this name.', '已经有同名的文件夹。')
              : cleanName && cleanName !== folderName.trim()
                ? L(`It will be named "${cleanName}".`, `会存成「${cleanName}」。`)
                : L('Letters, numbers, - and _. Use / for a folder inside a folder.', '可用文字、数字、- 和 _；用 / 表示文件夹里的文件夹。')}
            inputProps={{ maxLength: 120, 'data-testid': 'studio-media-folder-name' }}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setNaming(null)} color="inherit">{L('Cancel', '取消')}</Button>
          <Button onClick={createFolder} variant="contained" disableElevation disabled={!cleanName || nameTaken} data-testid="studio-media-folder-create">
            {naming?.move ? L('Move', '移动') : L('Add', '新建')}
          </Button>
        </DialogActions>
      </Dialog>

      <MediaFilePreviewDialog
        open={Boolean(viewing)}
        entry={viewing}
        items={list}
        onNavigate={setViewing}
        onClose={() => setViewing(null)}
      />

      <Dialog open={confirm} onClose={() => { if (!deleting) setConfirm(false); }} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{L(`Delete ${picked.length} file(s)?`, `删除 ${picked.length} 个文件？`)}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {L(
              'They leave the image library. If the published version uses them, participants still get them until you publish again. This cannot be undone.',
              '文件会从图片库里删掉。已发布的版本如果用到它们，参与者仍会看到，直到你下次发布。删除后不能恢复。',
            )}
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setConfirm(false)} color="inherit" disabled={deleting}>{L('Cancel', '取消')}</Button>
          <Button onClick={remove} color="error" variant="contained" disabled={deleting} data-testid="studio-media-delete-confirm">
            {deleting ? L('Deleting…', '正在删除…') : L('Delete', '删除')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
