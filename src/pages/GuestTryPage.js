import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Container, IconButton, InputBase, LinearProgress, Paper, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import { ArrowUpward, AutoAwesome, DesktopWindowsOutlined, PhoneIphone, SaveOutlined } from '@mui/icons-material';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import PublicHeader from '../components/layout/PublicHeader';
import SurveyPreview from '../components/admin/SurveyPreview';
import StudioWalkCheck from '../components/studio/StudioWalkCheck';
import { useL } from '../components/studio/studioUi';
import { useAuth } from '../contexts/AuthContext';
import { guestGenerateSpScheme } from '../lib/agentApi';
import { GUEST_SIGNUP_PATH, peekGuestStudy, saveGuestStudy } from '../lib/guestStudy';
import { prepareGuestPage } from '../lib/guestStudyImport';

/**
 * /try: a visitor who is not signed in sees the first version the AI writes
 * for what they typed on the homepage, clicks through it, and can keep asking
 * the AI for changes in the chat beside it (each message is one of the day's
 * tries). Saving, sending the link and collecting data need an account:
 * signing up takes the page into Studio (src/lib/guestStudy.js). Everything
 * is kept in this browser, so a refresh shows it again without asking the AI.
 */
export default function GuestTryPage() {
  const L = useL();
  const navigate = useNavigate();
  const location = useLocation();
  const { isAuthenticated, loading: authLoading } = useAuth();
  const asked = String(location.state?.prompt || '').trim();
  const [saved] = useState(() => peekGuestStudy());
  const fromSaved = Boolean(saved && (!asked || asked === saved.prompt));
  const firstPrompt = asked || saved?.prompt || '';
  const [page, setPage] = useState(() => (fromSaved && saved.html ? { html: saved.html, id: 0 } : null));
  const [turns, setTurns] = useState(() => {
    if (fromSaved && saved.turns?.length) return saved.turns;
    if (fromSaved && saved.html) return [{ role: 'user', text: saved.prompt }, { role: 'ai', text: saved.reply || '' }];
    return firstPrompt ? [{ role: 'user', text: firstPrompt }] : [];
  });
  const [draft, setDraft] = useState('');
  const [running, setRunning] = useState(false);
  const [failure, setFailure] = useState(null); // { message, signUp }
  const [triesLeft, setTriesLeft] = useState(null);
  const [viewport, setViewport] = useState('desktop');
  const guestProject = useMemo(() => ({ id: 'guest-try' }), []);
  const started = useRef(false);
  const chatEnd = useRef(null);

  const send = async (text, { first = false } = {}) => {
    const request = String(text || '').trim();
    if (!request || running) return;
    const before = first ? [] : turns;
    const asking = [...before, { role: 'user', text: request }];
    setRunning(true);
    setFailure(null);
    setDraft('');
    setTurns(asking);
    // Kept first, so signing up after a refused try still carries the description.
    saveGuestStudy({ prompt: firstPrompt || request, html: page?.html || '', turns: asking });
    const result = await guestGenerateSpScheme(request, page?.html || '');
    setRunning(false);
    if (Number.isFinite(result?.triesLeft)) setTriesLeft(result.triesLeft);
    else if (Number.isFinite(result?.details?.triesLeft)) setTriesLeft(result.details.triesLeft);
    if (result?.success && result.html && prepareGuestPage(result.html).config) {
      const reply = result.reply || L('Done. The preview shows the new version.', '改好了，预览里是新版本。');
      const next = [...asking, { role: 'ai', text: reply }];
      setTurns(next);
      setPage({ html: result.html, id: Date.now() });
      saveGuestStudy({ prompt: firstPrompt || request, html: result.html, reply, turns: next });
      return;
    }
    if (result?.status === 429) setTriesLeft(0);
    const signUp = result?.status === 429 || result?.status === 503;
    setFailure({
      message: result?.status === 503
        ? L(
          'Trying without an account is not available right now. Sign up (free, no e-mail check, about 15 seconds) and the AI keeps going right away.',
          '免登录试用暂时用不了。免费注册一下（不用验证邮箱，十几秒），AI 马上接着做。',
        )
        : result?.status === 429
          ? L(
            'The free tries without an account are used up for today. Sign up (free, no e-mail check, about 15 seconds) and the AI keeps going right away.',
            '今天免登录试用的次数用完了。免费注册一下（不用验证邮箱，十几秒），AI 马上接着做。',
          )
          : L(
            'The AI did not manage this time. Say it a little differently and send again.',
            'AI 这次没做成。换个说法再发一次。',
          ),
      signUp,
    });
  };

  useEffect(() => {
    if (started.current || authLoading || isAuthenticated) return;
    started.current = true;
    if (!page && firstPrompt) send(firstPrompt, { first: true });
  });

  // Keep the newest message in view inside the chat, without moving the page.
  useEffect(() => {
    const list = chatEnd.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [turns.length, running]);

  const config = useMemo(() => (page?.html ? prepareGuestPage(page.html).config : null), [page]);

  if (!authLoading && isAuthenticated) {
    // Signed in: Studio takes the description (or the page) and goes on as usual.
    if (asked) saveGuestStudy({ prompt: asked });
    return <Navigate to="/studio" replace />;
  }
  if (!firstPrompt) return <Navigate to="/" replace />;

  const signUp = () => navigate(GUEST_SIGNUP_PATH);
  const signIn = () => navigate(`/login?next=${encodeURIComponent('/studio')}`);
  const canSend = !running && triesLeft !== 0 && Boolean(draft.trim());

  const chat = (
    <Paper
      elevation={0}
      data-testid="guest-try-chat"
      sx={{ borderRadius: '14px', border: '1px solid', borderColor: 'divider', display: 'flex', flexDirection: 'column', minHeight: 0, maxHeight: { md: 'calc(100vh - 120px)' }, position: { md: 'sticky' }, top: { md: 88 } }}
    >
      <Box sx={{ px: 2, py: 1.5, borderBottom: '1px solid', borderColor: 'divider', display: 'flex', alignItems: 'center', gap: 1 }}>
        <AutoAwesome color="primary" fontSize="small" />
        <Typography sx={{ fontWeight: 700, flex: 1 }}>{L('AI Assistant', 'AI 助手')}</Typography>
        {triesLeft !== null && (
          <Typography variant="caption" color="text.secondary" data-testid="guest-try-left">
            {L(`${triesLeft} free tries left today`, `今天还能免费用 ${triesLeft} 次`)}
          </Typography>
        )}
      </Box>
      <Box ref={chatEnd} sx={{ flex: 1, overflowY: 'auto', maxHeight: { xs: 360, md: 'none' }, p: 1.5, display: 'flex', flexDirection: 'column', gap: 1 }}>
        {turns.map((turn, i) => (
          <Box
            // eslint-disable-next-line react/no-array-index-key
            key={i}
            data-testid={`guest-try-turn-${turn.role}`}
            sx={{
              alignSelf: turn.role === 'user' ? 'flex-end' : 'flex-start',
              maxWidth: '88%',
              px: 1.5,
              py: 1,
              borderRadius: '12px',
              bgcolor: turn.role === 'user' ? 'primary.main' : 'action.hover',
              color: turn.role === 'user' ? '#fff' : 'text.primary',
              whiteSpace: 'pre-wrap',
              fontSize: 14,
              lineHeight: 1.5,
            }}
          >
            {turn.text}
          </Box>
        ))}
        {running && (
          <Box data-testid="guest-try-running" sx={{ alignSelf: 'stretch', px: 0.5 }}>
            <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.75 }}>
              {page ? L('The AI is changing the survey…', 'AI 正在修改调查…') : L('The AI is writing the first version of your survey…', 'AI 正在写调查的第一版…')}
            </Typography>
            <LinearProgress />
            <Typography variant="caption" color="text.secondary">
              {L('Usually one to three minutes. Keep this page open.', '一般需要一到三分钟，请不要关闭这个页面。')}
            </Typography>
          </Box>
        )}
        {!running && failure && (
          <Alert
            severity={failure.signUp ? 'info' : 'warning'}
            data-testid="guest-try-failure"
            action={failure.signUp ? <Button color="inherit" size="small" onClick={signUp}>{L('Sign up free', '免费注册')}</Button> : null}
          >
            {failure.message}
          </Alert>
        )}
      </Box>
      <Box
        component="form"
        onSubmit={(e) => { e.preventDefault(); if (canSend) send(draft); }}
        sx={{ m: 1.5, mt: 0, display: 'flex', alignItems: 'flex-end', gap: 1, p: 1, pl: 1.5, borderRadius: '14px', border: '1px solid', borderColor: 'divider' }}
      >
        <InputBase
          multiline
          maxRows={6}
          fullWidth
          value={draft}
          disabled={running || triesLeft === 0}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (canSend) send(draft);
            }
          }}
          placeholder={triesLeft === 0
            ? L('Sign up free to keep changing it', '免费注册后可以继续修改')
            : page ? L('Tell the AI what to change…', '告诉 AI 要怎么改…') : L('Describe your study…', '描述你的研究…')}
          inputProps={{ maxLength: 4000, 'aria-label': L('Message to the AI', '发给 AI 的消息'), 'data-testid': 'guest-try-input' }}
          sx={{ fontSize: 14 }}
        />
        <Tooltip title={L('Send', '发送')}>
          <span>
            <IconButton type="submit" size="small" disabled={!canSend} aria-label={L('Send', '发送')} data-testid="guest-try-send" color="primary">
              <ArrowUpward fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
      </Box>
    </Paper>
  );

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default', display: 'flex', flexDirection: 'column' }}>
      <PublicHeader />
      <Container maxWidth="xl" sx={{ py: { xs: 2, md: 3 }, flex: 1 }} data-testid="guest-try">
        <Paper
          elevation={0}
          data-testid="guest-try-save"
          sx={{
            p: { xs: 2, sm: 2.25 },
            mb: 2,
            borderRadius: '14px',
            border: '1px solid',
            borderColor: 'primary.light',
            display: 'flex',
            gap: 2,
            alignItems: { xs: 'stretch', md: 'center' },
            flexDirection: { xs: 'column', md: 'row' },
          }}
        >
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontWeight: 700 }}>
              {config ? L('Click through your survey, and ask the AI Assistant for changes.', '可以点着试走你的调查，有要改的直接跟 AI 助手说。') : L('Trying without an account', '免登录试用')}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {L(
                'To keep it, use your own images, send the link and collect answers: sign up free (no e-mail check). This survey moves into your account.',
                '想保存、换成自己的图片、发链接收数据：免费注册即可（不用验证邮箱），这份调查会自动存进你的账号。',
              )}
            </Typography>
          </Box>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', flexShrink: 0 }}>
            <Button variant="contained" startIcon={<SaveOutlined />} onClick={signUp} data-testid="guest-try-signup">
              {config ? L('Save it (sign up free)', '保存（免费注册）') : L('Sign up free', '免费注册')}
            </Button>
            <Button variant="outlined" onClick={signIn}>{L('I have an account', '已有账号，登录')}</Button>
          </Box>
        </Paper>

        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1.7fr) minmax(320px, 1fr)' }, gap: 2, alignItems: 'start' }}>
          <Box sx={{ minWidth: 0, order: { xs: 2, md: 1 } }}>
            {config ? (
              <>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap', mb: 1 }}>
                  <Typography variant="body2" color="text.secondary">
                    {L('Preview only: nothing you answer here is saved.', '仅预览，在这里填的内容不会保存。')}
                  </Typography>
                  <ToggleButtonGroup
                    size="small"
                    exclusive
                    value={viewport}
                    onChange={(_, value) => value && setViewport(value)}
                    aria-label={L('Preview size', '预览尺寸')}
                    data-testid="guest-try-viewport"
                  >
                    <ToggleButton value="desktop" sx={{ px: 1.25, py: 0.25, gap: 0.5 }}>
                      <DesktopWindowsOutlined sx={{ fontSize: 16 }} />{L('Computer', '电脑')}
                    </ToggleButton>
                    <ToggleButton value="mobile" sx={{ px: 1.25, py: 0.25, gap: 0.5 }}>
                      <PhoneIphone sx={{ fontSize: 16 }} />{L('Phone', '手机')}
                    </ToggleButton>
                  </ToggleButtonGroup>
                </Box>
                {/* The same walk-through check as in Studio; its fix button asks the AI here (one try). */}
                <StudioWalkCheck project={guestProject} config={config} onAskAi={running ? null : (text) => send(text)} />
                <SurveyPreview key={page.id} config={config} currentProject={{}} interactive viewport={viewport} showMediaAssignment={false} hideSiteImportNotice />
              </>
            ) : (
              <Paper elevation={0} sx={{ p: 4, borderRadius: '14px', border: '1px dashed', borderColor: 'divider', textAlign: 'center', color: 'text.secondary' }}>
                {L('The survey appears here once the AI has written it.', 'AI 写好后，调查会显示在这里。')}
              </Paper>
            )}
          </Box>
          <Box sx={{ minWidth: 0, order: { xs: 1, md: 2 } }}>{chat}</Box>
        </Box>
      </Container>
    </Box>
  );
}
