import test from 'node:test';
import assert from 'node:assert/strict';
import { shareTargetFromUrl, plainText, buildShareCard, applyShareCard, lookupProjectRow, handleShareCard } from './shareCard.mjs';

const env = { R2_PUBLIC_URL: 'https://media.sp-survey.org' };
const SHELL = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="description" content="Build, share"><meta property="og:type" content="website"><meta property="og:title" content="SP-Survey · Streetscape Perception Survey"><meta property="og:image" content="https://sp-survey.org/og-cover.jpg"><meta property="og:image:width" content="1200"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="SP-Survey"><title>SP-Survey</title></head><body><div id="root"></div></body></html>';

test('participant link targets', () => {
  assert.deepEqual(shareTargetFromUrl('https://sp-survey.org/s/cool-corner-15'),
    { kind: 'slug', value: 'cool-corner-15', canonical: 'https://sp-survey.org/s/cool-corner-15' });
  assert.equal(shareTargetFromUrl('https://sp-survey.org/survey?project=proj_1_abc').value, 'proj_1_abc');
  assert.equal(shareTargetFromUrl('https://sp-survey.org/s/Bad_Slug!'), null);
  assert.equal(shareTargetFromUrl('https://sp-survey.org/survey'), null);
  assert.equal(shareTargetFromUrl('https://sp-survey.org/templates'), null);
});

test('localized titles and html in text', () => {
  assert.equal(plainText({ default: 'Street', zh: '街道' }), 'Street');
  assert.equal(plainText('<b>Hi</b>&nbsp; there'), 'Hi there');
  assert.equal(plainText(null), '');
});

test('card uses survey title, intro and first library image', () => {
  const card = buildShareCard({
    name: '街角的15分钟避暑所', config_title: '街角的15分钟避暑所',
    config_description: '想象一个炎热的夏日。', first_image: { key: 'u/p/images/a.jpg', url: 'https://media.sp-survey.org/u/p/images/a.jpg' },
  }, env, 'https://sp-survey.org');
  assert.equal(card.title, '街角的15分钟避暑所');
  assert.equal(card.description, '想象一个炎热的夏日。');
  assert.equal(card.image, 'https://media.sp-survey.org/u/p/images/a.jpg');
  assert.equal(card.imageIsCover, false);
});

test('card falls back to project name, a plain sentence and the platform cover', () => {
  const card = buildShareCard({ name: 'Park study', first_image: null }, env, 'https://sp-survey.org');
  assert.equal(card.title, 'Park study');
  assert.match(card.description, /SP-Survey/);
  assert.equal(card.image, 'https://sp-survey.org/og-cover.jpg');
  const keyOnly = buildShareCard({ name: 'x', first_image: 'u/p/b.jpg' }, env, 'https://sp-survey.org');
  assert.equal(keyOnly.image, 'https://media.sp-survey.org/u/p/b.jpg');
  const long = buildShareCard({ name: 'x', config_description: 'a'.repeat(500) }, env, 'https://sp-survey.org');
  assert.ok(Array.from(long.description).length <= 200);
});

test('head tags are replaced, not duplicated, and escaped', () => {
  const html = applyShareCard(SHELL, { title: 'A "quoted" <survey>', description: 'Intro', image: 'https://m/x.jpg', imageIsCover: false }, 'https://sp-survey.org/s/a');
  assert.equal((html.match(/og:title/g) || []).length, 1);
  assert.equal((html.match(/<title>/g) || []).length, 1);
  assert.ok(html.includes('<title>A &quot;quoted&quot; &lt;survey&gt;</title>'));
  assert.ok(html.includes('<meta property="og:image" content="https://m/x.jpg">'));
  assert.ok(!html.includes('og-cover.jpg'));
  assert.ok(!html.includes('og:image:width'));
  assert.ok(html.includes('<meta property="og:site_name" content="SP-Survey">'));
  assert.ok(html.includes('<div id="root"></div>'));
});

test('lookup reads the published version for release-managed projects', async () => {
  let seen = null;
  const fake = async (_env, opts) => { seen = opts; return [{
    name: 'N', description: '', release_managed: true,
    pub_title: 'Published', draft_title: 'Draft', pub_image: { url: 'https://m/p.jpg' }, draft_image: { url: 'https://m/d.jpg' },
  }]; };
  const row = await lookupProjectRow({}, { kind: 'slug', value: 'cool-corner-15' }, fake);
  assert.equal(row.config_title, 'Published');
  assert.equal(row.first_image.url, 'https://m/p.jpg');
  assert.match(seen.query, /^\?select=.*&public_slug=eq\.cool-corner-15/);
  assert.equal(seen.path, '/rest/v1/projects');
  assert.ok(!/survey_config_published,|html/.test(seen.query));
  assert.equal(seen.serviceRole, true);
});

const assetsServing = (body) => ({ fetch: async () => new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }) });

test('handler writes the survey card into the app shell', async () => {
  const rest = async () => [{ name: 'Cool', release_managed: false, draft_title: '街角', draft_description: '介绍', draft_image: { url: 'https://media.sp-survey.org/x.jpg' } }];
  const res = await handleShareCard(new Request('https://sp-survey.org/s/cool-corner-15'), env, null, { supabaseRest: rest, assets: assetsServing(SHELL) });
  const html = await res.text();
  assert.ok(html.includes('<meta property="og:title" content="街角">'));
  assert.ok(html.includes('<meta property="og:url" content="https://sp-survey.org/s/cool-corner-15">'));
});

test('handler leaves other pages alone and serves the plain shell when lookup fails', async () => {
  const rest = async () => { throw new Error('db down'); };
  assert.equal(await handleShareCard(new Request('https://sp-survey.org/templates'), env, null, { supabaseRest: rest, assets: assetsServing(SHELL) }), null);
  const res = await handleShareCard(new Request('https://sp-survey.org/s/cool-corner-15'), env, null, { supabaseRest: rest, assets: assetsServing(SHELL) });
  assert.equal(await res.text(), SHELL);
  const none = await handleShareCard(new Request('https://sp-survey.org/s/missing-one'), env, null, { supabaseRest: async () => [], assets: assetsServing(SHELL) });
  assert.equal(await none.text(), SHELL);
});

test('template try links and shared papers are targets too', () => {
  assert.deepEqual(shareTargetFromUrl('https://sp-survey.org/templates/2023-gao-inforest'),
    { kind: 'template', value: '2023-gao-inforest', canonical: 'https://sp-survey.org/templates/2023-gao-inforest' });
  assert.equal(shareTargetFromUrl('https://sp-survey.org/templates/a/b'), null);
  assert.equal(shareTargetFromUrl('https://sp-survey.org/papers?paper=C519004C-e326-42ee-a995-5ea9873e47d4').value, 'c519004c-e326-42ee-a995-5ea9873e47d4');
  assert.equal(shareTargetFromUrl('https://sp-survey.org/papers?paper=nope'), null);
  assert.equal(shareTargetFromUrl('https://sp-survey.org/papers'), null);
});

test('template card: paper title, template description, cover (thumbnail, else first image)', async () => {
  const rest = async (_env, opts) => (opts.path === '/rest/v1/templates'
    ? [{ id: 't', name: 'Template name', description: 'What it does.', thumbnail_url: null, first_image: { type: 'image', url: 'https://media.sp-survey.org/templates/t/a.jpg' } }]
    : [{ title: 'The paper title' }]);
  const res = await handleShareCard(new Request('https://sp-survey.org/templates/t'), env, null, { supabaseRest: rest, assets: assetsServing(SHELL) });
  const html = await res.text();
  assert.ok(html.includes('<meta property="og:title" content="The paper title">'));
  assert.ok(html.includes('<meta property="og:description" content="What it does.">'));
  assert.ok(html.includes('<meta property="og:image" content="https://media.sp-survey.org/templates/t/a.jpg">'));
  assert.ok(html.includes('<meta property="og:url" content="https://sp-survey.org/templates/t">'));
});

test('paper card: title, authors · year · journal, its template cover', async () => {
  const rest = async (_env, opts) => {
    if (opts.path === '/rest/v1/templates') return [{ id: 't', name: 'T', thumbnail_url: 'https://media.sp-survey.org/c.jpg' }];
    if (opts.query.includes('template_id=eq.')) return [{ title: 'P' }];
    return [{ title: 'Hue in hotel booking', authors: ['Wang L.', 'Li S.'], year: 2027, venue: 'Tourism Management', template_id: 't' }];
  };
  const res = await handleShareCard(new Request('https://sp-survey.org/papers?paper=c519004c-e326-42ee-a995-5ea9873e47d4'), env, null, { supabaseRest: rest, assets: assetsServing(SHELL) });
  const html = await res.text();
  assert.ok(html.includes('<meta property="og:title" content="Hue in hotel booking">'));
  assert.ok(html.includes('<meta property="og:description" content="Wang L., Li S. · 2027 · Tourism Management">'));
  assert.ok(html.includes('<meta property="og:image" content="https://media.sp-survey.org/c.jpg">'));
});
