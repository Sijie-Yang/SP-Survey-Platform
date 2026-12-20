import React, { useEffect, useState } from 'react';
import { Badge, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Drawer, IconButton, TextField, Tooltip, Typography } from '@mui/material';
import { AdsClick, ChatBubbleOutline, Close } from '@mui/icons-material';
import { useRegion } from '../../contexts/RegionContext';
import { pointedLabel } from '../../lib/spSitePick';
import { commentWhere } from '../../lib/sharedChat';
import { useL } from './studioUi';

function when(iso, language) {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  try {
    return new Date(t).toLocaleString(/^en/i.test(String(language || '')) ? 'en-GB' : 'zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

/**
 * Comments on a study: their own place, apart from the AI chat. A button in the study header with
 * the number of open comments opens a side panel listing them (who, what, where on the page); each
 * can be handed to the AI or resolved. A new comment starts from the preview's "评论" button: the
 * place clicked comes here as `picked`, and a small box asks for the words.
 *
 * `api` is filled by the study's assistant (the comments are kept with the study's conversation).
 */
export default function StudioComments({ comments = [], api, picked = null, onPickedDone, onAskedAi }) {
  const L = useL();
  const { language } = useRegion();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (picked) { setText(''); setError(''); } }, [picked]);

  const save = async () => {
    const words = text.trim();
    if (!words || !picked || !api?.current?.add) return;
    setSaving(true);
    setError('');
    const result = await Promise.resolve(api.current.add(words, [picked])).catch((e) => ({ success: false, error: e?.message }));
    setSaving(false);
    if (result?.success) {
      onPickedDone?.();
      setOpen(true);
    } else {
      setError(L('The comment could not be saved. Try again.', '评论没存上，请再试一次。'));
    }
  };
  const handToAi = (comment) => {
    api?.current?.handToAi?.(comment);
    setOpen(false);
    onAskedAi?.();
  };

  const count = comments.length;
  return (
    <>
      <Tooltip title={L('Comments', '评论')}>
        <IconButton onClick={() => setOpen(true)} aria-label={L('Comments', '评论')} data-testid="studio-comments-button">
          <Badge badgeContent={count} color="warning" max={99}>
            <ChatBubbleOutline />
          </Badge>
        </IconButton>
      </Tooltip>

      <Drawer anchor="right" open={open} onClose={() => setOpen(false)} PaperProps={{ sx: { width: { xs: '100%', sm: 380 } } }}>
        <Box data-testid="studio-comments" sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, py: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
            <ChatBubbleOutline fontSize="small" color="action" />
            <Typography sx={{ fontWeight: 700, flex: 1 }}>{L(`Comments (${count})`, `评论（${count}）`)}</Typography>
            <IconButton size="small" onClick={() => setOpen(false)} aria-label={L('Close', '关闭')}><Close fontSize="small" /></IconButton>
          </Box>
          <Box sx={{ flex: 1, overflowY: 'auto', p: 2, display: 'flex', flexDirection: 'column', gap: 1.25 }}>
            {!count && (
              <Typography variant="body2" color="text.secondary" data-testid="studio-comments-empty">
                {L('No open comments. To leave one, press "Comment" above the survey preview and click a place on the page.', '还没有评论。要留评论，在问卷预览上方按"评论"，再点页面上的地方。')}
              </Typography>
            )}
            {comments.map((comment) => (
              <Box key={comment.id} data-testid="studio-comment" sx={{ p: 1.25, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, mb: 0.25 }}>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>{comment.author?.name || L('Someone', '有人')}</Typography>
                  <Typography variant="caption" color="text.secondary">{when(comment.createdAt, language)}</Typography>
                </Box>
                <Typography variant="body2" sx={{ wordBreak: 'break-word', whiteSpace: 'pre-wrap' }}>{comment.text}</Typography>
                {commentWhere(comment, pointedLabel, language) ? (
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 0.5 }}>
                    <AdsClick sx={{ fontSize: 12 }} />
                    {commentWhere(comment, pointedLabel, language)}
                  </Typography>
                ) : null}
                <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                  <Button size="small" variant="outlined" onClick={() => handToAi(comment)} disabled={!api?.current?.handToAi} data-testid="studio-comment-ai">
                    {L('Ask AI to fix', '让 AI 改')}
                  </Button>
                  <Button size="small" color="inherit" onClick={() => api?.current?.resolve?.(comment.id)} data-testid="studio-comment-resolve">
                    {L('Resolve', '解决')}
                  </Button>
                </Box>
              </Box>
            ))}
          </Box>
        </Box>
      </Drawer>

      <Dialog open={Boolean(picked)} onClose={() => !saving && onPickedDone?.()} fullWidth maxWidth="xs">
        <DialogTitle sx={{ pb: 1 }}>{L('Leave a comment', '留评论')}</DialogTitle>
        <DialogContent>
          {picked && (
            <Typography variant="body2" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 1.5 }} data-testid="studio-comment-where">
              <AdsClick sx={{ fontSize: 14 }} />
              {pointedLabel(picked, language)}
            </Typography>
          )}
          <TextField
            autoFocus
            fullWidth
            multiline
            minRows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={L('What do you want to say about it?', '想说什么？')}
            inputProps={{ 'data-testid': 'studio-comment-text', maxLength: 2000 }}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save(); }}
          />
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            {L('Everyone on this study sees it. The AI does not, until someone presses "Ask AI to fix".', '研究里的所有人都看得到。AI 看不到，除非有人点"让 AI 改"。')}
          </Typography>
          {error && <Typography variant="caption" color="error" sx={{ display: 'block', mt: 0.5 }}>{error}</Typography>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => onPickedDone?.()} disabled={saving}>{L('Cancel', '取消')}</Button>
          <Button variant="contained" onClick={save} disabled={!text.trim() || saving} data-testid="studio-comment-save">
            {L('Post', '发表')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
