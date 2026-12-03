import { papersListCsv, templatesListCsv } from './libraryListCsv';

test('papers CSV has one row per paper with tag labels in the page language', () => {
  const papers = [{
    title: 'Green streets', authors: ['Ito K.', 'Biljecki F.'], year: 2024, venue: 'Landscape and Urban Planning', doi: '10.1/x',
    template_id: 'ito-green',
    analysis_meta: { facets: { reviewed_at: '2026-11-28', survey: 'yes', sample_n: 120, country: ['Singapore'], scene: [], concept: [] } },
  }];
  const zh = papersListCsv(papers, { zh: true, origin: 'https://sp-survey.org' });
  const lines = zh.replace(/^﻿/, '').split('\n');
  expect(lines).toHaveLength(2);
  expect(lines[0]).toContain('标题');
  expect(lines[1]).toContain('Green streets');
  expect(lines[1]).toContain('Ito K.; Biljecki F.');
  expect(lines[1]).toContain('新加坡');
  expect(lines[1]).toContain('https://sp-survey.org/templates?preview=ito-green');
  expect(papersListCsv(papers).split('\n')[1]).toContain('Singapore');
});

test('templates CSV lists every template with its tags and preview link', () => {
  const csv = templatesListCsv([
    { id: 'a', name: 'A', tags: ['scene:street', 'country:Japan'], paper: { title: 'P', authors: ['X Y'], year: 2020, venue: 'J' } },
    { id: 'b', name: 'B', author: 'Z', year: 2021, tags: [] },
  ], { origin: 'https://sp-survey.org' });
  const lines = csv.replace(/^﻿/, '').split('\n');
  expect(lines).toHaveLength(3);
  expect(lines[1]).toContain('Japan');
  expect(lines[1]).toContain('https://sp-survey.org/templates?preview=a');
  expect(lines[2]).toContain('Z');
});
