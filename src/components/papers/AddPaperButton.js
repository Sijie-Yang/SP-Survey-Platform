import React, { useRef, useState } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography,
} from '@mui/material';
import { AttachFile, PostAdd } from '@mui/icons-material';
import { uiPair } from '../../lib/uiLanguages';
import { getR2ServerUrl } from '../../lib/r2';

export const MAX_PDF_MB = 20;

/** "10.xxxx/…" or a doi.org link → the DOI; anything else is a title. */
export function splitDoiOrTitle(input) {
  const s = String(input || '').trim();
  const doi = s.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '').trim();
  return /^10\.\d{4,9}\/\S+$/.test(doi) ? { doi, title: '' } : { doi: '', title: s };
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * /papers "Add a paper": anyone suggests a paper (DOI or title, optional PDF,
 * note, email). It goes to the admin candidate list for review; no account.
 */
export default function AddPaperButton({ language, sx }) {
  const L = (en, zh) => uiPair(language, en, zh);
  const [open, setOpen] = useState(false);
  const [paper, setPaper] = useState('');
  const [note, setNote] = useState('');
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [pdf, setPdf] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);
  const fileRef = useRef(null);

  const reset = () => {
    setPaper(''); setNote(''); setEmail(''); setWebsite(''); setPdf(null); setError(''); setDone(null);
  };

  const pickPdf = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      setError(L('Please choose a PDF file.', '请选择 PDF 文件。'));
      return;
    }
    if (file.size > MAX_PDF_MB * 1024 * 1024) {
      setError(L(`PDF is larger than ${MAX_PDF_MB} MB.`, `PDF 超过 ${MAX_PDF_MB} MB。`));
      return;
    }
    setError('');
    setPdf(file);
  };

  const submit = async () => {
    const { doi, title } = splitDoiOrTitle(paper);
    if (!doi && !title) {
      setError(L('Enter the DOI or the title of the paper.', '请填写论文的 DOI 或标题。'));
      return;
    }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError(L('Email address is not valid.', '邮箱格式不对。'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const body = { doi, title, note: note.trim(), email: email.trim(), website };
      if (pdf) body.pdf = { name: pdf.name, data: await fileToBase64(pdf) };
      const res = await fetch(`${getR2ServerUrl()}/api/paper-suggest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || `HTTP ${res.status}`);
      setDone(data);
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button variant="outlined" size="small" startIcon={<PostAdd />} onClick={() => { reset(); setOpen(true); }} sx={sx}>
        {L('Add a paper', '添加论文')}
      </Button>
      <Dialog open={open} onClose={() => !busy && setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{L('Add a paper to the library', '向论文库添加论文')}</DialogTitle>
        <DialogContent dividers>
          {done ? (
            <Alert severity="success" data-testid="add-paper-done">
              {done.result === 'already_listed'
                ? L('This paper is already in the library. Thank you!', '这篇论文已经在论文库里了，谢谢！')
                : L('Thank you! We will check the paper and add it to the library.', '谢谢！我们审核后会把它加入论文库。')}
              {done.title ? <Box component="div" sx={{ mt: 0.5, fontWeight: 600 }}>{done.title}</Box> : null}
            </Alert>
          ) : (
            <Stack spacing={2}>
              <Typography variant="body2" color="text.secondary">
                {L(
                  'Know a perception study that is missing? Send it here. No account needed; we review every suggestion before it appears.',
                  '发现论文库缺了某篇感知研究？在这里提交即可，无需注册；每篇都会先经过审核再显示。',
                )}
              </Typography>
              <TextField
                label={L('DOI or paper title', 'DOI 或论文标题')}
                placeholder="10.1016/j.landurbplan.2025.105000"
                value={paper}
                onChange={(e) => setPaper(e.target.value)}
                required
                fullWidth
                size="small"
                autoFocus
              />
              <Box>
                <input ref={fileRef} type="file" accept="application/pdf,.pdf" hidden onChange={pickPdf} />
                <Button size="small" startIcon={<AttachFile />} onClick={() => fileRef.current?.click()}>
                  {pdf ? pdf.name : L('Attach PDF (optional)', '附上 PDF（可选）')}
                </Button>
                {pdf && (
                  <Button size="small" color="inherit" onClick={() => setPdf(null)}>{L('Remove', '移除')}</Button>
                )}
              </Box>
              <TextField
                label={L('Note (optional)', '备注（可选）')}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                fullWidth
                size="small"
                multiline
                minRows={2}
              />
              <TextField
                label={L('Your email (optional, only if we have questions)', '你的邮箱（可选，有问题时联系你）')}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                fullWidth
                size="small"
                type="email"
              />
              {/* Left empty by people; bots fill it. */}
              <Box sx={{ position: 'absolute', left: -10000, width: 1, height: 1, overflow: 'hidden' }} aria-hidden="true">
                <input tabIndex={-1} autoComplete="off" name="website" value={website} onChange={(e) => setWebsite(e.target.value)} />
              </Box>
              {error && <Alert severity="error">{error}</Alert>}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          {done ? (
            <>
              <Button onClick={reset}>{L('Add another', '再添加一篇')}</Button>
              <Button variant="contained" onClick={() => setOpen(false)}>{L('Close', '关闭')}</Button>
            </>
          ) : (
            <>
              <Button onClick={() => setOpen(false)} disabled={busy}>{L('Cancel', '取消')}</Button>
              <Button variant="contained" onClick={submit} disabled={busy || !paper.trim()}>
                {busy ? L('Sending…', '提交中…') : L('Submit', '提交')}
              </Button>
            </>
          )}
        </DialogActions>
      </Dialog>
    </>
  );
}
