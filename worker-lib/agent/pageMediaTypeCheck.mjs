/**
 * A question whose type gets no pictures from the platform ("custom", "rating", …) declared with
 * "imageCount", while the page reads the pictures of that question (SPSite.getQuestion(name).trials[i].media).
 *
 * The platform draws pictures only for its image and media types (PICTURE_TYPES), so such a
 * question has no `.media` and the page stops with "Cannot read properties of undefined (reading 'url')"
 * on that screen: no participant gets past it (self test 2026-12-29: qwen3.8-flash steps-zh declared
 * the "click a place on the picture" step as custom + imageCount 1 + trialCount 4; the import check
 * and the page writer passed it, the real participant link stopped after the second screen).
 * Read from the page's own scripts, nothing is run.
 */
import { extractEmbeddedScheme, flatElements } from '../../src/lib/spSiteCore.js';
import { inlineScripts } from './pageScriptSyntax.mjs';

// The types the platform draws pictures for: the same list as RANDOM_MEDIA_TYPES in
// src/lib/surveyMediaInjection.js (not importable here: that file imports without file endings).
const PICTURE_TYPES = new Set([
  'imagepicker', 'imageranking', 'imagerating', 'imageboolean', 'imagecheckbox', 'image', 'imagematrix',
  'mediadisplay', 'mediarating', 'mediaboolean', 'mediacheckbox', 'mediaranking', 'mediapicker',
  'mediamatrix', 'mediaslidergroup', 'mediapointallocation',
  'imageannotation',
  'imageslidergroup', 'imagepointallocation',
]);

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Names of questions with "imageCount" but no platform pictures, whose pictures the page reads: ['attention_point']. */
export function picturelessMediaReads(html) {
  const scheme = extractEmbeddedScheme(html);
  if (!scheme || scheme.__invalid) return [];
  const suspects = [];
  flatElements(scheme.survey?.pages || scheme.pages || []).forEach(({ element }) => {
    if (!element?.name || !(Number(element.imageCount) > 0)) return;
    if (PICTURE_TYPES.has(element.type) || (element.type === 'skillquestion' && element.randomImageSelection)) return;
    suspects.push(element.name);
  });
  if (!suspects.length) return [];
  const code = inlineScripts(html).map((script) => String(script.code || '')).filter((text) => !/version:\s*'preview'/.test(text)).join('\n');
  return suspects.filter((name) => {
    const get = (n) => `getQuestion\\(\\s*(['"\`])${escape(name)}\\${n}\\s*\\)`;
    if (new RegExp(`${get(1)}\\s*\\.\\s*(?:trials|media)\\b`).test(code)) return true;
    // var q = SPSite.getQuestion('name'); … q.trials[round].media
    const held = new RegExp(`\\b([A-Za-z_$][\\w$]*)\\s*=\\s*(?:window\\.)?SPSite\\s*\\.\\s*${get(2)}`, 'g');
    let match;
    while ((match = held.exec(code))) {
      if (new RegExp(`\\b${escape(match[1])}\\s*\\.\\s*(?:trials|media)\\b`).test(code)) return true;
    }
    return false;
  });
}

/** The same as problems for the page writer's repair round: [{ path, message }]. */
export function mediaTypeProblems(html) {
  const scheme = extractEmbeddedScheme(html);
  const types = {};
  if (scheme && !scheme.__invalid) flatElements(scheme.survey?.pages || scheme.pages || []).forEach(({ element }) => { if (element?.name) types[element.name] = element.type; });
  return picturelessMediaReads(html).map((name) => ({
    path: 'index.html',
    message: `"${name}" is declared as "${types[name]}" with "imageCount", but the platform draws pictures only for its image types, so SPSite.getQuestion("${name}").trials[i].media (and .media) is empty and the page stops with an error on that screen: no participant can go on. Declare "${name}" with the image type that fits (clicking a place on the picture: "imageannotation"; a scale about the picture: "imagerating"; a choice between pictures: "imagepicker"; several sliders: "imageslidergroup"), keeping imageCount and trialCount; or drop "imageCount" and take the files yourself with SPSite.getMedia(folder) and SPSite.draw, recording { trial: i, shown: [file.name] }.`,
  }));
}
