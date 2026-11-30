import React, { useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  Tooltip,
  Typography,
} from '@mui/material';
import { CheckCircle, ContentCopy, GroupAddOutlined, QrCode2 } from '@mui/icons-material';
import SurveyQrCode from '../admin/SurveyQrCode';
import RecruitmentSettings from '../admin/RecruitmentSettings';
import RecruitmentLinks from '../admin/RecruitmentLinks';
import CustomSurveyLink from '../admin/CustomSurveyLink';
import { legacySurveyShareUrl, surveyShareUrl } from '../../lib/publicSlug';
import { imageDrawPlan } from '../../lib/imageDrawPlan';
import { StudioBarLabel, useL } from './studioUi';

/**
 * The link half of the bar under the study's name: the participant link, its
 * QR code, recruitment platforms and a short link.
 * `status` is projectStatus(): there is a link as soon as participants can open
 * the survey (live, published or with changes waiting).
 * `onSaveConfig(patch)` saves fields of the survey config (queued by the project screen).
 * A live survey that shows images while the image library is empty says so
 * beside the link (participants then get the platform's sample images).
 */
export default function StudioLinkCard({ project, config, status, localMode = false, onSaveConfig, onProjectPatched = () => {} }) {
  const L = useL();
  const [copied, setCopied] = useState(false);
  const [dialog, setDialog] = useState('');
  // The recruitment setting as the researcher edits it. Saves run in the
  // background and never reset what is being typed.
  const [recruitment, setRecruitment] = useState(config?.recruitment);
  const recruitmentConfig = useMemo(() => ({ ...config, recruitment }), [config, recruitment]);
  const state = status?.state || 'draft';
  const noImages = useMemo(
    () => !(project?.preloadedImages || []).length && imageDrawPlan(config, []).usesImages,
    [project, config],
  );
  const hasLink = localMode || state !== 'draft';
  const origin = window.location.origin;
  const url = localMode ? legacySurveyShareUrl(origin, project.id) : surveyShareUrl(origin, { id: project.id, publicSlug: project.publicSlug });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // The link stays selectable on screen.
    }
  };

  const openMore = () => {
    setRecruitment(config?.recruitment);
    setDialog('more');
  };

  const changeRecruitment = (field, value) => {
    if (field !== 'recruitment') return;
    setRecruitment(value);
    onSaveConfig({ recruitment: value });
  };

  return (
    <Box data-testid="studio-link" sx={{ flex: '1 1 420px', minWidth: 0 }}>
      <StudioBarLabel>{L('Link', '链接')}</StudioBarLabel>
      {!hasLink ? (
        <Typography variant="body2" color="text.secondary">
          {L('After you publish, the participant link and QR code appear here.', '发布后这里出现参与者链接和二维码。')}
        </Typography>
      ) : (
        <>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <Box sx={{ flex: '1 1 260px', minWidth: 0, display: 'flex', alignItems: 'center', gap: 0.5, bgcolor: 'action.hover', borderRadius: '8px', pl: 1.5, pr: 0.5, py: 0.25 }}>
              <Typography
                component="a"
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="studio-share-url"
                sx={{ flex: 1, minWidth: 0, fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 13, wordBreak: 'break-all', color: 'text.primary', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}
              >
                {url}
              </Typography>
              <Tooltip title={copied ? L('Copied', '已复制') : L('Copy link', '复制链接')}>
                <IconButton size="small" onClick={copy} aria-label={L('Copy link', '复制链接')}>
                  {copied ? <CheckCircle color="success" fontSize="small" /> : <ContentCopy fontSize="small" />}
                </IconButton>
              </Tooltip>
            </Box>
            <Button size="small" variant="outlined" startIcon={<QrCode2 />} onClick={() => setDialog('qr')}>
              {L('QR code', '二维码')}
            </Button>
            <Button size="small" variant="outlined" startIcon={<GroupAddOutlined />} onClick={openMore}>
              {L('Recruitment and short link', '招募与短链接')}
            </Button>
          </Box>
          {!localMode && state === 'live' && (
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.75, mb: 0 }} data-testid="studio-link-live">
              {L('Participants see the latest saved version.', '参与者打开链接看到的是最新保存的版本。')}
            </Typography>
          )}
          {!localMode && state === 'pending' && (
            <Typography variant="caption" color="warning.dark" component="p" sx={{ mt: 0.75, mb: 0 }} data-testid="studio-link-pending">
              {L(`Participants now see v${status.version}. Your changes take effect after you publish.`, `参与者现在看到的是 v${status.version}；你的修改发布后才生效。`)}
            </Typography>
          )}
          {!localMode && state === 'live' && noImages && (
            <Alert severity="warning" sx={{ mt: 1, py: 0.25 }} data-testid="studio-link-no-images">
              {L(
                'The image library is empty: whoever opens the link now sees the platform\'s sample images, not yours, and what they fill is kept only as a test fill, not counted in the results. Upload your images before you share the link; from then on fills count as responses.',
                '图片库还是空的：现在打开链接看到的是平台的示例图片，不是你的图片；这时填的只算试填，不计入结果。先上传图片再把链接发出去，之后填的才算正式回答。',
              )}
            </Alert>
          )}
        </>
      )}

      <Dialog open={dialog === 'qr'} onClose={() => setDialog('')} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{L('QR code', '二维码')}</DialogTitle>
        <DialogContent>
          <SurveyQrCode surveyUrl={url} projectId={project.id} projectName={project.name} />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDialog('')}>{L('Done', '完成')}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={dialog === 'more'} onClose={() => setDialog('')} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{L('Recruitment and short link', '招募与短链接')}</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <RecruitmentSettings config={recruitmentConfig} onChange={changeRecruitment} hideClassicHints />
          {recruitment?.platform && (
            <RecruitmentLinks surveyUrl={url} surveyConfig={recruitmentConfig} projectId={project.id} hideClassicHints />
          )}
          {!localMode && (
            <>
              <Divider />
              <CustomSurveyLink projectId={project.id} savedSlug={project.publicSlug || ''} onSaved={(slug) => onProjectPatched({ publicSlug: slug || '' })} />
            </>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDialog('')}>{L('Done', '完成')}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
