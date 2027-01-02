import React, { useMemo, useRef, useState } from 'react';
import EthicsApprovalNote from './EthicsApprovalNote';
import SpSiteFrame from './SpSiteFrame';
import { buildSiteQuestions, siteMatchLevel, siteMediaFolders, sitePreviewMediaFolders } from '../lib/spSite';
import { clearStoredTrialsAnswer, collectSurveyDataWithTrials, forgetTrialsAnswer, isTrialsAnswer, persistTrialsAnswer } from '../lib/trialNavigation';
import { detectPageLanguage, pageHasText } from '../lib/pageLanguage';
import { surveyUiStrings } from '../lib/surveyLocale';
import { participantChrome, refusedNotice } from '../lib/participantChrome';
import { siteBalanceBoot } from '../lib/balancedDraw';

/** Response key holding every request the page sent with data, exactly as sent. */
export const SP_SITE_REQUESTS_KEY = '__sp_requests';
export const SP_SITE_REQUESTS_MAX = 3000;
/** Response key holding what the page saved in its own storage (latest value per key). */
export const SP_SITE_STATE_KEY = '__sp_page_state';
/**
 * The same values as the page wrote them (text, by storage area), kept with the draft only: after a
 * refresh the page gets its storage back exactly as it left it. Removed when the response is submitted.
 */
export const SP_SITE_STATE_TEXT_KEY = '__sp_page_text';
const STATE_AREAS = ['localStorage', 'sessionStorage'];

/** Fold one saved value into the text kept for a resume: null removes the key, an oversized value is not kept. */
export function applyPageText(prev, area, key, value) {
  if (!STATE_AREAS.includes(area)) return prev;
  const next = { ...(prev && typeof prev === 'object' ? prev : {}) };
  const items = { ...(next[area] && typeof next[area] === 'object' ? next[area] : {}) };
  if (value == null || value.length > SP_SITE_STATE_MAX_CHARS) delete items[key];
  else items[key] = value;
  next[area] = items;
  return next;
}

/** What a resumed page gets back in its storage: text values only, null when there is nothing. */
export function pageTextForResume(kept) {
  if (!kept || typeof kept !== 'object') return null;
  const out = {};
  STATE_AREAS.forEach((area) => {
    const items = Object.entries(kept[area] && typeof kept[area] === 'object' ? kept[area] : {}).filter(([, v]) => typeof v === 'string');
    if (items.length) out[area] = Object.fromEntries(items);
  });
  return Object.keys(out).length ? out : null;
}
/** Set when the page ended the survey early (SPSite.complete({ screenedOut: true })); moved into survey_metadata on submit. */
export const SP_SITE_END_KEY = '__sp_end';
const SP_SITE_STATE_MAX_CHARS = 200000;

/** Fold one saved value into the page-state record: JSON is parsed, null removes the key. */
export function applyPageState(prev, area, key, value) {
  const next = { ...(prev && typeof prev === 'object' ? prev : {}) };
  const id = area === 'localStorage' ? key : `${area}:${key}`;
  if (value == null) {
    delete next[id];
    return next;
  }
  let parsed = value;
  try { parsed = JSON.parse(value); } catch { /* plain text */ }
  next[id] = value.length > SP_SITE_STATE_MAX_CHARS ? { truncated: true, text: value.slice(0, SP_SITE_STATE_MAX_CHARS) } : parsed;
  return next;
}
const PAGE_FINISH_FLAGS = ['done', 'finished', 'completed', 'complete', 'isComplete', 'isDone', 'submitted'];

/** A saved value saying the page reached its own end, e.g. {"done": true, ...}. */
export function pageSaysFinished(value) {
  if (value == null) return false;
  let parsed;
  try { parsed = JSON.parse(value); } catch { return false; }
  return Boolean(parsed && typeof parsed === 'object' && !Array.isArray(parsed) && PAGE_FINISH_FLAGS.some((k) => parsed[k] === true));
}
const SP_SITE_REQUEST_MAX_CHARS = 20000;
/** A request to one of these paths means the page is done (when nothing else says so). */
export const SP_SITE_DEFAULT_COMPLETE_ON = '(finish|complete|submit|done|final)';

/** The request the page sent, trimmed so the response stays a sane size. */
export function captureRecord(request, at = new Date().toISOString()) {
  let data = request?.data;
  try {
    const text = JSON.stringify(data === undefined ? null : data);
    if (text.length > SP_SITE_REQUEST_MAX_CHARS) data = { truncated: true, text: text.slice(0, SP_SITE_REQUEST_MAX_CHARS) };
  } catch {
    data = String(data);
  }
  const record = { at, kind: String(request?.kind || ''), method: String(request?.method || ''), url: String(request?.url || '').slice(0, 2000), data };
  // The adapter also answered it: this is the backup copy of what the page sent.
  if (request?.answered) record.answered = true;
  return record;
}

export function completesOn(url, pattern) {
  const source = pattern == null || pattern === '' ? SP_SITE_DEFAULT_COMPLETE_ON : String(pattern);
  if (source === 'never') return false;
  try {
    return new RegExp(source, 'i').test(String(url || '').split('?')[0]);
  } catch {
    return false;
  }
}

/**
 * Participant view of an SP-Scheme site. The SurveyJS model stays headless:
 * answers from the site land on it, and SPSite.complete() completes it, so the
 * normal submission path (drafts, enrichment, response contract) is unchanged.
 * Requests the page sends that no adapter maps are kept raw on the response.
 * `randomSeed` (from the participant's id) makes the page's own Math.random
 * repeat for the same participant, so a page that draws its own images draws
 * the same ones after a refresh and can continue where the answers stop.
 */
export default function SpSiteSurvey({ model, surveyJson, language, mediaPool = [], previewLibrary = false, status = 'active', completionCode = '', randomSeed = null, pageLanguage: knownPageLanguage = '', onPageLanguage, services = null, continueLink = '' }) {
  const questions = useMemo(() => buildSiteQuestions(surveyJson, { language }), [surveyJson, language]);
  const media = useMemo(() => (previewLibrary ? sitePreviewMediaFolders(mediaPool, surveyJson) : siteMediaFolders(mediaPool, surveyJson)), [mediaPool, previewLibrary, surveyJson]);
  const match = useMemo(() => siteMatchLevel(surveyJson), [surveyJson]);
  const initialAnswers = useMemo(() => {
    const names = new Set(questions.map((q) => q.name));
    // Plain data only: SurveyJS hands out arrays that carry functions (a multi-select
    // value), which cannot be sent to the page's frame.
    return JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(collectSurveyDataWithTrials(model) || {}).filter(([name]) => names.has(name)))));
    // Read once per model; later answers flow from the site.
  }, [model]); // eslint-disable-line react-hooks/exhaustive-deps
  // What the page had in its own storage when the draft was last saved; read once, like the answers.
  const initialState = useMemo(() => pageTextForResume(model.getValue(SP_SITE_STATE_TEXT_KEY)), [model]);
  // Fixed for the life of the page: a changed seed would reload the frame.
  const seed = useMemo(() => randomSeed, [model]); // eslint-disable-line react-hooks/exhaustive-deps
  const [captured, setCaptured] = useState(() => (Array.isArray(model.getValue(SP_SITE_REQUESTS_KEY)) ? model.getValue(SP_SITE_REQUESTS_KEY).length : 0));
  const done = useRef(false);
  // Titles of the required questions a refused submit still lacked (null: nothing to say).
  const [refused, setRefused] = useState(null);

  // SurveyJS drops values that are not among a question's rendered choices when it
  // completes; nothing is rendered here and SpSiteFrame has already validated them.
  model.clearInvisibleValues = 'none';

  // The language this participant is reading on the page (it may offer several): the platform's
  // own words here and on the screens after follow it. `knownPageLanguage` is the one kept from
  // their last visit; each message with enough text to tell updates it.
  const studyLanguage = language || surveyJson.locale || 'en';
  const [pageLanguage, setPageLanguage] = useState(knownPageLanguage || '');
  const pageLanguageRef = useRef(knownPageLanguage || '');
  const onPage = (page) => {
    if (done.current || !pageHasText(page)) return;
    const found = detectPageLanguage(page, studyLanguage);
    if (!found || found === pageLanguageRef.current) return;
    pageLanguageRef.current = found;
    setPageLanguage(found);
    onPageLanguage?.(found);
  };

  const complete = (answers, info) => {
    if (done.current) return;
    done.current = true;
    if (info?.screenedOut === true) model.setValue(SP_SITE_END_KEY, 'screened_out');
    model.doComplete();
  };

  const onRefused = (missing) => {
    const titles = (missing || []).map((name) => {
      const title = String(questions.find((q) => q.name === name)?.title || '').replace(/<[^>]*>/g, '').trim();
      return title || name;
    });
    setRefused(titles.length ? titles : null);
  };

  const onAnswer = (name, stored, { trial } = {}) => {
    if (refused) setRefused(null);
    const question = model.getQuestionByName(name);
    if (stored == null) {
      // The rounds kept beside the question go too, or submit would bring them back.
      clearStoredTrialsAnswer(name);
      forgetTrialsAnswer(question);
      model.clearValue(name);
      return;
    }
    if (question && isTrialsAnswer(stored) && trial != null) {
      // Same convention as TrialShell: the full rounds live in the trials store,
      // the question holds the active round's flat value (folded back on submit).
      const index = Number(trial) || 0;
      persistTrialsAnswer(question, stored, index);
      model.setValue(name, stored.trials[index]?.value ?? null);
      return;
    }
    if (isTrialsAnswer(stored)) {
      // The page's own records (one per image or screen). After "continue" on a
      // refreshed page the trials store holds the records of the saved draft, and
      // submit reads that store first: keep it equal to what the page recorded last.
      clearStoredTrialsAnswer(name);
      forgetTrialsAnswer(question);
      model.setValue(name, stored);
      return;
    }
    clearStoredTrialsAnswer(name);
    forgetTrialsAnswer(question);
    model.setValue(name, stored);
  };

  const onCapture = (request) => {
    const list = Array.isArray(model.getValue(SP_SITE_REQUESTS_KEY)) ? model.getValue(SP_SITE_REQUESTS_KEY) : [];
    if (list.length < SP_SITE_REQUESTS_MAX) {
      model.setValue(SP_SITE_REQUESTS_KEY, [...list, captureRecord(request)]);
      setCaptured(list.length + 1);
    }
    // With no mapped questions, the page's own "finish" request ends the survey.
    if (match.level === 'none' && completesOn(request?.url, surveyJson.spSite?.completeOn)) complete();
  };

  // A converted page may never tell the platform it is finished, so it always gets the bar.
  const showBar = match.level === 'none' || Boolean(surveyJson.spSite?.convertedFrom);

  const onState = (area, key, value) => {
    if (!key) return;
    model.setValue(SP_SITE_STATE_KEY, applyPageState(model.getValue(SP_SITE_STATE_KEY), area, key, value));
    if (STATE_AREAS.includes(area)) model.setValue(SP_SITE_STATE_TEXT_KEY, applyPageText(model.getValue(SP_SITE_STATE_TEXT_KEY), area, key, value));
    // The page's own finish (it saves {"done": true}) submits; the page stays on screen.
    if (showBar && area !== 'sp-media' && pageSaysFinished(value)) complete();
  };

  const shownLanguage = pageLanguage || studyLanguage;
  const endText = surveyUiStrings(shownLanguage);
  const chrome = participantChrome(shownLanguage);
  const barText = status === 'completed'
    ? `✓ ${endText.participantThanks} ${endText.participantSaved}${completionCode ? ` ${endText.participantCompletionCode} ${completionCode}` : ''}`
    : status === 'submitting'
      ? endText.participantSaving
      : chrome.recording;

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1, background: '#fff', display: 'flex', flexDirection: 'column' }} data-testid="sp-site-survey">
      {refused && status === 'active' && (
        <div role="alert" data-testid="sp-site-refused" style={{ padding: '10px 16px', background: '#fdecea', color: '#611a15', borderBottom: '1px solid #f5c6cb', fontSize: 14, lineHeight: 1.5 }}>
          {refusedNotice(shownLanguage, refused)}
        </div>
      )}
      <div style={{ flex: 1, minHeight: 0 }}>
        <SpSiteFrame
          html={surveyJson.spSite.html}
          allowedHosts={surveyJson.spSite.allowedHosts || []}
          questions={questions}
          media={media}
          survey={{
            title: model.title || surveyJson.title || '',
            description: model.description || '',
            language: language || surveyJson.locale || 'en',
            ...(continueLink ? { continueLink } : {}),
            // An empty library filled with the platform's sample pictures: a try-out (recorded as a test fill),
            // so the page is told it runs as a preview and does not hold out for the real files.
            ...(previewLibrary ? { preview: true } : {}),
            ...(siteBalanceBoot(surveyJson._spBalance) ? { balance: siteBalanceBoot(surveyJson._spBalance) } : {}),
          }}
          services={services}
          initialAnswers={initialAnswers}
          initialState={initialState}
          onAnswer={onAnswer}
          onCapture={onCapture}
          onState={onState}
          onRefused={onRefused}
          onPage={onPage}
          onComplete={complete}
          title={model.title || 'Survey'}
          randomSeed={seed}
        />
      </div>
      <EthicsApprovalNote surveyJson={surveyJson} language={pageLanguage || language} style={{ borderTop: '1px solid #e0e0e0', background: '#fafafa' }} />
      {showBar && (
        <div
          data-testid="sp-site-raw-bar"
          style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 16px', borderTop: '1px solid #e0e0e0', background: '#fafafa', fontSize: 13, color: '#444' }}
        >
          <span style={{ flex: 1, fontWeight: status === 'completed' ? 600 : 400 }} data-testid="sp-site-bar-text">{barText}</span>
          {status === 'active' && <button
            type="button"
            onClick={complete}
            style={{ padding: '6px 14px', borderRadius: 6, border: '1px solid #1976d2', background: '#1976d2', color: '#fff', cursor: 'pointer', fontSize: 13 }}
          >
            {chrome.finish}
          </button>}
        </div>
      )}
    </div>
  );
}
