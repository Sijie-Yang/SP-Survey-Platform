import { loadStudyProgress, missingTables, personForAnalysis, progressExportFiles, progressPeople, sharedTables } from './studyProgress';
import { panelAskRecords, generatePanel } from './analysisPanels';
import { normalizeAnalysisResult, computeAnalysisBlocks } from './aiQuestionAnalysis';
import { mapView } from './participantFileView';

jest.mock('./supabase', () => ({ supabase: null }));

const data = {
  progress: [
    { participant_id: 'p1', draft: { surveyData: { task: { stage: 3 }, __sp_page_text: 'x' }, currentPageNo: 0 }, is_test: false, created_at: '2026-12-19T01:00:00Z', updated_at: '2026-12-19T02:00:00Z', completed_at: null },
    { participant_id: 'p2', draft: { surveyData: { task: { stage: 5 } } }, is_test: false, created_at: '2026-12-19T00:00:00Z', updated_at: '2026-12-19T01:00:00Z', completed_at: null },
    { participant_id: 't1', draft: { surveyData: {} }, is_test: true, created_at: '2026-12-19T00:00:00Z', updated_at: '2026-12-19T00:00:00Z', completed_at: null },
  ],
  records: [
    { id: 1, participant_id: 'p1', list: 'route', item: { lat: 1.3, lng: 103.8 }, recorded_at: '2026-12-19T01:10:00Z' },
    { id: 2, participant_id: 'p1', list: 'route', item: { lat: 1.31, lng: 103.81 }, recorded_at: '2026-12-19T01:20:00Z' },
    { id: 3, participant_id: 'p1', list: '_files', item: { id: 'abcdef12-0000', name: 'a.jpg', type: 'image/jpeg', size: 10, key: 'k', label: 'device' }, recorded_at: '2026-12-19T01:05:00Z' },
    { id: 4, participant_id: 'p1', list: '_history', item: { key: 'task', before: 1, after: 2 }, recorded_at: '2026-12-19T01:06:00Z' },
    { id: 5, participant_id: 'p1', list: '_shared', item: { table: 'slots', cell: 'a', action: 'claim' }, recorded_at: '2026-12-19T01:07:00Z' },
  ],
  cells: [
    { tbl: 'slots', cell: 'Mon 10', participant_id: 'p1', note: { name: 'A' }, claimed_at: '2026-12-19T01:00:00Z' },
    { tbl: 'slots', cell: 'Mon 9', participant_id: 'p2', note: null, claimed_at: '2026-12-19T01:00:00Z' },
  ],
};

test('people join progress, records, files, shared places; a submitted response counts as finished', () => {
  const people = progressPeople(data, [{ participant_id: 'p2' }]);
  const p1 = people.find((p) => p.participant_id === 'p1');
  expect(p1.status).toBe('in_progress');
  expect(p1.answers).toEqual({ task: { stage: 3 } });
  expect(p1.lists.route).toHaveLength(2);
  expect(p1.lists._shared).toBeUndefined();
  expect(p1.files[0].id).toBe('abcdef12-0000');
  expect(p1.history).toHaveLength(1);
  expect(p1.shared[0]).toMatchObject({ table: 'slots', cell: 'Mon 10' });
  expect(p1.page).toBe(1);
  expect(people.find((p) => p.participant_id === 'p2').status).toBe('finished');
  expect(personForAnalysis(p1).files[0].key).toBeUndefined();
});

test('shared tables are listed by table and cell, in natural order', () => {
  const tables = sharedTables(data.cells);
  expect(tables).toHaveLength(1);
  expect(tables[0].cells.map((c) => c.cell)).toEqual(['Mon 9', 'Mon 10']);
});

test('export holds one file per kind of record', () => {
  const people = progressPeople(data);
  const files = progressExportFiles(people, sharedTables(data.cells));
  expect(files.map((f) => f.path)).toEqual(['progress/participants.csv', 'progress/lists.csv', 'progress/files.csv', 'progress/answer_changes.csv', 'progress/shared_cells.csv']);
  expect(files[1].content.trim().split('\r\n')).toHaveLength(3);
});

test('time marks from SPSite.mark go to their own marks.csv, not lists.csv', () => {
  const withMarks = { ...data, records: [...data.records,
    { id: 6, participant_id: 'p1', list: 'marks', item: { mark: 'sync', clock_ms: 1797800000000.5, t_ms: 812.3, screen: 'start' }, recorded_at: '2026-12-19T01:30:00Z' },
    { id: 7, participant_id: 'p1', list: 'marks', item: { mark: 'image_on', clock_ms: 1797800004000.1, t_ms: 4811.9, screen: 'rate', name: 'a.jpg', trial: 2 }, recorded_at: '2026-12-19T01:30:04Z' },
  ] };
  const people = progressPeople(withMarks);
  expect(people.find((p) => p.participant_id === 'p1').lists.marks).toHaveLength(2);
  const files = progressExportFiles(people, sharedTables(data.cells));
  const marks = files.find((f) => f.path === 'progress/marks.csv').content.trim().split('\r\n');
  expect(marks[0]).toBe('participant_id,mark,clock_ms,t_ms,time,screen,name,info');
  expect(marks[1]).toBe('p1,sync,1797800000000.5,812.3,2026-12-19T01:30:00Z,start,,');
  expect(marks[2]).toBe('p1,image_on,1797800004000.1,4811.9,2026-12-19T01:30:04Z,rate,a.jpg,"{""trial"":2}"');
  expect(files.find((f) => f.path === 'progress/lists.csv').content).not.toMatch(/image_on/);
});

test('webcam gaze points go to gaze.csv, one row per point', () => {
  const withGaze = { ...data, records: [...data.records,
    { id: 8, participant_id: 'p1', list: 'gaze', item: { name: 'a.jpg', screen: 'rate', points: [[1200, 0.25, 0.5], [1300, 0.3, 0.52]], outside: 1 }, recorded_at: '2026-12-21T01:30:00Z' },
  ] };
  const files = progressExportFiles(progressPeople(withGaze), sharedTables(data.cells));
  const gaze = files.find((f) => f.path === 'progress/gaze.csv').content.trim().split('\r\n');
  expect(gaze).toEqual(['participant_id,name,screen,t_ms,x,y', 'p1,a.jpg,rate,1200,0.25,0.5', 'p1,a.jpg,rate,1300,0.3,0.52']);
  expect(files.find((f) => f.path === 'progress/lists.csv').content).not.toMatch(/a\.jpg/);
});

test('panorama directions go to view.csv, one row per point', () => {
  const withView = { ...data, records: [...data.records,
    { id: 9, participant_id: 'p1', list: 'view', item: { name: 'pano.jpg', screen: 'look', mode: 'vr', seconds: 12.5, points: [[500, 0.5, 0.5], [600, 0.25, 0.4]] }, recorded_at: '2026-12-22T01:30:00Z' },
  ] };
  const files = progressExportFiles(progressPeople(withView), sharedTables(data.cells));
  expect(files.find((f) => f.path === 'progress/view.csv').content.trim().split('\r\n')).toEqual(['participant_id,name,screen,mode,t_ms,x,y', 'p1,pano.jpg,look,vr,500,0.5,0.5', 'p1,pano.jpg,look,vr,600,0.25,0.4']);
  expect(files.find((f) => f.path === 'progress/lists.csv').content).not.toMatch(/pano\.jpg/);
});

test('loading reads pages and says when the tables are missing', async () => {
  const chain = (rows) => { const q = { select: () => q, eq: () => q, order: () => q, range: async () => ({ data: rows, error: null }) }; return q; };
  const ok = await loadStudyProgress({ from: (t) => chain(t === 'shared_cells' ? data.cells : t === 'participant_records' ? data.records : data.progress) }, 'proj');
  expect(ok.records).toHaveLength(5);
  const bad = { select: () => bad, eq: () => bad, order: () => bad, range: async () => ({ data: null, error: { message: 'relation "public.participant_progress" does not exist' } }) };
  expect(await loadStudyProgress({ from: () => bad }, 'proj')).toMatchObject({ missing: true });
  expect(missingTables({ message: 'Could not find the table public.shared_cells in the schema cache' })).toBe(true);
});

test('panel records for a request include people still part-way, with their lists and files', () => {
  const people = progressPeople(data, [{ participant_id: 'p2' }]).filter((p) => !p.is_test);
  const recs = panelAskRecords([{ name: 'task', type: 'sp_site' }], [{ participant_id: 'p2', responses: { task: { stage: 6 } } }], { people });
  expect(recs).toHaveLength(2);
  const p2 = recs.find((r) => r.participant_id === 'p2');
  expect(p2).toMatchObject({ status: 'finished', answer: { task: { stage: 6 } } });
  const p1 = recs.find((r) => r.participant_id === 'p1');
  expect(p1).toMatchObject({ status: 'in_progress', submitted_at: null, answer: { task: { stage: 3 } } });
  expect(p1.lists.route).toHaveLength(2);
  // Without people nothing changes.
  expect(panelAskRecords([{ name: 'task' }], [{ participant_id: 'p2', responses: { task: 1 } }])[0]).toEqual({ participant_id: 'p2', submitted_at: null, answer: { task: 1 } });
});

test('a panel can be made from progress alone when the researcher asks something', async () => {
  const people = progressPeople(data).filter((p) => !p.is_test);
  const answer = jest.fn(async () => ({ ok: true, saved: { code: 'function analyze(){}', model: 'm' } }));
  const made = await generatePanel({
    questions: [{ name: 'task', type: 'sp_site', pageOnly: true }], picked: ['task'], rows: [], ask: '画出每个人的路线', people,
    request: async () => ({}), runner: async () => ({}), answer,
    generate: async () => ({ ok: false, error: 'no answers' }),
  });
  expect(made.ok).toBe(true);
  expect(answer.mock.calls[0][0].people).toBe(people);
  const none = await generatePanel({ questions: [{ name: 'task', type: 'sp_site', pageOnly: true }], picked: ['task'], rows: [], ask: '', people, request: async () => ({}), runner: async () => ({}) });
  expect(none.ok).toBe(false);
});

test('map and gallery blocks are checked and get an export table', () => {
  const { blocks, problems } = normalizeAnalysisResult({ blocks: [
    { type: 'map', title: 'Routes', lines: [{ label: 'p1', points: [{ lat: 1.3, lng: 103.8 }, { lat: 0, lng: 0 }, { lat: 1.31, lng: 103.81 }] }], points: [{ lat: 95, lng: 1 }] },
    { type: 'gallery', title: 'Photos', items: [{ file: 'abcdef12-0000', label: 'device' }, { file: '../etc', label: 'x' }] },
  ] });
  expect(problems).toEqual([]);
  expect(blocks[0].lines[0].points).toHaveLength(2);
  expect(blocks[0].points).toHaveLength(0);
  expect(blocks[1].items).toEqual([{ file: 'abcdef12-0000', label: 'device' }]);
  const done = computeAnalysisBlocks(blocks);
  expect(done[0].table.rows).toHaveLength(2);
  expect(done[1].table.rows).toEqual([['abcdef12-0000', 'device']]);
  expect(normalizeAnalysisResult({ blocks: [{ type: 'map', lines: [] }] }).problems[0]).toMatch(/map/);
});

test('map view fits every position inside the picture', () => {
  const view = mapView([{ lat: 1.30, lng: 103.80 }, { lat: 1.32, lng: 103.84 }]);
  expect(view.zoom).toBeGreaterThan(10);
  [[1.30, 103.80], [1.32, 103.84]].forEach(([lat, lng]) => {
    const [x, y] = view.at(lat, lng);
    expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(view.width);
    expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(view.height);
  });
  expect(view.tiles[0].url).toMatch(/^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/);
  expect(mapView([])).toBeNull();
});

describe('inProgressRows', () => {
  const { inProgressRows } = require('./studyProgress');
  const config = { pages: [{ elements: [{ name: 'street', type: 'radiogroup' }, { name: 'gps_track', type: 'custom' }] }] };
  test('answers saved so far become rows shaped like submitted responses', () => {
    const rows = inProgressRows([
      { participant_id: 'p1', status: 'in_progress', is_test: false, updated_at: '2026-12-19T08:00:00Z', answers: { street: 'dover_road', gps_track: { pointCount: 14 } } },
      { participant_id: 'p2', status: 'finished', is_test: false, answers: { street: 'a' } },
      { participant_id: 'p3', status: 'in_progress', is_test: true, answers: { street: 'a' } },
      { participant_id: 'p4', status: 'in_progress', is_test: false, answers: {} },
    ], config);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ participant_id: 'p1', _spInProgress: true, survey_metadata: { in_progress: true }, created_at: '2026-12-19T08:00:00Z' });
    expect(rows[0].responses.street).toMatchObject({ type: 'radiogroup', answer: 'dover_road' });
    expect(rows[0].responses.gps_track.answer).toEqual({ pointCount: 14 });
  });
});

test('someone who only opened the link and saved nothing is "opened", not doing the task', () => {
  const { progressPeople } = require('./studyProgress');
  const people = progressPeople({
    progress: [
      { participant_id: 'a', draft: { surveyData: {} }, created_at: '2026-12-19T08:00:00Z', updated_at: '2026-12-19T08:00:00Z' },
      { participant_id: 'b', draft: { surveyData: { street: 'x' } }, created_at: '2026-12-19T08:00:00Z', updated_at: '2026-12-19T08:01:00Z' },
      { participant_id: 'c', draft: { surveyData: {} }, created_at: '2026-12-19T08:00:00Z', updated_at: '2026-12-19T08:00:00Z' },
    ],
    records: [{ participant_id: 'c', list: 'track', item: { lat: 1, lng: 2 }, recorded_at: '2026-12-19T08:02:00Z' }],
    cells: [],
  });
  const status = Object.fromEntries(people.map((p) => [p.participant_id, p.status]));
  expect(status).toEqual({ a: 'opened', b: 'in_progress', c: 'in_progress' });
});
