/**
 * Public "Add a paper" on /papers: anyone can suggest a paper for the library.
 *
 * A suggestion becomes a research_papers row with status "candidate" (the same
 * list the weekly scan fills), so an admin approves or rejects it in
 * Admin → 论文库. The note, email and PDF link go in raw_meta.submissions.
 * No account and no new table.
 */

import { supabaseRest } from '../supabaseUserClient.mjs';
import { ensureAnalysisMeta } from '../../src/lib/researchPaperMeta.mjs';
import { lookupCrossrefDoi } from '../researchProviders.mjs';
import { normalizeDoi } from './paperLibrary.mjs';

export const SUGGEST_SOURCE = 'user_submitted';
export const MAX_PDF_BYTES = 20 * 1024 * 1024;
/** Suggestions per hour across the site; stops a script from flooding the list. */
export const HOURLY_LIMIT = 30;
const KEEP_SUBMISSIONS = 10;

function fail(error, status = 400) {
  return { success: false, error, status };
}

function text(value, max) {
  return String(value ?? '').trim().slice(0, max);
}

function cleanEmail(raw) {
  const email = text(raw, 200);
  if (!email) return '';
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email.toLowerCase() : null;
}

function pdfBytes(data) {
  const clean = String(data || '').replace(/^data:[^,]*,/, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function isPdf(bytes) {
  return bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
}

async function rows(env, path, query) {
  const result = await supabaseRest(env, { path, serviceRole: true, query });
  return Array.isArray(result) ? result : [];
}

/**
 * body: { doi?, title?, note?, email?, pdf?: { name, data (base64) }, website? (honeypot) }
 * deps: { putPdf(key, bytes) → url, lookup(doi) → paper|null, now }
 */
export async function suggestPaper(env, body = {}, deps = {}) {
  const now = deps.now || new Date();
  const lookup = deps.lookup || ((doi) => lookupCrossrefDoi(doi, { mailto: env.CROSSREF_MAILTO }));

  // Bots fill every field; people never see this one.
  if (text(body.website, 10)) return { success: true, result: 'received' };

  const rawDoi = text(body.doi, 200);
  const doi = rawDoi ? normalizeDoi(rawDoi) : null;
  if (rawDoi && !doi) return fail('DOI should look like 10.xxxx/xxxx.');
  let title = text(body.title, 500);
  if (!doi && !title) return fail('Give a DOI or the paper title.');
  const note = text(body.note, 2000);
  const email = cleanEmail(body.email);
  if (email === null) return fail('Email address is not valid.');

  let pdf = null;
  if (body.pdf?.data) {
    let bytes;
    try { bytes = pdfBytes(body.pdf.data); } catch { return fail('Could not read the PDF.'); }
    if (bytes.length > MAX_PDF_BYTES) return fail('PDF is larger than 20 MB.');
    if (!isPdf(bytes)) return fail('The file is not a PDF.');
    pdf = { name: text(body.pdf.name, 200) || 'paper.pdf', bytes };
  }

  const since = new Date(now.getTime() - 3600 * 1000).toISOString();
  const recent = await rows(env, '/rest/v1/research_papers',
    `?sources=cs.%7B${SUGGEST_SOURCE}%7D&updated_at=gte.${encodeURIComponent(since)}&select=id&limit=${HOURLY_LIMIT + 1}`);
  if (recent.length >= HOURLY_LIMIT) return fail('Too many suggestions right now. Please try again in an hour.', 429);

  // Already in the library?
  let existing = null;
  if (doi) {
    const safe = doi.replace(/[%_*\\]/g, (c) => `\\${c}`);
    existing = (await rows(env, '/rest/v1/research_papers', `?doi=ilike.${encodeURIComponent(safe)}&select=id,title,status,sources,raw_meta&limit=1`))[0] || null;
  } else {
    existing = (await rows(env, '/rest/v1/research_papers', `?title=ilike.${encodeURIComponent(title.replace(/[%_*\\]/g, (c) => `\\${c}`))}&select=id,title,status,sources,raw_meta&limit=1`))[0] || null;
  }
  if (existing?.status === 'approved') {
    return { success: true, result: 'already_listed', title: existing.title };
  }

  let pdfUrl = null;
  if (pdf) {
    const stamp = now.toISOString().slice(0, 10);
    const rand = Math.random().toString(36).slice(2, 10);
    const safeName = pdf.name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/(\.pdf)?$/i, '.pdf');
    pdfUrl = await deps.putPdf(`_paper-submissions/${stamp}_${rand}_${safeName}`, pdf.bytes);
  }
  const submission = {
    at: now.toISOString(),
    ...(note ? { note } : {}),
    ...(email ? { email } : {}),
    ...(pdfUrl ? { pdf_url: pdfUrl } : {}),
    ...(title && existing ? { title } : {}),
  };

  if (existing) {
    // Candidate or rejected: add this submission so the admin sees it again.
    const meta = existing.raw_meta || {};
    const submissions = [...(meta.submissions || []), submission].slice(-KEEP_SUBMISSIONS);
    await supabaseRest(env, {
      path: '/rest/v1/research_papers',
      method: 'PATCH',
      serviceRole: true,
      query: `?id=eq.${encodeURIComponent(existing.id)}`,
      body: {
        status: 'candidate',
        sources: [...new Set([...(existing.sources || []), SUGGEST_SOURCE])],
        raw_meta: { ...meta, submissions },
        updated_at: now.toISOString(),
      },
      prefer: 'return=minimal',
    });
    return { success: true, result: 'received', title: existing.title };
  }

  const found = doi ? await lookup(doi).catch(() => null) : null;
  if (!title) title = found?.title && found.title !== 'Untitled' ? found.title : `DOI ${doi}`;
  const row = {
    doi,
    title,
    authors: found?.authors || [],
    year: found?.year ?? null,
    abstract: found?.abstract || '',
    venue: found?.venue || '',
    paper_url: doi ? `https://doi.org/${doi}` : null,
    crossref_doi: found ? doi : null,
    keywords: found?.keywords || [],
    relevance_score: found?.relevance_score || 0,
    status: 'candidate',
    sources: [SUGGEST_SOURCE],
    raw_meta: { submissions: [submission] },
    updated_at: now.toISOString(),
  };
  row.analysis_meta = ensureAnalysisMeta(row);
  await supabaseRest(env, {
    path: '/rest/v1/research_papers',
    method: 'POST',
    serviceRole: true,
    body: row,
    prefer: 'return=minimal',
  });
  return { success: true, result: 'received', title };
}
