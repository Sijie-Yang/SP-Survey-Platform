/**
 * The assistant's run status as the researcher reads it. The run reports plain
 * English lines ("Using survey_get_draft…", "Working on step 3…"); here they
 * become the interface language, and a tool's own name becomes what it does.
 */
import { reviewRoleLabel } from './reviewMode';

// What the assistant is doing, in the researcher's words: a tool's own name says nothing to them.
const TOOL_STATUS_KEYS = {
  sp_scheme_write_page: 'aiSidebarStatusToolWritePage',
  survey_get_draft: 'aiSidebarStatusToolReadDraft',
  survey_capabilities: 'aiSidebarStatusToolReadDraft',
  survey_get_media_dataset: 'aiSidebarStatusToolReadMedia',
  media_list: 'aiSidebarStatusToolReadMedia',
  survey_apply_operations: 'aiSidebarStatusToolEdit',
  survey_apply_main_page: 'aiSidebarStatusToolEdit',
  survey_submit_generated_draft: 'aiSidebarStatusToolEdit',
  survey_validate: 'aiSidebarStatusToolCheck',
  survey_preflight: 'aiSidebarStatusToolCheck',
};

const TOOL_STATUS_NEUTRAL = {
  survey_delete_media: ['Working on the image library…', '正在处理图片库…'],
  survey_restore_version: ['Looking at the versions…', '正在查看历史版本…'],
  survey_copy_study: ['Copying the study…', '正在复制研究…'],
  survey_download_data: ['Getting the data ready…', '正在准备数据…'],
};

export function localizeLoadingStatus(status, t = {}) {
  if (!status) return '';
  const using = String(status).match(/^Using (.+)[.…]$/);
  if (using) {
    if (t[TOOL_STATUS_KEYS[using[1]]]) return t[TOOL_STATUS_KEYS[using[1]]];
    // A tool the researcher knows by what it does is never shown by its internal name.
    const template = t.aiSidebarStatusUsingTool;
    if (template) {
      const zh = /[\u4e00-\u9fff]/.test(template);
      // (Nothing is deleted before the researcher confirms, so the line does not say "deleting".)
      const neutral = TOOL_STATUS_NEUTRAL[using[1]];
      if (neutral) return neutral[zh ? 1 : 0];
      const pair = TOOL_LABELS[using[1]];
      if (pair) return zh ? `正在${pair[1]}…` : `${pair[0]}…`;
    }
    return (template || 'Using {tool}…').replace('{tool}', using[1]);
  }
  const reviewRevising = String(status).match(/^Review round (\d+): revising…$/);
  if (reviewRevising) return (t.aiReviewStatusRevising || status).replace('{round}', reviewRevising[1]);
  const reviewRole = String(status).match(/^Review round (\d+): ([a-z]+)…$/);
  if (reviewRole) {
    return (t.aiReviewStatusRound || status)
      .replace('{round}', reviewRole[1])
      .replace('{role}', reviewRoleLabel(reviewRole[2], t));
  }
  const step = String(status).match(/^Working on step (\d+)[.…]$/);
  if (step) return (t.aiSidebarStatusStep || 'Working on step {step}…').replace('{step}', step[1]);
  const map = {
    'Thinking…': t.aiSidebarStatusThinking,
    'Writing the reply…': t.aiSidebarStatusReplying || status,
    'Thinking...': t.aiSidebarStatusThinking,
    'Queued…': t.aiSidebarStatusQueued,
    'Continuing survey generation…': t.aiSidebarStatusRunning,
    'Looking up the current settings…': t.aiSidebarStatusLookup || status,
    'Preparing the edit…': t.aiSidebarStatusAdjust || status,
    'Designing the survey…': t.aiSidebarStatusGenerate || status,
    'Working on your request…': t.aiSidebarStatusAgent || status,
    'Current mode is read-only…': t.aiSidebarStatusReadOnly || status,
    'Waiting for your approval…': t.aiSidebarStatusApproval,
    'Resuming approved action…': t.aiSidebarStatusResuming || status,
    'Cancelling denied action…': t.aiSidebarStatusDenied || status,
    'Retrying model request…': t.aiSidebarStatusRetrying,
    'Compacting context and continuing…': t.aiSidebarStatusCompacting,
    'Verifying saved draft…': t.aiSidebarStatusVerifying,
  };
  if (/^Repairing configuration/.test(status)) return status;
  return map[status] || status;
}

const zhOf = (language) => !/^en/i.test(String(language || ''));
const count = (n, zh) => Number(n || 0).toLocaleString(zh ? 'zh-CN' : 'en-US');

/** Most of the letters are Chinese (digits, spaces and punctuation aside). */
function mostlyChinese(text) {
  const letters = String(text || '').replace(/[\s\d\p{P}\p{S}]/gu, '');
  if (!letters) return false;
  const chinese = (letters.match(/[\u4e00-\u9fff]/g) || []).length;
  return chinese / letters.length >= 0.5;
}

/**
 * One plain line under the running status: what the AI is doing right now,
 * from the run's latest progress (its thinking, the page writer's round and
 * how much of the page it has written). '' when there is nothing to add.
 * A reply being written is shown in the chat bubble itself, not here.
 */
export function liveProgressLine(live, language = 'zh') {
  if (!live || typeof live !== 'object') return '';
  const zh = zhOf(language);
  const L = (en, cn) => (zh ? cn : en);
  if (live.phase === 'thinking') {
    // The model's own words; the platform's internal tool names are put in plain words.
    const text = String(live.text || '').trim().replace(/\b(?:sp_scheme|survey|media)_[a-z_]+\b/g, (name) => (
      TOOL_LABELS[name]?.[zh ? 1 : 0] || L('a platform tool', '平台工具')
    ));
    // A model may think in another language than the researcher reads: then the status line alone says it is thinking.
    if (zh && text && !mostlyChinese(text)) return '';
    return text ? L(`Thinking: ${text}`, `思考：${text}`) : '';
  }
  if (live.phase === 'calling') {
    // The model is wording what the page writer should do: true for a first version and for a change alike.
    return L(`Working out what to write · ${count(live.chars, zh)} characters`, `正在整理要写的内容 · ${count(live.chars, zh)} 字`);
  }
  if (live.phase === 'writing') {
    const written = Number(live.chars) > 0 ? L(` · ${count(live.chars, zh)} characters written`, ` · 已写 ${count(live.chars, zh)} 字`) : '';
    const problems = Number(live.problems) || 0;
    const what = {
      write: L('Writing the page', '正在写页面'),
      repair: problems
        ? L(`The platform check found ${problems} problem${problems === 1 ? '' : 's'}; fixing ${problems === 1 ? 'it' : 'them'}`, `平台检查发现 ${problems} 处问题，正在修改`)
        : L('Fixing what the check found', '正在按检查结果修改页面'),
      'fit-library': L('Fitting the page to the media library', '正在让页面用上图片库里的文件'),
      resume: L('Making the page continue after a refresh', '正在让页面刷新后能接着做'),
      'image-facts': L('Checking how the page draws images', '正在核对页面怎么抽图'),
      'images-first': L('Making images the main tasks of the study', '正在把问卷改成以看图作答为主'),
      blocks: L('The page is too long to write again in one go; changing only the parts that change', '页面太长，一次写不完，改为只改需要改的地方'),
      continue: L('Writing the rest of the change', '正在接着写没写完的部分'),
      walk: L('Opening the page and going through it like a participant', '正在像参与者一样打开页面走一遍'),
      'walk-repair': L('The walk-through got stuck on one screen; fixing it', '试走时卡在了一屏，正在修改'),
    }[live.why] || L('Writing the page', '正在写页面');
    const round = Number(live.round) > 0 ? L(` (round ${Number(live.round) + 1})`, `（第 ${Number(live.round) + 1} 轮）`) : '';
    return `${what}${round}${written}`;
  }
  return '';
}

const WRITE_TOOLS = new Set(['sp_scheme_write_page', 'survey_apply_operations', 'survey_apply_main_page', 'survey_submit_generated_draft']);
// Writer rounds after the first: the platform has checked the page and something is being put right.
const CHECK_ROUNDS = new Set(['repair', 'fit-library', 'resume', 'image-facts', 'images-first', 'continue', 'walk', 'walk-repair']);

/**
 * Where the first version of a study is, as four stages a researcher can
 * follow while waiting: 0 reading the description, 1 writing the survey,
 * 2 the platform's check (and what it puts right), 3 saving and the reply.
 * Read from the run's status line and its live progress; `before` is the
 * stage shown so far, and the stage never goes back.
 */
export function firstRunStage(status, live, before = 0) {
  const text = String(status || '');
  let stage = 0;
  const using = text.match(/^Using (.+)[.…]$/);
  if (using && WRITE_TOOLS.has(using[1])) stage = 1;
  if (live?.phase === 'writing') stage = CHECK_ROUNDS.has(live.why) ? 2 : 1;
  // The write has ended and the AI thinks or answers again, or the saved draft is being read back.
  if (/^Verifying saved draft/.test(text)) stage = 3;
  if (before >= 1 && !using && /^(Thinking|Writing the reply)/.test(text)) stage = 3;
  return Math.max(stage, Number(before) || 0);
}

// What each tool did, in the researcher's words (the step list under a reply).
const TOOL_LABELS = {
  sp_scheme_write_page: ['Write the participant page', '写参与者页面'],
  survey_get_draft: ['Read the survey', '读取问卷'],
  survey_capabilities: ['Look up the question types', '查看可用题型'],
  survey_preview_urls: ['Get the preview link', '获取预览链接'],
  survey_get_media_dataset: ['Read the media library', '读取图片库'],
  media_list: ['Read the media library', '读取图片库'],
  survey_apply_operations: ['Change the survey', '修改问卷'],
  survey_apply_main_page: ['Change the survey', '修改问卷'],
  survey_submit_generated_draft: ['Save the survey', '保存问卷'],
  survey_validate: ['Check the survey', '检查问卷'],
  survey_preflight: ['Check the survey', '检查问卷'],
  survey_results_summary: ['Read the results', '读取结果'],
  survey_update_project: ['Change the study settings', '修改研究设置'],
  survey_update_settings: ['Change the study settings', '修改研究设置'],
  survey_publish: ['Publish the study', '发布问卷'],
  survey_set_completion_code: ['Set the completion code', '设置完成码'],
  survey_generate_question_analysis: ['Generate the analysis of a question', '为一道题生成分析'],
  survey_add_analysis_panel: ['Add an analysis panel', '添加分析面板'],
  survey_remove_analysis: ['Remove a saved analysis', '删除已保存的分析'],
  survey_set_recruitment: ['Set the recruitment platform', '设置招募平台'],
  survey_set_short_link: ['Set the short link', '设置短链接'],
  survey_organize_media: ['Tidy the image library', '整理图片库'],
  survey_delete_media: ['Delete files from the image library', '删除图片库里的文件'],
  survey_restore_version: ['Go back to an earlier version', '恢复以前的版本'],
  survey_copy_study: ['Copy this study', '复制这个研究'],
  survey_download_data: ['Download the data', '下载数据'],
};

export function toolLabel(tool, language = 'zh') {
  const zh = zhOf(language);
  if (tool?.verification) return zh ? '核对保存结果' : 'Check what was saved';
  const pair = TOOL_LABELS[tool?.name];
  return pair ? pair[zh ? 1 : 0] : String(tool?.name || '');
}

/** A tool's one-line result in the researcher's language: the platform's own English lines are translated. */
// survey_update_settings lists what it changed, joined with "; " (worker-lib/agent/studyActions.mjs).
const SETTING_PARTS = [
  [/^Name set to "(.*)"$/i, '名称改为“$1”'],
  [/^Description changed$/i, '说明已修改'],
  [/^Description cleared$/i, '说明已清空'],
  [/^Response limit set to (\d+)$/i, '答卷上限设为 $1'],
  [/^Response limit removed$/i, '已取消答卷上限'],
];

export function toolSummaryText(summary, language = 'zh') {
  const text = String(summary || '').trim();
  if (!text) return text;
  if (zhOf(language)) {
    const parts = text.split('; ');
    if (parts.every((part) => SETTING_PARTS.some(([pattern]) => pattern.test(part)))) {
      return parts.map((part) => {
        const [pattern, out] = SETTING_PARTS.find(([p]) => p.test(part));
        return part.replace(pattern, out);
      }).join('；');
    }
  }
  // English: the two lines that read as instructions to a model, in the researcher's words.
  if (!zhOf(language)) {
    if (/^Write arguments were not valid JSON\./i.test(text)) return 'What the AI wrote in this step was incomplete, so nothing was saved';
    if (/^Write arguments were truncated\./i.test(text)) return 'What the AI wrote in this step was cut off, so nothing was saved';
    return text;
  }
  const rules = [
    [/^Draft catalog loaded$/i, '读到了问卷'],
    [/^Draft ".*" loaded$/i, '读到了问卷'],
    [/^Draft loaded$/i, '读到了问卷'],
    [/^Question (.+) loaded$/i, '看了题目 $1'],
    [/^Page (.+) loaded$/i, '看了页面 $1'],
    [/^Saved draft verified$/i, '已核对：保存的就是这一版'],
    [/^Save submitted; verification did not complete$/i, '已保存，但没能核对'],
    [/^Saved draft does not match the intended result$/i, '保存的内容和预期不一致'],
    [/^Changed the page and saved it$/i, '改好页面并保存了'],
    [/^Wrote the page and saved it$/i, '写好页面并保存了'],
    [/^Nothing changed: the page writer returned the page exactly as it was$/i, '页面没有变化'],
    // survey_set_completion_code (worker-lib/agent/completionCodeSetting.mjs).
    [/^Completion code set to (\S+)$/i, '完成码已设为 $1'],
    [/^Fixed completion code removed$/i, '已取消固定完成码'],
    [/^Fixed completion code removed; random codes stay on$/i, '已取消固定完成码，仍然每人一个随机码'],
    [/^Completion codes turned off$/i, '已关闭完成码'],
    [/^Random completion codes turned on$/i, '已开启完成码，每人一个随机码'],
    [/^Completion codes were already off$/i, '完成码本来就是关闭的'],
    [/^Random completion codes were already on$/i, '本来就是每人一个随机完成码'],
    [/^The completion code already was (\S+)$/i, '完成码本来就是 $1'],
    [/^The study had no fixed completion code$/i, '本来就没有固定完成码'],
    // survey_publish / survey_update_settings (worker-lib/agent/studyActions.mjs).
    [/^Published as version (\d+)$/i, '已发布（第 $1 版）'],
    [/^Not published: the change before it was not saved$/i, '没有发布：前面的修改没有保存成功'],
    [/^Not published: there is no survey yet$/i, '没有发布：还没有问卷'],
    [/^Not published: an image folder the page reads is missing$/i, '没有发布：页面要用的图片文件夹还没有'],
    [/^Not published: no images uploaded yet$/i, '没有发布：还没有上传图片'],
    [/^The settings already were as asked$/i, '设置本来就是这样，没有改动'],
    // survey_generate_question_analysis / survey_add_analysis_panel (worker-lib/agent/resultsAnalysisTools.mjs).
    [/^Analysis of (.+) saved$/i, '$1 的分析已保存到结果页'],
    [/^(.+): an analysis already exists$/i, '$1 已经有分析，没有改动'],
    [/^(.+): the platform analyses this question by itself$/i, '$1 这类题平台自己会分析，不需要生成'],
    [/^(.+): no answers yet$/i, '$1 还没有作答，没有可分析的'],
    [/^(.+): could not be analysed here$/i, '$1 需要在结果页上生成分析'],
    [/^Analysis panel saved \((\d+) questions?\)$/i, '分析面板已保存到结果页（$1 道题）'],
    [/^A panel of these questions already exists$/i, '这几道题已经有一个面板，没有再加'],
    [/^(\d+) panels are already saved$/i, '已经存了 $1 个面板，满了'],
    [/^No responses yet$/i, '还没有答卷'],
    [/^The picked questions have no answers yet$/i, '选的题还没有作答'],
    [/^The panel could not be made$/i, '面板没有生成'],
    [/^Analysis panels are not offered for a page imported as it is$/i, '原样导入的页面没有分析面板'],
    // survey_remove_analysis.
    [/^Saved analyses listed$/i, '看过了结果页上已保存的分析'],
    [/^Analysis of (.+) removed$/i, '$1 的分析已从结果页删除'],
    [/^(.+): no saved analysis$/i, '$1 没有已保存的分析，没有改动'],
    [/^Analysis panel removed \((\d+) questions?\)$/i, '分析面板已从结果页删除（$1 道题）'],
    [/^No saved panel of these questions$/i, '没有找到这几道题的面板，没有改动'],
    [/^More than one panel of these questions$/i, '这几道题有不止一个面板，没有改动'],
    // survey_set_recruitment / survey_set_short_link (worker-lib/agent/recruitmentActions.mjs).
    [/^Recruitment setting read$/i, '看过了现在的招募设置'],
    [/^No recruitment platform was set$/i, '本来就没有设置招募平台'],
    [/^Recruitment platform switched off$/i, '已关闭招募平台'],
    [/^The recruitment setting already was as asked$/i, '招募设置本来就是这样，没有改动'],
    [/^Recruitment set to another panel, still missing the participant ID parameter$/i, '招募平台已设为其他平台，还缺参与者 ID 的参数名'],
    [/^Recruitment set to another panel$/i, '招募平台已设为其他平台'],
    [/^Recruitment set to (.+), still missing the completion code$/i, '招募平台已设为 $1，还缺完成码'],
    [/^Recruitment set to (.+), still missing the return link$/i, '招募平台已设为 $1，还缺完成后跳转链接'],
    [/^Recruitment set to (.+)$/i, '招募平台已设为 $1'],
    [/^Short link read$/i, '看过了现在的链接'],
    [/^The study had no short link$/i, '本来就没有短链接'],
    [/^Short link (\/s\/\S+) removed$/i, '短链接 $1 已删除'],
    [/^The short link already was (\S+)$/i, '短链接本来就是 $1'],
    [/^Not changed: the study already has the short link (\/s\/\S+)$/i, '没有改动：已经有短链接 $1'],
    [/^Not saved: (\/s\/\S+) is used by another study$/i, '没有保存：$1 已被别的研究占用'],
    [/^Not saved: only the owner of the study can set its short link$/i, '没有保存：只有研究的所有者能设置短链接'],
    [/^Not saved: short links are not switched on for this site$/i, '没有保存：这个站点还没有开通短链接'],
    [/^Short link changed to (\/s\/\S+)$/i, '短链接已改为 $1'],
    [/^Short link set: (\/s\/\S+)$/i, '短链接已设置：$1'],
    // survey_organize_media (worker-lib/agent/mediaOrganize.mjs).
    [/^Image library read$/i, '看过了图片库'],
    [/^Folder "(.+)" added$/i, '已新建文件夹 $1'],
    [/^Folder "(.+)" already exists$/i, '文件夹 $1 本来就有'],
    [/^Folder "(.+)" removed$/i, '已删除空文件夹 $1'],
    [/^There is no folder "(.+)"$/i, '没有叫 $1 的文件夹'],
    [/^Not removed: folder "(.+)" still holds (\d+) files?$/i, '没有删除：文件夹 $1 里还有 $2 个文件'],
    [/^Moved (\d+) files? to folder "(.+)"$/i, '已把 $1 个文件移到文件夹 $2'],
    [/^Moved (\d+) files? out of folders$/i, '已把 $1 个文件移出文件夹'],
    [/^Nothing moved: no file matches$/i, '没有移动：没有符合的文件'],
    [/^Nothing moved: not in the library: ([^;]+?) and (\d+) more$/i, '没有移动：图片库里没有 $1 等文件'],
    [/^Nothing moved: not in the library: ([^;]+)$/i, '没有移动：图片库里没有 $1'],
    [/^Nothing moved: .+$/i, '没有移动：有文件名对不上'],
    [/^Nothing to move: .+$/i, '文件本来就在那里，没有改动'],
    // survey_delete_media (worker-lib/agent/mediaDelete.mjs).
    [/^Deleted (\d+) files? from the image library$/i, '已从图片库删除 $1 个文件'],
    [/^Nothing deleted: no file matches$/i, '没有删除：没有符合的文件'],
    [/^Nothing deleted: the researcher has not confirmed$/i, '没有删除：还没有确认'],
    [/^Nothing deleted: the library changed after the researcher confirmed$/i, '没有删除：确认之后图片库变了'],
    [/^Nothing deleted: not in the library: ([^;]+?) and (\d+) more$/i, '没有删除：图片库里没有 $1 等文件'],
    [/^Nothing deleted: not in the library: ([^;]+)$/i, '没有删除：图片库里没有 $1'],
    [/^Nothing deleted: .+$/i, '没有删除：有文件名对不上'],
    // survey_restore_version (worker-lib/agent/versionRestore.mjs).
    [/^Restored version (\d+); it is published as version (\d+)$/i, '已恢复第 $1 版，现在是第 $2 版'],
    [/^(\d+) published version\(s\)$/i, '共 $1 个已发布的版本'],
    [/^Nothing published yet$/i, '还没有发布过'],
    [/^Nothing restored: nothing was published yet$/i, '没有恢复：还没有发布过'],
    [/^Nothing restored: there is no version (\d+)$/i, '没有恢复：没有第 $1 版'],
    [/^Nothing restored: version (\d+) is too old to restore$/i, '没有恢复：第 $1 版太旧'],
    [/^Nothing restored: version (\d+) is what participants get now$/i, '没有恢复：参与者现在用的就是第 $1 版'],
    [/^Nothing restored: the researcher has not confirmed$/i, '没有恢复：还没有确认'],
    [/^Nothing restored: the study changed (?:after the confirm|just now)$/i, '没有恢复：确认之后研究又改过'],
    // survey_download_data (worker-lib/agent/dataDownload.mjs).
    [/^The data download is ready: (\d+) response\(s\)$/i, '数据可以下载了：$1 份回答'],
    [/^The data download is ready$/i, '数据可以下载了'],
    [/^Nothing to download yet: no responses$/i, '还没有可下载的数据：还没有回答'],
    // survey_copy_study (worker-lib/agent/studyCopy.mjs).
    [/^Copied the study as "(.+)" \(without the images\)$/i, '已复制为新研究「$1」（不带图片）'],
    [/^Copied the study as "(.+)"$/i, '已复制为新研究「$1」'],
    [/^No copy made: only the owner can copy this study$/i, '没有复制：只有研究的所有者可以复制'],
    [/^No copy made: (\d+) image files are more than one copy can carry$/i, '没有复制：图片有 $1 个，一次带不了这么多'],
    [/^No copy made: the image files could not all be copied$/i, '没有复制：图片没能全部复制'],
    // Classic mode's own steps (seen raw in the step list on production, 2026-12-18).
    [/^Loaded (\w+) capabilities$/i, '看过了'],
    [/^Already loaded (\w+) contract for this schema version$/i, '之前看过了'],
    [/^Candidate is valid$/i, '检查通过'],
    [/^Candidate has errors$/i, '检查出问题，正在改'],
    [/^Current draft is valid$/i, '保存的问卷检查通过'],
    [/^Current draft has errors$/i, '保存的问卷有问题'],
    [/^Applied (\d+) operation\(s\) and saved$/i, '已保存（$1 处改动）'],
    [/^Write arguments were not valid JSON\..*$/i, '这一步写出的内容不完整，没有保存'],
    [/^Write arguments were truncated\..*$/i, '这一步写出的内容太长被截断，没有保存'],
  ];
  for (const [pattern, out] of rules) if (pattern.test(text)) return text.replace(pattern, out);
  return text;
}

/** What the AI has said, plus the answer it is writing right now (shown as the words come). */
export function replyWithLive(msg, running) {
  const said = String(msg?.content || '');
  const live = msg?.metadata?.live;
  const coming = running && live?.phase === 'replying' ? String(live.text || '') : '';
  if (!coming || said.endsWith(coming)) return said;
  return said ? `${said}\n\n${coming}` : coming;
}
