/**
 * Public "Add a paper" (/papers): suggestions land as candidates.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { baseEnv, fakeSupabase } from '../mcp/fakePlatform.testkit.mjs';
import { HOURLY_LIMIT, SUGGEST_SOURCE, suggestPaper } from './paperSuggest.mjs';

let db = null;
afterEach(() => { db?.restore(); db = null; });

const NOW = new Date('2026-12-01T02:00:00Z');
const pdfData = Buffer.from('%PDF-1.4 tiny').toString('base64');
const deps = (extra = {}) => {
  const puts = [];
  return {
    puts,
    now: NOW,
    lookup: async (doi) => ({ doi, title: 'Looked up title', authors: ['A. B'], year: 2025, venue: 'LUP', abstract: 'Street view.', keywords: [] }),
    putPdf: async (key, bytes) => { puts.push({ key, size: bytes.length }); return `https://media.example/${key}`; },
    ...extra,
  };
};

describe('suggestPaper', () => {
  it('adds a new DOI as a candidate with the Crossref details, note, email and PDF', async () => {
    db = fakeSupabase({ papers: [] });
    const d = deps();
    const out = await suggestPaper(baseEnv(), { doi: 'https://doi.org/10.1016/J.X.2025.1', note: 'Good one', email: 'A@b.org', pdf: { name: 'my paper.pdf', data: pdfData } }, d);
    assert.equal(out.success, true);
    assert.equal(out.result, 'received');
    const row = db.tables.research_papers[0];
    assert.equal(row.status, 'candidate');
    assert.equal(row.doi, '10.1016/j.x.2025.1');
    assert.equal(row.title, 'Looked up title');
    assert.equal(row.year, 2025);
    assert.deepEqual(row.sources, [SUGGEST_SOURCE]);
    const sub = row.raw_meta.submissions[0];
    assert.equal(sub.note, 'Good one');
    assert.equal(sub.email, 'a@b.org');
    assert.match(sub.pdf_url, /^https:\/\/media\.example\/_paper-submissions\/2026-12-01_.+_my_paper\.pdf$/);
    assert.equal(d.puts.length, 1);
  });

  it('accepts a title alone, and needs a DOI or a title', async () => {
    db = fakeSupabase({ papers: [] });
    assert.equal((await suggestPaper(baseEnv(), { note: 'x' }, deps())).success, false);
    assert.equal((await suggestPaper(baseEnv(), { doi: 'nope' }, deps())).success, false);
    const out = await suggestPaper(baseEnv(), { title: 'Perceived safety of streets' }, deps());
    assert.equal(out.success, true);
    assert.equal(db.tables.research_papers[0].title, 'Perceived safety of streets');
    assert.equal(db.tables.research_papers[0].doi, null);
  });

  it('says a paper is already listed and changes nothing', async () => {
    db = fakeSupabase({ papers: [{ id: 'p1', doi: '10.1234/abc', title: 'Old', status: 'approved', sources: ['scopus'], raw_meta: {} }] });
    const out = await suggestPaper(baseEnv(), { doi: '10.1234/ABC', note: 'hi' }, deps());
    assert.equal(out.result, 'already_listed');
    assert.equal(db.tables.research_papers[0].raw_meta.submissions, undefined);
  });

  it('puts a rejected paper back in the candidate list with the new note', async () => {
    db = fakeSupabase({ papers: [{ id: 'p1', doi: '10.1234/abc', title: 'Old', status: 'rejected', sources: ['scopus'], raw_meta: {} }] });
    const out = await suggestPaper(baseEnv(), { doi: '10.1234/abc', note: 'it is on topic' }, deps());
    assert.equal(out.result, 'received');
    const row = db.tables.research_papers[0];
    assert.equal(row.status, 'candidate');
    assert.deepEqual(row.sources, ['scopus', SUGGEST_SOURCE]);
    assert.equal(row.raw_meta.submissions[0].note, 'it is on topic');
  });

  it('refuses files that are not PDFs, bad emails, and floods; ignores bots', async () => {
    db = fakeSupabase({ papers: [] });
    const notPdf = Buffer.from('hello').toString('base64');
    assert.equal((await suggestPaper(baseEnv(), { title: 'T', pdf: { name: 'x.pdf', data: notPdf } }, deps())).success, false);
    assert.equal((await suggestPaper(baseEnv(), { title: 'T', email: 'not-mail' }, deps())).success, false);
    assert.equal((await suggestPaper(baseEnv(), { title: 'T', website: 'spam.example' }, deps())).success, true);
    assert.equal(db.tables.research_papers.length, 0);
    db.restore();
    const many = Array.from({ length: HOURLY_LIMIT }, (_, i) => ({ id: `s${i}`, title: `S${i}`, status: 'candidate', sources: [SUGGEST_SOURCE], updated_at: '2026-12-01T01:30:00Z' }));
    db = fakeSupabase({ papers: many });
    const out = await suggestPaper(baseEnv(), { title: 'One more' }, deps());
    assert.equal(out.success, false);
    assert.equal(out.status, 429);
  });
});
