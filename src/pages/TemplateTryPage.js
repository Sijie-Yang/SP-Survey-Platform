import React, { lazy, Suspense, useEffect, useState } from 'react';
import { Box, Button, CircularProgress, IconButton, Tooltip, Typography } from '@mui/material';
import { ArrowBack } from '@mui/icons-material';
import { Link as RouterLink, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useRegion } from '../contexts/RegionContext';
import { uiPair } from '../lib/uiLanguages';
import { supabase } from '../lib/supabase';
import { templateUsePath } from '../lib/researcherEntry';
import { templateLibraryPath, templateTryUrl } from '../lib/libraryLinks';
import { recordLibraryEvent } from '../lib/libraryUsage';
import { shortAuthors, templatePoster, useTemplateSurvey } from '../components/templates/TemplateLibrary';
import ShareLinkButton from '../components/library/ShareLinkButton';

// SurveyJS is heavy; the page loads it after the bar is on screen.
const SurveyPreview = lazy(() => import('../components/admin/SurveyPreview'));

const BAR_H = 48;

/** The paper behind the template, for the page's name (same rule as the library rows) and the share picture. */
function useTemplatePaper(templateId) {
  const [paper, setPaper] = useState(null);
  useEffect(() => {
    if (!supabase || !templateId) return undefined;
    let cancelled = false;
    Promise.resolve(supabase
      .from('research_papers')
      .select('title, authors, year, venue')
      .eq('status', 'approved')
      .eq('template_id', templateId)
      .limit(1))
      .then(({ data }) => { if (!cancelled && data?.[0]?.title) setPaper(data[0]); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [templateId]);
  return paper;
}

/**
 * /templates/<id> — the template's try link. Anyone with the link does the template from the
 * start, as a participant sees it, with the template's own images. Nothing is recorded: no
 * response, no test fill. A thin bar on top says so and offers Share and Use.
 */
export default function TemplateTryPage() {
  const { templateId = '' } = useParams();
  const navigate = useNavigate();
  const { isAuthenticated, loading: authLoading } = useAuth();
  const { language } = useRegion();
  const L = (en, zh) => uiPair(language, en, zh);
  const { config, preloadedImages, name, loading, error } = useTemplateSurvey(templateId, true);
  const paper = useTemplatePaper(templateId);
  const title = paper?.title || name || templateId;
  const byline = paper ? [shortAuthors(paper.authors), paper.year, paper.venue].filter(Boolean).join(' · ') : '';

  useEffect(() => {
    if (title) document.title = `${title} · SP-Survey`;
  }, [title]);

  const signedIn = !authLoading && isAuthenticated;
  const use = () => {
    recordLibraryEvent('template', templateId, 'use');
    navigate(templateUsePath(signedIn, templateId));
  };

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: '#fff', display: 'flex', flexDirection: 'column' }} data-testid="template-try-page">
      <Box
        component="header"
        sx={{
          position: 'sticky', top: 0, zIndex: 10, height: BAR_H, flexShrink: 0,
          display: 'flex', alignItems: 'center', gap: 1, px: { xs: 1, sm: 2 },
          bgcolor: 'grey.50', borderBottom: '1px solid', borderColor: 'divider',
        }}
      >
        <Tooltip title={L('Template library', '模板库')}>
          <IconButton size="small" component={RouterLink} to={templateLibraryPath(templateId)} aria-label={L('Template library', '模板库')}>
            <ArrowBack fontSize="small" />
          </IconButton>
        </Tooltip>
        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'baseline', gap: 1 }}>
          <Typography variant="body2" noWrap title={title} sx={{ fontWeight: 600, minWidth: 0 }}>
            {title}
          </Typography>
          <Typography
            variant="caption"
            color="text.secondary"
            noWrap
            sx={{ flexShrink: 0, display: { xs: 'none', md: 'block' } }}
            data-testid="template-try-note"
          >
            {L('Try-out: answers are not recorded', '试做：回答不会被记录')}
          </Typography>
        </Box>
        <ShareLinkButton
          url={templateTryUrl(templateId)}
          title={title}
          what={L('Share: copy the try link, or a QR picture for WeChat', '分享：复制试做链接，或生成发微信用的二维码图')}
          heading={L('Share template', '分享模板')}
          poster={templatePoster(String(language || '').startsWith('zh'), { byline, imageUrl: (preloadedImages.find((img) => !img?.type || img.type === 'image') || {}).url || '' })}
          fileName={`template-${templateId}`}
          data-testid="template-share"
        />
        <Button size="small" variant="contained" onClick={use} sx={{ flexShrink: 0, whiteSpace: 'nowrap' }} data-testid="template-try-use">
          {L('Use template', '使用模板')}
        </Button>
      </Box>

      <Box sx={{ flex: 1, minHeight: 0 }}>
        {loading && (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 10 }}><CircularProgress /></Box>
        )}
        {!loading && error && (
          <Box sx={{ textAlign: 'center', py: 10, px: 2 }}>
            <Typography color="text.secondary" sx={{ mb: 2 }}>
              {L('This template could not be found.', '找不到这个模板。')}
            </Typography>
            <Button component={RouterLink} to="/templates" variant="outlined">{L('Template library', '模板库')}</Button>
          </Box>
        )}
        {config && !loading && (
          <Suspense fallback={<Box sx={{ display: 'flex', justifyContent: 'center', py: 10 }}><CircularProgress /></Box>}>
            <Box sx={{ py: config.spSite?.html ? 0 : { xs: 1, sm: 3 } }}>
              <SurveyPreview
                config={config}
                currentProject={{ id: `tpl-${templateId}`, name: title, preloadedImages }}
                showMediaAssignment={false}
                hideSiteImportNotice
                participant
                siteHeight={`calc(100vh - ${BAR_H + 1}px)`}
              />
            </Box>
          </Suspense>
        )}
      </Box>
    </Box>
  );
}
