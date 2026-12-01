import { loadSurveyConfigFrom } from './surveyStorage';

jest.mock('./supabase', () => ({ supabase: null }));

test('a project read in full gives its draft without another read, as a copy', async () => {
  global.fetch = jest.fn();
  const project = { id: 'p1', _surveyConfig: { title: 'Draft', showProgressBar: true } };
  const config = await loadSurveyConfigFrom(project);
  expect(config).toEqual({ title: 'Draft', showProgressBar: 'top' });
  expect(config).not.toBe(project._surveyConfig);
  expect(project._surveyConfig.showProgressBar).toBe(true);
  expect(global.fetch).not.toHaveBeenCalled();
});
