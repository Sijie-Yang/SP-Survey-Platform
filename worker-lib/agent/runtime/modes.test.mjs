import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { studyIsOnePage } from '../projectLifecycle.mjs';
import {
  applyAssistantModeToTools,
  assistantModeFromEvents,
  getAssistantModePolicy,
  normalizeAssistantMode,
  requestsExplicitRedesign,
  modeForStudy,
} from './modes.mjs';

function tools(execute = async (args) => args) {
  return [
    { name: 'survey_get_draft', execute: async () => ({ surveyConfig: {} }) },
    { name: 'survey_preview_urls', execute: async () => ({ urls: {} }) },
    { name: 'survey_apply_operations', execute },
  ];
}

describe('assistant mode policies', () => {
  it('defaults to agent and rejects unknown modes', () => {
    assert.equal(normalizeAssistantMode(), 'agent');
    assert.throws(
      () => normalizeAssistantMode('write-everything'),
      (error) => error.code === 'INVALID_ASSISTANT_MODE',
    );
  });

  it('makes question mode read-only', () => {
    const policy = getAssistantModePolicy('question');
    const selected = applyAssistantModeToTools(tools(), policy);
    assert.deepEqual(
      selected.map((tool) => tool.name),
      ['survey_get_draft', 'survey_preview_urls'],
    );
    assert.equal(policy.requireDraftChange, false);
  });

  it('keeps domain reads and removes domain mutations in question mode', () => {
    const selected = applyAssistantModeToTools([
      { name: 'media_list', minPermission: 'ask', execute: async () => ({}) },
      { name: 'survey_results_summary', minPermission: 'ask', execute: async () => ({}) },
      { name: 'survey_update_media_dataset', minPermission: 'media', execute: async () => ({}) },
      {
        name: 'survey_publish',
        minPermission: 'edit_draft',
        risk: 'publish',
        execute: async () => ({}),
      },
    ], getAssistantModePolicy('question'));
    assert.deepEqual(selected.map((tool) => tool.name), [
      'media_list',
      'survey_results_summary',
    ]);
  });

  it('requires generate mode to save one complete replacement', async () => {
    let received = null;
    const policy = getAssistantModePolicy('generate');
    const apply = applyAssistantModeToTools(tools(async (args) => {
      received = args;
      return { surveyConfig: args.operations[0].surveyConfig };
    }), policy).find((tool) => tool.name === 'survey_apply_operations');

    await assert.rejects(
      () => apply.execute({ operations: [{ op: 'addPage', page: {} }] }),
      (error) => error.code === 'GENERATE_CONTRACT' && /addPage|replaceConfig/.test(error.message),
    );
    await apply.execute({
      operations: [{ op: 'replaceConfig', surveyConfig: { title: 'Complete', pages: [] } }],
    });
    assert.equal(received.operations[0].surveyConfig.title, 'Complete');
    assert.equal(getAssistantModePolicy('generate', { goalRequiresDraftChange: true }).requireDraftChange, true);
    assert.equal(getAssistantModePolicy('generate', { goalRequiresDraftChange: false }).requireDraftChange, false);
  });

  it('treats regenerate phrasing as an explicit redesign', () => {
    assert.equal(requestsExplicitRedesign('重新生成一个长一点的问卷 至少8页'), true);
    assert.equal(requestsExplicitRedesign('Regenerate the survey with more pages'), true);
    assert.equal(requestsExplicitRedesign('把这道题改成7分'), false);
  });

  it('keeps adjust incremental unless redesign is explicit', async () => {
    const incremental = { operations: [{ op: 'updateQuestion', patch: { title: 'Shorter' } }] };
    const replacement = {
      operations: [{ op: 'replaceConfig', surveyConfig: { title: 'Redesigned', pages: [] } }],
    };
    const regularApply = applyAssistantModeToTools(
      tools(),
      getAssistantModePolicy('adjust'),
    ).find((tool) => tool.name === 'survey_apply_operations');
    assert.deepEqual(await regularApply.execute(incremental), incremental);
    await assert.rejects(() => regularApply.execute(replacement), /incremental operations/);

    const redesignApply = applyAssistantModeToTools(
      tools(),
      getAssistantModePolicy('adjust', { explicitRedesign: true }),
    ).find((tool) => tool.name === 'survey_apply_operations');
    assert.deepEqual(await redesignApply.execute(replacement), replacement);
  });

  it('restores the latest echoed mode from session events', () => {
    assert.equal(assistantModeFromEvents([
      { type: 'session.start', payload: { assistantMode: 'agent' } },
      { type: 'user.message', payload: { assistantMode: 'question' } },
    ]), 'question');
  });
});

describe('the mode follows the kind of study', () => {
  it('Classic on a study that is one AI page is worked on in SP-Scheme mode', () => {
    assert.equal(modeForStudy('agent', { onePage: true }), 'spscheme');
  });

  it('Classic on a classic survey stays Classic; SP-Scheme stays SP-Scheme on either kind', () => {
    assert.equal(modeForStudy('agent', { onePage: false }), 'agent');
    assert.equal(modeForStudy('agent'), 'agent');
    assert.equal(modeForStudy('spscheme', { onePage: false }), 'spscheme');
    assert.equal(modeForStudy('spscheme', { onePage: true }), 'spscheme');
  });

  it('the other modes are left as asked', () => {
    for (const mode of ['question', 'review', 'generate', 'adjust']) {
      assert.equal(modeForStudy(mode, { onePage: true }), mode);
    }
  });

  it('reading the kind of study fetches two short fields, never the page, and is bound to the owner in a queued run', async () => {
    const originalFetch = globalThis.fetch;
    const urls = [];
    let rows = [{ site: 'site-1', siteVersion: '1.0' }];
    globalThis.fetch = async (url) => {
      urls.push(String(url));
      return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const env = { SUPABASE_URL: 'https://db.example', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service' };
    try {
      assert.equal(await studyIsOnePage(env, { accessToken: 'token', userId: 'u1', projectId: 'proj_1_abc' }), true);
      assert.match(urls[0], /select=site%3Asurvey_config_draft-%3EspSite-%3E%3Eid|select=site:survey_config_draft->spSite->>id/);
      assert.doesNotMatch(urls[0], /select=\*/);
      assert.doesNotMatch(urls[0], /user_id=eq/);
      assert.equal(await studyIsOnePage(env, { serviceRole: true, userId: 'u1', projectId: 'proj_1_abc' }), true);
      assert.match(urls[1], /user_id=eq\.u1/);
      rows = [{ site: null, siteVersion: null }];
      assert.equal(await studyIsOnePage(env, { accessToken: 'token', userId: 'u1', projectId: 'proj_1_abc' }), false);
      rows = [];
      assert.equal(await studyIsOnePage(env, { accessToken: 'token', userId: 'u1', projectId: 'proj_1_abc' }), false);
      const before = urls.length;
      assert.equal(await studyIsOnePage(env, { serviceRole: true, projectId: 'proj_1_abc' }), false, 'no owner, no read');
      assert.equal(await studyIsOnePage(env, { accessToken: 'token', userId: 'u1', projectId: 'bad id' }), false);
      assert.equal(urls.length, before);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
