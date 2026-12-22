import React, { useEffect, useState } from 'react';
import {
  Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Stack, Tooltip, Typography,
} from '@mui/material';
import { CheckCircle, ContentCopy, Download, Image as ImageIcon, IosShare } from '@mui/icons-material';
import { uiPair } from '../../lib/uiLanguages';
import { useRegion } from '../../contexts/RegionContext';
import { canvasToBlob, drawSharePoster } from '../../lib/sharePoster';

/**
 * Share a link two ways: copy the link (Slack, email: they show a card for it), or a picture
 * with a QR code (WeChat and other apps that show no card for a pasted link).
 * `poster`: { title, byline, badge, imageUrl, scanLabel } for the picture.
 */
export default function SharePosterDialog({ open, onClose, url, poster, heading, fileName = 'sp-survey-share', extraActions = null }) {
  const { language } = useRegion();
  const L = (en, zh) => uiPair(language, en, zh);
  const [copied, setCopied] = useState('');
  const [image, setImage] = useState(null); // { src, blob }
  const [failed, setFailed] = useState(false);

  const title = poster?.title || '';
  const byline = poster?.byline || '';
  const badge = poster?.badge || '';
  const imageUrl = poster?.imageUrl || '';
  const scanLabel = poster?.scanLabel || L('Scan to open', '扫码打开');
  const scanHint = L('Or open the link in a browser', '或在浏览器里打开链接');

  useEffect(() => {
    if (!open || !url) return undefined;
    let cancelled = false;
    setImage(null);
    setFailed(false);
    setCopied('');
    drawSharePoster({ url, title, byline, badge, imageUrl, scanLabel, scanHint })
      .then(async (canvas) => {
        const blob = await canvasToBlob(canvas);
        if (cancelled) return;
        if (!blob) { setFailed(true); return; }
        setImage({ src: URL.createObjectURL(blob), blob });
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [open, url, title, byline, badge, imageUrl, scanLabel, scanHint]);
  useEffect(() => () => { if (image?.src) URL.revokeObjectURL(image.src); }, [image]);

  const copyLink = async () => {
    try { await navigator.clipboard.writeText(url); setCopied('link'); } catch { setCopied('fail'); }
  };
  const canCopyImage = typeof window !== 'undefined' && typeof window.ClipboardItem === 'function' && !!navigator.clipboard?.write;
  const copyImage = async () => {
    try {
      await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': image.blob })]);
      setCopied('image');
    } catch { setCopied('fail'); }
  };
  const file = image ? new File([image.blob], `${fileName}.png`, { type: 'image/png' }) : null;
  const touch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)')?.matches;
  const canShareFile = Boolean(touch && file && navigator.canShare?.({ files: [file] }));
  const shareImage = async () => {
    try { await navigator.share({ files: [file], title }); } catch { /* closed by the person */ }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth onClick={(e) => e.stopPropagation()}>
      <DialogTitle sx={{ fontWeight: 700, pb: 1 }}>{heading || L('Share', '分享')}</DialogTitle>
      <DialogContent sx={{ pt: 0.5 }}>
        <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.5 }}>
          {L('Link: Slack, email and most apps show its title and picture.', '链接：Slack、邮件等会显示标题和图片。')}
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', bgcolor: 'action.hover', borderRadius: '8px', pl: 1.5, pr: 0.25, height: 36, mb: 2 }}>
          <Typography noWrap title={url} data-testid="share-dialog-url" sx={{ flex: 1, minWidth: 0, fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 13 }}>
            {url}
          </Typography>
          <Tooltip title={copied === 'link' ? L('Copied', '已复制') : L('Copy link', '复制链接')}>
            <IconButton size="small" onClick={copyLink} aria-label={L('Copy link', '复制链接')} data-testid="share-dialog-copy-link">
              {copied === 'link' ? <CheckCircle color="success" fontSize="small" /> : <ContentCopy fontSize="small" />}
            </IconButton>
          </Tooltip>
        </Box>
        <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.75 }}>
          {L('Picture with a QR code: for WeChat, where a pasted link shows no card.', '二维码分享图：发微信用（微信里粘贴链接不会显示卡片）。')}
        </Typography>
        <Box sx={{ borderRadius: 1, overflow: 'hidden', border: '1px solid', borderColor: 'divider', bgcolor: 'grey.50', minHeight: 160, display: 'grid', placeItems: 'center' }}>
          {image ? (
            <Box component="img" src={image.src} alt={L('Share picture', '分享图')} data-testid="share-dialog-poster" sx={{ display: 'block', width: '100%', maxHeight: '52vh', objectFit: 'contain' }} />
          ) : failed ? (
            <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>{L('The picture could not be made.', '分享图没能生成。')}</Typography>
          ) : <CircularProgress size={28} />}
        </Box>
        {copied === 'image' && (
          <Typography variant="caption" color="success.main" component="div" sx={{ mt: 0.75 }}>
            {L('Picture copied: paste it into the chat.', '图片已复制，到聊天里粘贴即可。')}
          </Typography>
        )}
        {copied === 'fail' && (
          <Typography variant="caption" color="error" component="div" sx={{ mt: 0.75 }}>
            {L('Could not copy. Save the picture instead.', '没能复制，请改用保存图片。')}
          </Typography>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, flexWrap: 'wrap', gap: 1 }}>
        <Stack direction="row" spacing={1} sx={{ flex: 1 }}>
          {canShareFile ? (
            <Button size="small" variant="contained" startIcon={<IosShare />} disabled={!image} onClick={shareImage}>
              {L('Share picture', '分享图片')}
            </Button>
          ) : (
            <Button size="small" variant="contained" startIcon={<Download />} disabled={!image} component="a" href={image?.src} download={`${fileName}.png`} data-testid="share-dialog-save">
              {L('Save picture', '保存图片')}
            </Button>
          )}
          {canCopyImage && !canShareFile && (
            <Button size="small" variant="outlined" startIcon={<ImageIcon />} disabled={!image} onClick={copyImage} data-testid="share-dialog-copy-image">
              {L('Copy picture', '复制图片')}
            </Button>
          )}
          {extraActions}
        </Stack>
        <Button onClick={onClose}>{L('Done', '完成')}</Button>
      </DialogActions>
    </Dialog>
  );
}
