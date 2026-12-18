import React from 'react';
import { Box, Link } from '@mui/material';
import { resolveSurveyJsLocale } from '../lib/surveyLocale';

export const PLATFORM_BADGE_URL = 'https://sp-survey.org/?ref=survey';

/**
 * True when the participant page should carry the small "Made with SP-Survey" link.
 * An uploaded page is the researcher's own while it runs, so it gets none; the
 * thank-you screen after it (`endScreen`) is the platform's and does.
 */
export function showPlatformBadge(surveyJson, { endScreen = false } = {}) {
  if (!surveyJson) return false;
  if (surveyJson.hidePlatformBadge === true) return false;
  if (surveyJson.spSite?.html && !endScreen) return false;
  return true;
}

/** Small footer link on participant pages; researchers can turn it off in display settings. */
export default function PlatformBadge({ surveyJson, locale, sx, endScreen = false }) {
  if (!showPlatformBadge(surveyJson, { endScreen })) return null;
  if (endScreen) {
    // The logo alone: it carries the name, and reads the same in every language.
    return (
      <Box component="footer" sx={{ textAlign: 'center', pt: 2, pb: 3, ...sx }}>
        <Link href={PLATFORM_BADGE_URL} target="_blank" rel="noopener" underline="none" aria-label="SP-Survey"
          data-testid="platform-badge"
          sx={{ display: 'inline-block', lineHeight: 0, borderRadius: 1, opacity: 0.55, transition: 'opacity 150ms ease', '&:hover, &:focus-visible': { opacity: 1 } }}>
          <Box component="img" src="/logo-web-header.png" alt="SP-Survey" sx={{ height: 20, width: 'auto', display: 'block' }} />
        </Link>
      </Box>
    );
  }
  const zh = resolveSurveyJsLocale(locale) === 'zh-cn';
  return (
    <Box component="footer" sx={{ textAlign: 'center', py: 2, ...sx }}>
      <Link href={PLATFORM_BADGE_URL} target="_blank" rel="noopener" underline="hover"
        variant="caption" color="text.secondary" data-testid="platform-badge">
        {zh ? '用 SP-Survey 制作' : 'Made with SP-Survey'}
      </Link>
    </Box>
  );
}
