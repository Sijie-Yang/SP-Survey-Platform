import React, { useState } from 'react';
import {
  Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Tab, Tabs, Typography,
} from '@mui/material';
import { FormatQuote } from '@mui/icons-material';
import { uiPair } from '../lib/uiLanguages';
import { PUBLISHED_PLATFORM_PAPER, PLATFORM_PAPER } from '../lib/platformCitation';

/**
 * "Cite" button: the platform paper (EPB 2026), with APA / BibTeX
 * to copy. Used on the homepage hero and, as "Cite the library", on the
 * /templates and /papers pages (same dialog, same citation).
 */
export default function HomeCiteButton({
  language, sx, label, size = 'large', variant = 'outlined', inline = false, 'data-testid': testId,
}) {
  const L = (en, zh) => uiPair(language, en, zh);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('apa');
  const [copied, setCopied] = useState('');
  const format = tab === 'apa' ? 'APA' : 'BibTeX';

  const copy = async (key, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(`${key}:${tab}`);
    } catch {
      setCopied('fail');
    }
  };

  const block = (key, paper) => (
    <Box sx={{ position: 'relative' }}>
      <Box
        component="pre"
        data-testid={`home-citation-${key}`}
        sx={{
          m: 0, p: 1.5, pb: 5, bgcolor: 'action.hover', borderRadius: 1, fontSize: 12.5, lineHeight: 1.55,
          whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: tab === 'bibtex' ? 'monospace' : 'inherit',
        }}
      >
        {paper[tab]}
      </Box>
      <Button
        size="small"
        onClick={() => copy(key, paper[tab])}
        sx={{ position: 'absolute', right: 6, bottom: 6 }}
      >
        {copied === `${key}:${tab}` ? L('Copied', '已复制') : L(`Copy ${format}`, `复制 ${format}`)}
      </Button>
    </Box>
  );

  return (
    <>
      {inline ? (
        // A text link inside a citation line ("[Cite]" on the homepage Core Paper).
        <Box
          component="button"
          type="button"
          onClick={() => { setOpen(true); setCopied(''); }}
          data-testid={testId}
          sx={{
            p: 0, m: 0, border: 0, bgcolor: 'transparent', color: 'inherit', font: 'inherit', cursor: 'pointer',
            textDecoration: 'underline', textDecorationColor: 'rgba(255,255,255,0.5)',
            '&:hover': { textDecorationColor: 'white' },
            ...sx,
          }}
        >
          {label || L('Cite', '引用')}
        </Box>
      ) : (
        <Button
          variant={variant}
          size={size}
          startIcon={<FormatQuote />}
          onClick={() => { setOpen(true); setCopied(''); }}
          sx={sx}
          data-testid={testId}
        >
          {label || L('Cite', '引用')}
        </Button>
      )}
      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{L('How to cite', '如何引用')}</DialogTitle>
        <DialogContent dividers>
          <Tabs value={tab} onChange={(_, v) => { setTab(v); setCopied(''); }} sx={{ mb: 1.5, minHeight: 40 }}>
            <Tab value="apa" label="APA" sx={{ minHeight: 40 }} />
            <Tab value="bibtex" label="BibTeX" sx={{ minHeight: 40 }} />
          </Tabs>
          <Typography variant="body2" sx={{ mb: 1 }}>
            {L('If SP-Survey helps your research, please cite the platform paper, published in ', '如果 SP-Survey 对你的研究有帮助，请引用平台论文，发表于 ')}
            <i>{PLATFORM_PAPER.journal}</i>
            {L(':', '：')}
          </Typography>
          {block('platform', PUBLISHED_PLATFORM_PAPER)}
        </DialogContent>
        <DialogActions>
          {copied === 'fail' && (
            <Typography variant="caption" color="error" sx={{ mr: 'auto', ml: 1 }}>
              {L('Copy failed; select the text instead.', '复制失败，请手动选中文本。')}
            </Typography>
          )}
          <Button onClick={() => setOpen(false)}>{L('Close', '关闭')}</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
