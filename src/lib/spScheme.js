/**
 * SP-Scheme: a copyable context document that lets any external LLM build a
 * whole SP-Survey study as one web page (the "site"), plus the reader and
 * validator for what it returns.
 *
 * The LLM owns every pixel of the site. The platform keeps owning the data:
 * the embedded survey JSON declares each recorded question with a native type,
 * the platform draws the media for each participant, and the site records
 * answers only through SPSite (see spSite.js), which validates them against
 * those native types. Responses, analysis and export therefore stay unchanged.
 */

import { DESIGN_CAPABILITIES } from './designProtocol/capabilities.js';
import { listGenerationContracts } from './designProtocol/generationContracts.js';
import { findSecretFields } from './designProtocol/secrets.js';
import { postProcessAiConfig, normalizeBuilderSurveyJson } from './designProtocol/normalize.js';
import { validateSurveyConfig } from './designProtocol/validate.js';
import { getPresetSkill } from './presetSkills.js';
import { questionHasTrait } from './platformSchema/index.js';
import {
  ANSWER_SHAPES,
  SP_SITE_SCRIPT_HOSTS,
  SP_SITE_VERSION,
  SITE_SHIM_END,
  SITE_SHIM_START,
  answerKindOf,
  checkSiteHtml,
  externalHostsIn,
  extractEmbeddedScheme,
  normalizeAllowedHosts,
  pageDrawnAnswerNames,
  pageUndeclaredAnswerNames,
  settleUnpickedMedia,
  siteMatchLevel,
  stripSitePreviewShim,
  utf8Bytes,
} from './spSiteCore.js';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { MEDIA_FILE_RE } from './mediaUtils.js';
import { SP_SITE_FLOW_SOURCE } from './spSiteFlow.js';
import { cleanCode } from './recruitment.js';

export const SP_SCHEME_VERSION = '2.0';
export const SP_SCHEME_FORMAT = 'sp-scheme-package';

// Agent/MCP-only rules and per-question HTML (Skill) rules do not apply to a site.
const SITE_IRRELEVANT_RULE = /expectedDraftUpdatedAt|survey_publish|Publish to Main Page|deterministic operations|media_import_from_template|media_upload|skill/i;

/**
 * Lets the site run on its own in a model's preview (Claude artifact, ChatGPT
 * canvas, a local browser): builds the questions from the embedded
 * <script id="sp-scheme"> JSON with placeholder images, and shows what would be
 * recorded. Removed on import; on the platform SPSite already exists.
 */
export const SP_SITE_PREVIEW_SHIM = `${SITE_SHIM_START}
<script>
(function () {
  if (window.SPSite) return;
  var KIND = { text: 'text', comment: 'text', number: 'number', rating: 'rating', imagerating: 'rating', mediarating: 'rating',
    boolean: 'boolean', consent: 'boolean', imageboolean: 'boolean', mediaboolean: 'boolean',
    radiogroup: 'choice', dropdown: 'choice', imagepicker: 'choice', mediapicker: 'choice',
    checkbox: 'multiChoice', imagecheckbox: 'multiChoice', mediacheckbox: 'multiChoice',
    ranking: 'ranking', imageranking: 'ranking', mediaranking: 'ranking',
    slidergroup: 'sliders', imageslidergroup: 'sliders', mediaslidergroup: 'sliders',
    matrix: 'matrix', imagematrix: 'matrix', mediamatrix: 'matrix',
    pointallocation: 'allocation', imagepointallocation: 'allocation', mediapointallocation: 'allocation',
    imageannotation: 'annotation', html: 'display', expression: 'display', image: 'display', mediadisplay: 'display' };
  var MEDIA_CHOICE = { imagepicker: 'image_', imageranking: 'image_', mediaranking: 'image_', mediapicker: 'media_' };
  var COLORS = ['#8fb3d9', '#d9a38f', '#9fd98f', '#d9cf8f', '#b38fd9', '#8fd9cf'];
  var questions = [], survey = {}, answers = {}, ready = false, waiters = [], lang = 'en', drawn = 0;
  function text(v) { if (v == null) return ''; if (typeof v === 'object') return String(v[lang] || v['default'] || ''); return String(v); }
  function items(list) {
    return (list || []).map(function (c) {
      if (c && typeof c === 'object') return { value: String(c.value != null ? c.value : c.text), text: text(c.text != null ? c.text : c.value) };
      return { value: String(c), text: String(c) };
    });
  }
  function image(label) {
    drawn += 1;
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420"><rect width="640" height="420" fill="' + COLORS[drawn % COLORS.length] + '"/><text x="320" y="225" font-size="40" text-anchor="middle" fill="#222" font-family="sans-serif">' + label + '</text></svg>';
    return { url: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg), name: 'placeholder_' + drawn + '.jpg', type: 'image' };
  }
  function build(scheme) {
    var s = (scheme && scheme.survey) || scheme || {};
    lang = s.locale || 'en';
    survey = { title: text(s.title), description: text(s.description), language: lang, preview: true };
    (s.pages || []).forEach(function (page) {
      (page.elements || []).forEach(function (el) {
        if (!el || !el.name) return;
        var kind = (el.type === 'text' && el.inputType === 'number') ? 'number' : (KIND[el.type] || 'unsupported');
        var q = { name: el.name, page: page.name || null, type: el.type, kind: kind, title: text(el.title) || el.name,
          description: text(el.description), required: !!el.isRequired, trialCount: Math.max(1, Math.floor(Number(el.trialCount) || 1)) };
        if (kind === 'number') { q.min = el.min != null ? el.min : null; q.max = el.max != null ? el.max : null; }
        if (kind === 'rating') { q.rateMin = Number(el.rateMin != null ? el.rateMin : 1); q.rateMax = Number(el.rateMax != null ? el.rateMax : 5); if (el.rateValues) q.rateValues = items(el.rateValues); else if (el.rateLabels) q.rateValues = el.rateLabels.map(function (t, i) { return { value: q.rateMin + i * (Number(el.rateStep) || 1), text: text(t) }; }); q.minLabel = text(el.minRateDescription); q.maxLabel = text(el.maxRateDescription); }
        if (kind === 'boolean') { q.labelTrue = text(el.labelTrue); q.labelFalse = text(el.labelFalse); }
        if (kind === 'sliders') q.dimensions = (el.dimensions || []).map(function (d) { return { id: String(d.id), label: text(d.label), left: text(d.left), right: text(d.right), min: d.min != null ? d.min : (el.scaleMin != null ? el.scaleMin : 1), max: d.max != null ? d.max : (el.scaleMax != null ? el.scaleMax : 7), step: d.step != null ? d.step : (el.scaleStep || 1) }; });
        if (kind === 'matrix') { q.rows = items(el.rows); q.columns = items(el.columns); }
        if (kind === 'allocation') q.budget = Number(el.budget != null ? el.budget : 100);
        if (kind === 'ranking' && Number(el.maxSelectedChoices) >= 1 && Number(el.maxSelectedChoices) < (el.choices || []).length) q.rankCount = Math.floor(Number(el.maxSelectedChoices));
        if (kind === 'annotation') { q.tools = el.allowedTools || ['point', 'line', 'polygon', 'bbox']; q.labels = items(el.annotationLabels).map(function (l) { return l.text; }); q.minShapes = el.minAnnotations || 0; q.maxShapes = el.maxAnnotations || 50; }
        var media = /^(image|media)/.test(el.type) ? Number(el.imageCount) || (MEDIA_CHOICE[el.type] ? 4 : 1) : 0;
        function draw(t) { var m = []; for (var i = 0; i < media; i += 1) m.push(image((q.trialCount > 1 ? 'Trial ' + (t + 1) + ' · ' : '') + 'Image ' + (i + 1))); return m; }
        function choicesFor(m) {
          var list;
          if (MEDIA_CHOICE[el.type]) list = m.map(function (x, i) { return { value: MEDIA_CHOICE[el.type] + i, text: x.name, imageUrl: x.url }; });
          else if (/^(choice|multiChoice|ranking|allocation)$/.test(kind)) list = items(el.choices);
          if (list && el.allowTie && el.tieLabel) list.push({ value: String(el.tieLabel), text: String(el.tieLabel), tie: true });
          return list;
        }
        if (q.trialCount > 1) {
          q.trials = [];
          for (var t = 0; t < q.trialCount; t += 1) { var m = draw(t); var tc = choicesFor(m); if (MEDIA_CHOICE[el.type]) m.forEach(function (x, i) { x.value = tc[i].value; }); q.trials.push({ media: m, choices: tc }); }
          if (!MEDIA_CHOICE[el.type]) { var same = choicesFor([]); if (same) q.choices = same; }
        } else {
          q.media = draw(0);
          var c = choicesFor(q.media);
          if (c) q.choices = c;
          if (c && MEDIA_CHOICE[el.type]) q.media.forEach(function (x, i) { x.value = c[i].value; });
        }
        questions.push(q);
      });
    });
  }
  function find(name) { for (var i = 0; i < questions.length; i += 1) if (questions[i].name === name) return questions[i]; return null; }
  function panel() {
    var box = document.getElementById('sp-preview-data');
    if (!box) {
      box = document.createElement('details');
      box.id = 'sp-preview-data';
      box.style.cssText = 'position:fixed;right:8px;bottom:8px;max-width:min(420px,90vw);max-height:45vh;overflow:auto;background:#111;color:#9f9;font:12px monospace;border-radius:6px;padding:6px 10px;opacity:.92;z-index:2147483647';
      box.innerHTML = '<summary style="cursor:pointer;color:#fff">SP-Scheme preview · recorded data</summary><pre style="margin:6px 0 0;white-space:pre-wrap"></pre>';
      document.body.appendChild(box);
    }
    box.querySelector('pre').textContent = JSON.stringify(answers, null, 2);
    return box;
  }
  function done(result) { return Promise.resolve(result); }
  var previewFiles = 0, previewRecords = {}, previewShared = {};
  // Only this preview's own places (nobody else is here): each counts 1.
  function sharedState(table) { var t = previewShared[table] || {}, cells = {}, mine = []; Object.keys(t).forEach(function (k) { if (t[k]) { cells[k] = 1; mine.push(k); } }); return { ok: true, cells: cells, mine: mine, preview: true }; }
  window.SPSite = {
    version: 'preview',
    platform: false,
    onReady: function (cb) { if (ready) cb({ questions: questions, survey: survey, answers: answers, preview: true }); else waiters.push(cb); },
    getQuestions: function () { return questions; },
    getQuestion: find,
    getSurvey: function () { return survey; },
    getAnswers: function () { return answers; },
    allowedHosts: [],
    getMedia: function (folder) {
      // On the platform: the files of a survey-level mediaFolders entry. The preview has none.
      var all = (survey && survey.mediaFolders) || [];
      if (folder === undefined) { var out = {}; all.forEach(function (f) { out[f] = []; }); return out; }
      console.warn('[SPSite preview] getMedia(' + folder + '): the preview has no media library; the platform fills this in');
      return [];
    },
    shuffle: function (list) {
      var out = Array.prototype.slice.call(list || []);
      for (var i = out.length - 1; i > 0; i -= 1) { var j = Math.floor(Math.random() * (i + 1)); var held = out[i]; out[i] = out[j]; out[j] = held; }
      return out;
    },
    // On the platform: balanced across participants. Here: at random (and no media library).
    draw: function (from, n) { if (!Array.isArray(from)) return []; var all = SPSite.shuffle(from); return n == null ? all : all.slice(0, Math.max(0, Math.floor(n) || 0)); },
    assign: function (name, list) { if (!list || !list.length) return null; if (answers[name] == null) answers[name] = list[Math.floor(Math.random() * list.length)]; return answers[name]; },
    onSubmit: function () { /* the platform hands intercepted result posts here */ },
    onRequest: function () { /* the platform lets the page answer its own requests here */ },
    // On the platform these go to the phone and to the study's storage; in this preview they stay in this tab.
    location: function () {
      return new Promise(function (resolve) {
        if (!navigator.geolocation) { resolve({ ok: false, error: 'unsupported' }); return; }
        navigator.geolocation.getCurrentPosition(function (p) { resolve({ ok: true, lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: new Date(p.timestamp).toISOString() }); },
          function (e) { resolve({ ok: false, error: ({ 1: 'denied', 2: 'unavailable', 3: 'timeout' })[e.code] || 'unavailable' }); }, { enableHighAccuracy: true, timeout: 20000 });
      });
    },
    watchLocation: function (cb) {
      var id = navigator.geolocation ? navigator.geolocation.watchPosition(function (p) { cb({ ok: true, lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: new Date(p.timestamp).toISOString() }); }, function () {}) : null;
      return { stop: function () { if (id != null) navigator.geolocation.clearWatch(id); } };
    },
    keepScreenOn: function () { return done({ ok: true, preview: true }); },
    // Opened outside the platform: always a preview.
    isPreview: function () { return true; },
    screens: function () { /* the platform's preview lists them */ },
    showing: function () { /* the platform's preview follows it */ },
    ${SP_SITE_FLOW_SOURCE}
    saveFile: function (file, o) { previewFiles += 1; return done({ ok: true, file: { id: 'preview-file-' + previewFiles, name: (o && o.name) || (file && file.name) || 'file', size: file ? file.size : 0, label: (o && o.label) || '' } }); },
    addRecord: function (list, item) { (previewRecords[list] = previewRecords[list] || []).push({ item: item, at: new Date().toISOString() }); return done({ ok: true }); },
    getRecords: function (list) { return done((previewRecords[list] || []).slice()); },
    mark: function (n, info) { var c = Date.now(); (previewRecords.marks = previewRecords.marks || []).push({ item: Object.assign({}, info, { mark: String(n), clock_ms: c }), at: new Date(c).toISOString() }); return done({ ok: true, clock_ms: c }); },
    syncFlash: function () { return window.SPSite.mark('sync'); },
    gaze: { calibrate: function () { return done({ ok: true, preview: true }); }, track: function () { return { stop: function () { return done({ ok: true }); } }; }, end: function () { return done({ ok: true }); } },
    vr: { show: function () { return done({ ok: true, preview: true, mode: 'screen', seconds: 0, points: 0 }); } },
    shared: {
      list: function (table) { return done(sharedState(table)); },
      claim: function (table, cell, o) {
        o = o || {}; var t = previewShared[table] = previewShared[table] || {};
        if (t[cell]) return done(sharedState(table));
        if (o.from != null && !t[o.from]) return done(Object.assign(sharedState(table), { ok: false, reason: 'not_held' }));
        var mine = Object.keys(t).filter(function (k) { return t[k] && k !== o.from; }).length;
        if (Number(o.maxPerPerson) > 0 && mine >= Number(o.maxPerPerson)) return done(Object.assign(sharedState(table), { ok: false, reason: 'limit' }));
        if (o.from != null) delete t[o.from];
        t[cell] = true;
        return done(sharedState(table));
      },
      release: function (table, cell) { if (previewShared[table]) delete previewShared[table][cell]; return done(sharedState(table)); }
    },
    getContinueLink: function () { return ''; },
    answer: function (name, value, options) {
      var q = find(name);
      if (!q) { console.warn('[SPSite preview] unknown question', name); return done({ ok: false, error: 'Unknown question "' + name + '"' }); }
      var key = options && options.key, shown = options && options.shown;
      if (key != null || (shown != null && !(q.trialCount > 1 && options.trial != null))) {
        // Page-drawn media: one record per item, replaced when the same key comes again.
        var rec = answers[name] && answers[name].trials ? answers[name] : { trials: [] };
        var list = [].concat(shown == null ? [] : shown).map(String);
        var at = key == null ? -1 : rec.trials.findIndex(function (x) { return x.key === String(key); });
        if (value == null) { if (at >= 0) rec.trials.splice(at, 1); }
        else { var e = { value: value, shown_images: list, shown_media_ids: list }; if (key != null) e.key = String(key); if (at >= 0) rec.trials[at] = e; else rec.trials.push(e); }
        if (rec.trials.length) answers[name] = rec; else delete answers[name];
      } else if (q.trialCount > 1) {
        var t = options && options.trial;
        if (typeof t !== 'number' || t < 0 || t >= q.trialCount) return done({ ok: false, error: name + ' repeats ' + q.trialCount + ' times' + (t >= q.trialCount ? ' and the page passed { trial: ' + t + ' }' : '') + ': pass { trial: 0…' + (q.trialCount - 1) + ' }' + (t >= q.trialCount ? ' (the first round is 0)' : '') });
        var cur = answers[name] || { trials: [] };
        while (cur.trials.length < q.trialCount) cur.trials.push({ value: null, shown_images: [] });
        cur.trials[t] = { value: value == null ? null : value, shown_images: value == null ? [] : q.trials[t].media.map(function (m) { return m.url.slice(0, 40) + '…'; }) };
        answers[name] = cur;
      } else if (value == null) { delete answers[name]; } else { answers[name] = value; }
      panel();
      return done({ ok: true });
    },
    complete: function (options) {
      var early = !!(options && options.screenedOut);
      var missing = questions.filter(function (q) {
        if (early || !q.required || q.kind === 'display') return false;
        var v = answers[q.name];
        if (q.trialCount > 1) return !v || v.trials.some(function (x) { return x.value == null; });
        return v == null || v === '' || (typeof v === 'object' && !Object.keys(v).length);
      }).map(function (q) { return q.name; });
      if (missing.length) return done({ ok: false, missing: missing, error: 'Required questions are unanswered: ' + missing.join(', ') });
      var box = panel();
      box.open = true;
      box.querySelector('summary').textContent = early ? 'Preview finished (screened out) · on SP-Survey this response is submitted and marked as screened out' : 'Preview finished · on SP-Survey these answers are submitted now';
      return done({ ok: true });
    }
  };
  function start() {
    var node = document.getElementById('sp-scheme');
    try { build(JSON.parse(node ? node.textContent : '{}')); } catch (err) { console.error('[SPSite preview] invalid sp-scheme JSON', err); }
    ready = true;
    var d = { questions: questions, survey: survey, answers: answers };
    waiters.splice(0).forEach(function (cb) { cb(d); });
    document.dispatchEvent(new CustomEvent('spsite-ready', { detail: d }));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else setTimeout(start, 0);
})();
</script>
${SITE_SHIM_END}`;

/**
 * The page with the platform's own preview stand-in between its markers. A page written by a model
 * carries the model's copy of it (shortened, or only the two marker lines the built-in writer asks
 * for): that copy is replaced, so every page has the current stand-in (SPSite.flow included) when
 * it is opened by itself. A page with no markers gets it right after its sp-scheme block; a page
 * with neither, or with a stand-in that is cut off, is returned as it is.
 */
// What stands between the two markers and is not a copy of the stand-in: a script that does not
// make window.SPSite itself, or markup. A copy (whole or shortened) says "if (window.SPSite) return".
function ownBetweenMarkers(between) {
  const kept = String(between || '').replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, (block) => (/window\.SPSite\s*\)\s*return|window\.SPSite\s*=/.test(block) ? '' : block));
  // An unclosed copy of the stand-in (cut short) is dropped with what follows it.
  const cut = kept.search(/<script\b[^>]*>(?![\s\S]*<\/script)/i);
  const text = (cut >= 0 && /window\.SPSite\s*\)\s*return|window\.SPSite\s*=/.test(kept.slice(cut)) ? kept.slice(0, cut) : kept).trim();
  return text;
}

export function withPreviewShim(html) {
  const text = String(html || '');
  const start = text.indexOf(SITE_SHIM_START);
  if (start >= 0) {
    const end = text.indexOf(SITE_SHIM_END, start);
    if (end < 0) return text;
    // Between the markers only the stand-in is replaced. Anything else written there is the page's own
    // (a model that put its whole page script between the two markers lost it, and every repair round
    // was then told the page "never calls SPSite.answer"): it is kept, after the stand-in.
    const own = ownBetweenMarkers(text.slice(start + SITE_SHIM_START.length, end));
    const rest = (own ? `\n${own}` : '') + text.slice(end + SITE_SHIM_END.length);
    // A second copy further down would define SPSite twice.
    let tail = rest;
    for (;;) {
      const a = tail.indexOf(SITE_SHIM_START);
      const b = a < 0 ? -1 : tail.indexOf(SITE_SHIM_END, a);
      if (b < 0) break;
      tail = tail.slice(0, a) + tail.slice(b + SITE_SHIM_END.length);
    }
    return text.slice(0, start) + SP_SITE_PREVIEW_SHIM + tail;
  }
  const block = /<script\b[^>]*id=["']sp-scheme["'][^>]*>[\s\S]*?<\/script\s*>/i.exec(text);
  if (!block) return text;
  const at = block.index + block[0].length;
  return `${text.slice(0, at)}\n${SP_SITE_PREVIEW_SHIM}${text.slice(at)}`;
}

/** The page as the built-in writer shows it to the model: the stand-in cut down to its two marker lines. */
export function collapsePreviewShim(html) {
  let text = String(html || '');
  let from = 0;
  for (;;) {
    const start = text.indexOf(SITE_SHIM_START, from);
    const end = start < 0 ? -1 : text.indexOf(SITE_SHIM_END, start);
    if (end < 0) return text;
    text = `${text.slice(0, start)}${SITE_SHIM_START}\n${text.slice(end)}`;
    from = start + SITE_SHIM_START.length + 1 + SITE_SHIM_END.length;
  }
}

const EXAMPLE_SURVEY = {
  title: 'Street perception study',
  description: 'You will compare street images and rate one scene. About 3 minutes.',
  locale: 'en',
  imageNote: 'Each participant compares two street images in each of 3 rounds, then rates one more image. All 7 images are drawn at random from the image library and none is shown twice, so the two images of a round are not a fixed pair. Upload at least 7 images.',
  pages: [
    {
      name: 'welcome',
      elements: [
        { type: 'consent', name: 'consent', title: 'I agree to take part in this study', isRequired: true },
      ],
    },
    {
      name: 'duel',
      elements: [
        {
          type: 'imagepicker',
          name: 'safety_duel',
          title: 'Which street feels safer to walk alone at night?',
          imageCount: 2,
          trialCount: 3,
          imageSelectionMode: 'huggingface_random',
          randomImageSelection: true,
          excludePreviouslyUsedImages: true,
          choices: [],
          isRequired: true,
        },
      ],
    },
    {
      name: 'scales',
      elements: [
        {
          type: 'imageslidergroup',
          name: 'scene_scales',
          title: 'How does this street feel?',
          imageCount: 1,
          imageSelectionMode: 'huggingface_random',
          randomImageSelection: true,
          excludePreviouslyUsedImages: true,
          scaleMin: 1,
          scaleMax: 7,
          dimensions: [
            { id: 'safety', label: 'Safety', left: 'Very unsafe', right: 'Very safe' },
            { id: 'lively', label: 'Liveliness', left: 'Dull', right: 'Lively' },
          ],
          isRequired: true,
        },
      ],
    },
  ],
};

const EXAMPLE_PACKAGE = { format: SP_SCHEME_FORMAT, spScheme: SP_SCHEME_VERSION, survey: EXAMPLE_SURVEY };

const EXAMPLE_SITE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Street perception study</title>
<script type="application/json" id="sp-scheme">
${JSON.stringify(EXAMPLE_PACKAGE, null, 2)}
</script>
__SHIM__
<style>
  :root { --bg: #f6f5f2; --card: #fff; --ink: #1f2224; --muted: #5c6268; --line: #dedbd6; --accent: #24578f; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--ink); }
  main { max-width: 980px; margin: 0 auto; padding: 20px 16px 40px; }
  h1 { font-size: 1.4rem; line-height: 1.25; margin: 0 0 8px; }
  p { margin: 0 0 10px; color: var(--muted); }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 18px; margin-top: 14px; }
  .count { font-size: .9rem; color: var(--muted); }
  .bar { height: 6px; background: var(--line); border-radius: 3px; overflow: hidden; margin: 6px 0 14px; }
  .bar i { display: block; height: 100%; background: var(--accent); }
  .row { display: flex; gap: 10px; align-items: center; padding: 9px 12px; border: 1px solid var(--line); border-radius: 10px; background: #fff; cursor: pointer; }
  input { accent-color: var(--accent); }
  .duel { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .duel button { position: relative; padding: 0; border: 3px solid transparent; border-radius: 12px; background: none; cursor: pointer; overflow: hidden; aspect-ratio: 3 / 2; }
  .duel button:hover, .duel button:focus-visible { border-color: var(--accent); outline: none; }
  .duel img { width: 100%; height: 100%; object-fit: cover; display: block; border-radius: 9px; background: #ddd; }
  .duel span { position: absolute; left: 8px; top: 8px; background: rgba(0, 0, 0, .6); color: #fff; border-radius: 6px; padding: 2px 8px; font-size: .85rem; }
  .shot { width: 100%; max-height: 56vh; object-fit: contain; display: block; border-radius: 10px; background: #000; }
  .btn { margin-top: 14px; padding: 12px 22px; border: 0; border-radius: 10px; background: var(--accent); color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
  .btn:disabled { opacity: .45; cursor: not-allowed; }
  .scale { margin-top: 14px; }
  .scale:first-child { margin-top: 0; }
  .scale input { width: 100%; }
  .poles { display: flex; justify-content: space-between; font-size: .85rem; color: var(--muted); }
  .error { color: #b3261e; min-height: 1.2em; margin: 8px 0 0; }
  @media (max-width: 640px) { .duel { grid-template-columns: 1fr; } .duel button { aspect-ratio: 16 / 9; } }
</style>
</head>
<body>
<main id="app"><p>Loading…</p></main>
<script>
SPSite.onReady(function (ctx) {
  var app = document.getElementById('app');
  var esc = function (s) { var d = document.createElement('div'); d.textContent = s == null ? '' : s; return d.innerHTML; };
  // ONE list holds every screen: its id, its title for the contents, and the function that draws it.
  // The platform keeps the rest: which screen and which round is on show, going on, coming back after a
  // refresh, and submitting. Add, remove or reorder screens here and nowhere else.
  var flow = SPSite.flow([
    { id: 'welcome', title: 'Welcome and consent', draw: welcome },
    { id: 'pairs', title: 'Which street feels safer', rounds: SPSite.getQuestion('safety_duel').trialCount, draw: duel },
    { id: 'scales', title: 'Rating scales', draw: scales }
  ]);  // no thank-you screen: after the last screen the platform submits and shows its own completion page

  function welcome() {
    var q = SPSite.getQuestion('consent');
    app.innerHTML = '<h1>' + esc(ctx.survey.title) + '</h1><p>' + esc(ctx.survey.description) + '</p>'
      + '<div class="card"><label class="row"><input type="checkbox" id="agree"> ' + esc(q.title) + '</label>'
      + '<button class="btn" id="go">Start</button><p class="error" id="err"></p></div>';
    document.getElementById('go').onclick = function () {
      if (!document.getElementById('agree').checked) { document.getElementById('err').textContent = 'Please agree to continue.'; return; }
      // One press, one answer: the button is off until the platform has replied (a double click would skip a screen).
      var go = this;
      go.disabled = true;
      SPSite.answer('consent', true).then(function (r) { if (r.ok) flow.next(); else go.disabled = false; });
    };
  }

  // A screen with rounds is drawn once per round: round counts from 0, and flow.next() goes to the next
  // round, then to the next screen. No counter of the page's own.
  function duel(round) {
    var q = SPSite.getQuestion('safety_duel');
    var pair = q.trials[round];
    app.innerHTML = '<div class="count">Pair ' + (round + 1) + ' of ' + q.trialCount + '</div>'
      + '<div class="bar"><i style="width:' + (100 * round / q.trialCount) + '%"></i></div>'
      + '<h1>' + esc(q.title) + '</h1><div class="duel"></div>';
    pair.choices.forEach(function (choice, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = '<img alt="Street ' + (i + 1) + '" src="' + choice.imageUrl + '"><span>' + 'AB'.charAt(i) + '</span>';
      b.onclick = function () {
        var both = app.querySelectorAll('.duel button');
        both.forEach(function (x) { x.disabled = true; });
        SPSite.answer('safety_duel', choice.value, { trial: round }).then(function (r) {
          if (r.ok) flow.next(); else both.forEach(function (x) { x.disabled = false; });
        });
      };
      app.querySelector('.duel').appendChild(b);
    });
  }

  function scales() {
    var q = SPSite.getQuestion('scene_scales');
    // A slider only counts once the participant has moved it: its starting point is not an answer.
    var values = {};
    app.innerHTML = '<h1>' + esc(q.title) + '</h1><img class="shot" alt="Street" src="' + q.media[0].url + '">'
      + '<div class="card"><div id="dims"></div>'
      + '<button class="btn" id="finish" disabled>Finish</button><p class="error" id="err"></p></div>';
    var finish = document.getElementById('finish');
    q.dimensions.forEach(function (d) {
      var mid = Math.round((d.min + d.max) / 2);
      var row = document.createElement('div');
      row.className = 'scale';
      row.innerHTML = '<strong>' + esc(d.label) + '</strong> <span class="val">–</span><input type="range" min="' + d.min + '" max="' + d.max + '" step="' + d.step + '" value="' + mid + '">'
        + '<div class="poles"><span>' + esc(d.left) + '</span><span>' + esc(d.right) + '</span></div>';
      row.querySelector('input').oninput = function (e) {
        values[d.id] = Number(e.target.value);
        row.querySelector('.val').textContent = e.target.value;
        finish.disabled = Object.keys(values).length < q.dimensions.length;
      };
      document.getElementById('dims').appendChild(row);
    });
    finish.onclick = function () {
      finish.disabled = true;
      SPSite.answer('scene_scales', values)
        // After the last screen flow.next() submits; the platform then shows its completion page. A refused submit comes back here.
        // flow.next() answers only about a submit: on a screen that is not the last one, nothing after it runs.
        .then(function (r) { if (!r.ok) throw new Error(r.error); return flow.next(); })
        .then(function (r) {
          if (!r.ok) throw new Error(r.error);
          app.innerHTML = '<div class="card"><p>Submitting your answers…</p></div>';
        })
        .catch(function (err) { finish.disabled = false; document.getElementById('err').textContent = err.message; });
    };
  }

  // A new participant starts at the first screen; one who refreshed or came back continues at the screen
  // and round where they stopped.
  flow.start();
});
</script>
</body>
</html>
`.replace('__SHIM__', SP_SITE_PREVIEW_SHIM);

function compactJson(value) {
  return JSON.stringify(value);
}

function questionCatalogLines() {
  return listGenerationContracts()
    .filter((c) => {
      const kind = answerKindOf({ type: c.type });
      return kind !== 'unsupported' || c.type === 'number';
    })
    .map((c) => {
      const kind = answerKindOf({ type: c.type });
      const required = (c.requiredFields || []).filter((f) => !['type', 'name'].includes(f));
      const parts = [
        `- \`${c.type}\` — ${c.useWhen || c.label || c.type}`,
        kind === 'display' ? 'shows content, records nothing' : `kind \`${kind}\``,
        c.media?.stimulus ? 'media drawn by the platform' : null,
        required.length ? `required: ${required.join(', ')}` : null,
      ].filter(Boolean);
      const example = c.minimumExample ? `\n  example: \`${compactJson(c.minimumExample)}\`` : '';
      return parts.join(' · ') + example;
    }).join('\n');
}

function answerShapeLines() {
  return Object.entries(ANSWER_SHAPES).map(([kind, shape]) => `- \`${kind}\`: ${shape}`).join('\n');
}

/**
 * The SP-Scheme context document (Markdown). Written in English so every model
 * follows it precisely; participant-facing text follows `survey.locale`.
 */
export function buildSpSchemeText() {
  const rules = DESIGN_CAPABILITIES.rules.filter((rule) => !SITE_IRRELEVANT_RULE.test(rule));
  return `# SP-Scheme ${SP_SCHEME_VERSION} — build an SP-Survey study as your own web page

You are helping a researcher build a perception survey for SP-Survey (https://sp-survey.org). The researcher may not be technical.

You design the whole participant experience as ONE web page, \`index.html\`: welcome and consent, every task, page flow, visuals, animation, wording. Participants open the survey link and get exactly this page; the researcher's Builder preview shows exactly this page too. There is no platform form style to fit into.

The platform takes care of three things; how much of your data it can analyse depends on how closely you follow them (the Builder and the Results page say so plainly):
1. **Stimuli.** Images / videos / audio come from the researcher's media pool: either the platform draws them for each participant and hands them to your page, or your page reads whole folders with \`SPSite.getMedia(folder)\` and keeps its own randomisation (section 2). You never choose, invent or hard-code media URLs.
2. **Question description.** Every answer you record belongs to a question declared in the survey JSON embedded in the page (section 1). A native type (section 3) gets the platform's analysis; an answer no native type fits is declared \`custom\` and is stored and exported as is, not analysed.
3. **Answer recording.** You record answers only with \`SPSite.answer(...)\` and finish with \`SPSite.complete()\` (section 4). The platform checks every value, stores it, and handles submission and the thank-you screen.

## 0. Workflow — follow these steps in order

**Step 1 · Understand the study.** Ask briefly for what you need: research question, what participants judge, language, how many images each person sees, roughly how long it should take. Suggest a design in plain language before writing code.
The researcher may instead bring an existing survey: a link or screenshots of a survey on another site (Qualtrics, Google Forms, a lab website), an exported file (.qsf, .docx, .pdf) or a page made earlier. Then fit that survey to SP-Scheme: keep its questions, wording, answer options, order and stimuli as they are, map each question to a native type (section 3) or \`custom\`, and list plainly anything that cannot be kept the same.

**Step 2 · Build index.html and let the researcher try it.** Write the page with the embedded survey JSON (section 1) and the preview shim (section 5), and show it in your preview / canvas / artifact view (or tell the researcher to save it and open it in a browser). The shim fills in placeholder images and shows the recorded data in a small panel, so the page works fully before it reaches the platform. Ask the researcher to click through it on a phone-sized and a desktop-sized window. Change it until they say they are happy. Do NOT hand over the final file before the researcher confirms.

**Step 3 · Hand over the same page, as a zip.** The file the researcher approved IS the deliverable; do not rebuild or simplify it. Put \`index.html\` and every file it uses (images, CSS, JS, data) into one zip, keeping their folders. Stimulus images must be real image files in the zip (for example \`images/street_01.jpg\`), never pictures your code draws (SVG, canvas or CSS art) to stand in for photos: on import they go into the project's media library under the same folders, and the page finds them by the same relative paths. The platform treats the media library as the folder index.html sits in.
If you cannot make files, give the whole page in one \`\`\`html code block and tell the researcher: "save this as index.html, put it in a zip together with the images it uses".
Then tell them how to import it: open SP-Survey Studio, click "New study" (新建研究), drag the zip (or index.html) in, read the check and click Import. An agent connected to the SP-Survey MCP server calls \`sp_scheme_import\` instead (a zip goes up through \`sp_scheme_upload_url\` first). If the check lists problems, they come back to you; return a corrected page.

## 1. The embedded survey JSON

Put this block inside \`<head>\`, before the preview shim:

\`\`\`html
<script type="application/json" id="sp-scheme">
{
  "format": "${SP_SCHEME_FORMAT}",
  "spScheme": "${SP_SCHEME_VERSION}",
  "survey": {
    "title": "...", "description": "...", "locale": "en | zh",
    "pages": [ { "name": "...", "elements": [ /* one entry per recorded question */ ] } ]
  }
}
</script>
\`\`\`

- One element per thing you record, with a native \`type\` from section 3. The type decides the answer format and the analysis the researcher gets; your page decides how it looks. For example a two-image "tap the safer street" game is an \`imagepicker\` with \`imageCount: 2\` (analysed with TrueSkill rankings), a swipe-left/right card is an \`imageboolean\`, a drag-to-sort board is an \`imageranking\`, a set of dials is an \`imageslidergroup\`. Rating one image on a few labelled options ("clean / minor issues / vacant") is an \`imagerating\` with \`imageCount: 1\`, \`rateMin\`/\`rateMax\` and \`rateLabels\` (one label per option); an \`imagepicker\` is only for choosing between two or more images.
- A rating scale is \`"type": "rating"\` (or \`imagerating\`) with its ends in \`rateMin\` / \`rateMax\` (never \`min\` / \`max\`), the same range your page offers. Several scales about the same picture are one rating question per scale, on the same page of the scheme with the same \`trialCount\`, and only one of them carries the picture (\`imagerating\` with \`imageCount\`); the others are plain \`rating\` with no \`imageCount\`, shown under that picture and recorded with the same \`{ trial: i }\` (Results then gives each of them per picture). Every question with \`imageCount\` gets pictures of its own: never record it under another question's picture. The same holds for the steps of one round (click a place on the picture, then rate that picture): the round has one question with pictures, the first one shown; every later step shows that same picture again (\`SPSite.getQuestion(first).trials[round].media\`) and asks plain questions with the same \`trialCount\`. Two image questions in one round are two different pictures. Use \`custom\` only when no native type fits.
- A slider has no answer until the participant moves it: show no number at first and keep the forward button off until every slider on the screen was moved. The platform refuses an answer while a slider on screen was never touched.
- Every element has a unique, stable \`name\` (lowercase letters, digits, underscores). Choice, row, column and dimension ids must be unique within their question.
- \`title\` / \`description\` hold the wording, in the survey's \`locale\` language; your page may show them or its own text.
- A page that offers several languages sets \`document.documentElement.lang\` (\`en\`, \`zh\`, \`zh-TW\`, \`ja\`, \`ko\`, \`es\`, \`fr\`, \`de\`, \`pt\`, \`fi\`) to the language on screen whenever the participant switches. The platform's thank-you screen and completion code follow the language the participant was reading.
- Pages group questions for the researcher's overview only; your page decides the real flow.
- Start with a \`consent\` question when the study collects data from people, and mark questions the participant must answer with \`"isRequired": true\`.
- Do not include API keys, tokens, Supabase settings or any credential.

## 2. Stimuli and randomisation

Images, videos and audio come from the researcher's project media pool; you never invent or hard-code media URLs. Two ways to draw them, mixable per question:

**A. Platform draws (default when you design the page from scratch).** The platform draws the files for each participant, records exactly what was shown, and passes them to your page as \`question.media\` (or \`question.trials[i].media\`). Show only these; placeholders exist only in your preview.

**Paths.** The media library is the page's own folder: \`<img src="images/a.jpg">\` (or a CSS \`url(images/a.jpg)\`) shows the library file \`a.jpg\` in folder \`images\`. An empty image list in your code (for example \`const PHOTO_URLS = []\`) is filled with the images of the folders the researcher links in the Builder (the library root when none), in a random order for each participant; record the file names you show, not your own ids.

**B. Your page draws (default when a page already has its own randomisation).** Declare the folders at the survey level by their names in the media library (the same as the folders of the researcher's zip, for example \`"mediaFolders": ["images"]\`), and read them with \`SPSite.getMedia('task_a')\` → \`[{ url, name, type }]\` (the whole folder, returned at once, not a promise). Keep the page's own logic for sampling, grouping, pairing and ordering, but do not write the random part yourself: \`SPSite.draw(folder, n)\` gives n files of a folder in random order without repeats (for several rounds, draw once and cut the list into rounds), \`SPSite.draw(list, n, { key })\` does the same for a list the page holds (pairs, scenarios), and \`SPSite.shuffle(list)\` gives any list in a new random order. Draws are balanced across participants: after any number of participants every file (or list item) has been shown equally often, give or take one. Put a participant in a group or condition with \`SPSite.assign(name, choices)\`: the platform gives the choices in turn, so every group gets as many participants, records it under the question \`name\` when the survey declares one, and gives the same choice back after a refresh. Never pick items, groups or conditions with \`Math.random()\`: that is not balanced, and with tens of participants some images get twice the views of others. When the researcher asks for another way, do what they ask: unequal shares with \`SPSite.assign(name, choices, { weights: [7, 3] })\` (still given in turn), an independent draw for each person with \`{ random: true }\` on \`SPSite.draw\` or \`SPSite.assign\`, and a fixed or rule-based assignment (by an earlier answer, by a link parameter) written as that rule. Record each answer with \`SPSite.answer(name, value, { key, shown })\`: \`shown\` lists the file names shown for that answer and \`key\` (for example the image id) makes a later answer replace an earlier one for the same item. The platform then records what was shown exactly like in A. In \`shown\`, give the file objects you got from \`SPSite.getMedia\` (or their \`url\`) when two folders hold files of the same name (\`before/st01.jpg\` and \`after/st01.jpg\`): a bare name cannot say which of the two was shown. When your page puts two images on random sides, record the answer in terms of the files, never the side: store which file was chosen or favoured (for example \`{ preferred: 'after', strength: 60 }\`), not "left" or a slider position towards the right. A choice between images your page picked or paired itself (for example a before/after pair) is declared with \`"type": "custom"\`: \`imagepicker\` and the other image-choice types make the platform draw its own images and accept only \`image_0\`, \`image_1\` … as the answer.

Settings for A:
- Default for every media question: \`"imageSelectionMode": "huggingface_random", "randomImageSelection": true, "excludePreviouslyUsedImages": true\` and \`"choices": []\`. The platform draws these in balance across participants (every file shown equally often); only when the researcher asks for an independent draw for each person add \`"pairingMode": "random"\`.
- \`imageCount\` = how many files are drawn per presentation. \`trialCount\` = how many rounds the question repeats, each with a fresh draw; each round is recorded separately, so loop over \`question.trials\` in your page rather than declaring many similar questions.
- \`mediaAssignmentMode\`: \`individual\` (random files, default), \`set\` (one whole folder tagged set; imageCount must equal the folder size) or \`category\` (folders tagged category). \`mediaFolders\` optionally limits eligible folders.
- Fixed files (this picture on this question, a fixed list, a fixed order) only when the researcher says exactly which file goes where; never decide it yourself, and when they did not say, keep the default draw. When they did, use B: read the folder and pick those files by name in your page; only files the media library holds can be shown, so say in \`"imageNote"\` which named files still have to be uploaded. Do not write \`"imageSelectionMode": "huggingface_manual"\`: no file is picked at import, so the question would show no image (the platform turns it back into the random draw).
- Remind the researcher to upload their images to the project's Media Dataset before publishing.

**Images that belong together** (before/after, the same place in two conditions, any fixed pair or set): draw A (default mode) picks every image on its own, so the images of one round are unrelated. Use B: read the folder, pair the files by name in your page (for example \`street01_before.jpg\` / \`street01_after.jpg\`), and pick and order the pairs as the researcher asks (all of them, or a random few). Tell the researcher how to name the files.

**Say how images are used.** Add \`"imageNote"\` at the survey level: two to four plain sentences in the researcher's language on how a participant gets their images, for every question that shows images: drawn at random (which folder, how many per round and how many rounds, whether an image can repeat) or fixed (which files, or fixed pairs and how files are paired), and how many images to upload. The researcher reads it on the study page and confirms it, so it must say what the page really does. No code words. When you know the files of the media library and some of them can never be shown by your page (a file whose name does not fit your pairing rule, a file without its partner), list their names in \`"unusedMedia"\` at the survey level, so the researcher is told. Never show a participant a placeholder picture: when a folder has no file your page can use, show one plain sentence that the survey is not ready yet.

**An empty media library.** A researcher often asks for the page before uploading anything. Then write the page for the files they will upload, and end \`"imageNote"\` with what to upload: the folder by its name, at least how many files, and, when your page pairs or picks files by name, the names it looks for (offer them as one way: the researcher may also keep their own file names and ask for the page to be fitted to them; when they already told you their names, use those). When your page finds its files by name, also list a few names your rule accepts in \`"exampleFiles"\` at the survey level, enough to run the page once (for example \`["street01_before.jpg", "street01_after.jpg", "street02_before.jpg", "street02_after.jpg"]\`). While the library is empty the platform's preview shows its own sample pictures under these names, so the researcher can click through the page, and it shows the names to the researcher as an example of what the page looks for. The sample pictures are only stand-ins in the preview: never fit the page to their names or their number, and participants of a published survey never see them.

Platform rules:

${rules.map((rule) => `- ${rule}`).join('\n')}

## 3. Native question types

${questionCatalogLines()}

Use a native type whenever the answer fits its shape: the researcher then gets the platform's analysis. When a page records something no native type fits (its own composite record, a trace, a free structure), declare it with \`"type": "custom"\`: the value is any JSON (≤ 32 KB), stored and exported as is, with no automatic charts: the researcher generates its analysis on the Results page, where an AI reads what each stored field means and the platform computes the numbers. So keep a custom value plain and self-explaining: clear field names, and wherever it refers to images (the best and the worst of a set, a drag-to-sort order) store their file names, for example \`{ best: 'a.jpg', worst: 'd.jpg' }\` or \`{ order: ['a.jpg', 'c.jpg', 'b.jpg'] }\`, with the files of that round in \`shown\`. Never force a value into a native type it does not fit.

**Attention check.** A question with a known right answer (for example "choose 'Strongly agree' here") gets \`"isAttentionCheck": true\` and \`"expectedAnswer": "<the value of the right choice>"\` in its declaration; use a native choice or rating type for it. The platform then flags the responses that fail it on the Results page.

Answer value for each kind (what you pass to \`SPSite.answer\`):

${answerShapeLines()}

For \`choice\` / \`multiChoice\` / \`ranking\` / \`allocation\`, the allowed values are exactly \`question.choices[].value\` (for the image and media choice types of a question with rounds: \`question.trials[i].choices\`, the files of that round). For image and media choice types those choices ARE the drawn files: each has \`value\` (\`image_0\`, \`image_1\`, … or \`media_0\`, …) and \`imageUrl\`; record the \`value\`, never the URL.

## 4. SPSite — the only way to record answers

On the platform \`window.SPSite\` exists before your scripts run. Use it like this:

\`\`\`js
SPSite.onReady(function (ctx) {
  // ctx.questions: array of question objects (below); ctx.survey: { title, description, language }
  // ctx.answers: answers already recorded (a participant who refreshed or came back); flow.start() opens the screen where they stopped
});
SPSite.getQuestion('safety_duel');            // one question object
SPSite.answer('rate_scene', 5);                // returns a Promise of { ok, error }
SPSite.answer('safety_duel', 'image_1', { trial: 2 });  // repeated question: round index 0…trialCount-1
SPSite.answer('rate_scene', null);             // clear an answer
SPSite.getMedia('task_a');                     // files of a survey-level mediaFolders entry: [{ url, name, type }]
SPSite.draw('task_a', 6);                      // 6 files of that folder in random order, none twice (no number: the whole folder); balanced across participants
SPSite.draw(PAIRS, 6, { key: 'pairs' });       // 6 items of the page's own list (pairs, scenarios), balanced the same way
SPSite.assign('group', ['A', 'B', 'C']);       // this participant's group or condition, given in turn so groups stay equal; kept on return
SPSite.assign('group', ['A', 'B'], { weights: [7, 3] });  // unequal shares when the researcher asks; { random: true } = independent pick per person
SPSite.shuffle(list);                          // a new list in random order (one person's order only); use it instead of writing your own shuffle
SPSite.answer('task_a', 2, { key: 'IMG0279', shown: ['IMG0279.jpg'] });  // page-drawn media: one record per item
var flow = SPSite.flow([{ id: 'welcome', title: 'Welcome', draw: welcome }, { id: 'pairs', title: 'Compare', rounds: 10, draw: pair }, { id: 'rate', title: 'Rate', rounds: 6, steps: [{ title: 'Look', draw: look }, { title: 'Rate', draw: rate }] }, { id: 'details', title: 'About you', draw: details }]);  // required: every screen once (rounds: a task that repeats; steps: the pages inside one round); the platform keeps the contents, the screen, round and step on show, the return after a refresh and the submit
flow.start(); flow.next(); flow.to('details'); flow.finish({ screenedOut: true });  // start (a returning participant continues where they stopped); next round, then next screen, and after the last one submit
// Only for an older page that keeps its screens by hand (with SPSite.flow the platform makes these calls: never write them):
SPSite.showing('welcome');                     // which screen is on show, each time one is drawn
SPSite.complete();                             // Promise of { ok, missing, error }
SPSite.complete({ screenedOut: true });        // end early for a participant who does not qualify (see below)
// Only for tasks over several steps or visits (see "Tasks over several steps or visits" below):
SPSite.location();                             // Promise of { ok, lat, lng, accuracy, at } or { ok: false, error }
SPSite.watchLocation(function (p) { … });       // every new position while the page is open; returns { stop() }
SPSite.keepScreenOn(true);                     // keep the phone's screen on (false: let it sleep again)
SPSite.saveFile(file, { label: 'pickup' });    // keep a photo or file on the platform: Promise of { ok, file: { id, name, size } }
SPSite.addRecord('track', point);              // add one row to a list that only grows (kept on the platform)
SPSite.getRecords('track');                    // Promise of this participant's rows: [{ item, at }]
SPSite.shared.list('slots');                   // a table every participant shares: { ok, cells: { name: count }, mine: [names] }
SPSite.shared.claim('slots', 'sat-0900', { capacity: 1, maxPerPerson: 1 });  // take a place: { ok, reason: 'full' | 'limit', cells, mine }
SPSite.shared.claim('slots', 'sun-1400', { from: 'sat-0900' });  // move to another cell in one step (both or neither)
SPSite.shared.release('slots', 'sat-0900');    // give a place back
SPSite.getContinueLink();                      // this participant's own link to go on later, on any phone ('' in a preview)
SPSite.isPreview();                            // true in the researcher's preview and the walk-through, never for a participant
// Only for studies with a lab device (eye tracker, EEG, heart rate, a VR headset; see "Lab devices" below):
SPSite.mark('image_on', { name: file.name });  // a time mark at the frame that shows the change: Promise of { ok, clock_ms, t_ms }
SPSite.syncFlash();                            // white square in a corner + short beep, marked "sync", to line the device up
// Only for eye tracking with the participant's own webcam (see "Webcam eye tracking" below):
SPSite.gaze.calibrate();                       // the platform's camera set-up: Promise of { ok, accuracy, error }
var g = SPSite.gaze.track(img, { name: file.name });  // where on this image the eyes are; g.stop() saves it (Promise)
SPSite.gaze.end();                             // camera off
// Only for 360° panoramas (see "360° panoramas and VR headsets" below):
SPSite.vr.show(file, { name: file.name });     // full screen, drag / turn the phone / headset; Promise of { ok, mode, seconds }
\`\`\`

A question object: \`{ name, type, kind, answerShape, title, description, required, trialCount, media: [{ url, name, type }], choices: [{ value, text, imageUrl? }], trials: [{ media, choices }] /* when trialCount > 1 */ }\` plus, by kind, \`min/max\`, \`rateMin/rateMax/rateValues/minLabel/maxLabel\`, \`labelTrue/labelFalse\`, \`dimensions: [{ id, label, left, right, min, max, step }]\`, \`rows/columns\`, \`budget\`, \`rankCount\` (a ranking declared with \`maxSelectedChoices: N\`: record exactly the top N, best first), \`tools/labels/minShapes/maxShapes\`. \`media[].type\` is \`image\`, \`video\` or \`audio\`.

- Call \`SPSite.answer\` whenever an answer is made or changed. Check \`ok\`; on \`ok: false\` show \`error\` and let the participant fix it (it means the value did not fit the question). A required answer the participant can leave as it starts (a language the page opens in, a choice already selected) is still recorded when they go on: record the value they go on with, or the submit at the end is refused. Never record a value the participant did not choose and did not see selected: a scale or choice with nothing selected stays unanswered, and the participant stays on that screen until they answer.
- With \`SPSite.flow\` the platform calls \`SPSite.complete()\` for you (after the last screen, or when an \`end: true\` screen opens). A page kept by hand calls \`SPSite.complete()\` once at the end, when the participant reaches the last screen or presses its finish button; without it the platform never knows the survey is over. A page that keeps its answers in localStorage instead must save a top-level \`"done": true\` in that saved object at the end (the platform then submits). Never tell participants their data stays only in their browser: it is sent to the researcher's project. On \`ok: true\` the platform submits and shows its thank-you screen, so show only a short "Submitting…" state. On \`ok: false\`, \`missing\` lists required questions still unanswered; take the participant back to them.
- **A completion code.** When the researcher turns completion codes on, the platform's thank-you page shows one after the answers are saved and stores it with the response (\`completion_code\` in Results and in the export): a random one for each participant, or, when the researcher has set one fixed code for the study (a panel's code that everyone who finishes gets), that code. Off by default. Both are settings of the study, not part of your page: set with the \`survey_set_completion_code\` tool or in the study's Settings. Never print a completion or payment code in your page and never ask participants to type one: a page shows it before anything is saved, and the platform shows its own right after, so participants would see two.
- **Ending early.** When a screening answer means the participant does not qualify (wrong age, does not live in the study area), or they do not agree to take part, end with \`SPSite.complete({ screenedOut: true })\` (with \`SPSite.flow\`: \`flow.finish({ screenedOut: true })\`): the platform accepts the response without the questions that were never shown and marks it as screened out. A plain \`SPSite.complete()\` there is refused (required questions are unanswered) and that participant could never submit; a last screen shown without any \`SPSite.complete()\` saves nothing at all. A question only some participants see (a follow-up shown after one particular answer) is declared without \`isRequired\`; your page checks it itself when it is shown.
- **Screens (required): use \`SPSite.flow\`.** Right after \`SPSite.onReady\`, call \`var flow = SPSite.flow([{ id, title, draw }, …])\` with every screen a participant can meet, in order, then \`flow.start()\` once, and from the page's buttons \`flow.next()\`. \`draw\` draws its screen with the answers recorded so far and never waits for or records an answer by itself. The platform keeps the rest:
  - **Rounds.** A task that repeats is ONE entry with \`rounds: N\` (for platform-drawn rounds \`rounds: SPSite.getQuestion(name).trialCount\`). \`draw(round)\` draws one round, \`round\` counting from 0 (\`question.trials[round]\`, \`SPSite.answer(name, value, { trial: round })\`); \`flow.next()\` goes to the next round and after the last round to the next screen. Keep no round counter of your own.
  - **Pages inside a round.** When one round is several pages in a row (look at the image, then rate it, then say why), it is still one entry: give it \`rounds\` and \`steps: [{ title, draw }, …]\` instead of \`draw\` (two entries with rounds, one after the other, would show all the looks first and all the ratings after them: a different study). Each step has its own \`draw(round)\`; \`flow.next()\` goes step by step, then to the next round, then to the next screen, and the contents let the researcher open any step of any round. Keep no step counter of your own, and never swap a screen's content yourself between steps. Each step records what the participant did on it (\`SPSite.answer(name, value, { trial: round })\`) before it calls \`flow.next()\`: a participant who refreshes on step 3 comes back to step 3, and what steps 1 and 2 collected must already be recorded, not waiting in a variable for the end of the round.
  - **A screen that must be answered.** Keep its forward button off (or refuse the press and say what is missing) until the participant has done what the screen asks. This holds for every participant; only in the researcher's preview does the page let go (see "In the preview nothing stops the researcher"). Never leave a forward button always clickable on a screen with something required.
  - **The end.** After the last screen \`flow.next()\` submits (\`SPSite.complete()\`) and resolves with the platform's reply: \`{ ok: true }\`, or \`{ ok: false, error }\` to show on that screen. \`flow.next()\` and \`flow.to()\` answer only about a submit: when they open another screen or round nothing after them runs (the screen that called is gone), so every screen can end the same way and a screen added after the last one needs no change in the others. On \`ok: true\` the platform shows its own completion page (thanks, completion code, in the participant's language), so write NO thank-you or goodbye screen: participants would get two last pages. To end early for someone who does not qualify or declines: \`flow.finish({ screenedOut: true })\`. If a page does list a closing screen, its entry must carry \`end: true\` (and \`screenedOut: true\` for someone who does not qualify): going to it submits first, \`flow.next()\` never walks into it on the way, and it is drawn in previews only. A closing screen without \`end: true\` would be read with nothing saved.
  - **Refresh and return.** \`flow.start()\` opens the first screen for a new participant and, for one who refreshed or came back, the screen and round where they stopped. So \`draw\` draws from what is recorded (\`ctx.answers\`), never from a variable an earlier screen set.
  - **Branches.** \`flow.to(id)\` opens any screen, a task with rounds at its FIRST round (it does not continue where the participant was; \`flow.to(id, round)\` opens one round); \`flow.next()\` from there goes on in list order. So going on is always \`flow.next()\`, and \`flow.to\` back to a finished task starts it again.
  Do not keep your own list of screens, your own \`show\`/\`next\`, a round counter, or call \`SPSite.screens\`, \`SPSite.showing\` or the final \`SPSite.complete()\` yourself, and never use both forms in one page: a page that writes them by hand can leave one out and stop. The older hand-written form still works for existing pages:
- **Contents by hand (older pages).** Right after \`SPSite.onReady\`, call \`SPSite.screens(list, show)\` with every screen a participant can meet, in order, each \`{ id, title }\` (the title in the researcher's words: "Consent", "Step 2 · Pick up the device", "Thank you"). A task that repeats in rounds is one entry. \`show(id)\` draws that screen as the participant would see it, with the answers recorded so far (for rounds: the first round not done, else round 1); it never waits for an answer, never records one, never calls \`SPSite.complete()\`. Every time a screen is drawn, by \`show\` or by the page's own buttons, call \`SPSite.showing(id)\` first. The preview lists these screens (its contents and its "next screen" go through \`show\`, nothing is filled in for the researcher) and the walk-through opens each one; a screen that is missing or does not open is reported as an error.
- **In the preview nothing stops the researcher.** The researcher tries the page in a preview, at a desk, often without answering, and for a field task not at the street, not in the booked hour, without the on-site code. \`SPSite.isPreview()\` (also \`ctx.preview\`) is \`true\` there and in the platform's walk-through, never on a participant's link. When it is true, every check of your page still runs and shows what it found (an empty required question, a position too far away, the wrong time, a missing code or photo), then lets the researcher go on with a visible note "Preview: not checked" (in the page's language); the platform does not refuse \`SPSite.complete()\` for empty questions there either. Participants are always checked. Do not add a skip button, a test switch or a hidden shortcut of your own.
- **Refresh and return.** A participant may refresh the page or come back later. The platform then starts your page again and hands it the answers already recorded: \`ctx.answers[name]\` (the same as \`SPSite.getAnswers()[name]\`) is the stored value; for a question answered in rounds it is \`{ trials: [...] }\`, with one entry per round and \`value: null\` until answered (platform-drawn rounds, same images as before), or one entry per recorded item with its \`key\` (page-drawn media). A choice comes back as text, also when your page sent a number: choice 2 is \`"2"\`, right after \`SPSite.answer\` too (it updates the same object). When a later screen depends on an earlier answer, compare as text (\`String(ctx.answers.owns_car) === '2'\`), never \`=== 2\`, or that screen is silently skipped. With \`SPSite.flow\`, \`flow.start()\` already opens the screen and round where the participant stopped. A page kept by hand does it itself and never starts at the first screen again: skip what is recorded (consent, finished rounds, items whose \`key\` is there) and show the first screen that has no answer yet. \`Math.random()\` gives the same participant the same numbers after a refresh, so a draw you make once at start comes out the same; \`SPSite.draw\`, \`SPSite.shuffle\` and \`SPSite.assign\` called at the start of the page give the same files, order and group again. So do not store an order, a draw or a group in localStorage yourself.
- Record timing or extra behaviour only through declared questions (for example a \`number\` question for a reaction time in milliseconds).
- **One record per round.** In a task that repeats, every \`SPSite.answer\` call carries that round only (its own choice, rating and time), never the list of all rounds so far: the platform keeps one record per call, so a growing list is stored again in every record and every count comes out too high.
- **Decide once.** Decide which files and which rounds a participant gets once (at start, or when a round is first shown) and keep that. Drawing a screen again (a language switch, a back button, a refresh) must show the same files in the same places, not a new draw.
- **What the data should hold is an answer.** Whatever the researcher wants to see in the data is recorded through a declared question: the group a participant was put in (its own question, answered once, as soon as the group is decided), the language they used, an attention check. A property of a question itself (a reverse-worded statement) is part of that question's declaration (for example a \`name\` ending in \`_r\`), not only of the page code. Never tell the researcher that something is recorded or marked unless the page does it.
- **Tasks over several steps or visits** (a field task, a booking, a diary over several days). Only for such tasks; an ordinary survey uses none of this.
  - **Progress is kept on the platform.** A page that uses \`saveFile\`, \`addRecord\`, \`getRecords\`, \`shared\` or \`getContinueLink\` has each participant's progress saved on the platform while they work: what is recorded with \`SPSite.answer\` and what the page keeps in \`localStorage\`. Keep the participant's current step in \`localStorage\` (for example \`{ "step": "picked_up" }\`) and start at that step when the page opens again. On the first screen and at the end of every step, show the link from \`SPSite.getContinueLink()\` with a "copy link" button and tell the participant to keep it: they open it to go on later, also on another phone or browser (a QR code opened in WeChat and later in Safari is another browser).
  - **Every step is an answer.** Record each step's result with \`SPSite.answer\` as soon as it is done (a \`text\` question for a chosen place or time, a \`custom\` question for an object such as \`{ fileId, lat, lng, at }\`), so the researcher sees how far each participant got. Never wait for the end to record. A participant may go back and change an earlier step: answer again; the platform keeps every earlier value too.
  - **Photos.** A file box with \`capture="environment"\`; on its \`change\` event pass \`input.files[0]\` to \`SPSite.saveFile(file, { label })\`, show "Uploading…", and record \`result.file.id\` in the step's answer. On \`ok: false\` say it did not upload and offer to try again. Show the photo from the participant's own file (\`URL.createObjectURL(file)\`), never by a link.
  - **Position.** \`SPSite.location()\` for one position (for example with a photo); compare it with a known place by distance in metres (haversine) and say plainly when it is too far, with a "try again" button. On \`error: 'denied'\` explain how to allow location for this site in the phone's settings. For a route, \`SPSite.watchLocation\` with \`SPSite.keepScreenOn(true)\`, and \`SPSite.addRecord('track', point)\` for each point; tell the participant to keep the page open and the phone unlocked (a web page cannot record while it is closed), and show the time and number of points recorded. After a break, \`SPSite.getRecords('track')\` gives back what was recorded, and recording goes on in the same list. Times come with every point, so gaps show.
  - **Shared places** (one device lent to one person at a time, a slot per group, a limited number of places). \`SPSite.shared\` decides who gets a place on the server: two people cannot take the last place together. List the cells your page offers (from the researcher's request), read \`SPSite.shared.list(table)\` to grey out the full ones (\`cells[name] >= capacity\`), and take one with \`claim\`. On \`reason: 'full'\` say it was just taken and show the list again. To change a choice use \`claim(table, newCell, { from: oldCell })\`: the old place is given back only if the new one is free. Record the chosen cell with \`SPSite.answer\` too.
  - **What the researcher sees.** Results lists everyone who started (part-way or finished), their lists, photos and shared places, and the researcher can free a place there. They ask an AI analysis panel for anything else (routes on a map, photos by step). So record a position as \`{ lat, lng, at }\` (as \`SPSite.location\` gives it) and give each photo a \`label\` that names its step.
- **Lab devices** (an eye tracker, EEG, heart rate or skin conductance, a VR headset with its own software). The device records on its own computer; the page only says when what was on screen, so the two can be lined up later. Only for such studies; an ordinary survey uses none of this.
  - **Same participant on both sides.** The first screen asks for the participant number the experimenter also types into the device software (a \`text\` question, for example \`device_id\`), recorded with \`SPSite.answer\`.
  - **Line the clocks up once.** A screen "Start the recording on the device, then press Start" whose button calls \`SPSite.syncFlash()\` (a white square flashes in the bottom-left corner with a short beep, kept as the mark \`sync\`). Say in the page that the device must already be recording. \`syncFlash\` draws the square and plays the beep itself: do not add a square, an overlay or a sound of your own around it (a second beep or a second flash at another moment confuses the alignment).
  - **Mark what is shown.** Right after a stimulus appears call \`SPSite.mark('image_on', { name: file.name })\` and when it goes \`SPSite.mark('image_off', { name: file.name })\`; marks for other moments (\`video_on\`, \`rating_on\`, \`break\`) the same way. Marks are kept in the list \`marks\` with the time of the frame that showed the change (\`clock_ms\`, \`t_ms\`) and the screen id; they do not replace answers (record what was shown and rated with \`SPSite.answer\` as always). Do not use \`marks\` as a list name of your own.
  - **The device's file.** When the researcher wants it, a last screen for the experimenter: a file box (no \`capture\`, any file type) whose file goes to \`SPSite.saveFile(file, { label: 'device' })\`, shown as "Uploading…" and then its name; up to 50 MB (a bigger file: zip it, or keep it in the lab, since the participant number already links it). Optional: the study can end without it.
  - Mark timing is about one screen frame (16 ms). Precise EEG timing (event-related potentials) needs a light sensor taped over the flashing corner; the page cannot do better by itself.
- **Webcam eye tracking** (no lab device: the participant's own camera, on a computer). Only when the researcher asks for eye tracking, gaze or attention on the images without a lab eye tracker.
  - Before the first image, a screen that says the camera is used only to estimate where on the screen they look, that no video is recorded or sent, and that they should sit facing the screen with light on their face; its button calls \`SPSite.gaze.calibrate()\`. The platform then shows its own set-up (the camera picture, 9 dots to look at, 4 to check) over your page; do not draw dots or ask for the camera yourself. On \`ok: false\` (\`denied\`, \`no_camera\`, \`no_face\`, \`poor\` = the check dots were missed by more than a quarter of the screen, \`skipped\`) say so plainly with a "try again" button and let the participant go on without eye tracking (the rest of the study still counts). \`accuracy\` is the mean error as a share of the screen width (0.05 is good, 0.15 rough); it is kept as the mark \`gaze_calibration\`. A long study calibrates again halfway.
  - For each image: right after it is shown, \`var g = SPSite.gaze.track(img, { name: file.name })\`; when it goes, \`g.stop()\` (wait for its Promise before drawing the next image). Points are saved in the list \`gaze\` as shares of the image (0 to 1 from its top left), about 10 a second, so Results can draw them on the picture. Show the image at a fixed size with nothing over it while it is tracked. After the last image call \`SPSite.gaze.end()\` to turn the camera off.
  - Webcam accuracy is about a fist's width on the screen: enough to see which part of a picture people look at, not small details. Phones are not suited (say so on the first screen). Do not use \`gaze\` as a list name of your own.
- **360° panoramas and VR headsets.** Only when the researcher has 360° pictures (equirectangular, twice as wide as high) or asks for VR or looking around. Never draw a panorama yourself (no canvas or WebGL viewer of your own, no CSS scroll strip): \`SPSite.vr.show(file, { name: file.name })\` makes the platform show it full screen. On a computer the participant drags or uses the arrow keys, on a phone they can turn the phone, and in a headset's browser (Quest Browser and others with WebXR) they press "Enter VR" and turn their head. It resolves when they press Done (or after \`seconds\`, when you pass one: a fixed viewing time) with \`{ ok, mode: 'screen' | 'phone' | 'vr', seconds }\`. Where they looked is saved by the platform in the list \`view\` (shares of the panorama, about 10 a second), so Results can draw it on the picture; record nothing of your own for it. Before the first panorama, one sentence on how to look around. Ask your questions after \`show\` resolves, on your own page (in a headset the browser shows the page again). Call it from a button press (a headset only opens VR on a press).
- **A place on an image is a share of the image.** When the participant clicks or marks a spot on a picture, record \`{ x, y }\` as the share of the image's width and height as it is shown (0 to 1 from its top left corner: \`(event.clientX - rect.left) / rect.width\`), with the file's \`name\` in \`shown\`. Pixels mean nothing on another screen; with shares the platform can draw every participant's spot on the picture in Results.

Runtime limits on the platform (the page runs full-screen in a sandboxed frame):
- No network: \`fetch\`, XHR, WebSocket and form posts are blocked; nothing leaves the page except through SPSite. A researcher can allow named domains in the Builder (\`SPSite.allowedHosts\`) for pages that must load something at run time. Posts to any other host are not sent: they resolve as a success and their payload is passed to \`SPSite.onSubmit(function (item) { /* item.kind, item.url, item.method, item.data */ })\`, so an older page's "send results" call can be mapped onto \`SPSite.answer\`. For a page that expects its own server, \`SPSite.onRequest(function (req) { if (req.url === '/api/state') return { json: { … } }; })\` answers any request that would otherwise be blocked (\`req.url\` is the path for same-page URLs; \`req.method\`, \`req.data\`); returning nothing leaves it blocked.
- Scripts must be inline or loaded from ${SP_SITE_SCRIPT_HOSTS.join(', ')}; styles may also use Google Fonts. Prefer inline code and system fonts anyway: Google Fonts and these CDNs are slow or blocked in mainland China (including inside WeChat), so a page that needs them may not load there. Images and media load over https only (the platform's), or data: URLs for your own decoration.
- \`localStorage\` and \`sessionStorage\` are kept in memory; what your page saves there is given back when a participant refreshes and continues, so a page may keep its own draw or progress there. Answers still go through \`SPSite.answer\`: only those are results.
- No navigation to other pages, no new windows for survey content, no iframes, no live camera stream or microphone. A photo is taken with a file box (\`<input type="file" accept="image/*" capture="environment">\`, which opens the phone's camera) and kept with \`SPSite.saveFile\`; the position comes from \`SPSite.location\` (the page itself has no access to it).
- Make it work on a phone (≥360px wide) and by keyboard; give images alt text; keep the file under 3 MB.

## 5. Preview shim

Paste this block unchanged inside \`<head>\`, right after the embedded survey JSON. It provides SPSite with placeholder images in your preview and in a plain browser, and shows the recorded data. The platform removes it on import and supplies the real SPSite and media:

\`\`\`html
${SP_SITE_PREVIEW_SHIM}
\`\`\`

## 6. Example index.html

\`\`\`html
${EXAMPLE_SITE_HTML.trim()}
\`\`\`

## 7. Self-check before handing over

1. The researcher has tried the page and confirmed; you are handing over that same page.
2. index.html contains the \`<script type="application/json" id="sp-scheme">\` block with \`format\`, \`spScheme\`, \`survey.pages\`, and the preview shim right after it.
3. Every recorded answer has a declared question (a native type when the value fits, otherwise \`custom\`); names are unique; required questions have \`isRequired: true\`.
4. No media URLs in the JSON or the page; every image or clip participants judge comes from \`question.media\` / \`question.trials[i].media\` or from \`SPSite.getMedia(folder)\`.
5. Every answer goes through \`SPSite.answer(name, value)\` (with \`{ trial }\` for platform-drawn rounds, or \`{ key, shown }\` when the page draws media itself) in the shape of its kind, and the end calls \`SPSite.complete()\`.
6. Questions the platform cannot analyse are declared as \`custom\`, not squeezed into a native type.
7. No network calls, external scripts outside the allowed hosts, or credentials.
8. After a refresh the page continues where the participant stopped, not at the welcome screen: \`flow.start()\` with no argument (a page kept by hand reads \`ctx.answers\` and opens the first screen without an answer).
9. Every path ends: a participant who is screened out or declines ends with \`SPSite.complete({ screenedOut: true })\`, and a question only some participants see is not \`isRequired\`.
10. Every screen leads to the next one once it is answered: go through the page as a participant, button by button, from the first screen to \`SPSite.complete()\`. A task that repeats (one image after another) runs a fixed number of rounds and then goes on. The platform presses through the page the same way after the import and reports the screen it cannot get past.
11. One press, one answer: a button that records an answer or goes to the next screen is switched off (\`disabled\`) the moment it is pressed, and on again only when the platform refuses the answer. A participant who double-clicks must not record twice or jump over a screen.
12. \`SPSite.flow\` lists every screen once (a task that repeats as one entry with \`rounds\`; no thank-you screen, and any closing screen with \`end: true\`) and the page moves only with \`flow.start\`, \`flow.next\`, \`flow.to\`, \`flow.finish\` (an older page: \`SPSite.screens\` lists every screen and every screen drawn first calls \`SPSite.showing(id)\`).
`;
}

// Project zips may carry their stimulus images (uploaded to the media library on import).
const MAX_ZIP_BYTES = 200 * 1024 * 1024;
const MAX_IMAGE_NOTE_CHARS = 1200;
const MAX_UNZIPPED_BYTES = 300 * 1024 * 1024;

function sizeLimitText(bytes) {
  return bytes >= 1048576 ? `${Math.round(bytes / 1048576)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
const MANIFEST_NAME = 'sp-scheme.json';
const ASSET_MIME = { css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

function isZipBytes(bytes) {
  return bytes?.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function looksLikeHtml(text) {
  return /^\s*(<!doctype html|<html\b|<head\b|<body\b|<!--)/i.test(text) || (/<script\b/i.test(text) && !/^\s*[{[`]/.test(text));
}

function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function resolvePath(base, ref) {
  if (/^(https?:|data:|blob:|\/\/|#)/i.test(ref)) return null;
  const parts = (base + ref.split(/[?#]/)[0]).split('/');
  const out = [];
  parts.forEach((part) => {
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  });
  return out.join('/');
}

/** Inline local CSS, JS and small images that sit next to index.html in the zip. */
function inlineLocalAssets(html, entries, base) {
  const inlined = [];
  const read = (ref) => {
    const path = resolvePath(base, ref);
    const data = path != null ? entries[path] : null;
    if (data) inlined.push(path);
    return data;
  };
  let out = html.replace(/<link\b[^>]*rel=["']?stylesheet["']?[^>]*>/gi, (tag) => {
    const href = tag.match(/href=["']([^"']+)["']/i)?.[1];
    const data = href && read(href);
    return data ? `<style>${strFromU8(data)}</style>` : tag;
  });
  out = out.replace(/<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi, (tag, before, src, after) => {
    const data = read(src);
    return data ? `<script${`${before}${after}`.replace(/\s+$/, '')}>${strFromU8(data).replace(/<\/script/gi, '<\\/script')}</script>` : tag;
  });
  out = out.replace(/(<img\b[^>]*\bsrc=)["']([^"']+)["']/gi, (match, prefix, src) => {
    const ext = src.split(/[?#]/)[0].split('.').pop().toLowerCase();
    const data = ASSET_MIME[ext]?.startsWith('image/') ? read(src) : null;
    return data ? `${prefix}"data:${ASSET_MIME[ext]};base64,${toBase64(data)}"` : match;
  });
  return { html: out, inlined };
}

const DATA_FILE_RE = /\.(json|csv|tsv|txt|md|py)$/i;
const DATA_FILE_MAX = 60000;
const DATA_TOTAL_MAX = 150000;

/** Text files that came with the page (question lists, configs), for page conversion. */
function readDataFiles(entries, skip = []) {
  let total = 0;
  return Object.keys(entries)
    .filter((name) => DATA_FILE_RE.test(name) && !skip.includes(name) && !/(^|\/)(readme|license)[^/]*$/i.test(name))
    .sort((a, b) => a.length - b.length)
    .map((name) => {
      if (total >= DATA_TOTAL_MAX) return null;
      let text = strFromU8(entries[name]);
      const truncated = text.length > DATA_FILE_MAX;
      if (truncated) text = text.slice(0, DATA_FILE_MAX);
      total += text.length;
      return { name, text, truncated };
    })
    .filter(Boolean);
}

/** The folder every entry sits in, if the zip wraps its content in one. */
function commonTopFolder(names) {
  const first = names[0]?.split('/');
  if (!first || first.length < 2) return '';
  return names.every((name) => name.startsWith(`${first[0]}/`)) ? `${first[0]}/` : '';
}

/**
 * Media in the zip that the page does not embed: the study's stimuli. They are
 * uploaded to the project's media library on import; paths drop the zip's
 * wrapping folder ("images/IMG0279.jpg").
 */
function readMediaFiles(entries, inlined = []) {
  const names = Object.keys(entries);
  const top = commonTopFolder(names);
  return names
    .filter((name) => MEDIA_FILE_RE.test(name) && !inlined.includes(name) && !name.split('/').pop().startsWith('._'))
    .filter((name) => entries[name]?.length)
    .sort()
    .map((name) => ({ path: name.slice(top.length), bytes: entries[name], size: entries[name].length }));
}

function decodeBytes(raw, encoding) {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(raw);
  } catch {
    return null; // not that encoding, or this runtime does not know it
  }
}

/**
 * File names of a zip that does not say its names are UTF-8. Most tools write
 * UTF-8 anyway (macOS, Linux) and Chinese Windows writes GBK, while the unzip
 * library reads such names byte by byte, which turns "街道.jpg" into "è¡é.jpg".
 * @returns {Map<string, string>} name as the unzip library read it → real name
 */
function zipNameFixes(bytes) {
  const fixes = new Map();
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = bytes.length - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
    if (end < 0) return fixes;
    const count = view.getUint16(end + 10, true);
    let at = view.getUint32(end + 16, true);
    for (let i = 0; i < count && at + 46 <= bytes.length && view.getUint32(at, true) === 0x02014b50; i += 1) {
      const flags = view.getUint16(at + 8, true);
      const nameLength = view.getUint16(at + 28, true);
      const raw = bytes.subarray(at + 46, at + 46 + nameLength);
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
      if ((flags & 0x800) || !raw.some((b) => b > 127)) continue;
      const real = decodeBytes(raw, 'utf-8') || decodeBytes(raw, 'gbk');
      if (real) fixes.set(Array.from(raw, (b) => String.fromCharCode(b)).join(''), real);
    }
  } catch {
    /* an unusual zip: keep the names as read */
  }
  return fixes;
}

function withReadableNames(entries, bytes) {
  const fixes = zipNameFixes(bytes);
  if (!fixes.size) return entries;
  const out = {};
  Object.keys(entries).forEach((name) => {
    const real = fixes.get(name);
    out[real && !(real in entries) && !(real in out) ? real : name] = entries[name];
  });
  return out;
}

/**
 * Read an uploaded package: index.html on its own, a .zip holding it (plus
 * optional sp-scheme.json and local assets), or a bare sp-scheme.json.
 * @param {Uint8Array} bytes
 * @param {{ maxZipBytes?: number, maxUnzippedBytes?: number }} [limits] lower caps for
 *   callers with less memory (the Worker); the defaults suit the browser.
 * @returns {{ pkg: object|null, siteHtml: string|null, siteFile: string|null, files: string[], fromZip: boolean, manifestSource: string|null }}
 */
export function readSpSchemeUpload(bytes, { maxZipBytes = MAX_ZIP_BYTES, maxUnzippedBytes = MAX_UNZIPPED_BYTES } = {}) {
  if (!isZipBytes(bytes)) {
    const text = strFromU8(bytes);
    if (looksLikeHtml(text)) {
      const pkg = extractEmbeddedScheme(text);
      return { pkg, siteHtml: text, siteFile: 'index.html', files: [], fromZip: false, manifestSource: pkg ? 'embedded' : null };
    }
    return { pkg: parseSpSchemePackage(text), siteHtml: null, siteFile: null, files: [], fromZip: false, manifestSource: 'json' };
  }
  if (bytes.length > maxZipBytes) throw new Error(`The zip is larger than ${sizeLimitText(maxZipBytes)}. Upload large media to the Media Dataset first and leave it out of the zip.`);
  let total = 0;
  let entries;
  let tooLarge = null;
  try {
    entries = unzipSync(bytes, {
      filter: (file) => {
        if (file.name.endsWith('/') || /(^|\/)(__MACOSX|\.DS_Store)/.test(file.name)) return false;
        total += file.originalSize || 0;
        if (total > maxUnzippedBytes) {
          tooLarge = new Error(`The zip expands to more than ${sizeLimitText(maxUnzippedBytes)}.`);
          throw tooLarge;
        }
        return /\.(json|html?|md|txt|csv|tsv|py|css|js|svg)$/i.test(file.name) || MEDIA_FILE_RE.test(file.name);
      },
    });
  } catch (err) {
    throw err === tooLarge ? err : new Error('The zip could not be opened.');
  }
  entries = withReadableNames(entries, bytes);
  const names = Object.keys(entries);
  const shallowest = (list) => list.sort((a, b) => a.split('/').length - b.split('/').length)[0];
  const sitePath = shallowest(names.filter((name) => /^index\.html?$/i.test(name.split('/').pop())))
    || (() => {
      const pages = names.filter((name) => /\.html?$/i.test(name) && !/^preview\.html?$/i.test(name.split('/').pop()));
      return pages.length === 1 ? pages[0] : null;
    })();
  const manifestPath = shallowest(names.filter((name) => name.split('/').pop().toLowerCase() === MANIFEST_NAME));
  if (!sitePath && !manifestPath) throw new Error('The zip has neither index.html nor sp-scheme.json.');
  const root = (sitePath || manifestPath).replace(/[^/]*$/, '');
  let siteHtml = null;
  let inlined = [];
  if (sitePath) {
    ({ html: siteHtml, inlined } = inlineLocalAssets(strFromU8(entries[sitePath]), entries, sitePath.replace(/[^/]*$/, '')));
  }
  const embedded = siteHtml ? extractEmbeddedScheme(siteHtml) : null;
  const pkg = manifestPath ? parseSpSchemePackage(strFromU8(entries[manifestPath])) : embedded;
  if (manifestPath && embedded && !embedded.__invalid) {
    pkg.__embeddedNames = schemeQuestionNames(embedded);
  }
  return {
    pkg,
    siteHtml,
    siteFile: sitePath ? sitePath.slice(root.length) : null,
    files: names.filter((name) => name.startsWith(root)).map((name) => name.slice(root.length)),
    dataFiles: readDataFiles(entries, [sitePath, manifestPath]),
    mediaFiles: readMediaFiles(entries, inlined),
    fromZip: true,
    manifestSource: manifestPath ? 'json' : (embedded ? 'embedded' : null),
  };
}

/** The example page, ready to upload. */
export function buildExampleSite() {
  return EXAMPLE_SITE_HTML;
}

/** A ready-made example zip for researchers to try the upload flow. */
export function buildExampleZip() {
  return zipSync({ 'street-perception-example/index.html': strToU8(EXAMPLE_SITE_HTML) });
}

/** Accepts raw JSON or a model reply that wraps the JSON in a ```json fence. */
export function parseSpSchemePackage(text) {
  const raw = String(text || '').trim();
  if (!raw) throw new Error('The package is empty.');
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [raw, fenced?.[1]];
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  if (first >= 0 && last > first) candidates.push(raw.slice(first, last + 1));
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      return JSON.parse(candidate.trim());
    } catch {
      /* try the next candidate */
    }
  }
  throw new Error('The package is not valid JSON.');
}

function allQuestions(survey) {
  const out = [];
  const walk = (elements, path) => (elements || []).forEach((element, index) => {
    const elementPath = `${path}[${index}]`;
    if (!element || typeof element !== 'object') return;
    out.push({ element, path: elementPath });
    if (Array.isArray(element.elements)) walk(element.elements, `${elementPath}.elements`);
  });
  (survey?.pages || []).forEach((page, i) => walk(page?.elements, `survey.pages[${i}].elements`));
  return out;
}

function schemeQuestionNames(pkg) {
  return allQuestions(pkg?.survey || pkg).map(({ element }) => element.name).filter(Boolean).sort();
}

// Image questions whose answer names one of the platform's own image slots.
const PLATFORM_IMAGE_CHOICE_TYPES = new Set(['imagepicker', 'mediapicker', 'imageranking', 'mediaranking']);

const URL_RE = /^(https?:|data:|blob:)/i;
function mentionsUrl(value) {
  if (typeof value === 'string') return URL_RE.test(value.trim());
  if (Array.isArray(value)) return value.some(mentionsUrl);
  if (value && typeof value === 'object') {
    return ['url', 'imageUrl', 'imageLink', 'value', 'src'].some((key) => mentionsUrl(value[key]));
  }
  return false;
}

function issue(list, path, message) {
  list.push({ path, message });
}

const SCALE_ALIASES = {
  rating: [['rateMin', ['min', 'minValue', 'scaleMin']], ['rateMax', ['max', 'maxValue', 'scaleMax']]],
  sliders: [['scaleMin', ['min', 'rateMin', 'minValue']], ['scaleMax', ['max', 'rateMax', 'maxValue']], ['scaleStep', ['step', 'rateStep']]],
};

/**
 * Scale ends written under another name (a rating with "min": 1, "max": 7).
 * The platform reads only rateMin/rateMax (ratings) and scaleMin/scaleMax
 * (slider groups), so such a question would quietly fall back to 1–5 and
 * refuse the page's 6 and 7. The ends are moved to the platform's names here.
 * Changes the element in place; returns a note, or '' when nothing changed.
 */
export function normalizeScaleAliases(element) {
  if (!element || typeof element !== 'object') return '';
  const kind = answerKindOf(element);
  const pairs = SCALE_ALIASES[kind];
  if (!pairs) return '';
  const moved = [];
  pairs.forEach(([target, aliases]) => {
    const alias = aliases.find((name) => element[name] != null && element[name] !== '' && Number.isFinite(Number(element[name])));
    if (alias && (element[target] == null || element[target] === '')) {
      element[target] = Number(element[alias]);
      moved.push(`${alias} → ${target}`);
    }
    // The alias is dropped either way, so only one value says where the scale ends.
    aliases.forEach((name) => { if (name !== target && name in element && pairs.every(([t]) => t !== name)) delete element[name]; });
  });
  return moved.length ? `scale ends moved to the names the platform reads (${moved.join(', ')}); without this the scale would fall back to its default range.` : '';
}

/** Short stable id for an imported site, recorded with every response. */
export /** Short relative folder names of letters (any language, e.g. 公园), digits, _ - and /. */
function normalizeMediaFolders(list) {
  return [...new Set((Array.isArray(list) ? list : []).map((f) => String(f || '').trim().replace(/^\/+|\/+$/g, '')).filter((f) => f.length <= 120 && /^[\p{L}\p{N}_-]+(\/[\p{L}\p{N}_-]+)*$/u.test(f)))].slice(0, 50);
}

/** File names the page author says the page never shows: plain names, no paths, at most 200. */
export function normalizeUnusedMedia(list) {
  if (!Array.isArray(list)) return null;
  const names = list
    .map((item) => String(typeof item === 'string' ? item : '').trim().split(/[\\/]/).pop())
    .filter((name) => name && name.length <= 200);
  return [...new Set(names)].slice(0, 200);
}

const EXAMPLE_FILE_RE = /\.(?:jpe?g|png|webp|gif|avif|bmp|svg|mp4|webm|mov|mp3|wav|ogg|m4a)$/i;
export const MAX_EXAMPLE_FILES = 60;

/**
 * `exampleFiles` of a survey: file names the page's own rule accepts (plain
 * names with a media extension, no folders). The preview shows the platform's
 * sample pictures under these names while the study's library is empty.
 */
export function normalizeExampleFiles(list) {
  if (!Array.isArray(list)) return null;
  const names = list
    .map((item) => String(typeof item === 'string' ? item : '').trim().split(/[\\/]/).pop())
    .filter((name) => name && name.length <= 120 && EXAMPLE_FILE_RE.test(name));
  return [...new Set(names)].slice(0, MAX_EXAMPLE_FILES);
}

function siteId(html) {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < html.length; i += 1) {
    const c = html.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
  }
  return `site-${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`;
}

/**
 * Check a package against the platform contract without saving anything.
 * @param {object|null} pkg survey package (from sp-scheme.json or the page's embedded JSON)
 * @param {{ siteHtml?: string|null }} options the uploaded page, if any
 * @returns {{ ok, errors, warnings, survey, site, summary }}
 */
export function validateSpSchemePackage(pkg, { siteHtml = null, allowedHosts = [] } = {}) {
  const errors = [];
  const warnings = [];
  const empty = { ok: false, errors, warnings, survey: null, site: null, summary: null };

  if (pkg?.__invalid) {
    issue(errors, 'sp-scheme', `The <script id="sp-scheme"> block in index.html is not valid JSON${pkg.__line ? ` (around line ${pkg.__line} of the block)` : (pkg.__detail ? ` (${pkg.__detail})` : '')}: fix it so the platform can read the questions.`);
    return empty;
  }
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
    issue(errors, '', siteHtml
      ? 'index.html has no <script type="application/json" id="sp-scheme"> block describing the questions.'
      : 'The package must be a JSON object.');
    return empty;
  }
  if (pkg.format !== SP_SCHEME_FORMAT) {
    issue(warnings, 'format', `Expected "format": "${SP_SCHEME_FORMAT}".`);
  }
  if (pkg.spScheme && String(pkg.spScheme).split('.')[0] !== SP_SCHEME_VERSION.split('.')[0]) {
    issue(errors, 'spScheme', `This package was made with SP-Scheme ${pkg.spScheme}. Copy the current SP-Scheme (${SP_SCHEME_VERSION}) from the Builder and ask the model to rebuild the page with it.`);
  }
  if (Array.isArray(pkg.customInteractions) && pkg.customInteractions.length) {
    issue(errors, 'customInteractions', 'SP-Scheme no longer uses per-question custom interactions: build the whole survey as one index.html page and record answers with SPSite.answer.');
  }
  const secretPaths = findSecretFields(pkg);
  if (secretPaths.length) {
    issue(errors, secretPaths[0], `Remove credential fields: ${secretPaths.slice(0, 5).join(', ')}.`);
  }
  const survey = pkg.survey;
  if (!survey || typeof survey !== 'object' || !Array.isArray(survey.pages)) {
    issue(errors, 'survey.pages', 'survey.pages must be an array of pages.');
    return empty;
  }

  const working = JSON.parse(JSON.stringify(survey));
  const hasSite = Boolean(siteHtml && String(siteHtml).trim());
  allQuestions(working).forEach(({ element, path }) => {
    const label = element.name || path;
    const scaleFix = normalizeScaleAliases(element);
    if (scaleFix) issue(warnings, path, `${label}: ${scaleFix}`);
    if (element.skillHtml || element.sourceHtml) {
      issue(errors, `${path}.skillHtml`, `${label}: HTML belongs in index.html, not on a question.`);
    }
    if (element.type === 'skillquestion') {
      const sid = String(element.skillId || '');
      if (hasSite) {
        issue(errors, `${path}.type`, `${label}: your page draws the interface, so declare this question with a native type (for a two-image choice use imagepicker with imageCount 2) instead of skillquestion.`);
      } else if (sid.startsWith('custom:')) {
        issue(errors, `${path}.skillId`, `${label}: custom interactions are no longer supported; build the survey as index.html.`);
      } else if (sid.startsWith('preset_') && !getPresetSkill(sid)) {
        issue(errors, `${path}.skillId`, `${label}: unknown built-in task "${sid}".`);
      }
    } else if (hasSite && element.name && answerKindOf(element) === 'unsupported') {
      issue(errors, `${path}.type`, `${label}: type "${element.type}" cannot be answered from a page; pick a type from SP-Scheme section 3.`);
    }
    if ((element.type === 'imagepicker' || element.type === 'mediapicker') && Number(element.imageCount ?? 2) < 2) {
      issue(errors, `${path}.type`, `${label}: ${element.type} asks the participant to choose between images, but it shows only ${Number(element.imageCount) || 1}. To rate one image on a few labelled options, use imagerating with imageCount 1, rateMin/rateMax covering the options and rateLabels (one label per option).`);
    }
    if (questionHasTrait(element.type, 'stimulus') || element.type === 'skillquestion') {
      const manual = element.imageSelectionMode === 'huggingface_manual';
      const urlFields = ['choices', 'imageLinks', 'selectedImageUrls', 'annotationImageUrl']
        .filter((key) => mentionsUrl(element[key]));
      if (urlFields.length && !manual) {
        issue(errors, `${path}.${urlFields[0]}`, `${label}: media URLs are not allowed; the platform draws media from the project pool. Leave ${urlFields.join(', ')} empty.`);
      } else if (urlFields.length) {
        issue(warnings, `${path}.${urlFields[0]}`, `${label}: curated media URLs must already be in this project's media library; re-pick them in the Builder if unsure.`);
      } else if (settleUnpickedMedia(element)) {
        issue(warnings, path, `${label}: declared as hand-picked files, but no file is picked, so it would show no image. The platform now draws its images at random from the media library. To show particular files, read the folder in the page with SPSite.getMedia and pick them by name.`);
      } else if (manual) {
        issue(warnings, path, `${label}: curated media mode — check the picked files in the Builder after import.`);
      }
    }
  });

  const normalized = normalizeBuilderSurveyJson(postProcessAiConfig(working));
  const report = validateSurveyConfig(normalized);
  report.errors.forEach((item) => issue(errors, `survey.${String(item.path || '').replace(/^surveyConfig\.?/, '')}`, item.message));
  report.warnings.forEach((item) => issue(warnings, `survey.${String(item.path || '').replace(/^surveyConfig\.?/, '')}`, item.message));

  // A completion code is a study setting (completionCode.js), never part of a page: one a
  // package carries is left out, so a page written again cannot bring an old code back.
  if (survey.completionCode != null && String(survey.completionCode).trim() !== '') {
    issue(warnings, 'survey.completionCode', '"completionCode" in the survey JSON is not used. A fixed completion code is a setting of the study: set it with survey_set_completion_code, or in the study\'s Settings.');
  }
  delete normalized.completionCode;
  delete normalized.completionCodeOn;

  const questions = allQuestions(normalized);
  const names = questions.map(({ element }) => element.name).filter(Boolean);
  let site = null;
  if (hasSite) {
    const html = stripSitePreviewShim(siteHtml);
    const answerable = questions
      .filter(({ element }) => element.name && !['display', 'unsupported'].includes(answerKindOf(element)))
      .map(({ element }) => element.name);
    const hosts = normalizeAllowedHosts(allowedHosts);
    const checked = checkSiteHtml(html, answerable, { allowedHosts: hosts, raw: answerable.length === 0 });
    checked.errors.forEach((message) => issue(errors, 'index.html', message));
    checked.warnings.forEach((message) => issue(warnings, 'index.html', message));
    // A page that pairs or picks the images itself but declares the question as
    // a platform image choice: the platform would accept only image_0, image_1 …
    // and the participant's click is refused. Seen from AI-written pages. A page
    // that writes those values itself ('image_' + i, "image_0") is left alone.
    const pageDrawn = new Set(pageDrawnAnswerNames(html));
    if (pageDrawn.size && !/\b(?:image|media)_(?:\d|['"`$])/.test(html.replace(/<script\b[^>]*id=["']sp-scheme["'][^>]*>[\s\S]*?<\/script>/i, ''))) {
      questions.forEach(({ element, path }) => {
        if (!pageDrawn.has(element.name) || !PLATFORM_IMAGE_CHOICE_TYPES.has(element.type)) return;
        issue(errors, `${path}.type`, `${element.name}: the page picks the images for this question itself (it records with { key, shown }), but the question is declared as ${element.type}. For that type the platform draws its own images and accepts only the answers image_0, image_1 …, so the participant's answer would be refused. Declare it with "type": "custom" (the value is stored as the page records it), or show the platform's images from SPSite.getQuestion('${element.name}') and record with { trial }.`);
      });
    }
    // A page that records under a name no question declares: the platform
    // refuses that answer, and a page that waits for it stays on that screen
    // for every participant. Seen from AI-written pages (a group, a "shown" flag).
    const undeclared = answerable.length ? pageUndeclaredAnswerNames(html, names) : [];
    if (undeclared.length) {
      const list = undeclared.slice(0, 8).map((name) => `"${name}"`).join(', ');
      issue(errors, 'index.html', `index.html records answers under ${undeclared.length === 1 ? 'a name' : 'names'} that no question declares: ${list}. SPSite.answer refuses a name that is not in the sp-scheme block, so the participant would be stuck on that screen. For each one: if it is something to keep (for example the group the page assigned), declare it as a question in the sp-scheme block ("type": "custom" stores the value as the page records it); if it is only the page's own state (for example "intro shown"), keep it in a variable and remove the SPSite.answer call.`);
    }
    // SPSite.getMedia() with no folder name, on a page that names no folder anywhere: a page is handed the
    // folders it names, so this one is handed no file at all and runs without pictures or stops ("not
    // enough photos"). Seen from an AI-written page that took it for the whole library.
    const ownCode = stripSitePreviewShim(html);
    const namesAFolder = /SPSite\s*\.\s*(?:getMedia|draw)\s*\(\s*['"`][^'"`]/.test(ownCode)
      || normalizeMediaFolders(survey.mediaFolders).length > 0
      || questions.some(({ element }) => Array.isArray(element.mediaFolders) && element.mediaFolders.length > 0);
    if (/SPSite\s*\.\s*getMedia\s*\(\s*\)/.test(ownCode) && !namesAFolder) {
      issue(errors, 'index.html', 'index.html calls SPSite.getMedia() with no folder name, and no folder is declared: the page would be handed no files. Name the folder in both places: "mediaFolders": ["images"] at the survey level of the sp-scheme block, and SPSite.getMedia(\'images\') in the page (a list of { url, name, type }).');
    }
    if (pkg.__embeddedNames && pkg.__embeddedNames.join(',') !== [...names].sort().join(',')) {
      issue(warnings, 'index.html', 'The questions embedded in index.html differ from sp-scheme.json; sp-scheme.json is used.');
    }
    const mediaFolders = normalizeMediaFolders(survey.mediaFolders);
    site = { html, bytes: utf8Bytes(html), id: siteId(html), allowedHosts: hosts, externalHosts: externalHostsIn(html), mediaFolders, completeOn: typeof survey.completeOn === 'string' ? survey.completeOn.slice(0, 200) : null, imageNote: typeof survey.imageNote === 'string' ? survey.imageNote.trim().slice(0, MAX_IMAGE_NOTE_CHARS) : '', unusedMedia: normalizeUnusedMedia(survey.unusedMedia), exampleFiles: /SPSite\s*\.\s*getMedia\s*\(/.test(html) ? normalizeExampleFiles(survey.exampleFiles) : [] };
  } else {
    issue(warnings, 'index.html', 'No index.html in the upload, so participants will see the platform\'s standard question style. Upload the page the model built to use its interface.');
  }

  const types = {};
  questions.forEach(({ element }) => { types[element.type] = (types[element.type] || 0) + 1; });
  const match = siteMatchLevel({ pages: normalized.pages });
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    survey: normalized,
    site,
    summary: {
      title: normalized.title || '',
      pageCount: normalized.pages.length,
      questionCount: questions.length,
      hasSite: Boolean(site),
      siteBytes: site?.bytes || 0,
      types,
      // full: every question a platform type; partial / custom: some or all
      // recorded as is; none: nothing declared, the page's requests are kept raw.
      match: match.level,
      nativeCount: match.native,
      customCount: match.custom,
    },
  };
}

/**
 * Return the survey config to load into the Builder. Call only with a
 * validated report. The site (if any) is stored on the config as `spSite`.
 * @param {object} report validateSpSchemePackage result with ok=true
 * @param {{ baseConfig?: object }} deps
 */
export function applySpSchemePackage(report, { baseConfig = {} } = {}) {
  if (!report?.ok) throw new Error('Fix the package errors before importing.');
  const survey = JSON.parse(JSON.stringify(report.survey));
  const importedAt = new Date().toISOString();
  // Keep project-level settings the package does not describe (theme, logo, runtime context).
  const next = {
    ...baseConfig,
    ...survey,
    theme: survey.theme || baseConfig.theme,
    spScheme: { version: SP_SCHEME_VERSION, importedAt },
  };
  // The study's completion code is its own setting: a page never changes it.
  if (cleanCode(baseConfig?.completionCode)) next.completionCode = cleanCode(baseConfig.completionCode);
  else delete next.completionCode;
  if (baseConfig?.completionCodeOn === true) next.completionCodeOn = true;
  else delete next.completionCodeOn;
  // Site-level settings live on spSite, not on the survey.
  delete next.mediaFolders;
  delete next.completeOn;
  delete next.imageNote;
  delete next.unusedMedia;
  delete next.exampleFiles;
  // Images the platform draws for a question are drawn in balance across participants (Peter 2026-12-23:
  // no uneven random draws), unless the page says otherwise ("pairingMode": "random").
  (next.pages || []).forEach((page) => (page?.elements || []).forEach((element) => {
    if (!element || element.pairingMode != null || element.imageSelectionMode === 'huggingface_manual') return;
    if (questionHasTrait(element.type, 'stimulus')) element.pairingMode = 'balanced';
  }));
  if (report.site) {
    next.spSite = { html: report.site.html, id: report.site.id, version: SP_SITE_VERSION, importedAt };
    // Domains the researcher allowed this page to reach; recorded with the survey.
    if (report.site.allowedHosts?.length) next.spSite.allowedHosts = [...report.site.allowedHosts];
    // Folders the page draws from itself (SPSite.getMedia) and, with no questions
    // declared, which of its requests means it is finished.
    if (report.site.mediaFolders?.length) next.spSite.mediaFolders = [...report.site.mediaFolders];
    if (report.site.completeOn) next.spSite.completeOn = report.site.completeOn;
    // The page author's plain words on how participants get their images (shown to the researcher to confirm).
    if (report.site.imageNote) next.spSite.imageNote = report.site.imageNote;
    // Library files the page author says the page never shows (shown as a warning while they are in the library).
    if (report.site.unusedMedia?.length) next.spSite.unusedMedia = [...report.site.unusedMedia];
    // File names the page's rule accepts: the preview's sample pictures carry them while the library is empty.
    if (report.site.exampleFiles?.length) next.spSite.exampleFiles = [...report.site.exampleFiles];
  } else {
    delete next.spSite;
  }
  return next;
}

export const SP_SCHEME_EXAMPLE_PACKAGE = EXAMPLE_PACKAGE;

/** Sections 1-4 of SP-Scheme (rules, types, SPSite API): the reference for page conversion. */
export function buildConvertReference() {
  // Only the question types, answer shapes and the SPSite API: the rest of
  // SP-Scheme is about designing a page from scratch, which conversion does not do.
  const text = buildSpSchemeText();
  const from = text.indexOf('## 3.');
  const cut = text.indexOf('## 5.');
  return from >= 0 && cut > from ? text.slice(from, cut).trim() : text;
}
