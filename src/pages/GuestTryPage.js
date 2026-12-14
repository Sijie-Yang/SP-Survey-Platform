import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Container, LinearProgress, Paper, TextField, Typography } from '@mui/material';
import { AutoAwesome, SaveOutlined } from '@mui/icons-material';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import PublicHeader from '../components/layout/PublicHeader';
import SurveyPreview from '../components/admin/SurveyPreview';
import { useL } from '../components/studio/studioUi';
import { useAuth } from '../contexts/AuthContext';
import { guestGenerateSpScheme } from '../lib/agentApi';
import { GUEST_SIGNUP_PATH, peekGuestStudy, saveGuestStudy } from '../lib/guestStudy';
import { prepareGuestPage } from '../lib/guestStudyImport';

/**
 * /try: a visitor who is not signed in sees the first version the AI writes
 * for what they typed on the homepage, and can click through it. Saving,
 * sending the link and collecting data need an account: signing up takes the
 * page into Studio (src/lib/guestStudy.js). The page is kept in this browser,
 * so a refresh shows it again without asking the AI again.
 */
export default function GuestTryPage() {
  const L = useL();
  const navigate = useNavigate();
  const location = useLocation();
  const { isAuthenticated, loading: authLoading } = useAuth();
  const asked = String(location.state?.prompt || '').trim();
  const [saved] = useState(() => peekGuestStudy());
  const [prompt, setPrompt] = useState(asked || saved?.prompt || '');
  const [page, setPage] = useState(() => (saved?.html && (!asked || asked === saved.prompt) ? { html: saved.html, reply: saved.reply, id: 0 } : null));
  const [running, setRunning] = useState(false);
  const [failure, setFailure] = useState(null); // { message, signUp }
  const [triesLeft, setTriesLeft] = useState(null);
  const [editing, setEditing] = useState(false);
  const started = useRef(false);

  const generate = async (text) => {
    const request = String(text || '').trim();
    if (!request || running) return;
    setRunning(true);
    setFailure(null);
    setEditing(false);
    // Kept first, so signing up after a refused try still carries the description.
    saveGuestStudy({ prompt: request });
    const result = await guestGenerateSpScheme(request);
    setRunning(false);
    if (Number.isFinite(result?.triesLeft)) setTriesLeft(result.triesLeft);
    else if (Number.isFinite(result?.details?.triesLeft)) setTriesLeft(result.details.triesLeft);
    if (result?.success && result.html && prepareGuestPage(result.html).config) {
      saveGuestStudy({ prompt: request, html: result.html, reply: result.reply });
      setPage({ html: result.html, reply: result.reply || '', id: Date.now() });
      return;
    }
    const limited = result?.status === 429 || result?.status === 503;
    setFailure({
      message: result?.status === 503
        ? L(
          'Trying without an account is not available right now. Sign up (free, no e-mail check, about 15 seconds) and the AI writes your survey right away.',
          '免登录试用暂时用不了。免费注册一下（不用验证邮箱，十几秒），AI 马上接着写你的调查。',
        )
        : limited
        ? L(
          'The free tries without an account are used up for today. Sign up (free, no e-mail check, about 15 seconds) and the AI writes your survey right away.',
          '今天免登录试用的次数用完了。免费注册一下（不用验证邮箱，十几秒），AI 马上接着写你的调查。',
        )
        : L(
          'The AI did not manage to write a working page this time. Change the description a little and try again.',
          'AI 这次没写出能用的页面。把描述稍微改一下再试一次。',
        ),
      signUp: limited,
    });
  };

  useEffect(() => {
    if (started.current || authLoading || isAuthenticated) return;
    started.current = true;
    if (!page && prompt) generate(prompt);
  });

  const config = useMemo(() => (page?.html ? prepareGuestPage(page.html).config : null), [page]);

  if (!authLoading && isAuthenticated) {
    // Signed in: Studio takes the description (or the page) and goes on as usual.
    if (asked) saveGuestStudy({ prompt: asked });
    return <Navigate to="/studio" replace />;
  }
  if (!asked && !saved?.prompt) return <Navigate to="/" replace />;

  const signUp = () => navigate(GUEST_SIGNUP_PATH);
  const signIn = () => navigate(`/login?next=${encodeURIComponent('/studio')}`);

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default', display: 'flex', flexDirection: 'column' }}>
      <PublicHeader />
      <Container maxWidth="lg" sx={{ py: { xs: 2.5, md: 4 }, flex: 1 }} data-testid="guest-try">
        <Paper elevation={0} sx={{ p: { xs: 2, sm: 2.5 }, mb: 2, borderRadius: '14px', border: '1px solid', borderColor: 'divider' }}>
          <Typography variant="overline" color="text.secondary">{L('Your study', '你的研究')}</Typography>
          {editing ? (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mt: 0.5 }}>
              <TextField
                multiline
                minRows={2}
                maxRows={8}
                fullWidth
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                inputProps={{ maxLength: 4000, 'aria-label': L('Describe your study', '描述你的研究') }}
              />
              <Box sx={{ display: 'flex', gap: 1 }}>
                <Button variant="contained" startIcon={<AutoAwesome />} onClick={() => generate(prompt)} disabled={!prompt.trim()}>
                  {L('Write it again', '重新生成')}
                </Button>
                <Button onClick={() => setEditing(false)}>{L('Cancel', '取消')}</Button>
              </Box>
            </Box>
          ) : (
            <Typography sx={{ whiteSpace: 'pre-wrap', mt: 0.5 }} data-testid="guest-try-prompt">{prompt}</Typography>
          )}
        </Paper>

        {running && (
          <Paper elevation={0} sx={{ p: { xs: 2, sm: 2.5 }, borderRadius: '14px', border: '1px solid', borderColor: 'divider' }} data-testid="guest-try-running">
            <Typography sx={{ fontWeight: 700, mb: 1 }}>{L('The AI is writing the first version of your survey…', 'AI 正在写调查的第一版…')}</Typography>
            <LinearProgress />
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              {L('This usually takes one to three minutes. Keep this page open.', '一般需要一到三分钟，请不要关闭这个页面。')}
            </Typography>
          </Paper>
        )}

        {!running && failure && (
          <Alert
            severity={failure.signUp ? 'info' : 'warning'}
            sx={{ mb: 2 }}
            data-testid="guest-try-failure"
            action={failure.signUp
              ? <Button color="inherit" size="small" onClick={signUp}>{L('Sign up free', '免费注册')}</Button>
              : <Button color="inherit" size="small" onClick={() => setEditing(true)}>{L('Change it', '改描述')}</Button>}
          >
            {failure.message}
          </Alert>
        )}

        {!running && config && (
          <>
            <Paper
              elevation={0}
              data-testid="guest-try-save"
              sx={{
                p: { xs: 2, sm: 2.5 },
                mb: 2,
                borderRadius: '14px',
                border: '1px solid',
                borderColor: 'primary.light',
                bgcolor: 'primary.50',
                display: 'flex',
                gap: 2,
                alignItems: { xs: 'stretch', md: 'center' },
                flexDirection: { xs: 'column', md: 'row' },
              }}
            >
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontWeight: 700 }}>{L('Here is the first version. Click through it below.', '第一版做好了，可以在下面点着试一遍。')}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {L(
                    'To keep it, use your own images, keep changing it with the AI, send the link and collect answers: sign up free (no e-mail check). This survey moves into your account.',
                    '想保存、换成自己的图片、继续让 AI 修改、发链接收数据：免费注册即可（不用验证邮箱），这份调查会自动存进你的账号。',
                  )}
                </Typography>
              </Box>
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', flexShrink: 0 }}>
                <Button variant="contained" startIcon={<SaveOutlined />} onClick={signUp} data-testid="guest-try-signup">
                  {L('Save it (sign up free)', '保存（免费注册）')}
                </Button>
                <Button variant="outlined" onClick={signIn}>{L('I have an account', '已有账号，登录')}</Button>
              </Box>
            </Paper>
            {page.reply && (
              <Alert severity="info" icon={<AutoAwesome fontSize="inherit" />} sx={{ mb: 2, whiteSpace: 'pre-wrap' }} data-testid="guest-try-reply">
                {page.reply}
              </Alert>
            )}
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1, flexWrap: 'wrap' }}>
              <Typography variant="body2" color="text.secondary" sx={{ flex: 1, minWidth: 220 }}>
                {L('Preview only: nothing you answer here is saved.', '仅预览，在这里填的内容不会保存。')}
              </Typography>
              {triesLeft !== 0 && (
                <Button size="small" onClick={() => setEditing(true)} data-testid="guest-try-again">
                  {L('Change the description and write again', '改描述，重新生成')}
                </Button>
              )}
            </Box>
            <SurveyPreview key={page.id} config={config} currentProject={{}} showMediaAssignment={false} hideSiteImportNotice />
          </>
        )}
      </Container>
    </Box>
  );
}
