// Public health check: GET /api/health (docs/status-page.md).
//
// An outside monitor (UptimeRobot) calls it every 5 minutes and emails the
// admin when it does not answer 200. Each call really checks the database,
// media storage, the Assistant queue and the shared free model.
//
// Cheap and safe:
// - The whole answer is reused for 60 s, so a burst of calls costs one check.
// - The free model gets one tiny call at most every 30 min (per data centre).
// - The answer holds only ok / slow / down, times and short codes: no keys,
//   no user data, no error text from other services.

const RESULT_TTL_MS = 60 * 1000;
const MODEL_TTL_MS = 30 * 60 * 1000;
const CHECK_TIMEOUT_MS = 8000;
const MODEL_TIMEOUT_MS = 20000;
// Slower than this counts as "slow"; the monitor is told the site is down.
const SLOW_MS = { database: 3000, storage: 3000 };
// A run still waiting this long means nothing is taking runs off the queue.
const QUEUE_STUCK_MS = 10 * 60 * 1000;
const QUEUE_LOOKBACK_MS = 2 * 60 * 60 * 1000;

const CACHE_URL = 'https://health.sp-survey.internal/api/health';
const MODEL_CACHE_URL = 'https://health.sp-survey.internal/api/health/model';

const memory = { result: null, model: null };

const PARTS = { database: 'database', storage: 'storage', queue: 'queue', model: 'freeModel' };

function timeout(ms, label) {
  let timer;
  const promise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`${label} timed out`), { code: 'timeout' })), ms);
  });
  return { promise, clear: () => clearTimeout(timer) };
}

/** Runs one check; returns { status, ms, code? }. Never throws. */
export async function timedCheck(fn, { slowMs = 0, timeoutMs = CHECK_TIMEOUT_MS, label = 'check' } = {}) {
  const started = Date.now();
  const limit = timeout(timeoutMs, label);
  try {
    const extra = await Promise.race([fn(), limit.promise]);
    const ms = Date.now() - started;
    if (extra && extra.status) return { ...extra, ms };
    return { status: slowMs && ms > slowMs ? 'slow' : 'ok', ms };
  } catch (error) {
    const code = error?.code === 'timeout' ? 'timeout' : 'error';
    return { status: 'down', ms: Date.now() - started, code };
  } finally {
    limit.clear();
  }
}

/** Overall answer from the parts: any part not "ok" makes the site not ok. */
export function overallStatus(components) {
  const values = Object.values(components).map((c) => c?.status);
  if (values.includes('down')) return 'down';
  if (values.includes('slow')) return 'slow';
  return 'ok';
}

async function cacheGet(url) {
  try {
    const cache = globalThis.caches?.default;
    if (!cache) return null;
    const hit = await cache.match(url);
    return hit ? await hit.json() : null;
  } catch {
    return null;
  }
}

async function cachePut(url, body, ttlMs) {
  try {
    const cache = globalThis.caches?.default;
    if (!cache) return;
    await cache.put(url, new Response(JSON.stringify(body), {
      headers: {
        'content-type': 'application/json',
        'cache-control': `max-age=${Math.max(1, Math.floor(ttlMs / 1000))}`,
      },
    }));
  } catch {
    // Cache is a saving only.
  }
}

function fresh(entry, ttlMs, now) {
  return entry && typeof entry.at === 'number' && now - entry.at < ttlMs;
}

async function remembered(key, url, ttlMs, now) {
  if (fresh(memory[key], ttlMs, now)) return memory[key];
  const cached = await cacheGet(url);
  if (fresh(cached, ttlMs, now)) {
    memory[key] = cached;
    return cached;
  }
  return null;
}

/**
 * deps:
 *  - db(): resolves when a tiny database read works
 *  - storage(): resolves when media storage answers
 *  - queue(): { configured, stuck } — stuck = a run waiting > 10 min
 *  - model(): resolves after one tiny call to the free model;
 *             returns { status: 'not_configured' } when there is none
 */
export async function runHealthChecks(deps, { now = Date.now() } = {}) {
  const [database, storage, queue] = await Promise.all([
    timedCheck(deps.db, { slowMs: SLOW_MS.database, label: 'database' }),
    timedCheck(deps.storage, { slowMs: SLOW_MS.storage, label: 'storage' }),
    timedCheck(async () => {
      const q = await deps.queue();
      if (!q?.configured) return { status: 'down', code: 'not_configured' };
      if (q.stuck) return { status: 'down', code: 'runs_waiting_over_10_min' };
      return null;
    }, { label: 'queue' }),
  ]);

  let model = await remembered('model', MODEL_CACHE_URL, MODEL_TTL_MS, now);
  if (!model) {
    const checked = await timedCheck(deps.model, { timeoutMs: MODEL_TIMEOUT_MS, label: 'model' });
    model = { ...checked, at: now };
    // "Not configured" is cheap to ask again (and may be a database hiccup).
    if (model.status !== 'not_configured') {
      memory.model = model;
      await cachePut(MODEL_CACHE_URL, model, MODEL_TTL_MS);
    }
  }
  const freeModel = {
    status: model.status,
    ms: model.ms,
    ...(model.code ? { code: model.code } : {}),
    checkedAt: new Date(model.at).toISOString(),
  };

  const components = { database, storage, queue, freeModel };
  // "Not configured" free model is not an outage.
  const counted = { ...components };
  if (freeModel.status === 'not_configured') delete counted.freeModel;
  return {
    status: overallStatus(counted),
    checkedAt: new Date(now).toISOString(),
    components,
  };
}

/** GET /api/health — 200 when everything is ok, 503 otherwise. */
export async function handleHealth(request, deps, { now = Date.now() } = {}) {
  let result = await remembered('result', CACHE_URL, RESULT_TTL_MS, now);
  if (!result) {
    result = { ...(await runHealthChecks(deps, { now })), at: now };
    memory.result = result;
    await cachePut(CACHE_URL, result, RESULT_TTL_MS);
  }
  const { at, ...body } = result;
  // ?part=database|storage|queue|model: answer for that one part, so the
  // status page can show one row per part.
  const part = new URL(request.url).searchParams.get('part');
  let ok = body.status === 'ok';
  if (part) {
    const key = PARTS[part];
    if (!key) {
      return new Response(JSON.stringify({ error: 'unknown part', parts: Object.keys(PARTS) }), {
        status: 400,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      });
    }
    const status = body.components[key]?.status;
    ok = status === 'ok' || status === 'not_configured';
    body.part = { name: part, status };
  }
  return new Response(JSON.stringify(body, null, 2), {
    status: ok ? 200 : 503,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
    },
  });
}

export function resetHealthMemoryForTests() {
  memory.result = null;
  memory.model = null;
}

// ── real checks (wired in worker.js) ─────────────────────────────────────────

export function healthDeps(env, { supabaseRest, r2Backend }) {
  return {
    db: () => supabaseRest(env, {
      path: '/rest/v1/admins',
      serviceRole: true,
      query: '?select=user_id&limit=1',
    }),
    storage: async () => {
      const backend = r2Backend();
      if (!backend) throw Object.assign(new Error('storage not configured'), { code: 'error' });
      await backend.probe();
    },
    queue: async () => {
      const configured = Boolean(env.AGENT_QUEUE?.send);
      if (!configured) return { configured };
      const t = Date.now();
      const since = new Date(t - QUEUE_LOOKBACK_MS).toISOString();
      const before = new Date(t - QUEUE_STUCK_MS).toISOString();
      const rows = await supabaseRest(env, {
        path: '/rest/v1/ai_runs',
        serviceRole: true,
        query: `?select=id&status=eq.queued&created_at=gte.${encodeURIComponent(since)}&created_at=lt.${encodeURIComponent(before)}&limit=1`,
      });
      return { configured, stuck: Array.isArray(rows) && rows.length > 0 };
    },
    model: async () => {
      const { loadActiveSubsidy, normalizeSubsidyRoutes } = await import('./agent/subsidy.mjs');
      const subsidy = await loadActiveSubsidy(env);
      const route = subsidy ? normalizeSubsidyRoutes(subsidy.allowed_routes)[0] : null;
      if (!route) return { status: 'not_configured' };
      const { benchRoute } = await import('./agent/modelBench.mjs');
      const { chatCompletions } = await import('./agent/runtime/providers.mjs');
      // The key owner's own route: the same key and model users get for free.
      const r = await benchRoute(env, subsidy.donor_user_id, route.provider, route.model);
      await chatCompletions({
        apiKey: r.apiKey,
        provider: r.provider,
        baseUrl: r.baseUrl,
        model: r.model,
        modelRecord: r.modelRecord,
        protocol: r.protocol,
        compat: r.compat,
        extra: r.extra,
        retryPolicy: { maxRetries: 0, initialMs: 0, maxMs: 0, jitter: 0 },
        signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
        temperature: 0,
        // Room for a thinking model to think first; the reply itself is one word.
        maxTokens: 1024,
        messages: [{ role: 'user', content: 'Reply with OK.' }],
      });
      // Works, but turns itself off within 7 days: say so (the hourly check tells the admin).
      const end = subsidy.expires_at ? Date.parse(subsidy.expires_at) : NaN;
      const daysLeft = Number.isFinite(end) ? Math.ceil((end - Date.now()) / 86400000) : Infinity;
      return daysLeft <= 7 ? { status: 'ok', code: `turns_off_in_${daysLeft}_days` } : null;
    },
  };
}
