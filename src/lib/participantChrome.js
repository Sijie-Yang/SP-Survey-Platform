/**
 * The platform's own words around a survey, for participants, that the main
 * dictionary does not hold: loading, closed, could-not-load, the submit-error
 * notices, the test-fill notice, the bar under a page recorded as it is, and
 * the template try link's end screen ("try-out: not recorded", "do it again").
 * All ten site languages, so these screens follow the language a participant
 * was reading (lib/pageLanguage.js) like the thank-you screen does.
 *
 * Also remembers, per study on this device, which language that was: a
 * participant who comes back (continue-or-start-again dialog, "already
 * completed", "survey closed") is addressed in it before the page is on screen.
 */

import { UI_LANGUAGES } from './uiLanguages';
import { resolveSurveyUiLanguage } from './surveyLocale';

const TEXT = {
  en: {
    loading: 'Loading survey…',
    closedTitle: 'Survey closed',
    closedBody: 'This survey is no longer accepting responses. Thank you for your interest.',
    loadError: 'The survey could not be loaded.',
    retry: 'Try again',
    offline: 'You are offline. Reconnect, then retry the submission.',
    noRecovery: 'This browser could not save a recovery copy. Keep this page open or download your answers.',
    downloadBackup: 'Download answer backup',
    savedOwn: "Your response was saved in the researcher's Supabase.",
    testFill: "This was a test fill: the study has no images of its own yet, so you saw the platform's sample images. The response is saved but does not count toward the study's results.",
    recording: 'SP-Survey is recording your answers on this page as they are. It submits when the page finishes; if it does not, click “Finish and submit”.',
    finish: 'Finish and submit',
    refused: 'Not submitted yet: a required question has no recorded answer ({list}). Please answer and submit again; if you already answered everything, tell the researcher what this says.',
    refusedMore: ', {n} in all',
    listJoin: '; ',
    tryNotRecorded: 'Try-out: your answers were not recorded',
    tryAgain: 'Do it again',
  },
  zh: {
    loading: '正在加载问卷…',
    closedTitle: '问卷已关闭',
    closedBody: '这份问卷不再接收回答。感谢你的关注。',
    loadError: '问卷没有加载成功。',
    retry: '重试',
    offline: '网络已断开。连接恢复后，请点击重试提交。',
    noRecovery: '浏览器无法保存恢复副本，请保持此页面打开，或下载答卷备份。',
    downloadBackup: '下载答卷备份',
    savedOwn: '回答已写入研究者的 Supabase。',
    testFill: '这是一份试填：这个研究还没有自己的图片，刚才看到的是平台的示例图片。这份回答已保存，但不计入研究结果。',
    recording: 'SP-Survey 正在原样记录你在本页的作答。页面完成时会自动提交；如果没有自动提交，请点“完成并提交”。',
    finish: '完成并提交',
    refused: '还没有提交成功：有必答的题没有记录到答案（{list}）。请回到这些题补答后再提交；如果都已经答过，请把这句话告诉研究者。',
    refusedMore: ' 等 {n} 题',
    listJoin: '；',
    tryNotRecorded: '试做：你的回答没有被记录',
    tryAgain: '再做一次',
  },
  'zh-TW': {
    loading: '正在載入問卷…',
    closedTitle: '問卷已關閉',
    closedBody: '這份問卷不再接收回答。感謝你的關注。',
    loadError: '問卷沒有載入成功。',
    retry: '重試',
    offline: '網路已中斷。連線恢復後，請點擊重新提交。',
    noRecovery: '瀏覽器無法儲存復原副本，請保持此頁面開啟，或下載答卷備份。',
    downloadBackup: '下載答卷備份',
    savedOwn: '回答已寫入研究者的 Supabase。',
    testFill: '這是一份試填：這個研究還沒有自己的圖片，剛才看到的是平台的範例圖片。這份回答已儲存，但不計入研究結果。',
    recording: 'SP-Survey 正在原樣記錄你在本頁的作答。頁面完成時會自動提交；如果沒有自動提交，請點「完成並提交」。',
    finish: '完成並提交',
    refused: '還沒有提交成功：有必答的題目沒有記錄到答案（{list}）。請回到這些題目補答後再提交；如果都已經答過，請把這句話告訴研究者。',
    refusedMore: ' 等 {n} 題',
    listJoin: '；',
    tryNotRecorded: '試做：你的回答沒有被記錄',
    tryAgain: '再做一次',
  },
  ja: {
    loading: '調査を読み込んでいます…',
    closedTitle: '調査は終了しました',
    closedBody: 'この調査は回答の受け付けを終了しました。ご関心をお寄せいただきありがとうございます。',
    loadError: '調査を読み込めませんでした。',
    retry: 'もう一度試す',
    offline: 'オフラインです。接続が戻ってから、もう一度送信してください。',
    noRecovery: 'このブラウザでは復元用のコピーを保存できませんでした。このページを開いたままにするか、回答をダウンロードしてください。',
    downloadBackup: '回答のバックアップをダウンロード',
    savedOwn: '回答は研究者の Supabase に保存されました。',
    testFill: 'これは試し回答です。この調査にはまだ独自の画像がないため、プラットフォームのサンプル画像が表示されました。回答は保存されましたが、調査結果には含まれません。',
    recording: 'SP-Survey がこのページでの回答をそのまま記録しています。ページが終わると自動で送信されます。送信されない場合は「完了して送信」を押してください。',
    finish: '完了して送信',
    refused: 'まだ送信されていません。必須の質問に回答が記録されていません（{list}）。回答してからもう一度送信してください。すべて回答済みの場合は、この内容を研究者にお伝えください。',
    refusedMore: ' ほか、全 {n} 問',
    listJoin: '；',
    tryNotRecorded: 'お試し：回答は記録されていません',
    tryAgain: 'もう一度',
  },
  ko: {
    loading: '조사를 불러오는 중…',
    closedTitle: '조사가 종료되었습니다',
    closedBody: '이 조사는 더 이상 응답을 받지 않습니다. 관심 가져 주셔서 감사합니다.',
    loadError: '조사를 불러오지 못했습니다.',
    retry: '다시 시도',
    offline: '오프라인 상태입니다. 다시 연결한 뒤 제출을 다시 시도해 주세요.',
    noRecovery: '이 브라우저에 복구용 사본을 저장하지 못했습니다. 이 페이지를 열어 두거나 응답을 내려받아 주세요.',
    downloadBackup: '응답 백업 내려받기',
    savedOwn: '응답이 연구자의 Supabase에 저장되었습니다.',
    testFill: '시험 응답입니다. 이 연구에는 아직 자체 이미지가 없어 플랫폼의 예시 이미지가 표시되었습니다. 응답은 저장되었지만 연구 결과에는 포함되지 않습니다.',
    recording: 'SP-Survey가 이 페이지의 응답을 그대로 기록하고 있습니다. 페이지가 끝나면 자동으로 제출됩니다. 제출되지 않으면 “완료 및 제출”을 눌러 주세요.',
    finish: '완료 및 제출',
    refused: '아직 제출되지 않았습니다. 필수 질문에 기록된 응답이 없습니다({list}). 응답한 뒤 다시 제출해 주세요. 이미 모두 응답했다면 이 내용을 연구자에게 알려 주세요.',
    refusedMore: ' 등 총 {n}개',
    listJoin: '; ',
    tryNotRecorded: '체험: 응답이 기록되지 않았습니다',
    tryAgain: '다시 하기',
  },
  fi: {
    loading: 'Kyselyä ladataan…',
    closedTitle: 'Kysely on suljettu',
    closedBody: 'Tähän kyselyyn ei enää oteta vastauksia. Kiitos kiinnostuksestasi.',
    loadError: 'Kyselyä ei voitu ladata.',
    retry: 'Yritä uudelleen',
    offline: 'Olet offline-tilassa. Muodosta yhteys uudelleen ja yritä lähettää uudestaan.',
    noRecovery: 'Selain ei voinut tallentaa palautuskopiota. Pidä tämä sivu auki tai lataa vastauksesi.',
    downloadBackup: 'Lataa vastausten varmuuskopio',
    savedOwn: 'Vastauksesi tallennettiin tutkijan Supabase-tietokantaan.',
    testFill: 'Tämä oli koetäyttö: tutkimuksella ei vielä ole omia kuvia, joten näit alustan esimerkkikuvia. Vastaus on tallennettu, mutta sitä ei lasketa tutkimuksen tuloksiin.',
    recording: 'SP-Survey tallentaa tällä sivulla antamasi vastaukset sellaisinaan. Vastaukset lähetetään, kun sivu on valmis; jos niin ei käy, valitse ”Valmis, lähetä”.',
    finish: 'Valmis, lähetä',
    refused: 'Ei vielä lähetetty: pakolliseen kysymykseen ei ole tallennettu vastausta ({list}). Vastaa ja lähetä uudelleen; jos olet jo vastannut kaikkeen, kerro tämä viesti tutkijalle.',
    refusedMore: ', yhteensä {n}',
    listJoin: '; ',
    tryNotRecorded: 'Kokeilu: vastauksiasi ei tallennettu',
    tryAgain: 'Tee uudelleen',
  },
  es: {
    loading: 'Cargando la encuesta…',
    closedTitle: 'Encuesta cerrada',
    closedBody: 'Esta encuesta ya no admite respuestas. Gracias por tu interés.',
    loadError: 'No se pudo cargar la encuesta.',
    retry: 'Reintentar',
    offline: 'No tienes conexión. Vuelve a conectarte y reintenta el envío.',
    noRecovery: 'El navegador no pudo guardar una copia de recuperación. Mantén esta página abierta o descarga tus respuestas.',
    downloadBackup: 'Descargar copia de las respuestas',
    savedOwn: 'Tu respuesta se guardó en el Supabase del equipo investigador.',
    testFill: 'Esto fue una prueba: el estudio aún no tiene imágenes propias, así que viste las imágenes de ejemplo de la plataforma. La respuesta se guardó, pero no cuenta para los resultados del estudio.',
    recording: 'SP-Survey registra tus respuestas en esta página tal como son. Se envían cuando la página termina; si no ocurre, pulsa «Terminar y enviar».',
    finish: 'Terminar y enviar',
    refused: 'Aún no se ha enviado: una pregunta obligatoria no tiene respuesta registrada ({list}). Responde y vuelve a enviar; si ya respondiste a todo, comunica este mensaje al equipo investigador.',
    refusedMore: ', {n} en total',
    listJoin: '; ',
    tryNotRecorded: 'Prueba: tus respuestas no se han registrado',
    tryAgain: 'Hacerlo de nuevo',
  },
  fr: {
    loading: 'Chargement de l’enquête…',
    closedTitle: 'Enquête fermée',
    closedBody: 'Cette enquête n’accepte plus de réponses. Merci de votre intérêt.',
    loadError: 'L’enquête n’a pas pu être chargée.',
    retry: 'Réessayer',
    offline: 'Vous êtes hors ligne. Reconnectez-vous, puis réessayez l’envoi.',
    noRecovery: 'Ce navigateur n’a pas pu enregistrer de copie de secours. Gardez cette page ouverte ou téléchargez vos réponses.',
    downloadBackup: 'Télécharger une copie des réponses',
    savedOwn: 'Votre réponse a été enregistrée dans le Supabase de l’équipe de recherche.',
    testFill: 'Ceci était un essai : l’étude n’a pas encore ses propres images, vous avez donc vu les images d’exemple de la plateforme. La réponse est enregistrée mais ne compte pas dans les résultats de l’étude.',
    recording: 'SP-Survey enregistre vos réponses sur cette page telles quelles. Elles sont envoyées quand la page se termine ; sinon, cliquez sur « Terminer et envoyer ».',
    finish: 'Terminer et envoyer',
    refused: 'Pas encore envoyé : une question obligatoire n’a pas de réponse enregistrée ({list}). Répondez puis renvoyez ; si vous avez déjà répondu à tout, transmettez ce message à l’équipe de recherche.',
    refusedMore: ', {n} au total',
    listJoin: ' ; ',
    tryNotRecorded: 'Essai : vos réponses n’ont pas été enregistrées',
    tryAgain: 'Recommencer',
  },
  de: {
    loading: 'Umfrage wird geladen…',
    closedTitle: 'Umfrage geschlossen',
    closedBody: 'Diese Umfrage nimmt keine Antworten mehr an. Vielen Dank für Ihr Interesse.',
    loadError: 'Die Umfrage konnte nicht geladen werden.',
    retry: 'Erneut versuchen',
    offline: 'Sie sind offline. Stellen Sie die Verbindung wieder her und senden Sie dann erneut.',
    noRecovery: 'Der Browser konnte keine Sicherungskopie speichern. Lassen Sie diese Seite geöffnet oder laden Sie Ihre Antworten herunter.',
    downloadBackup: 'Antworten als Sicherung herunterladen',
    savedOwn: 'Ihre Antwort wurde im Supabase des Forschungsteams gespeichert.',
    testFill: 'Dies war ein Testdurchlauf: Die Studie hat noch keine eigenen Bilder, daher haben Sie die Beispielbilder der Plattform gesehen. Die Antwort ist gespeichert, zählt aber nicht zu den Ergebnissen der Studie.',
    recording: 'SP-Survey zeichnet Ihre Antworten auf dieser Seite unverändert auf. Sie werden gesendet, wenn die Seite fertig ist; falls nicht, klicken Sie auf „Fertig und senden“.',
    finish: 'Fertig und senden',
    refused: 'Noch nicht gesendet: Zu einer Pflichtfrage ist keine Antwort gespeichert ({list}). Bitte antworten Sie und senden Sie erneut; falls Sie schon alles beantwortet haben, geben Sie diese Meldung an das Forschungsteam weiter.',
    refusedMore: ', insgesamt {n}',
    listJoin: '; ',
    tryNotRecorded: 'Probedurchlauf: Ihre Antworten wurden nicht gespeichert',
    tryAgain: 'Noch einmal',
  },
  pt: {
    loading: 'A carregar o inquérito…',
    closedTitle: 'Inquérito encerrado',
    closedBody: 'Este inquérito já não aceita respostas. Obrigado pelo seu interesse.',
    loadError: 'Não foi possível carregar o inquérito.',
    retry: 'Tentar novamente',
    offline: 'Está sem ligação. Volte a ligar-se e tente enviar de novo.',
    noRecovery: 'O navegador não conseguiu guardar uma cópia de recuperação. Mantenha esta página aberta ou descarregue as suas respostas.',
    downloadBackup: 'Descarregar cópia das respostas',
    savedOwn: 'A sua resposta foi guardada no Supabase da equipa de investigação.',
    testFill: 'Isto foi um teste: o estudo ainda não tem imagens próprias, por isso viu as imagens de exemplo da plataforma. A resposta foi guardada, mas não conta para os resultados do estudo.',
    recording: 'O SP-Survey está a registar as suas respostas nesta página tal como são. São enviadas quando a página termina; se não acontecer, clique em «Terminar e enviar».',
    finish: 'Terminar e enviar',
    refused: 'Ainda não foi enviado: uma pergunta obrigatória não tem resposta registada ({list}). Responda e envie de novo; se já respondeu a tudo, transmita esta mensagem à equipa de investigação.',
    refusedMore: ', {n} no total',
    listJoin: '; ',
    tryNotRecorded: 'Experiência: as suas respostas não foram registadas',
    tryAgain: 'Fazer de novo',
  },
};

/** These strings in the language of `locale` (a language id, a survey JSON or a survey model). */
export function participantChrome(locale) {
  return TEXT[resolveSurveyUiLanguage(locale)] || TEXT.en;
}

/** "Not submitted yet…" with up to three question titles, and how many there are when more. */
export function refusedNotice(locale, titles = []) {
  const t = participantChrome(locale);
  const list = titles.slice(0, 3).join(t.listJoin)
    + (titles.length > 3 ? t.refusedMore.replace('{n}', String(titles.length)) : '');
  return t.refused.replace('{list}', list);
}

const KNOWN = new Map(UI_LANGUAGES.map((item) => [item.id.toLowerCase(), item.id]));

/** One of the site's language ids for a browser or page language tag, or '' when it is none of them. */
export function siteLanguageFor(tag) {
  const lower = String(tag || '').trim().toLowerCase().replace(/_/g, '-');
  if (!lower) return '';
  if (lower.startsWith('zh')) return /tw|hk|mo|hant/.test(lower) ? 'zh-TW' : 'zh';
  return KNOWN.get(lower) || KNOWN.get(lower.split('-')[0]) || '';
}

/** The browser's language, for the moment before the survey (and so its language) is known. */
export function browserLanguage() {
  try {
    return siteLanguageFor(navigator.language) || 'en';
  } catch {
    return 'en';
  }
}

const memoryKey = (projectId) => `spPageLanguage:${projectId}`;

/** Keep, on this device, the language this participant was reading in this study. */
export function rememberPageLanguage(projectId, code) {
  if (!projectId || !siteLanguageFor(code)) return;
  try { window.localStorage.setItem(memoryKey(projectId), siteLanguageFor(code)); } catch { /* private mode: nothing kept */ }
}

/** The language kept by rememberPageLanguage, or ''. */
export function recallPageLanguage(projectId) {
  if (!projectId) return '';
  try { return siteLanguageFor(window.localStorage.getItem(memoryKey(projectId))); } catch { return ''; }
}
