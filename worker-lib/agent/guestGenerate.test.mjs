import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildExampleSite } from '../../src/lib/spScheme.js';
import {
  claimGuestTry,
  guestRoute,
  handleGuestGenerate,
  GUEST_MAX_REQUEST_CHARS,
  visitorAddress,
  visitorHash,
  handleGuestEvent,
  noteGuestOutcome,
} from './guestGenerate.mjs';
import { usageRow } from './usageLog.mjs';

const GOOD = buildExampleSite().trim();
const ROUTE = { apiKey: 'sk', provider: 'deepseek', baseUrl: 'https://x', model: 'deepseek-flash', modelRecord: { maxTokens: 8000 } };
const req = (ip = '1.2.3.4') => new Request('https://sp-survey.org/api/agent/sp-scheme/guest-generate', { method: 'POST', headers: { 'cf-connecting-ip': ip } });

function deps({ answers = [`Done.\n\`\`\`html\n${GOOD}\n\`\`\``, 'OK'], used = 1, claimError = null } = {}) {
  const calls = { chat: 0, claim: [], notes: [] };
  return {
    calls,
    deps: {
      guestRoute: async () => ROUTE,
      claim: async (_env, hash) => {
        calls.claim.push(hash);
        if (claimError) throw claimError;
        return { allowed: true, used };
      },
      chat: async () => ({ content: answers[Math.min(calls.chat++, answers.length - 1)] }),
      loadSampleLibrary: async () => [],
      note: async (_env, field, seconds) => { calls.notes.push([field, typeof seconds]); },
    },
  };
}

describe('guest generate', () => {
  it('writes a page for a visitor and says how many tries are left', async () => {
    const { deps: d, calls } = deps();
    const out = await handleGuestGenerate({}, req(), { request: 'Compare two street photos for safety' }, d);
    assert.equal(out.success, true);
    assert.match(out.html, /<html/i);
    assert.equal(out.triesLeft, 4);
    assert.equal(calls.claim.length, 1);
    assert.match(calls.claim[0], /^[0-9a-f]{32}$/);
  });

  it('changes the page the visitor sees', async () => {
    const seen = [];
    const { deps: d } = deps();
    const chat = d.chat;
    d.chat = async (options) => { seen.push(options.messages[1].content); return chat(options); };
    await handleGuestGenerate({}, req(), { request: 'Make it 10 pairs', currentHtml: GOOD }, d);
    assert.ok(seen[0].includes('Make it 10 pairs'));
    assert.ok(seen[0].includes(GOOD.slice(0, 200)));
    await assert.rejects(handleGuestGenerate({}, req(), { request: 'x', currentHtml: 'x'.repeat(200001) }, d), { status: 400 });
  });

  it('counts nothing and calls no model for an empty or too long description', async () => {
    const { deps: d, calls } = deps();
    await assert.rejects(handleGuestGenerate({}, req(), { request: '  ' }, d), { status: 400 });
    await assert.rejects(handleGuestGenerate({}, req(), { request: 'x'.repeat(GUEST_MAX_REQUEST_CHARS + 1) }, d), { status: 400 });
    assert.equal(calls.claim.length, 0);
    assert.equal(calls.chat, 0);
  });

  it('stops before the model when the limit is reached', async () => {
    const limit = Object.assign(new Error('used up'), { status: 429, code: 'GUEST_VISITOR_LIMIT' });
    const { deps: d, calls } = deps({ claimError: limit });
    await assert.rejects(handleGuestGenerate({}, req(), { request: 'a study' }, d), { status: 429 });
    assert.equal(calls.chat, 0);
  });

  it('returns no page when the AI never writes one that passes', async () => {
    const { deps: d } = deps({ answers: ['no page here'] });
    await assert.rejects(handleGuestGenerate({}, req(), { request: 'a study' }, d), { status: 422, code: 'GUEST_PAGE_FAILED' });
  });

  it('notes how each try ended, and nothing for a try that never started', async () => {
    const good = deps();
    await handleGuestGenerate({}, req(), { request: 'a study' }, good.deps);
    assert.deepEqual(good.calls.notes, [['ok', 'number']]);
    const bad = deps({ answers: ['no page here'] });
    await assert.rejects(handleGuestGenerate({}, req(), { request: 'a study' }, bad.deps), { status: 422 });
    assert.deepEqual(bad.calls.notes, [['failed', 'number']]);
    const limit = deps({ claimError: Object.assign(new Error('used up'), { status: 429 }) });
    await assert.rejects(handleGuestGenerate({}, req(), { request: 'a study' }, limit.deps), { status: 429 });
    assert.deepEqual(limit.calls.notes, []);
  });

  it('the outcome counter never throws, and only a save click is counted as an event', async () => {
    await noteGuestOutcome({}, 'ok', 12, { rest: async () => { throw new Error('PGRST202'); } });
    const sent = [];
    await noteGuestOutcome({}, 'ok', 31.4, { rest: async (_env, call) => { sent.push(call.body); } });
    assert.deepEqual(sent, [{ p_field: 'ok', p_seconds: 31 }]);
    const noted = [];
    const note = async (_env, field) => { noted.push(field); };
    assert.deepEqual(await handleGuestEvent({}, { event: 'save_click' }, { note }), { success: true });
    assert.deepEqual(await handleGuestEvent({}, { event: 'ok' }, { note }), { success: true });
    assert.deepEqual(noted, ['save_click']);
  });

  it('the counter: refuses when the database says so, and fails closed without it', async () => {
    await assert.rejects(claimGuestTry({}, 'h', { rest: async () => ({ allowed: false, reason: 'visitor' }) }), { status: 429, code: 'GUEST_VISITOR_LIMIT' });
    await assert.rejects(claimGuestTry({}, 'h', { rest: async () => ({ allowed: false, reason: 'day' }) }), { status: 429, code: 'GUEST_DAY_LIMIT' });
    await assert.rejects(claimGuestTry({}, 'h', { rest: async () => { throw new Error('PGRST202'); } }), { status: 503 });
    assert.deepEqual(await claimGuestTry({}, 'h', { rest: async () => ({ allowed: true, used: 1 }) }), { allowed: true, used: 1 });
  });

  it('uses the first free-model route on the sharing admin\'s key, and none when nothing is shared', async () => {
    const seen = [];
    const route = await guestRoute({}, {
      loadSubsidy: async () => ({ donor_user_id: 'admin', allowed_routes: [{ provider: 'deepseek', model: 'deepseek-flash' }, { provider: 'qwen', model: 'q' }] }),
      resolveRoute: async (_env, user, provider, model) => { seen.push([user, provider, model]); return { ...ROUTE }; },
    });
    assert.deepEqual(seen, [['admin', 'deepseek', 'deepseek-flash']]);
    assert.equal(route.meter.guest, true);
    assert.equal(route.meter.feature, 'guest-page');
    await assert.rejects(guestRoute({}, { loadSubsidy: async () => null }), { status: 503 });
  });

  it('hashes the visitor per day and never keeps the address', async () => {
    const a = await visitorHash('1.2.3.4', '2026-12-14', 's');
    assert.equal(a, await visitorHash('1.2.3.4', '2026-12-14', 's'));
    assert.notEqual(a, await visitorHash('1.2.3.4', '2026-12-15', 's'));
    assert.ok(!a.includes('1.2.3.4'));
  });

  it('counts an IPv6 visitor by their network, since devices change the rest often', () => {
    assert.equal(visitorAddress('2001:db8:85a3:12:aaaa:bbbb:cccc:1'), '2001:db8:85a3:12::/64');
    assert.equal(visitorAddress('2001:DB8:85A3:0012:1111:2222:3333:4444'), '2001:db8:85a3:12::/64');
    assert.equal(visitorAddress('2001:db8::1'), '2001:db8:0:0::/64');
    assert.equal(visitorAddress('203.0.113.7'), '203.0.113.7');
    assert.equal(visitorAddress(''), 'unknown');
  });

  it('logs the free model cost of a guest try with no user', () => {
    const row = usageRow({ guest: true, source: 'subsidy', keyOwnerId: 'admin', feature: 'guest-page', projectId: 'guest' }, { provider: 'deepseek', model: 'm' }, { prompt_tokens: 10, completion_tokens: 5 });
    assert.equal(row.user_id, null);
    assert.equal(row.key_owner_id, 'admin');
    assert.equal(row.feature, 'guest-page');
    assert.equal(usageRow({}, {}, { prompt_tokens: 10 }), null);
  });
});
