import React from 'react';
import { Alert, Typography } from '@mui/material';
import ParticipantEndScreen, { CompletionCodeCard } from './ParticipantEndScreen';
import PlatformBadge from './PlatformBadge';
import { resolveSurveyJsLocale, resolveSurveyUiLanguage } from '../lib/surveyLocale';
import { tf } from '../contexts/adminI18n';

/**
 * The thank-you screen after the answers are saved. `text` is the participant
 * dictionary of `locale` (the language this participant was reading), `info`
 * what the save returned, `message` the researcher's own closing words.
 */
export default function SurveyCompletedScreen({ text, locale, info, message = '', surveyJson }) {
  const zh = resolveSurveyJsLocale(locale) === 'zh-cn';
  const savedLine = info.storage === 'own-supabase'
    ? (zh ? '回答已写入研究者的 Supabase。' : "Your response was saved in the researcher's Supabase.")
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
          {zh
            ? '这是一份试填：这个研究还没有自己的图片，刚才看到的是平台的示例图片。这份回答已保存，但不计入研究结果。'
            : 'This was a test fill: the study has no images of its own yet, so you saw the platform\'s sample images. The response is saved but does not count toward the study\'s results.'}
        </Alert>
      )}
    </ParticipantEndScreen>
  );
}
