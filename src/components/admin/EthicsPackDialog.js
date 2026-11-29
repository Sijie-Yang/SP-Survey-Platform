import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { DescriptionOutlined, PictureAsPdfOutlined } from '@mui/icons-material';
import { useRegion } from '../../contexts/RegionContext';
import { uiPair } from '../../lib/uiLanguages';
import { buildEthicsPack, ethicsApprovalSentence, ethicsApprovalSetting, readEthicsApproval } from '../../lib/ethicsPack';
import { downloadEthicsPackDocx, printEthicsPackPdf } from '../../lib/ethicsPackDownload';

const CONTACT_KEY = 'sp_ethics_pack_contact';

function readContact() {
  try {
    const value = JSON.parse(localStorage.getItem(CONTACT_KEY) || '{}');
    return { name: value.name || '', institution: value.institution || '', email: value.email || '' };
  } catch {
    return { name: '', institution: '', email: '' };
  }
}

function writeContact(value) {
  try { localStorage.setItem(CONTACT_KEY, JSON.stringify(value)); } catch { /* private mode */ }
}

/**
 * Ethics: export the application pack (Word / PDF) for the researcher's own
 * ethics committee, and record the committee's approval afterwards.
 *
 * `onSaveApproval(value)` saves the survey setting `ethics` (undefined clears
 * it) and may return `{ success, error }`.
 * The investigator's name, institution and email stay in this browser: they
 * are only written into the documents.
 */
export default function EthicsPackDialog({ open, onClose, project, config, onSaveApproval }) {
  const { language } = useRegion();
  const L = (en, zh) => uiPair(language, en, zh);
  const [contact, setContact] = useState(readContact);
  const [docLang, setDocLang] = useState(language === 'zh' ? 'zh' : 'en');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const saved = readEthicsApproval(config);
  const [approval, setApproval] = useState({ committee: saved?.committee || '', reference: saved?.reference || '' });
  const [approvalNote, setApprovalNote] = useState('');

  useEffect(() => {
    if (!open) return;
    const current = readEthicsApproval(config);
    setApproval({ committee: current?.committee || '', reference: current?.reference || '' });
    setApprovalNote('');
    setError('');
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const pack = useMemo(
    () => (open ? buildEthicsPack({ project, config, lang: docLang, investigator: contact }) : null),
    [open, project, config, docLang, contact],
  );

  const contactField = (key) => ({
    value: contact[key],
    onChange: (e) => setContact({ ...contact, [key]: e.target.value }),
    onBlur: () => writeContact(contact),
    size: 'small',
    fullWidth: true,
  });

  const run = async (kind) => {
    setError('');
    setBusy(kind);
    writeContact(contact);
    try {
      if (kind === 'docx') await downloadEthicsPackDocx(pack);
      else await printEthicsPackPdf(pack);
    } catch (e) {
      setError(L(`Export failed: ${e.message}`, `导出失败：${e.message}`));
    } finally {
      setBusy('');
    }
  };

  const saveApproval = async () => {
    setApprovalNote('');
    const value = ethicsApprovalSetting(approval);
    const result = await onSaveApproval(value);
    if (result && result.success === false) {
      setApprovalNote(result.error || L('Saving failed.', '保存失败。'));
      return;
    }
    setApprovalNote(value ? 'saved' : 'cleared');
  };

  const savedNow = readEthicsApproval({ ethics: ethicsApprovalSetting(approval) });
  const changed = JSON.stringify(ethicsApprovalSetting(approval) || null) !== JSON.stringify(saved ? ethicsApprovalSetting(saved) : null);
  const surveyLang = /^zh/i.test(config?.locale || '') ? 'zh' : 'en';

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{L('Ethics application', '伦理审批')}</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }} data-testid="ethics-pack-dialog">
        <Box>
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{L('1. Export the application documents', '1. 导出申请材料')}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {L(
              'A formal document written from this survey: study summary, procedure, every question, sample images, a draft consent form, data storage, and the estimated duration. Hand it to your own ethics committee (IRB). Highlighted [brackets] are for you to fill in.',
              '根据这份问卷自动生成的正式文件：研究概要、流程、全部题目、图片样例、知情同意书草稿、数据存储说明和预计用时。交给你所在机构的伦理委员会（IRB）。黄色[方括号]是要你自己填的内容。',
            )}
          </Typography>
        </Box>
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
          <TextField label={L('Principal investigator (optional)', '研究负责人（可不填）')} {...contactField('name')} />
          <TextField label={L('Email (optional)', '邮箱（可不填）')} {...contactField('email')} />
          <TextField label={L('Institution and department (optional)', '单位和院系（可不填）')} {...contactField('institution')} sx={{ gridColumn: { sm: '1 / -1' } }} />
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
          <Typography variant="body2" color="text.secondary">{L('Document language', '文件语言')}</Typography>
          <ToggleButtonGroup size="small" exclusive value={docLang} onChange={(_, v) => v && setDocLang(v)}>
            <ToggleButton value="en" sx={{ px: 1.5, py: 0.25 }}>English</ToggleButton>
            <ToggleButton value="zh" sx={{ px: 1.5, py: 0.25 }}>中文</ToggleButton>
          </ToggleButtonGroup>
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button variant="contained" startIcon={busy === 'docx' ? <CircularProgress size={16} color="inherit" /> : <DescriptionOutlined />} disabled={Boolean(busy)} onClick={() => run('docx')} data-testid="ethics-pack-docx">
            {L('Download Word', '下载 Word')}
          </Button>
          <Button variant="outlined" startIcon={busy === 'pdf' ? <CircularProgress size={16} color="inherit" /> : <PictureAsPdfOutlined />} disabled={Boolean(busy)} onClick={() => run('pdf')} data-testid="ethics-pack-pdf">
            {L('Save as PDF', '存为 PDF')}
          </Button>
        </Box>
        <Typography variant="caption" color="text.secondary" sx={{ mt: -1 }}>
          {L('PDF opens the print window: choose "Save as PDF" as the printer.', 'PDF 会打开打印窗口：打印机选“存储为 PDF”即可。')}
        </Typography>
        {error && <Alert severity="error">{error}</Alert>}
        <Alert severity="info" icon={false} sx={{ py: 0.5 }}>
          {L(
            'SP-Survey does not review or approve research. The documents are drafts for your committee, not an approval or a certificate.',
            'SP-Survey 不审查、也不批准研究。导出的是交给伦理委员会的草稿材料，不是批准，也不是证书。',
          )}
        </Alert>

        <Divider />

        <Box>
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{L('2. After approval: record it', '2. 获批后：登记批准号')}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {L(
              'Participants then see it under the consent question, and the Methods text uses it. The platform does not check it: make sure it is exactly what your committee issued.',
              '登记后，参与者会在同意题下方看到它，Methods 文字也会写上。平台不核实这个号码，请确保与伦理委员会签发的一致。',
            )}
          </Typography>
        </Box>
        <TextField size="small" fullWidth label={L('Ethics committee', '伦理委员会')} placeholder={L('e.g. NUS Institutional Review Board', '例如：某某大学伦理审查委员会')}
          value={approval.committee} onChange={(e) => setApproval({ ...approval, committee: e.target.value })} inputProps={{ maxLength: 200 }} />
        <TextField size="small" fullWidth label={L('Approval reference', '批准号')} placeholder="NUS-IRB-2026-123"
          value={approval.reference} onChange={(e) => setApproval({ ...approval, reference: e.target.value })} inputProps={{ maxLength: 80 }} />
        {savedNow && (
          <Typography variant="body2" sx={{ bgcolor: 'action.hover', borderRadius: 1, px: 1.5, py: 1 }} data-testid="ethics-approval-preview">
            {L('Participants will see: ', '参与者会看到：')}{ethicsApprovalSentence(savedNow, surveyLang)}
          </Typography>
        )}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <Button variant="outlined" onClick={saveApproval} disabled={!changed} data-testid="ethics-approval-save">
            {savedNow || !saved ? L('Save', '保存') : L('Remove', '删除登记')}
          </Button>
          {approvalNote === 'saved' && <Typography variant="body2" color="success.main">{L('Saved. If the survey uses published versions, publish again to show it to participants.', '已保存。如果问卷用了版本发布，重新发布后参与者才能看到。')}</Typography>}
          {approvalNote === 'cleared' && <Typography variant="body2" color="text.secondary">{L('Removed.', '已删除。')}</Typography>}
          {approvalNote && approvalNote !== 'saved' && approvalNote !== 'cleared' && <Typography variant="body2" color="error">{approvalNote}</Typography>}
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} variant="contained">{L('Done', '完成')}</Button>
      </DialogActions>
    </Dialog>
  );
}
