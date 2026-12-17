import { liveProgressLine, localizeLoadingStatus, replyWithLive, toolLabel, toolSummaryText } from './assistantStatus';
import { adminI18n } from '../contexts/adminI18n';

const zh = adminI18n.zh;
const en = adminI18n.en;

test('a tool is named by what it does, in the interface language', () => {
  expect(localizeLoadingStatus('Using sp_scheme_write_page…', zh)).toBe('正在写参与者页面…');
  expect(localizeLoadingStatus('Using survey_get_draft…', zh)).toBe('正在读取当前问卷…');
  expect(localizeLoadingStatus('Using sp_scheme_write_page…', en)).toBe('Writing the participant page…');
  expect(localizeLoadingStatus('Using survey_apply_operations.', en)).toBe('Changing the survey…');
});

test('steps and fixed lines are translated; an unknown tool keeps its name', () => {
  expect(localizeLoadingStatus('Working on step 3…', zh)).toBe('正在执行第 3 步…');
  expect(localizeLoadingStatus('Verifying saved draft…', zh)).toBe('正在核对刚保存的草稿…');
  expect(localizeLoadingStatus('Queued…', zh)).toBe('已排队，等待开始…');
  expect(localizeLoadingStatus('Using survey_export_project…', zh)).toBe('正在调用 survey_export_project…');
  expect(localizeLoadingStatus('', zh)).toBe('');
  expect(localizeLoadingStatus('Using survey_get_draft…')).toBe('Using survey_get_draft…');
});

test('the live line says what the AI is doing right now, in plain words', () => {
  expect(liveProgressLine({ phase: 'thinking', text: '用户要 20 组比较，先调用 sp_scheme_write_page' }, 'zh'))
    .toBe('思考：用户要 20 组比较，先调用 写参与者页面');
  expect(liveProgressLine({ phase: 'thinking', text: '' }, 'zh')).toBe('');
  // Thinking in English is not shown to a researcher who reads Chinese; an English interface shows it.
  expect(liveProgressLine({ phase: 'thinking', text: 'The user wants 20 pairs. Ask one short question — "卡在哪一步？"' }, 'zh')).toBe('');
  expect(liveProgressLine({ phase: 'thinking', text: 'The user wants 20 pairs.' }, 'en')).toBe('Thinking: The user wants 20 pairs.');
  expect(liveProgressLine({ phase: 'writing', why: 'write', round: 0, chars: 3200 }, 'zh')).toBe('正在写页面 · 已写 3,200 字');
  expect(liveProgressLine({ phase: 'writing', why: 'repair', round: 1, chars: 0, problems: 2 }, 'zh')).toBe('平台检查发现 2 处问题，正在修改（第 2 轮）');
  expect(liveProgressLine({ phase: 'writing', why: 'repair', round: 1, chars: 500, problems: 1 }, 'en'))
    .toBe('The platform check found 1 problem; fixing it (round 2) · 500 characters written');
  expect(liveProgressLine({ phase: 'replying', text: '好了' }, 'zh')).toBe('');
  expect(liveProgressLine(null, 'zh')).toBe('');
});

test('steps are named by what they do, and their results are translated', () => {
  expect(toolLabel({ name: 'survey_get_draft' }, 'zh')).toBe('读取问卷');
  expect(toolLabel({ name: 'sp_scheme_write_page' }, 'en')).toBe('Write the participant page');
  expect(toolLabel({ name: 'some_new_tool' }, 'zh')).toBe('some_new_tool');
  expect(toolSummaryText('Draft catalog loaded', 'zh')).toBe('读到了问卷');
  expect(toolSummaryText('Question q3 loaded', 'zh')).toBe('看了题目 q3');
  expect(toolSummaryText('Draft catalog loaded', 'en')).toBe('Draft catalog loaded');
});

test('the answer being written is shown after what was already said', () => {
  const live = { phase: 'replying', text: '页面写好了，一共' };
  expect(replyWithLive({ content: '', metadata: { live } }, true)).toBe('页面写好了，一共');
  expect(replyWithLive({ content: '好的，我来写。', metadata: { live } }, true)).toBe('好的，我来写。\n\n页面写好了，一共');
  expect(replyWithLive({ content: '页面写好了，一共', metadata: { live } }, true)).toBe('页面写好了，一共');
  expect(replyWithLive({ content: '好的', metadata: { live } }, false)).toBe('好的');
  expect(replyWithLive({ content: '好的', metadata: { live: { phase: 'thinking', text: 'x' } } }, true)).toBe('好的');
});
