import SurveyQrCode from './SurveyQrCode';
import CustomSurveyLink from './CustomSurveyLink';
import { legacySurveyShareUrl, surveyShareUrl } from '../../lib/publicSlug';
import { isChineseLanguage, uiPair } from '../../lib/uiLanguages';
import ParameterLinks from './ParameterLinks';
import RecruitmentLinks from './RecruitmentLinks';
import SurveyPreflight from './SurveyPreflight';
import ProjectVersions from './ProjectVersions';
import { validateSurveyConfig } from '../../lib/designProtocol/validate';
import { markGuideProgress } from '../../lib/adminGuide';
import React, { useEffect, useState } from 'react';
import { Box, Typography, Alert, Button, Card, Collapse, IconButton, Paper, Tooltip, Dialog, DialogTitle, DialogContent, DialogActions, CardContent, Divider, List, ListItem, ListItemIcon, ListItemText } from '@mui/material';
import { ContentCopy, Launch, CheckCircle, Link as LinkIcon, OpenInNew, History, FactCheckOutlined, Tune, HelpOutline, GroupAdd } from '@mui/icons-material';
import { captureParamNames, normalizeConditions } from '../../lib/surveyRuntimeContext';
import { useRegion } from '../../contexts/RegionContext';
import { AdminPageHeader } from './AdminPageLayout';
import { ResultsPillToggle, resultsPillSx } from './ResultsWorkbenchChrome';
import OwnResponseSupabaseCard from './OwnResponseSupabaseCard';
export default function WebsiteSetup({
  currentProject,
  surveyConfig,
  hasUnsavedChanges = false,
  onReleased,
  onProjectUpdated,
}) {
  const {
    t,
    language
  } = useRegion();
  const zh = isChineseLanguage(language);
  const report = validateSurveyConfig(surveyConfig);
  const questions = (surveyConfig?.pages || []).flatMap(p => p.elements || []);
  const answerable = questions.filter(q => !['html', 'expression', 'image', 'mediadisplay'].includes(q.type));
  const issues = [...report.errors, ...report.warnings];
  const [copied, setCopied] = useState(false);
  const [shareDialog, setShareDialog] = useState(null);
  // The section open under the row of buttons: 'custom' (own link), 'qr', or none.
  const [section, setSection] = useState('');
  const [savedSlug, setSavedSlug] = useState(currentProject?.publicSlug || '');
  const hasParameterLinks = captureParamNames(surveyConfig).length > 0 || normalizeConditions(surveyConfig).length > 1;
  const shareTools = [['versions', uiPair(language, 'Versions & release', '版本与发布'), <History />], ['checks', uiPair(language, 'Pre-share checks', '分享前检查'), <FactCheckOutlined />], ...(hasParameterLinks ? [['parameters', uiPair(language, 'Parameter links', '参数链接'), <Tune />]] : []), ['recruitment', uiPair(language, 'Recruitment platform', '招募平台'), <GroupAdd />], ['help', uiPair(language, 'Sharing guide', '分享指南'), <HelpOutline />]];
  const origin = window.location.origin;
  useEffect(() => {
    setSavedSlug(currentProject?.publicSlug || '');
  }, [currentProject?.id, currentProject?.publicSlug]);
  const surveyUrl = currentProject ? surveyShareUrl(origin, { id: currentProject.id, publicSlug: savedSlug }) : null;
  const legacyUrl = currentProject ? legacySurveyShareUrl(origin, currentProject.id) : null;
  const copy = async text => {
    try {
      await navigator.clipboard.writeText(text);
      markGuideProgress(currentProject?.id, 'shared');
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      alert('Please copy the link manually.');
    }
  };
  return <Box>
      <AdminPageHeader icon={<LinkIcon />} title={t.shareYourLink} description={t.shareDescription} />
      {surveyUrl ? <>
        {/* One bar: the link, copy, open. */}
        <Box data-testid="share-link-bar" sx={{ display: 'flex', alignItems: 'center', gap: 0.5, pl: 1.75, pr: 0.75, py: 0.5, mb: 0.75, bgcolor: 'action.hover', borderRadius: 2, minWidth: 0 }}>
          <Box data-testid="share-link" sx={{ flex: 1, minWidth: 0, fontFamily: 'monospace', fontSize: '0.9rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{surveyUrl}</Box>
          <Tooltip title={copied ? t.shareCopied : t.shareCopyLink}>
            <IconButton aria-label={t.shareCopyLink} onClick={() => copy(surveyUrl)} color={copied ? 'success' : 'default'}>
              {copied ? <CheckCircle fontSize="small" /> : <ContentCopy fontSize="small" />}
            </IconButton>
          </Tooltip>
          <Tooltip title={t.shareOpenSurvey}>
            <IconButton aria-label={t.shareOpenSurvey} href={surveyUrl} target="_blank" rel="noopener noreferrer" onClick={() => markGuideProgress(currentProject.id, 'shared')}>
              <OpenInNew fontSize="small" />
            </IconButton>
          </Tooltip>
        </Box>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5, px: 0.25 }}>
          {currentProject.releaseManaged ? zh ? `当前发布 v${currentProject.publishedVersion} · 发布新版本后更新参与者问卷。` : `Live: v${currentProject.publishedVersion} · Publish a new version to update the survey.` : uiPair(language, 'Saved changes update the live survey.', '保存后即更新参与者问卷。')}
        </Typography>
        {/* One row of buttons of the same look: two open a section below, the rest open a window. */}
        <Box role="group" aria-label={t.shareYourLink} sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, mb: 1.5, '& .MuiButton-root': resultsPillSx }}>
          <ResultsPillToggle open={section === 'custom'} onChange={(on) => setSection(on ? 'custom' : '')} data-testid="share-custom-open">{t.shareCustomLink}</ResultsPillToggle>
          <ResultsPillToggle open={section === 'qr'} onChange={(on) => setSection(on ? 'qr' : '')} data-testid="share-qr-open">{uiPair(language, 'QR code', '二维码')}</ResultsPillToggle>
          {shareTools.filter(([id]) => id !== 'help').map(([id, label]) => <Button key={id} size="small" variant="outlined" color="inherit" aria-haspopup="dialog" onClick={() => setShareDialog(id)} sx={{ borderColor: 'divider' }}>{label}</Button>)}
          <OwnResponseSupabaseCard
            currentProject={currentProject}
            onSaved={(ownResponseSupabase) => onProjectUpdated?.({ ownResponseSupabase })}
          />
          <Tooltip title={uiPair(language, 'Sharing guide', '分享指南')}>
            <IconButton size="small" aria-label={uiPair(language, 'Sharing guide', '分享指南')} aria-haspopup="dialog" onClick={() => setShareDialog('help')} sx={{ ml: 'auto' }}><HelpOutline fontSize="small" /></IconButton>
          </Tooltip>
        </Box>
        <Collapse in={section === 'custom'}>
          <Paper variant="outlined" sx={{ p: 2, mb: 1.5, borderRadius: 1.5 }}>
            <CustomSurveyLink
              projectId={currentProject.id}
              savedSlug={savedSlug}
              onSaved={setSavedSlug}
            />
            {savedSlug && legacyUrl && legacyUrl !== surveyUrl && <Typography variant="body2" color="text.secondary">
              {t.shareCustomLinkKeepId}{' '}
              <Box component="span" sx={{ fontFamily: 'monospace', wordBreak: 'break-all' }}>{legacyUrl}</Box>
            </Typography>}
          </Paper>
        </Collapse>
        <Collapse in={section === 'qr'} mountOnEnter>
          <Paper variant="outlined" sx={{ p: 2, mb: 1.5, borderRadius: 1.5, display: 'flex', justifyContent: 'center' }}>
            <SurveyQrCode key={surveyUrl} surveyUrl={surveyUrl} projectId={currentProject.id} projectName={currentProject.name} />
          </Paper>
        </Collapse>
        {['localhost', '127.0.0.1', '[::1]'].includes(new URL(surveyUrl).hostname) && section === 'qr' && <Alert severity="info" sx={{ mb: 1.5 }}>{t.shareQrLocalHint}</Alert>}
        {(!answerable.length || issues.length > 0) && <Alert severity="warning" sx={{ mb: 1.5 }}>
          {!answerable.length && <Typography variant="body2">{uiPair(language, 'This survey has no answerable questions. Add questions before inviting participants.', '问卷还没有作答题，请先在题目设置中完善。')}</Typography>}
          {issues.slice(0, 5).map((issue, i) => <Typography key={i} variant="body2">{issue.message}</Typography>)}
        </Alert>}
        {hasUnsavedChanges && <Alert severity="warning" sx={{ mb: 1.5 }}>{uiPair(language, 'There are unsaved changes. Wait for the toolbar to show saved before sending the share link.', '当前有未保存的修改。请确认顶部显示已保存，再发送分享链接。')}</Alert>}
      </> : <Alert severity="warning">{t.shareNoProject}</Alert>}

      {shareTools.map(([id, label]) => <Dialog key={id} open={shareDialog === id} onClose={() => setShareDialog(null)} keepMounted fullWidth maxWidth="md">
          <DialogTitle>{label}</DialogTitle>
          <DialogContent dividers>
            {id === 'parameters' && <ParameterLinks surveyUrl={surveyUrl} surveyConfig={surveyConfig} projectId={currentProject?.id} />}
            {id === 'recruitment' && <RecruitmentLinks surveyUrl={surveyUrl} surveyConfig={surveyConfig} projectId={currentProject?.id} />}
            {id === 'checks' && <SurveyPreflight surveyConfig={surveyConfig} currentProject={currentProject} />}
            {id === 'versions' && <ProjectVersions currentProject={currentProject} hasUnsavedChanges={hasUnsavedChanges} onReleased={onReleased} />}
            {id === 'help' && <>
      <Card sx={{
            mb: 3
          }}>
        <CardContent>
          <Typography variant="subtitle1" fontWeight={700} sx={{
                mb: 2
              }}>
            {t.shareTips}
          </Typography>
          <List dense>
            <ListItem>
              <ListItemIcon><CheckCircle color="success" fontSize="small" /></ListItemIcon>
              <ListItemText primary={t.shareTip1Primary} secondary={t.shareTip1Secondary} />
            </ListItem>
            <ListItem>
              <ListItemIcon><CheckCircle color="success" fontSize="small" /></ListItemIcon>
              <ListItemText primary={t.shareTip2Primary} secondary={t.shareTip2Secondary} />
            </ListItem>
            <ListItem>
              <ListItemIcon><CheckCircle color="success" fontSize="small" /></ListItemIcon>
              <ListItemText primary={t.shareTip3Primary} secondary={t.shareTip3Secondary} />
            </ListItem>
            <ListItem>
              <ListItemIcon><CheckCircle color="success" fontSize="small" /></ListItemIcon>
              <ListItemText primary={t.shareTip4Primary} secondary={t.shareTip4Secondary} />
            </ListItem>
          </List>
        </CardContent>
      </Card>

      <Divider sx={{
            my: 3
          }} />

      <Card>
        <CardContent>
          <Typography variant="subtitle1" fontWeight={700} sx={{
                mb: 1
              }}>
            {t.shareAdminLink}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{
                mb: 2
              }}>
            {t.shareAdminHelp}
          </Typography>
          <Box sx={{
                display: 'flex',
                gap: 2,
                flexWrap: 'wrap'
              }}>
            <Button variant="outlined" startIcon={<ContentCopy />} onClick={() => copy(`${origin}/admin`)}>
              {t.shareCopyAdmin}
            </Button>
            <Button variant="text" startIcon={<Launch />} href={`${origin}/admin`} target="_blank">
              {origin}/admin
            </Button>
          </Box>
        </CardContent>
      </Card>
            </>}
          </DialogContent>
          <DialogActions><Button onClick={() => setShareDialog(null)}>{t.resultsClose}</Button></DialogActions>
        </Dialog>)}
    </Box>;
}