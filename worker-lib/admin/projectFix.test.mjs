/**
 * admin_project_fix_page: an admin fixes the page of another user's study (draft only, kept, logged).
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { baseEnv, callTool, fakeSupabase, projectRow } from '../mcp/fakePlatform.testkit.mjs';

let db = null;
afterEach(() => { db?.restore(); db = null; });

const OLD = '<!doctype html><html><head><title>Walk</title></head><body><script>var IDS = ["a", "a"]; localStorage.setItem("answers", "{}");</script></body></html>';
const NEW = '<!doctype html><html><head><title>Walk</title></head><body><script>var IDS = ["a", "b"]; localStorage.setItem("answers", "{}");</script></body></html>';
const STAMP = '2026-12-23T09:02:54.016Z';

function world(extra = {}) {
  return fakeSupabase({
    projects: [projectRow({
      id: 'proj_user_1',
      user_id: 'someone',
      draft_updated_at: STAMP,
      survey_config_draft: { title: 'Walk', pages: [], spSite: { id: 'site-1', html: OLD, convertedFrom: 'index.html', writtenBy: 'assistant', mediaFolders: ['streets'] } },
      survey_config: { title: 'Walk', pages: [], spSite: { id: 'site-1', html: OLD, convertedFrom: 'index.html', writtenBy: 'assistant', mediaFolders: ['streets'] } },
      ...extra,
    })],
    admins: [{ user_id: 'admin-1' }],
    extraTables: { audit_events: [] },
  });
}

const fix = (env, args, userId = 'admin-1') => callTool(env, 'admin_project_fix_page', {
  projectId: 'proj_user_1', expectedDraftUpdatedAt: STAMP, reason: 'consent screen led back to itself', confirm: true, ...args,
}, { userId });

describe('admin_project_fix_page', () => {
  it('is refused to anyone who is not a platform admin, even the owner', async () => {
    db = world();
    const res = await fix(baseEnv(), { html: NEW }, 'someone');
    assert.equal(res.isError, true);
    assert.equal(res.body.code, 'ADMIN_ONLY');
    assert.equal(db.tables.projects[0].survey_config_draft.spSite.html, OLD);
  });

  it('needs confirm, a reason and the draft stamp', async () => {
    db = world();
    const env = baseEnv();
    assert.equal((await fix(env, { html: NEW, confirm: false })).body.code, 'CONFIRM_REQUIRED');
    assert.match((await fix(env, { html: NEW, reason: ' ' })).body.error, /reason/);
    assert.match((await fix(env, { html: NEW, expectedDraftUpdatedAt: '' })).body.error, /expectedDraftUpdatedAt/);
    assert.equal(db.tables.projects[0].survey_config_draft.spSite.html, OLD);
  });

  it('replaces the draft page as the owner, keeps the old page, logs it, never publishes, and can take it back', async () => {
    db = world();
    const env = baseEnv();
    const res = await fix(env, { html: NEW });
    assert.equal(res.isError, false, JSON.stringify(res.body));
    assert.equal(res.body.changed, true);
    assert.equal(res.body.published, false);
    const row = db.tables.projects[0];
    assert.equal(row.user_id, 'someone');
    assert.ok(row.survey_config_draft.spSite.html.includes('["a", "b"]'));
    // Studio treats the page as before, and the folders it was linked to stay.
    assert.equal(row.survey_config_draft.spSite.writtenBy, 'assistant');
    assert.deepEqual(row.survey_config_draft.spSite.mediaFolders, ['streets']);
    assert.equal(row.last_writer.tool, 'admin_project_fix_page');
    assert.ok(!row.published_version);
    // The old page is kept under the backup key.
    assert.match(res.body.backupKey, /^_admin-fixes\/proj_user_1\/.+\.html$/);
    const kept = await env.R2_BUCKET.get(res.body.backupKey);
    assert.equal(new TextDecoder().decode(new Uint8Array(await kept.arrayBuffer())), OLD);
    // Logged with the reason.
    const log = db.tables.audit_events.find((e) => e.action === 'admin.write');
    assert.equal(log.user_id, 'admin-1');
    assert.equal(log.project_id, 'proj_user_1');
    assert.match(log.metadata.reason, /consent/);
    assert.equal(log.metadata.backupKey, res.body.backupKey);

    const back = await fix(env, { restoreKey: res.body.backupKey, expectedDraftUpdatedAt: res.body.draftUpdatedAt, reason: 'take the fix back' });
    assert.equal(back.isError, false, JSON.stringify(back.body));
    assert.ok(db.tables.projects[0].survey_config_draft.spSite.html.includes('["a", "a"]'));
  });

  it('never overwrites an edit the owner made since the admin read the draft', async () => {
    db = world({ draft_updated_at: '2026-12-23T10:00:00.000Z' });
    const res = await fix(baseEnv(), { html: NEW });
    assert.equal(res.isError, true);
    assert.equal(db.tables.projects[0].survey_config_draft.spSite.html, OLD);
    assert.equal(db.tables.audit_events.filter((e) => e.action === 'admin.write').length, 0);
  });

  it('refuses a backup key of another project', async () => {
    db = world();
    const res = await fix(baseEnv(), { restoreKey: '_admin-fixes/proj_other_9/x.html' });
    assert.equal(res.body.code, 'BAD_RESTORE_KEY');
  });
});

describe('admin_watch', () => {
  const recent = () => new Date(Date.now() - 10 * 60000).toISOString();
  const old = () => new Date(Date.now() - 5 * 3600000).toISOString();
  function watchWorld() {
    return fakeSupabase({
      projects: [
        projectRow({ id: 'proj_user_1', user_id: 'someone-1234', name: 'Their study', updated_at: recent(), draft_updated_at: recent(), survey_config_draft: { pages: [], spSite: { id: 's1', html: OLD, writtenBy: 'assistant' } } }),
        projectRow({ id: 'proj_mine_1', user_id: 'admin-1', name: 'Mine', updated_at: recent(), draft_updated_at: recent(), survey_config_draft: { pages: [], spSite: { id: 's2', html: OLD } } }),
        projectRow({ id: 'proj_old_1', user_id: 'someone-1234', name: 'Old', updated_at: old(), draft_updated_at: old(), survey_config_draft: { pages: [], spSite: { id: 's3', html: OLD } } }),
      ],
      admins: [{ user_id: 'admin-1' }],
      extraTables: { audit_events: [], ai_runs: [], ai_session_events: [], site_feedback: [] },
    });
  }

  it('lists only other users\' pages changed in the window, with a link that gives the draft page to admins only', async () => {
    db = watchWorld();
    const env = baseEnv({ MCP_TRANSFER_SECRET: 'test-transfer-secret-0123456789abcdef' });
    const res = await callTool(env, 'admin_watch', { hours: 1 }, { userId: 'admin-1' });
    assert.equal(res.isError, false, JSON.stringify(res.body));
    assert.equal(res.body.quiet, false);
    assert.deepEqual(res.body.changedPages.map((p) => p.projectId), ['proj_user_1']);
    assert.equal(res.body.changedPages[0].writtenBy, 'assistant');
    const { handleMcpTransferRoutes } = await import('../mcp/transferRoutes.mjs');
    const page = await handleMcpTransferRoutes(new Request(res.body.changedPages[0].pageUrl), env);
    assert.equal(page.status, 200);
    assert.equal(await page.text(), OLD);
    // Leave the excluded account out: nothing left.
    const quiet = await callTool(env, 'admin_watch', { hours: 1, exclude: ['someone-1234'] }, { userId: 'admin-1' });
    assert.equal(quiet.body.quiet, true);
    // Not an admin: refused.
    const denied = await callTool(env, 'admin_watch', {}, { userId: 'someone-1234' });
    assert.equal(denied.body.code, 'ADMIN_ONLY');
  });
});
