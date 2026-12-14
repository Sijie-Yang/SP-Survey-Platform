import React, { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, LinearProgress, Link, Paper, Typography } from '@mui/material';
import { ArticleOutlined, AutoAwesome, ViewListOutlined } from '@mui/icons-material';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';
import StreetscapeAtmosphere from '../StreetscapeAtmosphere';
import { setActiveProject } from '../../lib/projectManager';
import { createStudioProject } from '../../lib/studioData';
import { adminProjectPath, studioPathForProject } from '../../lib/adminDeepLink';
import StudioImportFlow, { studyNameFromPrompt } from './StudioImport';
import { takeGuestStudy } from '../../lib/guestStudy';
import { importGuestPage } from '../../lib/guestStudyImport';
import { useOptionalAuth } from '../../contexts/AuthContext';
import StudioTemplateStart from './StudioTemplateStart';
import { TEMPLATE_LIBRARY_PATH } from '../../lib/researcherEntry';
import { useL } from './studioUi';

const HERO_HEIGHT = { xs: 260, md: 300 };

/**
 * "What are we researching today?": drop the page an AI built, or build the
 * survey question by question in the classic editor. Two equal choices.
 * Coming from "Use" on a template (/studio?template=<id>), the first choice
 * starts from that template instead.
 */
export default function StudioNewStudy({ onProjectsChanged = () => {} }) {
  const L = useL();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const templateId = searchParams.get('template') || '';
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const auth = useOptionalAuth();
  const userId = auth?.user?.id || null;
  // What a visitor made or described on the homepage before signing in, taken once.
  const [guest] = useState(() => (userId && !templateId ? takeGuestStudy() : null));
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

  const openClassic = async () => {
    setCreating(true);
    setError('');
    const result = await createStudioProject(L('New study', '新研究'));
    setCreating(false);
    if (!result.success) {
      setError(L(`The study could not be created: ${result.error}`, `没能新建研究：${result.error}`));
      return;
    }
    // The classic editor also opens the active project when the link param is not read.
    setActiveProject(result.project.id);
    onProjectsChanged();
    navigate(adminProjectPath(result.project.id));
  };

  const onImported = ({ projectId }) => {
    onProjectsChanged();
    navigate(studioPathForProject(projectId));
  };

  return (
    <Box sx={{ position: 'relative', minHeight: '100%', bgcolor: 'background.paper' }} data-testid="studio-new">
      <Box sx={{ position: 'absolute', top: 0, left: 0, right: 0, height: HERO_HEIGHT, overflow: 'hidden' }}>
        <StreetscapeAtmosphere />
      </Box>
      <Box sx={{ position: 'relative', zIndex: 1, maxWidth: 1000, mx: 'auto', px: { xs: 2, sm: 3 }, pt: { xs: 4.5, md: 6.5 }, pb: 6 }}>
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
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.65fr) minmax(0, 1fr)' },
            gap: { xs: 2, md: 2.5 },
          }}
        >
          <Box
            component="section"
            aria-labelledby="studio-choice-ai"
            sx={{ minWidth: 0, p: { xs: 2, sm: 2.5 }, borderRadius: '14px', border: '1px solid', borderColor: 'divider' }}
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
              </>
            )}
          </Box>

          <Box
            component="section"
            aria-labelledby="studio-choice-classic"
            sx={{
              minWidth: 0,
              p: { xs: 2, sm: 2.5 },
              borderRadius: '14px',
              border: '1px solid',
              borderColor: 'divider',
              bgcolor: 'background.default',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-start',
              gap: 1.5,
            }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <ViewListOutlined color="action" />
              <Typography id="studio-choice-classic" component="h2" variant="h6" sx={{ fontWeight: 700, fontSize: '1.15rem', lineHeight: 1.3 }}>
                {L('Build it question by question', '自己逐题搭建')}
              </Typography>
            </Box>
            <Typography variant="body2" color="text.secondary">
              {L('No AI needed: build the survey one question at a time in the classic editor. Good for standard question types.', '不用 AI，用经典编辑器一题一题地搭，适合标准题型。')}
            </Typography>
            <Button variant="outlined" onClick={openClassic} disabled={creating} sx={{ bgcolor: 'background.paper' }}>
              {creating ? L('Creating…', '正在新建…') : L('Create and open the classic editor', '新建并打开经典编辑器')}
            </Button>
            <Link component={RouterLink} to={TEMPLATE_LIBRARY_PATH} variant="body2" underline="hover" data-testid="studio-template-link">
              {L('Start from a paper template', '从论文模板开始')}
            </Link>
            {error && <Alert severity="error" sx={{ alignSelf: 'stretch' }}>{error}</Alert>}
          </Box>
        </Paper>
      </Box>
    </Box>
  );
}
