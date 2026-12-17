import { crossQuestionBlocks, crossTabBlock, evaluatePanel, forceCompare, generatePanel, generatePanelAnswer, imageScoreSeries, makePanel, panelAskRecords, panelExportFiles, panelQuestions, panelRecords, panelScale, personValue, questionRole, readSavedPanels, scaleQuestions, statementMarks, statementTable, typePlan, withStatements, PANEL_ASK, PANEL_MAX_SAVED } from './analysisPanels';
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
    // No model was asked, and the note under the plan does not say one read the question.
    const coverage = safe.blocks.find((b) => b.type === 'coverage');
    expect(coverage.note).toMatch(/取自这道题在问卷里的题型，没有用模型/);
    expect(coverage.note).not.toMatch(/模型读题后/);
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

describe('picked statements as one scale', () => {
  // Four statements on 1–5 answered once each; tense_r is reverse-worded by its name, tired is reverse-worded but not marked.
  const SCALE = [
    { name: 'calm', type: 'rating', title: '我感到平静', rateMin: 1, rateMax: 5 },
    { name: 'clear', type: 'rating', title: '我头脑清醒' },
    { name: 'tense_r', type: 'rating', title: '我感到紧张', rateMin: 1, rateMax: 5 },
    { name: 'tired', type: 'rating', title: '我感到疲惫', rateMin: 1, rateMax: 5 },
    { name: 'age', type: 'text', inputType: 'number', title: '年龄' },
    { name: 'wide', type: 'rating', title: '0–10 的题', rateMin: 0, rateMax: 10 },
    ...QUESTIONS,
  ];
  const base = [[5, 4, 1, 2], [4, 4, 2, 2], [2, 3, 4, 5], [3, 3, 3, 3], [5, 5, 1, 1], [1, 2, 5, 4], [4, 5, 2, 1], [2, 2, 4, 4]];
  const people = rows.map((row, p) => ({
    ...row,
    responses: {
      ...row.responses,
      calm: { type: 'rating', answer: base[p][0], shown_images: [] },
      clear: base[p][1],
      tense_r: String(base[p][2]),
      ...(p === 7 ? {} : { tired: base[p][3] }),
      age: 20 + p,
      wide: p,
    },
  }));
  const pickedOutcomes = (names) => panelQuestions({ questions: names }, SCALE, people);

  test('statements answered once on the same range are the scale; other ranges and per-image ratings are not', () => {
    const { outcomes } = pickedOutcomes(['calm', 'clear', 'tense_r', 'tired', 'age', 'wide', 'safe']);
    expect(scaleQuestions(outcomes, people).map((x) => x.question.name)).toEqual(['calm', 'clear', 'tense_r', 'tired']);
    expect(scaleQuestions(pickedOutcomes(['calm', 'wide', 'safe']).outcomes, people)).toBeNull();
  });

  test('a name ending _r is reverse-scored; the researcher can mark the others and unmark it', () => {
    const { outcomes, groups } = pickedOutcomes(['calm', 'clear', 'tense_r', 'tired', 'gender']);
    const byName = panelScale({}, outcomes, groups, people);
    expect(byName.items.map((i) => [i.name, i.reverse])).toEqual([['calm', false], ['clear', false], ['tense_r', true], ['tired', false]]);
    // Seven people answered all four (p8 skipped "tired"). p1: (5 + 4 + 5 + 2) / 4 = 4.
    const score = byName.blocks.find((b) => b.type === 'rating');
    expect(score.values[0]).toBe(4);
    expect(score.values).toHaveLength(7);
    // With everyone answering, the unmarked reverse-worded statement is named as running against the rest.
    const everyone = people.map((row, p) => ({ ...row, responses: { ...row.responses, tired: base[p][3] } }));
    expect(panelScale({}, outcomes, groups, everyone).items.filter((i) => i.against).map((i) => i.name)).toEqual(['tired']);
    const marked = panelScale({ reverse: { tired: true } }, outcomes, groups, people);
    expect(marked.items.map((i) => i.reverse)).toEqual([false, false, true, true]);
    // p1: (5 + 4 + 5 + 4) / 4, p3: (2 + 3 + 2 + 1) / 4
    expect(marked.blocks.find((b) => b.type === 'rating').values.slice(0, 3)).toEqual([4.5, 4, 2]);
    expect(marked.items.some((i) => i.against)).toBe(false);
    expect(panelScale({ reverse: { tense_r: false } }, outcomes, groups, people).items[2].reverse).toBe(false);
  });

  test('the score is compared by the picked groups, per person', () => {
    const { outcomes, groups } = pickedOutcomes(['calm', 'clear', 'tense_r', 'tired', 'gender']);
    const made = panelScale({ reverse: { tired: true } }, outcomes, groups, people);
    const table = made.blocks.find((b) => b.type === 'table' && b.title === '按性别分组');
    // Women are p1, p3, p5, p7: 4.5, 2, 5, 4.5; men p2, p4, p6: 4, 3, 1.5 (p8 has no score).
    expect(table.rows).toEqual([['女', 4, 4, 4], ['男', 3, 3, 2.83]]);
  });

  test('a panel carries the scale after its questions, in the export too; marks are saved with it', async () => {
    const made = await generatePanel({ questions: SCALE, picked: ['calm', 'clear', 'tense_r', 'tired', 'gender'], rows: people, runner, reverse: { tired: true } });
    expect(made.panel.reverse).toEqual({ tired: true });
    const evaluated = await evaluatePanel(made.panel, { questions: SCALE, rows: people, runner });
    expect(evaluated.scale.title).toBe('量表得分');
    expect(evaluated.scale.blocks.map((b) => b.type)).toEqual(['table', 'rating', 'bar', 'table']);
    // 4.5, 4, 2, 3, 5, 1.5, 4.5 → 24.5 / 7
    expect(evaluated.scale.blocks[1].table.rows[0][2]).toBe(3.5);
    const files = panelExportFiles(made.panel, evaluated, 0);
    expect(files.map((f) => f.name).filter((n) => /scale_/.test(n))).toEqual(['ai_panels/panel_1/scale_1_table.csv', 'ai_panels/panel_1/scale_2_rating.csv', 'ai_panels/panel_1/scale_3_bar.csv', 'ai_panels/panel_1/scale_4_table.csv']);
    expect(JSON.parse(files.find((f) => /panel\.json$/.test(f.name)).content).reverse).toEqual({ tired: true });
    const none = await evaluatePanel((await generatePanel({ questions: SCALE, picked: ['calm', 'gender'], rows: people, runner })).panel, { questions: SCALE, rows: people, runner });
    expect(none.scale).toBeNull();
  });
});

describe('what the researcher wrote is answered by the model, whatever the question types', () => {
  const CODE = `function analyze(records, helpers) {
    var by = {};
    records.forEach(function (r) { var a = r.answer || {}; var first = helpers.list(a.safe)[0]; if (!a.gender || !first) return; (by[a.gender] = by[a.gender] || []).push(first.value); });
    return { blocks: [{ type: 'table', title: 'First image by gender', columns: ['gender', 'n'], rows: Object.keys(by).sort().map(function (g) { return [g, by[g].length]; }) }] };
  }`;

  test('records hold one field per picked question, without the platform wrapping', () => {
    const records = panelAskRecords([QUESTIONS[0], QUESTIONS[2], QUESTIONS[5]], rows);
    expect(records).toHaveLength(8);
    expect(records[0].participant_id).toBe('p1');
    expect(records[0].answer.gender).toBe('f');
    expect(records[0].answer.safe[1]).toEqual({ value: 1, shown: ['s2.jpg'] });
    expect(records[0].answer.why).toBe('因为树多 0');
    expect(panelAskRecords([{ name: 'q' }], [{ id: 'r1', responses: { q: { type: 'rating', answer: 4, shown_images: ['a.jpg'] } } }])[0].answer.q).toEqual({ value: 4, shown: ['a.jpg'] });
  });

  test('a page that stored every earlier round again with each round: the model gets each round once', () => {
    const round = (n) => ({ trial: n, choice: n % 2 ? 'left' : 'right' });
    const stored = { trials: [1, 2, 3].map((n) => ({ trial_index: n - 1, value: { condition: 'alone', trials: [1, 2, 3].slice(0, n).map(round) }, shown_images: [`s${n}a.jpg`, `s${n}b.jpg`] })) };
    const [record] = panelAskRecords([{ name: 'main' }], [{ id: 'r1', participant_id: 'p1', responses: { main: stored } }]);
    expect(record.answer.main).toEqual([
      { value: { condition: 'alone', trials: [round(1)] }, shown: ['s1a.jpg', 's1b.jpg'] },
      { value: { condition: 'alone', trials: [round(2)] }, shown: ['s2a.jpg', 's2b.jpg'] },
      { value: { condition: 'alone', trials: [round(3)] }, shown: ['s3a.jpg', 's3b.jpg'] },
    ]);
    // Rounds stored one by one are left as they are.
    const plain = { trials: [1, 2].map((n) => ({ trial_index: n - 1, value: { trials: [round(n)] }, shown_images: [] })) };
    expect(panelAskRecords([{ name: 'main' }], [{ id: 'r2', responses: { main: plain } }])[0].answer.main.map((r) => r.value.trials.length)).toEqual([1, 1]);
  });

  test('native questions with a request: the fixed results stand, and the model is asked once for the rest', async () => {
    const asked = [];
    const request = async (body) => { asked.push(body); return { code: CODE, model: 'm1', provider: 'p1' }; };
    const made = await generatePanel({ questions: QUESTIONS, picked: ['gender', 'safe'], rows, runner, request, ask: '男女在第一张图上的差别' });
    expect(made.ok).toBe(true);
    expect(asked).toHaveLength(1);
    expect(asked[0].mode).toBeUndefined();
    expect(asked[0].instructions).toMatch(/^男女在第一张图上的差别\n\nEach record is one participant/);
    expect(asked[0].instructions).toContain('- answer.gender: 性别 (radiogroup; f=女; m=男)');
    expect(asked[0].instructions).toContain('- answer.safe: 安全感 (rating; 1..5)');
    expect(asked[0].platformDone).toContain('- per_item: 安全感：每张图的分数');
    expect(asked[0].fields).toContain('answer.safe[].value');
    expect(made.panel.extra).toMatchObject({ code: CODE, model: 'm1' });
    expect(made.panel.model).toBe('m1');
    expect(Object.keys(made.panel.analyses)).toEqual(['safe']);
    const evaluated = await evaluatePanel(made.panel, { questions: QUESTIONS, rows, runner });
    expect(evaluated.extra.error).toBe('');
    expect(evaluated.extra.blocks).toHaveLength(1);
    expect(evaluated.extra.blocks[0].table.rows).toEqual([['f', 4], ['m', 4]]);
    expect(evaluated.extra.blocks[0].platform).toBeUndefined();
    const files = panelExportFiles(made.panel, evaluated, 0).map((f) => f.name);
    expect(files).toContain('ai_panels/panel_1/ask_model_1_table.csv');
    expect(files).toContain('ai_panels/panel_1/ask_model_analyze.js');
  });

  test('no request text: no model call for native questions', async () => {
    const request = jest.fn();
    const made = await generatePanel({ questions: QUESTIONS, picked: ['gender', 'safe'], rows, runner, request, ask: '  ' });
    expect(request).not.toHaveBeenCalled();
    expect(made.panel.extra).toBeUndefined();
  });

  test('code that fails gets one more try; when it still gives nothing the panel is kept and says so', async () => {
    const replies = ['function analyze() { throw new Error("boom"); }', 'function analyze() { return { blocks: [] }; }'];
    const asked = [];
    const request = async (body) => { asked.push(body); return { code: replies[asked.length - 1], model: 'm1' }; };
    const made = await generatePanel({ questions: QUESTIONS, picked: ['gender', 'safe'], rows, runner, request, ask: '随便算点什么' });
    expect(asked).toHaveLength(2);
    expect(asked[1].previous).toBe(replies[0]);
    expect(asked[1].error).toMatch(/boom/);
    expect(made.ok).toBe(true);
    expect(made.panel.extra).toBeUndefined();
    expect(made.panel.failed.map((f) => f.name)).toEqual([PANEL_ASK]);
    const fixed = await generatePanelAnswer({ picked: [QUESTIONS[0], QUESTIONS[2]], rows, ask: 'x', runner, request: async (body) => ({ code: body.previous ? CODE : replies[0], model: 'm2' }) });
    expect(fixed.ok).toBe(true);
    expect(fixed.saved.code).toBe(CODE);
  });

  test('a request that cannot reach the model does not lose the panel', async () => {
    const made = await generatePanel({ questions: QUESTIONS, picked: ['gender', 'safe'], rows, runner, request: async () => { throw new Error('No Assistant model is available.'); }, ask: '比较一下' });
    expect(made.ok).toBe(true);
    expect(made.panel.failed).toEqual([{ name: PANEL_ASK, error: 'No Assistant model is available.' }]);
  });

  test('saved code that no longer runs on the responses shows its error, not old numbers', async () => {
    const panel = makePanel({ questions: ['gender', 'safe'], ask: 'x', analyses: {}, extra: { code: 'function analyze() { return nothing.here; }', model: 'm1' } });
    const evaluated = await evaluatePanel(panel, { questions: QUESTIONS, rows, runner });
    expect(evaluated.extra.blocks).toEqual([]);
    expect(evaluated.extra.error).toMatch(/nothing/);
  });
});

describe('a table of statements (matrix question) as a scale (stress test, round 3)', () => {
  // Ten statements, 1–5, as the survey words them. Statements 2, 5, 7 and 9 are worded the other way round:
  // women answer 4 (2 on the reversed ones), men 2 (4 on the reversed ones), so the true scores are 4 and 2.
  const REVERSED = [2, 5, 7, 9];
  const TABLE = {
    name: 'alert', type: 'matrix', title: '请评价以下陈述',
    rows: Array.from({ length: 10 }, (_, i) => ({ value: `s${i + 1}`, text: `问卷原句 ${i + 1}` })),
    columns: [{ value: '1', text: '非常不同意' }, { value: '2', text: '不同意' }, { value: '3', text: '一般' }, { value: '4', text: '同意' }, { value: '5', text: '非常同意' }],
  };
  const GENDER = { name: 'gender', type: 'radiogroup', title: '性别', choices: [{ value: 'f', text: '女' }, { value: 'm', text: '男' }] };
  const people = Array.from({ length: 12 }, (_, p) => {
    const female = p < 7;
    const answer = {};
    TABLE.rows.forEach((r, i) => { const turned = REVERSED.includes(i + 1); answer[r.value] = String(female ? (turned ? 2 : 4) : (turned ? 4 : 2)); });
    return { participant_id: `k${p + 1}`, responses: { gender: { type: 'radiogroup', answer: female ? 'f' : 'm' }, alert: { type: 'matrix', answer, shown_images: [], shown_media_ids: [] } } };
  });
  const marks = Object.fromEntries(REVERSED.map((n) => [`alert.s${n}`, true]));
  const byGroup = (out) => out.sections[0].blocks.find((b) => b.type === 'table' && /^按.+分组/.test(b.title || '')).rows.map((r) => [r[0], r[r.length - 1]]);

  test('the table is read from the survey: number columns give the range, word columns no table', () => {
    expect(statementTable(TABLE)).toMatchObject({ range: [1, 5], scale: { 1: '非常不同意', 5: '非常同意' } });
    expect(statementTable(TABLE).rows).toHaveLength(10);
    expect(statementTable({ ...TABLE, columns: ['low', 'high'] })).toBeNull();
    expect(statementTable({ name: 'x', type: 'rating' })).toBeNull();
  });

  test('no model is asked; every statement carries the survey\'s own wording', async () => {
    const request = jest.fn();
    const made = await generatePanel({ questions: [GENDER, TABLE], picked: ['gender', 'alert'], rows: people, site: true, request, runner });
    expect(made.ok).toBe(true);
    expect(request).not.toHaveBeenCalled();
    expect(made.panel.analyses.alert.provider).toBe('platform');
    const out = await evaluatePanel(made.panel, { questions: [GENDER, TABLE], rows: people, site: true, runner });
    expect(out.sections[0].statements.map((s) => s.title)).toEqual(TABLE.rows.map((r) => r.text));
    expect(out.sections[0].statements.every((s) => s.reverse === false)).toBe(true);
    const items = out.sections[0].blocks.find((b) => b.type === 'table' && /各条目$/.test(b.title));
    expect(items.rows.map((r) => r[0])).toEqual(TABLE.rows.map((r) => r.text));
    expect(out.sections[0].blocks.find((b) => b.type === 'coverage').note).toMatch(/条目文字取自问卷原文/);
    // Nothing marked yet: the unscored means, and the platform says some statements run the other way.
    expect(byGroup(out)).toEqual([['女', 3.2], ['男', 2.8]]);
    expect(items.note).toMatch(/方向相反/);
  });

  test('the researcher\'s marks decide what is reverse-scored, and the numbers follow at once', async () => {
    const made = await generatePanel({ questions: [GENDER, TABLE], picked: ['gender', 'alert'], rows: people, site: true, runner });
    const out = await evaluatePanel({ ...made.panel, reverse: marks }, { questions: [GENDER, TABLE], rows: people, site: true, runner });
    expect(out.sections[0].statements.filter((s) => s.reverse).map((s) => s.name)).toEqual(['alert.s2', 'alert.s5', 'alert.s7', 'alert.s9']);
    expect(byGroup(out)).toEqual([['女', 4], ['男', 2]]);
  });

  test('a plan a model wrote earlier: its wording is replaced by the survey\'s, its reverse marks stand until the researcher says otherwise', () => {
    // What the model wrote on 2026-12-16: invented wording, and statements 2, 4, 6, 8, 10 marked.
    const fields = TABLE.rows.map((r, i) => ({ path: r.value, use: 'score', meaning: `模型编的句子 ${i + 1}`, measure: '警觉', ...(i % 2 ? { reverse: true } : {}) }));
    const plan = { summary: '', fields };
    expect(statementMarks(withStatements(plan, TABLE), TABLE).filter((s) => s.reverse).map((s) => s.name)).toEqual(['alert.s2', 'alert.s4', 'alert.s6', 'alert.s8', 'alert.s10']);
    const all = { ...marks, 'alert.s4': false, 'alert.s6': false, 'alert.s8': false, 'alert.s10': false };
    const marked = withStatements(plan, TABLE, all);
    expect(marked.fields.map((e) => e.meaning)).toEqual(TABLE.rows.map((r) => r.text));
    expect(marked.fields.filter((e) => e.reverse).map((e) => e.path)).toEqual(['s2', 's5', 's7', 's9']);
    expect(marked.fields.every((e) => e.range[0] === 1 && e.range[1] === 5)).toBe(true);
    // A question that is not a statement table is left alone.
    expect(withStatements(plan, { name: 'alert', type: 'custom' }, all)).toBe(plan);
  });
});
