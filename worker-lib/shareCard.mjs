// Link previews for participant links (/s/{slug} and /survey?project={id}), template try links
// (/templates/{id}) and shared papers (/papers?paper={id}).
//
// Chat apps (Slack, WeChat, Telegram, X, LinkedIn…) never run the React app: they read the
// <title> and og:/twitter: tags of the HTML they download. Without this, every participant link
// showed the platform's own card ("SP-Survey · Streetscape Perception Survey" + the platform
// cover). Here the Worker puts the survey's own title, introduction and first image into the
// page head; "SP-Survey" stays as the site name. Any failure serves the page unchanged.

const MAX_TITLE = 90;
const MAX_DESCRIPTION = 200;
const CACHE_SECONDS = 300;
const LOOKUP_TIMEOUT_MS = 2500;
const DEFAULT_IMAGE_PATH = '/og-cover.jpg';
const PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const TEMPLATE_ID_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Which survey, template or paper a request is for, or null when the page has no card of its own. */
export function shareTargetFromUrl(url) {
  const u = typeof url === 'string' ? new URL(url) : url;
  const templateMatch = u.pathname.match(/^\/templates\/([^/]+)\/?$/);
  if (templateMatch) {
    let id = '';
    try { id = decodeURIComponent(templateMatch[1]).trim(); } catch { return null; }
    if (!TEMPLATE_ID_RE.test(id)) return null;
    return { kind: 'template', value: id, canonical: `${u.origin}/templates/${encodeURIComponent(id)}` };
  }
  if ((u.pathname === '/papers' || u.pathname === '/papers/') && u.searchParams.get('paper')) {
    const id = String(u.searchParams.get('paper') || '').trim().toLowerCase();
    if (!UUID_RE.test(id)) return null;
    return { kind: 'paper', value: id, canonical: `${u.origin}/papers?paper=${id}` };
  }
  const slugMatch = u.pathname.match(/^\/s\/([^/]+)\/?$/);
  if (slugMatch) {
    let slug = '';
    try { slug = decodeURIComponent(slugMatch[1]).trim().toLowerCase(); } catch { return null; }
    if (slug.length < 2 || slug.length > 40 || !SLUG_RE.test(slug)) return null;
    return { kind: 'slug', value: slug, canonical: `${u.origin}/s/${slug}` };
  }
  if (u.pathname === '/survey' || u.pathname === '/survey/') {
    const id = String(u.searchParams.get('project') || '').trim();
    if (!PROJECT_ID_RE.test(id)) return null;
    return { kind: 'project', value: id, canonical: `${u.origin}/survey?project=${encodeURIComponent(id)}` };
  }
  return null;
}

/** A survey title or description may be a plain string or a {default, zh, …} object. */
export function plainText(value) {
  let text = value;
  if (text && typeof text === 'object') {
    text = text.default ?? text.en ?? Object.values(text).find((v) => typeof v === 'string') ?? '';
  }
  if (typeof text !== 'string') return '';
  return text
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function clip(text, max) {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

const hasCjk = (text) => /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(text);

function imageUrlFrom(entry, env) {
  if (!entry) return '';
  const raw = typeof entry === 'string' ? entry : (entry.url || entry.src || entry.key || '');
  if (typeof raw !== 'string' || !raw) return '';
  if (/^https:\/\//i.test(raw)) return raw;
  if (/^(data|blob|http):/i.test(raw)) return '';
  const base = String(env?.R2_PUBLIC_URL || '').replace(/\/+$/, '');
  return base ? `${base}/${raw.replace(/^\/+/, '')}` : '';
}

/**
 * The card for one project row: { title, description, image, imageIsCover }.
 * Row fields come from lookupProjectRow (title/description of the version participants get,
 * and its first library image).
 */
export function buildShareCard(row, env, origin) {
  const name = plainText(row?.name);
  const title = clip(plainText(row?.config_title) || name || 'SP-Survey', MAX_TITLE);
  const intro = plainText(row?.config_description) || plainText(row?.description);
  const zh = hasCjk(`${title} ${intro}`);
  const fallbacks = {
    template: zh ? 'SP-Survey 模板：打开链接就能从头做一遍，回答不会被记录。' : 'An SP-Survey template. Open the link to try it; answers are not recorded.',
    paper: zh ? 'SP-Survey 论文库里的一篇论文。' : 'A paper in the SP-Survey paper library.',
  };
  const fallback = fallbacks[row?.kind] || (zh ? '一项在 SP-Survey 上进行的调查，点击链接参与。' : 'A survey on SP-Survey. Open the link to take part.');
  const description = clip(intro || fallback, MAX_DESCRIPTION);
  const surveyImage = imageUrlFrom(row?.first_image, env);
  return {
    title,
    description,
    image: surveyImage || `${origin}${DEFAULT_IMAGE_PATH}`,
    imageIsCover: !surveyImage,
    lang: zh ? 'zh' : 'en',
  };
}

const escapeAttr = (s) => String(s)
  .replace(/&/g, '&amp;')
  .replace(/"/g, '&quot;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;');

/** Replace the platform's title/description/og/twitter tags with the survey's own. */
export function applyShareCard(html, card, canonicalUrl) {
  const stripped = String(html)
    .replace(/<meta\b[^>]*\b(?:name|property)=["']?(?:description|og:[^"'\s>]*|twitter:[^"'\s>]*)["']?[^>]*>\s*/gi, '')
    .replace(/<title>[\s\S]*?<\/title>\s*/i, '');
  const t = escapeAttr(card.title);
  const d = escapeAttr(card.description);
  const img = escapeAttr(card.image);
  const tags = [
    `<title>${t}</title>`,
    `<meta name="description" content="${d}">`,
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="SP-Survey">',
    `<meta property="og:title" content="${t}">`,
    `<meta property="og:description" content="${d}">`,
    `<meta property="og:url" content="${escapeAttr(canonicalUrl)}">`,
    `<meta property="og:image" content="${img}">`,
    ...(card.imageIsCover ? ['<meta property="og:image:width" content="1200">', '<meta property="og:image:height" content="630">'] : []),
    `<meta property="og:image:alt" content="${t}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${t}">`,
    `<meta name="twitter:description" content="${d}">`,
    `<meta name="twitter:image" content="${img}">`,
  ].join('');
  if (!/<\/head>/i.test(stripped)) return html;
  return stripped.replace(/<\/head>/i, `${tags}</head>`);
}

/** Reads only the few fields the card needs (never the page HTML itself). */
export async function lookupProjectRow(env, target, supabaseRest) {
  const select = [
    'id', 'name', 'description', 'release_managed',
    'pub_title:survey_config_published->title', 'pub_description:survey_config_published->description',
    'draft_title:survey_config_draft->title', 'draft_description:survey_config_draft->description',
    'base_title:survey_config->title', 'base_description:survey_config->description',
    'pub_image:published_media->preloadedImages->0', 'draft_image:preloaded_images->0',
  ].join(',');
  const filter = target.kind === 'slug'
    ? `public_slug=eq.${encodeURIComponent(target.value)}`
    : `id=eq.${encodeURIComponent(target.value)}`;
  const rows = await supabaseRest(env, {
    path: '/rest/v1/projects',
    serviceRole: true,
    query: `?select=${select}&${filter}&limit=1`,
  });
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return null;
  const published = row.release_managed === true;
  return {
    name: row.name,
    description: row.description,
    config_title: published ? row.pub_title : (row.draft_title ?? row.base_title),
    config_description: published ? row.pub_description : (row.draft_description ?? row.base_description),
    first_image: published ? row.pub_image : row.draft_image,
  };
}

/** A template try link: the linked paper's title (as in the library), its description, its cover. */
export async function lookupTemplateRow(env, target, supabaseRest) {
  const id = encodeURIComponent(target.value);
  const [templates, papers] = await Promise.all([
    supabaseRest(env, {
      path: '/rest/v1/templates',
      serviceRole: true,
      query: `?select=id,name,description,thumbnail_url,first_image:preloaded_images->0&id=eq.${id}&limit=1`,
    }),
    supabaseRest(env, {
      path: '/rest/v1/research_papers',
      serviceRole: true,
      query: `?select=title&template_id=eq.${id}&status=eq.approved&limit=1`,
    }).catch(() => []),
  ]);
  const row = Array.isArray(templates) ? templates[0] : null;
  if (!row) return null;
  const paper = Array.isArray(papers) ? papers[0] : null;
  const first = row.first_image && (row.first_image.type || 'image') === 'image' ? row.first_image : null;
  return {
    kind: 'template',
    name: row.name,
    config_title: paper?.title || row.name,
    config_description: row.description,
    first_image: row.thumbnail_url || first,
  };
}

/** A shared paper: its title, authors · year · journal, and its template's cover when it has one. */
export async function lookupPaperRow(env, target, supabaseRest) {
  const rows = await supabaseRest(env, {
    path: '/rest/v1/research_papers',
    serviceRole: true,
    query: `?select=title,authors,year,venue,template_id&id=eq.${encodeURIComponent(target.value)}&status=eq.approved&limit=1`,
  });
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return null;
  const authors = Array.isArray(row.authors) ? row.authors : [];
  const byline = [
    authors.length > 3 ? `${authors.slice(0, 3).join(', ')} et al.` : authors.join(', '),
    row.year, row.venue,
  ].filter(Boolean).join(' · ');
  let image = null;
  if (row.template_id) {
    const tpl = await lookupTemplateRow(env, { value: row.template_id }, supabaseRest).catch(() => null);
    image = tpl?.first_image || null;
  }
  return { kind: 'paper', name: row.title, config_title: row.title, config_description: byline, first_image: image };
}

function lookupRow(env, target, supabaseRest) {
  if (target.kind === 'template') return lookupTemplateRow(env, target, supabaseRest);
  if (target.kind === 'paper') return lookupPaperRow(env, target, supabaseRest);
  return lookupProjectRow(env, target, supabaseRest);
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Serve a participant link's (or template try link's, or shared paper's) HTML with its own preview tags.
 * Returns null when the request is not one of those page views.
 */
export async function handleShareCard(request, env, ctx, { supabaseRest, assets }) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  const url = new URL(request.url);
  const target = shareTargetFromUrl(url);
  if (!target || !assets || typeof assets.fetch !== 'function') return null;

  let page = await assets.fetch(request);
  // The SPA fallback normally answers; if it ever does not, serve the app shell itself.
  if (page.status === 404) page = await assets.fetch(new Request(new URL('/', url), { method: request.method, headers: request.headers }));
  const type = page.headers.get('content-type') || '';
  if (!page.ok || !type.includes('text/html')) return page;

  let card = null;
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const cacheKey = new Request(`${url.origin}/__share-card/${target.kind}/${encodeURIComponent(target.value)}`);
  try {
    const hit = cache ? await cache.match(cacheKey) : null;
    if (hit) {
      card = await hit.json();
    } else {
      const row = await withTimeout(lookupRow(env, target, supabaseRest), LOOKUP_TIMEOUT_MS);
      if (row) {
        card = buildShareCard(row, env, url.origin);
        if (cache) {
          const stored = new Response(JSON.stringify(card), {
            headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${CACHE_SECONDS}` },
          });
          const put = cache.put(cacheKey, stored);
          if (ctx?.waitUntil) ctx.waitUntil(put); else await put;
        }
      }
    }
  } catch (error) {
    console.warn('[share card] lookup failed', error?.message || error);
    card = null;
  }
  if (!card) return page;

  const html = applyShareCard(await page.text(), card, target.canonical);
  const headers = new Headers(page.headers);
  headers.delete('content-length');
  headers.delete('etag');
  headers.set('cache-control', 'no-cache');
  return new Response(request.method === 'HEAD' ? null : html, { status: page.status, headers });
}
