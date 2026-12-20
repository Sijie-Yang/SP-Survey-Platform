import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography,
} from '@mui/material';
import { listStudioVersions } from '../../lib/studioData';
import { useL } from './studioUi';

function when(value, locale) {
  const t = new Date(value || '');
  return Number.isFinite(t.getTime())
    ? t.toLocaleString(locale, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '';
}

/**
 * Every published version with its time, newest first, and one Restore per
 * row. Restore asks once, then `onRestore(version)` runs and resolves to
 * `{ success, error }` with the error already worded for the researcher.
 */
export default function StudioVersionsDialog({ open, projectId, liveVersion, hasChanges, onClose, onRestore }) {
  const L = useL();
  const [versions, setVersions] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [asking, setAsking] = useState(null);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    setVersions(null);
    setLoadError('');
    setAsking(null);
    setError('');
    listStudioVersions(projectId)
      .then((rows) => { if (alive) setVersions(rows); })
      .catch((err) => { if (alive) setLoadError(String(err?.message || err)); });
    return () => { alive = false; };
  }, [open, projectId, liveVersion]);

  const restore = async () => {
    setRestoring(true);
    setError('');
    const result = await onRestore(asking);
    setRestoring(false);
    if (result?.success) { setAsking(null); onClose(); } else setError(result?.error || L('Restoring failed.', '恢复失败。'));
  };

  const close = () => { if (!restoring) onClose(); };

  return (
    <>
      <Dialog open={open && asking === null} onClose={close} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{L('Version history', '历史版本')}</DialogTitle>
        <DialogContent data-testid="studio-versions">
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {L('Every time you publish, a version is kept here.', '每次发布都会在这里留一个版本。')}
          </Typography>
          {loadError && <Alert severity="error">{L(`Could not read the versions: ${loadError}`, `读不到历史版本：${loadError}`)}</Alert>}
          {!versions && !loadError && <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}><CircularProgress size={28} /></Box>}
          {versions && versions.length === 0 && (
            <Typography variant="body2">{L('Nothing published yet.', '还没有发布过。')}</Typography>
          )}
          {versions?.map((v) => {
            const live = v.version === liveVersion;
            return (
              <Box
                key={v.version}
                data-testid={`studio-version-${v.version}`}
                sx={{ display: 'flex', alignItems: 'center', gap: 1.5, py: 1, borderTop: '1px solid', borderColor: 'divider' }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    v{v.version}
                    {live && (
                      <Typography component="span" variant="body2" color="success.main" sx={{ fontWeight: 600 }}>
                        {L(' · participants see this', ' · 参与者正在用')}
                      </Typography>
                    )}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">{when(v.publishedAt, L('en-US', 'zh-CN'))}</Typography>
                </Box>
                {live && hasChanges && v.restorable && (
                  // The draft has changes participants do not see (an AI change gone wrong, say): back to what they see.
                  <Button size="small" variant="outlined" onClick={() => setAsking(v.version)} data-testid="studio-version-discard">{L('Discard draft changes', '丢弃草稿改动')}</Button>
                )}
                {!live && (v.restorable ? (
                  <Button size="small" variant="outlined" onClick={() => setAsking(v.version)}>{L('Restore', '恢复')}</Button>
                ) : (
                  <Typography variant="caption" color="text.secondary">{L('Too old to restore', '太旧，不能恢复')}</Typography>
                ))}
              </Box>
            );
          })}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={close} color="inherit">{L('Close', '关闭')}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={open && asking !== null} onClose={() => { if (!restoring) setAsking(null); }} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>
          {asking === liveVersion
            ? L(`Go back to v${asking}?`, `草稿回到 v${asking}？`)
            : L(`Restore v${asking}?`, `恢复 v${asking}？`)}
        </DialogTitle>
        <DialogContent data-testid="studio-restore-confirm">
          {asking === liveVersion ? (
            <Typography variant="body2" component="ul" sx={{ pl: 2.5, m: 0, '& li': { mb: 0.75 } }}>
              <li>{L(`The draft becomes v${asking} again, the version participants see. The changes you have not published are thrown away.`, `草稿换回 v${asking}，也就是参与者正在用的版本。还没发布的修改会被丢掉。`)}</li>
              <li>{L('Participants see no difference: it is kept as a new version with the same content.', '参与者看到的内容不变：它会以相同内容记成一个新版本。')}</li>
              <li>{L('Responses you have received and the other versions stay.', '已经收到的回答和其他版本都会保留。')}</li>
            </Typography>
          ) : (
          <Typography variant="body2" component="ul" sx={{ pl: 2.5, m: 0, '& li': { mb: 0.75 } }}>
            <li>{L(`v${asking} is published again as a new version. New participants get it right away.`, `v${asking} 会重新发布成一个新版本，新参与者马上看到它。`)}</li>
            <li>
              {hasChanges
                ? L('Your current draft is replaced, including the changes you have not published.', '你现在的草稿会被替换，包括还没发布的修改。')
                : L('Your current draft is replaced by it.', '你现在的草稿会被它替换。')}
            </li>
            <li>{L('Responses you have received and the other versions stay.', '已经收到的回答和其他版本都会保留。')}</li>
          </Typography>
          )}
          {error && <Alert severity="error" sx={{ mt: 1.5 }}>{error}</Alert>}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setAsking(null)} color="inherit" disabled={restoring}>{L('Cancel', '取消')}</Button>
          <Button variant="contained" onClick={restore} disabled={restoring} data-testid="studio-restore-go">
            {restoring
              ? L('Restoring…', '正在恢复…')
              : (asking === liveVersion ? L('Discard changes', '丢弃改动') : L('Restore and publish', '恢复并发布'))}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
