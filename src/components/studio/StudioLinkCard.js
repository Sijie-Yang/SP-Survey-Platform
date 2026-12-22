import React, { useMemo, useState } from 'react';
import {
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
import { CheckCircle, ContentCopy, GroupAddOutlined, ImageOutlined, QrCode2 } from '@mui/icons-material';
import SurveyQrCode from '../admin/SurveyQrCode';
import SharePosterDialog from '../library/SharePosterDialog';
import { plainSurveyText } from '../../lib/sharePosterText';
import RecruitmentSettings from '../admin/RecruitmentSettings';
import RecruitmentLinks from '../admin/RecruitmentLinks';
import CustomSurveyLink from '../admin/CustomSurveyLink';
import { legacySurveyShareUrl, surveyShareUrl } from '../../lib/publicSlug';
import { BAR_CONTROL_HEIGHT, StudioBarLabel, StudioBarNote, StudioBarRow, useL } from './studioUi';

function CompactRow({ children }) {
  return <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0, minHeight: BAR_CONTROL_HEIGHT, justifyContent: 'flex-end' }}>{children}</Box>;
}

/**
 * The link half of the bar under the study's name: the participant link, its
 * QR code, recruitment platforms and a short link.
 * `status` is projectStatus(): there is a link as soon as participants can open
 * the survey (live, published or with changes waiting).
 * `onSaveConfig(patch)` saves fields of the survey config (queued by the project screen).
 */
export default function StudioLinkCard({ project, config, status, localMode = false, compact = false, onSaveConfig, onProjectPatched = () => {} }) {
  const L = useL();
  const [copied, setCopied] = useState(false);
  const [dialog, setDialog] = useState('');
  // The recruitment setting as the researcher edits it. Saves run in the
  // background and never reset what is being typed.
  const [recruitment, setRecruitment] = useState(config?.recruitment);
  const recruitmentConfig = useMemo(() => ({ ...config, recruitment }), [config, recruitment]);
  const state = status?.state || 'draft';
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

  const control = { height: BAR_CONTROL_HEIGHT, whiteSpace: 'nowrap', flexShrink: 0 };
  // In the study's header the link stays on one line with its icons.
  const Row = compact ? CompactRow : StudioBarRow;

  return (
    <Box data-testid="studio-link" sx={{ minWidth: 0 }}>
      {!compact && <StudioBarLabel>{L('Link', '链接')}</StudioBarLabel>}
      <Row>
        {!hasLink ? (
          <Typography variant="body2" color="text.secondary" noWrap={compact}>
            {compact
              ? L('The participant link appears after you publish.', '发布后这里会有参与者链接')
              : L('After you publish, the participant link and QR code appear here.', '发布后这里出现参与者链接和二维码。')}
          </Typography>
        ) : (
          <>
            {/* One line whatever the length: the whole link is in the tooltip and on the copy button. */}
            <Box sx={{ flex: compact ? '1 1 auto' : { xs: '1 1 100%', sm: '1 1 220px' }, maxWidth: compact ? 440 : 'none', minWidth: 0, height: BAR_CONTROL_HEIGHT, display: 'flex', alignItems: 'center', bgcolor: 'action.hover', borderRadius: '8px', pl: 1.5, pr: 0.25 }}>
              <Typography
                component="a"
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                title={url}
                noWrap
                data-testid="studio-share-url"
                sx={{ flex: 1, minWidth: 0, fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 13, color: 'text.primary', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}
              >
                {url}
              </Typography>
              <Tooltip title={copied ? L('Copied', '已复制') : L('Copy link', '复制链接')}>
                <IconButton size="small" onClick={copy} aria-label={L('Copy link', '复制链接')}>
                  {copied ? <CheckCircle color="success" fontSize="small" /> : <ContentCopy fontSize="small" />}
                </IconButton>
              </Tooltip>
              <Tooltip title={L('QR code', '二维码')}>
                <IconButton size="small" onClick={() => setDialog('qr')} aria-label={L('QR code', '二维码')}>
                  <QrCode2 fontSize="small" />
                </IconButton>
              </Tooltip>
            </Box>
            {compact ? (
              <Tooltip title={L('Recruitment and short link', '招募与短链接')}>
                <IconButton size="small" onClick={openMore} aria-label={L('Recruitment and short link', '招募与短链接')} data-testid="studio-recruit">
                  <GroupAddOutlined fontSize="small" />
                </IconButton>
              </Tooltip>
            ) : (
              <Button size="small" variant="outlined" startIcon={<GroupAddOutlined />} onClick={openMore} sx={control}>
                {L('Recruitment and short link', '招募与短链接')}
              </Button>
            )}
          </>
        )}
      </Row>
      {!compact && hasLink && !localMode && state === 'live' && (
        <StudioBarNote data-testid="studio-link-live">
          {L('Participants see the latest saved version.', '参与者打开链接看到的是最新保存的版本。')}
        </StudioBarNote>
      )}
      {!compact && hasLink && !localMode && state === 'pending' && (
        <StudioBarNote tone="warning.dark" data-testid="studio-link-pending">
          {L(`Participants now see v${status.version}. Your changes take effect after you publish.`, `参与者现在看到的是 v${status.version}；你的修改发布后才生效。`)}
        </StudioBarNote>
      )}

      <Dialog open={dialog === 'qr'} onClose={() => setDialog('')} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{L('QR code', '二维码')}</DialogTitle>
        <DialogContent>
          <SurveyQrCode surveyUrl={url} projectId={project.id} projectName={project.name} />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          {/* WeChat shows no card for a pasted link: a picture with the title and this QR code does the job. */}
          <Button startIcon={<ImageOutlined />} onClick={() => setDialog('poster')} sx={{ mr: 'auto' }} data-testid="studio-share-poster">
            {L('Share picture for WeChat', '生成分享图（发微信用）')}
          </Button>
          <Button onClick={() => setDialog('')}>{L('Done', '完成')}</Button>
        </DialogActions>
      </Dialog>

      {dialog === 'poster' && (
        <SharePosterDialog
          open
          onClose={() => setDialog('')}
          url={url}
          heading={L('Share the survey', '分享调查')}
          fileName={`survey-${String(project.id || 'link').replace(/[^\w-]/g, '_')}`}
          poster={{
            title: plainSurveyText(config?.title) || project.name || '',
            byline: plainSurveyText(config?.description),
            imageUrl: ((project.preloadedImages || []).find((img) => !img?.type || img.type === 'image') || {}).url || '',
            scanLabel: L('Scan to take part', '扫码参与'),
          }}
        />
      )}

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
