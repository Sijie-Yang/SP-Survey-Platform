import React, { useState } from 'react';
import {
  Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Link, Tab, Tabs, Typography,
} from '@mui/material';
import { FormatQuote } from '@mui/icons-material';
import { uiPair } from '../lib/uiLanguages';
import { RECOMMENDED_PAPER } from '../lib/platformCitation';

/** Homepage "Cite" button: which paper to cite, with APA / BibTeX to copy. */
export default function HomeCiteButton({ language, sx }) {
  const L = (en, zh) => uiPair(language, en, zh);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('apa');
  const [copied, setCopied] = useState('');
  const text = RECOMMENDED_PAPER[tab];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(tab);
    } catch {
      setCopied('fail');
    }
  };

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
          <Typography variant="body2" sx={{ mb: 1.5 }}>
            {L('If SP-Survey helps your research, please cite ', '如果 SP-Survey 对你的研究有帮助，请引用 ')}
            <Link href={RECOMMENDED_PAPER.url} target="_blank" rel="noopener noreferrer">
              <i>{RECOMMENDED_PAPER.shortTitle}</i>
            </Link>
            {L('.', '。')}
          </Typography>
          <Tabs value={tab} onChange={(_, v) => { setTab(v); setCopied(''); }} sx={{ mb: 1, minHeight: 40 }}>
            <Tab value="apa" label="APA" sx={{ minHeight: 40 }} />
            <Tab value="bibtex" label="BibTeX" sx={{ minHeight: 40 }} />
          </Tabs>
          <Box
            component="pre"
            data-testid="home-citation-text"
            sx={{
              m: 0, p: 1.5, bgcolor: 'action.hover', borderRadius: 1, fontSize: 12.5, lineHeight: 1.55,
              whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: tab === 'bibtex' ? 'monospace' : 'inherit',
            }}
          >
            {text}
          </Box>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
            {L(
              'The SP-Survey platform paper is a manuscript under review. Its citation will be added here once it is published.',
              'SP-Survey 平台论文正在审稿中（manuscript under review），发表后会在这里补上引用。',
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
          <Button variant="contained" onClick={copy}>
            {copied === tab ? L('Copied', '已复制') : L(`Copy ${tab === 'apa' ? 'APA' : 'BibTeX'}`, `复制 ${tab === 'apa' ? 'APA' : 'BibTeX'}`)}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
