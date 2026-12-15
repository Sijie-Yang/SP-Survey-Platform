import React, { useMemo, useState } from 'react';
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
  Link,
  Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import {
  AudiotrackOutlined,
  CloudUploadOutlined,
  DeleteOutline,
  FolderOutlined,
  MovieOutlined,
  PhotoLibraryOutlined,
} from '@mui/icons-material';
import { Link as RouterLink } from 'react-router-dom';
import MediaFilePreviewDialog from '../admin/MediaFilePreviewDialog';
import { setActiveProject } from '../../lib/projectManager';
import { adminProjectPath } from '../../lib/adminDeepLink';
import { deleteStudioMedia } from '../../lib/studioData';
import { libraryFolders } from '../../lib/studioProject';
import { ALL_FILES, filesInFolder, libraryFiles } from '../../lib/studioMedia';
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
 * tick files to delete them. Upload into the open folder (or drop files on
 * the tab). Everything else stays in the classic editor's library.
 */
export default function StudioMediaTab({ project, config, busy, queue, applyWrite, onSaveConfig, onAskAi = null, onDraftAi = null, onReload }) {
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

  const files = useMemo(() => libraryFiles(project), [project]);
  const folders = useMemo(() => libraryFolders(project), [project]);
  const loose = useMemo(() => files.filter((f) => !f.folder).length, [files]);
  const open = folder === ALL_FILES || folder === '' || folders.some((f) => f.folder === folder) ? folder : ALL_FILES;
  const list = useMemo(() => filesInFolder(files, open), [files, open]);
  const picked = useMemo(() => files.filter((f) => selected.has(f.ref)), [files, selected]);

  const choose = (next) => {
    setFolder(next);
    setShown(PAGE);
  };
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
      setError(L(`Deleting failed: ${result?.error || ''}`, `删除失败：${result?.error || ''}`));
      return;
    }
    setSelected(new Set());
    await onReload?.();
  };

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
                  <Typography sx={{ fontWeight: 700, flex: 1, minWidth: 0 }}>{L(`${picked.length} selected`, `已选 ${picked.length} 个`)}</Typography>
                  <Button size="small" color="inherit" onClick={() => setSelected(new Set())}>{L('Cancel', '取消')}</Button>
                  <Button size="small" color="error" variant="outlined" startIcon={<DeleteOutline />} onClick={() => setConfirm(true)} disabled={busy} data-testid="studio-media-delete">
                    {L('Delete', '删除')}
                  </Button>
                </>
              ) : (
                <>
                  <Typography sx={{ fontWeight: 700, flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                    {title}
                    <Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 1 }}>{L(`${list.length} files`, `${list.length} 个文件`)}</Typography>
                  </Typography>
                  {list.length > 0 && (
                    <Button size="small" color="inherit" onClick={() => setSelected(new Set(list.map((f) => f.ref)))}>
                      {L('Select all', '全选')}
                    </Button>
                  )}
                  <Button size="small" variant="contained" disableElevation startIcon={<CloudUploadOutlined />} onClick={() => setUpload({ folder: uploadFolder })} disabled={busy} data-testid="studio-media-upload">
                    {L('Upload images', '上传图片')}
                  </Button>
                </>
              )}
            </Box>
            {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}

            {list.length === 0 ? (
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
              {L('Tagging, grouping and other tools are in the ', '标注、分组等更多工具在')}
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
