import { localizeLoadingStatus } from './assistantStatus';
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
