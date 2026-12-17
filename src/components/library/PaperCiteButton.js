import React, { useMemo, useState } from 'react';
import {
  Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Tab, Tabs, Tooltip, Typography,
} from '@mui/material';
import { FormatQuote } from '@mui/icons-material';
import { uiPair } from '../../lib/uiLanguages';
import { useRegion } from '../../contexts/RegionContext';
import { paperCitations } from '../../lib/paperCitation';

/**
 * Small quote icon on a library row: opens the paper's APA / BibTeX to copy.
 * Used on /papers rows, /templates rows and the homepage SP-Scheme cards.
 */
export default function PaperCiteButton({ paper, sx }) {
  const { language } = useRegion();
  const L = (en, zh) => uiPair(language, en, zh);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('apa');
  const [copied, setCopied] = useState('');
  const cites = useMemo(() => (open ? paperCitations(paper) : null), [open, paper]);
  if (!paper?.title) return null;

  const text = cites?.[tab] || '';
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
      <Tooltip title={L('Cite', '引用')}>
        <IconButton
          size="small"
          onClick={() => { setOpen(true); setCopied(''); }}
          aria-label={L('Cite this paper', '引用这篇论文')}
          data-testid="paper-cite"
          sx={{ color: 'text.secondary', '&:hover': { color: 'primary.main' }, ...sx }}
        >
          <FormatQuote fontSize="small" />
        </IconButton>
      </Tooltip>
      {open && (
        <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
          <DialogTitle sx={{ pb: 1 }}>{L('Cite this paper', '引用这篇论文')}</DialogTitle>
          <DialogContent dividers>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{paper.title}</Typography>
            <Tabs value={tab} onChange={(_, v) => { setTab(v); setCopied(''); }} sx={{ mb: 1.5, minHeight: 40 }}>
              <Tab value="apa" label="APA" sx={{ minHeight: 40 }} />
              <Tab value="bibtex" label="BibTeX" sx={{ minHeight: 40 }} />
            </Tabs>
            <Box sx={{ position: 'relative' }}>
              <Box
                component="pre"
                data-testid={`paper-citation-${tab}`}
                sx={{
                  m: 0, p: 1.5, pb: 5, bgcolor: 'action.hover', borderRadius: 1, fontSize: 12.5, lineHeight: 1.55,
                  whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: tab === 'bibtex' ? 'monospace' : 'inherit',
                }}
              >
                {text}
              </Box>
              <Button size="small" onClick={copy} sx={{ position: 'absolute', right: 6, bottom: 6 }}>
                {copied === tab ? L('Copied', '已复制') : L(`Copy ${tab === 'apa' ? 'APA' : 'BibTeX'}`, `复制 ${tab === 'apa' ? 'APA' : 'BibTeX'}`)}
              </Button>
            </Box>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
              {L('Made from the library record; check volume and pages against the journal.', '由论文库信息生成；卷号和页码请以期刊为准。')}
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
      )}
    </>
  );
}
