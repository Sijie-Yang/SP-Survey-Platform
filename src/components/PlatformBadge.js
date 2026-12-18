import React from 'react';
import { Box, Link } from '@mui/material';
import { resolveSurveyJsLocale, resolveSurveyUiLanguage } from '../lib/surveyLocale';

export const PLATFORM_BADGE_URL = 'https://sp-survey.org/?ref=survey';

// "Made with <logo>" on the thank-you screen, in each of the site's languages.
const MADE_WITH = {
  en: ['Made with', ''],
  zh: ['用', '制作'],
  'zh-TW': ['用', '製作'],
  ja: ['', 'で作成'],
  ko: ['', '(으)로 제작'],
  fi: ['Tehty palvelulla', ''],
  es: ['Hecho con', ''],
  fr: ['Réalisé avec', ''],
  de: ['Erstellt mit', ''],
  pt: ['Feito com', ''],
};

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
    const [before, after] = MADE_WITH[resolveSurveyUiLanguage(locale)] || MADE_WITH.en;
    return (
      <Box component="footer" sx={{ textAlign: 'center', py: 2, ...sx }}>
        <Link href={PLATFORM_BADGE_URL} target="_blank" rel="noopener" underline="none"
          variant="caption" color="text.secondary" data-testid="platform-badge"
          sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, opacity: 0.75, '&:hover': { opacity: 1 } }}>
          {before && <span>{before}</span>}
          <Box component="img" src="/logo-web-header.png" alt="SP-Survey" sx={{ height: 18, width: 'auto', display: 'block' }} />
          {after && <span>{after}</span>}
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
