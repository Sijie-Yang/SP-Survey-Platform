import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildExampleSite } from '../../src/lib/spScheme.js';
import { BENCH_PROMPTS, runModelBenchJob, startModelBench, uiDefaultEffort } from './modelBench.mjs';
import { resolveModelRoute } from './runtime/registry.mjs';

const GOOD = buildExampleSite().trim();
const route = async () => ({ apiKey: 'k', provider: 'x', model: 'm', modelRecord: { maxTokens: 8000 }, keySource: 'user' });

describe('model bench', () => {
  it('queues one job per description and checks the route first', async () => {
    const jobs = [];
    const writes = [];
    const out = await startModelBench({}, 'u1', { provider: 'openrouter', model: 'a/b:free', benchId: 'bench-0001' }, {
      dispatch: async (job) => jobs.push(job),
      resolveRoute: route,
      write: async (key, body) => writes.push({ key, body }),
    });
    assert.equal(out.benchId, 'bench-0001');
    assert.equal(jobs.length, BENCH_PROMPTS.length);
    assert.equal(jobs.some((job) => job.promptId === 'assistant-zh'), true);
    assert.equal(jobs.some((job) => job.promptId === 'assistant-hidden-tool-zh'), true);
    assert.equal(jobs[0].kind, 'model-bench');
    assert.equal(Number.isFinite(jobs[0].queuedAt), true);
    assert.match(writes[0].key, /^_admin-model-bench\/bench-0001\/openrouter__a-b-free__/);
    await assert.rejects(startModelBench({}, 'u1', { provider: 'p', model: 'm', prompts: ['nope'] }, { dispatch: async () => {}, resolveRoute: route }), /Unknown prompt/);
    await assert.rejects(startModelBench({}, 'u1', { provider: 'p', model: 'm' }, {
      dispatch: async () => {},
      resolveRoute: async () => { throw new Error('No API key configured.'); },
    }), /No API key/);
  });

  it('runs the production page writer and records pass, rounds and timing', async () => {
    let saved;
    // The page, then "OK" to the platform's image facts.
    let n = 0;
    const chat = async () => ({ content: (n += 1) === 1 ? `Done.\n\`\`\`html\n${GOOD}\n\`\`\`` : 'OK', usage: { prompt_tokens: 10, completion_tokens: 20 } });
    await runModelBenchJob({}, { userId: 'u1', benchId: 'b', provider: 'x', model: 'm', promptId: 'pairwise-zh', queuedAt: Date.now() - 4000 }, {
      chat, resolveRoute: route, write: async (body) => { saved = body; },
    });
    assert.equal(saved.status, 'done');
    // How long the job waited in the queue, and what the page declares.
    assert.equal(saved.queueWaitMs >= 4000 && saved.queueWaitMs < 9000, true);
    assert.equal(saved.questions.some((q) => q.type === 'imagepicker' && q.imageCount === 2), true);
    assert.equal(saved.passed, true);
    assert.equal(saved.firstTry, true);
    assert.equal(saved.rounds, 2);
    assert.equal(saved.repairs, 0);
    assert.equal(saved.imageCheck, 'ok');
    assert.match(saved.imagePlan[0], /draws 2 images at random/);
    assert.match(saved.imageNote, /not a fixed pair/);
    assert.equal(saved.calls.length, 2);
    assert.deepEqual(saved.calls[0].usage, { prompt_tokens: 10, completion_tokens: 20 });
    assert.equal(saved.html, GOOD);
  });

  it('records a failed model call instead of throwing', async () => {
    let saved;
    await runModelBenchJob({}, { userId: 'u1', benchId: 'b', provider: 'x', model: 'm', promptId: 'rating-en' }, {
      chat: async () => { throw new Error('429 rate limited'); }, resolveRoute: route, write: async (body) => { saved = body; },
    });
    assert.equal(saved.status, 'failed');
    assert.match(saved.error, /429/);
    assert.match(saved.calls[0].error, /429/);
  });

  describe('the whole Assistant run in SP-Scheme mode', () => {
    const sse = (delta, finish) => new Response(
      `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\ndata: [DONE]\n\n`,
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    );
    const calls = (name, args = {}) => sse({ tool_calls: [{ index: 0, id: `c_${name}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, 'tool_calls');
    const says = (content) => sse({ content }, 'stop');
    const loopRoute = async () => {
      const found = resolveModelRoute('qwen-dashscope', 'deepseek-v4.1-flash');
      return { apiKey: 'k', provider: 'qwen-dashscope', baseUrl: found.baseUrl, model: found.model.id, modelRecord: found.model, protocol: found.protocol, compat: found.model.compat, keySource: 'subsidy' };
    };
    // The page writer: the page, then "OK" to the platform's image facts.
    const pageChat = () => {
      let n = 0;
      return async () => ({ content: (n += 1) === 1 ? `Made it.\n\`\`\`html\n${GOOD}\n\`\`\`` : 'OK', usage: {} });
    };
    async function run(promptId, script) {
      const requests = [];
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (_url, init) => {
        requests.push(JSON.parse(init.body));
        return script[Math.min(requests.length, script.length) - 1]();
      };
      let saved;
      try {
        await runModelBenchJob({}, { userId: 'u1', benchId: 'b', provider: 'qwen-dashscope', model: 'deepseek-v4.1-flash', promptId }, {
          chat: pageChat(), resolveRoute: loopRoute, write: async (body) => { saved = body; },
        });
      } finally {
        globalThis.fetch = originalFetch;
      }
      return { saved, requests };
    }

    it('records a model that calls the write tool itself', async () => {
      const { saved, requests } = await run('assistant-no-thinking-zh', [
        () => calls('survey_get_draft', { view: 'catalog' }),
        () => calls('sp_scheme_write_page', { request: 'two pairwise questions' }),
        () => says('写好了。'),
      ]);
      assert.equal(saved.status, 'done');
      assert.equal(saved.assistantRun, true);
      assert.equal(saved.passed, true);
      assert.equal(saved.writeToolCalledBy, 'model');
      assert.deepEqual(saved.toolCalls.map((call) => call.name), ['survey_get_draft', 'sp_scheme_write_page']);
      assert.equal(saved.reply, '写好了。');
      assert.equal(saved.html, GOOD);
      // The model is told the study as the Assistant is: the system prompt of SP-Scheme mode and the study state.
      assert.match(requests[0].messages[0].content, /SP-Scheme mode/);
      assert.match(requests[0].messages[0].content, /Study: "Bench study"/);
    });

    it('records a model that never calls it: the platform writes the page, and what the model said is kept', async () => {
      const { saved } = await run('assistant-zh', [
        () => calls('survey_get_draft', { view: 'catalog' }),
        () => says('这个工具不在我的工具列表里。'),
        () => says('这个工具不在我的工具列表里。'),
        () => says('页面已写好。'),
      ]);
      assert.equal(saved.passed, true);
      assert.equal(saved.writeToolCalledBy, 'platform');
      assert.deepEqual(saved.saidInsteadOfCalling, ['这个工具不在我的工具列表里。']);
      assert.equal(saved.reply, '页面已写好。');
    });

    it('a vague change on a study that has a page: the page is written again, by the platform when the model only asks back', async () => {
      const asked = await run('assistant-vague-change-zh', [
        () => says('您想要哪一种音频？1. 配图环境声 2. 独立音频 3. 背景音 4. 录音回答'),
        () => says('请问是哪一种？'),
        () => says('我按最常见的理解加了音频。'),
      ]);
      // The request is read as a change (taskIntent), so a model that asks back twice does not end the
      // run: the platform makes the write call with the researcher's words (2026-12-17: both real
      // models only asked back while this request was read as a question).
      assert.equal(asked.saved.passed, true);
      assert.equal(asked.saved.writeToolCalledBy, 'platform');
      assert.deepEqual(asked.saved.intent, ['draft_edit']);
      assert.match(asked.requests[0].messages[0].content, /do not send back a list of options/);
      const changed = await run('assistant-vague-change-zh', [
        () => calls('sp_scheme_write_page', { request: 'play one sound clip with each picture' }),
        () => says('我按“每张图配一段声音”来做了。'),
      ]);
      assert.equal(changed.saved.passed, true);
      assert.equal(changed.saved.writeToolCalledBy, 'model');
    });

    it('runs with the thinking level the Assistant picks for the model, or with thinking off when asked', async () => {
      // DeepSeek V4.1 Flash on DashScope: the Assistant picks "high"; Qwen 3.6 Flash: "off".
      assert.equal(uiDefaultEffort(resolveModelRoute('qwen-dashscope', 'deepseek-v4.1-flash').model), 'high');
      assert.equal(uiDefaultEffort(resolveModelRoute('qwen-dashscope', 'qwen3.6-flash').model), 'off');
      const write = [
        () => calls('sp_scheme_write_page', { request: 'two pairwise questions' }),
        () => says('写好了。'),
      ];
      const thinking = await run('assistant-zh', write);
      assert.equal(thinking.saved.effort, 'high');
      assert.equal(thinking.requests[0].enable_thinking, true);
      // Thinking on DashScope cannot be told which tool to call. The model is offered every tool
      // from its first request (offered one, it says the others are missing: 3 of 3 real runs,
      // 2026-11-30), and the platform has read the draft for it.
      assert.equal(thinking.requests[0].tool_choice, undefined);
      assert.deepEqual(thinking.requests[0].tools.map((tool) => tool.function.name), ['survey_get_draft', 'survey_preview_urls', 'sp_scheme_write_page']);
      assert.match(thinking.requests[0].messages.at(-1).content, /^\[Platform\] The platform ran survey_get_draft for you/);
      assert.deepEqual(thinking.saved.toolCalls, [
        { step: 0, name: 'survey_get_draft', by: 'platform' },
        { step: 0, name: 'sp_scheme_write_page', by: 'model', request: 'two pairwise questions' },
      ]);
      // The questions the page declares, as Results will treat them.
      assert.deepEqual(thinking.saved.questions.find((q) => q.type === 'imagepicker'), { name: 'safety_duel', type: 'imagepicker', imageCount: 2, trialCount: 3 });
      assert.equal(thinking.saved.passed, true);
      const plain = await run('assistant-no-thinking-zh', [() => calls('survey_get_draft', { view: 'catalog' }), ...write]);
      assert.equal(plain.saved.effort, 'none');
      assert.equal(plain.requests[0].enable_thinking, false);
      assert.deepEqual(plain.requests[0].tool_choice, { type: 'function', function: { name: 'survey_get_draft' } });
      assert.equal(plain.saved.passed, true);
    });

    it('a model that only repeats a read: the platform writes the page', async () => {
      const { saved } = await run('assistant-hidden-tool-zh', [
        () => calls('survey_preview_urls'),
        () => calls('survey_preview_urls'),
        () => calls('survey_preview_urls'),
        () => says('页面已写好。'),
      ]);
      assert.equal(saved.error, undefined);
      assert.deepEqual(saved.toolCalls.map((call) => `${call.name} by ${call.by}`), [
        'survey_get_draft by platform',
        'survey_preview_urls by model', 'survey_preview_urls by model', 'survey_preview_urls by model',
        'sp_scheme_write_page by platform',
      ]);
      assert.equal(saved.passed, true);
      assert.equal(saved.writeToolCalledBy, 'platform');
      assert.equal(saved.html, GOOD);
      assert.equal(saved.reply, '页面已写好。');
    });

    it('a model that is not offered the write tool: the platform writes the page', async () => {
      const { saved, requests } = await run('assistant-hidden-tool-zh', [
        () => calls('survey_get_draft', { view: 'catalog' }),
        () => says('我没有写页面的工具。'),
        () => says('我没有写页面的工具。'),
        () => says('页面已写好。'),
      ]);
      for (const request of requests) {
        assert.equal(request.tools.some((tool) => tool.function.name === 'sp_scheme_write_page'), false);
      }
      assert.deepEqual(saved.toolsOfferedToModel, ['survey_get_draft', 'survey_preview_urls']);
      assert.equal(saved.passed, true);
      assert.equal(saved.writeToolCalledBy, 'platform');
      assert.equal(saved.html, GOOD);
      assert.equal(saved.reply, '页面已写好。');
    });
  });
});

