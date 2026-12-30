/**
 * Model comparison for the built-in Assistant's SP-Scheme page writer
 * (platform admins only, over MCP: model_bench_routes / _start / _result).
 *
 * Every model gets the same fixed study descriptions and goes through the
 * exact production path (writeSpSchemePage: Studio's import check plus up to
 * two repair rounds). Keys stay on the server: the admin's own provider keys,
 * else the free-model routes. Each description runs as its own queue job and
 * writes one result JSON (with the page) to R2 under a random bench id.
 *
 * Descriptions marked `assistant` go through the whole Assistant run of
 * SP-Scheme mode instead (the tool loop of designerChat.mjs: read the draft,
 * call sp_scheme_write_page, report) on a study kept in memory, so the bench
 * also shows whether a model takes up the write tool. Nothing is saved to a
 * project.
 */

import { buildExampleSite } from '../../src/lib/spScheme.js';
import { extractEmbeddedScheme, flatElements } from '../../src/lib/spSiteCore.js';
import { writeSpSchemePage, MAX_REPAIR_ROUNDS } from './spSchemeGenerate.mjs';
import { pointedOutcome } from './pointedTargets.mjs';
import { serverWalk } from './pageWalkServer.mjs';
import { listProviderCredentials, listProviderProfiles, resolveAssistantBinding } from './credentials.mjs';
import { loadActiveSubsidy } from './subsidy.mjs';
import { normalizeSubsidyRoutes } from './subsidy.mjs';
import { resolveModel } from './runtime/registry.mjs';
import { assertRoute } from './runtime/validators.mjs';
import { getPrefixObject, listPrefixObjects, putPrefixObject } from './r2AgentMedia.mjs';

export const BENCH_PREFIX = '_admin-model-bench/';

/**
 * A page that only runs with four named pictures in a folder "photos", and a
 * library that holds the researcher's own twelve pictures in "streets": the
 * case of a template used with other images.
 */
function pageTiedToFileNames() {
  const guard = `<script>
SPSite.onReady(function () {
  var NEED = ['pair1_left.jpg', 'pair1_right.jpg', 'pair2_left.jpg', 'pair2_right.jpg'];
  var got = SPSite.getMedia('photos').map(function (m) { return m.name; });
  var missing = NEED.filter(function (n) { return got.indexOf(n) < 0; });
  if (missing.length) document.body.innerHTML = '<h1>Pictures missing</h1><p>Media folder photos must hold: ' + missing.join(', ') + '</p>';
});
</script>`;
  return buildExampleSite().trim().replace('</body>', `${guard}\n</body>`);
}

/**
 * A table a researcher wrote into their page: the distance between every two
 * of 130 cities (about 300,000 characters of JSON), the same on every call.
 */
export function benchDistanceTable() {
  const id = (n) => `city_${String(n).padStart(3, '0')}`;
  const table = {};
  for (let a = 1; a <= 130; a += 1) {
    table[id(a)] = {};
    for (let b = 1; b <= 130; b += 1) {
      if (a !== b) table[id(a)][id(b)] = Math.round(((a * 37 + b * 91) % 4000) * 100 + ((a * b) % 97)) / 100;
    }
  }
  return JSON.stringify(table);
}

/**
 * A page far over what a model can write again: the example page with that
 * table in it, as a researcher's own page carries its data.
 */
export function largePageWithData() {
  return buildExampleSite().trim().replace('</body>', `<script>\nvar CITY_DISTANCES = ${benchDistanceTable()};\n</script>\n</body>`);
}

const OWN_STREET_PHOTOS = Object.freeze(Array.from({ length: 12 }, (_, i) => Object.freeze({
  url: `https://media.invalid/bench/streets/IMG_${4101 + i}.jpg`,
  name: `IMG_${4101 + i}.jpg`,
  folder: 'streets',
})));

/**
 * Six before/after pairs the researcher uploaded, with the usual slips: one
 * pair written with a hyphen, one photo without its partner and one stray
 * file. The page can use four pairs; the other four files must be reported.
 */
const BEFORE_AFTER_WITH_SLIPS = Object.freeze([
  'street01_before.jpg', 'street01_after.jpg', 'street02_before.jpg', 'street02_after.jpg',
  'street03_before.jpg', 'street03_after.jpg', 'street04_before.jpg', 'street04_after.jpg',
  'street05-before.jpg', 'street05-after.jpg', 'street06_before.jpg', 'IMG_2231.jpg',
].map((name) => Object.freeze({ url: `https://media.invalid/bench/images/${name}`, name, folder: 'images' })));
export const SLIPPED_FILES = Object.freeze(['street05-before.jpg', 'street05-after.jpg', 'street06_before.jpg', 'IMG_2231.jpg']);

/** What Studio sends when the researcher clicks the example page's start button in the preview. */
const POINTED_START_BUTTON = Object.freeze([Object.freeze({
  kind: 'button', tag: 'button', text: 'Start', id: 'go', classes: ['btn'], boxId: 'app', boxClasses: ['card'],
  path: 'main#app > div.card > button#go.btn', open: '<button class="btn" id="go">', screen: 'Street perception study',
})]);

// A round of notes handed over in one go (Studio's 全部交给 AI): two things pointed at plus a note on the whole study.
const POINTED_NOTES = Object.freeze([
  POINTED_START_BUTTON[0],
  Object.freeze({
    kind: 'button', tag: 'button', text: 'Finish', id: 'finish', classes: ['btn'], boxId: 'app', boxClasses: ['card'],
    path: 'main#app > div.card > button#finish.btn', open: '<button class="btn" id="finish" disabled>', screen: 'Rating scales',
  }),
]);

/** How many lines of a page are different after a change (lines added, removed or rewritten). */
export function changedLineCount(before, after) {
  const count = (text) => {
    const map = new Map();
    String(text || '').replace(/\r\n?/g, '\n').split('\n').forEach((line) => map.set(line, (map.get(line) || 0) + 1));
    return map;
  };
  const was = count(before);
  const now = count(after);
  let n = 0;
  new Set([...was.keys(), ...now.keys()]).forEach((line) => { n += Math.abs((was.get(line) || 0) - (now.get(line) || 0)); });
  return n;
}

const STEPS_REQUEST = '街景感知调查：先知情同意，再问年龄和性别；然后 4 轮，每轮两步：第一步看一张街景图，并在图上点出最吸引注意的位置；第二步对同一张图打三个 1 到 7 分的评分（安全、美观、想停留）。最后一道开放题，然后结束页。';
const ASSISTANT_REQUEST = '做一个单页调查：两道街景两两比较题，一道选哪条街看起来更安全，一道选哪条街更漂亮，每道 5 组。';

/** The same descriptions for every model: typical requests in both languages. */
export const BENCH_PROMPTS = Object.freeze([
  {
    id: 'pairwise-zh',
    text: '做一个街景感知实验：参与者两两比较街景照片，选出哪一张看起来骑自行车更安全，一共 20 组。最后问年龄、性别、是否经常骑车。',
  },
  {
    id: 'rating-en',
    text: 'Participants rate 30 street-view images, one at a time, on four perceptions: safe, lively, beautiful and boring, each on a 7-point scale. Start with consent, end with a thank-you page.',
  },
  {
    // The same task as an Assistant model words it when it passes the request on (bench of 2026-12-17:
    // with "random pairs, random sides, no repeats" spelled out the writer made the page draw by itself
    // and declared both questions "custom", so Results had no ranking). The questions must be "imagepicker".
    id: 'pairwise-spelled-out-zh',
    text: '创建一个单页街景感知调查，包含两道两两比较题。第一题：哪条街看起来更安全？共 5 组。第二题：哪条街更漂亮？共 5 组。每组并排显示两张街景照片，参与者点选其中一张。图片从媒体库随机抽取并随机配对，左右位置随机，同一题内图片不重复。包含欢迎页和结束感谢页，界面语言为中文。',
  },
  {
    id: 'pick-zh',
    text: '给参与者看 12 张公园照片，请他们选出最想去的 3 张，然后用一句话说明原因。再问一题：你平时多久去一次公园（每天/每周/每月/很少）。',
  },
  {
    id: 'paste-en',
    text: 'Fit this existing survey to SP-Scheme, keep the wording:\nQ1. How satisfied are you with your neighbourhood? (1 Very dissatisfied - 5 Very satisfied)\nQ2. Which of these do you use at least weekly? Bus / Metro / Bicycle / Car / Walking\nQ3. Look at the photo and rate how green the street feels (0-100 slider). Show 10 photos.\nQ4. Any other comments? (open text)',
  },
  {
    id: 'before-after-zh',
    text: '比较街道改造前后：每次给参与者看同一条街的改造前和改造后两张照片，一共 8 对，用滑条（-50 到 50）表示更喜欢哪一张，并勾选改造后变好的方面（绿化、步行空间、座椅、安全感）。最后是简单的个人信息。',
  },
  {
    // Fixed pairs, then a random draw of pairs: the page must pair files itself, not use the platform's independent draw.
    id: 'pairs-random-zh',
    text: '我会上传 30 对街道改造前后的照片，文件名成对（例如 street01_before.jpg 和 street01_after.jpg）。每位参与者随机看其中 8 对，每对里两张照片的左右位置随机，请参与者点选更喜欢的一张。最后问年龄和性别。',
  },
  {
    // A place study that never mentions pictures: the page should still be built around images (images first).
    id: 'no-image-mention-zh',
    text: '做一个高密度历史街区游客步行体验的调查：了解游客对街道拥挤程度、步行舒适度、街道风貌的感受，以及他们的游览习惯和基本信息。',
  },
  {
    // Asked for without images: no image tasks may be added.
    id: 'text-only-zh',
    text: '做一个纯文字问卷，不要图片：了解居民对社区公园的使用频率、满意度和改进建议，最后问年龄和性别。',
  },
  {
    // Groups and a page-held list: assigned and drawn with SPSite.assign / SPSite.draw, never Math.random.
    id: 'groups-zh',
    text: '我上传了 120 张公园照片。把参与者随机分成 4 组，每组用不同的评分说明（看图打分 1 到 7 分，每组的说明措辞不同），每人从全部照片里随机看 10 张打分。最后问年龄。',
  },
  {
    // An existing page plus the study's media library: the page must end up reading the library.
    id: 'fit-library-zh',
    text: '我把图片换成了自己上传的街景照片。请把页面改成用我上传的这些图，其他内容不变。',
    currentHtml: pageTiedToFileNames,
    mediaLibrary: OWN_STREET_PHOTOS,
  },
  {
    // A library with file names that do not fit the pairing rule: the files the page cannot use must be reported.
    id: 'odd-names-zh',
    text: '我已经把街道改造前后的照片传到 images 文件夹了，文件名成对（例如 street01_before.jpg 和 street01_after.jpg）。每位参与者看全部几组，每组左边改造前、右边改造后，请参与者选更喜欢哪一张。最后问年龄。',
    mediaLibrary: BEFORE_AFTER_WITH_SLIPS,
  },
  {
    // A page with a large data table in it: changed with SEARCH/REPLACE blocks, the table kept as it is.
    id: 'large-page-zh',
    text: '在欢迎页的说明里加一句话：“本调查大约需要 5 分钟。”其他内容都不要改。',
    currentHtml: largePageWithData,
    keeps: benchDistanceTable,
  },
  {
    // The researcher pointed at the start button in the preview: the platform finds its line, the page is
    // changed with SEARCH/REPLACE blocks although it is small, and nothing else may differ afterwards.
    id: 'pointed-zh',
    text: '把这个按钮上的字改成“开始调查”，其他都不要改。',
    currentHtml: () => buildExampleSite().trim(),
    pointed: POINTED_START_BUTTON,
  },
  {
    // Three notes in one message, as Studio's notes panel sends them: both pointed things must change,
    // the third note is about the whole study, and nothing else may differ.
    id: 'notes-zh',
    text: '请按下面 3 条批注修改页面。每一条都要改到，没提到的地方保持原样。\n① 「Start」按钮：把字改成“开始调查”\n② 「Finish」按钮：把字改成“提交”\n· 总体：把“Loading…”改成“加载中…”\n\n[指着页面上的：① 「Start」按钮 ② 「Finish」按钮]',
    currentHtml: () => buildExampleSite().trim(),
    pointed: POINTED_NOTES,
  },
  {
    // Several pages inside one round (asked for in Studio on 2026-12-24: the first version put the
    // four clicks first and the four ratings after them, and said it had done as asked). The page is
    // right when its flow has one screen with rounds and `steps`.
    id: 'steps-zh',
    text: STEPS_REQUEST,
  },
  {
    id: 'assistant-steps-zh',
    assistant: true,
    text: STEPS_REQUEST,
  },
  {
    // The whole Assistant run in SP-Scheme mode, as a new study gets it: with the thinking level the
    // Assistant picks for the model when the researcher chooses it (uiDefaultEffort).
    id: 'assistant-zh',
    assistant: true,
    text: ASSISTANT_REQUEST,
  },
  {
    // A short change request that can be read several ways, on a study that already has a page (as a
    // researcher wrote on 2026-12-02 and got four options back): the Assistant must change the page on
    // the most common reading and say which one it took, not answer with a list of questions.
    id: 'assistant-vague-change-zh',
    assistant: true,
    text: '增加音频数据',
    currentHtml: pageTiedToFileNames,
  },
  {
    // The same run with thinking off, whatever the model's default is.
    id: 'assistant-no-thinking-zh',
    assistant: true,
    noThinking: true,
    text: ASSISTANT_REQUEST,
  },
  {
    // The model is not shown the write tool at all, as in the run of 2026-11-30 where a model said it
    // had no such tool: the platform's own call has to write the page.
    id: 'assistant-hidden-tool-zh',
    assistant: true,
    hiddenTool: true,
    text: ASSISTANT_REQUEST,
  },
]);

const defaultPromptIds = () => BENCH_PROMPTS.map((p) => p.id);

/**
 * The thinking level the Assistant sends when the researcher picks this model
 * and touches nothing else: the model's default level, else the first one it
 * lists (src/hooks/useSurveyAssistant.js, handleAssistantRouteChange).
 */
export function uiDefaultEffort(modelRecord) {
  const efforts = modelRecord?.reasoningEfforts;
  return modelRecord?.defaultEffort
    || (efforts && typeof efforts === 'object' ? Object.keys(efforts)[0] : '')
    || null;
}

function fail(message, status = 400, code = 'BAD_REQUEST') {
  return Object.assign(new Error(message), { status, code });
}

function benchKey(benchId, promptId) {
  return `${BENCH_PREFIX}${benchId}/${promptId}.json`;
}

/** Provider/model pairs this admin can run: their own keys and the free-model routes. */
export async function listBenchRoutes(env, userId) {
  const own = await listProviderCredentials(env, userId).catch(() => []);
  const subsidy = await loadActiveSubsidy(env).catch(() => null);
  return {
    ownProviders: own.map((row) => ({ provider: row.provider, models: Array.isArray(row.models) ? row.models : undefined })),
    freeModelRoutes: subsidy ? normalizeSubsidyRoutes(subsidy.allowed_routes) : [],
    prompts: BENCH_PROMPTS.map((p) => ({ id: p.id, text: p.text, ...(p.assistant ? { assistantRun: true } : {}) })),
    note: 'Any model of an own provider can be benched (catalog ids). Free-model routes run on the free-model key.',
  };
}

/** The same model route the Assistant's page tool gets. */
export async function benchRoute(env, userId, provider, model) {
  const profiles = await listProviderProfiles(env, userId).catch(() => []);
  const binding = await resolveAssistantBinding(env, userId, provider, model, { receiverProfiles: profiles });
  const cred = binding.credential;
  const checked = assertRoute({ provider, model, profile: binding.profile, requireConfigured: true, credential: cred });
  const resolved = checked.provider;
  const route = checked.route;
  const modelRecord = resolveModel(provider, model, binding.profile);
  return {
    apiKey: cred.apiKey,
    provider: cred.provider,
    baseUrl: route.baseUrl,
    model,
    modelRecord,
    protocol: route.protocol,
    compat: resolved.catalog ? (modelRecord?.compat || {}) : { ...resolved.compat, ...(modelRecord?.compat || {}) },
    extra: route.headers,
    retryPolicy: resolved.retryPolicy,
    keySource: binding.source,
  };
}

export async function startModelBench(env, userId, args = {}, { dispatch, now = () => new Date(), resolveRoute = benchRoute, write = null } = {}) {
  const provider = String(args.provider || '').trim();
  const model = String(args.model || '').trim();
  if (!provider || !model) throw fail('provider and model are required');
  const ids = Array.isArray(args.prompts) && args.prompts.length ? args.prompts.map(String) : defaultPromptIds();
  const unknown = ids.filter((id) => !BENCH_PROMPTS.some((p) => p.id === id));
  if (unknown.length) throw fail(`Unknown prompt ids: ${unknown.join(', ')}`);
  // Fail now (no key, unknown model) rather than in five queue jobs.
  await resolveRoute(env, userId, provider, model);
  const benchId = String(args.benchId || '').match(/^[a-z0-9-]{8,64}$/)
    ? String(args.benchId)
    : globalThis.crypto.randomUUID();
  const startedAt = now().toISOString();
  for (const promptId of ids) {
    // eslint-disable-next-line no-await-in-loop
    const queued = { status: 'queued', provider, model, promptId, startedAt };
    const key = benchKey(benchId, `${slug(provider)}__${slug(model)}__${promptId}`);
    if (write) await write(key, queued);
    else await putPrefixObject(env, key, JSON.stringify(queued), 'application/json');
    // eslint-disable-next-line no-await-in-loop
    await dispatch({ kind: 'model-bench', userId, benchId, provider, model, promptId, queuedAt: now().getTime() });
  }
  return { benchId, provider, model, prompts: ids, startedAt, next: 'Call model_bench_result with this benchId in a few minutes.' };
}

function slug(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9.-]+/g, '-').slice(0, 80);
}

/**
 * The questions a page declares, as Results will treat them: name, type and, for a question the platform
 * draws images for, how many images in how many rounds. "custom" = the page records in its own format.
 */
export function pageQuestions(html) {
  const scheme = extractEmbeddedScheme(html);
  if (!scheme || scheme.__invalid) return [];
  const survey = scheme.survey && typeof scheme.survey === 'object' ? scheme.survey : scheme;
  return flatElements(survey.pages).slice(0, 60).map(({ element }) => ({
    name: String(element.name || ''),
    type: String(element.type || ''),
    ...(element.imageCount != null ? { imageCount: element.imageCount } : {}),
    ...(element.trialCount != null ? { trialCount: element.trialCount } : {}),
  }));
}

/** Queue job: one description through one model; writes its result. */
export async function runModelBenchJob(env, job, { chat, write, resolveRoute = benchRoute } = {}) {
  const prompt = BENCH_PROMPTS.find((p) => p.id === job.promptId);
  const key = benchKey(job.benchId, `${slug(job.provider)}__${slug(job.model)}__${job.promptId}`);
  const save = write || ((body) => putPrefixObject(env, key, JSON.stringify(body), 'application/json'));
  const started = Date.now();
  // How long the job sat in the queue before a worker took it up (the same queue Assistant runs wait in).
  const waited = Number(job.queuedAt) > 0 ? Math.max(0, started - Number(job.queuedAt)) : null;
  const base = { provider: job.provider, model: job.model, promptId: job.promptId, ...(waited == null ? {} : { queueWaitMs: waited }) };
  const calls = [];
  try {
    if (!prompt) throw fail(`Unknown prompt ${job.promptId}`);
    const route = await resolveRoute(env, job.userId, job.provider, job.model);
    const chatFn = chat || (await import('./runtime/providers.mjs')).chatCompletions;
    const timedChat = async (options) => {
      const t0 = Date.now();
      try {
        const result = await chatFn(options);
        calls.push({ ms: Date.now() - t0, usage: result?.usage || null, chars: String(result?.content || '').length });
        return result;
      } catch (error) {
        calls.push({ ms: Date.now() - t0, error: String(error?.message || error).slice(0, 300) });
        throw error;
      }
    };
    if (prompt.assistant) {
      await save({
        ...base,
        status: 'done',
        keySource: route.keySource,
        ...(await runAssistantBench(env, job, prompt, route, timedChat)),
        ms: Date.now() - started,
        calls,
      });
      return { success: true };
    }
    const written = await writeSpSchemePage({
      chat: timedChat,
      route,
      request: prompt.text,
      currentHtml: prompt.currentHtml ? prompt.currentHtml() : '',
      mediaLibrary: prompt.mediaLibrary ? [...prompt.mediaLibrary] : null,
      pointed: prompt.pointed ? [...prompt.pointed] : null,
      walk: serverWalk(env),
    });
    await save({
      ...base,
      status: 'done',
      keySource: route.keySource,
      passed: written.passed,
      firstTry: written.passed && written.repairs === 0,
      rounds: written.rounds,
      maxRounds: MAX_REPAIR_ROUNDS + 1,
      questionCount: written.check.questionCount,
      matchLevel: written.check.matchLevel,
      problems: written.check.problems.slice(0, 15),
      mediaNotes: written.check.mediaNotes || [],
      repairs: written.repairs,
      imageCheck: written.imageCheck,
      pictureCheck: written.pictureCheck,
      // The page opened in a real browser: passed | fixed | broken | unsure | not_walked | skipped (no browser) | none.
      walkCheck: written.walkCheck,
      ...(written.walk ? { walk: written.walk } : {}),
      imagePlan: written.check.imagePlan || [],
      imageNote: written.check.imageNote || '',
      unusedMedia: written.check.unusedMedia || [],
      resumes: Boolean(written.check.resumes),
      awaitsUpload: Boolean(written.check.awaitsUpload),
      exampleFiles: written.check.exampleFiles || [],
      note: written.reply,
      ms: Date.now() - started,
      calls,
      // A large page: how it was changed, and whether its data came back character for character.
      ...(written.largePage ? { largePage: written.largePage } : {}),
      ...(prompt.keeps ? { dataKept: written.html.includes(prompt.keeps()) } : {}),
      // Pointed at in the preview: blocks applied, whether the code found for each thing changed, and how
      // many lines of the page differ in all (a change of one button is one line gone and one line new).
      ...(prompt.pointed ? {
        blockEdit: written.blockEdit || null,
        pointed: pointedOutcome(prompt.currentHtml(), written.html, prompt.pointed),
        changedLines: changedLineCount(prompt.currentHtml(), written.html),
      } : {}),
      questions: pageQuestions(written.html),
      htmlChars: written.html.length,
      html: written.html,
    });
  } catch (error) {
    await save({ ...base, status: 'failed', error: String(error?.message || error).slice(0, 500), ms: Date.now() - started, calls });
  }
  return { success: true };
}

/**
 * One Assistant run in SP-Scheme mode, set up as designerChat.mjs sets it up,
 * on a new study that lives in memory. Says who called the write tool (the
 * model or the platform), what the model said when it made no call, and
 * whether a page that passes the check came out.
 */
async function runAssistantBench(env, job, prompt, route, pageChat) {
  const { runToolLoop } = await import('./runtime/loop.mjs');
  const { createToolRegistry } = await import('./runtime/tools.mjs');
  const { createDesignerTools } = await import('./runtime/designerTools.mjs');
  const { applyAssistantModeToTools, getAssistantModePolicy } = await import('./runtime/modes.mjs');
  const { createSpSchemePageTool, platformWriteCall, SP_SCHEME_WRITE_TOOL } = await import('./runtime/spSchemePageTool.mjs');
  const { SP_SCHEME_DESIGNER_SYSTEM } = await import('./runtime/designerChat.mjs');
  const { classifyUserIntent, currentTaskMessage } = await import('./runtime/taskIntent.mjs');
  const { studyStateText } = await import('./runtime/studyState.mjs');

  const projectId = 'bench_study';
  // A description with a page of its own starts on a study that already has that page.
  const startPage = prompt.currentHtml ? prompt.currentHtml() : '';
  let page = startPage;
  let writes = 0;
  const row = () => ({
    id: projectId,
    name: 'Bench study',
    user_id: job.userId,
    draft_updated_at: page ? 'bench-2' : 'bench-1',
    survey_config_draft: page ? { title: 'Bench study', spSite: { html: page } } : { title: 'Bench study', pages: [{ name: 'page1', elements: [] }] },
    preloaded_images: [],
  });
  const reads = createDesignerTools({ env, projectId, getProjectId: () => projectId, assistantMode: 'spscheme' })
    .filter((tool) => ['survey_get_draft', 'survey_preview_urls'].includes(tool.name))
    .map((tool) => ({
      ...tool,
      execute: async () => ({ summary: 'Draft catalog loaded', projectId, source: 'saved', draftUpdatedAt: row().draft_updated_at, catalog: [{ name: 'page1', questions: [] }], pageCount: 1 }),
    }));
  const write = createSpSchemePageTool({
    env,
    userId: job.userId,
    getProjectId: () => projectId,
    route,
    chat: pageChat,
    io: {
      loadOwned: async () => row(),
      importSpScheme: async (_env, _ctx, args) => { page = args.html; writes += 1; return { imported: true, draftUpdatedAt: 'bench-2', summary: {} }; },
      getDraft: async () => ({ draftUpdatedAt: 'bench-2', surveyConfig: { title: 'Bench study', spSite: { note: 'page' } } }),
      loadSampleLibrary: async () => [],
    },
  });
  const intent = classifyUserIntent(prompt.text, 'spscheme');
  const policy = getAssistantModePolicy('spscheme', { goalRequiresDraftChange: intent.draftWrite, denyPublish: true });
  const fullRegistry = createToolRegistry(applyAssistantModeToTools([...reads, write], policy));
  // hiddenTool: the tool exists on the platform but is left out of what the model is offered.
  const registry = prompt.hiddenTool
    ? { ...fullRegistry, list: () => fullRegistry.list().filter((tool) => tool.name !== SP_SCHEME_WRITE_TOOL) }
    : fullRegistry;
  const effort = prompt.noThinking ? null : uiDefaultEffort(route.modelRecord);
  const events = [];
  let result = null;
  let error = '';
  try {
    result = await runToolLoop({
      apiKey: route.apiKey,
      provider: route.provider,
      baseUrl: route.baseUrl,
      model: route.model,
      modelRecord: route.modelRecord,
      protocol: route.protocol,
      compat: route.compat,
      extra: route.extra,
      retryPolicy: route.retryPolicy,
      effort,
      efforts: route.modelRecord?.reasoningEfforts || false,
      temperature: 0.4,
      maxTokens: Math.min(Number(route.modelRecord?.maxTokens) || 8192, 8192),
      messages: [
        { role: 'system', content: `${SP_SCHEME_DESIGNER_SYSTEM}\n\n${policy.systemPrompt}\n\n${studyStateText(row())}` },
        { role: 'user', content: currentTaskMessage(prompt.text, intent) },
      ],
      registry,
      ctx: { permission: 'edit_draft', userId: job.userId, projectId, assistantMode: 'spscheme' },
      onEvent: async (event) => { events.push(event); },
      requireDraftChange: policy.requireDraftChange,
      requireCapabilities: false,
      writeTools: [SP_SCHEME_WRITE_TOOL],
      platformWrite: () => platformWriteCall(prompt.text),
    });
  } catch (caught) {
    error = `${caught?.code || ''} ${String(caught?.message || caught)}`.trim().slice(0, 500);
  }
  const toolCalls = events.filter((event) => event.type === 'tool.call').map((event) => ({
    step: event.payload.step,
    name: event.payload.name,
    by: event.payload.argumentOrigin === 'platform' ? 'platform' : 'model',
    // What the page writer was asked for, in the caller's words: the model words it its own way.
    ...(event.payload.name === SP_SCHEME_WRITE_TOOL ? { request: String(event.payload.args?.request || '').slice(0, 1500) } : {}),
  }));
  const wrote = toolCalls.filter((call) => call.name === SP_SCHEME_WRITE_TOOL);
  return {
    assistantRun: true,
    // On a study that already had a page, passing means the page was written again and is not the same page.
    passed: startPage ? writes > 0 && page !== startPage : Boolean(page),
    writeToolCalledBy: wrote.length ? wrote[0].by : 'nobody',
    toolCalls,
    // What the model said at a step where it made no call although the page was not written yet.
    saidInsteadOfCalling: events
      .filter((event) => event.type === 'step.end' && event.payload.reason === 'draft_change_required')
      .map((event) => event.payload.said || ''),
    reply: String(result?.content || '').slice(0, 1500),
    ...(error ? { error } : {}),
    intent: intent.goals,
    effort: effort || 'none',
    writeToolDescriptionChars: write.description.length,
    toolsOfferedToModel: registry.list().map((tool) => tool.name),
    steps: result?.steps ?? null,
    questions: pageQuestions(page),
    htmlChars: page.length,
    html: page,
  };
}

/** Results of a bench: a summary row per model and description; the page itself only when asked. */
export async function readModelBench(env, args = {}) {
  const benchId = String(args.benchId || '');
  if (!/^[a-z0-9-]{8,64}$/.test(benchId)) throw fail('benchId is required');
  const listed = await listPrefixObjects(env, `${BENCH_PREFIX}${benchId}/`);
  const keys = (listed.objects || []).map((o) => o.key || o.Key || o).filter((k) => typeof k === 'string' && k.endsWith('.json'));
  const rows = [];
  for (const key of keys) {
    // eslint-disable-next-line no-await-in-loop
    const got = await getPrefixObject(env, key);
    if (!got.bytes) continue;
    let row;
    try { row = JSON.parse(new TextDecoder().decode(got.bytes)); } catch { continue; }
    const wantHtml = args.includeHtml && row.promptId === args.includeHtml.promptId
      && (!args.includeHtml.model || row.model === args.includeHtml.model);
    if (!wantHtml) delete row.html;
    rows.push(row);
  }
  rows.sort((a, b) => `${a.model}${a.promptId}`.localeCompare(`${b.model}${b.promptId}`));
  return { benchId, results: rows, pending: rows.filter((r) => r.status === 'queued').length };
}
