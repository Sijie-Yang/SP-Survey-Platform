import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SET_COMPLETION_CODE_TOOL, setCompletionCode } from '../completionCodeSetting.mjs';
import { createDesignerTools } from './designerTools.mjs';
import { applyAssistantModeToTools, getAssistantModePolicy } from './modes.mjs';
import { HELD_WRITE, SP_SCHEME_DESIGNER_SYSTEM, draftChangeRequired } from './designerChat.mjs';
import { asksAboutPage, asksOnlyToCheck, quotedWords } from './pageChangeClaims.mjs';
import { studyStateText } from './studyState.mjs';
import { runToolLoop } from './loop.mjs';
import { resolveModelRoute } from './registry.mjs';
import { createToolRegistry } from './tools.mjs';
import { validateSpSchemePackage, applySpSchemePackage, buildExampleSite, buildSpSchemeText, SP_SCHEME_EXAMPLE_PACKAGE } from '../../../src/lib/spScheme.js';
import { BUILT_IN_RULES } from '../spSchemeGenerate.mjs';

const PAGE = '<!doctype html><html><body><script type="application/json" id="sp-scheme">{}</script><p>page</p></body></html>';

function study(config = {}, publishedVersion = 0) {
  const state = {
    config: { title: 'Streets', pages: [{ name: 'p1', elements: [{ type: 'text', name: 'age' }] }], spSite: { id: 'site_1', html: PAGE }, responseQuota: 50, ...config },
    stamp: 't1',
    saves: [],
  };
  return {
    state,
    io: {
      read: async () => ({ surveyConfig: JSON.parse(JSON.stringify(state.config)), draftUpdatedAt: state.stamp, publishedVersion }),
      save: async (body) => {
        assert.equal(body.expectedDraftUpdatedAt, state.stamp, 'saves with the stamp it read');
        state.saves.push(body);
        state.config = body.surveyConfig;
        state.stamp = `t${state.saves.length + 1}`;
        return { draftUpdatedAt: state.stamp, surveyConfig: state.config };
      },
    },
  };
}

describe('the study\'s fixed completion code', () => {
  it('sets the code and changes nothing else in the draft', async () => {
    const { state, io } = study();
    const before = JSON.parse(JSON.stringify(state.config));
    const result = await setCompletionCode(' HX-2026_a ', io);
    assert.equal(result.saved, true);
    assert.equal(result.completionCode, 'HX-2026_a');
    assert.equal(result.pageChanged, false);
    assert.equal(result.needsPublish, undefined);
    assert.equal(state.saves.length, 1);
    assert.equal(state.saves[0].writer.tool, SET_COMPLETION_CODE_TOOL);
    assert.deepEqual(state.config, { ...before, completionCodeOn: true, completionCode: 'HX-2026_a' });
    assert.equal(state.config.spSite.html, PAGE, 'the page is exactly as it was');
    assert.equal(result.draftUpdatedAt, 't2');
    assert.ok(result.surveyConfig, 'the run counts it as a saved change');
  });

  it('changes and removes the code', async () => {
    const { state, io } = study({ completionCode: 'OLD1' });
    const changed = await setCompletionCode('NEW2', io);
    assert.equal(changed.previousCompletionCode, 'OLD1');
    assert.equal(state.config.completionCode, 'NEW2');
    const removed = await setCompletionCode('', io);
    assert.equal(removed.completionCode, null);
    assert.equal('completionCode' in state.config, false);
    assert.equal(state.config.completionCodeOn, true);
    assert.match(removed.note, /random code of their own/);
  });

  it('turns codes on and off (off is the default, and off also drops the fixed code)', async () => {
    const { state, io } = study();
    const on = await setCompletionCode({ on: true }, io);
    assert.equal(on.completionCodeOn, true);
    assert.equal(on.completionCode, null);
    assert.equal(state.config.completionCodeOn, true);
    assert.equal(on.summary, 'Random completion codes turned on');
    await setCompletionCode({ code: 'P1' }, io);
    const off = await setCompletionCode({ on: false }, io);
    assert.equal(off.completionCodeOn, false);
    assert.equal('completionCodeOn' in state.config, false);
    assert.equal('completionCode' in state.config, false);
    assert.match(off.note, /shows no code/);
    const again = await setCompletionCode({ on: false }, io);
    assert.equal(again.settingUnchanged, true);
    await assert.rejects(() => setCompletionCode({ on: false, code: 'X1' }, io), (error) => error.code === 'INVALID_COMPLETION_CODE');
  });

  it('an old study with a fixed code and no switch counts as on', async () => {
    const { state, io } = study({ completionCode: 'OLD1' });
    const result = await setCompletionCode({ on: true }, io);
    assert.equal(result.settingUnchanged, true);
    assert.equal(state.saves.length, 0);
  });

  it('says so when a published study needs publishing again', async () => {
    const { io } = study({}, 3);
    const result = await setCompletionCode('C1A2B3', io);
    assert.equal(result.needsPublish, true);
    assert.match(result.note, /after they publish again/);
  });

  it('saves nothing when the code is already that', async () => {
    const { state, io } = study({ completionCode: 'SAME' });
    const result = await setCompletionCode('SAME', io);
    assert.equal(result.settingUnchanged, true);
    assert.equal(state.saves.length, 0);
    assert.equal(result.completionCode, 'SAME');
  });

  it('refuses a code that is not letters, digits, - and _ and changes nothing', async () => {
    const { state, io } = study();
    for (const bad of ['完成码一二三', 'two words', 'a<b>', 'x'.repeat(65)]) {
      await assert.rejects(() => setCompletionCode(bad, io), (error) => error.code === 'INVALID_COMPLETION_CODE');
    }
    assert.equal(state.saves.length, 0);
  });
});

describe('the assistant and the completion code', () => {
  const names = (mode) => createDesignerTools({ assistantMode: mode }).map((tool) => tool.name);

  it('offers the tool in SP-Scheme and Classic mode, and not where nothing may be written', () => {
    assert.ok(names('spscheme').includes(SET_COMPLETION_CODE_TOOL));
    assert.ok(names('agent').includes(SET_COMPLETION_CODE_TOOL));
    assert.equal(names('generate').includes(SET_COMPLETION_CODE_TOOL), false);
    const question = applyAssistantModeToTools(createDesignerTools({ assistantMode: 'agent' }), getAssistantModePolicy('question', {}));
    assert.equal(question.some((tool) => tool.name === SET_COMPLETION_CODE_TOOL), false);
  });

  it('the tool refuses a code the platform cannot use with a message the model can act on', async () => {
    const tool = createDesignerTools({ assistantMode: 'spscheme', projectId: 'p1' }).find((item) => item.name === SET_COMPLETION_CODE_TOOL);
    await assert.rejects(() => tool.execute({ code: 'has space' }), (error) => error.code === 'INVALID_TOOL_ARGUMENTS' && /letters, digits/.test(error.message));
  });

  it('tells the assistant and the page writer that a code is a setting, never part of the page', () => {
    assert.match(SP_SCHEME_DESIGNER_SYSTEM, /call survey_set_completion_code with the code they gave/);
    assert.match(SP_SCHEME_DESIGNER_SYSTEM, /Never call sp_scheme_write_page for a completion code/);
    assert.match(SP_SCHEME_DESIGNER_SYSTEM, /do not make one up/);
    assert.match(BUILT_IN_RULES, /Never print a completion, payment or finish code in the page/);
    assert.match(buildSpSchemeText(), /Never print a completion or payment code in your page/);
    assert.match(getAssistantModePolicy('spscheme', {}).systemPrompt, /survey_set_completion_code/);
  });

  it('a run that sets the code counts as a saved change (no page rewrite is forced after it)', async () => {
    const route = resolveModelRoute('qwen-dashscope', 'qwen3.6-flash');
    const originalFetch = globalThis.fetch;
    let turn = 0;
    globalThis.fetch = async () => {
      turn += 1;
      return turn === 1
        ? new Response([
          `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: SET_COMPLETION_CODE_TOOL, arguments: JSON.stringify({ code: 'HX2026' }) } }] }, finish_reason: 'tool_calls' }] })}`,
          'data: [DONE]', '',
        ].join('\n\n'), { status: 200, headers: { 'content-type': 'text/event-stream' } })
        : new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: '完成码已设为 HX2026。' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    };
    try {
      const { state, io } = study();
      let pageWrites = 0;
      const registry = createToolRegistry([
        { name: 'sp_scheme_write_page', minPermission: 'ask', parameters: { type: 'object', properties: { request: { type: 'string' } } }, execute: async () => { pageWrites += 1; return { saved: true, surveyConfig: state.config, draftUpdatedAt: 'x' }; } },
        { name: SET_COMPLETION_CODE_TOOL, minPermission: 'ask', parameters: { type: 'object', properties: { code: { type: 'string' } } }, execute: (args) => setCompletionCode(args.code, io) },
      ]);
      const notes = [];
      const result = await runToolLoop({
        apiKey: 'test-key',
        provider: 'qwen-dashscope',
        baseUrl: route.baseUrl,
        model: route.model.id,
        modelRecord: route.model,
        protocol: route.protocol,
        compat: route.model.compat,
        messages: [{ role: 'user', content: '把完成码设成 HX2026' }],
        registry,
        ctx: { permission: 'edit_draft' },
        requireCapabilities: false,
        requireDraftChange: true,
        writeTools: ['sp_scheme_write_page', SET_COMPLETION_CODE_TOOL],
        onEvent: async () => {},
        platformWrite: () => ({ name: 'sp_scheme_write_page', args: { request: 'x' } }),
        replyWithoutChange: (text) => { notes.push(text); return `${text} (unchanged)`; },
      });
      assert.equal(state.config.completionCode, 'HX2026');
      assert.equal(pageWrites, 0, 'the page writer is not called');
      assert.equal(result.latestDraft.surveyConfig.completionCode, 'HX2026');
      assert.equal(result.content, '完成码已设为 HX2026。');
      assert.deepEqual(notes, [], 'no "nothing was saved" note');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('the study state says whether a fixed code is set', () => {
    const row = (config) => ({ id: 'p1', user_id: 'u1', name: 'Streets', survey_config_draft: { pages: [], ...config } });
    assert.match(studyStateText(row({ completionCode: 'HX2026' })), /one fixed code for everyone who finishes, HX2026\./);
    assert.match(studyStateText(row({})), /Completion code: off, so the thank-you page shows no code/);
    assert.match(studyStateText(row({ completionCodeOn: true })), /on, no fixed code, so each participant gets a random code/);
    assert.match(studyStateText(row({})), /puts its own thank-you page in place of the survey page/);
  });
});

describe('a page never carries the study\'s completion code', () => {
  const html = () => buildExampleSite();
  const embedded = () => JSON.parse(JSON.stringify(SP_SCHEME_EXAMPLE_PACKAGE));

  it('a code written into the survey JSON is left out, with a warning that says where it belongs', () => {
    const pkg = embedded();
    pkg.survey.completionCode = '450120261217';
    const report = validateSpSchemePackage(pkg, { siteHtml: html() });
    assert.equal(report.ok, true, JSON.stringify(report.errors));
    assert.equal('completionCode' in report.survey, false);
    assert.ok(report.warnings.some((item) => /survey_set_completion_code/.test(item.message)));
    assert.equal('completionCode' in applySpSchemePackage(report, { baseConfig: {} }), false);
  });

  it('writing the page again keeps the code the researcher set', () => {
    const pkg = embedded();
    const report = validateSpSchemePackage(pkg, { siteHtml: html() });
    assert.equal(report.ok, true, JSON.stringify(report.errors));
    assert.equal(applySpSchemePackage(report, { baseConfig: { completionCode: 'HX2026', responseQuota: 5 } }).completionCode, 'HX2026');
    assert.equal(applySpSchemePackage(report, { baseConfig: { completionCodeOn: true } }).completionCodeOn, true);
    const withSwitch = embedded();
    withSwitch.survey.completionCodeOn = true;
    const fromPage = validateSpSchemePackage(withSwitch, { siteHtml: html() });
    assert.equal('completionCodeOn' in applySpSchemePackage(fromPage, { baseConfig: {} }), false, 'a page cannot turn codes on');
    assert.equal('completionCode' in applySpSchemePackage(report, { baseConfig: { responseQuota: 5 } }), false);
  });
});

describe('"check only" and questions about the page', () => {
  it('knows a request to look without changing', () => {
    for (const text of ['请仅检查并解释为什么最后一页一直显示正在提交', '只检查一下', '先别改，告诉我原因', '只看不改', 'only check the last screen', 'Just explain what the button does']) {
      assert.equal(asksOnlyToCheck(text), true, text);
    }
    // "change this, leave the rest" is a change request.
    for (const text of ['把标题改大，其他不要改', '只把第三题改成下拉', '加一个完成码 ABC123', 'Change the title only', '检查一下年龄题并修好']) {
      assert.equal(asksOnlyToCheck(text), false, text);
    }
  });

  it('knows a question about how the page behaves, and the words quoted in it', () => {
    for (const text of ['为什么最后一页显示“正在提交…”', '检查一下年龄题', 'Why does it say "Submitting…"?', '提交之后怎么回事']) {
      assert.equal(asksAboutPage(text), true, text);
    }
    for (const text of ['把按钮颜色换成蓝色', '加一个完成码 ABC123', 'Add an age question']) {
      assert.equal(asksAboutPage(text), false, text);
    }
    assert.deepEqual(quotedWords('为什么最后一页显示“正在提交…”，而不是「谢谢」'), ['正在提交…', '谢谢']);
    assert.deepEqual(quotedWords('没有引号'), []);
  });

  it('a "check only" message about a page that exists never requires a saved change', () => {
    assert.equal(draftChangeRequired({ spSchemeMode: true, hasPage: true, problemReport: true, asksToCheck: true }), false);
    assert.equal(draftChangeRequired({ spSchemeMode: true, hasPage: true, policyRequires: true, asksToCheck: true }), false);
    assert.equal(draftChangeRequired({ spSchemeMode: true, hasPage: false, asksToCheck: true }), true);
    assert.equal(HELD_WRITE.saved, false);
    assert.match(HELD_WRITE.error, /Nothing was changed/);
  });
});
