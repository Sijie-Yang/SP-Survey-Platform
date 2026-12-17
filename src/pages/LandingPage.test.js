/* eslint-disable import/first -- Jest mock must be declared before the router import. */
jest.mock('react-router-dom', () => {
  global.TextEncoder = require('util').TextEncoder;
  global.Request = require('node-fetch').Request;
  return jest.requireActual('react-router');
}, { virtual: true });

import { homeSchemeExamples, isSpSchemeTemplate } from './LandingPage';

test('SP-Scheme examples are recognised by name or id', () => {
  expect(isSpSchemeTemplate({ name: 'SP-Scheme: Street safety' })).toBe(true);
  expect(isSpSchemeTemplate({ name: 'SP Scheme demo' })).toBe(true);
  expect(isSpSchemeTemplate({ name: 'Street walkability', id: 'sp-scheme-walk' })).toBe(true);
  expect(isSpSchemeTemplate({ name: 'spscheme greenery' })).toBe(true);
  expect(isSpSchemeTemplate({ name: 'Place Pulse 2.0', id: '2016-dubey-place' })).toBe(false);
  expect(isSpSchemeTemplate({ name: 'SP-Survey thermal comfort' })).toBe(false);
  expect(isSpSchemeTemplate({ name: 'Thermal Comfort in Sight', tags: ['official', 'SP-Scheme'] })).toBe(true);
  expect(isSpSchemeTemplate({ name: 'Thermal Comfort in Sight', tags: ['official', 'source:paper'] })).toBe(false);
  expect(isSpSchemeTemplate(null)).toBe(false);
});

test('the homepage shows the featured SP-Scheme examples, else the newest three', () => {
  const t = (id) => ({ id, name: `${id} (SP-Scheme)` });
  const list = [t('2026-admin-spschemeheat'), t('2026-peng-city'), t('2026-admin-spschemeperception'), t('2024-liang-building'), t('2026-admin-spschemenight'), t('2025-yang-thermal'), t('2023-han-residential')];
  expect(homeSchemeExamples(list).map((x) => x.id)).toEqual(['2025-yang-thermal', '2026-peng-city', '2024-liang-building']);
  expect(homeSchemeExamples([t('a'), t('b'), t('c'), t('d')]).map((x) => x.id)).toEqual(['a', 'b', 'c']);
});
