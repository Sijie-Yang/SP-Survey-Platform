import test from 'node:test';
import assert from 'node:assert/strict';
import { createProgressReporter, modelProgress, thinkingTail } from './liveProgress.mjs';
import { isContentFreeRequest, openingReply } from './openingQuestion.mjs';
import { isPromptName, nameFromPrompt } from './spSchemePageTool.mjs';
import { walkCheckFacts } from './designerChat.mjs';
import { eventsToUiMessages } from './events.mjs';
import { resultsWordsFor, PLATFORM_FACTS } from './studyState.mjs';

test('model progress: thinking tail, reply text, tool chars', () => {
  assert.deepEqual(modelProgress({ thinking: 'a', text: '', toolChars: 0 }), { phase: 'thinking', text: 'a' });
  assert.equal(modelProgress({ thinking: 'x', text: 'Hello', toolChars: 0 }).phase, 'replying');
  assert.deepEqual(modelProgress({ thinking: 'x', text: '', toolChars: 120 }), { phase: 'calling', chars: 120 });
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
});

test('suggestions reach the chat message', () => {
  const messages = eventsToUiMessages([
    { seq: 1, type: 'user.message', run_id: 'r1', payload: { content: '帮我做个问卷' } },
    { seq: 2, type: 'assistant.message', run_id: 'r1', payload: { content: '想做什么研究？', suggestions: ['a', 'b', 'c'] } },
    { seq: 3, type: 'run.status', run_id: 'r1', payload: { status: 'completed' } },
  ]);
  assert.deepEqual(messages[1].metadata.suggestions, ['a', 'b', 'c']);
});

test('live progress is shown while running and cleared by the reply', () => {
  const running = eventsToUiMessages([
    { seq: 1, type: 'user.message', run_id: 'r1', payload: { content: 'x' } },
    { seq: 2, type: 'assistant.progress', run_id: 'r1', payload: { step: 1, phase: 'thinking', text: '想一想' } },
  ]);
  assert.equal(running[1].metadata.live.text, '想一想');
  const done = eventsToUiMessages([
    { seq: 1, type: 'user.message', run_id: 'r1', payload: { content: 'x' } },
    { seq: 2, type: 'assistant.progress', run_id: 'r1', payload: { step: 1, phase: 'thinking', text: '想一想' } },
    { seq: 3, type: 'assistant.message', run_id: 'r1', payload: { content: '好了' } },
  ]);
  assert.equal(done[1].metadata?.live, undefined);
  assert.equal(done[1].content, '好了');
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
