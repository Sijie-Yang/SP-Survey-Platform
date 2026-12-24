import React, { useEffect, useMemo, useRef } from 'react';
import { applySiteAnswer, missingRequired, prepareSiteDocument } from '../lib/spSite';
import { createMemoryServices } from '../lib/participantServices';
import { answerServiceRequest } from '../lib/spSiteServicesHost';
import { createGazeHost } from '../lib/gazeHost';
import { createPanoHost } from '../lib/panoViewer';

/**
 * Hosts an LLM-designed survey site (SP-Scheme) in a sandboxed iframe.
 * The site gets the questions and drawn media; every answer it sends is
 * validated here before `onAnswer` records it.
 *
 * Previews pass `previewScript` (the "next screen" helper of
 * spSitePreviewTools.js; `controlRef.current.skip()` asks for one skip) and
 * `requireAnswers={false}` (the page may finish with questions left empty).
 */
export default function SpSiteFrame({
  html,
  questions,
  survey = {},
  initialAnswers = {},
  initialState = null,
  onAnswer,
  onComplete,
  onProblem,
  onCapture,
  onState,
  onRefused,
  onPage,
  // The page's contents (SPSite.screens): its list of screens, and the one on show now (SPSite.showing).
  onScreens,
  onShowing,
  media = null,
  title = 'Survey',
  allowedHosts = [],
  style,
  sandbox = 'allow-scripts allow-forms allow-modals allow-popups',
  onLoad,
  randomSeed = null,
  previewScript = '',
  requireAnswers = true,
  controlRef = null,
  // Studio's "point it out to the AI" (spSitePick.js in previewScript): what the researcher clicked.
  onPicked,
  onPickCancelled,
  // What the page may ask the platform for (position, files, records, shared table): the
  // participant link passes the online ones; previews get their own, kept in memory.
  services = null,
}) {
  const frameRef = useRef(null);
  const answersRef = useRef(null);
  if (answersRef.current == null) answersRef.current = JSON.parse(JSON.stringify(initialAnswers || {}));
  // When the page started or last recorded an answer: the start of the next round.
  const lastEventAt = useRef(null);
  const latest = useRef({});
  latest.current = { questions, survey, onAnswer, onComplete, onProblem, onCapture, onState, onRefused, onPicked, onPickCancelled, onPage, onScreens, onShowing, media, requireAnswers };
  const skips = useRef({ seq: 0, pending: {} });
  const shows = useRef({ seq: 0, pending: {} });
  const ownServices = useMemo(() => (services ? null : createMemoryServices()), [services]);
  useEffect(() => () => ownServices?.dispose(), [ownServices]);
  const servicesRef = useRef(null);
  servicesRef.current = services || ownServices;
  // Eye tracking (SPSite.gaze): the camera is opened here, only when the page asks, and closed with the page.
  const gazeRef = useRef(null);
  const gazeFor = useRef(null);
  if (!gazeFor.current) {
    gazeFor.current = {
      host: () => { if (!gazeRef.current) gazeRef.current = createGazeHost(); return gazeRef.current; },
      calibrate: (args) => gazeFor.current.host().calibrate(args),
      // The host's guesses are in this window's pixels; the page wants its own.
      start: (onPoint) => gazeFor.current.host().start((p) => {
        const r = frameRef.current?.getBoundingClientRect?.() || { left: 0, top: 0 };
        onPoint({ x: p.x - r.left, y: p.y - r.top, clock_ms: p.clock_ms });
      }),
      stop: () => (gazeRef.current ? gazeRef.current.stop() : { ok: true }),
      end: () => { gazeRef.current?.dispose(); gazeRef.current = null; return { ok: true }; },
    };
  }
  useEffect(() => () => { gazeRef.current?.dispose(); gazeRef.current = null; }, []);
  // 360° panoramas (SPSite.vr): shown full screen here, where the phone's sensor and a headset can be used.
  const panoRef = useRef(null);
  const panoFor = useRef(null);
  if (!panoFor.current) {
    panoFor.current = { show: (args) => { if (!panoRef.current) panoRef.current = createPanoHost(); return panoRef.current.show(args); } };
  }
  useEffect(() => () => { panoRef.current?.dispose(); panoRef.current = null; }, []);
  // Questions and answers are embedded as boot data so the page can read them
  // synchronously; the key keeps the iframe from reloading on equal props.
  const bootKey = JSON.stringify({ questions, survey, answers: initialAnswers, allowedHosts, media, state: initialState || undefined });
  const srcDoc = useMemo(() => {
    const boot = JSON.parse(bootKey);
    return prepareSiteDocument(html, {
      boot: { questions: boot.questions || [], survey: boot.survey || {}, answers: boot.answers || {}, media: boot.media || {}, ...(boot.state ? { state: boot.state } : {}) },
      allowedHosts: boot.allowedHosts,
      randomSeed,
      previewScript,
    });
  }, [html, bootKey, randomSeed, previewScript]);

  useEffect(() => {
    if (!controlRef) return undefined;
    controlRef.current = {
      skip: () => new Promise((resolve) => {
        const frame = frameRef.current?.contentWindow;
        if (!frame) { resolve({ moved: false }); return; }
        const requestId = ++skips.current.seq;
        const timer = setTimeout(() => { delete skips.current.pending[requestId]; resolve({ moved: false, timeout: true }); }, 60000);
        skips.current.pending[requestId] = (result) => { clearTimeout(timer); resolve(result); };
        frame.postMessage({ source: 'sp-site-host', type: 'preview-skip', requestId }, '*');
      }),
      // Open one screen of the page's contents by its id: resolves { ok, error }.
      showScreen: (id, round = null, step = null) => new Promise((resolve) => {
        const frame = frameRef.current?.contentWindow;
        if (!frame) { resolve({ ok: false, error: 'no page' }); return; }
        const requestId = ++shows.current.seq;
        const timer = setTimeout(() => { delete shows.current.pending[requestId]; resolve({ ok: false, error: 'The page did not answer.' }); }, 10000);
        shows.current.pending[requestId] = (result) => { clearTimeout(timer); resolve(result); };
        frame.postMessage({ source: 'sp-site-host', type: 'show-screen', requestId, id: String(id), ...(round == null ? {} : { round }), ...(step == null ? {} : { step }) }, '*');
      }),
      // The open notes' numbers, drawn on the things they are about (Studio's preview only).
      marks: (list) => {
        frameRef.current?.contentWindow?.postMessage({ source: 'sp-site-host', type: 'pick-marks', marks: Array.isArray(list) ? list : [] }, '*');
      },
      // Pointing on or off: while on, the next click in the page is reported (onPicked) instead of acted on.
      pick: (on) => {
        frameRef.current?.contentWindow?.postMessage({ source: 'sp-site-host', type: 'pick-mode', on: Boolean(on) }, '*');
      },
    };
    return () => { controlRef.current = null; };
  }, [controlRef]);

  useEffect(() => {
    const byName = () => new Map((latest.current.questions || []).map((q) => [q.name, q]));
    // Plain data only: an answer restored from a saved draft can hold SurveyJS arrays
    // that carry functions, and postMessage refuses those (the page would wait for ever).
    const reply = (target, message) => target.postMessage(JSON.parse(JSON.stringify({ source: 'sp-site-host', ...message })), '*');
    const handle = async (event) => {
      const frame = frameRef.current?.contentWindow;
      const data = event.data;
      if (!frame || event.source !== frame || !data || data.source !== 'sp-site') return;
      // What the participant is reading now (text + lang), for the platform's own end screen.
      if (data.page && typeof data.page === 'object') latest.current.onPage?.({ lang: String(data.page.lang || ''), text: String(data.page.text || '') });
      if (data.type === 'hello') {
        lastEventAt.current = new Date().toISOString();
        reply(frame, {
          type: 'init',
          questions: latest.current.questions || [],
          survey: latest.current.survey || {},
          answers: answersRef.current,
          media: latest.current.media || {},
        });
        return;
      }
      if (answerServiceRequest(data, { services: servicesRef.current, gaze: gazeFor.current, pano: panoFor.current, reply: (message) => reply(frame, message) })) return;
      if (data.type === 'preview-skip-done') {
        const done = skips.current.pending[data.requestId];
        delete skips.current.pending[data.requestId];
        done?.({ moved: Boolean(data.moved), step: data.step || null });
        return;
      }
      if (data.type === 'screens') {
        const list = (Array.isArray(data.list) ? data.list : []).map((item) => ({ id: String(item?.id || ''), title: String(item?.title || item?.id || ''), rounds: Math.max(1, Math.floor(Number(item?.rounds)) || 1), steps: (Array.isArray(item?.steps) && item.steps.length > 1 ? item.steps : []).map((title) => String(title || '')) })).filter((item) => item.id);
        latest.current.onScreens?.(list, data.canShow !== false);
        return;
      }
      if (data.type === 'showing') {
        latest.current.onShowing?.(String(data.id || ''), Math.max(0, Math.floor(Number(data.round)) || 0), Math.max(0, Math.floor(Number(data.step)) || 0));
        return;
      }
      if (data.type === 'show-screen-done') {
        const done = shows.current.pending[data.requestId];
        delete shows.current.pending[data.requestId];
        done?.({ ok: data.ok === true, error: String(data.error || '') });
        return;
      }
      if (data.type === 'picked') {
        if (data.target && typeof data.target === 'object') latest.current.onPicked?.(JSON.parse(JSON.stringify(data.target)));
        return;
      }
      if (data.type === 'pick-cancelled') {
        latest.current.onPickCancelled?.();
        return;
      }
      if (data.type === 'capture') {
        latest.current.onCapture?.(data.request || {});
        return;
      }
      if (data.type === 'state') {
        latest.current.onState?.(String(data.area || 'localStorage'), String(data.key || ''), data.value == null ? null : String(data.value));
        return;
      }
      if (data.type === 'problem') {
        latest.current.onProblem?.({ kind: String(data.kind || ''), message: String(data.message || '') });
        return;
      }
      if (data.type === 'answer') {
        const question = byName().get(data.name);
        const result = question
          ? applySiteAnswer(question, answersRef.current[data.name], data.value, {
            trial: data.trial, shown: data.shown, key: data.key, screen: data.screen,
            // A round counts as shown from the page's start or the answer before it:
            // pages show the next round as soon as one is answered.
            shownAt: lastEventAt.current, answeredAt: new Date().toISOString(),
          }, latest.current.media)
          : { ok: false, reason: `Unknown question "${data.name}"` };
        if (result.ok) {
          lastEventAt.current = new Date().toISOString();
          if (result.stored == null) delete answersRef.current[data.name];
          else answersRef.current[data.name] = result.stored;
          latest.current.onAnswer?.(data.name, result.stored, { trial: data.trial });
        }
        reply(frame, {
          type: 'result',
          requestId: data.requestId,
          name: data.name,
          stored: result.ok ? result.stored : undefined,
          result: result.ok ? { ok: true } : { ok: false, error: result.reason },
        });
        return;
      }
      if (data.type === 'complete') {
        // A participant the page screened out ends here: the questions after
        // the screening point were never shown, so they are not asked for.
        const screenedOut = data.screenedOut === true;
        const missing = latest.current.requireAnswers === false || screenedOut ? [] : missingRequired(latest.current.questions, answersRef.current);
        if (missing.length) {
          // The page may hide the refusal (some show their own "thank you" anyway):
          // the host says it in its own words.
          latest.current.onRefused?.(missing);
          reply(frame, {
            type: 'result',
            requestId: data.requestId,
            result: { ok: false, missing, error: `Required questions are unanswered: ${missing.join(', ')}` },
          });
          return;
        }
        reply(frame, { type: 'result', requestId: data.requestId, result: { ok: true } });
        await latest.current.onComplete?.(answersRef.current, { screenedOut });
      }
    };
    window.addEventListener('message', handle);
    return () => window.removeEventListener('message', handle);
  }, []);

  return (
    <iframe
      ref={frameRef}
      title={title}
      data-testid="sp-site-frame"
      srcDoc={srcDoc}
      sandbox={sandbox}
      allow="fullscreen"
      onLoad={onLoad}
      style={{ border: 0, width: '100%', height: '100%', display: 'block', background: '#fff', ...style }}
    />
  );
}
