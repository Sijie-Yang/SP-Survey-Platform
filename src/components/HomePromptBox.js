import React, { useState } from 'react';
import { Box, Chip, IconButton, InputBase, Stack, Tooltip, Typography } from '@mui/material';
import { ArrowUpward } from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import { uiPair } from '../lib/uiLanguages';
import { TRY_PATH, saveGuestStudy } from '../lib/guestStudy';
import { WORKSPACE_PATH } from '../lib/researcherEntry';

export const HOME_PROMPT_EXAMPLES = [
  {
    en: 'Participants compare two street photos and pick the one that looks safer for cycling, 20 pairs, then age and gender.',
    zh: '参与者两两比较街景照片，选出哪条看起来骑车更安全，做 20 组，最后问年龄和性别。',
  },
  {
    en: 'Rate 10 park photos for how restorative they feel (1–7), then a few questions about how often people visit parks.',
    zh: '给 10 张公园照片打分，评价让人放松恢复的程度（1–7 分），最后问几道平时去公园的频率。',
  },
  {
    en: 'Show window-view photos from offices and ask how satisfied people would be with each view, plus one open comment.',
    zh: '展示办公室窗外景观照片，问参与者对每个窗景的满意度，再留一个开放评论。',
  },
];

/**
 * The homepage prompt box: describe a study and the built-in AI writes it.
 * Signed in, Studio writes it as usual; not signed in, /try writes a first
 * version to click through, and signing up keeps it.
 */
export default function HomePromptBox({ language = 'en', signedIn = false }) {
  const L = (en, zh) => uiPair(language, en, zh);
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const submit = () => {
    const prompt = text.trim();
    if (!prompt) return;
    if (signedIn) {
      saveGuestStudy({ prompt });
      navigate(WORKSPACE_PATH);
    } else {
      navigate(TRY_PATH, { state: { prompt } });
    }
  };
  return (
    <Box data-testid="home-prompt" sx={{ maxWidth: 720, mx: 'auto', mb: 3, textAlign: 'left' }}>
      <Box
        component="form"
        onSubmit={(e) => { e.preventDefault(); submit(); }}
        sx={{
          display: 'flex',
          alignItems: 'flex-end',
          gap: 1,
          p: { xs: 1.25, sm: 1.5 },
          pl: { xs: 2, sm: 2.5 },
          borderRadius: '22px',
          bgcolor: 'rgba(255,255,255,0.97)',
          boxShadow: '0 18px 50px rgba(0,0,0,0.28)',
          color: 'text.primary',
        }}
      >
        <InputBase
          multiline
          minRows={2}
          maxRows={8}
          fullWidth
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={L('Describe the study you want to run…', '描述你想做的研究，AI 帮你做成调查…')}
          inputProps={{ maxLength: 4000, 'aria-label': L('Describe your study', '描述你的研究'), 'data-testid': 'home-prompt-input' }}
          sx={{ fontSize: { xs: '1rem', md: '1.05rem' }, py: 0.5 }}
        />
        <Tooltip title={L('Make it with AI', '让 AI 生成')}>
          <span>
            <IconButton
              type="submit"
              disabled={!text.trim()}
              aria-label={L('Make it with AI', '让 AI 生成')}
              data-testid="home-prompt-send"
              sx={{
                bgcolor: 'primary.main',
                color: '#fff',
                '&:hover': { bgcolor: 'primary.dark' },
                '&.Mui-disabled': { bgcolor: 'action.disabledBackground', color: 'action.disabled' },
              }}
            >
              <ArrowUpward />
            </IconButton>
          </span>
        </Tooltip>
      </Box>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" justifyContent="center" sx={{ mt: 1.5 }}>
        {HOME_PROMPT_EXAMPLES.map((ex) => {
          const value = L(ex.en, ex.zh);
          return (
            <Chip
              key={ex.en}
              label={value.length > 28 ? `${value.slice(0, 28)}…` : value}
              onClick={() => setText(value)}
              size="small"
              sx={{
                color: '#fff',
                bgcolor: 'rgba(255,255,255,0.14)',
                border: '1px solid rgba(255,255,255,0.35)',
                backdropFilter: 'blur(8px)',
                maxWidth: '100%',
                '&:hover': { bgcolor: 'rgba(255,255,255,0.24)' },
              }}
            />
          );
        })}
      </Stack>
      {!signedIn && (
        <Typography variant="caption" component="p" sx={{ mt: 1, textAlign: 'center', opacity: 0.85, textShadow: '0 1px 8px rgba(0,0,0,0.4)' }}>
          {L('No account needed to try. Sign up free when you want to keep it and collect data.', '不用注册就能试。想保存、发链接收数据时再免费注册。')}
        </Typography>
      )}
    </Box>
  );
}
