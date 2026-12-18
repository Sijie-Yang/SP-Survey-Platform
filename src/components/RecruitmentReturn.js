import React, { useEffect, useState } from 'react';
import { Button, Typography } from '@mui/material';
import ParticipantEndScreen, { CompletionCodeCard } from './ParticipantEndScreen';
import { resolveSurveyUiLanguage } from '../lib/surveyLocale';
import { PLATFORM_PRESETS } from '../lib/recruitment';

export const RECRUITMENT_REDIRECT_SECONDS = 3;

// Per language: the title and line for each outcome, the way back to a named platform
// (`returning`, `returnNow`) and to an unnamed one (`…Other`: written out, so each
// language keeps its own grammar), and the code box.
const TEXT = {
  en: {
    thanks: 'Thank you!',
    saved: 'Your answers are saved.',
    already_done: 'You have already completed this survey.',
    quota_full: 'This survey has reached its number of participants.',
    returning: (platform, n) => `Returning you to ${platform} in ${n} s…`,
    returnNow: (platform) => `Return to ${platform} now`,
    returningOther: (n) => `Returning you to the recruitment platform in ${n} s…`,
    returnNowOther: 'Return to the recruitment platform now',
    code: 'Completion code',
    codeHint: 'If the page does not move on, copy this code into the platform.',
    noReturn: 'You can close this page.',
  },
  zh: {
    thanks: '感谢参与！',
    saved: '回答已保存。',
    already_done: '你已经完成过这份问卷。',
    quota_full: '这份问卷的名额已满。',
    returning: (platform, n) => `${n} 秒后自动返回 ${platform}…`,
    returnNow: (platform) => `立即返回 ${platform}`,
    returningOther: (n) => `${n} 秒后自动返回招募平台…`,
    returnNowOther: '立即返回招募平台',
    code: '完成码',
    codeHint: '如果页面没有跳转，请把这个完成码复制到平台上。',
    noReturn: '可以关闭本页了。',
  },
  'zh-TW': {
    thanks: '感謝參與！',
    saved: '回答已儲存。',
    already_done: '你已經完成過這份問卷。',
    quota_full: '這份問卷的名額已滿。',
    returning: (platform, n) => `${n} 秒後自動返回 ${platform}…`,
    returnNow: (platform) => `立即返回 ${platform}`,
    returningOther: (n) => `${n} 秒後自動返回招募平台…`,
    returnNowOther: '立即返回招募平台',
    code: '完成代碼',
    codeHint: '如果頁面沒有跳轉，請把這個完成代碼複製到平台上。',
    noReturn: '可以關閉本頁了。',
  },
  ja: {
    thanks: 'ありがとうございました',
    saved: '回答を保存しました。',
    already_done: 'この調査にはすでに回答済みです。',
    quota_full: 'この調査は定員に達しました。',
    returning: (platform, n) => `${n} 秒後に ${platform} に戻ります…`,
    returnNow: (platform) => `今すぐ ${platform} に戻る`,
    returningOther: (n) => `${n} 秒後に募集プラットフォームに戻ります…`,
    returnNowOther: '今すぐ募集プラットフォームに戻る',
    code: '完了コード',
    codeHint: 'ページが移動しない場合は、このコードをプラットフォームに貼り付けてください。',
    noReturn: 'このページを閉じてかまいません。',
  },
  ko: {
    thanks: '감사합니다',
    saved: '응답이 저장되었습니다.',
    already_done: '이미 이 조사를 완료하셨습니다.',
    quota_full: '이 조사는 참여 인원이 마감되었습니다.',
    returning: (platform, n) => `${n}초 후 ${platform} 페이지로 돌아갑니다…`,
    returnNow: (platform) => `지금 ${platform} 페이지로 돌아가기`,
    returningOther: (n) => `${n}초 후 모집 플랫폼으로 돌아갑니다…`,
    returnNowOther: '지금 모집 플랫폼으로 돌아가기',
    code: '완료 코드',
    codeHint: '페이지가 이동하지 않으면 이 코드를 플랫폼에 붙여 넣으세요.',
    noReturn: '이 페이지를 닫으셔도 됩니다.',
  },
  fi: {
    thanks: 'Kiitos!',
    saved: 'Vastauksesi on tallennettu.',
    already_done: 'Olet jo vastannut tähän kyselyyn.',
    quota_full: 'Kyselyyn on jo saatu tarvittava määrä vastaajia.',
    returning: (platform, n) => `Palaat palveluun ${platform} ${n} s kuluttua…`,
    returnNow: (platform) => `Palaa palveluun ${platform} nyt`,
    returningOther: (n) => `Palaat rekrytointipalveluun ${n} s kuluttua…`,
    returnNowOther: 'Palaa rekrytointipalveluun nyt',
    code: 'Valmistumiskoodi',
    codeHint: 'Jos sivu ei siirry eteenpäin, kopioi tämä koodi palveluun.',
    noReturn: 'Voit sulkea tämän sivun.',
  },
  es: {
    thanks: '¡Gracias!',
    saved: 'Tus respuestas se han guardado.',
    already_done: 'Ya has completado esta encuesta.',
    quota_full: 'Esta encuesta ya tiene todos sus participantes.',
    returning: (platform, n) => `Volviendo a ${platform} en ${n} s…`,
    returnNow: (platform) => `Volver ahora a ${platform}`,
    returningOther: (n) => `Volviendo a la plataforma de reclutamiento en ${n} s…`,
    returnNowOther: 'Volver ahora a la plataforma',
    code: 'Código de finalización',
    codeHint: 'Si la página no avanza, copia este código en la plataforma.',
    noReturn: 'Ya puedes cerrar esta página.',
  },
  fr: {
    thanks: 'Merci !',
    saved: 'Vos réponses sont enregistrées.',
    already_done: 'Vous avez déjà répondu à cette enquête.',
    quota_full: 'Cette enquête a atteint son nombre de participants.',
    returning: (platform, n) => `Retour vers ${platform} dans ${n} s…`,
    returnNow: (platform) => `Retourner sur ${platform} maintenant`,
    returningOther: (n) => `Retour vers la plateforme de recrutement dans ${n} s…`,
    returnNowOther: 'Retourner sur la plateforme',
    code: 'Code de fin',
    codeHint: 'Si la page ne change pas, copiez ce code sur la plateforme.',
    noReturn: 'Vous pouvez fermer cette page.',
  },
  de: {
    thanks: 'Danke!',
    saved: 'Ihre Antworten sind gespeichert.',
    already_done: 'Sie haben diese Umfrage bereits abgeschlossen.',
    quota_full: 'Diese Umfrage hat ihre Teilnehmerzahl erreicht.',
    returning: (platform, n) => `Zurück zu ${platform} in ${n} s…`,
    returnNow: (platform) => `Jetzt zu ${platform} zurückkehren`,
    returningOther: (n) => `Zurück zur Rekrutierungsplattform in ${n} s…`,
    returnNowOther: 'Jetzt zur Plattform zurückkehren',
    code: 'Abschlusscode',
    codeHint: 'Falls die Seite nicht weitergeht, kopieren Sie diesen Code in die Plattform.',
    noReturn: 'Sie können diese Seite schließen.',
  },
  pt: {
    thanks: 'Obrigado!',
    saved: 'As suas respostas foram guardadas.',
    already_done: 'Já completou este inquérito.',
    quota_full: 'Este inquérito já atingiu o número de participantes.',
    returning: (platform, n) => `A regressar a ${platform} em ${n} s…`,
    returnNow: (platform) => `Regressar já a ${platform}`,
    returningOther: (n) => `A regressar à plataforma de recrutamento em ${n} s…`,
    returnNowOther: 'Regressar já à plataforma',
    code: 'Código de conclusão',
    codeHint: 'Se a página não avançar, copie este código para a plataforma.',
    noReturn: 'Pode fechar esta página.',
  },
};

/**
 * End page for a participant who came from a recruitment platform: the answers are already saved
 * (or there is nothing to save); this only sends them back, with the code as a fallback.
 */
export default function RecruitmentReturn({ outcome, returnUrl = '', code = '', platform, locale, message = '', redirect = (url) => window.location.assign(url) }) {
  const language = resolveSurveyUiLanguage(locale);
  const t = TEXT[language] || TEXT.en;
  const name = platform === 'other' ? '' : (PLATFORM_PRESETS[platform]?.label || '');
  const complete = !t[outcome];
  // Already-completed participants are not moved on automatically; they choose to go back.
  const auto = Boolean(returnUrl) && outcome !== 'already_done';
  const [left, setLeft] = useState(RECRUITMENT_REDIRECT_SECONDS);

  useEffect(() => {
    if (!auto) return undefined;
    if (left <= 0) { redirect(returnUrl); return undefined; }
    const timer = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [auto, left, returnUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  const seconds = Math.max(left, 0);
  return (
    <ParticipantEndScreen
      tone={complete ? 'done' : 'info'}
      title={complete ? t.thanks : t[outcome]}
      message={complete ? (message || t.saved) : (!returnUrl && !code ? t.noReturn : '')}
      lang={language}
      testId="recruitment-return"
    >
      {returnUrl && (
        <Button variant="contained" disableElevation href={returnUrl} sx={{ mt: 3, borderRadius: 999, px: 3, py: 1, textTransform: 'none', lineHeight: 1.4, textWrap: 'balance' }}>
          {name ? t.returnNow(name) : t.returnNowOther}
        </Button>
      )}
      {auto && (
        <Typography variant="caption" color="text.secondary" sx={{ mt: 1.25, lineHeight: 1.5, textWrap: 'balance', fontVariantNumeric: 'tabular-nums' }}>
          {name ? t.returning(name, seconds) : t.returningOther(seconds)}
        </Typography>
      )}
      <CompletionCodeCard label={t.code} code={code} hint={t.codeHint} locale={language} sx={{ mt: 3.5 }} />
    </ParticipantEndScreen>
  );
}
