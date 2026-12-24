import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildExampleSite } from '../../../src/lib/spScheme.js';
import { applyAssistantModeToTools, getAssistantModePolicy, normalizeAssistantMode } from './modes.mjs';
import { nextRequiredTool, runToolLoop } from './loop.mjs';
import { createDesignerTools } from './designerTools.mjs';
import { resolveModelRoute } from './registry.mjs';
import { createToolRegistry } from './tools.mjs';
import {
  createSpSchemePageTool,
  platformWriteCall,
  quotedScriptError,
  requestWithNotes,
  requestWithQuotedError,
  samePage,
  SP_SCHEME_WRITE_TOOL,
} from './spSchemePageTool.mjs';

const GOOD = buildExampleSite().trim();
const PLAIN = '<!doctype html><html><body><p>Hello</p></body></html>';
const ROUTE = { apiKey: 'sk', provider: 'deepseek', baseUrl: 'https://x', model: 'deepseek-flash', modelRecord: {} };

function setup({ answers, html = '', media = [], samples = [] }) {
  const saved = [];
  const asked = [];
  const tool = createSpSchemePageTool({
    env: {},
    accessToken: 'token',
    userId: 'u1',
    getProjectId: () => 'proj_1',
    request: null,
    route: ROUTE,
    chat: async (options) => {
      asked.push(options);
      return { content: answers.length > 1 ? answers.shift() : answers[0] };
    },
    io: {
      loadOwned: async () => ({ user_id: 'u1', draft_updated_at: '2026-11-25T00:00:00Z', survey_config_draft: html ? { spSite: { html } } : {}, preloaded_images: media }),
      importSpScheme: async (_env, ctx, args) => {
        saved.push({ ctx, args });
        return { imported: true, draftUpdatedAt: '2026-11-25T00:01:00Z', summary: {} };
      },
      getDraft: async () => ({ draftUpdatedAt: '2026-11-25T00:01:00Z', surveyConfig: { title: 'x', spSite: { note: 'page' } } }),
      loadSampleLibrary: async () => samples,
    },
  });
  return { tool, saved, asked };
}

describe('SP-Scheme assistant mode', () => {
  it('is a write mode of its own', () => {
    assert.equal(normalizeAssistantMode('spscheme'), 'spscheme');
    const policy = getAssistantModePolicy('spscheme', { goalRequiresDraftChange: true });
    assert.equal(policy.readOnly, false);
    assert.equal(policy.requireDraftChange, true);
    assert.match(policy.systemPrompt, /sp_scheme_write_page/);
  });

  it('does not force survey_capabilities when capabilities are not required', () => {
    assert.equal(nextRequiredTool({ requireDraftChange: true, latestDraft: null, loadedCapabilities: true, loadedDraft: true, lastRetryAction: '' }), '');
  });

  it('stop while the page is being written: nothing is saved and the tool says so at once', async () => {
    const before = GOOD.replace('<title>Street perception study</title>', '<title>Streets</title>');
    const { tool, saved } = setup({ answers: [`\`\`\`html\n${GOOD}\n\`\`\``], html: before });
    // The writer takes 400 ms; the researcher presses stop after 60 ms.
    const slow = setup({ answers: [''], html: before });
    const slowTool = createSpSchemePageTool({
      env: {}, accessToken: 'token', userId: 'u1', getProjectId: () => 'proj_1', request: null, route: ROUTE,
      chat: async () => { await new Promise((resolve) => setTimeout(resolve, 400)); return { content: `\`\`\`html\n${GOOD}\n\`\`\`` }; },
      io: {
        loadOwned: async () => ({ user_id: 'u1', draft_updated_at: 't0', survey_config_draft: { spSite: { html: before } }, preloaded_images: [] }),
        importSpScheme: async (_env, ctx, args) => { slow.saved.push(args); return { imported: true }; },
        getDraft: async () => ({}),
        loadSampleLibrary: async () => [],
      },
    });
    const pressedAt = Date.now() + 60;
    const started = Date.now();
    const out = await slowTool.execute({ request: 'Change the title' }, { checkCancelled: async () => Date.now() >= pressedAt });
    assert.equal(out.saved, false);
    assert.equal(out.stopped, true);
    assert.equal(out.code, 'CANCELLED');
    assert.ok(Date.now() - started < 3000);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(slow.saved.length, 0);

    // Stop pressed after the page is written, before the save: still nothing saved.
    let asked = 0;
    const late = await tool.execute({ request: 'Change the title' }, { checkCancelled: async () => { asked += 1; return true; } });
    assert.equal(late.stopped, true);
    assert.equal(saved.length, 0);
    assert.ok(asked >= 1);

    // No stop, or a check that fails: the page is saved as always.
    const fine = setup({ answers: [`\`\`\`html\n${GOOD}\n\`\`\``], html: before });
    const ok = await fine.tool.execute({ request: 'Change the title' }, { checkCancelled: async () => { throw new Error('database away'); } });
    assert.equal(ok.saved, true);
    assert.equal(fine.saved.length, 1);
  });

  it('hands the page writer a script error the researcher quoted and the assistant left out', async () => {
    const zh = '页面运行时出了脚本错误（SyntaxError: Unexpected token \'return\' (line 1698)），平台没能把它走到提交；参与者可能只看到“Loading…”。请修好：每一屏答完之后都要进入下一屏。';
    const en = 'The page stops with a script error (ReferenceError: rounds is not defined (line 212)) and the platform could not walk through it to the end.';
    assert.equal(quotedScriptError(zh), "SyntaxError: Unexpected token 'return' (line 1698)");
    assert.equal(quotedScriptError(en), 'ReferenceError: rounds is not defined (line 212)');
    assert.equal(quotedScriptError('TypeError: Cannot read properties of undefined (reading \'media\')\n at rating'), "TypeError: Cannot read properties of undefined (reading 'media')");
    assert.equal(quotedScriptError('把按钮改成绿色'), '');
    assert.equal(quotedScriptError('Error handling should be nicer'), '');

    const asked = requestWithQuotedError('修复页面流程：rating 页完成 10 轮后正确进入 final 页', zh);
    assert.match(asked, /^修复页面流程/);
    assert.match(asked, /quotes this script error from the current page: SyntaxError: Unexpected token 'return' \(line 1698\)\n/);
    // Already in the request, or nothing quoted: the request goes as it is.
    assert.equal(requestWithQuotedError(`Fix ${quotedScriptError(en)}`, en), `Fix ${quotedScriptError(en)}`);
    assert.equal(requestWithQuotedError('Make the button green', 'Make the button green'), 'Make the button green');

    const seen = [];
    const tool = createSpSchemePageTool({
      env: {}, accessToken: 'token', userId: 'u1', getProjectId: () => 'proj_1', request: null, route: ROUTE, userMessage: zh,
      chat: async (options) => { seen.push(options); return { content: `\`\`\`html\n${GOOD}\n\`\`\`` }; },
      io: {
        loadOwned: async () => ({ user_id: 'u1', draft_updated_at: 't0', survey_config_draft: { spSite: { html: GOOD.replace('Street perception study', 'Streets') } }, preloaded_images: [] }),
        importSpScheme: async () => ({ imported: true, draftUpdatedAt: 't1', summary: {} }),
        getDraft: async () => ({ draftUpdatedAt: 't1', surveyConfig: {} }),
        loadSampleLibrary: async () => [],
      },
    });
    await tool.execute({ request: '修复页面流程' });
    assert.match(seen[0].messages[1].content, /修复页面流程\n\nThe researcher's message quotes this script error/);
  });

  it('a round of notes reaches the page writer in the researcher\'s own words, whatever the assistant model made of them', async () => {
    const notes = '请按下面 3 条批注修改页面。每一条都要改到，没提到的地方保持原样。\n① 「Start」按钮：改成开始作答\n② 标题：短一点\n· 总体：全部用中文';
    assert.equal(requestWithNotes('Apply the notes', notes).includes(notes), true);
    assert.equal(requestWithNotes(notes, notes), notes);
    assert.equal(requestWithNotes('x', ''), 'x');
    const seen = [];
    const make = (notesRound) => createSpSchemePageTool({
      env: {}, accessToken: 'token', userId: 'u1', getProjectId: () => 'proj_1', request: null, route: ROUTE, userMessage: notes, notesRound,
      chat: async (options) => { seen.push(options); return { content: `\`\`\`html\n${GOOD}\n\`\`\`` }; },
      io: {
        loadOwned: async () => ({ user_id: 'u1', draft_updated_at: 't0', survey_config_draft: { spSite: { html: GOOD.replace('Street perception study', 'Streets') } }, preloaded_images: [] }),
        importSpScheme: async () => ({ imported: true, draftUpdatedAt: 't1', summary: {} }),
        getDraft: async () => ({ draftUpdatedAt: 't1', surveyConfig: {} }),
        loadSampleLibrary: async () => [],
      },
    });
    await make(true).execute({ request: 'Change the start button and the title' });
    assert.match(seen[0].messages[1].content, /Change the start button and the title\n\nThe researcher handed over these notes[\s\S]*② 标题：短一点\n· 总体：全部用中文/);
    const before = seen.length;
    await make(false).execute({ request: 'Change the start button and the title' });
    assert.doesNotMatch(seen[before].messages[1].content, /handed over these notes/);
  });

  it('saves a page that passes the check, with the draft stamp it read', async () => {
    const before = GOOD.replace('<title>Street perception study</title>', '<title>Streets</title>');
    const { tool, saved } = setup({ answers: [`Changed the title.\n\`\`\`html\n${GOOD}\n\`\`\``], html: before, media: [{ url: 'https://media.example/u1/proj_1/streets/a.jpg', name: 'a.jpg', folder: 'streets' }] });
    const out = await tool.execute({ request: 'Change the title' });
    assert.equal(out.saved, true);
    assert.equal(out.unchanged, undefined);
    assert.equal(out.libraryFiles, 1);
    assert.equal(out.note, 'Changed the title.');
    assert.equal(out.changed, 'page_changed');
    assert.match(out.pageCheck, /complete \(not cut off\).*stored values of existing options are unchanged.*do not call this tool again/);
    assert.equal(out.draftUpdatedAt, '2026-11-25T00:01:00Z');
    assert.ok(out.surveyConfig);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].args.projectId, 'proj_1');
    assert.equal(saved[0].args.html, GOOD);
    assert.equal(saved[0].args.expectedDraftUpdatedAt, '2026-11-25T00:00:00Z');
    // Marked as written by the built-in AI: Studio may send its dead ends back to it, never a researcher's upload.
    assert.equal(saved[0].args.writtenBy, 'assistant');
    assert.equal(saved[0].ctx.accessToken, 'token');
    // How the saved page gets its images, read from the page, and the page's own note on it.
    assert.match(out.imagePlan[0], /"safety_duel".*draws 2 images at random/);
    assert.match(out.imageNote, /not a fixed pair/);
  });

  it('a page handed back exactly as it was is not saved again and is reported as unchanged', async () => {
    // Stress test, round 3: asked to fix a page that could not be finished, the model returned the same
    // page and wrote "fixed"; the chat then said "saved and checked".
    const { tool, saved } = setup({ answers: [`已修复。\n\`\`\`html\n${GOOD.replace(/\n/g, '\r\n')}\n\n\`\`\``], html: GOOD });
    const out = await tool.execute({ request: 'Fix the screen that does not go on' });
    assert.equal(saved.length, 0);
    assert.equal(out.unchanged, true);
    assert.equal(out.changed, 'page_unchanged');
    assert.equal(out.spSchemePageChanged, false);
    assert.match(out.summary, /Nothing changed/);
    assert.match(out.note, /NOT changed/);
    // The draft as it stands goes back, so the run ends normally instead of as a failed save.
    assert.ok(out.surveyConfig);
    assert.equal(samePage('<p>a</p>\r\n', '\n<p>a</p>'), true);
    assert.equal(samePage('<p>a</p>', '<p>b</p>'), false);
  });

  it('with an empty library tells the writer what the preview shows and says the researcher has to upload', async () => {
    const samples = [{ url: 'https://media.sp-survey.org/skill-preview/demo_a.jpg', name: 'demo_a.jpg', type: 'image/jpeg' }];
    const { tool, asked } = setup({ answers: [`Made it.\n\`\`\`html\n${GOOD}\n\`\`\``, 'OK'], samples });
    const out = await tool.execute({ request: 'Rate streets' });
    assert.match(asked[0].messages[1].content, /own media library is EMPTY/);
    assert.match(asked[0].messages[1].content, /1 sample picture of the platform[^\n]*demo_a\.jpg/);
    assert.equal(out.saved, true);
    assert.equal(out.awaitsUpload, true);
    assert.ok(Array.isArray(out.uploadInto));
    // A study with files is told nothing about samples.
    const stocked = setup({
      answers: [`Made it.\n\`\`\`html\n${GOOD}\n\`\`\``, 'OK'],
      media: [{ url: 'https://media.sp-survey.org/u1/proj_1/a.jpg', name: 'a.jpg', type: 'image/jpeg' }],
      samples,
    });
    const filled = await stocked.tool.execute({ request: 'Rate streets' });
    assert.doesNotMatch(stocked.asked[0].messages[1].content, /sample picture/);
    assert.equal(filled.awaitsUpload, undefined);
  });

  it('saves nothing when the page still fails after the repair rounds', async () => {
    const { tool, saved } = setup({ answers: [`\`\`\`html\n${PLAIN}\n\`\`\``] });
    const out = await tool.execute({ request: 'Make a study' });
    assert.equal(out.saved, false);
    assert.equal(out.code, 'SP_SCHEME_PAGE_PROBLEMS');
    assert.ok(out.problems.length > 0);
    assert.equal(out.surveyConfig, undefined);
    assert.equal(saved.length, 0);
  });

  it('shows the page writer the study media library and passes on what the page still lacks', async () => {
    const media = [{ url: 'https://media.test/u1/proj_1/streets/a__236a3465-ef58-4c35-9ee7-7e1a3a4fc833.jpg', key: 'u1/proj_1/streets/a__236a3465-ef58-4c35-9ee7-7e1a3a4fc833.jpg', name: 'a__236a3465-ef58-4c35-9ee7-7e1a3a4fc833.jpg' }];
    const misfit = GOOD.replace('</body>', "<script>var extra = SPSite.getMedia('photos');</script></body>");
    const { tool, saved, asked } = setup({ answers: [`Done.\n\`\`\`html\n${misfit}\n\`\`\``], html: GOOD, media });
    const out = await tool.execute({ request: 'Fit the page to my images' });
    assert.match(asked[0].messages[1].content, /folder "streets", 1 image: a\.jpg/);
    assert.equal(out.saved, true);
    assert.equal(saved.length, 1);
    assert.equal(out.mediaNotes.length, 1);
    assert.match(out.mediaNotes[0], /"photos"/);
  });

  it('asks for a request', async () => {
    const { tool } = setup({ answers: [''] });
    await assert.rejects(tool.execute({ request: ' ' }), /request is required/);
  });
});

describe('switching mode in one conversation', () => {
  it('tells the model when the researcher switched mode since the last message', async () => {
    const { previousMessageMode, modeSwitchNote } = await import('./modes.mjs');
    const events = [
      { type: 'user.message', run_id: 'r1', payload: { assistantMode: 'spscheme' } },
      { type: 'run.status', run_id: 'r1', payload: { assistantMode: 'spscheme' } },
      { type: 'user.message', run_id: 'r2', payload: { assistantMode: 'agent' } },
    ];
    assert.equal(previousMessageMode(events, 'r2'), 'spscheme');
    assert.equal(previousMessageMode(events.slice(0, 2), 'r2'), 'spscheme');
    assert.equal(previousMessageMode([], 'r1'), '');
    assert.match(modeSwitchNote('spscheme', 'agent'), /switched this conversation to Classic mode/);
    assert.match(modeSwitchNote('agent', 'spscheme'), /switched this conversation to SP-Scheme mode/);
    assert.equal(modeSwitchNote('spscheme', 'spscheme'), '');
    assert.equal(modeSwitchNote('', 'agent'), '');
  });
});

function sse(delta, finish) {
  return new Response(
    `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\ndata: [DONE]\n\n`,
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );
}
const modelCalls = (name, args = {}) => sse({ tool_calls: [{ index: 0, id: `c_${name}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, 'tool_calls');
const modelSays = (content) => sse({ content }, 'stop');

/** One SP-Scheme run the way designerChat.mjs sets it up, against a scripted model. */
async function spSchemeRun(script, { stepBudget, effort } = {}) {
  const { tool, saved } = setup({ answers: [`Made the page.\n\`\`\`html\n${GOOD}\n\`\`\``] });
  const reads = createDesignerTools({ env: {}, projectId: 'proj_1', getProjectId: () => 'proj_1' })
    .filter((item) => ['survey_get_draft', 'survey_preview_urls'].includes(item.name))
    .map((item) => ({ ...item, execute: async () => ({ summary: 'Draft catalog loaded', draftUpdatedAt: 'v1', catalog: [] }) }));
  const policy = getAssistantModePolicy('spscheme', { goalRequiresDraftChange: true, denyPublish: true });
  const registry = createToolRegistry(applyAssistantModeToTools([...reads, tool], policy));
  const route = resolveModelRoute('qwen-dashscope', 'deepseek-v4.1-flash');
  const requests = [];
  const events = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    requests.push(JSON.parse(init.body));
    return script[Math.min(requests.length, script.length) - 1]();
  };
  const options = {
    apiKey: 'test-key',
    provider: 'qwen-dashscope',
    baseUrl: route.baseUrl,
    model: route.model.id,
    modelRecord: route.model,
    protocol: route.protocol,
    compat: route.model.compat,
    effort,
    registry,
    ctx: { permission: 'edit_draft' },
    onEvent: async (event) => events.push(event),
    requireDraftChange: policy.requireDraftChange,
    requireCapabilities: false,
    writeTools: [SP_SCHEME_WRITE_TOOL],
    platformWrite: () => platformWriteCall('两道两两比较题的单页调查'),
  };
  try {
    let result = await runToolLoop({
      ...options,
      messages: [{ role: 'system', content: 'SYSTEM' }, { role: 'user', content: '两道两两比较题的单页调查' }],
      stepBudget,
    });
    while (result.continuation) {
      // eslint-disable-next-line no-await-in-loop
      result = await runToolLoop({ ...options, checkpoint: result.checkpoint, stepBudget });
    }
    return { result, saved, requests, events };
  } finally {
    globalThis.fetch = originalFetch;
  }
}

const toolNames = (request) => (request.tools || []).map((item) => item.function.name);
const said = (request) => request.messages.map((item) => (typeof item.content === 'string' ? item.content : JSON.stringify(item.content))).join('\n');

describe('SP-Scheme write tool as the model sees it', () => {
  it('carries the advice on its result in the tool description and in the mode prompt', () => {
    const { tool } = setup({ answers: ['x'] });
    const prompt = getAssistantModePolicy('spscheme').systemPrompt;
    for (const word of ['mediaNotes', 'unusedMedia', 'awaitsUpload', 'uploadInto', 'exampleFiles', 'imageNote', 'imagePlan', 'sample pictures', 'How images are drawn']) {
      assert.match(tool.description, new RegExp(word), `description: ${word}`);
      assert.match(prompt, new RegExp(word), `mode prompt: ${word}`);
    }
  });

  it('the platform\'s own call passes the researcher\'s words on', () => {
    assert.deepEqual(platformWriteCall('  两道两两比较题的单页调查 '), {
      name: SP_SCHEME_WRITE_TOOL,
      args: { request: '两道两两比较题的单页调查' },
    });
    // Earlier messages are left out unless this one only continues the last.
    assert.equal(platformWriteCall('Make the title blue', { earlier: ['Rate 30 streets'] }).args.request, 'Make the title blue');
    const continued = platformWriteCall('继续刚才的修改', { continuesPrior: true, earlier: ['Rate 30 streets', 'Add an age question'] });
    assert.match(continued.args.request, /^继续刚才的修改\n\nThe researcher's message before this one, which it continues:\nAdd an age question$/);
  });
});

describe('SP-Scheme run: the page does not depend on the model taking up the write tool', () => {
  const REFUSAL = 'sp_scheme_write_page 不在我这个会话可调用的工具列表里（只有 survey_get_draft、survey_preview_urls）。';

  it('offers the write tool in every request after the draft is read', async () => {
    const { requests } = await spSchemeRun([
      () => modelCalls('survey_get_draft', { view: 'catalog' }),
      () => modelCalls(SP_SCHEME_WRITE_TOOL, { request: 'Two pairwise questions on one page' }),
      () => modelSays('Done.'),
    ]);
    assert.equal(requests.length, 3);
    for (const request of requests) {
      assert.deepEqual(toolNames(request), ['survey_get_draft', 'survey_preview_urls', SP_SCHEME_WRITE_TOOL]);
    }
  });

  it('leaves a model that makes the call itself alone', async () => {
    const { result, saved, events } = await spSchemeRun([
      () => modelCalls('survey_get_draft', { view: 'catalog' }),
      () => modelCalls(SP_SCHEME_WRITE_TOOL, { request: 'Two pairwise questions on one page' }),
      () => modelSays('Done.'),
    ]);
    assert.equal(result.platformWrote, false);
    assert.equal(result.content, 'Done.');
    assert.equal(saved.length, 1);
    assert.equal(events.filter((event) => event.type === 'tool.call' && event.payload.argumentOrigin === 'platform').length, 0);
  });

  it('writes the page itself when the model says twice that it has no such tool', async () => {
    const { result, saved, requests, events } = await spSchemeRun([
      () => modelCalls('survey_get_draft', { view: 'catalog' }),
      () => modelSays(REFUSAL),
      () => modelSays(REFUSAL),
      () => modelSays('The page is written: two pairwise questions.'),
    ]);
    // Read, asked once, then the platform's own call, then the model's report: four model requests, one page.
    assert.equal(requests.length, 4);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].args.html, GOOD);
    assert.equal(result.platformWrote, true);
    assert.ok(result.latestDraft?.surveyConfig);
    assert.equal(result.content, 'The page is written: two pairwise questions.');
    const call = events.find((event) => event.type === 'tool.call' && event.payload.name === SP_SCHEME_WRITE_TOOL);
    assert.equal(call.payload.argumentOrigin, 'platform');
    assert.deepEqual(call.payload.args, { request: '两道两两比较题的单页调查' });
    const done = events.find((event) => event.type === 'tool.result' && event.payload.name === SP_SCHEME_WRITE_TOOL);
    assert.equal(done.payload.ok, true);
    // The model reports from the result; its own "I cannot" is neither shown nor handed back to it.
    assert.match(said(requests[3]), /\[Platform\] You made no call to sp_scheme_write_page/);
    assert.match(said(requests[3]), /"saved":true/);
    assert.doesNotMatch(said(requests[3]), /不在我这个会话/);
    assert.equal(events.some((event) => /^assistant\./.test(event.type) && /不在我这个会话/.test(JSON.stringify(event.payload || {}))), false);
    // What it said instead of calling is kept with the step, for looking into a run later.
    assert.match(events.find((event) => event.type === 'step.end' && event.payload.reason === 'draft_change_required').payload.said, /不在我这个会话/);
    assert.equal(requests[3].messages.at(-1).role, 'user');
  });

  it('with thinking on, reads the draft itself and offers every tool from the first request', async () => {
    // DashScope thinking mode cannot be told which tool to call. Offered only survey_get_draft first,
    // DeepSeek V4.1 Flash said the write tool was missing in 3 of 3 real runs (2026-11-30).
    const { result, saved, requests, events } = await spSchemeRun([
      () => modelCalls(SP_SCHEME_WRITE_TOOL, { request: 'Two pairwise questions on one page' }),
      () => modelSays('Done.'),
    ], { effort: 'high' });
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(request.enable_thinking, true);
      assert.equal(request.tool_choice, undefined);
      assert.deepEqual(toolNames(request), ['survey_get_draft', 'survey_preview_urls', SP_SCHEME_WRITE_TOOL]);
    }
    assert.match(requests[0].messages.at(-1).content, /^\[Platform\] The platform ran survey_get_draft for you\. Its result:\n.*Draft catalog loaded/);
    // The chat shows the read as before; it is marked as the platform's.
    const read = events.filter((event) => event.type === 'tool.call' && event.payload.name === 'survey_get_draft');
    assert.equal(read.length, 1);
    assert.equal(read[0].payload.argumentOrigin, 'platform');
    assert.deepEqual(read[0].payload.args, { view: 'catalog' });
    assert.equal(events.find((event) => event.type === 'tool.result' && event.payload.name === 'survey_get_draft').payload.ok, true);
    assert.equal(saved.length, 1);
    assert.equal(result.platformWrote, false);
    assert.equal(result.content, 'Done.');
  });

  it('writes the page itself when the model only repeats a read', async () => {
    for (const stepBudget of [undefined, 1]) {
      // eslint-disable-next-line no-await-in-loop
      const { result, saved, requests, events } = await spSchemeRun([
        () => modelCalls('survey_get_draft', { view: 'catalog' }),
        () => modelCalls('survey_preview_urls'),
        () => modelCalls('survey_preview_urls'),
        () => modelCalls('survey_preview_urls'),
        () => modelSays('The page is written.'),
      ], { stepBudget });
      // Three identical steps used to end the run with "stopped without progress" and no page.
      assert.equal(requests.length, 5);
      assert.equal(saved.length, 1);
      assert.equal(result.platformWrote, true);
      assert.equal(result.content, 'The page is written.');
      const call = events.find((event) => event.type === 'tool.call' && event.payload.name === SP_SCHEME_WRITE_TOOL);
      assert.equal(call.payload.argumentOrigin, 'platform');
      assert.match(said(requests[4]), /\[Platform\] You made no call to sp_scheme_write_page/);
    }
  });

  it('does the same when the run is cut into slices, and writes only once', async () => {
    const { result, saved, requests } = await spSchemeRun([
      () => modelCalls('survey_get_draft', { view: 'catalog' }),
      () => modelSays(REFUSAL),
      () => modelSays(REFUSAL),
      () => modelSays('The page is written.'),
    ], { stepBudget: 1 });
    assert.equal(requests.length, 4);
    assert.equal(saved.length, 1);
    assert.equal(result.platformWrote, true);
    assert.equal(result.content, 'The page is written.');
  });
});

