import React from 'react';
import { Alert, Typography } from '@mui/material';
import ParticipantEndScreen, { CompletionCodeCard } from './ParticipantEndScreen';
import PlatformBadge from './PlatformBadge';
import { resolveSurveyUiLanguage } from '../lib/surveyLocale';
import { participantChrome } from '../lib/participantChrome';
import { tf } from '../contexts/adminI18n';

/**
 * The thank-you screen after the answers are saved. `text` is the participant
 * dictionary of `locale` (the language this participant was reading), `info`
 * what the save returned, `message` the researcher's own closing words.
 */
export default function SurveyCompletedScreen({ text, locale, info, message = '', surveyJson }) {
  const chrome = participantChrome(locale);
  const savedLine = info.storage === 'own-supabase'
    ? chrome.savedOwn
    : info.storage === 'file'
      ? text.participantSavedLocally
      : text.participantSaved;
  // The researcher's own closing words (or the rounds count) come first; without
  // them the line under the title simply says the answers are saved.
  const ownMessage = message || (info.isRepeatMode ? tf(text.participantRoundsCompleted, { n: info.repeatTotal }) : '');
  return (
    <ParticipantEndScreen
      title={text.participantThanks}
      message={ownMessage || savedLine}
      footer={<PlatformBadge surveyJson={surveyJson} locale={locale} endScreen />}
      lang={resolveSurveyUiLanguage(locale)}
      testId="survey-completed"
    >
      <CompletionCodeCard label={text.participantCompletionCode} code={info.completionCode} locale={locale} sx={{ mt: 3.5 }} />
      {(info.participantId || ownMessage) && (
        <Typography variant="caption" color="text.secondary" sx={{ mt: 2, lineHeight: 1.7, overflowWrap: 'anywhere', fontFeatureSettings: '"calt" 0' }}>
          {info.participantId && <span style={{ display: 'block' }}>{text.participantIdLabel} {info.participantId}</span>}
          {ownMessage && <span style={{ display: 'block' }}>{savedLine}</span>}
        </Typography>
      )}
      {info.testFill && (
        <Alert severity="info" sx={{ mt: 3, textAlign: 'left' }} data-testid="participant-test-fill">
          {chrome.testFill}
        </Alert>
      )}
    </ParticipantEndScreen>
  );
}
