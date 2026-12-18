import React, { useEffect, useState } from 'react';
import { Box, Button, Typography } from '@mui/material';
import { resolveSurveyUiLanguage } from '../lib/surveyLocale';
import { PLATFORM_PRESETS } from '../lib/recruitment';

export const RECRUITMENT_REDIRECT_SECONDS = 3;

const OTHER_PLATFORM = {
  en: 'the recruitment platform', zh: '招募平台', 'zh-TW': '招募平台', ja: '募集プラットフォーム', ko: '모집 플랫폼',
  fi: 'rekrytointipalvelu', es: 'la plataforma de reclutamiento', fr: 'la plateforme de recrutement', de: 'die Rekrutierungsplattform', pt: 'a plataforma de recrutamento',
};

const TEXT = {
  en: {
    complete: 'Thank you! Your answers are saved.',
    already_done: 'You have already completed this survey.',
    quota_full: 'This survey has reached its number of participants.',
    returning: (platform, n) => `Returning you to ${platform} in ${n} s…`,
    returnNow: (platform) => `Return to ${platform} now`,
    code: 'Completion code:',
    codeHint: 'If the page does not move on, copy this code into the platform.',
    noReturn: 'You can close this page.',
  },
  zh: {
    complete: '感谢参与！回答已保存。',
    already_done: '你已经完成过这份问卷。',
    quota_full: '这份问卷的名额已满。',
    returning: (platform, n) => `${n} 秒后自动返回 ${platform}…`,
    returnNow: (platform) => `立即返回 ${platform}`,
    code: '完成码：',
    codeHint: '如果页面没有跳转，请把这个完成码复制到平台上。',
    noReturn: '可以关闭本页了。',
  },
  'zh-TW': {
    complete: '感謝參與！回答已儲存。',
    already_done: '你已經完成過這份問卷。',
    quota_full: '這份問卷的名額已滿。',
    returning: (platform, n) => `${n} 秒後自動返回 ${platform}…`,
    returnNow: (platform) => `立即返回 ${platform}`,
    code: '完成代碼：',
    codeHint: '如果頁面沒有跳轉，請把這個完成代碼複製到平台上。',
    noReturn: '可以關閉本頁了。',
  },
  ja: {
    complete: 'ありがとうございました。回答を保存しました。',
    already_done: 'この調査にはすでに回答済みです。',
    quota_full: 'この調査は定員に達しました。',
    returning: (platform, n) => `${n} 秒後に ${platform} に戻ります…`,
    returnNow: (platform) => `今すぐ ${platform} に戻る`,
    code: '完了コード：',
    codeHint: 'ページが移動しない場合は、このコードをプラットフォームに貼り付けてください。',
    noReturn: 'このページを閉じてかまいません。',
  },
  ko: {
    complete: '감사합니다! 응답이 저장되었습니다.',
    already_done: '이미 이 조사를 완료하셨습니다.',
    quota_full: '이 조사는 참여 인원이 마감되었습니다.',
    returning: (platform, n) => `${n}초 후 ${platform}(으)로 돌아갑니다…`,
    returnNow: (platform) => `지금 ${platform}(으)로 돌아가기`,
    code: '완료 코드:',
    codeHint: '페이지가 이동하지 않으면 이 코드를 플랫폼에 붙여 넣으세요.',
    noReturn: '이 페이지를 닫으셔도 됩니다.',
  },
  fi: {
    complete: 'Kiitos! Vastauksesi on tallennettu.',
    already_done: 'Olet jo vastannut tähän kyselyyn.',
    quota_full: 'Kyselyyn on jo saatu tarvittava määrä vastaajia.',
    returning: (platform, n) => `Palaat palveluun ${platform} ${n} s kuluttua…`,
    returnNow: (platform) => `Palaa palveluun ${platform} nyt`,
    code: 'Valmistumiskoodi:',
    codeHint: 'Jos sivu ei siirry eteenpäin, kopioi tämä koodi palveluun.',
    noReturn: 'Voit sulkea tämän sivun.',
  },
  es: {
    complete: '¡Gracias! Tus respuestas se han guardado.',
    already_done: 'Ya has completado esta encuesta.',
    quota_full: 'Esta encuesta ya tiene todos sus participantes.',
    returning: (platform, n) => `Volviendo a ${platform} en ${n} s…`,
    returnNow: (platform) => `Volver ahora a ${platform}`,
    code: 'Código de finalización:',
    codeHint: 'Si la página no avanza, copia este código en la plataforma.',
    noReturn: 'Ya puedes cerrar esta página.',
  },
  fr: {
    complete: 'Merci ! Vos réponses sont enregistrées.',
    already_done: 'Vous avez déjà répondu à cette enquête.',
    quota_full: 'Cette enquête a atteint son nombre de participants.',
    returning: (platform, n) => `Retour vers ${platform} dans ${n} s…`,
    returnNow: (platform) => `Retourner sur ${platform} maintenant`,
    code: 'Code de fin :',
    codeHint: 'Si la page ne change pas, copiez ce code sur la plateforme.',
    noReturn: 'Vous pouvez fermer cette page.',
  },
  de: {
    complete: 'Danke! Ihre Antworten sind gespeichert.',
    already_done: 'Sie haben diese Umfrage bereits abgeschlossen.',
    quota_full: 'Diese Umfrage hat ihre Teilnehmerzahl erreicht.',
    returning: (platform, n) => `Zurück zu ${platform} in ${n} s…`,
    returnNow: (platform) => `Jetzt zu ${platform} zurückkehren`,
    code: 'Abschlusscode:',
    codeHint: 'Falls die Seite nicht weitergeht, kopieren Sie diesen Code in die Plattform.',
    noReturn: 'Sie können diese Seite schließen.',
  },
  pt: {
    complete: 'Obrigado! As suas respostas foram guardadas.',
    already_done: 'Já completou este inquérito.',
    quota_full: 'Este inquérito já atingiu o número de participantes.',
    returning: (platform, n) => `A regressar a ${platform} em ${n} s…`,
    returnNow: (platform) => `Regressar já a ${platform}`,
    code: 'Código de conclusão:',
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
  const name = platform === 'other' ? (OTHER_PLATFORM[language] || OTHER_PLATFORM.en) : (PLATFORM_PRESETS[platform]?.label || '');
  // Already-completed participants are not moved on automatically; they choose to go back.
  const auto = Boolean(returnUrl) && outcome !== 'already_done';
  const [left, setLeft] = useState(RECRUITMENT_REDIRECT_SECONDS);

  useEffect(() => {
    if (!auto) return undefined;
    if (left <= 0) { redirect(returnUrl); return undefined; }
    const timer = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [auto, left, returnUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Box sx={{ maxWidth: 560, mx: 'auto', p: 4, textAlign: 'center' }} data-testid="recruitment-return">
      <Typography variant="h5" sx={{ mb: 2, fontWeight: 600 }}>{t[outcome] || t.complete}</Typography>
      {message && outcome === 'complete' && <Typography variant="body1" sx={{ mb: 2 }}>{message}</Typography>}
      {auto && <Typography variant="body1" color="text.secondary" sx={{ mb: 2 }}>{t.returning(name, Math.max(left, 0))}</Typography>}
      {returnUrl && (
        <Button variant="contained" href={returnUrl} sx={{ mb: 2 }}>{t.returnNow(name)}</Button>
      )}
      {code && (
        <Box sx={{ mt: 1 }}>
          <Typography variant="body1" sx={{ fontWeight: 600, letterSpacing: 1 }}>
            {t.code} <strong data-testid="recruitment-code">{code}</strong>
          </Typography>
          <Typography variant="caption" color="text.secondary">{t.codeHint}</Typography>
        </Box>
      )}
      {!returnUrl && !code && <Typography variant="body2" color="text.secondary">{t.noReturn}</Typography>}
    </Box>
  );
}
