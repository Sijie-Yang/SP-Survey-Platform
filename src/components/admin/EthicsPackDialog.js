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
import { CheckCircleOutline, DescriptionOutlined, VisibilityOutlined } from '@mui/icons-material';
import { useRegion } from '../../contexts/RegionContext';
import { uiPair } from '../../lib/uiLanguages';
import { buildEthicsPack, ethicsApprovalSentence, ethicsApprovalSetting, readEthicsApproval } from '../../lib/ethicsPack';
import { downloadEthicsPackDocx, openEthicsPackPreview } from '../../lib/ethicsPackDownload';
import { surveyShareUrl } from '../../lib/publicSlug';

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
 * Ethics: export the application pack (Word, with a preview that saves as
 * PDF) for the researcher's own ethics committee, and record the committee's
 * approval afterwards.
 *
 * `onSaveApproval(value)` saves the survey setting `ethics` (undefined clears
 * it) and may return `{ success, error }`. The approval saves when the
 * researcher leaves a field or closes the dialog: there is no save button to
 * forget.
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

  const surveyUrl = surveyShareUrl(window.location.origin, project) || '';
  const pack = useMemo(
    () => (open ? buildEthicsPack({ project, config, lang: docLang, investigator: contact, surveyUrl }) : null),
    [open, project, config, docLang, contact, surveyUrl],
  );

  const contactField = (key) => ({
    value: contact[key],
    onChange: (e) => setContact({ ...contact, [key]: e.target.value }),
    onBlur: () => writeContact(contact),
    size: 'small',
    fullWidth: true,
  });

  const downloadWord = async () => {
    setError('');
    setBusy('docx');
    writeContact(contact);
    try {
      await downloadEthicsPackDocx(pack);
    } catch (e) {
      setError(L(`Export failed: ${e.message}`, `导出失败：${e.message}`));
    } finally {
      setBusy('');
    }
  };

  // Not async: the new tab must open inside the click, or the browser blocks it.
  const preview = () => {
    setError('');
    writeContact(contact);
    if (!openEthicsPackPreview(pack)) {
      setError(L('The browser blocked the preview tab. Allow pop-ups for this site and try again.', '浏览器拦截了预览标签页。请允许本站弹出窗口后再试。'));
    }
  };

  /** Save the approval if it differs from what is stored. */
  const saveApproval = async () => {
    const value = ethicsApprovalSetting(approval);
    const stored = readEthicsApproval(config);
    if (JSON.stringify(value || null) === JSON.stringify(stored ? ethicsApprovalSetting(stored) : null)) return;
    setApprovalNote('');
    const result = await onSaveApproval(value);
    if (result && result.success === false) {
      setApprovalNote(result.error || L('Saving failed.', '保存失败。'));
      return;
    }
    setApprovalNote(value ? 'saved' : 'cleared');
  };

  const close = () => {
    saveApproval();
    onClose();
  };

  const savedNow = readEthicsApproval({ ethics: ethicsApprovalSetting(approval) });
  const surveyLang = /^zh/i.test(config?.locale || '') ? 'zh' : 'en';

  return (
    <Dialog open={open} onClose={close} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{L('Ethics application', '伦理审批')}</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }} data-testid="ethics-pack-dialog">
        <Box>
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{L('1. Export the application documents', '1. 导出申请材料')}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {L(
              'A formal document written from this survey: study summary, procedure, every question, sample images, a draft consent form and how the data are stored. It is for your own ethics committee (IRB). Yellow [brackets] mark what only you know, such as the aim and the sample size.',
              '根据这份问卷自动生成的正式文件：研究概要、流程、全部题目、图片样例、知情同意书草稿和数据存储说明，用来交给你所在机构的伦理委员会（IRB）。黄色[方括号]是只有你知道的内容，比如研究目的和样本量。',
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
          <Button variant="contained" startIcon={busy === 'docx' ? <CircularProgress size={16} color="inherit" /> : <DescriptionOutlined />} disabled={Boolean(busy)} onClick={downloadWord} data-testid="ethics-pack-docx">
            {L('Download Word', '下载 Word')}
          </Button>
          <Button variant="outlined" startIcon={<VisibilityOutlined />} onClick={preview} data-testid="ethics-pack-preview">
            {L('Preview / save as PDF', '预览 / 存为 PDF')}
          </Button>
        </Box>
        <Typography variant="caption" color="text.secondary" sx={{ mt: -1 }}>
          {L('Fill in the yellow brackets in the Word file, then submit that. The preview opens in a new tab.', '在 Word 里把黄色方括号填好，再提交 Word 文件。预览会在新标签页打开。')}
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
              'Every participant page then shows it at the bottom, and the Methods text uses it. The platform does not check it: enter exactly what your committee issued. Leave both empty until you are approved.',
              '登记后，参与者页面底部会显示，Methods 文字也会写上。平台不核实这个号码，请照伦理委员会签发的原样填写。还没获批就都留空。',
            )}
          </Typography>
        </Box>
        <TextField size="small" fullWidth label={L('Ethics committee', '伦理委员会')} placeholder={L('e.g. NUS Institutional Review Board', '例如：某某大学伦理审查委员会')}
          value={approval.committee} onChange={(e) => setApproval({ ...approval, committee: e.target.value })} onBlur={saveApproval} inputProps={{ maxLength: 200 }} />
        <TextField size="small" fullWidth label={L('Approval reference', '批准号')} placeholder="NUS-IRB-2026-123"
          value={approval.reference} onChange={(e) => setApproval({ ...approval, reference: e.target.value })} onBlur={saveApproval} inputProps={{ maxLength: 80 }} />
        {savedNow && (
          <Typography variant="body2" sx={{ bgcolor: 'action.hover', borderRadius: 1, px: 1.5, py: 1 }} data-testid="ethics-approval-preview">
            {L('Participants will see: ', '参与者会看到：')}{ethicsApprovalSentence(savedNow, surveyLang)}
          </Typography>
        )}
        {approvalNote === 'saved' && (
          <Typography variant="body2" color="success.main" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }} data-testid="ethics-approval-saved">
            <CheckCircleOutline fontSize="small" />
            {L('Saved. If the survey is already published, publish again so participants see it.', '已保存。如果问卷已经发布，重新发布后参与者才能看到。')}
          </Typography>
        )}
        {approvalNote === 'cleared' && <Typography variant="body2" color="text.secondary">{L('Removed.', '已删除登记。')}</Typography>}
        {approvalNote && approvalNote !== 'saved' && approvalNote !== 'cleared' && <Typography variant="body2" color="error">{approvalNote}</Typography>}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={close} variant="contained">{L('Done', '完成')}</Button>
      </DialogActions>
    </Dialog>
  );
}
