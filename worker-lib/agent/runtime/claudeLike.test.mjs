import test from 'node:test';
import assert from 'node:assert/strict';
import { createProgressReporter, modelProgress, thinkingTail } from './liveProgress.mjs';
import { isContentFreeRequest, openingReply } from './openingQuestion.mjs';
import { isPromptName, nameFromPrompt } from './spSchemePageTool.mjs';
import { isVagueReport, walkCheckFacts } from './designerChat.mjs';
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
  const stuck = walkCheckFacts({ verdict: 'halt', steps: 4, stoppedAt: '第 2 组' });
  assert.equal(stuck.passed, false);
  assert.match(stuck.text, /Did NOT reach the end/);
  assert.equal(walkCheckFacts(null), null);
});

test('study state says what Results shows per question', () => {
  assert.match(resultsWordsFor({ type: 'imagepicker', name: 'q' }), /TrueSkill/);
  assert.match(resultsWordsFor({ type: 'custom', name: 'q' }), /生成分析/);
  assert.match(PLATFORM_FACTS, /test fill/i);
});
