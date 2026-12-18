import assert from 'node:assert/strict';
import test from 'node:test';
import { postProcessAiConfig, validateSurveyConfig } from '../../designProtocol.mjs';

test('worker protocol repairs structured annotation labels before persistence', () => {
  const output = postProcessAiConfig({
    pages: [{
      name: 'p1',
      elements: [{
        type: 'imageannotation',
        name: 'hazards',
        annotationLabels: [{ text: '危险点', value: 'danger' }, '遮挡'],
      }],
    }],
  });
  assert.deepEqual(output.pages[0].elements[0].annotationLabels, ['危险点', '遮挡']);
  assert.equal(validateSurveyConfig(output).valid, true);
});

test('worker validation rejects unprocessed structured annotation labels', () => {
  const report = validateSurveyConfig({
    pages: [{
      name: 'p1',
      elements: [{
        type: 'imageannotation',
        name: 'hazards',
        annotationLabels: [{ text: '危险点', value: 'danger' }],
      }],
    }],
  });
  assert.equal(report.valid, false);
  assert.ok(report.errors.some((error) => error.path.endsWith('annotationLabels[0]')));
});

test('the same question about several images: copies and many images above one answer are warned about, rounds are not', () => {
  const rating = (name, extra = {}) => ({ type: 'imagerating', name, title: `Photo ${name.slice(-2)}: how safe does this street feel?`, imageCount: 1, rateMin: 1, rateMax: 7, ...extra });
  const codes = (elements) => validateSurveyConfig({ title: 't', pages: [{ name: 'ratings', elements }] }, { mode: 'compat' })
    .warnings.map((item) => item.code).filter((code) => /^ROUNDS_/.test(String(code)));
  // As DeepSeek V4.1 Flash wrote "rate each of 10 street photos" on production (2026-12-18), then its own "fix".
  assert.deepEqual(codes(Array.from({ length: 10 }, (_, i) => rating(`safety_rating_${String(i + 1).padStart(2, '0')}`))), ['ROUNDS_COPIES']);
  assert.deepEqual(codes([rating('safety_rating', { imageCount: 10 })]), ['ROUNDS_ONE_ANSWER']);
  assert.deepEqual(codes([rating('safety_rating', { trialCount: 10 })]), []);
  // Still a survey that can be saved: these are warnings.
  assert.equal(validateSurveyConfig({ title: 't', pages: [{ name: 'p', elements: [rating('r', { imageCount: 10 })] }] }).valid, true);
});
