import test from 'node:test';
import assert from 'node:assert/strict';
import { createProgressReporter, modelProgress, thinkingTail } from './liveProgress.mjs';
import { isContentFreeRequest, openingReply } from './openingQuestion.mjs';
import { isPromptName, nameFromPrompt } from './spSchemePageTool.mjs';
import { answeredWithoutModel, draftChangeRequired, isVagueReport, problemReportPlan, walkCheckFacts } from './designerChat.mjs';
import { eventsToUiMessages } from './events.mjs';
import { resultsWordsFor, PLATFORM_FACTS } from './studyState.mjs';

test('model progress: thinking tail, reply text, tool chars', () => {
  assert.deepEqual(modelProgress({ thinking: 'a', text: '', toolChars: 0 }), { phase: 'thinking', text: 'a' });
  assert.equal(modelProgress({ thinking: 'x', text: 'Hello', toolChars: 0 }).phase, 'replying');
  assert.deepEqual(modelProgress({ thinking: 'x', text: '', toolChars: 120 }), { phase: 'calling', chars: 120 });
  // Words said before a tool call do not hide the call being written.
  assert.equal(modelProgress({ thinking: 'x', text: '好的', toolChars: 300 }).phase, 'calling');
  const long = `${'前面的话。'.repeat(200)}最后一句在这里`;
  const tail = thinkingTail(long, 40);
  assert.ok(tail.length <= 41);
  assert.ok(tail.endsWith('最后一句在这里'));
});

test('progress reporter throttles and keeps the last state', async () => {
  const written = [];
  let clock = 0;
  const reporter = createProgressReporter(async (payload) => { written.push(payload); }, { everyMs: 1000, now: () => clock });
  reporter.report({ n: 1 });
  reporter.report({ n: 2 });
  clock = 1500;
  reporter.report({ n: 3 });
  await reporter.settle();
  assert.deepEqual(written.map((item) => item.n)[0], 1);
  assert.equal(written.at(-1).n, 3);
  reporter.stop();
  reporter.report({ n: 4 });
  await reporter.settle();
  assert.equal(written.at(-1).n, 3);
});

test('progress reporter stops at its budget of writes', async () => {
  const written = [];
  let clock = 0;
  const reporter = createProgressReporter(async (payload) => { written.push(payload); }, { everyMs: 10, maxWrites: 3, now: () => clock });
  for (let n = 0; n < 10; n += 1) {
    clock += 20;
    reporter.report({ n });
  }
  await reporter.settle();
  assert.equal(written.length, 3);
});

test('content-free requests get one question and three starts', () => {
  for (const text of ['帮我做个问卷', '帮我做一个调查', '你好', 'make a survey', 'Create a new study please', '做个问卷吧']) {
    assert.equal(isContentFreeRequest(text), true, text);
  }
  for (const text of ['帮我做个街景安全感问卷', '我想研究公园舒适度', 'make a survey about street safety', '']) {
    assert.equal(isContentFreeRequest(text), false, text);
  }
  const zh = openingReply('帮我做个问卷', 'zh');
  assert.match(zh.content, /想做什么研究/);
  assert.equal(zh.suggestions.length, 3);
  assert.match(openingReply('make a survey', 'en').content, /What would you like/);
  // The researcher's words decide the language, the interface only for a bare greeting.
  assert.match(openingReply('make a survey', 'zh').content, /What would you like/);
  assert.match(openingReply('hi', 'zh').content, /想做什么研究/);
  assert.match(openingReply('你好', 'en').content, /想做什么研究/);
});

test('suggestions reach the chat message', () => {
  const messages = eventsToUiMessages([
    { seq: 1, type: 'user.message', run_id: 'r1', payload: { content: '帮我做个问卷' } },
    { seq: 2, type: 'assistant.message', run_id: 'r1', payload: { content: '想做什么研究？', suggestions: ['a', 'b', 'c'] } },
    { seq: 3, type: 'run.status', run_id: 'r1', payload: { status: 'completed' } },
  ]);
  assert.deepEqual(messages[1].metadata.suggestions, ['a', 'b', 'c']);
});

test('live progress: one row replaced in place, closed by its own step', () => {
  const user = { seq: 1, type: 'user.message', run_id: 'r1', payload: { content: 'x' } };
  // The row sits early in the log but holds the latest state (step 2, the page writer).
  const row = (payload) => ({ seq: 2, type: 'assistant.progress', run_id: 'r1', payload });
  const step0 = [
    { seq: 3, type: 'assistant.delta', run_id: 'r1', payload: { step: 0, content: '好的，我来写。' } },
    { seq: 4, type: 'step.end', run_id: 'r1', payload: { step: 0 } },
    { seq: 5, type: 'step.end', run_id: 'r1', payload: { step: 1 } },
  ];
  const writing = eventsToUiMessages([user, row({ step: 2, phase: 'writing', why: 'write', chars: 900 }), ...step0]);
  assert.equal(writing[1].metadata.live.chars, 900);
  assert.equal(writing[1].content, '好的，我来写。');
  // The reply of the same step arrives: its live copy goes.
  const replied = eventsToUiMessages([user, row({ step: 2, phase: 'replying', text: '写好了' }), ...step0,
    { seq: 6, type: 'assistant.delta', run_id: 'r1', payload: { step: 2, content: '写好了' } }]);
  assert.equal(replied[1].metadata?.live, undefined);
  // A tool call being written is not closed by the words said before it; the step's end closes it.
  const calling = [user, row({ step: 0, phase: 'calling', chars: 300 }),
    { seq: 3, type: 'assistant.delta', run_id: 'r1', payload: { step: 0, content: '好的' } }];
  assert.equal(eventsToUiMessages(calling)[1].metadata.live.phase, 'calling');
  assert.equal(eventsToUiMessages([...calling, { seq: 4, type: 'step.end', run_id: 'r1', payload: { step: 0 } }])[1].metadata?.live, undefined);
  // The run's end closes whatever is left.
  const ended = eventsToUiMessages([user, row({ step: 5, phase: 'thinking', text: '想' }),
    { seq: 3, type: 'run.status', run_id: 'r1', payload: { status: 'failed' } }]);
  assert.equal(ended[1]?.metadata?.live, undefined);
});

test('only a report that names nothing counts as vague', () => {
  for (const text of ['卡住了', '页面不动了，没法继续', "it's stuck", 'it does not work']) assert.equal(isVagueReport(text), true, text);
  for (const text of ['卡在第二屏', '第3组点下一步没反应', '点"开始"按钮没反应', 'error: Expected a number from 1 to 5', 'stuck on the second screen', '']) {
    assert.equal(isVagueReport(text), false, text);
  }
});

test('a study keeps the name the researcher chose', () => {
  const typed = '我想研究新加坡组屋区夜间步行安全感，参与者看街景照片两两比较，一共二十组，最后问年龄性别';
  assert.equal(isPromptName(nameFromPrompt(typed), typed), true);
  assert.equal(isPromptName('新研究', typed), true);
  assert.equal(isPromptName('帮我做个问卷', '街景安全感，两两比较'), true);
  assert.equal(isPromptName('组屋夜间安全', typed), false);
});

test('walk facts: a finished walk says so and asks before rewriting', () => {
  const passed = walkCheckFacts({ verdict: 'ok', steps: 23, recordCounts: [{ name: 'pair', count: 20 }] });
  assert.equal(passed.passed, true);
  assert.match(passed.text, /reached the end/i);
  const stuck = walkCheckFacts({ verdict: 'stuck', steps: 4, stoppedAt: '第 2 组' });
  assert.equal(stuck.passed, false);
  assert.match(stuck.text, /Did NOT reach the end/);
  assert.match(stuck.text, /fix the page there/);
  // Still pressing when the time ran out: says so, and does not send the AI to "fix" that screen.
  const long = walkCheckFacts({ verdict: 'long', steps: 17, stoppedAt: '哪一张更安全？', kind: 'long' });
  assert.equal(long.passed, false);
  assert.match(long.text, /not proof that the page is stuck/);
  assert.doesNotMatch(long.text, /fix the page there/);
  // A halt the walk cannot be sure of (Studio says certain: false): not "fix the page there".
  const unsure = walkCheckFacts({ verdict: 'stuck', steps: 3, stoppedAt: 'Please rate this nighttime street scene', kind: 'halt', certain: false });
  assert.equal(unsure.verdict, 'stuck');
  assert.match(unsure.text, /could not get past the screen "Please rate this nighttime street scene"/);
  assert.match(unsure.text, /not proof that the page is wrong/);
  assert.match(unsure.text, /never say something is fixed when nothing wrong was found/);
  assert.doesNotMatch(unsure.text, /fix the page there|Did NOT reach/);
  // Certain, or an older Studio that does not say: as before.
  assert.match(walkCheckFacts({ verdict: 'stuck', steps: 4, stoppedAt: 'x', kind: 'loop', certain: true }).text, /fix the page there/);
  // The walk's own "Let AI check it" message: the AI is told to read the page and may leave it as it is.
  assert.equal(unsure.asksToCheck, false);
  const asked = walkCheckFacts({ verdict: 'stuck', steps: 3, stoppedAt: '输入验证词', kind: 'halt', certain: false, asked: 'check' });
  assert.equal(asked.asksToCheck, true);
  assert.match(asked.text, /First read the page's code \(survey_get_draft with view "full"\)/);
  // The platform read the code itself and gives it with the facts: no read is asked for.
  const withCode = walkCheckFacts({ verdict: 'stuck', steps: 3, stoppedAt: '输入验证词', kind: 'halt', certain: false, asked: 'check' }, { codeGiven: true });
  assert.match(withCode.text, /The code of the part it names is given below/);
  assert.doesNotMatch(withCode.text, /survey_get_draft/);
  assert.match(withCode.text, /call no write tool/);
  assert.match(asked.text, /call no write tool/);
  assert.equal(walkCheckFacts({ verdict: 'long', steps: 150, kind: 'long', asked: 'check' }).asksToCheck, true);
  assert.equal(walkCheckFacts({ verdict: 'stuck', steps: 3, kind: 'loop', certain: true, asked: 'fix' }).asksToCheck, false);
  assert.equal(walkCheckFacts(null), null);
});

test('study state says what Results shows per question', () => {
  assert.match(resultsWordsFor({ type: 'imagepicker', name: 'q' }), /TrueSkill/);
  assert.match(resultsWordsFor({ type: 'custom', name: 'q' }), /生成分析/);
  assert.match(PLATFORM_FACTS, /test fill/i);
  // Seen on production 2026-12-18: on a survey with no images the assistant called a real response a test fill.
  assert.match(PLATFORM_FACTS, /uses no images has no test fills/);
  assert.doesNotMatch(PLATFORM_FACTS, /made while the media library was still empty is a test fill/);
});

test('a report that names nothing is fixed only when the walk found where the page stops', () => {
  const plan = (message, walkVerdict, extra = {}) => problemReportPlan({ spSchemeMode: true, message, walkVerdict, ...extra });
  // No walk result, still running, ran out of time, or finished: ask one question first.
  for (const verdict of [null, 'running', 'long', 'ok', 'unmet']) assert.equal(plan('卡住了', verdict).askFirst, true, String(verdict));
  // The walk found the stop: fix it.
  assert.deepEqual(plan('卡住了', 'stuck'), { problemReport: true, askFirst: false });
  // A report with details is fixed as before, whatever the walk says.
  assert.equal(plan('第3组点下一步没反应，卡住了', 'ok').askFirst, false);
  assert.equal(plan('error: Expected a number from 1 to 5', null).askFirst, false);
  // Not a problem report, another mode, or a change the message itself asks for.
  assert.deepEqual(plan('把标题改短一点', 'ok'), { problemReport: false, askFirst: false });
  assert.equal(problemReportPlan({ spSchemeMode: false, message: '卡住了' }).problemReport, false);
  assert.equal(plan('卡住了', null, { requireDraftChange: true }).askFirst, false);
});

test('the opening question is answered within the request: only on a blank study, in SP-Scheme mode, for a message with nothing to build from', async () => {
  // Measured on production 2026-12-17: this reply takes 1 s once the run starts, but the run waited
  // 5 s in the queue when it was idle and 19 s behind other runs. No model is called, so no queue.
  let reads = 0;
  const blank = async () => { reads += 1; return { blank: true }; };
  const hasPage = async () => { reads += 1; return { blank: false }; };
  const body = { assistantMode: 'spscheme', projectId: 'p1', message: '帮我做个问卷' };
  assert.equal(await answeredWithoutModel({}, 'u1', body, { loadInfo: blank }), true);
  assert.equal(await answeredWithoutModel({}, 'u1', body, { loadInfo: hasPage }), false);
  reads = 0;
  // An ordinary message, another mode, no study, a follow-up run: no extra read, and the queue as before.
  assert.equal(await answeredWithoutModel({}, 'u1', { ...body, message: '两两比较街景，20 组' }, { loadInfo: blank }), false);
  assert.equal(await answeredWithoutModel({}, 'u1', { ...body, assistantMode: 'agent' }, { loadInfo: blank }), false);
  assert.equal(await answeredWithoutModel({}, 'u1', { ...body, projectId: '' }, { loadInfo: blank }), false);
  assert.equal(await answeredWithoutModel({}, 'u1', { ...body, _parentRunId: 'r0' }, { loadInfo: blank }), false);
  assert.equal(reads, 0);
});

test('the walk-through\'s request to check does not force a change; everything else is as before', () => {
  const need = (extra) => draftChangeRequired({ spSchemeMode: true, hasPage: true, ...extra });
  // A problem report, a request the policy takes as a change, a study with no page: a change is required.
  assert.equal(need({ problemReport: true }), true);
  assert.equal(need({ policyRequires: true }), true);
  assert.equal(need({ hasPage: false }), true);
  assert.equal(need({ problemReport: true, askFirst: true }), false);
  assert.equal(need({}), false);
  // The same message sent by "Let AI check it": the AI may answer that the page is right.
  assert.equal(need({ problemReport: true, asksToCheck: true }), false);
  assert.equal(need({ policyRequires: true, asksToCheck: true }), false);
  // No page yet: there is nothing to check, so it is written.
  assert.equal(need({ hasPage: false, asksToCheck: true }), true);
  // Classic mode is not touched by the marker.
  assert.equal(draftChangeRequired({ spSchemeMode: false, policyRequires: true, asksToCheck: true }), true);
});
