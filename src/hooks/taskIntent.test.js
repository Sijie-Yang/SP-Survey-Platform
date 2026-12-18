import {
  classifyUserIntent,
  shouldPrepareWrite,
  initialLoadingStatus,
} from './taskIntent';

test('question-mode writes are refused and do not prepare a save', () => {
  expect(classifyUserIntent('把这道题改成7分', 'question').write).toBe(true);
  expect(shouldPrepareWrite({ assistantMode: 'question', message: '把这道题改成7分' })).toBe(false);
  expect(shouldPrepareWrite({ assistantMode: 'adjust', message: '把这道题改成7分' })).toBe(true);
  expect(shouldPrepareWrite({ assistantMode: 'question', message: '现在有几页' })).toBe(false);
  expect(shouldPrepareWrite({ assistantMode: 'agent', message: '现在有几页' })).toBe(false);
});

test('classifies draft, explanation, and mixed goals', () => {
  expect(classifyUserIntent('把标题改成公园感知').goal).toBe('draft_edit');
  expect(classifyUserIntent('主题色改成蓝色').draftWrite).toBe(true);
  expect(classifyUserIntent('设为必答').draftWrite).toBe(true);
  expect(classifyUserIntent('告诉我如何发布但不要实际发布').goal).toBe('answer');
  expect(classifyUserIntent('现在有几页？再加一页知情同意').goal).toBe('mixed');
  expect(shouldPrepareWrite({ assistantMode: 'agent', message: '现在有几页？再加一页知情同意' })).toBe(true);
  expect(shouldPrepareWrite({ assistantMode: 'agent', message: '告诉我如何发布但不要实际发布' })).toBe(false);
});

test('page-count questions are read-only even after a prior publish discussion', () => {
  const intent = classifyUserIntent('现在有几页', 'agent');
  expect(intent.write).toBe(false);
  expect(intent.pageCount).toBe(true);
  expect(intent.publishOrDelete).toBe(false);
  expect(classifyUserIntent('发布到参与者', 'agent').publishOrDelete).toBe(true);
});

test('classifies regenerate and generate even with page-count modifiers', () => {
  expect(classifyUserIntent('重新生成一个至少 8 页、覆盖多数题型的问卷').draftWrite).toBe(true);
  expect(classifyUserIntent('请重新生成一份覆盖多数题型、至少八页的问卷').draftWrite).toBe(true);
  expect(classifyUserIntent('Regenerate a survey with at least 8 pages covering most question types').draftWrite).toBe(true);
  expect(classifyUserIntent('Please design a survey about sidewalk comfort').draftWrite).toBe(true);
  expect(classifyUserIntent('告诉我如何设计问卷').goal).toBe('answer');
  expect(classifyUserIntent('这个问卷现在有几页').goal).toBe('answer');
});

test('a short request to add or take away something on the page is a change', () => {
  ['增加音频数据', '加上录音', '去掉欢迎页的说明', '把背景换成浅蓝色', '插入一段视频', 'add an audio clip', 'remove the slider'].forEach((text) => {
    expect([text, classifyUserIntent(text).draftWrite]).toEqual([text, true]);
  });
  ['为什么添加图片后预览没变', '我的图片更新了吗', 'Why did the image change?', '音频是什么格式'].forEach((text) => {
    expect([text, classifyUserIntent(text).goal]).toEqual([text, 'answer']);
  });
});

test('summarizes unsaved question and page working copies', () => {
  const { summarizeWorkingCopy } = require('./taskIntent');
  expect(summarizeWorkingCopy({
    dirty: true,
    pageDirty: true,
    workingCopy: { title: 'Keyboard title', isRequired: true },
    pageWorkingCopy: { title: 'Page title', description: 'Page blurb' },
  })).toMatch(/NOT saved[\s\S]*question\.title=Keyboard title[\s\S]*page\.title=Page title/);
});

test('initial loading status follows the current mode and intent', () => {
  expect(initialLoadingStatus('question', { write: false })).toBe('Looking up the current settings…');
  expect(initialLoadingStatus('adjust', { write: true })).toBe('Preparing the edit…');
  expect(initialLoadingStatus('generate', { write: true })).toBe('Designing the survey…');
  expect(initialLoadingStatus('agent', { write: true })).toBe('Working on your request…');
});

test('asking for an analysis on the Results page is not a change to the survey', () => {
  for (const text of ['给这道题加个AI分析', '为 custom 题生成分析', '选年龄和安全感评分加一个分析面板', 'add an analysis panel for gender and rating']) {
    const intent = classifyUserIntent(text);
    expect(intent.draftWrite).toBe(false);
    expect(intent.resultsAnalysis).toBe(true);
    expect(shouldPrepareWrite({ assistantMode: 'agent', message: text })).toBe(false);
  }
  expect(classifyUserIntent('加一道题，问大家的数据分析经验').draftWrite).toBe(true);
  expect(classifyUserIntent('做一个问卷分析居民对公园的看法').draftWrite).toBe(true);
  expect(classifyUserIntent('分析面板是什么').resultsAnalysis).toBe(false);
});

test('asking to publish, or for a setting of the study, is not a change to the survey', () => {
  for (const text of ['帮我发布', '发布吧', '可以发布了', '帮我把问卷发布一下', 'Publish it', 'please publish the survey']) {
    const intent = classifyUserIntent(text);
    expect(intent.publishNow).toBe(true);
    expect(intent.draftWrite).toBe(false);
    expect(intent.write).toBe(true);
    expect(shouldPrepareWrite({ assistantMode: 'agent', message: text })).toBe(false);
  }
  for (const text of ['发布后参与者能看到吗', '怎么发布', '先不要发布', '发布了吗', '可以发布吗', 'what happens after I publish', 'don\'t publish yet']) {
    expect(classifyUserIntent(text).publishNow).toBe(false);
  }
  for (const text of ['把研究名称改成“夜间街景”', '把答卷上限设成 200', '最多收 200 份', '取消答卷上限', 'rename the study to Night Streets', 'set the response limit to 200']) {
    const intent = classifyUserIntent(text);
    expect(intent.projectMeta).toBe(true);
    expect(intent.draftWrite).toBe(false);
  }
  const both = classifyUserIntent('把标题改成“夜间街景”，然后发布');
  expect(both.draftWrite).toBe(true);
  expect(both.publishNow).toBe(true);
  expect(classifyUserIntent('把问卷标题改成“夜间街景”').projectMeta).toBe(false);
});
