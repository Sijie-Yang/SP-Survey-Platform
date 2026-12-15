/**
 * Results-page analysis panels: the researcher picks questions and says what
 * they want to know; each panel is one saved section they can open again.
 *
 * What the model does and does not do is the same as "生成分析" on one
 * question: for a question in the page's own format it writes a PLAN (what
 * each stored field means); every number is computed by the platform. A panel
 * adds three things, all computed here without a model:
 *   - picked single-choice questions (gender, condition) become the GROUPS the
 *     other picked questions are compared by;
 *   - questions the platform already understands (a rating, free text, a
 *     multi-select) get their plan from the question type, with no model;
 *   - when two or more picked questions give a score per image, one table puts
 *     them side by side and says how they go together across images.
 * The same responses and the same saved panel always give the same result.
 */
import { checkPlan, fieldInventory } from './analysisPlan';
import { buildAnalysisRecords, computeAnalysisBlocks, evaluateAnalysis, generateQuestionAnalysis, makeSavedAnalysis, pageMediaUrls } from './aiQuestionAnalysis';
import { pearson, spearman } from './siliconAgreement';

export const PANEL_MAX_QUESTIONS = 6;
export const PANEL_MAX_SAVED = 12;
/** A question with at most this many different answers can split the others into groups. */
export const PANEL_GROUP_MAX_LEVELS = 8;
/** Two score lists are only correlated across at least this many shared images. */
export const PANEL_MIN_SHARED_IMAGES = 5;

const CHOICE_TYPES = new Set(['radiogroup', 'dropdown', 'boolean', 'buttongroup']);
const SCORE_TYPES = new Set(['rating', 'nouislider', 'slider', 'number']);
const TEXT_TYPES = new Set(['text', 'comment']);
const TAG_TYPES = new Set(['checkbox', 'tagbox']);

const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isScalar = (v) => (typeof v === 'string' && v.trim() !== '' && v.length <= 60) || (typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean';
const numeric = (v) => typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)));
const localText = (value) => (value && typeof value === 'object' ? Object.values(value)[0] : value);
const round = (v, d = 3) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(d)));

export function questionTitle(question) {
  return String(localText(question?.title) || question?.name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

/**
 * The one answer a participant gave to a question, when it is a single short
 * value (a choice, a condition, a number): what a group is made of. A page
 * that records its condition once per participant stores it as one round.
 */
export function personValue(row, name) {
  let value = row?.responses?.[name];
  if (isPlainObject(value) && 'answer' in value && 'type' in value && !Array.isArray(value.trials)) value = value.answer;
  if (isPlainObject(value) && Array.isArray(value.trials)) {
    if (value.trials.length !== 1) return undefined;
    const trial = value.trials[0];
    value = isPlainObject(trial) ? (trial.value !== undefined ? trial.value : trial.answer) : trial;
  }
  if (Array.isArray(value) && value.length === 1) [value] = value;
  return isScalar(value) ? value : undefined;
}

/**
 * "group": everyone gave one short answer out of a few (gender, condition), so
 * it splits the other questions. "outcome": everything else (what is analysed).
 * A number scale is always an outcome, also when few different values occur.
 */
export function questionRole(question, rows) {
  const type = String(question?.type || '');
  if (question?.pageOnly || SCORE_TYPES.has(type) || TEXT_TYPES.has(type) || TAG_TYPES.has(type) || type === 'pointallocation') return 'outcome';
  const answered = (rows || []).filter((row) => row?.responses?.[question?.name] != null);
  if (!answered.length) return 'outcome';
  const values = answered.map((row) => personValue(row, question.name));
  if (values.some((v) => v === undefined)) return 'outcome';
  if (!CHOICE_TYPES.has(type) && values.every(numeric)) return 'outcome';
  return new Set(values.map(String)).size <= PANEL_GROUP_MAX_LEVELS ? 'group' : 'outcome';
}

/** Records of one picked question, each carrying the participant's answers to the picked group questions. */
export function panelRecords(rows, question, groups = [], { site = false } = {}) {
  const out = [];
  (rows || []).forEach((row, index) => {
    const [record] = buildAnalysisRecords([row], question, { site });
    if (!record) return;
    if (!row?.participant_id && !row?.id) record.participant_id = `row_${index + 1}`;
    const context = { ...(record.context || {}) };
    groups.forEach((g) => {
      const value = personValue(row, g.name);
      if (value !== undefined) context[g.name] = value;
    });
    if (Object.keys(context).length) record.context = context;
    out.push(record);
  });
  return out;
}

const choiceLabels = (question) => {
  const options = {};
  (question?.choices || []).forEach((c) => {
    const value = isPlainObject(c) ? c.value : c;
    const text = isPlainObject(c) ? localText(c.text) : c;
    if (value != null) options[String(value)] = String(text ?? value).slice(0, 80);
  });
  if (question?.type === 'boolean') {
    if (!('true' in options)) options.true = String(localText(question.labelTrue) || 'Yes');
    if (!('false' in options)) options.false = String(localText(question.labelFalse) || 'No');
  }
  return options;
};

/**
 * The plan for a question whose type already says what its answer is: a
 * rating is a score, free text is text, a multi-select is a tag list. Returns
 * null when the answer is in the page's own format (a custom question): then
 * the model reads the fields.
 */
export function typePlan(question, records) {
  const type = String(question?.type || '');
  const numberBox = type === 'text' && question?.inputType === 'number';
  const inventory = fieldInventory(records);
  const own = inventory.fields.map((f) => f.path).filter((p) => !p.startsWith('@'));
  const others = inventory.fields.filter((f) => f.path.startsWith('@')).map((f) => ({ path: f.path, use: 'skip', why: '另一道题的答案' }));
  if (type === 'pointallocation') {
    // Points given to each item: one score per item, named as the participant saw it.
    const labels = choiceLabels(question);
    if (!own.length || !own.every((p) => p in labels)) return null;
    const fields = own.map((p) => ({ path: p, use: 'score', meaning: labels[p], measure: labels[p] }));
    return checkPlan({ summary: '', fields: [...fields, ...others] }, inventory).plan;
  }
  const use = SCORE_TYPES.has(type) || numberBox ? 'score' : TAG_TYPES.has(type) ? 'tags' : TEXT_TYPES.has(type) ? 'text' : CHOICE_TYPES.has(type) ? 'option' : null;
  if (!use) return null;
  if (own.length !== 1 || own[0] !== 'value') return null;
  const title = questionTitle(question);
  // A text box is text, also when everyone typed digits (a postcode, a phone number); only a box declared as a number is a score.
  const entry = { path: 'value', use, meaning: title };
  if (use === 'score') entry.measure = title;
  if (use === 'option' || use === 'tags') entry.options = choiceLabels(question);
  return checkPlan({ summary: '', fields: [entry, ...others] }, inventory).plan;
}

/** Make the plan compare by the picked group questions, whatever the model wrote for them. */
export function forceCompare(plan, groups = []) {
  if (!plan || !Array.isArray(plan.fields)) return plan;
  const wanted = new Map(groups.map((g) => [`@${g.name}`, g]));
  const fields = plan.fields.filter((e) => !wanted.has(e.path));
  wanted.forEach((g, path) => {
    const entry = { path, use: 'group', meaning: questionTitle(g), compare: true };
    const labels = choiceLabels(g);
    if (Object.keys(labels).length) entry.options = Object.fromEntries(Object.entries(labels).map(([k, label]) => [k, { label, picks: null }]));
    fields.push(entry);
  });
  return { ...plan, fields };
}

/** What the model is told on top of the researcher's own words. */
export function panelInstructions(ask, groups = [], others = []) {
  const parts = [];
  if (String(ask || '').trim()) parts.push(String(ask).trim());
  if (groups.length) parts.push(`Compare the results by ${groups.map((g) => `@${g.name}`).join(', ')} (按这些题分组比较): mark each of them "group" with "compare": true.`);
  if (others.length) parts.push(`Analysed together with: ${others.map((q) => q.name).join(', ')}. Use the same wording for the same kind of score.`);
  return parts.join('\n').slice(0, 2000);
}

/** Saved panels live in the project's metadata as a list, newest first. */
export function readSavedPanels(project) {
  const list = project?.metadata?.resultsAiPanels;
  if (!Array.isArray(list)) return [];
  return list.filter((p) => isPlainObject(p) && typeof p.id === 'string' && Array.isArray(p.questions) && p.questions.length).slice(0, PANEL_MAX_SAVED);
}

export function makePanel({ id, questions, ask = '', analyses = {}, failed = [], model = '' }) {
  return {
    id: id || `panel_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    questions: questions.map((q) => (typeof q === 'string' ? q : q.name)).slice(0, PANEL_MAX_QUESTIONS),
    ask: String(ask || '').slice(0, 2000),
    analyses,
    ...(failed.length ? { failed: failed.slice(0, PANEL_MAX_QUESTIONS) } : {}),
    model: model || '',
    createdAt: new Date().toISOString(),
  };
}

/** The picked questions of a panel that still exist in the survey, each with its role. */
export function panelQuestions(panel, questions, rows) {
  const byName = new Map((questions || []).map((q) => [q.name, q]));
  const picked = (panel?.questions || []).map((name) => byName.get(name)).filter(Boolean);
  const roles = new Map(picked.map((q) => [q.name, questionRole(q, rows)]));
  // Groups only make sense next to something to compare; several choice questions alone are shown against each other.
  const outcomes = picked.filter((q) => roles.get(q.name) === 'outcome');
  const groups = outcomes.length ? picked.filter((q) => roles.get(q.name) === 'group') : [];
  return { picked, outcomes, groups, crossOnly: outcomes.length ? [] : picked };
}

/**
 * Write a panel. For each picked question to analyse: a plan from its type
 * when that is enough, else from the model (`generate`, the same call as
 * 生成分析). Questions that could not be planned are listed in `failed`; the
 * panel is still made when at least one question worked.
 */
export async function generatePanel({ questions, picked, rows, site = false, ask = '', pageHtmlOf = async () => '', request, runner, onProgress = () => {}, generate = generateQuestionAnalysis }) {
  const names = (picked || []).slice(0, PANEL_MAX_QUESTIONS);
  const { picked: found, outcomes, groups } = panelQuestions({ questions: names }, questions, rows);
  if (!found.length) return { ok: false, error: 'no questions' };
  const analyses = {};
  const failed = [];
  let model = '';
  for (let i = 0; i < outcomes.length; i += 1) {
    const question = outcomes[i];
    onProgress({ index: i, total: outcomes.length, question });
    const records = panelRecords(rows, question, groups, { site });
    if (!records.length) { failed.push({ name: question.name, error: 'no answers' }); continue; }
    const byType = typePlan(question, records);
    if (byType) {
      analyses[question.name] = makeSavedAnalysis({ code: '', plan: forceCompare(byType, groups), model: '', provider: 'platform', instructions: '', questionTitle: questionTitle(question) });
      continue;
    }
    try {
      // eslint-disable-next-line no-await-in-loop
      const pageHtml = await pageHtmlOf(question);
      // eslint-disable-next-line no-await-in-loop
      const result = await generate({
        question,
        records,
        otherQuestions: found.filter((q) => q.name !== question.name),
        pageHtml,
        instructions: panelInstructions(ask, groups, outcomes.filter((q) => q.name !== question.name)),
        request,
        runner,
      });
      if (!result.ok) { failed.push({ name: question.name, error: String(result.error || result.modelError || 'failed').slice(0, 300) }); continue; }
      model = result.saved?.model || model;
      analyses[question.name] = { ...result.saved, ...(result.saved?.plan ? { plan: forceCompare(result.saved.plan, groups) } : {}) };
    } catch (err) {
      failed.push({ name: question.name, error: String(err?.message || err).slice(0, 300) });
    }
  }
  if (outcomes.length && !Object.keys(analyses).length) return { ok: false, error: failed[0]?.error || 'failed', failed };
  return { ok: true, panel: makePanel({ questions: found, ask, analyses, failed, model }), failed };
}

/** Who chose what, for a picked group question. */
function groupCountBlock(question, rows) {
  const labels = choiceLabels(question);
  const values = (rows || []).map((row) => personValue(row, question.name)).filter((v) => v !== undefined).map((v) => labels[String(v)] || String(v));
  return { type: 'choice', platform: true, title: questionTitle(question), note: '', values, multi: false, total: values.length };
}

/** Counts of one choice question against another, with the share inside each row. */
export function crossTabBlock(a, b, rows, { zh = true } = {}) {
  const la = choiceLabels(a);
  const lb = choiceLabels(b);
  const pairs = [];
  (rows || []).forEach((row) => {
    const va = personValue(row, a.name);
    const vb = personValue(row, b.name);
    if (va === undefined || vb === undefined) return;
    pairs.push([la[String(va)] || String(va), lb[String(vb)] || String(vb)]);
  });
  if (!pairs.length) return null;
  const levelsA = [...new Set(pairs.map((p) => p[0]))].sort();
  const levelsB = [...new Set(pairs.map((p) => p[1]))].sort();
  const tableRows = levelsA.map((level) => {
    const inRow = pairs.filter((p) => p[0] === level);
    return [level, ...levelsB.map((other) => {
      const n = inRow.filter((p) => p[1] === other).length;
      return `${n}（${Math.round(n / inRow.length * 100)}%）`;
    }), inRow.length];
  });
  return {
    type: 'table', platform: true,
    title: `${questionTitle(a)} × ${questionTitle(b)}`,
    note: zh ? `${pairs.length} 人两题都答了。每格是人数，括号里是占这一行的比例。` : `${pairs.length} people answered both. Each cell is a head count, with its share of the row in brackets.`,
    columns: [questionTitle(a), ...levelsB, zh ? '合计' : 'Total'],
    rows: tableRows,
  };
}

/** A file is the same image whether a block names it by URL or by name; a name kept with its folder stays apart. */
const imageId = (item) => {
  const text = String(item ?? '').split(/[?#]/)[0];
  return /^[a-z]+:\/\//i.test(text) ? text.slice(text.lastIndexOf('/') + 1) : text;
};

/** "热舒适评分：每张图的分数" -> "热舒适评分": what the score is, without how it is shown. */
const scoreName = (blockTitle) => String(blockTitle || '').replace(/：(每张图[^：]*|排序结果[^：]*|[^：]*TrueSkill[^：]*|两两比较[^：]*)$/, '').trim();

/** Per-image scores found in a question's computed blocks: [{ label, unit, scores: Map(image -> number) }]. */
export function imageScoreSeries(title, blocks, { zh = true } = {}) {
  const series = [];
  (blocks || []).forEach((block) => {
    const name = scoreName(block.title);
    if (block.type === 'per_item' && block.measure !== 'category' && Array.isArray(block.items)) {
      const scores = new Map(block.items.filter((i) => Number.isFinite(i.mean)).map((i) => [imageId(i.item), i.mean]));
      if (scores.size) series.push({ label: name || title, unit: zh ? '平均分' : 'mean', scores });
    }
    if ((block.type === 'pairwise' || block.type === 'ranking') && Array.isArray(block.boards)) {
      block.boards.forEach((board) => {
        const scores = new Map((board.rankings || []).filter((r) => Number.isFinite(r.mu)).map((r) => [imageId(r.imageKey), r.mu]));
        if (scores.size) series.push({ label: [name || title, board.label || ''].filter(Boolean).join('：'), unit: 'TrueSkill μ', scores });
      });
    }
  });
  // The same name twice (two boards without labels) would read as one column.
  const seen = new Map();
  series.forEach((s) => { const n = (seen.get(s.label) || 0) + 1; seen.set(s.label, n); if (n > 1) s.label = `${s.label} (${n})`; });
  return series;
}

/**
 * How the picked questions go together, image by image: one table with every
 * image's score on each question, and one line per pair of questions (Pearson
 * r and Spearman ρ across the images both have). No model.
 */
export function crossQuestionBlocks(sections, { zh = true } = {}) {
  const series = (sections || []).flatMap((s) => imageScoreSeries(s.title, s.blocks, { zh }).map((x) => ({ ...x, question: s.name })));
  // Two questions may name a score the same way: then the question's title says which is which.
  const names = new Map();
  series.forEach((s) => names.set(s.label, (names.get(s.label) || new Set()).add(s.question)));
  series.forEach((s) => { if (names.get(s.label).size > 1) { const section = sections.find((x) => x.name === s.question); s.label = `${section.title}：${s.label}`; } });
  // Scores of one question against itself (its own item list) are already in its section.
  if (new Set(series.map((s) => s.question)).size < 2) return [];
  const count = new Map();
  series.forEach((s) => s.scores.forEach((_, image) => count.set(image, (count.get(image) || 0) + 1)));
  const images = [...count.entries()].filter(([, n]) => n >= 2).map(([image]) => image);
  if (!images.length) {
    return [{ type: 'note', text: zh ? '这几道题没有用到同样的图片，所以没法按图片放在一起比。' : 'These questions share no image, so they cannot be put side by side per image.' }];
  }
  const first = series[0];
  images.sort((a, b) => (first.scores.get(b) ?? -Infinity) - (first.scores.get(a) ?? -Infinity) || a.localeCompare(b));
  const blocks = [{
    type: 'table', platform: true,
    title: zh ? '每张图在各题上的得分' : 'Each image on each question',
    note: zh ? `${images.length} 张图至少出现在两道题里。列名后是分数的种类。` : `${images.length} images appear in at least two questions. The kind of score follows each column name.`,
    columns: [zh ? '图片' : 'Image', ...series.map((s) => `${s.label}（${s.unit}）`)],
    rows: images.map((image) => [image, ...series.map((s) => (s.scores.has(image) ? round(s.scores.get(image)) : ''))]),
  }];
  const pairs = [];
  let tooFew = 0;
  for (let i = 0; i < series.length; i += 1) {
    for (let j = i + 1; j < series.length; j += 1) {
      if (series[i].question === series[j].question) continue;
      const shared = images.filter((image) => series[i].scores.has(image) && series[j].scores.has(image));
      if (shared.length < PANEL_MIN_SHARED_IMAGES) { tooFew += 1; continue; }
      const xs = shared.map((image) => series[i].scores.get(image));
      const ys = shared.map((image) => series[j].scores.get(image));
      pairs.push([series[i].label, series[j].label, shared.length, round(pearson(xs, ys)), round(spearman(xs, ys))]);
    }
  }
  if (pairs.length) {
    blocks.push({
      type: 'table', platform: true,
      title: zh ? '题目之间的关系（按图片）' : 'How the questions go together (per image)',
      note: zh
        ? '每张图是一个点：一道题上得分高的图，另一道题上是否也高。r 和 ρ 在 −1 到 1 之间，越接近 1 越一致，越接近 −1 越相反。图片少时不可靠。这是按图片算的，不是按参与者算的。'
        : 'Each image is one point: does an image that scores high on one question also score high on the other. r and ρ run from −1 to 1; near 1 they agree, near −1 they go opposite ways. Unreliable with few images. Computed across images, not across participants.',
      columns: zh ? ['题目 A', '题目 B', '共同图片数', 'Pearson r', 'Spearman ρ'] : ['Question A', 'Question B', 'Shared images', 'Pearson r', 'Spearman ρ'],
      rows: pairs,
    });
  }
  if (tooFew && !pairs.length) blocks.push({ type: 'note', text: zh ? `两道题共同的图片不到 ${PANEL_MIN_SHARED_IMAGES} 张，不计算相关。` : `Fewer than ${PANEL_MIN_SHARED_IMAGES} shared images: no correlation is computed.` });
  return blocks;
}

/**
 * Compute a saved panel on the current responses:
 * { sections: [{ name, title, role, blocks, media, error }], cross: blocks, missing: [names] }.
 * `blocks` are computed blocks, ready for display and export.
 */
export async function evaluatePanel(panel, { questions, rows, site = false, pageHtmlOf = async () => '', runner, zh = true }) {
  const { picked, outcomes, groups, crossOnly } = panelQuestions(panel, questions, rows);
  const missing = (panel?.questions || []).filter((name) => !picked.some((q) => q.name === name));
  const sections = [];
  for (let i = 0; i < outcomes.length; i += 1) {
    const question = outcomes[i];
    const saved = panel.analyses?.[question.name];
    const title = questionTitle(question);
    if (!saved) {
      const failure = (panel.failed || []).find((f) => f.name === question.name);
      sections.push({ name: question.name, title, role: 'outcome', blocks: [], media: new Map(), error: failure?.error || 'not analysed' });
      continue;
    }
    const records = panelRecords(rows, question, groups, { site });
    // eslint-disable-next-line no-await-in-loop
    const pageHtml = await pageHtmlOf(question);
    // eslint-disable-next-line no-await-in-loop
    const run = await evaluateAnalysis(saved, records, runner, { pageHtml });
    // The panel lists its groups once, at the top: a question that has nothing to compare by group does not repeat the head count.
    const blocks = (run.ok ? run.blocks : []).filter((b) => !(b.type === 'choice' && groups.length && /：各组人数$/.test(b.title || '')));
    sections.push({ name: question.name, title, role: 'outcome', blocks, media: pageMediaUrls(records), error: run.ok ? '' : (run.error || 'failed'), records: records.length });
  }
  const groupBlocks = computeAnalysisBlocks((outcomes.length ? groups : crossOnly).map((q) => groupCountBlock(q, rows)).filter((b) => b.values.length));
  const tabs = [];
  for (let i = 0; i < crossOnly.length; i += 1) {
    for (let j = i + 1; j < crossOnly.length && tabs.length < 3; j += 1) {
      const block = crossTabBlock(crossOnly[i], crossOnly[j], rows, { zh });
      if (block) tabs.push(block);
    }
  }
  const cross = computeAnalysisBlocks([...crossQuestionBlocks(sections, { zh }), ...tabs]);
  return { sections, groups: groupBlocks, cross, missing };
}

const csvCell = (value) => {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (/^[=+\-@]/.test(text) && !/^-?\d/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** Export files for one evaluated panel: a CSV per table, in a folder of its own. */
export function panelExportFiles(panel, evaluated, index = 0) {
  const folder = `ai_panels/panel_${index + 1}`;
  const files = [];
  const add = (name, block) => {
    const table = block?.table;
    if (!table?.rows?.length) return;
    files.push({ name: `${folder}/${name}.csv`, content: [table.columns, ...table.rows].map((row) => row.map(csvCell).join(',')).join('\n') });
  };
  const safe = (text) => String(text || 'block').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60) || 'block';
  (evaluated?.groups || []).forEach((block, i) => add(`group_${i + 1}`, block));
  (evaluated?.sections || []).forEach((section) => section.blocks.forEach((block, i) => { if (block.type !== 'coverage') add(`${safe(section.name)}_${i + 1}_${block.type}`, block); }));
  (evaluated?.cross || []).forEach((block, i) => add(`together_${i + 1}`, block));
  files.push({
    name: `${folder}/panel.json`,
    content: JSON.stringify({ questions: panel.questions, ask: panel.ask || '', createdAt: panel.createdAt, model: panel.model || '', plans: Object.fromEntries(Object.entries(panel.analyses || {}).map(([name, saved]) => [name, saved?.plan || null])) }, null, 1),
  });
  return files;
}
