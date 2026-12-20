import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ResultsAnalysis, { QuestionCard, buildQuestionCardProps } from './ResultsAnalysis';
import { RegionProvider } from '../../contexts/RegionContext';
import { createResultsReport, readResultsReport, reportStorageKey, writeResultsReport } from '../../lib/resultsReportStore';
import { saveProjectFull } from '../../lib/projectManager';
import { fetchAdminResponsePage } from '../../lib/adminResults';

// The page has loaded n responses: the count at the left end of the bar.
// Opens a question card (every card starts folded).
const openCard = async (name) => {
  const button = await screen.findByRole('button', { name: new RegExp(`^(Expand|Collapse) analysis: ${name}$`) });
  if (button.getAttribute('aria-expanded') !== 'true') fireEvent.click(button);
  return button;
};
const loaded = (n) => waitFor(() => expect(screen.getByTestId('results-count').textContent).toMatch(new RegExp(`^${n}\\D`)));
import { getSkillById } from '../../lib/skillManager';

jest.mock('../../lib/supabase', () => ({supabase: null}));
jest.mock('../../lib/skillManager', () => ({ getSkillById: jest.fn() }));
jest.mock('../../lib/projectManager', () => ({saveProjectFull: jest.fn()}));
jest.mock('./ImagePerceptionPanel', () => () => null);
jest.mock('../../lib/adminResults', () => ({
  fetchAdminResponsePage: jest.fn(),
  fetchOwnerResponsePage: jest.fn(),
  createResponseLoadSession: () => ({ contracts: new Map(), mode: 'auto' }),
}));

const q = {name: 'q', type: 'rating', title: 'Comfort'};
const config = {pages: [{name: 'page', elements: [q]}]};
const responses = [
  {id: 'one', participant_id: 'p1', responses: {q: 1}},
  {id: 'two', participant_id: 'p1', responses: {q: 5}},
];
beforeEach(() => { localStorage.clear(); jest.clearAllMocks(); });

test('platform admin reads the selected project through the admin API without delete controls', async () => {
  fetchAdminResponsePage.mockResolvedValueOnce(responses).mockResolvedValue([]);
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'other-owner-project', name: 'Other project' }} surveyConfig={config} adminMode /></RegionProvider>);
  await loaded(2);
  // readAllResponsePages passes the in-flight AbortSignal so a newer load can cancel this page.
  expect(fetchAdminResponsePage).toHaveBeenCalledWith('other-owner-project', 0, null, expect.any(Object), expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(screen.queryByRole('tab', { name: /^Data$/i })).toBeNull();
  expect(screen.getByRole('tab', { name: /^Questions$/i }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('tab', { name: /Response records/i }));
  expect(screen.getAllByRole('button', {name: 'View'})).toHaveLength(2);
  expect(screen.queryByRole('button', {name: 'Delete this response'})).toBeNull();
  expect(saveProjectFull).not.toHaveBeenCalled();
});

test('platform admin can generate an AI analysis for a custom question and sees the saved one', async () => {
  const customConfig = { pages: [{ name: 'p1', elements: [{ type: 'custom', name: 'q', title: 'Custom' }] }] };
  fetchAdminResponsePage.mockResolvedValueOnce(responses).mockResolvedValue([]);
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'other-owner-project', metadata: { resultsAiAnalyses: {} } }} surveyConfig={customConfig} adminMode /></RegionProvider>);
  await loaded(2);
  fireEvent.click(screen.getByRole('tab', { name: /^Questions$/i }));
  await openCard('q');
  expect(await screen.findByTestId('ai-analysis-generate')).toBeTruthy();
});

test('a custom task whose records rate several images on the same items gets a platform table before any model', async () => {
  const task = { type: 'skillquestion', name: 'task', title: 'Rural scenes', skillId: 'skill_rural', skillRevision: 2 };
  const taskConfig = { pages: [{ name: 'p1', elements: [task] }] };
  const scene = (id, a1) => ({ imageId: id, imageName: `${id}__1a6d.jpg`, ratings: { A1: a1, M1: 4, S3: 3 } });
  const rows = [
    { id: 'a', participant_id: 'p1', responses: { task: { scenes: [scene('P027B', 1), scene('P034B', 5)], complete: true } } },
    { id: 'b', participant_id: 'p2', responses: { task: { scenes: [scene('P027B', 4), scene('P034B', 5)], complete: true } } },
  ];
  getSkillById.mockResolvedValue({ sourceHtml: '<script>SPSkill.setAnswer({ scenes })</script>' });
  fetchAdminResponsePage.mockResolvedValueOnce(rows).mockResolvedValue([]);
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'other-owner-project', metadata: { resultsAiAnalyses: {} } }} surveyConfig={taskConfig} adminMode /></RegionProvider>);
  await loaded(2);
  fireEvent.click(screen.getByRole('tab', { name: /^Questions$/i }));
  await openCard('task');
  const table = within(await screen.findByTestId('ai-analysis-platform'));
  expect(table.getByText('A1')).toBeTruthy();
  const p027 = table.getByRole('row', { name: /P027B__1a6d\.jpg/ });
  // mean of A1 over the two raters, then n
  expect(within(p027).getByText('2.500')).toBeTruthy();
  expect(within(p027).getByText('2')).toBeTruthy();
  expect(screen.getByTestId('ai-analysis-generate')).toBeTruthy();
  await waitFor(() => expect(getSkillById).toHaveBeenCalledWith('skill_rural', 2));
});

test('unreadable admin rows are skipped so the rest of the project still loads', async () => {
  fetchAdminResponsePage.mockResolvedValueOnce([
    ...responses,
    { id: 'bad', _unreadable: true, _unreadableReason: 'oversized_or_timeout', responses: {} },
  ]).mockResolvedValue([]);
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'other-owner-project' }} surveyConfig={config} adminMode /></RegionProvider>);
  await loaded(2);
  expect(screen.getByText(/too large or unreadable/i)).toBeTruthy();
  expect(screen.queryByText(/Failed to load responses/)).toBeNull();
});

test('admin permission errors are shown instead of falling back to local responses', async () => {
  const denied = new Error('仅平台管理员可以查看此项目的答卷。');
  denied.requestId = 'req-admin-forbidden';
  denied.stage = 'admin';
  fetchAdminResponsePage.mockRejectedValue(denied);
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'restricted-project' }} surveyConfig={config} adminMode /></RegionProvider>);
  expect(await screen.findByText(/仅平台管理员可以查看此项目的答卷/)).toBeTruthy();
  expect(screen.getByText(/req-admin-forbidden/)).toBeTruthy();
  expect(screen.queryByText(/2 \/ 2 submissions in analysis/)).toBeNull();
  expect(screen.getByTestId('results-count').textContent).toMatch(/^–/);
  fetchAdminResponsePage.mockResolvedValueOnce(responses).mockResolvedValue([]);
  fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
  await loaded(2);
});

test('collapsed question cards do not mount their analysis until expanded', async () => {
  const picker = { name: 'safe', type: 'imagepicker', title: 'Safer?' };
  const rows = [
    { id: 'a', participant_id: 'p1', responses: { safe: { answer: 'https://m.example/x.jpg', shown_images: ['https://m.example/x.jpg', 'https://m.example/y.jpg'] } } },
    { id: 'b', participant_id: 'p2', responses: { safe: { answer: 'https://m.example/y.jpg', shown_images: ['https://m.example/x.jpg', 'https://m.example/y.jpg'] } } },
  ];
  render(<RegionProvider><QuestionCard {...buildQuestionCardProps(picker, rows)} /></RegionProvider>);
  expect(screen.getByText(/2 \/ 2 submissions answered/)).toBeTruthy();
  expect(screen.queryByText(/Paper methods/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Expand analysis: safe' }));
  expect(await screen.findByText(/TrueSkill \(pairwise/)).toBeTruthy();
  expect(screen.queryByText(/Paper methods/)).toBeNull();
  expect(screen.getByText('Coverage and reliability')).toBeTruthy();
});

test('question card uses submission denominator for repeat participants', () => {
  render(<RegionProvider><QuestionCard {...buildQuestionCardProps(q, responses)} /></RegionProvider>);
  expect(screen.getByText(/2 \/ 2 submissions answered \(100%\) · 1 participants/)).toBeTruthy();
});

test('a test fill on sample images counts for its questions; a one-question practice only for that question', () => {
  const testFill = {id: 'fill', participant_id: 'p9', responses: {q: 4}, survey_metadata: {practice_mode: true, practice_question: null, practice_reason: 'preview_media_library'}};
  const { unmount } = render(<RegionProvider><QuestionCard {...buildQuestionCardProps(q, [testFill])} /></RegionProvider>);
  expect(screen.getByText(/1 \/ 1 submissions answered \(100%\)/)).toBeTruthy();
  unmount();
  const otherPractice = {id: 'practice', participant_id: 'p9', responses: {other: 4}, survey_metadata: {practice_mode: true, practice_question: 'other'}};
  expect(buildQuestionCardProps(q, [otherPractice]).totalResponses).toBe(0);
});

test('a test fill stays out of the results even when practice is included; it is one more button beside the version', async () => {
  const testFill = {id: 'fill', participant_id: 'p9', responses: {q: 4}, survey_metadata: {practice_mode: true, practice_reason: 'preview_media_library', survey_revision: 'sha256:draft'}};
  const previousFetch = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({ok: true, json: async () => ({responses: [...responses, testFill]})});
  try {
    render(<RegionProvider><ResultsAnalysis currentProject={{id: 'project', name: 'Project'}} surveyConfig={{...config, includeResearcherPractice: true}} /></RegionProvider>);
    await loaded(2);
    const box = screen.getByTestId('results-version-switch');
    // The draft the fill was made on is not a version of its own.
    expect(within(box).queryByTestId('results-version-sha256:draft')).toBeNull();
    const version = within(box).getByTestId('results-version-historical_unknown');
    const fills = within(box).getByTestId('results-version-test-fills');
    expect(version.textContent).toMatch(/· 2$/);
    expect(version.getAttribute('aria-pressed')).toBe('true');
    expect(fills.textContent).toBe('Test fills · 1');
    expect(within(box).getByTestId('results-version-hint').textContent).toContain('Test fills are not part of the results. Press it to look at them.');
    fireEvent.click(fills);
    await loaded(1);
    expect(fills.getAttribute('aria-pressed')).toBe('true');
    expect(version.getAttribute('aria-pressed')).toBe('false');
    expect(within(box).getByTestId('results-version-hint').textContent).toMatch(/^Shown now: 1 test fill\(s\) on the newest draft, filled in your preview or through the link on the platform's sample images.+not part of the results or of a download\.$/);
    fireEvent.click(version);
    await loaded(2);
    expect(version.getAttribute('aria-pressed')).toBe('true');
  } finally { global.fetch = previousFetch; }
});

test('test fills made on different drafts are one entry that shows only the newest draft\'s fills', async () => {
  const fill = (id, revision, created) => ({id, participant_id: id, created_at: created, responses: {q: 4}, survey_metadata: {practice_mode: true, practice_reason: 'preview_media_library', survey_revision: revision}});
  const previousFetch = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({ok: true, json: async () => ({responses: [fill('a', 'sha256:one', '2026-12-01T00:00:00Z'), fill('b', 'sha256:two', '2026-12-02T00:00:00Z'), fill('c', 'sha256:two', '2026-12-03T00:00:00Z')]})});
  try {
    render(<RegionProvider><ResultsAnalysis currentProject={{id: 'project', name: 'Project'}} surveyConfig={config} initialDataSource="practice" /></RegionProvider>);
    await loaded(2);
    const box = screen.getByTestId('results-version-switch');
    expect(within(box).getAllByRole('button', { pressed: true })).toHaveLength(1);
    expect(within(box).queryAllByRole('button', { pressed: false })).toHaveLength(0);
    expect(within(box).getByTestId('results-version-test-fills').textContent).toBe('Test fills · 2');
    expect(within(box).getByTestId('results-version-hint').textContent).toMatch(/ 1 more was filled on earlier drafts with other questions and is not shown\.$/);
    expect(within(box).getByTestId('results-version-test-fills').getAttribute('aria-pressed')).toBe('true');
  } finally { global.fetch = previousFetch; }
});

test('filter preference does not save the survey and submission details are available', async () => {
  const previousFetch = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({ok: true, json: async () => ({responses})});
  try {
    render(<RegionProvider><ResultsAnalysis currentProject={{id: 'project', name: 'Project'}} surveyConfig={config} /></RegionProvider>);
    await loaded(2);
    fireEvent.click(screen.getByRole('button', { name: /Filters/i }));
    fireEvent.click(screen.getByRole('switch', {name: 'Include researcher practice'}));
    expect(saveProjectFull).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem('sp-analysis-prefs:project')).includePractice).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Filters' })).toBeNull());
    expect(screen.queryByRole('tab', { name: /^Data$/i })).toBeNull();
  expect(screen.getByRole('tab', { name: /^Questions$/i }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: /Response records/i }));
    fireEvent.click(screen.getAllByRole('button', {name: 'View'})[0]);
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.getByText('Not recorded (historical response)', {exact: false})).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Close'}));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  } finally { global.fetch = previousFetch; }
});


test('records and quality have direct tabs and do not require expanding a section', async () => {
  fetchAdminResponsePage.mockResolvedValueOnce(responses).mockResolvedValue([]);
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'p' }} surveyConfig={config} adminMode /></RegionProvider>);
  await loaded(2);
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Questions', 'Response records', 'Data Quality', 'Overview']);
  expect(screen.queryByRole('button', { name: 'View' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'Response records' }));
  expect(screen.getAllByRole('button', { name: 'View' })).toHaveLength(2);
  fireEvent.click(screen.getByRole('tab', { name: 'Data Quality' }));
  expect(screen.getByRole('button', { name: 'Export CSV' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'View' })).toBeNull();
});

test.each([['Complete report', 'completed', 'Latest analysis'], ['', 'completed', 'Incomplete analysis']])(
  'saved report %s can be opened and deleted without deleting responses', async (narrative, status, title) => {
    fetchAdminResponsePage.mockResolvedValueOnce(responses).mockResolvedValue([]);
    // Include the empty completed report produced by older versions.
    localStorage.setItem(reportStorageKey('p'), JSON.stringify(createResultsReport({ narrative, status })));
    render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'p' }} surveyConfig={config} adminMode /></RegionProvider>);
    await loaded(2);
    fireEvent.click(screen.getByRole('tab', { name: /^Overview$/i }));
    fireEvent.click(screen.getByRole('button', { name: 'View report' }));
    const dialog = await screen.findByRole('dialog', { name: title });
    expect(within(dialog).getByText(narrative || 'This analysis did not produce a complete report. Run the analysis again.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Delete report' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete report' }));
    await waitFor(() => expect(readResultsReport('p')).toBeNull());
    expect(screen.queryByRole('button', { name: 'View report' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Response records' }));
    expect(screen.getAllByRole('button', { name: 'View' })).toHaveLength(2);
  },
);

test('an empty or cancelled analysis cannot replace a saved report', async () => {
  fetchAdminResponsePage.mockResolvedValueOnce(responses).mockResolvedValue([]);
  const previous = createResultsReport({ narrative: 'Previous completed report' });
  writeResultsReport('p', previous);
  let save;
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'p' }} surveyConfig={config} adminMode
    onAnalyzeCurrent={({ onSaved }) => { save = onSaved; }} /></RegionProvider>);
  await loaded(2);
  fireEvent.click(within(screen.getByRole('group', { name: 'Results Analysis' })).getByRole('button', { name: 'Analyze current results' }));
  act(() => { save({ status: 'cancelled', narrative: 'Partial output' }); save({ narrative: '' }); });
  expect(readResultsReport('p').id).toBe(previous.id);
});

test('a page imported as it is shows its questions greyed out and unanalysed', () => {
  render(<RegionProvider><QuestionCard question={q} answers={[1, 5]} totalResponses={2} questionNumber={1}
    allResponses={responses} surveyConfig={{ ...config, spSite: { html: '<html></html>', convertedFrom: 'survey.html' } }} defaultExpanded /></RegionProvider>);
  expect(screen.getByTestId('custom-record-analysis').textContent).toMatch(/imported as it is/);
  expect(screen.getByText('Analyse yourself')).toBeTruthy();
});

test('a page built to SP-Scheme keeps the platform analysis', () => {
  render(<RegionProvider><QuestionCard question={q} answers={[1, 5]} totalResponses={2} questionNumber={1}
    allResponses={responses} surveyConfig={{ ...config, spSite: { html: '<html></html>' } }} defaultExpanded /></RegionProvider>);
  expect(screen.queryByTestId('custom-record-analysis')).toBeNull();
  expect(screen.queryByText('Analyse yourself')).toBeNull();
});

test('the export menu offers the answers table, the analysis pack, figures and the dataset package', async () => {
  fetchAdminResponsePage.mockResolvedValueOnce(responses).mockResolvedValue([]);
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'p' }} surveyConfig={config} adminMode /></RegionProvider>);
  await loaded(2);
  fireEvent.click(screen.getByRole('button', { name: /^Download data/ }));
  expect(screen.getAllByRole('menuitem').map((el) => el.textContent)).toEqual(['Answers table (CSV)', 'Full analysis pack (ZIP)', 'All figures (SVG + PNG, ZIP)', 'Citable dataset package (ZIP)…']);
});

test('a page imported as it is exports one ZIP of its answers, or a dataset package', async () => {
  fetchAdminResponsePage.mockResolvedValueOnce(responses).mockResolvedValue([]);
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'p' }} surveyConfig={{ ...config, spSite: { html: '<html></html>', convertedFrom: 'survey.html' } }} adminMode /></RegionProvider>);
  await loaded(2);
  fireEvent.click(screen.getByRole('button', { name: /^Download data/ }));
  expect(screen.getAllByRole('menuitem').map((el) => el.textContent)).toEqual(['All answers (ZIP)', 'Citable dataset package (ZIP)…']);
});

test('a custom question on a page built to SP-Scheme is greyed and marked analyse yourself', () => {
  const custom = { name: 'c', type: 'custom', title: 'Custom' };
  render(<RegionProvider><QuestionCard question={custom} answers={[{ a: 1 }]} totalResponses={1} questionNumber={1}
    allResponses={[{ id: 'one', participant_id: 'p1', responses: { c: { a: 1 } } }]} surveyConfig={{ pages: [{ name: 'p', elements: [custom] }], spSite: { html: '<html></html>' } }} defaultExpanded /></RegionProvider>);
  expect(screen.getByTestId('custom-record-analysis')).toBeTruthy();
  expect(screen.getByText('Analyse yourself')).toBeTruthy();
});

test('an advanced custom task is greyed and marked analyse yourself, a built-in interactive question is named', () => {
  const task = { name: 'k', type: 'skillquestion', skillId: 'skill_abc', title: 'My task' };
  const rows = [{ id: 'one', participant_id: 'p1', responses: { k: { answer: { v: 1 } } } }];
  const { unmount } = render(<RegionProvider><QuestionCard question={task} answers={[{ answer: { v: 1 } }]} totalResponses={1} questionNumber={1}
    allResponses={rows} surveyConfig={{ pages: [{ name: 'p', elements: [task] }] }} defaultExpanded /></RegionProvider>);
  expect(screen.getByText('Advanced custom task')).toBeTruthy();
  expect(screen.getByText('Analyse yourself')).toBeTruthy();
  expect(screen.getByTestId('custom-record-analysis').textContent).toMatch(/advanced custom task/);
  unmount();
  const preset = { ...task, skillId: 'preset_image_preference_forced' };
  render(<RegionProvider><QuestionCard question={preset} answers={[]} totalResponses={1} questionNumber={1}
    allResponses={rows} surveyConfig={{ pages: [{ name: 'p', elements: [preset] }] }} /></RegionProvider>);
  expect(screen.getByText(/^Interactive · /)).toBeTruthy();
  expect(screen.queryByText('Analyse yourself')).toBeNull();
});

test('without AI handlers (Studio) the analysis and explain buttons are not shown', async () => {
  fetchAdminResponsePage.mockResolvedValueOnce(responses).mockResolvedValue([]);
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'p' }} surveyConfig={config} adminMode /></RegionProvider>);
  await loaded(2);
  expect(screen.queryByRole('button', { name: 'Analyze current results' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: /^Questions$/i }));
  await openCard('q');
  expect(screen.queryByRole('button', { name: 'Explain this question' })).toBeNull();
});

test('every question card starts folded, the first one too', async () => {
  fetchAdminResponsePage.mockResolvedValueOnce(responses).mockResolvedValue([]);
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'p' }} surveyConfig={config} adminMode /></RegionProvider>);
  await loaded(2);
  const button = await screen.findByRole('button', { name: 'Expand analysis: q' });
  expect(button.getAttribute('aria-expanded')).toBe('false');
});

test('with the AI handlers (classic editor) both buttons are there', async () => {
  fetchAdminResponsePage.mockResolvedValueOnce(responses).mockResolvedValue([]);
  const onExplainQuestion = jest.fn();
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'p' }} surveyConfig={config} adminMode
    onAnalyzeCurrent={() => {}} onExplainQuestion={onExplainQuestion} /></RegionProvider>);
  await loaded(2);
  expect(screen.getByRole('button', { name: 'Analyze current results' })).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: /^Questions$/i }));
  const expand = await openCard('q');
  if (expand.getAttribute('aria-expanded') !== 'true') fireEvent.click(expand);
  fireEvent.click(await screen.findByRole('button', { name: 'Explain this question' }));
  expect(onExplainQuestion).toHaveBeenCalledTimes(1);
});

test('responses from several versions open together; the versions are buttons with their counts, one press shows one alone', async () => {
  const row = (id, revision) => ({ id, participant_id: id, responses: { q: 3 }, survey_metadata: { survey_revision: revision } });
  const rows = [row('a', 'sha256:first'), row('b', 'sha256:second'), row('c', 'sha256:second')];
  fetchAdminResponsePage.mockResolvedValueOnce(rows).mockResolvedValue([]);
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'p' }} surveyConfig={config} adminMode /></RegionProvider>);
  const box = await screen.findByTestId('results-version-switch');
  const all = within(box).getByTestId('results-version-all');
  const first = within(box).getByTestId('results-version-sha256:first');
  const second = within(box).getByTestId('results-version-sha256:second');
  expect(all.textContent).toBe('All · 3');
  expect(first.textContent).toMatch(/· 1$/);
  expect(second.textContent).toMatch(/· 2$/);
  // All versions together is how the page opens.
  expect(all.getAttribute('aria-pressed')).toBe('true');
  expect(first.getAttribute('aria-pressed')).toBe('false');
  expect(within(box).getByTestId('results-version-hint').textContent).toMatch(/^Shown now: all 2 versions together\./);
  await loaded(3);
  fireEvent.click(first);
  await loaded(1);
  expect(first.getAttribute('aria-pressed')).toBe('true');
  expect(all.getAttribute('aria-pressed')).toBe('false');
  expect(within(box).getByTestId('results-version-hint').textContent).toMatch(/ alone\. Press another version to add it, or All for every version\.$/);
  // A press on the other version adds it: with every version lit, that is All again.
  fireEvent.click(second);
  await loaded(3);
  expect(all.getAttribute('aria-pressed')).toBe('true');
  // A press on the only lit version goes back to All too.
  fireEvent.click(second);
  await loaded(2);
  fireEvent.click(second);
  await loaded(3);
  expect(all.getAttribute('aria-pressed')).toBe('true');
  // The old line that sent people to the filter drawer is gone.
  expect(screen.queryByText(/Switch the version under Filter/)).toBeNull();
});

test('all versions together: a reworded question is one card, a question whose scale changed is one card per version', async () => {
  const contract = (questions) => ({ version: 2, title: 'Study', locale: 'en', questions });
  const row = (id, revision, version, questions, answers) => ({ id, participant_id: id, responses: answers, survey_metadata: { survey_revision: revision, published_version: version, survey_response_contract: contract(questions) } });
  const comfort = { name: 'comfort', type: 'rating', title: 'Comfort', rateMin: 1, rateMax: 5 };
  const safe5 = { name: 'safe', type: 'rating', title: 'Safe?', rateMin: 1, rateMax: 5 };
  const rows = [
    row('a', 'sha256:one', 1, [comfort, safe5], { comfort: 2, safe: 5 }),
    row('b', 'sha256:two', 2, [{ ...comfort, title: 'How comfortable?' }, { ...safe5, rateMax: 7 }], { comfort: 4, safe: 7 }),
    row('c', 'sha256:two', 2, [{ ...comfort, title: 'How comfortable?' }, { ...safe5, rateMax: 7 }], { comfort: 5, safe: 6 }),
  ];
  fetchAdminResponsePage.mockResolvedValueOnce(rows).mockResolvedValue([]);
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'p' }} surveyConfig={{ pages: [{ name: 'p', elements: [comfort, safe5] }] }} adminMode /></RegionProvider>);
  const box = await screen.findByTestId('results-version-switch');
  expect(within(box).getByTestId('results-version-all').textContent).toBe('All · 3');
  expect(within(box).getByTestId('results-version-sha256:two').textContent).toBe('v2 · 2');
  expect(within(box).getByTestId('results-version-hint').textContent).toMatch(/1 question changed its answer format and is shown once per version\.$/);
  fireEvent.click(screen.getByRole('tab', { name: /^Questions$/i }));
  // One card for the reworded question, with all three answers and the older wording named.
  expect(await screen.findByText('How comfortable?')).toBeTruthy();
  expect(screen.getByTestId('question-other-wordings').textContent).toBe('Worded differently in v1 "Comfort"');
  expect(screen.getByText(/3 \/ 3 submissions answered \(100%\)/)).toBeTruthy();
  // Two cards for the question whose scale changed, each counted within its own version.
  expect(screen.getByText('Safe? (v2)')).toBeTruthy();
  expect(screen.getByText('Safe? (v1)')).toBeTruthy();
  expect(screen.getByText(/2 \/ 2 submissions answered \(100%\)/)).toBeTruthy();
  expect(screen.getByText(/1 \/ 1 submissions answered \(100%\)/)).toBeTruthy();
  expect(screen.getAllByTestId('question-versions').map((chip) => chip.textContent)).toEqual(['v2 only', 'v1 only']);
});

test('some versions together: a press adds a version or takes it away, and only the lit ones are counted', async () => {
  const contract = (questions) => ({ version: 2, title: 'Study', locale: 'en', questions });
  const row = (id, revision, version, questions, answers) => ({ id, participant_id: id, responses: answers, survey_metadata: { survey_revision: revision, published_version: version, survey_response_contract: contract(questions) } });
  const safe5 = { name: 'safe', type: 'rating', title: 'Safe?', rateMin: 1, rateMax: 5 };
  const rows = [
    row('a', 'sha256:one', 1, [{ ...safe5, rateMax: 7 }], { safe: 7 }),
    row('b', 'sha256:two', 2, [safe5], { safe: 4 }),
    row('c', 'sha256:three', 3, [{ ...safe5, title: 'How safe?' }], { safe: 5 }),
    row('d', 'sha256:three', 3, [{ ...safe5, title: 'How safe?' }], { safe: 3 }),
  ];
  fetchAdminResponsePage.mockResolvedValueOnce(rows).mockResolvedValue([]);
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'p-some' }} surveyConfig={{ pages: [{ name: 'p', elements: [safe5] }] }} adminMode /></RegionProvider>);
  const box = await screen.findByTestId('results-version-switch');
  const pressed = () => ['all', 'sha256:three', 'sha256:two', 'sha256:one'].map((id) => within(box).getByTestId(`results-version-${id}`).getAttribute('aria-pressed') === 'true');
  const hint = () => within(box).getByTestId('results-version-hint').textContent;
  await loaded(4);
  expect(pressed()).toEqual([true, false, false, false]);
  // From All, a press shows that version alone.
  fireEvent.click(within(box).getByTestId('results-version-sha256:two'));
  await loaded(1);
  expect(pressed()).toEqual([false, false, true, false]);
  expect(hint()).toMatch(/^Shown now: v2 alone\./);
  // One more press adds a version: v3 and v2 have the same scale, so nothing is shown apart.
  fireEvent.click(within(box).getByTestId('results-version-sha256:three'));
  await loaded(3);
  expect(pressed()).toEqual([false, true, true, false]);
  expect(hint()).toBe('Shown now: v3, v2 together. A question whose answer format did not change is one question; the others show their versions.');
  expect(within(box).getByTestId('results-version-sha256:one').textContent).toBe('v1 · 1');
  fireEvent.click(screen.getByRole('tab', { name: /^Questions$/i }));
  expect(await screen.findByText('How safe?')).toBeTruthy();
  expect(screen.getByText(/3 \/ 3 submissions answered \(100%\)/)).toBeTruthy();
  expect(screen.queryByTestId('question-versions')).toBeNull();
  // A press on a lit version takes it away again.
  fireEvent.click(within(box).getByTestId('results-version-sha256:two'));
  await waitFor(() => expect(pressed()).toEqual([false, true, false, false]));
  // With every version lit it is All.
  fireEvent.click(within(box).getByTestId('results-version-sha256:two'));
  fireEvent.click(within(box).getByTestId('results-version-sha256:one'));
  await waitFor(() => expect(pressed()).toEqual([true, false, false, false]));
  expect(screen.getAllByTestId('question-split-why').map((line) => line.textContent)).toEqual(Array(2).fill('The scale differs from the other versions: the scores cannot be added up, so it is shown apart.'));
});

test('a choice question that gained an option is shown per version, and one press puts it together', async () => {
  const contract = (questions) => ({ version: 2, title: 'Study', locale: 'en', questions });
  const row = (id, revision, version, questions, answers) => ({ id, participant_id: id, responses: answers, survey_metadata: { survey_revision: revision, published_version: version, survey_response_contract: contract(questions) } });
  const degree = { name: 'degree', type: 'radiogroup', title: 'A degree in planning?', choices: [{ value: 'yes', text: 'Yes' }, { value: 'no', text: 'No' }] };
  const degree3 = { ...degree, choices: [...degree.choices, { value: 'studying', text: 'Still studying' }] };
  const rows = [
    row('a', 'sha256:one', 1, [degree], { degree: 'yes' }),
    row('b', 'sha256:two', 2, [degree3], { degree: 'studying' }),
    row('c', 'sha256:two', 2, [degree3], { degree: 'no' }),
  ];
  fetchAdminResponsePage.mockResolvedValueOnce(rows).mockResolvedValue([]);
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'p-join' }} surveyConfig={{ pages: [{ name: 'p', elements: [degree3] }] }} adminMode /></RegionProvider>);
  const box = await screen.findByTestId('results-version-switch');
  expect(within(box).getByTestId('results-version-hint').textContent).toMatch(/It only gained or lost options and can be put together with "Look at them together" on the question\.$/);
  fireEvent.click(screen.getByRole('tab', { name: /^Questions$/i }));
  expect(await screen.findByText('A degree in planning? (v2)')).toBeTruthy();
  expect(screen.getByText('A degree in planning? (v1)')).toBeTruthy();
  fireEvent.click(screen.getAllByTestId('question-join')[0]);
  // One card, three answers, the new option named with its version.
  expect(await screen.findByText('A degree in planning?')).toBeTruthy();
  expect(screen.queryByText('A degree in planning? (v1)')).toBeNull();
  expect(screen.getByText(/3 \/ 3 submissions answered \(100%\)/)).toBeTruthy();
  expect(screen.getByTestId('question-joined').textContent).toMatch(/^v2, v1 together\. "Still studying" was offered in v2 only\./);
  expect(JSON.parse(localStorage.getItem('sp-analysis-prefs:p-join')).joinedQuestions).toEqual(['degree']);
  // And apart again.
  fireEvent.click(screen.getByTestId('question-split'));
  expect(await screen.findByText('A degree in planning? (v1)')).toBeTruthy();
  expect(JSON.parse(localStorage.getItem('sp-analysis-prefs:p-join')).joinedQuestions).toEqual([]);
});

test('responses from one version: no version buttons', async () => {
  fetchAdminResponsePage.mockResolvedValueOnce(responses).mockResolvedValue([]);
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'p' }} surveyConfig={config} adminMode /></RegionProvider>);
  await loaded(2);
  // The row holds only the button that opens the box to make an AI panel.
  const row = await screen.findByTestId('results-version-switch');
  expect(within(row).getAllByRole('button').map((b) => b.getAttribute('data-testid'))).toEqual(['ai-panel-open']);
});

test('responses only from v1 while the link gives v3: the v1 button shows and the line says where new fills count', async () => {
  const v1 = responses.map((r) => ({ ...r, survey_metadata: { survey_revision: 'sha256:a', published_version: 1 } }));
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ responses: v1 }) });
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'p', publishedVersion: 3 }} surveyConfig={config} hideHeader studio /></RegionProvider>);
  await loaded(2);
  const row = await screen.findByTestId('results-version-switch');
  expect(within(row).getByTestId('results-version-sha256:a').textContent).toBe('v1 · 2');
  expect(within(row).queryByTestId('results-version-all')).toBeNull();
  expect(within(row).getByTestId('results-version-hint').textContent).toBe('The link gives v3; new responses count as v3 (none yet).');
});

test('the link gives v3 and nobody answered it yet: a v3 button with 0, and the titles are those of v3 unless v1 is picked', async () => {
  const v1 = responses.map((r) => ({ ...r, survey_metadata: { survey_revision: 'sha256:a', published_version: 1, survey_response_contract: { version: 2, title: 'Study', locale: 'en', questions: [q] } } }));
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ responses: v1 }) });
  const live = { pages: [{ name: 'page', elements: [{ ...q, title: 'How comfortable is it?' }] }] };
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'p', publishedVersion: 3 }} surveyConfig={config} liveSurveyConfig={live} hideHeader studio /></RegionProvider>);
  await loaded(2);
  const row = await screen.findByTestId('results-version-switch');
  expect(within(row).getByTestId('results-version-live_v3').textContent).toBe('v3 · 0');
  expect(within(row).getByTestId('results-version-sha256:a').textContent).toBe('v1 · 2');
  // Nothing picked: v1's answers under the title the link gives now, v1's wording named.
  expect(await screen.findByText('How comfortable is it?')).toBeTruthy();
  expect(screen.getByTestId('question-other-wordings').textContent).toBe('Worded differently in v1 "Comfort"');
  // v3 pressed: its questions, no answers yet.
  fireEvent.click(within(row).getByTestId('results-version-live_v3'));
  await waitFor(() => expect(screen.queryByTestId('question-other-wordings')).toBeNull());
  expect(screen.getByText('How comfortable is it?')).toBeTruthy();
  expect(within(row).getByTestId('results-version-live_v3').getAttribute('aria-pressed')).toBe('true');
  // v1 pressed on purpose: v1's own wording.
  fireEvent.click(within(row).getByTestId('results-version-sha256:a'));
  expect(await screen.findByText('Comfort')).toBeTruthy();
  expect(screen.queryByText('How comfortable is it?')).toBeNull();
});

test('Studio shows the same page: one bar with the download, question charts first, Overview last', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ responses }) });
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'p' }} surveyConfig={config} hideHeader studio studioLead={<span data-testid="lead">2 responses</span>} /></RegionProvider>);
  expect(await screen.findByRole('button', { name: 'Expand analysis: q' }).catch(() => screen.findByRole('button', { name: 'Collapse analysis: q' }))).toBeTruthy();
  expect(within(screen.getByTestId('results-studio-bar')).getByTestId('lead')).toBeTruthy();
  expect(within(screen.getByTestId('results-studio-bar')).getByRole('button', { name: 'Download data' })).toBeTruthy();
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Questions', 'Response records', 'Data Quality', 'Overview']);
  expect(screen.getByRole('tab', { name: /^Questions$/i }).getAttribute('aria-selected')).toBe('true');
  // Nothing narrowed: no scope chips. The box to make an AI panel opens from its button in the row
  // and folds on a second press, or with the arrow in the box.
  expect(screen.queryByTestId('results-scope')).toBeNull();
  const opener = screen.getByTestId('ai-panel-open');
  expect(opener.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(opener);
  expect(opener.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(screen.getByTestId('ai-panel-fold'));
  expect(opener.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(opener);
  fireEvent.click(opener);
  expect(opener.getAttribute('aria-expanded')).toBe('false');
});
