import { crossQuestionBlocks, crossTabBlock, evaluatePanel, forceCompare, generatePanel, imageScoreSeries, makePanel, panelExportFiles, panelQuestions, panelRecords, personValue, questionRole, readSavedPanels, typePlan, PANEL_MAX_SAVED } from './analysisPanels';
import { runAnalysisUnsandboxed } from './aiQuestionAnalysis';

const IMAGES = ['s1.jpg', 's2.jpg', 's3.jpg', 's4.jpg', 's5.jpg', 's6.jpg'];
const QUESTIONS = [
  { name: 'gender', type: 'radiogroup', title: '性别', choices: [{ value: 'f', text: '女' }, { value: 'm', text: '男' }] },
  { name: 'condition', type: 'custom', title: '实验条件' },
  { name: 'safe', type: 'rating', title: '安全感', rateMin: 1, rateMax: 5 },
  { name: 'beauty', type: 'rating', title: '美观', rateMin: 1, rateMax: 5 },
  { name: 'pick', type: 'custom', title: '选最舒适的一张' },
  { name: 'why', type: 'comment', title: '原因' },
];
// Safety rises with the image number; beauty falls with it. Women rate safety one point lower.
const rows = Array.from({ length: 8 }, (_, p) => {
  const female = p % 2 === 0;
  const trials = (score) => ({ trials: IMAGES.map((name, i) => ({ value: score(i), shown_images: [name], shown_media_ids: [name] })) });
  return {
    participant_id: `p${p + 1}`,
    responses: {
      gender: female ? 'f' : 'm',
      condition: { trials: [{ value: p < 4 ? 'trees' : 'notrees', shown_images: [], shown_media_ids: [], key: 'c' }] },
      safe: trials((i) => Math.max(1, Math.min(5, 1 + Math.round(i * 0.8) - (female ? 1 : 0)))),
      beauty: trials((i) => 5 - Math.round(i * 0.8)),
      pick: { trials: [{ value: { chosen: IMAGES[p % 3], seconds: 4 + p }, shown_images: IMAGES.slice(0, 3), shown_media_ids: IMAGES.slice(0, 3), key: 'r1' }] },
      why: `因为树多 ${p}`,
    },
  };
});
const runner = async (code, records) => runAnalysisUnsandboxed(code, records);

describe('who is a group and who is analysed', () => {
  test('a single choice and a condition recorded once are groups; scales and text are not', () => {
    expect(questionRole(QUESTIONS[0], rows)).toBe('group');
    expect(questionRole(QUESTIONS[1], rows)).toBe('group');
    expect(questionRole(QUESTIONS[2], rows)).toBe('outcome');
    expect(questionRole(QUESTIONS[4], rows)).toBe('outcome');
    expect(questionRole(QUESTIONS[5], rows)).toBe('outcome');
  });

  test('a custom question that stores one number per participant is analysed, not a group', () => {
    const numberRows = rows.map((r, i) => ({ ...r, responses: { minutes: { trials: [{ value: 10 + (i % 3), shown_images: [] }] } } }));
    expect(questionRole({ name: 'minutes', type: 'custom' }, numberRows)).toBe('outcome');
  });

  test('personValue reads stored and exported forms', () => {
    expect(personValue(rows[0], 'gender')).toBe('f');
    expect(personValue(rows[0], 'condition')).toBe('trees');
    expect(personValue({ responses: { gender: { type: 'radiogroup', answer: 'm', shown_images: [] } } }, 'gender')).toBe('m');
    expect(personValue({ responses: { condition: { type: null, answer: ['trees'], trials: [{ answer: 'trees', trial_index: 0, shown_images: [] }] } } }, 'condition')).toBe('trees');
    expect(personValue(rows[0], 'safe')).toBeUndefined();
  });

  test('groups only count next to something to compare', () => {
    const both = panelQuestions({ questions: ['gender', 'safe'] }, QUESTIONS, rows);
    expect(both.outcomes.map((q) => q.name)).toEqual(['safe']);
    expect(both.groups.map((q) => q.name)).toEqual(['gender']);
    const choices = panelQuestions({ questions: ['gender', 'condition'] }, QUESTIONS, rows);
    expect(choices.outcomes).toEqual([]);
    expect(choices.groups).toEqual([]);
    expect(choices.crossOnly.map((q) => q.name)).toEqual(['gender', 'condition']);
  });
});

describe('plans without a model', () => {
  test('a rating is a score; the picked group is compared whatever the plan said', () => {
    const records = panelRecords(rows, QUESTIONS[2], [QUESTIONS[0]]);
    expect(records[0].context.gender).toBe('f');
    const plan = forceCompare(typePlan(QUESTIONS[2], records), [QUESTIONS[0]]);
    expect(plan.fields.find((e) => e.path === 'value')).toMatchObject({ use: 'score', measure: '安全感' });
    expect(plan.fields.find((e) => e.path === '@gender')).toMatchObject({ use: 'group', compare: true });
    expect(plan.fields.find((e) => e.path === '@gender').options.f.label).toBe('女');
  });

  test('a text box stays text when everyone typed digits (a postcode); a box declared as a number is a score', () => {
    const typed = rows.map((row, i) => ({ ...row, responses: { ...row.responses, postcode: `20${10 + i}`, age: String(20 + i) } }));
    const postcode = { name: 'postcode', type: 'text', title: '邮编' };
    const age = { name: 'age', type: 'text', inputType: 'number', title: '年龄' };
    expect(typePlan(postcode, panelRecords(typed, postcode)).fields[0]).toMatchObject({ path: 'value', use: 'text' });
    expect(typePlan(age, panelRecords(typed, age)).fields[0]).toMatchObject({ path: 'value', use: 'score', measure: '年龄' });
  });

  test('points given to items: one score per item under its own label, no model', () => {
    const budget = { name: 'budget', type: 'pointallocation', title: '分配 100 分', budget: 100, choices: [{ value: 'trees', text: '更多树木' }, { value: 'seats', text: '更多座椅' }] };
    const given = rows.map((row, i) => ({ ...row, responses: { ...row.responses, budget: { trees: 60 + i, seats: 40 - i } } }));
    expect(questionRole(budget, given)).toBe('outcome');
    const plan = typePlan(budget, panelRecords(given, budget, [QUESTIONS[0]]));
    expect(plan.fields.filter((f) => f.use === 'score').map((f) => [f.path, f.measure])).toEqual([['trees', '更多树木'], ['seats', '更多座椅']]);
    // An item the survey does not declare: left to the model.
    const odd = given.map((row) => ({ ...row, responses: { ...row.responses, budget: { ...row.responses.budget, other: 0 } } }));
    expect(typePlan(budget, panelRecords(odd, budget))).toBeNull();
  });

  test('a custom question has no plan from its type', () => {
    expect(typePlan(QUESTIONS[4], panelRecords(rows, QUESTIONS[4]))).toBeNull();
  });

  test('a group answer beyond the first twenty short answers still reaches the records', () => {
    const wide = rows.map((r) => ({ ...r, responses: { ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`a${i}`, 'x'])), ...r.responses } }));
    const records = panelRecords(wide, QUESTIONS[2], [QUESTIONS[0]]);
    expect(records.every((r) => r.context.gender)).toBe(true);
  });
});

describe('writing and computing a panel', () => {
  test('ratings by gender need no model; both ratings are put side by side per image', async () => {
    const generate = jest.fn();
    const made = await generatePanel({ questions: QUESTIONS, picked: ['gender', 'safe', 'beauty'], rows, ask: '男女有差别吗', generate, runner });
    expect(made.ok).toBe(true);
    expect(generate).not.toHaveBeenCalled();
    expect(made.panel.questions).toEqual(['gender', 'safe', 'beauty']);
    const out = await evaluatePanel(made.panel, { questions: QUESTIONS, rows, runner });
    expect(out.sections.map((s) => s.name)).toEqual(['safe', 'beauty']);
    expect(out.groups[0].table.rows).toEqual(expect.arrayContaining([expect.arrayContaining(['女', 4]), expect.arrayContaining(['男', 4])]));
    const safe = out.sections[0];
    expect(safe.error).toBe('');
    const perImage = safe.blocks.find((b) => b.type === 'per_item');
    expect(perImage.items).toHaveLength(6);
    const byGroup = safe.blocks.find((b) => b.type === 'table' && /分组/.test(b.title));
    expect(byGroup.rows.map((r) => r[0])).toEqual(['女', '男']);
    expect(Number(byGroup.rows[0][3])).toBeLessThan(Number(byGroup.rows[1][3]));
    const table = out.cross.find((b) => /每张图在各题上的得分/.test(b.title));
    expect(table.rows).toHaveLength(6);
    const relation = out.cross.find((b) => /题目之间的关系/.test(b.title));
    expect(relation.rows).toHaveLength(1);
    expect(relation.rows[0][2]).toBe(6);
    expect(relation.rows[0][3]).toBeLessThan(-0.9);
    expect(relation.rows[0][4]).toBeLessThan(-0.9);
  });

  test('a custom question goes to the model with the group to compare by; its plan is made to compare', async () => {
    const generate = jest.fn(async ({ question, records, instructions }) => {
      expect(instructions).toMatch(/@condition/);
      expect(records[0].context.condition).toBe('trees');
      return { ok: true, saved: { version: 2, plan: { summary: '', fields: [{ path: 'chosen', use: 'pick', role: 'best', meaning: '最舒适' }, { path: 'seconds', use: 'duration', unit: 's', meaning: '用时' }, { path: '@condition', use: 'skip' }] }, code: '', model: 'test-model', questionTitle: question.title } };
    });
    const made = await generatePanel({ questions: QUESTIONS, picked: ['condition', 'pick'], rows, generate, runner });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(made.panel.model).toBe('test-model');
    expect(made.panel.analyses.pick.plan.fields.find((e) => e.path === '@condition')).toMatchObject({ use: 'group', compare: true });
    const out = await evaluatePanel(made.panel, { questions: QUESTIONS, rows, runner });
    expect(out.sections[0].blocks.length).toBeGreaterThan(0);
    expect(out.sections[0].error).toBe('');
  });

  test('one question failing does not lose the panel; all failing gives no panel', async () => {
    const generate = jest.fn(async () => ({ ok: false, error: 'model unavailable' }));
    const partial = await generatePanel({ questions: QUESTIONS, picked: ['safe', 'pick'], rows, generate, runner });
    expect(partial.ok).toBe(true);
    expect(partial.panel.failed).toEqual([{ name: 'pick', error: 'model unavailable' }]);
    const out = await evaluatePanel(partial.panel, { questions: QUESTIONS, rows, runner });
    expect(out.sections.find((s) => s.name === 'pick').error).toBe('model unavailable');
    const none = await generatePanel({ questions: QUESTIONS, picked: ['pick'], rows, generate, runner });
    expect(none.ok).toBe(false);
  });

  test('only choice questions: counts and a cross table, no model', async () => {
    const generate = jest.fn();
    const made = await generatePanel({ questions: QUESTIONS, picked: ['gender', 'condition'], rows, generate, runner });
    expect(generate).not.toHaveBeenCalled();
    const out = await evaluatePanel(made.panel, { questions: QUESTIONS, rows, runner });
    expect(out.sections).toEqual([]);
    expect(out.groups).toHaveLength(2);
    const tab = out.cross.find((b) => b.type === 'table');
    expect(tab.columns).toEqual(['性别', 'notrees', 'trees', '合计']);
    expect(tab.rows).toEqual([['女', '2（50%）', '2（50%）', 4], ['男', '2（50%）', '2（50%）', 4]]);
  });

  test('a question removed from the survey is reported, the rest still shows', async () => {
    const made = await generatePanel({ questions: QUESTIONS, picked: ['safe', 'why'], rows, runner });
    const out = await evaluatePanel(made.panel, { questions: QUESTIONS.filter((q) => q.name !== 'why'), rows, runner });
    expect(out.missing).toEqual(['why']);
    expect(out.sections.map((s) => s.name)).toEqual(['safe']);
  });
});

describe('questions side by side', () => {
  const section = (name, title, scores) => ({ name, title, blocks: [{ type: 'per_item', measure: 'number', title, items: Object.entries(scores).map(([item, mean]) => ({ item, mean })) }] });

  test('images are matched by file name, a name kept with its folder stays apart', () => {
    const series = imageScoreSeries('安全感', [{ type: 'per_item', measure: 'number', title: '安全感', items: [{ item: 'https://media.example/u/p/streets/a.jpg?x=1', mean: 3 }, { item: 'before/a.jpg', mean: 2 }] }]);
    expect([...series[0].scores.keys()]).toEqual(['a.jpg', 'before/a.jpg']);
  });

  test('fewer shared images than needed: the table is shown, no correlation', () => {
    const blocks = crossQuestionBlocks([section('a', 'A', { x: 1, y: 2, z: 3 }), section('b', 'B', { x: 3, y: 2, z: 1 })]);
    expect(blocks[0].rows).toHaveLength(3);
    expect(blocks.some((b) => /题目之间的关系/.test(b.title || ''))).toBe(false);
    expect(blocks.find((b) => b.type === 'note').text).toMatch(/不到 5 张/);
  });

  test('no image in common says so; one question alone adds nothing', () => {
    expect(crossQuestionBlocks([section('a', 'A', { x: 1 }), section('b', 'B', { y: 1 })])[0].type).toBe('note');
    expect(crossQuestionBlocks([section('a', 'A', { x: 1, y: 2 })])).toEqual([]);
  });

  test('a ranking counts with its TrueSkill score', () => {
    const series = imageScoreSeries('排序', [{ type: 'ranking', title: '排序', boards: [{ label: '', rankings: [{ imageKey: 'a.jpg', mu: 27 }, { imageKey: 'b.jpg', mu: 23 }] }] }]);
    expect(series[0]).toMatchObject({ label: '排序', unit: 'TrueSkill μ' });
    expect(series[0].scores.get('a.jpg')).toBe(27);
  });

  test('cross table of two choice questions skips people who answered only one', () => {
    const some = [...rows, { participant_id: 'x', responses: { gender: 'f' } }];
    expect(crossTabBlock(QUESTIONS[0], QUESTIONS[1], some).note).toMatch(/^8 人/);
  });
});

describe('saving', () => {
  test('reads only well-formed panels, at most the limit', () => {
    const good = makePanel({ questions: ['a'] });
    expect(readSavedPanels({ metadata: { resultsAiPanels: [good, { id: 1 }, null, { id: 'x', questions: [] }] } })).toEqual([good]);
    expect(readSavedPanels({ metadata: { resultsAiPanels: Array.from({ length: 30 }, () => makePanel({ questions: ['a'] })) } })).toHaveLength(PANEL_MAX_SAVED);
    expect(readSavedPanels({ metadata: {} })).toEqual([]);
  });

  test('export has one CSV per table and the plans', async () => {
    const made = await generatePanel({ questions: QUESTIONS, picked: ['gender', 'safe', 'beauty'], rows, runner });
    const out = await evaluatePanel(made.panel, { questions: QUESTIONS, rows, runner });
    const files = panelExportFiles(made.panel, out, 0);
    expect(files.every((f) => f.name.startsWith('ai_panels/panel_1/'))).toBe(true);
    expect(files.some((f) => /together_1\.csv$/.test(f.name))).toBe(true);
    expect(JSON.parse(files.find((f) => /panel\.json$/.test(f.name)).content).plans.safe.fields[0].use).toBe('score');
  });
});
