/**
 * Ethics application pack: the documents a researcher hands to their own
 * institution's ethics committee (IRB / REC), written from the survey itself
 * by fixed rules (no language model).
 *
 * SP-Survey does not review, approve or certify research. Every page of the
 * pack says so, and nothing in it may read as an approval: the committee
 * decides, and the researcher records the committee's reference afterwards
 * (survey setting `ethics`, see readEthicsApproval).
 *
 * The pack is one document model (sections of blocks) that two renderers turn
 * into files: ethicsPackDocx.js (Word) and ethicsPackHtml.js (print / PDF).
 * Whatever the platform cannot know (aims, sample size, payment, retention) is
 * left as a [bracketed] placeholder; renderers highlight those.
 *
 * Pure (no DOM, no Supabase).
 */
import { flatElements } from './spSiteCore.js';
import { imageDrawPlan } from './imageDrawPlan.js';
import { normalizeMediaEntry } from './mediaUtils.js';
import { PLATFORM_URL, PLATFORM_VERSION, platformCitations } from './platformCitation.js';
import { completionCodeOn } from './completionCode.js';
import { studySavesProgress } from './participantServices.js';

export const ETHICS_PACK_VERSION = '1';
export const PRIVACY_URL = `${PLATFORM_URL}/privacy`;

const CONSENT_PATTERN = /consent|agree|同意|知情/i;
const DISPLAY_TYPES = new Set(['html', 'expression', 'image', 'mediadisplay']);
const NON_FREE_TEXT_INPUTS = new Set(['number', 'range', 'date', 'datetime-local', 'time', 'month', 'week', 'color']);
const MAX_SAMPLE_IMAGES = 6;

// Text the researcher must fill in is wrapped in these marks; renderers show
// it as a highlighted "[...]" (plain brackets elsewhere stay plain text).
export const PH_OPEN = '\u27e6';
export const PH_CLOSE = '\u27e7';
const placeholder = (text) => `${PH_OPEN}${text}${PH_CLOSE}`;

/** Splits text into [{ text, ph }] runs: ph = a placeholder to fill in. */
export function placeholderRuns(text) {
  const out = [];
  const re = new RegExp(`${PH_OPEN}([^${PH_CLOSE}]*)${PH_CLOSE}`, 'g');
  const s = String(text ?? '');
  let last = 0;
  let m;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ text: s.slice(last, m.index), ph: false });
    out.push({ text: `[${m[1]}]`, ph: true });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last), ph: false });
  return out;
}

// ── Approval the researcher records after the committee decides ─────────────

const clean = (value, max = 200) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * The approval as the researcher recorded it in the survey settings, or null.
 * `{ committee, reference }`: both are the researcher's words; the platform
 * does not check them.
 */
export function readEthicsApproval(config) {
  const raw = config?.ethics;
  if (!raw || typeof raw !== 'object') return null;
  const committee = clean(raw.committee);
  const reference = clean(raw.reference, 80);
  if (!committee && !reference) return null;
  return { committee, reference };
}

/** Setting value to save (undefined clears it). */
export function ethicsApprovalSetting({ committee = '', reference = '' } = {}) {
  const value = { committee: clean(committee), reference: clean(reference, 80) };
  return value.committee || value.reference ? value : undefined;
}

/** The sentence participants see, in the survey's language. */
export function ethicsApprovalSentence(approval, lang = 'en') {
  if (!approval) return '';
  const zh = /^zh/i.test(lang || '');
  const { committee, reference } = approval;
  if (zh) {
    if (committee && reference) return `本研究已获${committee}批准（批准号：${reference}）。`;
    if (committee) return `本研究已获${committee}批准。`;
    return `伦理批准号：${reference}。`;
  }
  if (committee && reference) return `This study has been approved by ${committee} (reference ${reference}).`;
  if (committee) return `This study has been approved by ${committee}.`;
  return `Ethics approval reference: ${reference}.`;
}

/** Consent questions of a survey (a `consent` type, or a yes/no that asks for agreement). */
export function consentQuestions(config) {
  return flatElements(config?.pages).map(({ element }) => element)
    .filter((q) => q?.name && (q.type === 'consent' || (q.type === 'boolean' && CONSENT_PATTERN.test(`${q.name} ${textOf(q.title)}`))));
}

// ── Reading the survey ───────────────────────────────────────────────────────

/** Plain text of a (possibly localised) SurveyJS string. */
export function textOf(value) {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (typeof value === 'object') return String(value.default ?? value.en ?? value.zh ?? Object.values(value)[0] ?? '');
  return '';
}

const stripHtml = (html) => String(html || '')
  .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, '\n')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();

const choiceText = (c) => (c && typeof c === 'object' ? textOf(c.text ?? c.label ?? c.value) : textOf(c));
const choiceValue = (c) => (c && typeof c === 'object' ? c.value ?? c.id ?? '' : c);
const listOf = (value) => (Array.isArray(value) ? value : []);
const numberOr = (value, fallback) => (Number.isFinite(Number(value)) && value !== '' && value != null ? Number(value) : fallback);

function choicesLine(choices) {
  const list = listOf(choices);
  if (!list.length) return '';
  return list.map((c) => {
    const text = choiceText(c);
    const value = choiceValue(c);
    // Numeric codes are part of the instrument (1 = Strongly disagree); word values are not shown.
    return typeof value === 'number' && String(value) !== text ? `${value} = ${text}` : text;
  }).join('; ');
}

function wordCount(text) {
  const s = String(text || '');
  const cjk = (s.match(/[㐀-鿿]/g) || []).length;
  const words = s.replace(/[㐀-鿿]/g, ' ').split(/\s+/).filter(Boolean).length;
  // About two Chinese characters read in the time of one English word.
  return words + cjk / 2;
}

const rounds = (q) => Math.max(1, Math.floor(Number(q?.trialCount) || 1));
const isImageTask = (q) => /^(image|media)/.test(String(q?.type || ''));
const isFreeText = (q) => q.type === 'comment' || q.type === 'multipletext' || (q.type === 'text' && !NON_FREE_TEXT_INPUTS.has(q.inputType));

/**
 * Seconds one participant needs for a question, by fixed rules: reading time
 * for the wording (240 words a minute) plus a time per answer that depends on
 * the format. Deliberately simple; the pack says how it was estimated.
 */
export function questionSeconds(q) {
  const t = String(q?.type || '');
  const reading = wordCount(`${textOf(q.title)} ${textOf(q.description)}`) / 4;
  const choices = listOf(q.choices).length;
  const n = rounds(q);
  let answer;
  if (t === 'html' || t === 'expression') return Math.max(5, Math.round(wordCount(stripHtml(textOf(q.html))) / 4));
  if (DISPLAY_TYPES.has(t)) answer = 5 * n;
  else if (t === 'radiogroup' || t === 'dropdown' || t === 'boolean' || t === 'consent') answer = 5 + choices * 0.5;
  else if (t === 'checkbox' || t === 'tagbox') answer = 8 + choices * 0.8;
  else if (t === 'text') answer = NON_FREE_TEXT_INPUTS.has(q.inputType) ? 6 : 15;
  else if (t === 'comment') answer = 45;
  else if (t === 'multipletext') answer = 12 * Math.max(1, listOf(q.items).length);
  else if (t === 'matrix' || t === 'matrixdropdown') answer = 4 + listOf(q.rows).length * 4;
  else if (t === 'rating') answer = 5;
  else if (t === 'ranking') answer = 4 + choices * 3;
  else if (t === 'imagepicker' || t === 'mediapicker') answer = 6 * n;
  else if (t === 'imagerating' || t === 'mediarating' || t === 'imageboolean' || t === 'mediaboolean') answer = 6 * n * Math.max(1, Number(q.imageCount) || 1);
  else if (/slidergroup$/.test(t)) answer = 5 * Math.max(1, listOf(q.dimensions).length) * n;
  else if (t === 'imageannotation') answer = 40 * n;
  else if (t === 'imageranking' || t === 'mediaranking') answer = (4 + 3 * Math.max(2, Number(q.imageCount) || 4)) * n;
  else if (t === 'custom' || t === 'skillquestion') answer = q.trialCount ? 8 * n : 20 + listOf(q.options).length * 3;
  else answer = 15 * n;
  return Math.round(reading + answer);
}

/** Estimated minutes for the whole survey: { low, high, seconds }. */
export function estimateDuration(config) {
  const seconds = flatElements(config?.pages).reduce((sum, { element }) => sum + questionSeconds(element), 0) + 30;
  const low = Math.max(1, Math.round((seconds * 0.8) / 60));
  const high = Math.max(low + 1, Math.ceil((seconds * 1.3) / 60));
  return { seconds, low, high };
}

const TYPE_LABELS = {
  radiogroup: ['Single choice', '单选'],
  dropdown: ['Single choice (drop-down)', '下拉单选'],
  checkbox: ['Multiple choice', '多选'],
  tagbox: ['Multiple choice', '多选'],
  boolean: ['Yes / no', '是 / 否'],
  consent: ['Consent', '知情同意'],
  text: ['Short text', '短文本'],
  comment: ['Open text', '开放文本'],
  multipletext: ['Several text fields', '多个文本框'],
  matrix: ['Rating grid', '矩阵量表'],
  matrixdropdown: ['Grid', '矩阵'],
  rating: ['Rating scale', '评分量表'],
  ranking: ['Ranking', '排序'],
  html: ['Information text (no answer)', '说明文字（无需作答）'],
  expression: ['Information text (no answer)', '说明文字（无需作答）'],
  image: ['Image shown (no answer)', '展示图片（无需作答）'],
  mediadisplay: ['Image shown (no answer)', '展示图片（无需作答）'],
  imagepicker: ['Image choice', '图片选择'],
  mediapicker: ['Image choice', '图片选择'],
  imagerating: ['Image rating', '图片评分'],
  mediarating: ['Image rating', '图片评分'],
  imageboolean: ['Image yes / no', '图片是 / 否'],
  mediaboolean: ['Image yes / no', '图片是 / 否'],
  imagecheckbox: ['Image multiple choice', '图片多选'],
  mediacheckbox: ['Image multiple choice', '图片多选'],
  imageranking: ['Image ranking', '图片排序'],
  mediaranking: ['Image ranking', '图片排序'],
  imagematrix: ['Image rating grid', '图片矩阵评分'],
  mediamatrix: ['Image rating grid', '图片矩阵评分'],
  imageslidergroup: ['Image sliders', '图片滑块'],
  mediaslidergroup: ['Image sliders', '图片滑块'],
  slidergroup: ['Sliders', '滑块'],
  imageannotation: ['Image annotation', '图片标注'],
  imagepointallocation: ['Image point allocation', '图片分配点数'],
  mediapointallocation: ['Image point allocation', '图片分配点数'],
  pointallocation: ['Point allocation', '分配点数'],
  skillquestion: ['Interactive task', '交互任务'],
  custom: ['Task on the survey page', '页面上的任务'],
};

/** How the participant answers, in words (format and options). */
function responseFormat(q, L) {
  const t = String(q.type || '');
  const [en, zh] = TYPE_LABELS[t] || ['Other format', '其他形式'];
  const parts = [L(en, zh)];
  const n = rounds(q);
  const each = n > 1 ? L(`, ${n} rounds`, `，共 ${n} 轮`) : '';
  if (t === 'checkbox' && q.maxSelectedChoices) parts[0] += L(` (up to ${q.maxSelectedChoices})`, `（最多 ${q.maxSelectedChoices} 项）`);
  if (t === 'boolean' || t === 'consent') {
    const yes = textOf(q.labelTrue) || L('Yes', '是');
    const no = textOf(q.labelFalse) || L('No', '否');
    parts.push(`${yes} / ${no}`);
  } else if (['radiogroup', 'dropdown', 'checkbox', 'tagbox', 'ranking'].includes(t)) {
    const line = choicesLine(q.choices);
    if (line) parts.push(line);
    if (q.showOtherItem || q.hasOther) parts.push(L('plus "Other" with text', '另有“其他”可填写'));
  } else if (t === 'matrix' || t === 'matrixdropdown') {
    const rows = listOf(q.rows).map(choiceText).filter(Boolean);
    const cols = choicesLine(q.columns);
    if (rows.length) parts.push(L(`Rows: ${rows.join('; ')}`, `行：${rows.join('；')}`));
    if (cols) parts.push(L(`Scale: ${cols}`, `量表：${cols}`));
  } else if (t === 'rating' || t === 'imagerating' || t === 'mediarating') {
    const min = numberOr(q.rateMin, 1);
    const max = numberOr(q.rateMax, 5);
    const lo = textOf(q.minRateDescription);
    const hi = textOf(q.maxRateDescription);
    parts.push(L(`${min} to ${max}`, `${min} 到 ${max}`) + (lo || hi ? ` (${[lo && `${min} = ${lo}`, hi && `${max} = ${hi}`].filter(Boolean).join(', ')})` : ''));
    if (t !== 'rating') parts.push(L(`${Math.max(1, Number(q.imageCount) || 1)} image(s) at a time${each}`, `每次 ${Math.max(1, Number(q.imageCount) || 1)} 张图${each}`));
  } else if (t === 'imagepicker' || t === 'mediapicker') {
    const k = Math.max(2, Number(q.imageCount) || 2);
    parts.push(L(`picks ${q.multiSelect ? 'one or more' : 'one'} of ${k} images${each}`, `从 ${k} 张图中选${q.multiSelect ? '一张或多张' : '一张'}${each}`));
    if (q.allowTie) parts.push(L('"No preference" allowed', '可选“差不多”'));
  } else if (/slidergroup$/.test(t)) {
    const dims = listOf(q.dimensions).map((d) => textOf(d.label || d.id)).filter(Boolean);
    parts.push(L(`${numberOr(q.scaleMin, 0)} to ${numberOr(q.scaleMax, 100)}`, `${numberOr(q.scaleMin, 0)} 到 ${numberOr(q.scaleMax, 100)}`) + (dims.length ? `: ${dims.join('; ')}` : '') + each);
  } else if (t === 'custom' || t === 'skillquestion') {
    const options = listOf(q.options).map((o) => textOf(o.label || o.id)).filter(Boolean);
    if (options.length) parts.push(L(`Options: ${options.join('; ')}`, `选项：${options.join('；')}`));
    if (n > 1) parts.push(L(`${n} rounds`, `共 ${n} 轮`));
  } else if (isImageTask(q) && n > 1) {
    parts.push(L(`${n} rounds`, `共 ${n} 轮`));
  }
  return parts.join(' · ');
}

const IDENTIFYING = /\b(e-?mail|phone|mobile number|full name|your name|first name|last name|surname|home address|street address|postcode|post code|zip code|student id|wechat)\b|邮箱|电话|手机号|姓名|名字|住址|地址|微信|学号|身份证/i;
const SENSITIVE = /\b(age|gender|sex|income|salary|education|ethnic\w*|race|religio\w*|health|disabilit\w*|sexual|nationality|political)\b|年龄|性别|收入|学历|民族|宗教|健康|残疾|国籍|政治/i;

/** Every question, in order, with its wording and response format. */
export function questionInventory(config, lang = 'en') {
  const L = (en, zh) => (lang === 'zh' ? zh : en);
  const pageTitles = new Map(listOf(config?.pages).map((p, i) => [p?.name, textOf(p?.title) || p?.name || L(`Page ${i + 1}`, `第 ${i + 1} 页`)]));
  const pageIndex = new Map(listOf(config?.pages).map((p, i) => [p?.name, i + 1]));
  return flatElements(config?.pages).map(({ element: q, pageName }, i) => {
    const display = q.type === 'html' || q.type === 'expression';
    const wording = display
      ? stripHtml(textOf(q.html) || textOf(q.title))
      : [textOf(q.title) || q.name, textOf(q.description)].filter(Boolean).join('\n');
    const probe = `${q.name || ''} ${textOf(q.title)}`;
    return {
      no: i + 1,
      name: String(q.name || ''),
      page: pageIndex.get(pageName) || 0,
      pageTitle: pageTitles.get(pageName) || '',
      type: String(q.type || ''),
      wording: wording.length > 900 ? `${wording.slice(0, 900)}…` : wording,
      format: responseFormat(q, L),
      required: Boolean(q.isRequired),
      answered: !DISPLAY_TYPES.has(q.type),
      freeText: isFreeText(q),
      identifying: !DISPLAY_TYPES.has(q.type) && IDENTIFYING.test(probe),
      sensitive: !DISPLAY_TYPES.has(q.type) && SENSITIVE.test(probe),
      seconds: questionSeconds(q),
    };
  });
}

/** Up to six library images, spread over the folders, in a fixed order. */
export function sampleStimuli(pool, max = MAX_SAMPLE_IMAGES) {
  const files = listOf(pool).map((item) => normalizeMediaEntry(item)).filter((e) => e?.url && (!e.type || /image/i.test(e.type)));
  const byFolder = new Map();
  files.forEach((f) => {
    const key = f.folder || '';
    if (!byFolder.has(key)) byFolder.set(key, []);
    byFolder.get(key).push(f);
  });
  const folders = [...byFolder.keys()].sort();
  const out = [];
  for (let i = 0; out.length < max && folders.some((k) => byFolder.get(k)[i]); i += 1) {
    folders.forEach((k) => { if (out.length < max && byFolder.get(k)[i]) out.push(byFolder.get(k)[i]); });
  }
  return out.map((f) => ({ url: f.url, name: f.name, folder: f.folder || '' }));
}

function libraryFolders(pool) {
  const counts = new Map();
  listOf(pool).map((item) => normalizeMediaEntry(item)).filter((e) => e?.url).forEach((e) => {
    counts.set(e.folder || '', (counts.get(e.folder || '') || 0) + 1);
  });
  return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([folder, count]) => ({ folder, count }));
}

/** Short stable id for this version of the pack (same survey → same id). */
function packId(project, config) {
  const text = JSON.stringify([project?.id || '', config?.pages || [], config?.spSite?.id || '', config?.title || '']);
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  return `EP-${hash.toString(36).toUpperCase().padStart(7, '0')}`;
}

/** "item 8" or "items 2, 3". */
const itemsEn = (list) => `item${list.length === 1 ? '' : 's'} ${list.map((q) => q.no).join(', ')}`;

function fmtDate(date, lang) {
  const d = date instanceof Date ? date : new Date(date || Date.now());
  if (Number.isNaN(d.getTime())) return '';
  if (lang === 'zh') return `${d.getUTCFullYear()} 年 ${d.getUTCMonth() + 1} 月 ${d.getUTCDate()} 日`;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

const RECRUITMENT_NAMES = { prolific: 'Prolific', connect: 'CloudResearch Connect' };

// ── The pack ─────────────────────────────────────────────────────────────────

/**
 * Build the document model.
 *
 * @param {object} p
 * @param {object} p.project          { id, name, publishedVersion, preloadedImages, ownResponseSupabase }
 * @param {object} p.config           the survey (draft as the researcher sees it)
 * @param {'en'|'zh'} [p.lang]
 * @param {object} [p.investigator]   { name, institution, email } typed by the researcher
 * @param {string} [p.surveyUrl]      participant link, for reviewers to try the survey
 * @param {Date|string} [p.now]
 * @returns {{ id, lang, title, studyTitle, cover, notice, footer, sections: { id, heading, blocks }[] }}
 *   blocks: { t: 'p'|'list'|'olist'|'table'|'kv'|'images'|'note'|'h3'|'sign', ... }
 */
export function buildEthicsPack({ project = {}, config = {}, lang = 'en', investigator = {}, surveyUrl = '', now = new Date() } = {}) {
  const zh = lang === 'zh';
  const L = (en, zhText) => (zh ? zhText : en);
  const ph = (en, zhText) => placeholder(L(en, zhText));

  const studyTitle = textOf(config.title) || project.name || L('Untitled survey', '未命名问卷');
  const description = stripHtml(textOf(config.description));
  const inv = {
    name: clean(investigator.name) || ph('Name of principal investigator', '研究负责人姓名'),
    institution: clean(investigator.institution) || ph('Institution and department', '单位及院系'),
    email: clean(investigator.email) || ph('Contact email', '联系邮箱'),
  };
  const items = questionInventory(config, lang);
  const answered = items.filter((q) => q.answered);
  const duration = estimateDuration(config);
  const plan = imageDrawPlan(config, project.preloadedImages || []);
  const folders = libraryFolders(project.preloadedImages || []);
  const totalImages = folders.reduce((s, f) => s + f.count, 0);
  const samples = sampleStimuli(project.preloadedImages || []);
  const consent = consentQuestions(config);
  // Completion codes are off unless the researcher turned them on (completionCode.js).
  const codeOn = completionCodeOn(config);
  const recruitment = config.recruitment?.platform ? (RECRUITMENT_NAMES[config.recruitment.platform] || L('an online participant panel', '在线样本平台')) : '';
  const urlParams = listOf(config.captureUrlParams).filter(Boolean);
  const conditions = listOf(config.conditions).map((c) => (typeof c === 'string' ? c : c?.label || c?.id)).filter(Boolean);
  const freeText = answered.filter((q) => q.freeText);
  const identifying = answered.filter((q) => q.identifying);
  const sensitive = answered.filter((q) => q.sensitive);
  // Responses may go to the researcher's own database instead of the platform's.
  const ownDb = Boolean(project.ownResponseSupabase?.enabled);
  const approval = readEthicsApproval(config);
  const id = packId(project, config);
  const dateText = fmtDate(now, lang);
  const version = project.publishedVersion
    ? L(`Published version v${project.publishedVersion} (this pack describes the current draft)`, `已发布 v${project.publishedVersion}（本材料按当前草稿生成）`)
    : L('Draft, not yet published', '草稿，尚未发布');
  const minutes = L(`about ${duration.low}–${duration.high} minutes`, `约 ${duration.low}–${duration.high} 分钟`);
  const qList = (list) => list.map((q) => `${q.no}. ${q.wording.split('\n')[0].slice(0, 90)}`).join(zh ? '；' : '; ');
  const imagesShown = plan.usesImages || items.some((q) => isImageTask(q));
  // What the page asks the platform for (participantServices.js): read from the page itself.
  const pageCode = String(config.spSite?.html || '');
  const usesPosition = /SPSite\s*\.\s*(location|watchLocation)\s*\(/.test(pageCode);
  const usesRoute = /SPSite\s*\.\s*watchLocation\s*\(/.test(pageCode);
  const usesFiles = /SPSite\s*\.\s*saveFile\s*\(/.test(pageCode);
  const savesProgress = studySavesProgress(config);

  const sections = [];

  // 1. Summary
  sections.push({
    id: 'summary',
    heading: L('1. Study summary', '1. 研究概要'),
    blocks: [
      { t: 'kv', rows: [
        [L('Study title', '研究题目'), studyTitle],
        [L('Principal investigator', '研究负责人'), inv.name],
        [L('Institution', '单位'), inv.institution],
        [L('Contact', '联系方式'), inv.email],
        [L('Aim of the study', '研究目的'), description
          ? `${description.slice(0, 700)}${description.length > 700 ? '…' : ''}\n${ph('Check: this is the survey description; restate the research question for the committee', '请核对：此处为问卷说明，请改写为提交给伦理委员会的研究问题')}`
          : ph('State the research question and why it matters', '说明研究问题及其意义')],
        [L('Design', '研究设计'), L(
          `Anonymous online survey${imagesShown ? ' in which participants view images and give their judgements' : ''}, built and run on SP-Survey (${PLATFORM_URL}).`,
          `匿名在线问卷${imagesShown ? '，参与者观看图片并给出判断' : ''}，在 SP-Survey（${PLATFORM_URL}）上制作和发放。`)],
        [L('Questions', '题目数量'), L(`${answered.length} questions to answer${items.length > answered.length ? `, plus ${items.length - answered.length} information screens` : ''} (full list in Section 3)`, `${answered.length} 道作答题${items.length > answered.length ? `，另有 ${items.length - answered.length} 段说明文字` : ''}（完整清单见第 3 节）`)],
        [L('Estimated duration', '预计用时'), L(`${minutes.charAt(0).toUpperCase()}${minutes.slice(1)}. Estimated by fixed rules from the reading length of each question, its answer format and its number of rounds; try the survey to confirm.`, `${minutes}。按固定规则估计：每道题的阅读长度、作答方式和轮数；建议实际试填一遍确认。`)],
        ...(surveyUrl ? [[L('Survey link', '问卷链接'), L(`${surveyUrl}\nReviewers can open it to see the survey as participants do${project.publishedVersion || !project.releaseManaged ? '' : ' (once it is published)'}.`, `${surveyUrl}\n评审可以打开，看到与参与者相同的问卷${project.publishedVersion || !project.releaseManaged ? '' : '（发布后可用）'}。`)]] : []),
        [L('Participants', '参与者'), `${ph('Target number', '计划样本量')}; ${ph('Inclusion criteria, e.g. adults aged 18 or over', '纳入标准，例如年满 18 周岁的成年人')}`],
        [L('Recruitment', '招募方式'), recruitment
          ? L(`Through ${recruitment}; participants follow a link to the survey and are returned to ${recruitment} when they finish. ${ph('Describe the panel, screening and payment', '说明样本库、筛选条件和报酬')}`,
            `通过 ${recruitment} 招募；参与者点链接进入问卷，完成后自动返回 ${recruitment}。${ph('说明样本库、筛选条件和报酬', '说明样本库、筛选条件和报酬')}`)
          : ph('Describe how participants are invited, e.g. mailing list, social media, participant panel', '说明如何邀请参与者，例如邮件列表、社交媒体、样本平台')],
        [L('Compensation', '报酬'), ph('Amount and how it is paid, or "none"', '金额和发放方式，或“无”')],
        ...(conditions.length > 1 ? [[L('Groups', '分组'), L(`Participants are assigned at random to one of ${conditions.length} versions: ${conditions.join(', ')}.`, `参与者被随机分到 ${conditions.length} 个版本之一：${conditions.join('、')}。`)]] : []),
        [L('Survey version', '问卷版本'), version],
      ] },
    ],
  });

  // 2. Procedure
  const steps = [];
  if (consent.length) steps.push(L(`Participants open the link and read the information and consent screen ("${textOf(consent[0].title).slice(0, 160)}"). They continue only if they agree.`, `参与者打开链接，先阅读说明与知情同意页（“${textOf(consent[0].title).slice(0, 160)}”），同意后才能继续。`));
  else steps.push(L(`Participants open the link and read the participant information and consent form (Section 5). ${ph('Add this consent text to the first screen of the survey before data collection', '数据收集前，请把第 5 节的同意书放到问卷第一屏')}`, `参与者打开链接，阅读参与者须知与知情同意书（第 5 节）。${ph('数据收集前，请把第 5 节的同意书放到问卷第一屏', '数据收集前，请把第 5 节的同意书放到问卷第一屏')}`));
  let part = 0;
  listOf(config.pages).forEach((page, i) => {
    const own = items.filter((q) => q.page === i + 1 && !consent.some((c) => c.name === q.name));
    if (!own.length) return;
    part += 1;
    const answers = own.filter((q) => q.answered).length;
    steps.push(L(`Part ${part}${textOf(page.title) ? ` ("${textOf(page.title)}")` : ''}: ${answers ? `${answers} question${answers === 1 ? '' : 's'}` : 'information only'} (${own.length === 1 ? `item ${own[0].no}` : `items ${own[0].no}–${own[own.length - 1].no}`} in Section 3).`, `第 ${part} 部分${textOf(page.title) ? `（“${textOf(page.title)}”）` : ''}：${answers ? `${answers} 道题` : '仅说明文字'}（第 3 节第 ${own.length === 1 ? own[0].no : `${own[0].no}–${own[own.length - 1].no}`} 项）。`));
  });
  plan.questions.forEach((q) => {
    if (q.how === 'manual') steps.push(L(`"${q.title}": shows the images the researcher chose.`, `“${q.title}”：显示研究者选定的图片。`));
    else steps.push(L(`"${q.title}": the platform shows ${q.perRound} image${q.perRound === 1 ? '' : 's'} at a time${q.rounds > 1 ? ` over ${q.rounds} rounds` : ''}, drawn ${q.how === 'set' ? 'as a whole set' : q.how === 'category' ? 'by category' : 'at random'} for each participant.`, `“${q.title}”：平台每次显示 ${q.perRound} 张图${q.rounds > 1 ? `，共 ${q.rounds} 轮` : ''}，每位参与者${q.how === 'set' ? '按整组' : q.how === 'category' ? '按类别' : '随机'}抽取。`));
  });
  plan.page.folders.forEach(({ folder }) => steps.push(L(`Images come from the study's folder "${folder}"; which ones a participant sees, and in what order, is decided by the survey page for each participant.`, `图片来自本研究的“${folder}”文件夹；每位参与者看到哪些、按什么顺序，由问卷页面为每个人决定。`)));
  steps.push(recruitment
    ? L(`When they finish, the answers are submitted and participants are returned to ${recruitment}. Nothing is submitted if a participant closes the page before the end.`, `完成后提交答案，参与者自动返回 ${recruitment}。中途关闭页面不会提交任何内容。`)
    : codeOn
      ? L('When they finish, the answers are submitted and a thank-you screen with a completion code is shown. Nothing is submitted if a participant closes the page before the end.', '完成后提交答案，并显示感谢页和完成码。中途关闭页面不会提交任何内容。')
      : L('When they finish, the answers are submitted and a thank-you screen is shown. Nothing is submitted if a participant closes the page before the end.', '完成后提交答案，并显示感谢页。中途关闭页面不会提交任何内容。'));
  sections.push({ id: 'procedure', heading: L('2. Procedure', '2. 研究流程'), blocks: [{ t: 'olist', items: steps }] });

  // 3. Instrument
  sections.push({
    id: 'instrument',
    heading: L('3. Survey instrument (all questions)', '3. 问卷题目（完整清单）'),
    blocks: [
      { t: 'p', text: L(`All ${items.length} items exactly as participants see them, in order. "Required" items must be answered to continue.`, `以下 ${items.length} 项按出现顺序、与参与者看到的文字一致。“必答”表示不答不能继续。`) },
      { t: 'table', widths: [8, 52, 30, 10], head: [L('No.', '序号'), L('Wording', '题目文字'), L('Response format', '作答方式'), L('Required', '必答')],
        rows: items.map((q) => [String(q.no), q.wording, q.format, q.answered ? (q.required ? L('Yes', '是') : L('No', '否')) : '—']) },
    ],
  });

  // 4. Stimuli
  const stimBlocks = [];
  if (totalImages) {
    stimBlocks.push({ t: 'p', text: L(
      `The study's image library holds ${totalImages} file${totalImages === 1 ? '' : 's'}${folders.length > 1 || folders[0]?.folder ? ` in ${folders.map((f) => `${f.folder || 'the main folder'} (${f.count})`).join(', ')}` : ''}. Sample images:`,
      `本研究的图片库共 ${totalImages} 个文件${folders.length > 1 || folders[0]?.folder ? `：${folders.map((f) => `${f.folder || '根目录'}（${f.count}）`).join('、')}` : ''}。样例如下：`) });
    if (samples.length) stimBlocks.push({ t: 'images', items: samples.map((s) => ({ url: s.url, caption: s.folder ? `${s.folder}/${s.name}` : s.name })) });
  } else if (imagesShown) {
    stimBlocks.push({ t: 'p', text: L('The image library is still empty. Upload the study images before you export this pack again, so that the committee sees samples of what participants will view.', '图片库还是空的。上传研究要用的图片后再导出一次，伦理委员会就能看到参与者将看到的图片样例。') });
  } else {
    stimBlocks.push({ t: 'p', text: L('The survey shows no images.', '本问卷不展示图片。') });
  }
  if (imagesShown || totalImages) {
    stimBlocks.push({ t: 'p', text: `${ph('Source of the images (e.g. street-view service, own photographs), their licence or permission, and whether faces and number plates are blurred', '图片来源（如街景服务、自行拍摄）、授权或许可情况，以及人脸和车牌是否已模糊处理')}` });
    stimBlocks.push({ t: 'p', text: L('The images show ordinary environments of the kind people see in daily life. ', '图片为日常生活中常见的环境。') + ph('Confirm, or describe any content that could upset participants', '请确认，或说明可能令参与者不适的内容') });
  }
  sections.push({ id: 'stimuli', heading: L('4. Stimuli', '4. 刺激材料（图片）'), blocks: stimBlocks });

  // 5. Consent form
  const collected = [
    L('your answers to the questions', '你对各题的回答'),
    ...(imagesShown ? [L('which images you were shown', '你看到了哪些图片')] : []),
    L('how long each screen took', '每屏用时'),
    L('basic device information: browser type and screen size', '基本设备信息：浏览器类型和屏幕尺寸'),
    L('a random code stored in your browser, used only to notice repeated participation', '保存在浏览器里的随机编号，仅用于发现重复作答'),
    ...(recruitment ? [L(`your ${recruitment} ID, used to confirm and pay your participation`, `你的 ${recruitment} 编号，用于确认参与并发放报酬`)] : []),
  ];
  sections.push({
    id: 'consent',
    heading: L('5. Participant information and consent form (draft)', '5. 参与者须知与知情同意书（草稿）'),
    blocks: [
      { t: 'note', text: L('Draft wording for your committee\'s consent template. Adapt it to the template your institution requires; once approved, the approved wording must be what participants see on the first screen.', '供套用到你所在机构同意书模板的草稿。请按机构要求的模板修改；获批后，参与者在第一屏看到的必须是批准的文字。') },
      ...(consent.length ? [{ t: 'p', text: L(`The survey currently opens with this consent question: "${textOf(consent[0].title)}". Make sure it matches the approved wording.`, `问卷目前的同意题是：“${textOf(consent[0].title)}”。请确保它与批准的文字一致。`) }] : []),
      { t: 'h3', text: studyTitle },
      { t: 'p', text: L(`You are invited to take part in a research study conducted by ${inv.name}, ${inv.institution}. Please read this information before you decide.`, `诚邀你参加由${inv.institution}的${inv.name}开展的一项研究。请在决定前阅读以下说明。`) },
      { t: 'h3', text: L('What is the study about?', '研究内容') },
      { t: 'p', text: ph('One or two plain sentences on the purpose of the study', '用一两句通俗的话说明研究目的') },
      { t: 'h3', text: L('What will I do?', '我需要做什么') },
      { t: 'p', text: L(`You will answer ${answered.length} questions online${imagesShown ? ', several of them about images of environments' : ''}. It takes ${minutes}. You can use a computer or a phone.`, `你将在线回答 ${answered.length} 道题${imagesShown ? '，其中一些是关于环境图片的判断' : ''}，用时${minutes}，电脑或手机均可。`) },
      { t: 'h3', text: L('Do I have to take part?', '必须参加吗') },
      { t: 'p', text: L(`No. Taking part is voluntary. You can stop at any time by closing the page; nothing is submitted until you reach the end. After you submit, you can ask for your answers to be deleted by sending ${recruitment ? `your ${recruitment} ID` : codeOn ? 'the completion code shown at the end' : 'the participant ID shown at the end'} to the contact below.`, `不必须。参加完全自愿。你可以随时关闭页面退出，在完成之前不会提交任何内容。提交之后，如需删除你的答卷，可把${recruitment ? `你的 ${recruitment} 编号` : codeOn ? '结束页显示的完成码' : '结束页显示的参与者编号'}发给下面的联系人。`) },
      { t: 'h3', text: L('Are there any risks or benefits?', '有什么风险和好处') },
      { t: 'p', text: `${L('We do not expect any risks beyond those of everyday life. There is no direct benefit to you', '预计不会带来超出日常生活的风险。参加本研究对你没有直接好处')}${L('; ', '；')}${ph('state any payment', '如有报酬请注明')}${L('.', '。')}` },
      { t: 'h3', text: L('What information is collected?', '收集哪些信息') },
      { t: 'list', items: collected },
      { t: 'p', text: identifying.length
        ? L(`Some questions ask for information that could identify you (${itemsEn(identifying)}). ${ph('Explain why it is needed and how it is kept separate', '说明为什么需要、如何与答案分开保存')}`, `部分题目会询问可能识别你身份的信息（第 ${identifying.map((q) => q.no).join('、')} 项）。${ph('说明为什么需要、如何与答案分开保存', '说明为什么需要、如何与答案分开保存')}`)
        : L('We do not ask for your name or contact details.', '我们不会询问你的姓名或联系方式。') },
      { t: 'h3', text: L('How is my information stored?', '信息如何保存') },
      { t: 'p', text: L(`Answers are sent over an encrypted connection and stored ${ownDb ? 'in the research team\'s own database' : `on the SP-Survey platform (${PLATFORM_URL})`}, where only the research team can access them. They are kept for ${ph('retention period, e.g. 5 years after publication', '保存期限，例如论文发表后 5 年')} and then deleted. Results are reported only in summary form${'; anonymised data may be shared in a research data repository'} ${ph('delete if not', '如不共享请删去')}.`, `答案通过加密连接发送，保存在${ownDb ? '研究团队自己的数据库' : ` SP-Survey 平台（${PLATFORM_URL}）`}，只有研究团队可以查看。保存${ph('保存期限，例如论文发表后 5 年', '保存期限，例如论文发表后 5 年')}后删除。研究结果只以汇总形式报告；匿名化数据可能会公开到科研数据仓储${ph('如不共享请删去', '如不共享请删去')}。`) },
      { t: 'h3', text: L('Who can I contact?', '联系方式') },
      { t: 'p', text: L(`Questions about the study: ${inv.name}, ${inv.email}. Questions about your rights as a participant: ${approval?.committee || ph('name and contact of the ethics committee', '伦理委员会名称和联系方式')}${approval?.reference ? `, reference ${approval.reference}` : `, ${ph('approval reference', '批准号')}`}.`, `关于研究本身：${inv.name}，${inv.email}。关于参与者权益：${approval?.committee || ph('伦理委员会名称和联系方式', '伦理委员会名称和联系方式')}${approval?.reference ? `，批准号 ${approval.reference}` : `，${ph('批准号', '批准号')}`}。`) },
      { t: 'h3', text: L('Consent', '同意声明') },
      { t: 'list', items: [
        L('I have read and understood the information above.', '我已阅读并理解以上说明。'),
        L(`I am ${ph('18', '18')} years of age or older.`, `我已年满 ${ph('18', '18')} 周岁。`),
        L('I take part voluntarily and know I can stop at any time.', '我自愿参加，并知道可以随时退出。'),
      ] },
      { t: 'sign', text: L('By clicking "I agree" I consent to take part in this study.', '点击“我同意”即表示同意参加本研究。') },
    ],
  });

  // 6. Data management
  const dataRows = [
    [L('Answers to the questions', '各题答案'), L('Always', '始终'), L('The research data', '研究数据本身')],
    ...(imagesShown ? [[L('Images shown to each participant', '每位参与者看到的图片'), L('Always', '始终'), L('Needed to analyse the judgements', '分析判断结果所需')]] : []),
    [L('Time spent on each screen; start and finish time', '每屏用时；开始和完成时间'), L('Always', '始终'), L('Quality checks (too-fast answers)', '质量检查（作答过快）')],
    [L('Browser type and screen size', '浏览器类型和屏幕尺寸'), L('Always', '始终'), L('Quality checks; how images were displayed', '质量检查；图片显示条件')],
    [L('Random browser code', '浏览器随机编号'), L('Always', '始终'), L('Detect repeated participation; not linked to identity', '发现重复作答；与身份无关')],
    codeOn
      ? [L('Completion code', '完成码'), L('Always', '始终'), L('Identifies one response, e.g. for a deletion request', '用于定位某一份答卷，例如申请删除时')]
      : [L('Participant ID', '参与者编号'), L('Always', '始终'), L('Identifies one response, e.g. for a deletion request', '用于定位某一份答卷，例如申请删除时')],
    ...(recruitment ? [[L(`${recruitment} participant ID`, `${recruitment} 参与者编号`), L('When arriving from the platform', '从该平台进入时'), L('Confirm participation and pay; one submission per ID', '确认参与与发放报酬；每个编号只能提交一次')]] : []),
    ...(urlParams.length ? [[L(`Link parameters: ${urlParams.join(', ')}`, `链接参数：${urlParams.join('、')}`), L('When present in the link', '链接里带有时'), ph('Purpose', '用途')]] : []),
    ...(conditions.length > 1 ? [[L('Assigned group', '所分组别'), L('Always', '始终'), L('Compare the versions', '比较不同版本')]] : []),
    ...(usesPosition ? [[usesRoute ? L('Phone location (GPS), including a route while the page is open', '手机位置（GPS），包括页面打开期间的行进路线') : L('Phone location (GPS) at the moments the page asks for it', '页面需要时的手机位置（GPS）'), L('Only after the participant allows it in the browser', '仅在参与者于浏览器中允许后'), ph('Purpose (e.g. confirm the participant was at the assigned place)', '用途（例如确认参与者到达指定地点）')]] : []),
    ...(usesFiles ? [[L('Photos or files the participant takes and sends', '参与者拍摄并提交的照片或文件'), L('When the participant sends one', '参与者提交时'), ph('Purpose; whether people or number plates may appear, and how they are handled', '用途；照片里是否可能出现人脸或车牌，如何处理')]] : []),
    ...(savesProgress ? [[L('Answers given so far, saved while the participant works (also when they stop before the end)', '作答过程中随时保存的已答内容（中途停止的也会保存）'), L('Always', '始终'), L('Lets the participant continue later on any device; shows the researcher how far each participant got', '参与者可在任何设备上继续；研究者能看到每人进行到哪一步')]] : []),
    [L('Name, email or IP address', '姓名、邮箱或 IP 地址'), L('Not stored with the answers', '不随答卷保存'), identifying.length ? L(`Except where ${itemsEn(identifying)} ask${identifying.length === 1 ? 's' : ''} for it`, `第 ${identifying.map((q) => q.no).join('、')} 项询问的除外`) : '—'],
  ];
  sections.push({
    id: 'data',
    heading: L('6. Data collection, storage and protection', '6. 数据收集、存储与保护'),
    blocks: [
      { t: 'h3', text: L('What is recorded', '记录哪些数据') },
      { t: 'table', widths: [40, 22, 38], head: [L('Item', '项目'), L('Recorded', '何时记录'), L('Why', '用途')], rows: dataRows },
      ...(sensitive.length ? [{ t: 'p', text: L(`Personal characteristics asked: ${itemsEn(sensitive)} (${qList(sensitive)}). ${ph('Justify each one, and offer "prefer not to say" where suitable', '逐项说明必要性，并在合适时提供“不愿回答”选项')}`, `涉及个人特征的题目：第 ${sensitive.map((q) => q.no).join('、')} 项（${qList(sensitive)}）。${ph('逐项说明必要性，并在合适时提供“不愿回答”选项', '逐项说明必要性，并在合适时提供“不愿回答”选项')}`) }] : []),
      ...(freeText.length ? [{ t: 'p', text: L(`Free-text answers (${itemsEn(freeText)}) may contain information that identifies someone; they are checked before any data are shared, and the platform's dataset export can leave them out.`, `开放文本题（第 ${freeText.map((q) => q.no).join('、')} 项）的回答可能包含可识别身份的信息；共享数据前会检查，平台的数据集导出可以去掉这些题。`) }] : []),
      { t: 'h3', text: L('Where it is stored', '存放在哪里') },
      { t: 'list', items: [
        L(`Platform: SP-Survey (${PLATFORM_URL}), version ${PLATFORM_VERSION}, developed by the Urban Analytics Lab, National University of Singapore.`, `平台：SP-Survey（${PLATFORM_URL}），版本 ${PLATFORM_VERSION}，由新加坡国立大学城市分析实验室开发。`),
        ownDb
          ? L('Answers are written from the participant\'s browser directly into the researcher\'s own database; they are not stored on the SP-Survey platform. All traffic is encrypted (HTTPS).', '答卷由参与者浏览器直接写入研究者自己的数据库，不保存在 SP-Survey 平台上。所有传输均加密（HTTPS）。')
          : L('Answers are recorded under the researcher\'s account on the platform. All traffic is encrypted (HTTPS).', '答卷记录在研究者的平台账号下。所有传输均加密（HTTPS）。'),
        L('The data belong to the researcher, who is responsible for exporting, keeping and deleting them. The platform is a collection tool, not a data archive.', '数据归研究者所有，由研究者负责导出、保管和删除。平台只是收集工具，不是数据存档库。'),
        L(`The platform uses the answers only to give the researcher their results: it does not share or sell them, show advertising or use them to train AI models (privacy policy: ${PRIVACY_URL}).`, `平台只用答卷给研究者出结果：不共享、不出售，不投放广告，也不用来训练 AI 模型（隐私政策：${PRIVACY_URL}）。`),
      ] },
      { t: 'h3', text: L('Access, retention and sharing', '访问、保存期限与共享') },
      { t: 'list', items: [
        ...(ownDb ? [
          `${L('Access to the researcher\'s own database: ', '研究者自有数据库的访问权限：')}${ph('who has access', '谁有访问权限')}`,
          L('Responses stay in that database until the researcher deletes them; single responses can be deleted on request.', '答卷保存在该数据库中，直到研究者删除；可应要求删除单份答卷。'),
        ] : [
          L('Responses are visible only to the researcher\'s account and the collaborators they invite. The platform team does not look at them, except to fix a technical problem.', '答卷只有研究者账号及其邀请的合作者可见。平台团队不会查看，排查技术问题时除外。'),
          L('Responses stay on the platform until the researcher deletes them; single responses can be deleted on request.', '答卷会一直保存在平台上，直到研究者删除；可应要求删除单份答卷。'),
        ]),
        `${L('Retention: ', '保存期限：')}${ph('e.g. deleted from the platform after the study ends; anonymised data kept for 5 years after publication', '例如研究结束后从平台删除；匿名化数据在论文发表后保存 5 年')}`,
        L('For sharing, the platform\'s dataset export replaces participant IDs with codes, removes device details and can drop free-text answers and exact times.', '共享时，平台的数据集导出会把参与者编号换成代码、去掉设备信息，并可去掉开放文本和精确时间。'),
        ph('Who else will see the data, and where shared data will be deposited', '还有谁会看到数据；共享数据存放在哪里'),
      ] },
    ],
  });

  // 7. Checklist
  sections.push({
    id: 'checklist',
    heading: L('7. Before you submit', '7. 提交前检查'),
    blocks: [{ t: 'list', items: [
      L(`Fill in every highlighted ${placeholder('placeholder')}, or delete it.`, `把所有高亮的${placeholder('待填内容')}填好或删去。`),
      L('Copy the sections into the form your committee requires; this pack does not replace that form.', '把各节内容填入伦理委员会要求的申请表；本材料不能代替申请表。'),
      L('Attach the consent text and the question list to your application.', '把同意书和题目清单作为附件提交。'),
      L('Do not start data collection before the committee has approved the study.', '伦理委员会批准前，不要开始收集数据。'),
      L('After approval: put the approved consent wording on the first screen, then record the committee and reference number in SP-Survey (Ethics). Every participant page then shows it at the bottom, and the Methods text uses it.', '获批后：把批准的同意书文字放到问卷第一屏，再在 SP-Survey 的“伦理审批”里登记委员会名称和批准号。之后参与者页面底部会显示，Methods 文字也会带上。'),
      L('If you change the survey after approval, check whether the committee needs to approve the change.', '获批后如修改问卷，请确认是否需要报伦理委员会批准。'),
    ] }],
  });

  // Appendix
  sections.push({
    id: 'platform',
    heading: L('Appendix: about the platform', '附录：关于平台'),
    blocks: [
      { t: 'p', text: L(`SP-Survey is an open-source platform for visual perception surveys (${PLATFORM_URL}). It records what participants answer and see, and gives the researcher the results and exports. It does not review, approve or certify research: approval can only come from the researcher's own ethics committee.`, `SP-Survey 是开源的视觉感知问卷平台（${PLATFORM_URL}），记录参与者的回答和看到的内容，并把结果与导出交给研究者。平台不审查、不批准、不认证任何研究：批准只能来自研究者所在机构的伦理委员会。`) },
      { t: 'p', text: `${L('How to cite the software: ', '软件引用：')}${platformCitations().software.apa.replace(/\*/g, '')}` },
    ],
  });

  return {
    id,
    lang,
    version: ETHICS_PACK_VERSION,
    title: L('Ethics Application Pack', '伦理审查申请材料'),
    subtitle: L('Supporting documents for submission to an institutional ethics committee (IRB / REC)', '供提交所在机构伦理委员会（IRB / REC）的申请材料'),
    studyTitle,
    cover: [
      [L('Study', '研究题目'), studyTitle],
      [L('Principal investigator', '研究负责人'), inv.name],
      [L('Institution', '单位'), inv.institution],
      [L('Ethics committee', '伦理委员会'), approval?.committee || ph('Name of your ethics committee', '所在机构伦理委员会名称')],
      ...(approval?.reference ? [[L('Approval reference (recorded by the researcher)', '批准号（研究者登记）'), approval.reference]] : []),
      [L('SP-Survey project', 'SP-Survey 项目'), project.id || ''],
      [L('Survey version', '问卷版本'), version],
      [L('Generated', '生成日期'), dateText],
      [L('Document ID', '文件编号'), id],
    ],
    notice: L(
      `This document was generated by SP-Survey from the survey design, as draft material for the researcher to submit to their own ethics committee. It is not an ethics approval, exemption or certificate. SP-Survey does not review or approve research. Text in highlighted brackets ${placeholder('like this')} must be completed by the researcher.`,
      `本文件由 SP-Survey 根据问卷设计自动生成，是研究者提交给所在机构伦理委员会的草稿材料。它不是伦理批准、豁免或证书。SP-Survey 不审查、也不批准任何研究。高亮的${placeholder('方括号内容')}需由研究者填写。`,
    ),
    footer: L(`${id} · Draft for ethics submission, not an approval`, `${id} · 伦理申请草稿，不代表已获批准`),
    contents: sections.map((s) => s.heading),
    sections,
  };
}

/** File name for the pack, e.g. "ethics-pack_roadside-vegetation_2026-11-29". */
export function ethicsPackFileName(pack, now = new Date()) {
  const slug = String(pack.studyTitle || 'survey').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9㐀-鿿]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'survey';
  const d = now instanceof Date ? now : new Date(now);
  return `ethics-pack_${slug}_${d.toISOString().slice(0, 10)}`;
}
