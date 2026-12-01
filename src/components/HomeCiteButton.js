import React, { useState } from 'react';
import {
  Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Link, Tab, Tabs, Typography,
} from '@mui/material';
import { FormatQuote } from '@mui/icons-material';
import { uiPair } from '../lib/uiLanguages';
import { ACCEPTED_PLATFORM_PAPER, PLATFORM_PAPER, RECOMMENDED_PAPER } from '../lib/platformCitation';

/**
 * Homepage "Cite" button: the platform paper (accepted, in press) first, then
 * Thermal comfort in sight for its methods, each with APA / BibTeX to copy.
 */
export default function HomeCiteButton({ language, sx }) {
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
      <Button
        variant="outlined"
        size="large"
        startIcon={<FormatQuote />}
        onClick={() => { setOpen(true); setCopied(''); }}
        sx={sx}
      >
        {L('Cite', '引用')}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{L('How to cite', '如何引用')}</DialogTitle>
        <DialogContent dividers>
          <Tabs value={tab} onChange={(_, v) => { setTab(v); setCopied(''); }} sx={{ mb: 1.5, minHeight: 40 }}>
            <Tab value="apa" label="APA" sx={{ minHeight: 40 }} />
            <Tab value="bibtex" label="BibTeX" sx={{ minHeight: 40 }} />
          </Tabs>
          <Typography variant="body2" sx={{ mb: 1 }}>
            {L('If SP-Survey helps your research, please cite the platform paper, ', '如果 SP-Survey 对你的研究有帮助，请引用平台论文，')}
            {L('accepted for publication in ', '已被 ')}
            <i>{PLATFORM_PAPER.journal}</i>
            {L(' (in press):', ' 接收（in press）：')}
          </Typography>
          {block('platform', ACCEPTED_PLATFORM_PAPER)}
          <Typography variant="body2" sx={{ mt: 2.5, mb: 1 }}>
            {L('If you use its related methods, please also cite ', '如果用到相关方法，也请引用 ')}
            <Link href={RECOMMENDED_PAPER.url} target="_blank" rel="noopener noreferrer">
              <i>{RECOMMENDED_PAPER.shortTitle}</i>
            </Link>
            {L(':', '：')}
          </Typography>
          {block('methods', RECOMMENDED_PAPER)}
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
            {L(
              'Volume, pages and DOI of the platform paper will be added here once it is out.',
              '平台论文正式出版后，会在这里补上卷期、页码和 DOI。',
            )}
          </Typography>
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
