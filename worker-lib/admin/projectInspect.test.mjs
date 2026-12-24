/* global globalThis */
/**
 * Admin read-only tools: admin_find_problems and admin_project_inspect.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { baseEnv, callTool, fakeSupabase, projectRow } from '../mcp/fakePlatform.testkit.mjs';
import { isWalkCheckMessage, runTimesByDay } from './projectInspect.mjs';

let db = null;
afterEach(() => { db?.restore(); db = null; });

const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();
const PAGE = '<!doctype html><html><body><script>SPSite.onReady(function(){ var m = SPSite.getMedia("streets"); SPSite.answer("q1", 1); SPSite.complete(); });</script></body></html>';

function world() {
  const other = projectRow({
    id: 'proj_other_1',
    user_id: 'someone',
    name: 'Their study',
    updated_at: daysAgo(1),
    release_managed: true,
    published_version: 2,
    published_at: daysAgo(5),
    draft_updated_at: daysAgo(1),
    survey_config_draft: { title: 'T', pages: [{ name: 'p1', elements: [{ type: 'custom', name: 'q1' }] }], spSite: { html: PAGE, mediaFolders: ['streets'] } },
    survey_config_published: { title: 'T', pages: [{ name: 'p1', elements: [{ type: 'custom', name: 'q1' }] }], spSite: { html: PAGE, mediaFolders: ['streets'] } },
    published_media: { preloadedImages: [{ name: 'a.jpg', url: 'https://m/a.jpg', key: 'someone/proj_other_1/parks/a.jpg' }] },
    preloaded_images: [{ name: 'a.jpg', url: 'https://m/a.jpg', key: 'someone/proj_other_1/parks/a.jpg' }],
  });
  const quiet = projectRow({ id: 'proj_ok_1', user_id: 'someone', name: 'Fine study', updated_at: daysAgo(2), published_at: daysAgo(10) });
  return fakeSupabase({
    projects: [other, quiet],
    admins: [{ user_id: 'admin-1' }],
    responses: [
      { id: 'r1', project_id: 'proj_ok_1', created_at: daysAgo(1), responses: { q1: 3 }, survey_metadata: {} },
      { id: 'r2', project_id: 'proj_other_1', created_at: daysAgo(3), responses: { q1: 1 }, survey_metadata: { practice_mode: true, practice_reason: 'preview_media_library' } },
    ],
    extraTables: {
      ai_runs: [
        { id: 'run-1', session_id: 's1', project_id: 'proj_other_1', user_id: 'someone', status: 'failed', assistant_mode: 'spscheme', model: 'm', error_summary: 'MODEL_TIMEOUT model did not answer', created_at: daysAgo(1) },
        { id: 'run-2', session_id: 's1', project_id: 'proj_other_1', user_id: 'someone', status: 'completed', assistant_mode: 'spscheme', model: 'm', created_at: daysAgo(1) },
      ],
      ai_session_events: [
        { id: 1, session_id: 's1', run_id: 'run-2', seq: 1, type: 'user.message', payload: { content: 'The platform walked through the page several times, with different choices. On one path the page stops at screen 3' }, created_at: daysAgo(1) },
        { id: 2, session_id: 's1', run_id: 'run-2', seq: 2, type: 'tool.call', payload: { name: 'sp_scheme_write_page', argumentOrigin: 'model' }, created_at: daysAgo(1) },
        { id: 3, session_id: 's1', run_id: 'run-2', seq: 3, type: 'tool.result', payload: { name: 'sp_scheme_write_page', ok: false, summary: 'page check failed', result: { saved: false, problems: [{ path: 'index.html', message: 'The screen "task" has no way forward.' }, { message: 'x'.repeat(900) }] } }, created_at: daysAgo(1) },
        { id: 4, session_id: 's1', run_id: 'run-2', seq: 4, type: 'assistant.message', payload: { content: 'Fixed.' }, created_at: daysAgo(1) },
      ],
      site_feedback: [{ id: 'f1', created_at: daysAgo(2), category: 'bug', status: 'new', message: 'Images do not load', page_url: '/studio', contact_email: 'x@example.com', user_email: 'y@example.com' }],
      audit_events: [],
    },
  });
}

describe('admin read-only tools', () => {
  it('are refused to everyone who is not a platform admin', async () => {
    db = world();
    const env = baseEnv();
    for (const name of ['admin_find_problems', 'admin_project_inspect']) {
      // eslint-disable-next-line no-await-in-loop
      const res = await callTool(env, name, { projectId: 'proj_other_1' }, { userId: 'someone' });
      assert.equal(res.isError, true);
      assert.equal(res.body.code, 'ADMIN_ONLY');
    }
    assert.equal(db.tables.audit_events.length, 0);
  });

  it('find problems: failed runs, walk-through failures, feedback without contact details', async () => {
    db = world();
    const res = await callTool(baseEnv(), 'admin_find_problems', { days: 14 }, { userId: 'admin-1' });
    assert.equal(res.isError, false, JSON.stringify(res.body));
    assert.equal(res.body.assistantRuns.byStatus.failed, 1);
    assert.match(res.body.assistantRuns.failed[0].error, /MODEL_TIMEOUT/);
    const flagged = res.body.projects.map((p) => p.projectId);
    assert.deepEqual(flagged, ['proj_other_1']);
    const flags = res.body.projects[0].flags.join('\n');
    assert.match(flags, /failed Assistant run/);
    assert.match(flags, /walk-through check/);
    assert.match(flags, /0 real responses \(1 test fills\)/);
    assert.equal(res.body.feedback[0].message, 'Images do not load');
    assert.ok(!JSON.stringify(res.body.feedback).includes('example.com'), 'no contact details');
    assert.equal(db.tables.audit_events.length, 1);
    assert.equal(db.tables.audit_events[0].action, 'admin.read');
  });

  it('inspect overview: served page check, empty folder the page asks for, counts, flags; nothing written but the audit row', async () => {
    db = world();
    const res = await callTool(baseEnv(), 'admin_project_inspect', { projectId: 'proj_other_1' }, { userId: 'admin-1' });
    assert.equal(res.isError, false, JSON.stringify(res.body));
    assert.equal(res.body.project.owner.id, 'someone');
    assert.deepEqual(res.body.served.page.asksFolders, ['streets']);
    assert.deepEqual(res.body.served.page.emptyAskedFolders, ['streets']);
    assert.deepEqual(res.body.served.media.byFolder, { parks: 1 });
    assert.equal(res.body.responses.real, 0);
    assert.equal(res.body.responses.testFills, 1);
    assert.equal(res.body.assistant.byStatus.failed, 1);
    assert.ok(res.body.flags.some((f) => /streets/.test(f)));
    const writes = db.calls.filter((c) => c.method !== 'GET' && c.path.startsWith('/rest/v1/'));
    assert.deepEqual(writes.map((c) => c.path), ['/rest/v1/audit_events']);
    assert.equal(db.tables.audit_events[0].project_id, 'proj_other_1');
  });

  it('inspect page, content, media and one assistant run', async () => {
    db = world();
    const env = baseEnv();
    const page = await callTool(env, 'admin_project_inspect', { projectId: 'proj_other_1', part: 'page', which: 'published' }, { userId: 'admin-1' });
    assert.equal(page.body.html, PAGE);
    const content = await callTool(env, 'admin_project_inspect', { projectId: 'proj_other_1', part: 'content' }, { userId: 'admin-1' });
    assert.match(content.body.spSite.html, /chars: use part page/);
    assert.equal(content.body.pages[0].elements[0].name, 'q1');
    const media = await callTool(env, 'admin_project_inspect', { projectId: 'proj_other_1', part: 'media' }, { userId: 'admin-1' });
    assert.deepEqual(media.body.files, [{ name: 'a.jpg', folder: 'parks' }]);
    const run = await callTool(env, 'admin_project_inspect', { projectId: 'proj_other_1', part: 'assistant', runId: 'run-2' }, { userId: 'admin-1' });
    assert.equal(run.isError, false, JSON.stringify(run.body));
    assert.equal(run.body.steps[0].walkCheck, true);
    assert.deepEqual(run.body.steps.slice(1).map((s) => s.type), ['tool.call', 'tool.result', 'assistant.message']);
    assert.equal(run.body.steps[2].ok, false);
    // What the check found is shown (clipped), so a failed page check says which check it was.
    assert.equal(run.body.steps[2].problems[0], 'The screen "task" has no way forward.');
    assert.ok(run.body.steps[2].problems[1].length <= 501);
    assert.equal(run.body.steps[2].saved, false);
  });

  it('inspect pageHistory: the kept pages, newest first, and one of them', async () => {
    db = world();
    const env = baseEnv();
    const { keepReplacedPage } = await import('../agent/pageHistory.mjs');
    await keepReplacedPage(env, { projectId: 'proj_other_1', previous: { html: '<p>one</p>', writtenBy: 'assistant' }, next: { html: '<p>two</p>' }, replacedBy: 'assistant', now: () => new Date('2026-12-23T09:00:00.000Z') });
    await keepReplacedPage(env, { projectId: 'proj_other_1', previous: { html: '<p>two</p>' }, next: { html: PAGE }, replacedBy: 'upload', now: () => new Date('2026-12-23T09:05:00.000Z') });
    const list = await callTool(env, 'admin_project_inspect', { projectId: 'proj_other_1', part: 'pageHistory' }, { userId: 'admin-1' });
    assert.equal(list.isError, false, JSON.stringify(list.body));
    assert.deepEqual(list.body.kept.map((p) => [p.replacedAt, p.writtenBy, p.replacedBy]), [
      ['2026-12-23T09:05:00.000Z', 'upload', 'upload'],
      ['2026-12-23T09:00:00.000Z', 'assistant', 'assistant'],
    ]);
    assert.equal(list.body.current.chars, PAGE.length);
    const one = await callTool(env, 'admin_project_inspect', { projectId: 'proj_other_1', part: 'pageHistory', name: list.body.kept[1].name }, { userId: 'admin-1' });
    assert.equal(one.body.html, '<p>one</p>');
    const none = await callTool(env, 'admin_project_inspect', { projectId: 'proj_ok_1', part: 'pageHistory' }, { userId: 'admin-1' });
    assert.deepEqual(none.body.kept, []);
  });

  it('inspect responses goes through the owner\'s read handlers', async () => {
    db = world();
    const res = await callTool(baseEnv(), 'admin_project_inspect', { projectId: 'proj_ok_1', part: 'responses', list: true }, { userId: 'admin-1' });
    assert.equal(res.isError, false, JSON.stringify(res.body));
    assert.equal(res.body.total, 1);
    assert.equal(res.body.responses[0].responses, undefined, 'answers only with includeAnswers');
    const summary = await callTool(baseEnv(), 'admin_project_inspect', { projectId: 'proj_ok_1', part: 'responses' }, { userId: 'admin-1' });
    assert.equal(summary.isError, false, JSON.stringify(summary.body));
    assert.equal(summary.body.n_total, 1);
  });

  it('run times by day: what a person waited per request, by day and mode, without failed or unfinished runs', () => {
    const run = (day, seconds, more = {}) => ({ status: 'completed', assistant_mode: 'spscheme', created_at: `${day}T01:00:00.000Z`, finished_at: new Date(Date.parse(`${day}T01:00:00.000Z`) + seconds * 1000).toISOString(), ...more });
    const times = runTimesByDay([
      run('2026-12-24', 20), run('2026-12-24', 30), run('2026-12-24', 350), run('2026-12-24', 25, { assistant_mode: 'agent' }),
      run('2026-12-23', 60), run('2026-12-23', 90, { status: 'failed' }),
      { status: 'running', assistant_mode: 'spscheme', created_at: '2026-12-24T02:00:00.000Z', finished_at: null },
    ]);
    assert.deepEqual(times, [
      { day: '2026-12-24', mode: 'spscheme', runs: 3, medianSeconds: 30, p90Seconds: 350, longestSeconds: 350, over3min: 1 },
      { day: '2026-12-24', mode: 'agent', runs: 1, medianSeconds: 25, p90Seconds: 25, longestSeconds: 25, over3min: 0 },
      { day: '2026-12-23', mode: 'spscheme', runs: 1, medianSeconds: 60, p90Seconds: 60, longestSeconds: 60, over3min: 0 },
    ]);
  });

  it('run times by day: runs that wrote a page are also counted on their own', () => {
    const run = (id, seconds) => ({ id, status: 'completed', assistant_mode: 'spscheme', created_at: '2026-12-24T01:00:00.000Z', finished_at: new Date(Date.parse('2026-12-24T01:00:00.000Z') + seconds * 1000).toISOString() });
    const [day] = runTimesByDay([run('a', 4), run('b', 6), run('c', 40), run('d', 200)], new Set(['c', 'd']));
    assert.equal(day.runs, 4);
    assert.equal(day.medianSeconds, 6);
    assert.deepEqual(day.pageWrites, { runs: 2, medianSeconds: 40, p90Seconds: 200, longestSeconds: 200, over3min: 1 });
    // A day without a page write has no such line.
    assert.equal(runTimesByDay([run('a', 4)], new Set())[0].pageWrites, undefined);
  });

  it('knows the walk-through fix requests in both languages', () => {
    assert.ok(isWalkCheckMessage('平台用几组不同的选项把页面各走了一遍。'));
    assert.ok(isWalkCheckMessage('The platform\'s automatic walk-through got stuck at the screen "Rate"'));
    assert.ok(isWalkCheckMessage('平台的自动试走卡在「打分」这一屏'));
    assert.ok(isWalkCheckMessage('平台自动把页面走了一遍，没能走到提交。'));
    assert.ok(!isWalkCheckMessage('Please make the images bigger'));
  });

  it('user activity: every account of the window by user, admins and excluded accounts left out, counts only', async () => {
    const hoursAgo = (n) => new Date(Date.now() - n * 3600000).toISOString();
    // The admin's many fresh projects must not push others out (no 300-project cap).
    const busy = Array.from({ length: 350 }, (_, i) => projectRow({ id: `proj_admin_${i}`, user_id: 'admin-1', name: `Template ${i}`, created_at: hoursAgo(2), updated_at: hoursAgo(1) }));
    db = fakeSupabase({
      projects: [
        ...busy,
        projectRow({ id: 'proj_new_1', user_id: 'newbie-0001', name: 'First study', created_at: hoursAgo(3), updated_at: hoursAgo(3), published_version: 1 }),
        projectRow({ id: 'proj_old_1', user_id: 'oldie-00001', name: 'Old study', created_at: daysAgo(20), updated_at: daysAgo(10), published_version: 4 }),
        projectRow({ id: 'proj_mine_1', user_id: 'peteralt-123', name: 'My test', created_at: hoursAgo(5), updated_at: hoursAgo(5) }),
      ],
      admins: [{ user_id: 'admin-1' }],
      responses: [
        { id: 'r1', project_id: 'proj_old_1', created_at: hoursAgo(4), responses: { q1: 'secret answer' }, survey_metadata: {} },
        { id: 'r2', project_id: 'proj_old_1', created_at: daysAgo(3), responses: { q1: 2 }, survey_metadata: {} },
        { id: 'r3', project_id: 'proj_new_1', created_at: hoursAgo(2), responses: { q1: 1 }, survey_metadata: { practice_mode: true, practice_reason: 'preview_media_library' } },
      ],
      extraTables: {
        ai_runs: [
          { id: 'a1', project_id: 'proj_new_1', user_id: 'newbie-0001', status: 'completed', created_at: hoursAgo(3) },
          { id: 'a2', project_id: 'proj_new_1', user_id: 'newbie-0001', status: 'failed', created_at: hoursAgo(2) },
          { id: 'a3', project_id: 'proj_admin_1', user_id: 'admin-1', status: 'completed', created_at: hoursAgo(1) },
        ],
        audit_events: [],
        project_config_versions: [{ project_id: 'proj_new_1', version: 1, published_by: 'newbie-0001', published_at: hoursAgo(2) }],
      },
    });
    const accounts = [
      { id: 'admin-1', email: 'admin@example.com', created_at: daysAgo(300) },
      { id: 'newbie-0001', email: 'new@example.com', created_at: hoursAgo(4) },
      { id: 'lurker-0001', email: 'lurker@example.com', created_at: hoursAgo(6) },
      { id: 'oldie-00001', email: 'old@example.com', created_at: daysAgo(60) },
      { id: 'peteralt-123', email: 'Alt@Example.com', created_at: daysAgo(30) },
    ];
    const inner = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === '/auth/v1/admin/users') return new Response(JSON.stringify({ users: accounts }), { status: 200, headers: { 'content-type': 'application/json' } });
      return inner(input, init);
    };
    const res = await callTool(baseEnv(), 'admin_user_activity', { days: 1, exclude: ['alt@example.com'] }, { userId: 'admin-1' });
    globalThis.fetch = inner;
    assert.equal(res.isError, false, JSON.stringify(res.body));
    const byId = Object.fromEntries(res.body.users.map((u) => [u.userId, u]));
    assert.deepEqual(Object.keys(byId).sort(), ['lurker-0001', 'newbie-0001', 'oldie-00001']);
    assert.equal(byId['lurker-0001'].newSignUp, true);
    assert.deepEqual(byId['lurker-0001'].projects, []);
    const first = byId['newbie-0001'].projects[0];
    assert.equal(first.createdInWindow, true);
    assert.equal(first.publishedInWindow, 1);
    assert.equal(first.testFills, 1);
    assert.equal(first.realResponses, 0);
    assert.equal(first.aiRuns, 2);
    assert.equal(first.aiFailed, 1);
    const old = byId['oldie-00001'];
    assert.equal(old.newSignUp, false);
    assert.equal(old.projects[0].realResponses, 1, 'only the response inside the window');
    assert.equal(res.body.totals.newSignUps, 2);
    assert.equal(res.body.totals.newProjects, 1);
    assert.equal(res.body.leftOut.aiRunsOfLeftOutAccounts, 1);
    assert.equal(res.body.leftOut.allAiRuns, 3);
    assert.ok(!JSON.stringify(res.body).includes('secret answer'), 'no answers');
    assert.equal(db.tables.audit_events.length, 1);
    const writes = db.calls.filter((c) => c.method !== 'GET' && c.path.startsWith('/rest/v1/'));
    assert.deepEqual(writes.map((c) => c.path), ['/rest/v1/audit_events']);

    // Refused to non-admins.
    const refused = await callTool(baseEnv(), 'admin_user_activity', {}, { userId: 'someone' });
    assert.equal(refused.body.code, 'ADMIN_ONLY');
  });
});
