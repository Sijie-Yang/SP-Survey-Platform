import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleMcpTransferRoutes } from './transferRoutes.mjs';
import { signTransferToken } from './transferTokens.mjs';

const env = { SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret' };
const link = async (userId, kind = 'upload') => (await signTransferToken(env, kind === 'upload' ? { kind, userId, uploadId: 'up-1' } : { kind, userId, projectId: 'proj_1' }, 600)).token;
const post = (token, body = '<html>page</html>', method = 'POST') => new Request(`https://pr-7.example.workers.dev/api/mcp/page-walk/${token}`, { method, ...(method === 'POST' ? { body } : {}) });

describe('POST /api/mcp/page-walk/<token>', () => {
  it('walks the page for a platform admin, with the walk page of the address it was called at', async () => {
    const calls = [];
    const deps = { isPlatformAdmin: async (_env, id) => id === 'admin-1', walk: async (_env, html, options) => { calls.push({ html, options }); return { ran: true, verdict: 'passed', browserMs: 4200 }; } };
    const res = await handleMcpTransferRoutes(post(await link('admin-1')), env, deps);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, ran: true, verdict: 'passed', browserMs: 4200 });
    assert.deepEqual(calls, [{ html: '<html>page</html>', options: { origin: 'https://pr-7.example.workers.dev' } }]);
  });

  it('refuses anyone who is not an admin, and never starts a browser for them', async () => {
    let walked = 0;
    const deps = { isPlatformAdmin: async () => false, walk: async () => { walked += 1; return {}; } };
    const res = await handleMcpTransferRoutes(post(await link('user-2')), env, deps);
    assert.equal(res.status, 403);
    assert.equal((await res.json()).code, 'ADMIN_ONLY');
    assert.equal(walked, 0);
  });

  it('refuses a bad link, another kind of link, another method and an empty page', async () => {
    const deps = { isPlatformAdmin: async () => true, walk: async () => { throw new Error('must not run'); } };
    assert.equal((await handleMcpTransferRoutes(post('not-a-token'), env, deps)).status, 401);
    assert.equal((await handleMcpTransferRoutes(post(await link('admin-1', 'download')), env, deps)).status, 401);
    assert.equal((await handleMcpTransferRoutes(post(await link('admin-1'), '', 'GET'), env, deps)).status, 405);
    assert.equal((await handleMcpTransferRoutes(post(await link('admin-1'), '   '), env, deps)).status, 400);
  });

  it('leaves other paths to the rest of the Worker', async () => {
    assert.equal(await handleMcpTransferRoutes(new Request('https://sp-survey.org/api/health'), env), null);
  });
});
