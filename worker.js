// Cloudflare Workers entry script for the deployed SP-Survey app.
//
// Why this lives at the project root (NOT in `public/` or `build/`):
// Wrangler refuses to upload a `_worker.js` file that sits inside the assets
// directory, because that would expose server-side code as a static download.
// Instead, `wrangler.jsonc` references this file via `main`, esbuild bundles
// it (resolving npm imports like `aws4fetch`), and Cloudflare wires it up as
// the dynamic entry — anything this script doesn't handle falls through to
// the static assets binding (the built React app under `build/`).
//
// This file is self-contained so esbuild can bundle it without reaching into
// other source paths.

import { AwsClient } from 'aws4fetch';
import {
  PRESET_QUERIES,
  searchBothProviders,
  mergeCandidates,
} from './worker-lib/researchProviders.mjs';
import {
  createPaperTemplateRequest,
  attachPaperTemplateImages,
  prepareGuestTemplateUpload,
} from './worker-lib/templateRequest.mjs';
import {
  createSurveyDesignRequest,
  attachSurveyDesignFiles,
} from './worker-lib/surveyDesignRequest.mjs';
import { handleAgentAndMcpRoutes } from './worker-lib/agent/router.mjs';
import { DurableObject } from 'cloudflare:workers';
import { executeAgentJob, processAgentQueue } from './worker-lib/agent/runtime/runDispatcher.mjs';
import { enqueueRunnerJob, runNextRunnerJob } from './worker-lib/agent/runtime/runRunner.mjs';
import { getUserFromBearer } from './worker-lib/auth/supabaseJwt.mjs';
import { sendWelcomeEmail } from './worker-lib/welcomeEmail.mjs';
import { resolveMcpAccessToken } from './worker-lib/oauth/mcpOAuth.mjs';
import { runWeeklyPaperScan } from './worker-lib/research/paperLibrary.mjs';
import { handleBenchRoutes, handleBenchQueueBatch } from './worker-lib/bench/handlers.mjs';
import { supabaseRest } from './worker-lib/supabaseUserClient.mjs';
import { handleShareCard } from './worker-lib/shareCard.mjs';
import { serveFromBuild } from './worker-lib/missingBuildFile.mjs';
import { publicTemplates } from './worker-lib/publicTemplates.mjs';
import { suggestPaper } from './worker-lib/research/paperSuggest.mjs';
import { handleAdminResultsRoutes } from './worker-lib/adminResults.mjs';
import { handleAssistantSubsidyRoutes } from './worker-lib/admin/subsidyHandlers.mjs';
import { handleStreetLevelRoutes } from './worker-lib/streetLevel.mjs';
import { handleHealth, healthDeps } from './worker-lib/health.mjs';
import { handleParticipantFiles, participantFileDeps } from './worker-lib/participantFiles.mjs';
import {
  handleInferenceTest,
  handleInferenceSam3,
  handleInferenceStreetscapeSeg,
} from './worker-lib/falInferenceHandlers.mjs';

// ── helpers ───────────────────────────────────────────────────────────────────

const json = (data, init = {}) =>
  new Response(JSON.stringify(data), {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers || {}) },
  });

function previewCorsOrigin(request) {
  const origin = request.headers.get('Origin') || '';
  if (!origin) return null;
  try {
    const { protocol, hostname } = new URL(origin);
    const local = (hostname === 'localhost' || hostname === '127.0.0.1')
      && (protocol === 'http:' || protocol === 'https:');
    const preview = hostname.endsWith('.workers.dev') && protocol === 'https:';
    return (local || preview) ? origin : null;
  } catch {
    return null;
  }
}

function withPreviewCors(request, response) {
  if (!response) return response;
  const origin = previewCorsOrigin(request);
  if (!origin) return response;
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Allow-Credentials', 'true');
  headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  headers.set('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
  headers.set('Vary', 'Origin');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function base64ToArrayBuffer(b64) {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function encodeS3Key(key) {
  return key.split('/').map(encodeURIComponent).join('/');
}

function decodeXmlEntities(s) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function parseListXml(xml) {
  const objects = [];
  const re = /<Contents>([\s\S]*?)<\/Contents>/g;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const block = m[1];
    const keyMatch = block.match(/<Key>([\s\S]*?)<\/Key>/);
    if (!keyMatch) continue;
    const sizeMatch = block.match(/<Size>(\d+)<\/Size>/);
    const lmMatch = block.match(/<LastModified>([^<]+)<\/LastModified>/);
    objects.push({
      key: decodeXmlEntities(keyMatch[1]),
      size: sizeMatch ? parseInt(sizeMatch[1], 10) : 0,
      uploaded: lmMatch ? lmMatch[1] : null,
    });
  }
  const truncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml);
  const tokenMatch = xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/);
  return { objects, truncated, cursor: tokenMatch ? tokenMatch[1] : undefined };
}

const publicBaseUrl = (env) => String(env.R2_PUBLIC_URL || '').replace(/\/$/, '');

/** Hosts serving this bucket: the current public URL plus any legacy ones (e.g. r2.dev). */
const publicMediaHosts = (env) => [env.R2_PUBLIC_URL, ...String(env.R2_LEGACY_PUBLIC_URLS || '').split(',')]
  .map((u) => String(u || '').trim())
  .filter(Boolean)
  .map((u) => { try { return new URL(u).host; } catch { return ''; } })
  .filter(Boolean);

const R2_COPY_CONCURRENCY = 32;

async function asyncPool(concurrency, items, fn) {
  if (!items.length) return [];
  const results = new Array(items.length);
  let nextIndex = 0;
  const workers = Math.min(Math.max(1, concurrency), items.length);
  async function worker() {
    while (nextIndex < items.length) {
      const i = nextIndex;
      nextIndex += 1;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: workers }, worker));
  return results;
}

// ── R2 backend picker (S3 credentials > binding — S3 enables fast server-side copy) ──

function buildS3Backend(env) {
  const accountId = env.R2_ACCOUNT_ID;
  const accessKeyId = env.R2_ACCESS_KEY_ID;
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY;
  const bucketName = env.R2_BUCKET_NAME;
  if (!accountId || !accessKeyId || !secretAccessKey || !bucketName) return null;

  const client = new AwsClient({ accessKeyId, secretAccessKey, service: 's3', region: 'auto' });
  const endpoint = `https://${accountId}.r2.cloudflarestorage.com`;
  const objUrl = (key) => `${endpoint}/${bucketName}/${encodeS3Key(key)}`;

  async function ensureOk(res, label) {
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`R2 ${label} ${res.status}: ${text.slice(0, 300)}`);
    }
    return res;
  }

  return {
    kind: 's3',
    bucketName,
    async put(key, body, contentType) {
      await ensureOk(
        await client.fetch(objUrl(key), {
          method: 'PUT',
          body,
          headers: { 'Content-Type': contentType },
        }),
        'PUT'
      );
    },
    // One object's bytes and type, or null when there is none.
    async get(key) {
      const res = await client.fetch(objUrl(key));
      if (res.status === 404) return null;
      await ensureOk(res, 'GET');
      return { body: res.body, contentType: res.headers.get('Content-Type') || 'application/octet-stream' };
    },
    async list(prefix, options = {}) {
      const maxKeys = Number(options.maxKeys) > 0 ? Math.min(Number(options.maxKeys), 1000) : 0;
      const all = [];
      let token;
      do {
        const u = new URL(`${endpoint}/${bucketName}/`);
        u.searchParams.set('list-type', '2');
        if (prefix) u.searchParams.set('prefix', prefix);
        if (token) u.searchParams.set('continuation-token', token);
        const pageSize = maxKeys ? Math.min(1000, maxKeys - all.length) : 1000;
        u.searchParams.set('max-keys', String(pageSize));
        const res = await ensureOk(await client.fetch(u.toString()), 'LIST');
        const xml = await res.text();
        const page = parseListXml(xml);
        all.push(...page.objects);
        token = page.truncated && (!maxKeys || all.length < maxKeys) ? page.cursor : undefined;
      } while (token);
      return maxKeys ? all.slice(0, maxKeys) : all;
    },
    async delete(keys) {
      for (const k of keys) {
        const res = await client.fetch(objUrl(k), { method: 'DELETE' });
        if (!res.ok && res.status !== 404) {
          await ensureOk(res, 'DELETE');
        }
      }
    },
    async copy(from, to) {
      await ensureOk(
        await client.fetch(objUrl(to), {
          method: 'PUT',
          headers: {
            'x-amz-copy-source': `/${bucketName}/${encodeS3Key(from)}`,
          },
        }),
        'COPY'
      );
    },
    async probe() {
      const u = new URL(`${endpoint}/${bucketName}/`);
      u.searchParams.set('list-type', '2');
      u.searchParams.set('max-keys', '1');
      await ensureOk(await client.fetch(u.toString()), 'probe');
    },
  };
}

function getR2Backend(env) {
  const s3 = buildS3Backend(env);
  if (s3) return s3;

  if (env.R2_BUCKET && typeof env.R2_BUCKET.put === 'function') {
    const bucket = env.R2_BUCKET;
    return {
      kind: 'binding',
      bucketName: env.R2_BUCKET_NAME,
      async put(key, body, contentType) {
        await bucket.put(key, body, { httpMetadata: { contentType } });
      },
      async get(key) {
        const obj = await bucket.get(key);
        if (!obj) return null;
        return { body: obj.body, contentType: obj.httpMetadata?.contentType || 'application/octet-stream' };
      },
      async list(prefix, options = {}) {
        const maxKeys = Number(options.maxKeys) > 0 ? Math.min(Number(options.maxKeys), 1000) : 0;
        const all = [];
        let cursor;
        do {
          const page = await bucket.list({ prefix, limit: maxKeys ? Math.min(1000, maxKeys - all.length) : 1000, cursor });
          for (const o of page.objects) {
            all.push({
              key: o.key,
              size: o.size,
              uploaded: o.uploaded?.toISOString?.() || o.uploaded || null,
            });
          }
          cursor = page.truncated && (!maxKeys || all.length < maxKeys) ? page.cursor : undefined;
        } while (cursor);
        return maxKeys ? all.slice(0, maxKeys) : all;
      },
      async delete(keys) {
        await bucket.delete(keys);
      },
      // R2 bindings don't expose a native copy op, so we round-trip through
      // get/put. Streaming the body avoids buffering the whole object in
      // memory which keeps us under the Workers heap limit on big images.
      async copy(from, to) {
        const src = await bucket.get(from);
        if (!src) throw new Error(`source not found: ${from}`);
        await bucket.put(to, src.body, {
          httpMetadata: src.httpMetadata,
        });
      },
      async probe() {
        await bucket.list({ limit: 1 });
      },
    };
  }

  return null;
}

function r2NotConfiguredError(env) {
  const missing = [];
  if (!env.R2_BUCKET) {
    if (!env.R2_ACCOUNT_ID) missing.push('R2_ACCOUNT_ID');
    if (!env.R2_ACCESS_KEY_ID) missing.push('R2_ACCESS_KEY_ID');
    if (!env.R2_SECRET_ACCESS_KEY) missing.push('R2_SECRET_ACCESS_KEY');
    if (!env.R2_BUCKET_NAME) missing.push('R2_BUCKET_NAME');
  }
  return missing.length
    ? `Cloudflare R2 is not configured. Either bind an R2 bucket as R2_BUCKET, or set: ${missing.join(', ')}.`
    : 'Cloudflare R2 is not configured.';
}

// ── route handlers ────────────────────────────────────────────────────────────

async function handleUpload(request, env) {
  const backend = getR2Backend(env);
  if (!backend) return json({ success: false, error: r2NotConfiguredError(env) }, { status: 503 });
  if (!env.R2_PUBLIC_URL)
    return json({ success: false, error: 'Missing R2_PUBLIC_URL environment variable.' }, { status: 503 });

  const { key, data, contentType } = await request.json();
  if (!key || !data)
    return json({ success: false, error: '"key" and "data" fields are required.' }, { status: 400 });

  await backend.put(key, base64ToArrayBuffer(data), contentType || 'image/jpeg');
  return json({ success: true, url: `${publicBaseUrl(env)}/${key}`, key });
}

const MEDIA_FILE_RE = /\.(jpe?g|png|gif|webp|mp4|webm|mov|mp3|wav|m4a|ogg)$/i;

function inferMediaType(name) {
  const ext = (name.match(/\.([^.]+)$/) || [])[1]?.toLowerCase();
  if (['mp4', 'webm', 'mov'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'm4a', 'ogg'].includes(ext)) return 'audio';
  return 'image';
}

async function handleList(request, env) {
  const backend = getR2Backend(env);
  if (!backend) return json({ success: false, error: r2NotConfiguredError(env) }, { status: 503 });

  const url = new URL(request.url);
  const prefix = url.searchParams.get('prefix') || '';
  const publicBase = publicBaseUrl(env);
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 0, 0), 1000);
  const objects = await backend.list(prefix, limit ? { maxKeys: limit } : undefined);
  const images = objects
    .filter((o) => url.searchParams.get('kind') === 'annotations' && /\/preannotations\/$/.test(prefix) ? o.key.endsWith('.json') : MEDIA_FILE_RE.test(o.key))
    .map((o) => {
      const name = o.key.split('/').pop();
      const prefixNorm = String(prefix || '').replace(/\/?$/, '/');
      let rel = o.key;
      if (prefixNorm && rel.startsWith(prefixNorm)) {
        rel = rel.slice(prefixNorm.length);
      }
      const relParts = rel.split('/').filter(Boolean);
      const folder = relParts.length > 1 ? relParts.slice(0, -1).join('/') : '';
      return {
        name,
        folder,
        key: o.key,
        url: publicBase ? `${publicBase}/${o.key}` : '',
        size: o.size,
        lastModified: o.uploaded,
        type: inferMediaType(name),
        media_id: o.key,
      };
    })
    .sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true, sensitivity: 'base' }));
  return json({ success: true, images, annotationIndex: url.searchParams.get('kind') === 'annotations' && /\/preannotations\/$/.test(prefix) });
}

async function handleDelete(request, env) {
  const backend = getR2Backend(env);
  if (!backend) return json({ success: false, error: r2NotConfiguredError(env) }, { status: 503 });

  const body = await request.json();
  const { keys, allowTemplateKeys = false, allowedPrefix = null } = body || {};
  if (!Array.isArray(keys) || keys.length === 0)
    return json({ success: false, error: '"keys" array is required.' }, { status: 400 });

  const safeKeys = [];
  let blocked = 0;
  for (const raw of keys) {
    const key = String(raw || '').replace(/^\/+/, '');
    if (!key) continue;
    if (!allowTemplateKeys && key.startsWith('templates/')) {
      blocked += 1;
      continue;
    }
    if (allowedPrefix && !key.startsWith(allowedPrefix)) {
      blocked += 1;
      continue;
    }
    safeKeys.push(key);
  }
  if (blocked) console.warn(`R2 delete blocked ${blocked} key(s) outside allowed scope`);
  if (safeKeys.length) await backend.delete(safeKeys);
  return json({ success: true, deleted: safeKeys.length, blocked });
}

// POST /api/r2/copy  — body: { copies: [{ from, to }, ...] }
// Mirrors the Express /api/r2/copy route. Used by the "Save as Template"
// flow to carry a project's images into the template's R2 prefix.
async function runR2Copy(copies, backend, publicBase, onItem) {
  const total = copies.length;
  let finished = 0;
  const copied = [];
  const errors = [];

  await asyncPool(R2_COPY_CONCURRENCY, copies, async ({ from, to }) => {
    if (!from || !to) {
      finished += 1;
      const err = { from, to, error: 'from/to required' };
      errors.push(err);
      onItem?.({ type: 'item', ok: false, finished, total, ...err });
      return { ok: false, ...err };
    }
    try {
      await backend.copy(from, to);
      finished += 1;
      const item = { from, to, url: publicBase ? `${publicBase}/${to}` : '' };
      copied.push(item);
      onItem?.({ type: 'item', ok: true, finished, total, ...item });
      return { ok: true, ...item };
    } catch (err) {
      finished += 1;
      const item = { from, to, error: err.message || String(err) };
      errors.push(item);
      onItem?.({ type: 'item', ok: false, finished, total, ...item });
      return { ok: false, ...item };
    }
  });

  return { success: errors.length === 0, copied, errors };
}

async function handleCopy(request, env) {
  const backend = getR2Backend(env);
  if (!backend) return json({ success: false, error: r2NotConfiguredError(env) }, { status: 503 });
  if (!env.R2_PUBLIC_URL)
    return json({ success: false, error: 'Missing R2_PUBLIC_URL environment variable.' }, { status: 503 });

  const { copies, stream } = await request.json();
  if (!Array.isArray(copies) || copies.length === 0)
    return json({ success: false, error: '"copies" array is required.' }, { status: 400 });

  const publicBase = publicBaseUrl(env);

  if (stream) {
    const encoder = new TextEncoder();
    const { readable, writable } = new TransformStream();
    const writer = writable.getWriter();
    (async () => {
      try {
        const result = await runR2Copy(copies, backend, publicBase, async (msg) => {
          await writer.write(encoder.encode(`${JSON.stringify(msg)}\n`));
        });
        await writer.write(encoder.encode(`${JSON.stringify({ type: 'done', ...result })}\n`));
      } catch (error) {
        await writer.write(encoder.encode(`${JSON.stringify({
          type: 'done',
          success: false,
          copied: [],
          errors: [],
          error: error.message || String(error),
        })}\n`));
      } finally {
        await writer.close();
      }
    })();
    return new Response(readable, {
      headers: {
        'Content-Type': 'application/x-ndjson',
        'Cache-Control': 'no-cache',
      },
    });
  }

  const result = await runR2Copy(copies, backend, publicBase);
  return json(result);
}

async function handleStatus(_request, env) {
  const backend = getR2Backend(env);
  const configured = !!backend && !!publicBaseUrl(env);
  if (!configured) {
    return json({
      configured: false,
      connected: false,
      error: !backend ? r2NotConfiguredError(env) : 'Missing R2_PUBLIC_URL environment variable.',
    });
  }
  try {
    await backend.probe();
    return json({
      configured: true,
      connected: true,
      mode: backend.kind,
      bucketName: backend.bucketName || env.R2_BUCKET_NAME || undefined,
    });
  } catch (error) {
    return json({
      configured: true,
      connected: false,
      mode: backend.kind,
      error: error.message || String(error),
    });
  }
}

async function handleImageProxy(request, env) {
  const reqUrl = new URL(request.url);
  const rawUrl = String(reqUrl.searchParams.get('url') || '').trim();
  if (!rawUrl) return json({ success: false, error: 'url is required' }, { status: 400 });
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return json({ success: false, error: 'Invalid url' }, { status: 400 });
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return json({ success: false, error: 'Only http(s) URLs allowed' }, { status: 400 });
  }
  const allowedHosts = publicMediaHosts(env);
  if (allowedHosts.length && !allowedHosts.includes(parsed.host)) {
    return json({ success: false, error: `Proxy only allows images from ${allowedHosts.join(', ')}` }, { status: 403 });
  }
  const upstream = await fetch(rawUrl);
  if (!upstream.ok) {
    return json({ success: false, error: `Upstream fetch failed (${upstream.status})` }, { status: upstream.status });
  }
  const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
  const body = await upstream.arrayBuffer();
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'private, max-age=300',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

// ── Research Deep Search ──────────────────────────────────────────────────────

async function handleResearchPresets() {
  return json({
    success: true,
    presets: Object.entries(PRESET_QUERIES).map(([id, query]) => ({ id, query })),
  });
}

async function handleResearchStatus(_request, env) {
  const hasS2 = Boolean(env.SEMANTIC_SCHOLAR_API_KEY);
  const hasMailto = Boolean(env.CROSSREF_MAILTO);
  return json({
    success: true,
    semanticScholarConfigured: hasS2,
    crossrefMailtoConfigured: hasMailto,
    note: hasS2
      ? 'Semantic Scholar API key present.'
      : 'SEMANTIC_SCHOLAR_API_KEY not set — unauthenticated S2 calls may be rate-limited.',
  });
}

async function handleResearchSearch(request, env) {
  try {
    const body = await request.json();
    const { query, limit = 20, yearFrom = null, yearTo = null } = body || {};
    if (!query || !String(query).trim()) {
      return json({ success: false, error: 'query is required' }, { status: 400 });
    }
    const result = await searchBothProviders({
      query: String(query).trim(),
      limit: Number(limit) || 20,
      yearFrom: yearFrom == null || yearFrom === '' ? null : Number(yearFrom),
      yearTo: yearTo == null || yearTo === '' ? null : Number(yearTo),
      semanticScholarApiKey: env.SEMANTIC_SCHOLAR_API_KEY || '',
      crossrefMailto: env.CROSSREF_MAILTO || '',
    });
    return json({
      success: true,
      papers: result.papers,
      sourcesUsed: result.sourcesUsed,
      warnings: result.errors,
      count: result.papers.length,
    });
  } catch (error) {
    return json({
      success: false,
      error: error.message || String(error),
      errors: error.errors || [],
    }, { status: 502 });
  }
}

async function handleResearchScan(request, env) {
  try {
    const body = await request.json();
    const {
      preset = 'streetscape_perception',
      query: customQuery = null,
      limit = 15,
      yearFrom = null,
      yearTo = null,
      mode = 'latest',
    } = body || {};

    const queries = customQuery
      ? [String(customQuery).trim()]
      : (preset === 'all'
        ? Object.values(PRESET_QUERIES)
        : [PRESET_QUERIES[preset] || PRESET_QUERIES.streetscape_perception]);

    let yFrom = yearFrom == null || yearFrom === '' ? null : Number(yearFrom);
    let yTo = yearTo == null || yearTo === '' ? null : Number(yearTo);
    const nowY = new Date().getFullYear();
    if (mode === 'latest' && yFrom == null) yFrom = nowY - 5;
    if (mode === 'classic' && yTo == null) yTo = nowY - 6;

    const allPapers = [];
    const sourcesUsed = new Set();
    const warnings = [];
    const providerOpts = {
      semanticScholarApiKey: env.SEMANTIC_SCHOLAR_API_KEY || '',
      crossrefMailto: env.CROSSREF_MAILTO || '',
    };

    for (const q of queries) {
      try {
        const result = await searchBothProviders({
          query: q,
          limit: Number(limit) || 15,
          yearFrom: yFrom,
          yearTo: yTo,
          ...providerOpts,
        });
        allPapers.push(...result.papers);
        result.sourcesUsed.forEach((s) => sourcesUsed.add(s));
        warnings.push(...(result.errors || []));
      } catch (err) {
        warnings.push(`${q}: ${err.message}`);
      }
    }

    const papers = mergeCandidates([allPapers]);
    return json({
      success: true,
      papers,
      sourcesUsed: [...sourcesUsed],
      warnings,
      count: papers.length,
      queries,
      yearFrom: yFrom,
      yearTo: yTo,
      mode,
      preset,
    });
  } catch (error) {
    return json({ success: false, error: error.message || String(error) }, { status: 502 });
  }
}

async function handleResearchDraftTemplate(request, env) {
  try {
    const body = await request.json();
    const { paper } = body || {};
    let apiKey = body?.apiKey || '';

    // Prefer encrypted server-stored BYOK when the caller is authenticated.
    if (!apiKey) {
      const auth = await getUserFromBearer(request, env);
      if (auth?.user?.id) {
        const { loadDecryptedApiKey } = await import('./worker-lib/agent/credentials.mjs');
        try {
          const stored = await loadDecryptedApiKey(env, auth.user.id);
          apiKey = stored.apiKey;
        } catch {
          // fall through
        }
      }
    }

    if (!apiKey) {
      return json({
        success: false,
        error: 'API key required. Store one under AI & Integrations, or pass apiKey (legacy).',
      }, { status: 400 });
    }
    if (!paper?.title) return json({ success: false, error: 'paper.title is required' }, { status: 400 });

    const isOpenRouter = String(apiKey).startsWith('sk-or-');
    const baseURL = isOpenRouter ? 'https://openrouter.ai/api/v1' : 'https://api.openai.com/v1';
    const model = isOpenRouter ? 'openai/gpt-4o' : 'gpt-4o';
    const system = `You are an expert survey designer specialising in urban / streetscape perception research.
Given paper metadata, produce COMPLETE survey JSON for SP-Survey.
No standalone streetscape text questions. Image questions need imageSelectionMode huggingface_random, imageCount, choices: [].
Return ONLY valid JSON: {"title":"...","description":"...","pages":[...]}`;
    const userPayload = [
      `Title: ${paper.title}`,
      paper.authors?.length ? `Authors: ${paper.authors.join(', ')}` : null,
      paper.year ? `Year: ${paper.year}` : null,
      paper.venue ? `Venue: ${paper.venue}` : null,
      paper.doi ? `DOI: ${paper.doi}` : null,
      '',
      'Abstract:',
      paper.abstract || '(no abstract — conservative visual perception survey)',
    ].filter(Boolean).join('\n');

    const res = await fetch(`${baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...(isOpenRouter ? {
          'HTTP-Referer': env.APP_URL || 'https://sp-survey.org',
          'X-Title': env.APP_NAME || 'SP-Survey-Platform',
        } : {}),
      },
      body: JSON.stringify({
        model,
        temperature: 0.4,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: userPayload },
        ],
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return json({ success: false, error: data?.error?.message || `AI HTTP ${res.status}` }, { status: 502 });
    }
    const raw = data.choices?.[0]?.message?.content || '';
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return json({ success: false, error: 'Model did not return JSON' }, { status: 502 });
    const surveyConfig = JSON.parse(jsonMatch[0]);
    if (!surveyConfig.pages) return json({ success: false, error: 'missing pages[]' }, { status: 502 });
    const author = Array.isArray(paper.authors) && paper.authors.length
      ? paper.authors.slice(0, 3).join(', ')
      : 'Unknown';
    return json({
      success: true,
      surveyConfig,
      templateMeta: {
        name: surveyConfig.title || paper.title,
        description: surveyConfig.description || `Draft survey inspired by: ${paper.title}`,
        author,
        year: paper.year ? String(paper.year) : String(new Date().getFullYear()),
        category: 'Academic Research',
        tags: ['deep-search', 'urban-perception', ...(paper.keywords || []).slice(0, 5)],
        website: paper.paper_url || (paper.doi ? `https://doi.org/${paper.doi}` : null),
      },
    });
  } catch (error) {
    return json({ success: false, error: error.message || String(error) }, { status: 500 });
  }
}

// ── Worker entry ──────────────────────────────────────────────────────────────

function supabaseConfigured(env) {
  return !!(env.SUPABASE_URL || env.REACT_APP_SUPABASE_URL);
}

async function resolveR2User(request, env) {
  // Local / misconfigured deploys without Supabase keep open R2 (dev only).
  if (!supabaseConfigured(env)) return { userId: null, kind: 'open' };

  const supabaseAuth = await getUserFromBearer(request, env);
  if (supabaseAuth?.user?.id) {
    return { userId: supabaseAuth.user.id, kind: 'supabase' };
  }
  const header = request.headers.get('Authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const mcp = await resolveMcpAccessToken(env, match[1]);
  if (!mcp?.userId) return null;
  if (!(mcp.scopes || []).includes('media:write') && !(mcp.scopes || []).includes('surveys:write')) {
    return null;
  }
  return { userId: mcp.userId, kind: 'mcp', scopes: mcp.scopes };
}

/** Shared platform preview media library (Admin → 预览媒体库). */
const PREVIEW_MEDIA_PREFIX = 'skill-preview/';

function normalizeR2Key(key) {
  return String(key || '').replace(/^\/+/, '');
}

function isPreviewMediaKey(key) {
  const n = normalizeR2Key(key);
  return n === 'skill-preview' || n.startsWith(PREVIEW_MEDIA_PREFIX);
}

// Published template folders are already on the public R2 URL. The wiki example
// lists one template id, not the whole templates/ root and not a user folder.
function isPublicTemplateListPrefix(prefix) {
  const n = normalizeR2Key(prefix);
  return /^templates\/[a-z0-9][a-z0-9-]*(\/.*)?$/.test(n);
}

function assertR2KeyOwned(userId, key) {
  const normalized = normalizeR2Key(key);
  if (!normalized) return false;
  // Shared readable prefixes (list / import source). User media must stay under {userId}/.
  if (normalized.startsWith('templates/') || normalized === 'templates') return true;
  if (isPreviewMediaKey(normalized)) return true;
  return normalized.startsWith(`${userId}/`);
}

async function isPlatformAdminUser(env, userId) {
  if (!userId || !supabaseConfigured(env)) return false;
  try {
    const rows = await supabaseRest(env, {
      path: '/rest/v1/admins',
      serviceRole: true,
      query: `?user_id=eq.${encodeURIComponent(userId)}&select=user_id`,
    });
    return Array.isArray(rows) && !!rows[0];
  } catch {
    return false;
  }
}

/** Writes to skill-preview/ are platform-admin only; user prefixes stay owner-only. */
async function assertR2WriteAllowed(env, user, key) {
  if (!user?.userId) return { ok: true };
  if (isPreviewMediaKey(key)) {
    const admin = await isPlatformAdminUser(env, user.userId);
    return admin
      ? { ok: true }
      : { ok: false, error: 'Preview media library is admin-only', code: 'FORBIDDEN' };
  }
  if (!assertR2KeyOwned(user.userId, key)) {
    return { ok: false, error: 'Key must be under your user prefix', code: 'FORBIDDEN' };
  }
  return { ok: true };
}

/**
 * One object per Assistant run (wrangler.jsonc: AGENT_RUNNER): the run starts within milliseconds
 * of the message and never waits for another researcher's run. See worker-lib/agent/runtime/runRunner.mjs.
 */
export class AgentRunner extends DurableObject {
  async start(job, delaySeconds = 0) {
    return enqueueRunnerJob(this.ctx.storage, job, { delaySeconds });
  }

  async alarm() {
    const done = await runNextRunnerJob(this.ctx.storage, (job) => executeAgentJob(job, this.env));
    if (done.ran) console.log('[agent runner]', JSON.stringify(done));
  }
}

export default {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      const { pathname } = url;

      if (
        request.method === 'OPTIONS'
        && (pathname.startsWith('/api/') || pathname === '/mcp' || pathname.startsWith('/mcp/'))
      ) {
        const origin = previewCorsOrigin(request);
        if (origin) return withPreviewCors(request, new Response(null, { status: 204 }));
      }

      // Public health check for the outside monitor (docs/status-page.md).
      if (pathname === '/api/health' && (request.method === 'GET' || request.method === 'HEAD')) {
        return await handleHealth(request, healthDeps(env, {
          supabaseRest,
          r2Backend: () => getR2Backend(env),
        }));
      }

      const adminResultsResponse = await handleAdminResultsRoutes(request, env);
      if (adminResultsResponse) return withPreviewCors(request, adminResultsResponse);

      const subsidyResponse = await handleAssistantSubsidyRoutes(request, env);
      if (subsidyResponse) return withPreviewCors(request, subsidyResponse);

      // Agent / OAuth / MCP (returns Response or null if not matched)
      const agentResponse = await handleAgentAndMcpRoutes(request, env, ctx);
      if (agentResponse) return withPreviewCors(request, agentResponse);

      // SP-Bench admin + public APIs
      const benchResponse = await handleBenchRoutes(request, env, ctx);
      if (benchResponse) return benchResponse;

      // Files participants save from a study page (photos, recordings): worker-lib/participantFiles.mjs.
      if (pathname === '/api/participant-files') {
        const backend = getR2Backend(env);
        if (!backend) return json({ ok: false, error: r2NotConfiguredError(env) }, { status: 503 });
        const filesResponse = await handleParticipantFiles(request, participantFileDeps(env, {
          supabaseRest,
          backend,
          researcherToken: async (req) => (await getUserFromBearer(req, env))?.accessToken || null,
        }));
        if (filesResponse) return withPreviewCors(request, filesResponse);
      }
      if (pathname === '/api/r2/upload' && request.method === 'POST') {
        const user = await resolveR2User(request, env);
        if (!user) return json({ success: false, error: 'Authentication required', code: 'UNAUTHENTICATED' }, { status: 401 });
        if (user.userId) {
          const body = await request.clone().json().catch(() => ({}));
          if (body?.key) {
            const gate = await assertR2WriteAllowed(env, user, body.key);
            if (!gate.ok) {
              return json({ success: false, error: gate.error, code: gate.code }, { status: 403 });
            }
          }
        }
        return await handleUpload(request, env);
      }
      if (pathname === '/api/r2/list' && request.method === 'GET') {
        const prefix = url.searchParams.get('prefix') || '';
        const user = await resolveR2User(request, env);
        if (!user) {
          // Public homepage / previews: skill-preview/ and one published template folder.
          // (Without skill-preview/, landing covers fall back to the same default poster.
          // Without the template folder, wiki examples cannot show that template's street views.)
          if (prefix && (isPreviewMediaKey(prefix) || isPublicTemplateListPrefix(prefix))) {
            return await handleList(request, env);
          }
          return json({ success: false, error: 'Authentication required', code: 'UNAUTHENTICATED' }, { status: 401 });
        }
        if (user.userId) {
          // Allow listing user prefix, templates/, and shared skill-preview/ (preview media library).
          if (prefix && !assertR2KeyOwned(user.userId, prefix)) {
            return json({ success: false, error: 'Prefix must be under your user prefix', code: 'FORBIDDEN' }, { status: 403 });
          }
          if (!prefix) {
            const scoped = new URL(request.url);
            scoped.searchParams.set('prefix', `${user.userId}/`);
            return await handleList(new Request(scoped.toString(), request), env);
          }
        }
        return await handleList(request, env);
      }
      if (pathname === '/api/r2/delete' && request.method === 'DELETE') {
        const user = await resolveR2User(request, env);
        if (!user) return json({ success: false, error: 'Authentication required', code: 'UNAUTHENTICATED' }, { status: 401 });
        if (user.userId) {
          const body = await request.clone().json().catch(() => ({}));
          const keys = Array.isArray(body?.keys) ? body.keys : [];
          for (const k of keys) {
            const gate = await assertR2WriteAllowed(env, user, k);
            if (!gate.ok) {
              return json({ success: false, error: gate.error, code: gate.code }, { status: 403 });
            }
          }
        }
        return await handleDelete(request, env);
      }
      if (pathname === '/api/r2/copy' && request.method === 'POST') {
        const user = await resolveR2User(request, env);
        if (!user) return json({ success: false, error: 'Authentication required', code: 'UNAUTHENTICATED' }, { status: 401 });
        if (user.userId) {
          const body = await request.clone().json().catch(() => ({}));
          const copies = Array.isArray(body?.copies) ? body.copies : [];
          for (const c of copies) {
            if (!c?.to) continue;
            const gate = await assertR2WriteAllowed(env, user, c.to);
            if (!gate.ok) {
              return json({
                success: false,
                error: gate.error === 'Key must be under your user prefix'
                  ? 'Copy destination must be under your prefix'
                  : gate.error,
                code: gate.code,
              }, { status: 403 });
            }
          }
        }
        return await handleCopy(request, env);
      }
      if (pathname === '/api/r2/status' && request.method === 'GET') {
        return await handleStatus(request, env);
      }
      if (pathname === '/api/r2/image-proxy' && request.method === 'GET') {
        return await handleImageProxy(request, env);
      }
      const streetLevelResponse = await handleStreetLevelRoutes(request, env, {
        authorize: (req) => resolveR2User(req, env),
      });
      if (streetLevelResponse) return withPreviewCors(request, streetLevelResponse);
      // fal / HF inference — must live on the Worker (run_worker_first /api/*).
      // Without these, POST falls through to SPA assets and Cloudflare returns 405.
      if (pathname === '/api/inference/test' && request.method === 'POST') {
        return await handleInferenceTest(request);
      }
      if (pathname === '/api/inference/sam3' && request.method === 'POST') {
        return await handleInferenceSam3(request, env);
      }
      if (pathname === '/api/inference/streetscape-seg' && request.method === 'POST') {
        return await handleInferenceStreetscapeSeg(request, env);
      }

      if (pathname === '/api/research/presets' && request.method === 'GET') {
        return await handleResearchPresets();
      }
      if (pathname === '/api/research/status' && request.method === 'GET') {
        return await handleResearchStatus(request, env);
      }
      if (pathname === '/api/research/search' && request.method === 'POST') {
        return await handleResearchSearch(request, env);
      }
      if (pathname === '/api/research/scan' && request.method === 'POST') {
        return await handleResearchScan(request, env);
      }
      if (pathname === '/api/research/draft-template' && request.method === 'POST') {
        return await handleResearchDraftTemplate(request, env);
      }
      if (pathname === '/api/public/templates' && request.method === 'GET') {
        const result = await publicTemplates(url, env);
        return json(result.body, { status: result.status, headers: { 'cache-control': 'public, max-age=300' } });
      }
      if (pathname === '/api/paper-suggest' && request.method === 'POST') {
        // Public "Add a paper" on /papers → a candidate in Admin → 论文库.
        const body = await request.json().catch(() => ({}));
        const result = await suggestPaper(env, body, {
          putPdf: async (key, bytes) => {
            const backend = getR2Backend(env);
            if (!backend || !env.R2_PUBLIC_URL) throw new Error('File storage is not configured.');
            await backend.put(key, bytes, 'application/pdf');
            return `${publicBaseUrl(env)}/${key}`;
          },
        });
        return json(result, { status: result.success ? 200 : (result.status || 400) });
      }
      if (pathname === '/api/template-request' && request.method === 'POST') {
        const body = await request.json();
        const result = await createPaperTemplateRequest(body, env);
        return json(result, { status: result.success ? 200 : (result.status || 400) });
      }
      if (pathname === '/api/template-request/upload' && request.method === 'POST') {
        // Guest upload for "Add a template for your paper" (no account): raw file body,
        // metadata in the query string, editKey in a header. The key is built server-side.
        const backend = getR2Backend(env);
        if (!backend || !env.R2_PUBLIC_URL) {
          return json({ success: false, error: r2NotConfiguredError(env) }, { status: 503 });
        }
        const kind = url.searchParams.get('kind') || '';
        const contentType = (request.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim();
        if (kind === 'dataset' && !contentType.startsWith('image/')) {
          return json({ success: false, error: 'Dataset files must be images' }, { status: 400 });
        }
        const declared = Number(request.headers.get('content-length') || 0);
        const meta = {
          templateId: url.searchParams.get('templateId'),
          editKey: request.headers.get('x-edit-key'),
          kind,
          name: url.searchParams.get('name'),
          index: url.searchParams.get('index'),
        };
        // Check with the declared size first so an oversized body is refused before it is read.
        let check = await prepareGuestTemplateUpload({ ...meta, size: declared || 1 }, env);
        if (!check.success) return json(check, { status: check.status || 400 });
        const bytes = await request.arrayBuffer();
        if (bytes.byteLength !== declared) {
          check = await prepareGuestTemplateUpload({ ...meta, size: bytes.byteLength }, env);
          if (!check.success) return json(check, { status: check.status || 400 });
        }
        await backend.put(check.key, bytes, contentType);
        return json({ success: true, url: `${publicBaseUrl(env)}/${check.key}`, key: check.key });
      }
      if (pathname === '/api/template-request' && request.method === 'PATCH') {
        const body = await request.json();
        const result = await attachPaperTemplateImages(body, env);
        return json(result, { status: result.success ? 200 : (result.status || 400) });
      }
      if (pathname === '/api/welcome-email' && request.method === 'POST') {
        const auth = await getUserFromBearer(request, env);
        if (!auth?.user?.id) return json({ sent: false, reason: 'no-user' }, { status: 401 });
        const body = await request.json().catch(() => ({}));
        return json(await sendWelcomeEmail(env, { user: auth.user, language: body?.language }));
      }
      if (pathname === '/api/survey-design-request' && request.method === 'POST') {
        const body = await request.json();
        const result = await createSurveyDesignRequest(body, env);
        return json(result, { status: result.success ? 200 : (result.status || 400) });
      }
      if (pathname === '/api/survey-design-request' && request.method === 'PATCH') {
        const body = await request.json();
        const result = await attachSurveyDesignFiles(body, env);
        return json(result, { status: result.success ? 200 : (result.status || 400) });
      }

      // Anything else: defer to the static React app served as Workers Assets.
      // The binding is named ASSETS by default; if a custom name is configured
      // in wrangler.jsonc, prefer that and fall back to ASSETS.
      const assets = env.ASSETS || env.assets;
      // Participant links get the survey's own title, introduction and image in chat link previews.
      const shareCardResponse = await handleShareCard(request, env, ctx, { supabaseRest, assets })
        .catch((error) => { console.warn('[share card]', error?.message || error); return null; });
      if (shareCardResponse) return shareCardResponse;
      if (assets && typeof assets.fetch === 'function') {
        // The file; for one of the router's addresses the app's page; for a build file that is not
        // there a 404 (never the app's page kept for a year as that file).
        return serveFromBuild(request, assets);
      }
      return new Response('Not found', { status: 404 });
    } catch (error) {
      return json({ success: false, error: error.message || String(error) }, { status: 500 });
    }
  },

  async queue(batch, env) {
    if (batch.queue === 'sp-agent-runs') {
      await processAgentQueue(batch, env);
      return;
    }
    await handleBenchQueueBatch(batch, env);
  },

  // Weekly (wrangler.jsonc triggers.crons, docs/scheduled-jobs.md): new and
  // older (backfill, one year per week) papers go into the paper library as
  // "candidate"; nothing is published.
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runWeeklyPaperScan(env).then(
      (result) => console.log('[weekly paper scan]', JSON.stringify({ ...result, warnings: result.warnings.slice(0, 10) })),
      (error) => console.error('[weekly paper scan] failed', error?.message || error),
    ));
  },
};
