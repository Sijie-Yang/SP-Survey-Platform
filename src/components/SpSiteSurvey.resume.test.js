import React from 'react';
import { render } from '@testing-library/react';
import { Model, Serializer } from 'survey-core';
import SpSiteSurvey, { SP_SITE_STATE_KEY, SP_SITE_STATE_TEXT_KEY, applyPageText, pageTextForResume } from './SpSiteSurvey';
import { applySiteAnswer, buildSiteQuestions } from '../lib/spSite';
import { clearTrialsAnswerStore, collectSurveyDataWithTrials, rehydrateTrialsAnswerStoreFromSurvey } from '../lib/trialNavigation';

// As in the app (SurveyCustomComponents): the rounds kept beside a question are a registered
// SurveyJS property, so `delete question.spTrialsAnswer` leaves them where they are.
if (!Serializer.findProperty('question', 'spTrialsAnswer')) {
  Serializer.addProperty('question', { name: 'spTrialsAnswer', default: null, category: 'general', visible: false, isSerializable: false });
}

const frameProps = {};
jest.mock('./SpSiteFrame', () => ({ __esModule: true, default: (props) => { Object.assign(frameProps, props); return <div data-testid="sp-site-frame" />; } }));

const json = {
  pages: [{ name: 'p', elements: [
    { type: 'rating', name: 'nervous', rateMin: 1, rateMax: 5 },
    { type: 'boolean', name: 'turn_back' },
    { type: 'checkbox', name: 'noticed', choices: ['trees', 'cars', 'lights'] },
    { type: 'text', name: 'detour', inputType: 'number' },
  ] }],
  spSite: { html: '<html><body>page</body></html>' },
};
const record = (value, key) => ({ value, shown_images: [`${key}.jpg`], shown_media_ids: [`${key}.jpg`], key });

/** What the participant page does after "continue" on a refreshed page. */
function resumed(draft) {
  clearTrialsAnswerStore();
  const model = new Model(json);
  model.data = JSON.parse(JSON.stringify(draft));
  rehydrateTrialsAnswerStoreFromSurvey(model);
  render(<SpSiteSurvey model={model} surveyJson={json} language="zh" />);
  const questions = buildSiteQuestions(json, { language: 'zh' });
  const answers = JSON.parse(JSON.stringify(frameProps.initialAnswers));
  // The frame's part: validate, merge with what is there, hand the merged answer on.
  const answer = (name, value, options) => {
    const result = applySiteAnswer(questions.find((q) => q.name === name), answers[name], value, options);
    expect(result.ok).toBe(true);
    if (result.stored == null) delete answers[name]; else answers[name] = result.stored;
    frameProps.onAnswer(name, result.stored, { trial: options?.trial });
  };
  return { model, answer };
}
const ownFunctions = (v, path = '', out = []) => {
  if (Array.isArray(v)) { Object.keys(v).forEach((k) => { if (typeof v[k] === 'function') out.push(`${path}.${k}`); }); v.forEach((x, i) => ownFunctions(x, `${path}[${i}]`, out)); }
  else if (v && typeof v === 'object') Object.keys(v).forEach((k) => ownFunctions(v[k], `${path}.${k}`, out));
  return out;
};

test('answers recorded per image after "continue" are all there at submit', () => {
  const draft = { nervous: { trials: [record(1, 'step01'), record(2, 'step02'), record(2, 'step03')] }, turn_back: { trials: [record(false, 'step01'), record(false, 'step02'), record(false, 'step03')] } };
  const { model, answer } = resumed(draft);
  // The page starts its route again and goes on to step 8.
  for (let k = 1; k <= 8; k += 1) {
    answer('nervous', Math.min(5, k), { key: `step0${k}`, shown: [`step0${k}.jpg`] });
    answer('turn_back', k === 8, { key: `step0${k}`, shown: [`step0${k}.jpg`] });
  }
  const data = collectSurveyDataWithTrials(model);
  expect(data.nervous.trials.map((t) => t.value)).toEqual([1, 2, 3, 4, 5, 5, 5, 5]);
  expect(data.nervous.trials.map((t) => t.key)).toEqual(['step01', 'step02', 'step03', 'step04', 'step05', 'step06', 'step07', 'step08']);
  expect(data.turn_back.trials).toHaveLength(8);
  expect(data.turn_back.trials[7].value).toBe(true);
});

test('a record the page takes back after "continue" stays gone', () => {
  const { model, answer } = resumed({ nervous: { trials: [record(1, 'step01'), record(2, 'step02')] } });
  answer('nervous', null, { key: 'step02' });
  answer('nervous', null, { key: 'step01' });
  expect(collectSurveyDataWithTrials(model).nervous).toBeUndefined();
});

test('a single saved record keeps its image and key after "continue"', () => {
  const { model, answer } = resumed({ detour: { trials: [record(10, 'g1w1_01')] }, nervous: { trials: [record(4, 'step01')] } });
  expect(frameProps.initialAnswers.detour).toEqual({ trials: [record(10, 'g1w1_01')] });
  // Untouched: still a record at submit.
  expect(collectSurveyDataWithTrials(model).detour.trials[0]).toEqual(expect.objectContaining({ value: 10, key: 'g1w1_01', shown_media_ids: ['g1w1_01.jpg'] }));
  // A second record joins the first instead of replacing it.
  answer('nervous', 5, { key: 'step02', shown: ['step02.jpg'] });
  expect(collectSurveyDataWithTrials(model).nervous.trials.map((t) => [t.key, t.value])).toEqual([['step01', 4], ['step02', 5]]);
});

test('restored multi-select records reach the frame as plain data', () => {
  const draft = { noticed: { trials: [record(['trees'], 'a'), record(['cars', 'lights'], 'b')] } };
  const { model, answer } = resumed(draft);
  expect(ownFunctions(frameProps.initialAnswers)).toEqual([]);
  expect(frameProps.initialAnswers.noticed.trials.map((t) => t.value)).toEqual([['trees'], ['cars', 'lights']]);
  answer('noticed', ['lights'], { key: 'c', shown: ['c.jpg'] });
  expect(collectSurveyDataWithTrials(model).noticed.trials.map((t) => t.value)).toEqual([['trees'], ['cars', 'lights'], ['lights']]);
});

test('a refused submit is said by the platform itself, and the notice goes when the participant answers again', () => {
  const { act, screen } = require('@testing-library/react');
  clearTrialsAnswerStore();
  const withRequired = { ...json, pages: [{ name: 'p', elements: [{ type: 'boolean', name: 'turn_back', title: '走到这里你会掉头回去吗？', isRequired: true }] }] };
  render(<SpSiteSurvey model={new Model(withRequired)} surveyJson={withRequired} language="zh" />);
  expect(screen.queryByTestId('sp-site-refused')).toBeNull();
  act(() => frameProps.onRefused(['turn_back']));
  expect(screen.getByTestId('sp-site-refused').textContent).toContain('还没有提交成功');
  expect(screen.getByTestId('sp-site-refused').textContent).toContain('走到这里你会掉头回去吗？');
  act(() => frameProps.onAnswer('turn_back', true, {}));
  expect(screen.queryByTestId('sp-site-refused')).toBeNull();
});

// ---- Stress test, round 4: the page's own storage after a refresh ---------------

test('what the page saves in its storage is kept as text beside the parsed copy', () => {
  const { model } = resumed({});
  frameProps.onState('localStorage', 'draw', '["s3.jpg","s7.jpg"]');
  frameProps.onState('localStorage', 'group', 'B');
  frameProps.onState('sessionStorage', 'step', '4');
  frameProps.onState('sp-media', 'x', '1');
  expect(model.getValue(SP_SITE_STATE_KEY)).toMatchObject({ draw: ['s3.jpg', 's7.jpg'], group: 'B', 'sessionStorage:step': 4 });
  expect(model.getValue(SP_SITE_STATE_TEXT_KEY)).toEqual({ localStorage: { draw: '["s3.jpg","s7.jpg"]', group: 'B' }, sessionStorage: { step: '4' } });
  frameProps.onState('localStorage', 'group', null);
  expect(model.getValue(SP_SITE_STATE_TEXT_KEY).localStorage).toEqual({ draw: '["s3.jpg","s7.jpg"]' });
});

test('after "continue" the page is started with the storage it had', () => {
  const text = { localStorage: { draw: '["s3.jpg","s7.jpg"]', group: 'B' }, sessionStorage: { step: '4' } };
  resumed({ nervous: { trials: [record(1, 'step01')] }, [SP_SITE_STATE_TEXT_KEY]: text });
  expect(frameProps.initialState).toEqual(text);
  // A fresh start has nothing to give back.
  resumed({});
  expect(frameProps.initialState).toBeNull();
});

test('only text is given back; a value too large to keep is left out', () => {
  expect(pageTextForResume({ localStorage: { a: '1', b: 2, c: null }, other: { x: 'y' } })).toEqual({ localStorage: { a: '1' } });
  expect(pageTextForResume(null)).toBeNull();
  expect(pageTextForResume({ localStorage: {} })).toBeNull();
  expect(applyPageText({ localStorage: { a: '1' } }, 'localStorage', 'a', 'x'.repeat(200001))).toEqual({ localStorage: {} });
  expect(applyPageText(undefined, 'sp-media', 'a', '1')).toBeUndefined();
});
