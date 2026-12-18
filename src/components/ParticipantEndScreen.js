import React, { useEffect, useRef, useState } from 'react';
import { Box, ButtonBase, Typography } from '@mui/material';
import CheckRounded from '@mui/icons-material/CheckRounded';
import ContentCopyRounded from '@mui/icons-material/ContentCopyRounded';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import { resolveSurveyUiLanguage } from '../lib/surveyLocale';

/**
 * The platform's own last screen for a participant (thank-you, completion code,
 * return to a recruitment platform). One layout for every language and screen
 * size: the content sits in the middle of the window, the code is in a box of
 * its own with a copy button, and the footer stays at the bottom.
 */

const COPY = {
  en: ['Copy', 'Copied'],
  zh: ['复制', '已复制'],
  'zh-TW': ['複製', '已複製'],
  ja: ['コピー', 'コピーしました'],
  ko: ['복사', '복사됨'],
  fi: ['Kopioi', 'Kopioitu'],
  es: ['Copiar', 'Copiado'],
  fr: ['Copier', 'Copié'],
  de: ['Kopieren', 'Kopiert'],
  pt: ['Copiar', 'Copiado'],
};

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

/** "Completion code:" → "Completion code" (the box needs no colon). */
function withoutColon(label) {
  return String(label || '').replace(/\s*[:\uFF1A]\s*$/, '');
}

/** Rough width of a line: a Chinese, Japanese or Korean character takes two Latin letters' room. */
function displayWidth(text) {
  let n = 0;
  for (const ch of String(text || '')) n += ch.codePointAt(0) > 0x2e7f ? 2 : 1;
  return n;
}

async function copyText(text, node) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older in-app browsers: select the code and use the old command.
    try {
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return document.execCommand('copy');
    } catch {
      return false;
    }
  }
}

/** The code a participant takes back to the panel: large, in its own box, one press to copy. */
export function CompletionCodeCard({ label, code, hint = '', locale, sx }) {
  const [copyLabel, copiedLabel] = COPY[resolveSurveyUiLanguage(locale)] || COPY.en;
  const [copied, setCopied] = useState(false);
  const codeRef = useRef(null);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!code) return null;
  const text = String(code);
  const long = text.length > 12;
  const onCopy = async () => {
    if (!(await copyText(text, codeRef.current))) return;
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2000);
  };
  return (
    <Box sx={{ width: '100%', maxWidth: 360, mx: 'auto', ...sx }}>
      <Box
        data-testid="completion-code-card"
        sx={{
          border: '1px solid', borderColor: 'divider', borderRadius: 2, bgcolor: 'background.paper',
          px: 2.5, pt: 1.75, pb: 1.5, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.75,
        }}
      >
        <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.4 }}>{withoutColon(label)}</Typography>
        <Typography
          ref={codeRef}
          component="strong"
          data-testid="completion-code"
          sx={{
            fontFamily: MONO, fontWeight: 700, color: 'text.primary', userSelect: 'all',
            fontSize: long ? 17 : { xs: 24, sm: 28 }, lineHeight: 1.3,
            letterSpacing: long ? '0.02em' : '0.12em', mr: long ? 0 : '-0.12em',
            overflowWrap: 'anywhere', maxWidth: '100%',
          }}
        >
          {text}
        </Typography>
        <ButtonBase
          onClick={onCopy}
          data-testid="completion-code-copy"
          sx={{
            mt: 0.25, px: 1.25, py: 0.5, borderRadius: 999, gap: 0.5, fontSize: 13, fontWeight: 500, lineHeight: 1.4,
            color: copied ? 'success.main' : 'text.secondary',
            transition: 'background-color 120ms ease, color 120ms ease',
            '&:hover': { bgcolor: 'action.hover', color: copied ? 'success.main' : 'text.primary' },
            '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
          }}
        >
          {copied ? <CheckRounded sx={{ fontSize: 16 }} /> : <ContentCopyRounded sx={{ fontSize: 15 }} />}
          <span aria-live="polite">{copied ? copiedLabel : copyLabel}</span>
        </ButtonBase>
      </Box>
      {hint && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1, lineHeight: 1.5, textWrap: 'balance' }}>
          {hint}
        </Typography>
      )}
    </Box>
  );
}

/**
 * tone 'done': a green tick (answers saved). tone 'info': a plain mark (already done, survey full).
 * `footer` stays at the bottom of the window. `lang` (a language id) lets the browser pick the
 * right glyphs and line breaks for Chinese, Japanese and Korean.
 */
export default function ParticipantEndScreen({ tone = 'done', title, message = '', children, footer = null, testId, lang }) {
  const done = tone !== 'info';
  return (
    <Box sx={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'center', px: 3, boxSizing: 'border-box' }} data-testid={testId} lang={lang || undefined}>
      <Box
        component="main"
        sx={{
          flex: 1, width: '100%', maxWidth: 480, display: 'flex', flexDirection: 'column', alignItems: 'center',
          justifyContent: 'center', textAlign: 'center', pt: 6,
          // A little above the middle: where the eye lands first.
          pb: { xs: '10vh', sm: '14vh' },
        }}
      >
        <Box
          aria-hidden
          sx={{
            width: 56, height: 56, borderRadius: '50%', display: 'grid', placeItems: 'center', mb: 2.5,
            bgcolor: done ? 'success.main' : 'grey.200', color: done ? '#fff' : 'text.secondary',
          }}
        >
          {done ? <CheckRounded sx={{ fontSize: 34 }} /> : <InfoOutlined sx={{ fontSize: 30 }} />}
        </Box>
        <Typography component="h1" sx={{ fontSize: displayWidth(title) > 24 ? { xs: 20, sm: 22 } : { xs: 24, sm: 28 }, fontWeight: 700, lineHeight: 1.35, textWrap: 'balance', wordBreak: 'auto-phrase' }}>
          {title}
        </Typography>
        {message && (
          <Typography variant="body1" color="text.secondary" sx={{ mt: 1, maxWidth: 420, lineHeight: 1.6, whiteSpace: 'pre-line', textWrap: 'pretty', wordBreak: 'auto-phrase' }}>
            {message}
          </Typography>
        )}
        {children}
      </Box>
      {footer}
    </Box>
  );
}
