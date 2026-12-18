import React, { useEffect, useRef, useState } from 'react';
import { Alert, Box, LinearProgress, Link, Paper, Typography } from '@mui/material';
import { ArticleOutlined, AutoAwesome } from '@mui/icons-material';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';
import StreetscapeAtmosphere from '../StreetscapeAtmosphere';
import { studioPathForProject } from '../../lib/adminDeepLink';
import StudioImportFlow, { studyNameFromPrompt } from './StudioImport';
import { takeGuestStudy } from '../../lib/guestStudy';
import { recordUserStep } from '../../lib/userSteps';
import { importGuestPage } from '../../lib/guestStudyImport';
import { useOptionalAuth } from '../../contexts/AuthContext';
import StudioTemplateStart from './StudioTemplateStart';
import { TEMPLATE_LIBRARY_PATH } from '../../lib/researcherEntry';
import { useL } from './studioUi';

const HERO_HEIGHT = { xs: 260, md: 300 };

/**
 * "What are we researching today?": one box, where the AI makes the survey
 * (or a page an AI already built is dropped in). Coming from "Use" on a
 * template (/studio?template=<id>), the box starts from that template
 * instead. Building question by question is not offered here: the classic
 * editor stays one click away in the sidebar.
 */
export default function StudioNewStudy({ onProjectsChanged = () => {} }) {
  const L = useL();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const templateId = searchParams.get('template') || '';
  const auth = useOptionalAuth();
  const userId = auth?.user?.id || null;
  // What a visitor made or described on the homepage before signing in, taken once.
  const [guest] = useState(() => (userId && !templateId ? takeGuestStudy() : null));
  useEffect(() => { if (guest) recordUserStep('guest_keep'); }, [guest]);
  const [claiming, setClaiming] = useState(Boolean(guest?.html));
  const [claimError, setClaimError] = useState('');
  const claimed = useRef(false);
  useEffect(() => {
    if (!guest?.html || claimed.current) return;
    claimed.current = true;
    importGuestPage({ html: guest.html, userId, name: studyNameFromPrompt(guest.prompt, L('New study', '新研究')) })
      .then((result) => {
        onProjectsChanged();
        navigate(studioPathForProject(result.projectId), { replace: true });
      })
      .catch((err) => {
        setClaiming(false);
        setClaimError(err?.message || String(err));
      });
  }, [guest, userId]); // eslint-disable-line react-hooks/exhaustive-deps

  const onImported = ({ projectId }) => {
    onProjectsChanged();
    navigate(studioPathForProject(projectId));
  };

  return (
    <Box sx={{ position: 'relative', minHeight: '100%', bgcolor: 'background.paper' }} data-testid="studio-new">
      <Box sx={{ position: 'absolute', top: 0, left: 0, right: 0, height: HERO_HEIGHT, overflow: 'hidden' }}>
        <StreetscapeAtmosphere />
      </Box>
      <Box sx={{ position: 'relative', zIndex: 1, maxWidth: 860, mx: 'auto', px: { xs: 2, sm: 3 }, pt: { xs: 4.5, md: 6.5 }, pb: 6 }}>
        <Typography
          component="h1"
          sx={{
            color: '#fff',
            textAlign: 'center',
            fontWeight: 800,
            fontSize: { xs: '1.75rem', sm: '2.2rem', md: '2.5rem' },
            letterSpacing: '-0.03em',
            lineHeight: 1.15,
            textShadow: '0 2px 28px rgba(0,0,0,0.45)',
          }}
        >
          {L('What are we researching today?', '今天要做什么研究？')}
        </Typography>
        <Typography
          sx={{
            color: 'rgba(255,255,255,0.92)',
            textAlign: 'center',
            mt: 1,
            fontSize: { xs: '0.95rem', md: '1.05rem' },
            textShadow: '0 1px 12px rgba(0,0,0,0.4)',
          }}
        >
          {L('Describe the study, let AI write the survey page, and send it to participants.', '描述你的研究，让 AI 写好问卷页面，就能发给参与者。')}
        </Typography>

        <Paper
          elevation={0}
          sx={{
            mt: { xs: 3, md: 4 },
            p: { xs: 1.5, sm: 2.5 },
            borderRadius: '20px',
            border: '1px solid',
            borderColor: 'rgba(255,255,255,0.35)',
            bgcolor: 'rgba(255,255,255,0.96)',
            backdropFilter: 'blur(12px)',
            boxShadow: '0 18px 50px rgba(0,0,0,0.18)',
          }}
        >
          <Box
            component="section"
            aria-labelledby="studio-choice-ai"
            sx={{ minWidth: 0, p: { xs: 0.5, sm: 1 } }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
              {templateId ? <ArticleOutlined color="primary" /> : <AutoAwesome color="primary" />}
              <Typography id="studio-choice-ai" component="h2" variant="h6" sx={{ fontWeight: 700, fontSize: '1.15rem', lineHeight: 1.3 }}>
                {templateId ? L('Start from a template', '从模板开始') : L('Let AI make the survey', '让 AI 做问卷')}
              </Typography>
            </Box>
            {templateId ? (
              <StudioTemplateStart
                key={templateId}
                templateId={templateId}
                onStarted={onImported}
                onLeave={() => setSearchParams({}, { replace: true })}
              />
            ) : (
              <>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                  {L('Design a new survey, or bring one you already have (Qualtrics, Google Forms, a lab website, a past study): the AI fits it to SP-Scheme.', '可以做新调查，也可以把已有的调查（Qualtrics、Google 表单、实验室网站、以前的研究）交给 AI 改成 SP-Scheme。')}
                </Typography>
                {claiming ? (
                  <Box data-testid="studio-guest-claim" sx={{ display: 'flex', flexDirection: 'column', gap: 1.25, py: 1 }}>
                    <Typography sx={{ fontWeight: 700 }}>{L('Saving the survey you made to your account…', '正在把你刚才生成的调查存进账号…')}</Typography>
                    <LinearProgress />
                  </Box>
                ) : (
                  <>
                    {claimError && (
                      <Alert severity="warning" sx={{ mb: 1.5 }} data-testid="studio-guest-claim-error">
                        {L(`The survey you made could not be saved (${claimError}). Your description is below: press "Make it with AI" to write it again.`, `没能保存你刚才生成的调查（${claimError}）。你的描述在下面，点“让 AI 生成”重新写一版。`)}
                      </Alert>
                    )}
                    <StudioImportFlow showSteps onImported={onImported} initialPrompt={guest?.prompt || ''} autoStart={Boolean(guest?.prompt) && !guest?.html} />
                  </>
                )}
                <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
                  {L('Rather begin with a published study? ', '想从已发表的研究开始？')}
                  <Link component={RouterLink} to={TEMPLATE_LIBRARY_PATH} underline="hover" data-testid="studio-template-link">
                    {L('Start from a paper template', '从论文模板开始')}
                  </Link>
                </Typography>
              </>
            )}
          </Box>

        </Paper>
      </Box>
    </Box>
  );
}
