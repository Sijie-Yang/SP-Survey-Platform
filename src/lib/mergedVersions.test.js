import { ALL_VERSIONS, answerFormatKey, mergeVersionRows } from './mergedVersions';
import { rowCountsForQuestion } from './practiceRows';
import { linkSameScreenMedia, storedResponseRow } from './sameScreenMedia';

const contract = (questions) => ({ version: 2, title: 'Study', locale: 'en', questions });
const row = (id, revision, version, questions, responses, extra = {}) => ({
  id, participant_id: id, responses, ...extra,
  survey_metadata: { survey_revision: revision, published_version: version, survey_response_contract: contract(questions) },
});
const nameOf = (revision) => ({ r1: 'v1', r2: 'v2', r3: 'v3' }[revision] || revision);

const safe5 = { name: 'safe', type: 'rating', title: 'How safe?', rateMin: 1, rateMax: 5 };
const age = { name: 'age', type: 'radiogroup', title: 'Age', choices: [{ value: 'young', text: 'Under 30' }, { value: 'old', text: '30 or more' }] };

test('the value is not a version id a response could carry', () => {
  expect(ALL_VERSIONS).not.toMatch(/^sha256:|^contract-v1:|^historical_unknown$/);
});

test('wording, notes, "required" and image settings do not change the answer format; the scale and the choice values do', () => {
  const base = answerFormatKey(safe5);
  expect(answerFormatKey({ ...safe5, title: 'How safe does it feel?', description: 'x', isRequired: true, imageCount: 4, mediaFolders: ['a'] })).toBe(base);
  expect(answerFormatKey({ ...safe5, rateMax: 7 })).not.toBe(base);
  expect(answerFormatKey({ ...safe5, type: 'text' })).not.toBe(base);
  const choice = answerFormatKey(age);
  expect(answerFormatKey({ ...age, choices: [{ value: 'young', text: 'Younger than 30' }, { value: 'old', text: '30+' }] })).toBe(choice);
  expect(answerFormatKey({ ...age, choices: ['young', 'old'] })).toBe(choice);
  // The same options in another order (a real study, 2026-12: 男/女 → 女/男) are the same format.
  expect(answerFormatKey({ ...age, choices: ['old', 'young'] })).toBe(choice);
  expect(answerFormatKey({ ...age, choices: [...age.choices, { value: 'none', text: 'Prefer not to say' }] })).not.toBe(choice);
});

test('a reworded question is one question across versions: newest wording, the other one listed', () => {
  const rows = [
    row('a', 'r1', 1, [safe5, age], { safe: 2, age: 'young' }),
    row('b', 'r2', 2, [{ ...safe5, title: 'How safe does it feel?' }, age], { safe: 4, age: 'old' }),
  ];
  const merged = mergeVersionRows(rows, null, { nameOf });
  expect(merged.revisions).toEqual(['r2', 'r1']);
  expect(merged.split).toEqual([]);
  expect(merged.partial).toEqual([]);
  const [safe, ageQ] = merged.config.pages[0].elements;
  expect(safe).toMatchObject({ name: 'safe', title: 'How safe does it feel?', spOtherWordings: [{ version: 'v1', title: 'How safe?' }] });
  expect(safe.spVersions).toBeUndefined();
  expect(ageQ.spOtherWordings).toBeUndefined();
  expect(merged.rows.map((r) => r.responses.safe)).toEqual([2, 4]);
  expect(merged.rows.every((r) => rowCountsForQuestion(r, 'safe') && rowCountsForQuestion(r, 'age'))).toBe(true);
  // The saved rows are untouched.
  expect(rows[0]._spAsked).toBeUndefined();
});

test('a question whose scale changed is shown once per scale, each with its versions and its own answers', () => {
  const safe7 = { ...safe5, rateMax: 7 };
  const rows = [
    row('a', 'r1', 1, [safe5, age], { safe: 5, age: 'young' }, { displayed_images: { safe: ['x.jpg'] } }),
    row('b', 'r2', 2, [safe7, age], { safe: 7, age: 'old' }, { displayed_images: { safe: ['y.jpg'] } }),
    row('c', 'r3', 3, [safe7, age], { safe: 6, age: 'old' }),
  ];
  const merged = mergeVersionRows(rows, null, { nameOf });
  expect(merged.split).toEqual(['safe']);
  const byName = Object.fromEntries(merged.config.pages[0].elements.map((q) => [q.name, q]));
  expect(Object.keys(byName)).toEqual(['safe', 'safe__v1', 'age']);
  expect(byName.safe).toMatchObject({ rateMax: 7, title: 'How safe? (v3, v2)', spVersions: 'v3, v2', spVersionSplit: true });
  expect(byName.safe__v1).toMatchObject({ rateMax: 5, title: 'How safe? (v1)', spVersions: 'v1', spVersionSplit: true });
  const [a, b, c] = merged.rows;
  expect(a.responses).toEqual({ safe__v1: 5, age: 'young' });
  expect(a.displayed_images).toEqual({ safe__v1: ['x.jpg'] });
  expect(b.responses).toEqual({ safe: 7, age: 'old' });
  expect(b.displayed_images).toEqual({ safe: ['y.jpg'] });
  // Each response counts only toward the question its version had.
  expect([a, b, c].map((r) => rowCountsForQuestion(r, 'safe'))).toEqual([false, true, true]);
  expect([a, b, c].map((r) => rowCountsForQuestion(r, 'safe__v1'))).toEqual([true, false, false]);
  expect([a, b, c].map((r) => rowCountsForQuestion(r, 'age'))).toEqual([true, true, true]);
  expect(rows[0].responses).toEqual({ safe: 5, age: 'young' });
  // A raw export writes the row as it was saved, also after the analysis copied it again.
  expect(storedResponseRow(a)).toBe(rows[0]);
  expect(linkSameScreenMedia(merged.rows, merged.config).map(storedResponseRow)).toEqual(rows);
});

test('a question only one version has is kept, named with that version, and the others do not count toward it', () => {
  const extra = { name: 'comment', type: 'comment', title: 'Anything else?' };
  const rows = [
    row('a', 'r1', 1, [safe5], { safe: 3 }),
    row('b', 'r2', 2, [safe5, extra], { safe: 4, comment: 'fine' }),
  ];
  const merged = mergeVersionRows(rows, null, { nameOf });
  expect(merged.partial).toEqual(['comment']);
  const comment = merged.config.pages[0].elements.find((q) => q.name === 'comment');
  expect(comment).toMatchObject({ title: 'Anything else?', spVersions: 'v2' });
  expect(comment.spVersionSplit).toBeUndefined();
  expect(merged.rows.map((r) => rowCountsForQuestion(r, 'comment'))).toEqual([false, true]);
  expect(merged.rows.map((r) => rowCountsForQuestion(r, 'safe'))).toEqual([true, true]);
});

test('a version that recorded no question definitions is read with today\'s survey', () => {
  const today = { title: 'Study', pages: [{ name: 'p', elements: [safe5, { type: 'panel', name: 'g', elements: [age] }] }] };
  const rows = [
    { id: 'old', participant_id: 'old', responses: { safe: 1, age: 'old' }, survey_metadata: {} },
    row('b', 'r2', 2, [safe5, age], { safe: 4, age: 'young' }),
  ];
  const merged = mergeVersionRows(rows, today, { nameOf });
  expect(merged.config.pages[0].elements.map((q) => q.name)).toEqual(['safe', 'age']);
  expect(merged.config.title).toBe('Study');
  expect(merged.split).toEqual([]);
  expect(merged.rows.every((r) => rowCountsForQuestion(r, 'age'))).toBe(true);
});

test('the analysis scope "all versions" leaves no response out for its version', () => {
  const { filterRowsByScope, resolveScopeRevision } = require('./analysisScope');
  const { computeResultsOverview } = require('./resultsWorkbench');
  const rows = [
    row('a', 'r1', 1, [safe5, age], { safe: 2, age: 'young' }),
    row('b', 'r2', 2, [{ ...safe5, title: 'How safe does it feel?' }, age], { safe: 4, age: 'old' }),
    row('c', 'r2', 2, [{ ...safe5, title: 'How safe does it feel?' }, age], { safe: 5, age: 'old' }),
  ];
  expect(resolveScopeRevision(rows, { surveyRevision: ALL_VERSIONS })).toBe(ALL_VERSIONS);
  expect(filterRowsByScope(rows, { surveyRevision: ALL_VERSIONS })).toHaveLength(3);
  // Without it, the newest version alone is taken, as before.
  expect(filterRowsByScope(rows, { surveyRevision: resolveScopeRevision(rows, {}) })).toHaveLength(2);
  const merged = mergeVersionRows(rows, null, { nameOf });
  const overview = computeResultsOverview({ scope: { surveyRevision: ALL_VERSIONS }, rows: merged.rows, surveyConfig: merged.config });
  expect(overview.counts.nIncluded).toBe(3);
  expect(overview.counts.nParticipants).toBe(3);
  expect(overview.scope.surveyRevision).toBe(ALL_VERSIONS);
});

test('a choice question that gained an option can be put together on request: every option once, the new one named', () => {
  const age3 = { ...age, title: 'Your age', choices: [...age.choices, { value: 'none', text: 'Prefer not to say' }] };
  const rows = [
    row('a', 'r1', 1, [age], { age: 'young' }),
    row('b', 'r2', 2, [age3], { age: 'none' }),
    row('c', 'r3', 3, [age3], { age: 'old' }),
  ];
  const apart = mergeVersionRows(rows, null, { nameOf });
  expect(apart.joinable).toEqual(['age']);
  expect(apart.config.pages[0].elements.map((q) => [q.name, q.spJoinable, q.spSplitWhy, q.spSource])).toEqual([
    ['age', true, 'options', 'age'],
    ['age__v1', true, 'options', 'age'],
  ]);

  const together = mergeVersionRows(rows, null, { nameOf, join: ['age'] });
  expect(together.split).toEqual([]);
  expect(together.joinable).toEqual(['age']);
  const [one, ...rest] = together.config.pages[0].elements;
  expect(rest).toEqual([]);
  expect(one).toMatchObject({
    name: 'age', title: 'Your age', spSource: 'age', spJoined: 'v3, v2, v1',
    spJoinedOptions: [{ text: 'Prefer not to say', versions: 'v3, v2' }],
    spOtherWordings: [{ version: 'v1', title: 'Age' }],
  });
  expect(one.spVersions).toBeUndefined();
  expect(one.spVersionSplit).toBeUndefined();
  expect(one.choices.map((c) => c.value)).toEqual(['young', 'old', 'none']);
  expect(together.rows.map((r) => r.responses.age)).toEqual(['young', 'none', 'old']);
  expect(together.rows.every((r) => rowCountsForQuestion(r, 'age'))).toBe(true);
});

test('a scale or type change is never put together, whatever is asked', () => {
  const rows = [
    row('a', 'r1', 1, [safe5, { ...age, type: 'text', choices: undefined }], { safe: 5, age: '31' }),
    row('b', 'r2', 2, [{ ...safe5, rateMax: 7 }, age], { safe: 7, age: 'old' }),
  ];
  const merged = mergeVersionRows(rows, null, { nameOf, join: ['safe', 'age'] });
  expect(merged.joinable).toEqual([]);
  expect(merged.split).toEqual(['safe', 'age']);
  expect(merged.config.pages[0].elements.map((q) => [q.name, q.spSplitWhy, Boolean(q.spJoinable)])).toEqual([
    ['safe', 'scale', false], ['safe__v1', 'scale', false], ['age', 'type', false], ['age__v1', 'type', false],
  ]);
});

test('only the chosen versions: the rows given decide, a version left out changes nothing', () => {
  const rows = [
    row('a', 'r1', 1, [safe5], { safe: 1 }),
    row('b', 'r2', 2, [{ ...safe5, rateMax: 7 }], { safe: 7 }),
    row('c', 'r3', 3, [{ ...safe5, title: 'Safe?' }], { safe: 3 }),
  ];
  const merged = mergeVersionRows(rows.filter((r) => r.id !== 'b'), null, { nameOf });
  expect(merged.revisions).toEqual(['r3', 'r1']);
  expect(merged.split).toEqual([]);
  expect(merged.config.pages[0].elements).toHaveLength(1);
  expect(merged.rows.map((r) => r.responses.safe)).toEqual([1, 3]);
});
