import React, { useEffect, useRef, useState } from 'react';
import { Alert, AlertTitle, Box, Button, CircularProgress, IconButton, Tooltip, Typography } from '@mui/material';
import { AutoAwesome, CheckCircleOutline, InfoOutlined } from '@mui/icons-material';
import { walkStudyPage } from '../../lib/spSiteWalk';
import { askWalkStep } from '../../lib/agentApi';
import { useL } from './studioUi';

// One walk per page and library, kept for the session (a walk takes a few seconds).
const walked = new Map();
// Walks that are under way now, by the same key.
const walking = new Set();
/** Tests reset the kept results. */
export function forgetWalks() { walked.clear(); walking.clear(); }

/** One page on one media library: a walk's result holds for exactly this. */
function walkKey(project, config) {
  const site = config?.spSite;
  const poolCount = Array.isArray(project?.preloadedImages) ? project.preloadedImages.length : 0;
  return site?.html ? `${project?.id}:${site.id || site.html.length}:${poolCount}` : '';
}

/**
 * What the walk-through says about this page right now, for a step that should
 * not go ahead silently (publishing): 'running' while the walk is under way,
 * 'stuck' when it could not reach the end, 'ok' when it did, 'none' when there
 * is nothing to say (no page, not walked in this visit, a walk the platform
 * could not judge). 'long' when it was still pressing at its limit: the study
 * may simply be long, or the page goes round somewhere. 'unmet' when it reached
 * the end, some declared questions were never recorded on the way and the page
 * showed a sign of trouble (walkSkippedPart, or a screen it went past threw a
 * script error: walkThrewOnSkipped).
 * 'unsure' when it could not get past a screen and nothing shows the page is wrong.
 * @returns {'running'|'stuck'|'unsure'|'long'|'unmet'|'ok'|'none'}
 */
export function walkVerdict(project, config) {
  const key = walkKey(project, config);
  if (!key) return 'none';
  if (walking.has(key)) return 'running';
  const found = walked.get(key);
  if (!found?.ran) return 'none';
  if (found.finished) return walkSkippedPart(found) || walkThrewOnSkipped(found).length ? 'unmet' : 'ok';
  // screened: both passes were screened out, which says nothing about the main part.
  if (found.stuck?.kind === 'screened') return 'none';
  // slow: still going forward when time ran out. Nothing to say about the page.
  if (found.stuck?.kind === 'slow') return 'none';
  // long: still pressing at the limit. Not proof of a dead end, but the end was not seen.
  if (found.stuck?.kind === 'long') return 'long';
  // unsure: the walk found no way past a screen, which a screen it cannot work gives too.
  return UNSURE_KINDS.has(found.stuck?.kind) ? 'unsure' : 'stuck';
}

/**
 * What the walk-through found on the page as it is now, for the AI: when the
 * researcher says the page is stuck, the AI first knows whether the platform
 * could walk it to the end (and where it stopped if not). null when this page
 * has not been walked in this visit.
 */
export function walkFactsFor(project, config, message = '') {
  const key = walkKey(project, config);
  if (!key) return null;
  const verdict = walkVerdict(project, config);
  if (verdict === 'none' || verdict === 'running') return verdict === 'running' ? { verdict } : null;
  const found = walked.get(key) || {};
  const stuck = found.stuck || {};
  // The message being sent is the walk's own request to check this result (in either language).
  const sent = String(message || '').trim();
  const asksToCheck = Boolean(sent) && walkRequestKind(found) === 'check'
    && [(en) => en, (en, zh) => zh].some((L) => walkFixRequest(found, L).trim() === sent);
  return {
    // To the AI an unsure stop is a stop that is not certain (see `certain` below).
    verdict: verdict === 'unsure' ? 'stuck' : verdict,
    // The AI may answer that the page is right and change nothing: the server then does not insist on a change.
    ...(asksToCheck ? { asked: 'check' } : {}),
    steps: Number(found.steps) || 0,
    ...(found.finished ? {} : {
      stoppedAt: String(stuck.screen || '').slice(0, 120),
      button: String(stuck.button || '').slice(0, 60),
      kind: String(stuck.kind || ''),
      // false: the walk only could not go on (halt, refused), which a screen it cannot operate also gives.
      certain: DEAD_KINDS.has(stuck.kind) || stuck.kind === 'few_files',
    }),
    recordCounts: walkRecordCounts(found).slice(0, 12),
    neverRecorded: walkMissedQuestions(found).slice(0, 12),
    // Screens the walk went past without working them: it knows nothing about these.
    ...(walkSkippedScreens(found).length ? { skippedScreens: walkSkippedScreens(found).slice(0, 12).map((item) => String(item.title || item.id || '').slice(0, 80)) } : {}),
  };
}

/** The name in a refusal "Unknown question "x"": the page records under a name no question declares. */
export function undeclaredAnswerName(stuck) {
  const hit = /Unknown question "([^"]+)"/.exec(String(stuck?.error || ''));
  return hit ? hit[1] : '';
}

// What the page itself proved wrong, on a way a participant can take too: a script error, a value its
// own question refuses, a submit the platform refuses, answers stored twice or over one another. Shown
// in red, and the AI is asked to fix it.
// What only says that the walk found no way forward proves nothing about the page: a screen the helper
// cannot work looks the same (a zoom button taken for a choice, a map to mark, a recording). Those are
// UNSURE_KINDS below: one quiet line naming the screen, and the AI is asked only when the researcher says so.
// (Until 2026-12-24 "stays" and "loop" were dead ends too. Each false one sent the AI to repair a page that
// worked, and it once "repaired" one by making every forward button clickable for participants.)
// early_end: on another path the page ends the survey with required questions unanswered (the page said so itself).
// repeats: the page can be finished, but with every round it stores all earlier rounds again (seen in what it sent).
// overwrites: the page can be finished, but a question that holds one answer is answered again on screen after screen.
// unshown: the page can be finished, but it records answers for an image question whose pictures it never read
//   (several scales under one picture, each declared with a draw of its own): stored with pictures nobody saw.
// unrecorded: the page reaches its submit and it is refused every time: required questions it never records.
// screen_broken: a screen of the page's contents does not open.
// blank: the page can be finished, but on the way it showed a picture with no file address (an empty frame).
// deadbox: the page can be finished, but clicking a choice's box does not tick it (only its words do).
// goes_back: a button of the page sends participants back to a screen they finished, they answer it again over
//   their earlier answers, and the page goes round without reaching the end.
const DEAD_KINDS = new Set(['mismatch', 'broken', 'early_end', 'repeats', 'overwrites', 'unshown', 'blank', 'deadbox', 'unrecorded', 'screen_broken', 'goes_back']);
// halt: nothing more to press. stays: a screen of the contents was answered, pressed on, and the page stays.
// loop: the page records and comes back to the same screen. refused: what the page recorded was refused in a
// way a half-done screen also gives (a ranking with items left). long: out of steps or time.
const UNSURE_KINDS = new Set(['halt', 'stays', 'loop', 'refused', 'long']);

// What the page is asked to add when it gives no contents (SPSite.screens / SPSite.showing).
export function contentsRequest(L) {
  return L(
    'Give the page its contents: right after SPSite.onReady call SPSite.screens([{ id, title }, …], show) with every screen a participant can meet, in order (the rounds of one task are one entry, the end screen too), where show(id) draws that screen with the answers so far and never waits for or records an answer; and every time a screen is drawn, by show or by the page\'s own buttons, call SPSite.showing(id) first. The preview then lists the screens and opens any of them. Change nothing else.',
    '请给页面加上目录：在 SPSite.onReady 之后马上调用 SPSite.screens([{ id, title }, …], show)，按顺序列出参与者会看到的每一屏（同一个任务的多轮算一屏，结束屏也要列），show(id) 用已有的答案画出那一屏，不等待作答、也不记录答案；每次画出任何一屏（不论是 show 还是页面自己的按钮），先调用 SPSite.showing(id)。这样预览就能列出各屏、跳到任意一屏。其他内容不要改。',
  );
}
const whereIn = (stuck, L) => (stuck.position && stuck.total ? L(` (screen ${stuck.position} of ${stuck.total} in the contents)`, `（目录第 ${stuck.position} 屏 / 共 ${stuck.total} 屏）`) : '');

/**
 * What a refused value says to do, by the kind of refusal. The declaration is
 * put right, not the page: the researcher has seen the page's controls, and an
 * AI told only "use rateMin / rateMax" once replaced a 0–100 slider by buttons.
 */
export function mismatchAdvice(error, L) {
  const text = String(error || '');
  if (/Expected an object \{ dimensionId|must be a number from|Unknown dimension/.test(text)) {
    return L(
      'the question is declared as several ratings on one screen (one number per dimension) and the page records something else: if the page records one number, declare a "rating" with the page\'s rateMin and rateMax',
      '题目声明成了“一屏多个维度各打一个分”，页面记录的不是这样：如果页面只记录一个数字，就声明成 "rating"，rateMin 和 rateMax 用页面上的范围',
    );
  }
  if (/Expected a number from|Expected a number [≥≤]/.test(text)) {
    return L('the page records a number outside the declared range: give the question the page\'s range (rateMin / rateMax, or min / max)', '页面记录的数字超出了声明的范围：把题目的范围改成和页面一样（rateMin / rateMax，或 min / max）');
  }
  if (/Expected true or false/.test(text)) {
    return L('the question is declared as yes/no and the page records a text value: declare a "radiogroup" whose choices are the values the page records', '题目声明成了“是/否”，页面记录的是文字：改成 "radiogroup"，choices 写页面实际记录的那几个值');
  }
  if (/Unknown row|Row \S+ must be one of|Expected an object \{ row/.test(text)) {
    return L(
      'the question is a table (one answer per row) and the page records row or column names the declaration does not have: give each entry of rows and columns the value the page records (for example "r1"), and keep its wording in text',
      '这道题是表格题（每行一个答案），页面记录的行名或列名和声明的不一样：把 rows 和 columns 里每一项的 value 写成页面实际记录的名字（比如 "r1"），文字写在 text 里',
    );
  }
  if (/Unknown choice|Expected an object \{ choice/.test(text)) {
    return L('the page records points under names that are not among the declared choices: give each choice the value the page records', '页面记录分数时用的选项名不在声明的选项里：把 choices 里每一项的 value 写成页面实际记录的名字');
  }
  if (/Expected an array of choice values/.test(text)) {
    return L('the question expects a list of chosen values and the page records a single value: for one choice declare a "radiogroup"; for a ranking or several choices the page must record an array', '这道题要的是一组选项值，页面只记录了一个值：只选一个的题声明成 "radiogroup"；排序题或多选题，页面要记录成数组');
  }
  if (/Expected one of|Every item must be one of/.test(text)) {
    return L('the page records a value that is not among the declared choices: list every value the page records in choices', '页面记录的值不在声明的选项里：把页面会记录的每个值都写进 choices');
  }
  if (/Expected a number/.test(text)) {
    return L('the question expects a number and the page records something else: declare the type the page really records ("text", "radiogroup", or "custom" for an object)', '题目要的是数字，页面记录的不是：按页面实际记录的内容声明题型（"text"、"radiogroup"，对象用 "custom"）');
  }
  if (/repeats \d+ times/.test(text)) {
    return L('the question repeats and the page does not say which round: pass { trial: i } with each answer, or { key } for a page that draws its own files', '这道题会重复多轮，页面没有说是第几轮：每次记录带上 { trial: i }；页面自己取图的，带上 { key }');
  }
  return L('declare the question as the type the page really records', '按页面实际记录的内容声明题型');
}

/**
 * A page that passes rounds its question does not have (`stuck.rounds` of the walk): what happens to
 * participants and what the AI is to change. More rounds than declared, or rounds counted from 1.
 * Here the page is put right, not the declaration: the declared number is what the researcher asked for.
 * @returns {{ what: string, ask: string }|null}
 */
export function roundsFault(stuck, L) {
  const r = stuck?.rounds;
  if (!r || !r.name || !(r.declared > 1)) return null;
  const last = r.declared - 1;
  const effect = stuck.kind === 'early_end' ? 'submit' : stuck.silent ? 'lost' : 'stuck';
  if (r.fromOne) {
    const then = {
      stuck: L(' The platform refuses the last round, so participants are stuck there.', '最后一轮平台不收，参与者会卡在那里。'),
      lost: L(' The platform refuses the last round, so its answer is not saved.', '最后一轮平台不收，那一轮的回答存不下来。'),
      submit: L(' The platform refuses the last round and the first is never filled, so participants cannot submit.', '最后一轮平台不收，第一轮的位置一直空着，参与者交不了卷。'),
    }[effect];
    return {
      what: L(`"${r.name}" is declared with ${r.declared} rounds, and the page counts them 1 to ${r.declared} where the platform counts 0 to ${last}.`, `「${r.name}」声明了 ${r.declared} 轮，页面把轮次从 1 数到 ${r.declared}，平台是从 0 数到 ${last}。`) + then,
      ask: L(
        `Change the page, not the declaration: count the rounds of "${r.name}" from 0, so that the first round passes { trial: 0 } and the last { trial: ${last} }.`,
        `请改页面，不要改声明："${r.name}" 的轮次从 0 开始数，第一轮传 { trial: 0 }，最后一轮传 { trial: ${last} }。`,
      ),
    };
  }
  const then = {
    stuck: L(` The platform takes ${r.declared} rounds only, so participants are stuck at round ${r.declared + 1}.`, `平台只收 ${r.declared} 轮，参与者会卡在第 ${r.declared + 1} 轮。`),
    lost: L(` The platform takes ${r.declared} rounds only: the answers from round ${r.declared + 1} on are not saved.`, `平台只收 ${r.declared} 轮，第 ${r.declared + 1} 轮起的回答存不下来。`),
    submit: L(` The platform takes rounds 0 to ${last} only, so one round stays empty and participants cannot submit.`, `平台只收第 0 到 ${last} 轮，有一轮一直空着，参与者交不了卷。`),
  }[effect];
  return {
    what: L(`"${r.name}" is declared with ${r.declared} rounds, and the page played on to round ${r.played}.`, `「${r.name}」声明了 ${r.declared} 轮，页面却播放到了第 ${r.played} 轮。`) + then,
    ask: L(
      `Change the page, not the declaration: "${r.name}" must play exactly ${r.declared} rounds. Take that number from the question (SPSite.getQuestion("${r.name}").trialCount), not from how many files or pairs the media library holds. Only if the researcher asked for more rounds, set trialCount to that number instead.`,
      `请改页面，不要改声明："${r.name}" 必须正好播放 ${r.declared} 轮，轮数从题目读（SPSite.getQuestion("${r.name}").trialCount），不要按素材库里有多少文件或多少对来定。只有研究者明确要过更多轮，才把 trialCount 改成那个数。`,
    ),
  };
}

/** "name (reason): what to do" for every question whose recorded value was refused. */
function mismatchList(stuck, L, { othersOnly = false } = {}) {
  const first = { name: /^([^\s:]+)( trial \d+)?:/.exec(String(stuck?.error || ''))?.[1] || '', error: String(stuck?.error || '') };
  return [...(othersOnly ? [] : [first]), ...(stuck?.others || [])].map((m, i) => `${i + 1}. ${m.name ? `${m.name}: ` : ''}${m.error.replace(/^[^\s:]+( trial \d+)?: /, '')}${L('. To do: ', '。改法：')}${mismatchAdvice(m.error, L)}`).join('\n');
}

/** "streets 10, parks 6": what each folder holds now. */
const folderCounts = (stuck, L) => (stuck?.folders || []).map((f) => `${f.folder || L('library', '图片库')} ${f.count}`).join(L(', ', '、'));

// How long after the page is shown the walk starts (it was 1.2 s: longer than most walks take).
const WALK_START_MS = 400;
const AUTO_FIX_WINDOW_MS = 10 * 60 * 1000;
const AUTO_FIX_MAX = 2;

function autoFixCount(projectId) {
  try { return Number(window.sessionStorage.getItem(`sp_walk_autofix:${projectId}`)) || 0; } catch { return AUTO_FIX_MAX; }
}
function countAutoFix(projectId) {
  try { window.sessionStorage.setItem(`sp_walk_autofix:${projectId}`, String(autoFixCount(projectId) + 1)); } catch { /* no storage: no automatic request */ }
}

// What the AI was last asked to fix and on which page: the same dead end on a later page means that fix did not work.
const stuckMark = (found) => (found?.stuck ? `${found.stuck.kind}|${found.stuck.screen || ''}|${found.stuck.button || ''}` : '');
function noteAsked(projectId, key, found) {
  try { window.sessionStorage.setItem(`sp_walk_asked:${projectId}`, JSON.stringify({ key, mark: stuckMark(found), position: Number(found?.stuck?.position) || 0 })); } catch { /* no storage: nothing to compare with later */ }
}
/**
 * The AI was asked to fix a dead end, the page has changed since, and the walk now stops EARLIER in
 * the contents than it did: the change broke a screen that worked. Seen on production (2026-12-23):
 * a fix for screen 7 was saved on a page that was stuck at screen 2 again, and nobody was told.
 * @returns {{ from: number, to: number } | null} the screen it reached before and where it stops now
 */
export function wentBackwards(projectId, key, found) {
  let before = null;
  try { before = JSON.parse(window.sessionStorage.getItem(`sp_walk_asked:${projectId}`) || 'null'); } catch { before = null; }
  const from = Number(before?.position) || 0;
  const to = Number(found?.stuck?.position) || 0;
  if (!from || !to || before.key === key || !found?.ran || found.finished || to >= from) return null;
  return { from, to };
}
/** Added to the request when the page went backwards, so the AI repairs that screen and leaves the rest. */
export const backwardsNote = (back, L) => (back ? L(
  ` Before the last change the walk-through got past this screen (it reached screen ${back.from} of the contents), so the last change broke it. Repair this screen only; do not change the screens that work.`,
  `上一次修改之前，试走是能走过这一屏的（当时走到了目录第 ${back.from} 屏），所以是上一次修改把它弄坏了。只修这一屏，不要改动其他已经能走通的屏。`,
) : '');
/** The AI was asked to fix this very dead end, the page has changed since, and the walk stops at the same place. */
export function notFixedYet(projectId, key, found) {
  let before = null;
  try { before = JSON.parse(window.sessionStorage.getItem(`sp_walk_asked:${projectId}`) || 'null'); } catch { before = null; }
  return Boolean(before?.mark && before.key !== key && found?.ran && !found.finished && before.mark === stuckMark(found));
}

/**
 * Screens the walk could not work (a drag, a drawing, a press-and-hold) and went past to check the rest:
 * [{ id, title, position }]. The walk says nothing about these screens; the researcher tries them by hand.
 * Decided 2026-12-25: this is a pass with one plain line, never a warning.
 */
export const walkSkippedScreens = (result) => (result?.finished && Array.isArray(result.skippedScreens) ? result.skippedScreens : []);

/** The walk reached the end and none of the study's images was ever on screen. (Not said after skipped screens: the images may be on those.) */
export const walkSawNoImage = (result) => Boolean(result?.finished && result.imagesGiven > 0 && result.imagesSeen === 0 && !walkSkippedScreens(result).length);

/**
 * Declared questions no walk ever recorded, on a page the walk could finish. A walk that reaches the
 * end says nothing about a part it never met: the page may skip it for everyone, or only some
 * choices lead there. Named so that the researcher looks, never counted as a dead end.
 */
/** Questions the page asks in a loop of its own, with how many records the walk that passed stored for each. */
export const walkRecordCounts = (result) => (result?.finished && result.recordCounts && typeof result.recordCounts === 'object'
  ? Object.entries(result.recordCounts).filter(([, n]) => Number(n) > 0).map(([name, n]) => ({ name, count: Number(n) }))
  : []);

export const walkMissedQuestions = (result) => (result?.finished && Array.isArray(result.neverRecorded) ? result.neverRecorded : []);

/**
 * Questions no walk recorded, together with a sign that the page went wrong on the way: it threw a
 * script error, or none of the study's images was ever on screen. Without such a sign the questions
 * are most likely shown only after certain choices (one of eight conditions, a follow-up), which is
 * said in a quiet line and asks nothing.
 */
/**
 * Screens the walk went past although the page threw a script error while that screen was on show, with
 * questions never recorded: the page went wrong there, so a participant is likely stuck on it too (seen
 * 2026-12-28: a pick-three screen looked choices up by file name, every tap threw, the walk went past it
 * and the study read as passed). A warning with the error and a button, never an automatic AI request.
 * @returns {Array<{id, title, position, error}>}
 */
export const walkThrewOnSkipped = (result) => (walkMissedQuestions(result).length
  ? walkSkippedScreens(result).filter((item) => item && item.error)
  : []);

export const walkSkippedPart = (result) => walkMissedQuestions(result).length > 0 && !walkSkippedScreens(result).length
  && ((result.scriptErrors || []).length > 0 || Boolean(result.imagesGiven > 0 && result.imagesSeen === 0));

/**
 * What the walk's message asks of the AI: 'fix' for something certain, 'check' when the walk cannot be
 * sure (it could not get past a screen, ran out of time, or never met some questions): then the message
 * ends with "if it works, tell me so and change nothing", and the AI must be free to do just that.
 * Seen on production (2026-12-17): the AI read the page, answered correctly that the screen was fine,
 * and the platform, taking the message for a request to change the page, made it write the page again.
 * @returns {'check'|'fix'}
 */
export function walkRequestKind(result) {
  if (walkMissedQuestions(result).length || walkSawNoImage(result)) return 'check';
  const stuck = result?.stuck || {};
  if (undeclaredAnswerName(stuck)) return 'fix';
  return UNSURE_KINDS.has(stuck.kind) ? 'check' : 'fix';
}

/** What the walk found, as the message the researcher sends to the AI (their language). */
export function walkFixRequest(result, L) {
  const text = walkFixText(result, L);
  // A page without contents: whatever else is asked, it gets them too (the next walk can then say where it is).
  return result?.noContents ? `${text} ${L('Also: ', '另外：')}${contentsRequest(L)}` : text;
}

function walkFixText(result, L) {
  if (walkMissedQuestions(result).length) {
    const names = walkMissedQuestions(result).join(L(', ', '、'));
    const thrown = (result.scriptErrors || []).length
      ? L(` While it ran, the page threw script errors: ${result.scriptErrors.join(' | ')}.`, `页面运行时还报了脚本错误：${result.scriptErrors.join(' | ')}。`)
      : (result.imagesGiven > 0 && result.imagesSeen === 0 ? L(' None of the study\'s images was on screen on the way either.', '一路上也没有任何一张研究图片出现在屏幕上。') : '');
    return L(
      `The platform walked through the page to the end several times, with different choices, and these declared questions were never recorded on any of the walks: ${names}.${thrown} Please check whether the page skips the part these questions belong to (a part that is never shown, or rounds that throw an error and are passed over). If it does, fix it so that every participant who should answer them gets there and each answer is recorded with SPSite.answer. If they are only shown after certain choices, tell me which, and change nothing.`,
      `平台用几组不同的选项把页面各走到了提交，但这几道声明了的题在每一次试走中都没有被记录：${names}。${thrown}请检查页面有没有跳过这些题所在的部分（比如某一部分没有显示，或某几轮出错后被跳了过去）。如果是，请修好：让应该回答的参与者都能走到那里，每个答案都用 SPSite.answer 记录。如果它们本来就只在某些选择下才出现，请告诉我是哪些选择，不要改动。`,
    );
  }
  if (walkSawNoImage(result)) {
    return L(
      'The platform walked through the page to the end, and none of the images it handed to the page was ever on screen. Please check how the page shows its images: images the platform draws are in question.media (or question.trials[i].media), images the page draws itself come from SPSite.getMedia(folder); show them with their url. If the page is not meant to show images, tell me so and change nothing.',
      '平台自动把页面走到了提交，但平台交给页面的图片一张也没有出现在屏幕上。请检查页面是怎么显示图片的：平台抽的图在 question.media（或 question.trials[i].media）里，页面自己取的图来自 SPSite.getMedia(folder)，要用它们的 url 显示。如果这个页面本来就不显示图片，请告诉我，不要改动。',
    );
  }
  const stuck = result?.stuck || {};
  const screen = stuck.screen ? L(`the screen "${stuck.screen}"`, `「${stuck.screen}」这一屏`) : L('one screen', '某一屏');
  const button = stuck.button ? L(` after pressing "${stuck.button}"`, `，按“${stuck.button}”之后`) : L('', '');
  const rounds = roundsFault(stuck, L);
  if (rounds) {
    const also = (stuck.others || []).length
      ? L(`\nThe walk also found these questions, whose declaration does not accept what the page records. Put these right in the sp-scheme block and leave the page's controls as they are:\n${mismatchList(stuck, L, { othersOnly: true })}\n`, `\n试走还发现下面这些题的声明不接受页面记录的值。这些请在 sp-scheme 里把声明改对，页面上的控件保持原样：\n${mismatchList(stuck, L, { othersOnly: true })}\n`)
      : ' ';
    return L(`The platform walked through the page as a participant. ${rounds.what} ${rounds.ask}${also}Change nothing else.`, `平台以参与者的身份把页面走了一遍。${rounds.what}${rounds.ask}${also.trim() ? also : ''}其他内容不要改。`);
  }
  if (stuck.kind === 'early_end') {
    const missing = (stuck.missing || []).join(L(', ', '、'));
    if (stuck.recovered) {
      return L(
        `The platform walked through the page several times, with different choices. On one path the page skips required questions (${missing}) and then calls SPSite.complete(); the platform refuses, and the participant has to go back and answer what that path was meant to skip. A question that only some participants are shown must be declared without isRequired (the page itself can still insist on it for those who see it). Change nothing else.`,
        `平台用几组不同的选项把页面各走了一遍。其中一条路上，页面跳过了必答题（${missing}），然后调用 SPSite.complete()；平台会拒绝，参与者只能回头把本该跳过的题补答完才能交卷。只有一部分参与者会看到的题，请声明成非必答（去掉 isRequired；页面自己仍可以要求看到它的人作答）。其他内容不要改。`,
      );
    }
    if (stuck.silent) {
      return L(
        `The platform walked through the page several times, with different choices. On one path the page stops at ${screen} with nothing left to press and never calls SPSite.complete(), so what that participant answered is never submitted. If this path ends the survey early on purpose (the participant does not qualify, or declines), call SPSite.complete({ screenedOut: true }) before showing that screen: the platform then keeps the response and marks it as screened out. Change nothing else.`,
        `平台用几组不同的选项把页面各走了一遍。其中一条路上，页面停在${screen}，没有可以按的东西，也一直没有调用 SPSite.complete()，这位参与者答过的内容不会交上来。如果这条路是有意提前结束（参与者不符合条件，或不同意参加），请在显示这一屏之前调用 SPSite.complete({ screenedOut: true })：平台会收下这份回答并标记为“被筛掉”。其他内容不要改。`,
      );
    }
    // The page did send these answers, the platform refused them, and the page went on all the same
    // (seen on production, 2026-12-18: the request below this one told the AI to drop isRequired, which
    // would have hidden that the ratings were never stored).
    const refused = (stuck.refused || []).filter((item) => item?.name);
    if (refused.length) {
      const names = refused.map((item) => item.name).join(L(', ', '、'));
      const reason = refused[0].message || '';
      return L(
        `The platform walked through the page. The page recorded ${names} on the way, but the platform refused those answers${reason ? ` ("${reason}")` : ''}, the page went on to the next screen all the same, and at ${screen} SPSite.complete() is refused because these required questions have no answer: that participant can never submit. Please make the page record them in a way the platform accepts (with several sliders on one screen, record each slider inside its own input or change event, or record all of them together when the participant presses the button after moving every slider), and when SPSite.answer resolves with ok false, show its error and keep the participant on that screen. Do not take isRequired away. Change nothing else.`,
        `平台自动把页面走了一遍。页面在途中记录了 ${names}，但平台拒绝了这些答案${reason ? `（“${reason}”）` : ''}，页面却照样进入了下一屏；到${screen}时 SPSite.complete() 被拒绝，因为这些必答题没有答案，这位参与者永远交不了卷。请让页面用平台接受的方式记录它们（一屏有多个滑块时，在每个滑块自己的 input 或 change 事件里记录它，或者等参与者把每个滑块都拖过、按下按钮时一起记录），并且当 SPSite.answer 返回 ok 为 false 时，显示它的 error，把参与者留在这一屏。不要去掉 isRequired。其他内容不要改。`,
      );
    }
    // Recorded on the way, but empty: the page went past the question with nothing chosen. Seen on
    // production (2026-12-17): its options were never on screen, and "declare it without isRequired"
    // made the AI hide the question's fault instead of showing the options.
    const empty = (stuck.missing || []).filter((name) => (stuck.answered || []).includes(name));
    if (empty.length) {
      const names = empty.join(L(', ', '、'));
      return L(
        `The platform walked through the page several times, with different choices. On one path the page reaches ${screen} and ends the survey (SPSite.complete()), but ${names} holds only an empty answer: the page recorded it on the way with nothing chosen or filled in, and it is a required question, so the platform refuses and that participant can never submit. Most often the page does not show this question's options (they are in question.choices) or lets the participant go on without answering. Please show its options and keep the participant on that screen until it is answered. Take isRequired away only when leaving it empty is meant to be allowed. Change nothing else.`,
        `平台用几组不同的选项把页面各走了一遍。其中一条路上，页面走到${screen}并结束问卷（SPSite.complete()），但 ${names} 只存下了空答案：页面在途中记录了它，却什么都没选、没填，而它是必答题，平台会拒绝，这位参与者永远交不了卷。最常见的原因是页面没有把这道题的选项显示出来（选项在 question.choices 里），或者没作答也能进入下一屏。请把选项显示出来，并且答完才能进入下一屏。只有本来就允许留空时，才把它改成非必答（去掉 isRequired）。其他内容不要改。`,
      );
    }
    return L(
      `The platform walked through the page several times, with different choices. On one path the page ends the survey (SPSite.complete()) at ${screen} while required questions have no answer (${missing}), so the platform refuses and that participant can never submit. If this path ends the survey early on purpose (the participant does not qualify, or declines), call SPSite.complete({ screenedOut: true }) there: the platform then accepts the response and marks it as screened out. If a missing question is one that only some participants are shown, declare it without isRequired. Change nothing else.`,
      `平台用几组不同的选项把页面各走了一遍。其中一条路上，页面在${screen}就结束问卷（SPSite.complete()），但必答题还没有答（${missing}），平台会拒绝，这位参与者永远交不了卷。如果这条路是有意提前结束（参与者不符合条件，或不同意参加），请在那里调用 SPSite.complete({ screenedOut: true })：平台会收下这份回答并标记为“被筛掉”。如果没答的题只有一部分参与者会看到，请把它声明成非必答（去掉 isRequired）。其他内容不要改。`,
    );
  }
  if (stuck.kind === 'screen_broken') {
    const list = (stuck.broken || []).slice(0, 6).map((b) => `"${b.title}" (${b.error})`).join(L('; ', '；'));
    return L(
      `The platform opened every screen of the page's contents (SPSite.screens) once. These do not open: ${list}. show(id) must draw that screen without an error, and the page must then call SPSite.showing(id) with that same id. Change nothing else.`,
      `平台按页面目录（SPSite.screens）把每一屏打开了一遍。这几屏打不开：${list}。show(id) 必须能无错误地画出那一屏，画完后页面要用同一个 id 调用 SPSite.showing(id)。其他内容不要改。`,
    );
  }
  if (stuck.kind === 'goes_back') {
    const names = (stuck.questions || []).join(L(', ', '、'));
    return L(
      `The platform walked through the page as a participant. The button on the screen "${stuck.from}" goes back to "${stuck.to}", which the participant has already finished: they answer it again (${names}), each answer replaces the one given before, and after it the page comes back to the same place, so it never reaches the end and nothing is submitted. Make every button go forward: the next screen in the list should be the one that really comes next (with flow, put the screens in the order participants meet them and use flow.next(); if one task is split by breaks, make each part its own entry with its own rounds, or keep the round count and go on with flow.next()). Never send a participant back to a task they finished. Change nothing else.`,
      `平台以参与者身份把页面走了一遍。「${stuck.from}」这一屏的按钮把参与者送回了已经做完的「${stuck.to}」：他们要再答一遍（${names}），新答案把之前的盖掉，做完后页面又回到同一个地方，永远走不到最后，也交不了卷。请让每个按钮都往前走：列表里的下一屏应当就是真正接下来的那一屏（用 flow 时，按参与者遇到的顺序排列各屏，并用 flow.next()；一个任务中间要插休息时，把每一段写成单独的一项、各有自己的轮数，或者保留轮数、直接用 flow.next() 往下走）。不要把参与者送回已经做完的任务。其他内容不要改。`,
    );
  }
  if (stuck.kind === 'unrecorded') {
    const missing = (stuck.missing || []).join(L(', ', '、'));
    return L(
      `The platform walked through the page to its submit at ${screen}, and SPSite.complete() was refused every time because these required questions were never recorded on the way: ${missing}. A participant who leaves them as they are (for example keeps the language or choice the page starts with) can never submit. Please make the page record them on the way, also when the participant keeps what is already selected on screen (record the value they go on with). Where nothing is selected yet, never fill in a value for the participant: keep them on that screen until they answer (a short message is enough). Declare one without isRequired only if it may really stay empty. Change nothing else.`,
      `平台把页面一路走到了${screen}的提交，但 SPSite.complete() 每次都被拒绝，因为这几道必答题一路上从来没有被记录：${missing}。参与者如果不去动它们（比如保持页面一开始的语言或选项），就永远交不了卷。请让页面在途中把它们记录下来，参与者保持屏幕上已经选中的值直接往下走时也要记录（记下他们继续时的那个值）。屏幕上还什么都没选的题，绝不能替参与者填一个值：在他们作答之前留在这一屏（给一句提示即可）。只有真的允许留空时，才把它改成非必答（去掉 isRequired）。其他内容不要改。`,
    );
  }
  if (stuck.kind === 'repeats') {
    const names = (stuck.questions || []).join(L(', ', '、'));
    return L(
      `The platform walked through the page to the end and looked at what it records. For ${names}, every SPSite.answer call sends the whole list of rounds so far, so round 1 is stored again with round 2, 3 and so on, and every count of this question comes out too high. Send only the current round with each call (its own choice, rating and time, with its key and the files shown); what is the same for all rounds (a group, a condition) may stay in each record or go into a question of its own. Change nothing else.`,
      `平台把页面走到了提交，并检查了它记录的内容。${names} 这道题每次调用 SPSite.answer 都把到目前为止的所有轮次一起发了过来，第 1 轮会跟着第 2、3……轮被重复存下，这道题的所有统计都会偏大。请改成每次只发当前这一轮（这一轮自己的选择、评分、用时，带上它的 key 和显示的文件）；各轮都一样的内容（分组、条件）可以留在每条记录里，或者单独记成一道题。其他内容不要改。`,
    );
  }
  if (stuck.kind === 'overwrites') {
    const names = (stuck.questions || []).join(L(', ', '、'));
    return L(
      `The platform walked through the page to the end and looked at what it records. ${names}: the page records this on several screens in a row with a plain SPSite.answer(name, value), and the question is declared to hold one answer, so each screen replaces the answer of the screen before and only the last one is saved. Record one entry per screen: pass { key: <the file or step this screen is about>, shown: [<the file on screen>] } with each call (or declare trialCount and pass { trial: i }). Change nothing else.`,
      `平台把页面走到了提交，并检查了它记录的内容。${names}：页面连着好几屏都用 SPSite.answer(名字, 值) 记录这道题，而这道题声明的是只存一个答案，所以每一屏都把上一屏的答案盖掉，最后只存下最后一屏的。请改成每一屏记一条：每次调用带上 { key: 这一屏对应的文件或步骤, shown: [这一屏显示的文件] }（或者声明 trialCount，并带上 { trial: i }）。其他内容不要改。`,
    );
  }
  if (stuck.kind === 'unshown') {
    const names = (stuck.questions || []).join(L(', ', '、'));
    return L(
      `The platform walked through the page to the end and looked at what it records. ${names}: declared as image questions (imageCount), so the platform draws pictures of their own for them, but the page never reads those pictures (SPSite.getQuestion(name).trials[i].media): it records their answers under another question's picture. Each answer would be stored with a picture the participant never saw. If these questions are about the picture already on screen, keep imageCount on only one question of that screen and declare the others without it: "type": "rating" (or the plain type that fits) with the same trialCount, in the same page of the scheme, still recorded with { trial: i }; Results then shows them per picture. If each is meant to have its own picture, show that question's own picture when it is asked. Change nothing else.`,
      `平台把页面走到了提交，并检查了它记录的内容。${names}：这几道题声明成了图片题（带 imageCount），平台会给它们各自另抽一组图片，但页面从来没有读取这些图片（SPSite.getQuestion(名字).trials[i].media），而是在另一道题的图片下面记录它们的答案。这样每个答案都会和一张参与者根本没看到的图片存在一起。如果这几道题问的就是屏幕上已有的那张图：这一屏只留一道题带 imageCount，其余的去掉它，声明成 "type": "rating"（或合适的普通题型），trialCount 相同，放在方案的同一页里，记录时仍带 { trial: i }；结果页会按图片给出它们的统计。如果每道题本来就该有自己的图片，就在问这道题时显示它自己的图片。其他内容不要改。`,
    );
  }
  if (stuck.kind === 'blank') {
    const seen = (stuck.pictures || []).join(' | ');
    return L(
      `The platform walked through the page to the end as a participant. On the way the page put a picture on screen with no file address, so the participant sees an empty frame there and answers without seeing it: ${seen}. The page looked a file up and found nothing: usually an earlier answer is stored under one field name and read back under another, or a file is looked up by a name the library does not have. Make that screen read the same field it stored, show the picture, and when a file really cannot be found show its name as text instead of an empty picture. Change nothing else.`,
      `平台以参与者身份把页面走到了提交。途中页面在屏幕上放了没有文件地址的图片，参与者在那里只看到空框，等于没看图就作答：${seen}。原因是页面去找文件却没找到：通常是前面存答案用的字段名和后面读取时用的字段名不一样，或者按图片库里没有的名字去找文件。请让这一屏按存的时候同一个字段去读，把图片显示出来；确实找不到文件时显示文件名文字，不要放空图片。其他内容不要改。`,
    );
  }
  if (stuck.kind === 'deadbox') {
    const seen = (stuck.boxes || []).map((t) => `"${t}"`).join(', ');
    return L(
      `The platform walked through the page to the end as a participant. Clicking the small box of these choices does not tick them; only clicking their words does: ${seen}. The page undoes the box's own click (usually a click handler on the label that calls preventDefault and then toggles the input by hand). Use a plain <label><input type="checkbox|radio"> words</label> and read the choice in the input's change event, so a click on the box and a click on the words both work. Change nothing else.`,
      `平台以参与者身份把页面走到了提交。点这些选项前面的小方框选不上，只有点文字才能选上：${seen}。原因是页面把方框自己的点击撤销了（通常是在 label 上加了点击处理，调用 preventDefault 后再手动切换勾选）。请用普通的 <label><input type="checkbox|radio"> 文字</label>，在 input 的 change 事件里读取选择，让点方框和点文字都能选上。其他内容不要改。`,
    );
  }
  if (stuck.kind === 'few_files') {
    return L(
      `With the files now in the media library (${folderCounts(stuck, L)}) the page cannot run: it stops at ${screen}. With more files it reaches the end. Please change the page so that it runs on the files the library has now (fewer rounds, or fewer files per round), and tell me how many it uses. Change nothing else.`,
      `按图片库现有的文件数（${folderCounts(stuck, L)}），页面走不下去：停在${screen}。文件多一些就能走完。请把页面改成用现有的文件就能运行（减少轮数，或每轮少用几个文件），并告诉我改完后用多少个。其他内容不要改。`,
    );
  }
  if (stuck.kind === 'long') {
    const so_far = (stuck.answered || []).length ? L(` Recorded up to there: ${stuck.answered.join(', ')}.`, `走到那里时已经记录的题目：${stuck.answered.join('、')}。`) : '';
    return L(
      `The platform pressed through the page ${result?.steps || 'many'} times and had not reached the end; it was at ${screen} then.${so_far} Please check whether the page can go round without end from there (a screen that comes back after it is answered, a part that starts again). If it does, fix it so that every screen leads on once it is answered and the last screen calls SPSite.complete(). If the study is simply that long, tell me so and change nothing.`,
      `平台自动把页面点了 ${result?.steps || '很多'} 步还没有走到提交，当时在${screen}。${so_far}请检查页面从那里开始会不会一直打转（答完又回到同一屏，或者某一部分重新开始）。如果会，请修好：每一屏答完之后都要进入下一屏，最后一屏调用 SPSite.complete()。如果这份问卷本来就这么长，请告诉我，不要改动。`,
    );
  }
  const answered = (stuck.answered || []).length
    ? L(` Recorded so far: ${stuck.answered.join(', ')}.`, `已经记录的题目：${stuck.answered.join('、')}。`)
    : '';
  const errors = (result?.problems || []).length && stuck.kind !== 'broken'
    ? L(` Script errors on the page: ${result.problems.slice(0, 3).join(' | ')}.`, `页面的脚本错误：${result.problems.slice(0, 3).join(' | ')}。`)
    : '';
  const undeclared = undeclaredAnswerName(stuck);
  if (undeclared) {
    return L(
      `The platform walked through the page and could not reach the end. At ${screen}${button} the page calls SPSite.answer("${undeclared}", …), but the sp-scheme block declares no question named "${undeclared}", so the platform refuses the answer and the page stays on this screen. Every participant would be stuck here. Please fix it: if "${undeclared}" is something to keep (for example the group the page assigned), declare a question with exactly this name in the sp-scheme block ("type": "custom" stores the value as the page records it); if it is only the page's own state (for example "intro shown"), keep it in a variable and remove the SPSite.answer call. Then check every other SPSite.answer call in the page the same way: each name must be declared. Change nothing else.`,
      `平台自动把页面走了一遍，没能走到提交。在${screen}${button}，页面调用了 SPSite.answer("${undeclared}", …)，但 sp-scheme 里没有声明名叫 "${undeclared}" 的题，平台拒绝了这次记录，页面就停在这一屏。每位参与者都会卡在这里。请修好：如果 "${undeclared}" 是要保留的数据（比如页面分配的组别），就在 sp-scheme 里用完全相同的名字声明一道题（"type": "custom" 会按页面记录的样子保存）；如果它只是页面自己的状态（比如“说明已显示”），就用变量记住，删掉这次 SPSite.answer 调用。然后用同样的办法检查页面里其他每一处 SPSite.answer：每个名字都必须声明过。其他内容不要改。`,
    );
  }
  if (stuck.kind === 'halt' && stuck.same) {
    return L(
      `The platform walked through the page and could not reach the end. It stayed at ${screen}: press after press the screen says the same thing again and the page records nothing. Please check whether this screen can be finished: a choice must stay chosen after the screen is drawn again (do not draw the pictures or options anew on every click), and once the screen is answered its button must record the answer with SPSite.answer and lead on. If the screen works and only needs something the walk-through cannot do, tell me so and change nothing.`,
      `平台自动把页面走了一遍，没能走到提交。一直停在${screen}：每点一次，这一屏又回到同样的内容，页面什么也没有记录。请检查这一屏能不能做完：重新画这一屏之后，已经选的选项要保留（不要每点一次就重新抽图或重画选项）；答完之后，按钮要用 SPSite.answer 记录答案并进入下一屏。如果这一屏本身没有问题，只是需要自动试走做不了的操作，请告诉我，不要改动。`,
    ) + answered;
  }
  // A plain halt: nothing the walk pressed moved the page on. That is what a dead screen looks like, and
  // also a working screen the walk cannot operate. Seen on production (2026-12-17): the walk stopped at a
  // row of 1–7 buttons it mistook, the request said "the page stays on this screen… Please fix it", and
  // the AI rewrote a page that worked and answered that it was fixed. So the request says what is known.
  if (UNSURE_KINDS.has(stuck.kind)) {
    const title = stuck.screenTitle || stuck.screen || '';
    const at = stuck.kind === 'stays' && title ? L(`the screen "${title}"${whereIn(stuck, L)}`, `「${title}」这一屏${whereIn(stuck, L)}`) : screen;
    const why = stuck.kind === 'refused'
      ? L(`what the page recorded there was refused (${stuck.error})`, `页面在这里记录的答案被平台拒绝了（${stuck.error}）`)
      : stuck.kind === 'loop'
        ? L('the page recorded an answer and came back to the same screen, again and again', '页面记录了答案，却一次次回到同一屏')
        : L('nothing it pressed there moved the page on', '它在这一屏点过的东西都没有让页面往下走');
    const said = stuck.message ? L(` The page shows: "${stuck.message}".`, `页面显示：“${stuck.message}”。`) : '';
    const tried = stuck.aiTried ? L(' An AI model tried the screen as well.', 'AI 模型也试着做过这一屏。') : '';
    // "For participants keep every requirement" (2026-12-24): asked only to let the walk through, the free
    // model made every forward button of a study always clickable, for participants too.
    return L(
      `The platform's automatic walk-through went through the page as a participant and got stuck at ${at}${button}: ${why}.${said}${tried} The walk-through cannot work every kind of screen, so this is not proof that the page is wrong.${answered}${errors} Please check this screen: can a participant answer it and go on (every control responds to a click, the forward button can be pressed once the screen is answered, the answer is recorded with SPSite.answer)? If something is wrong, fix exactly that and tell me what it was. Keep every check and every requirement for participants as it is: never take one away, and never make the forward button always clickable. If the screen works, tell me so and change nothing.`,
      `平台的自动试走以参与者的身份走页面，卡在${at}${button}：${why}。${said}${tried}自动试走不是每种界面都会操作，所以这不能说明页面有问题。${answered}${errors}请检查这一屏：参与者能不能作答并进入下一屏（每个控件点了有反应，答完之后“下一步”能按，答案用 SPSite.answer 记录）？如果确实有问题，只修这一处，并告诉我问题在哪。对参与者的每一项检查和必填要求都要原样保留：不能去掉要求，也不能把前进按钮改成永远可点。如果这一屏本身没有问题，请告诉我，不要改动。`,
    );
  }
  const what = stuck.kind === 'mismatch'
    ? L(
      `The platform walked through the page and tried the lowest and highest answer of each slider. At ${screen}${button} the page records a value its own question does not accept, so participants who give that answer are stuck. ${(stuck.others || []).length ? `It then let that value through and went on: ${stuck.others.length + 1} questions disagree with what the page records.` : ''}\n${mismatchList(stuck, L)}\nPut them right in the sp-scheme block (the declaration), so that each question accepts what the page records. Leave the page's own controls (sliders, buttons, options) as they are. Then check every other SPSite.answer call in the page against its question in the same way.`,
      `平台自动把页面走了一遍，并且对每个滑块分别试了最低和最高的答案。在${screen}${button}，页面记录的值不被它自己声明的题目接受，选这个答案的参与者会卡住。${(stuck.others || []).length ? `平台放行这个值后继续往下走，一共发现 ${stuck.others.length + 1} 道题的声明和页面记录的不一致：` : ''}\n${mismatchList(stuck, L)}\n请在 sp-scheme 里把这些题的声明改对，让每道题接受页面实际记录的值。页面上的控件（滑块、按钮、选项）保持原样，不要改。然后用同样的办法把页面里其他每一处 SPSite.answer 和它的题目对一遍。`,
    )
    : stuck.kind === 'broken'
      ? L(
        `The page stops with a script error (${stuck.error}) and the platform could not walk through it to the end; participants may see only "Loading…".`,
        `页面运行时出了脚本错误（${stuck.error}），平台没能把它走到提交；参与者可能只看到“Loading…”。`,
      )
      : L(
      `The platform walked through the page and could not reach the end. It stops at ${screen}${button}: the page stays on this screen, so nothing after it can be reached.`,
      `平台自动把页面走了一遍，没能走到提交。停在${screen}${button}：页面一直留在这一屏，后面的内容到不了。`,
    );
  return what + answered + errors + L(
    ' Please fix it: every screen must lead to the next one once it is answered (a repeated task after a fixed number of rounds), and the last screen calls SPSite.complete(). Change nothing else.',
    '请修好：每一屏答完之后都要进入下一屏（重复的任务做完规定的轮数后进入下一屏），最后一屏调用 SPSite.complete()。其他内容不要改。',
  );
}

/**
 * Walk-through check on the study page: the platform presses through the
 * saved page in a hidden frame (see spSiteWalk) and says whether a participant
 * can reach the end. What the page itself proved wrong is named and the AI is
 * asked to fix it: by the researcher with one click, or by itself once when
 * the AI wrote the page a moment ago. A screen the walk merely could not get
 * past is named in one quiet line, and the AI is asked only on a click.
 * @param {((text: string) => void)|null} onAskAi sends a message to the AI assistant
 */
export default function StudioWalkCheck({ project, config, onAskAi = null, walk = walkStudyPage }) {
  const L = useL();
  const key = walkKey(project, config);
  const [result, setResult] = useState(() => (key ? walked.get(key) || null : null));
  const [running, setRunning] = useState(false);
  const [autoAsked, setAutoAsked] = useState(false);
  const [stillThere, setStillThere] = useState(false);
  // The last change made the page stop earlier than before: { from, to } screens of the contents.
  const [backwards, setBackwards] = useState(null);
  // A walk that ran out of time while still going forward can be started again.
  const [round, setRound] = useState(0);
  const latest = useRef({});
  latest.current = { config, project, onAskAi, L };

  useEffect(() => {
    if (!key) { setResult(null); return undefined; }
    const kept = walked.get(key);
    if (kept) { setResult(kept); setStillThere(notFixedYet(project?.id, key, kept)); setBackwards(wentBackwards(project?.id, key, kept)); return undefined; }
    let live = true;
    setResult(null);
    setRunning(true);
    walking.add(key);
    // Just after the preview has started, so the two do not compete.
    const timer = setTimeout(async () => {
      const { config: c, project: p } = latest.current;
      const prefix = p?.userId ? `${p.userId}/${p.id}/` : null;
      let found;
      // A screen the walk cannot work by itself is worked by the study's model (only where the AI is on).
      const aiStep = latest.current.onAskAi
        ? (screen) => askWalkStep({ ...screen, projectId: p?.id || null }).then((reply) => (Array.isArray(reply?.steps) ? reply.steps : null)).catch(() => null)
        : null;
      try { found = await walk(c, p?.preloadedImages || [], prefix, aiStep ? { aiStep } : {}); } catch { found = { ran: false, finished: false, steps: 0, stuck: null, problems: [] }; }
      walked.set(key, found);
      walking.delete(key);
      if (!live) return;
      setRunning(false);
      setResult(found);
      setStillThere(notFixedYet(p?.id, key, found));
      // Read before the new request is noted below.
      const back = wentBackwards(p?.id, key, found);
      setBackwards(back);
      // The AI wrote this page a moment ago and it is a dead end: ask it to fix it, once.
      // Never for a page the researcher uploaded: seen on production (2026-12-20), a researcher
      // uploading their own page again and again got an AI request after every upload and had to stop each.
      const fresh = c?.spSite?.writtenBy === 'assistant'
        && Date.now() - Date.parse(c?.spSite?.importedAt || 0) < AUTO_FIX_WINDOW_MS;
      // Only what the page proved wrong; a screen the walk could not get past can be one the helper cannot work.
      const dead = found.ran && !found.finished && DEAD_KINDS.has(found.stuck?.kind);
      // A page that went backwards gets one more automatic request: the AI itself broke that screen.
      if (dead && fresh && latest.current.onAskAi && autoFixCount(p.id) < AUTO_FIX_MAX + (back ? 1 : 0)) {
        countAutoFix(p.id);
        noteAsked(p.id, key, found);
        setAutoAsked(true);
        latest.current.onAskAi(walkFixRequest(found, latest.current.L) + backwardsNote(back, latest.current.L));
      }
    }, WALK_START_MS);
    return () => { live = false; clearTimeout(timer); if (!walked.has(key)) walking.delete(key); setRunning(false); };
  }, [key, walk, round]);

  if (!key) return null;
  if (running) {
    return (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }} data-testid="studio-walk-running">
        <CircularProgress size={14} />
        <Typography variant="body2" color="text.secondary">{L('Walking through the page once to check it can be finished…', '正在自动把页面走一遍，检查能不能走到提交…')}</Typography>
      </Box>
    );
  }
  if (!result?.ran) return null;
  // Under the text: beside it the button wraps into three lines on a phone.
  const askButton = (label) => (onAskAi ? (
    <Box sx={{ mt: 1 }}>
      <Button color="inherit" variant="outlined" size="small" startIcon={<AutoAwesome />} onClick={() => { noteAsked(project?.id, key, result); onAskAi(walkFixRequest(result, L) + backwardsNote(backwards, L)); }} data-testid="studio-walk-fix">
        {stillThere ? L('Ask the AI once more', '再让 AI 修一次') : label}
      </Button>
    </Box>
  ) : null);
  // Under a dead end: whether the last fix worked, and whether the AI has been asked (again).
  const fixLines = (button) => (
    <>
      {backwards && (
        <Typography variant="body2" sx={{ mt: 0.5, fontWeight: 600 }} data-testid="studio-walk-backwards">
          {L(
            `The AI's last change made the page worse: the walk-through reached screen ${backwards.from} before and now stops at screen ${backwards.to}.`,
            `AI 上次的修改把页面改坏了：之前能走到第 ${backwards.from} 屏，现在停在第 ${backwards.to} 屏。`,
          )}
        </Typography>
      )}
      {stillThere && (
        <Typography variant="body2" sx={{ mt: 0.5, fontWeight: 600 }} data-testid="studio-walk-still">
          {L('The AI changed the page after the last request, but this problem is still in the same place: it is not fixed yet.', 'AI 上次改过页面了，但这个问题还在同一处，还没修好。')}
        </Typography>
      )}
      {autoAsked && (
        <Typography variant="body2" sx={{ mt: 0.5, fontWeight: 600 }} data-testid="studio-walk-auto">
          {stillThere
            ? L('It has been asked once more; see the assistant.', '已经再让它修一次，见 AI 助手里的对话。')
            : L('The AI has been asked to fix it; see the assistant.', '已经自动让 AI 修复，见 AI 助手里的对话。')}
        </Typography>
      )}
      {!autoAsked && button}
    </>
  );
  const missedNames = (names) => names.slice(0, 6).join(L(', ', '、')) + (names.length > 6 ? L(` and ${names.length - 6} more`, ` 等 ${names.length} 道`) : '');
  if (walkThrewOnSkipped(result).length) {
    const where = walkThrewOnSkipped(result)[0];
    const shown = missedNames(walkMissedQuestions(result));
    const title = String(where.title || where.id || '');
    return (
      <Alert severity="warning" sx={{ mb: 1.5 }} data-testid="studio-walk-threw">
        {L(
          `The walk-through could not get past the screen "${title}" (screen ${where.position}): the page threw a script error there, and ${shown} was never recorded. Participants are likely stuck on that screen too. Please try it in the preview below.`,
          `自动试走过不了「${title}」这一屏（第 ${where.position} 屏）：页面在这一屏报了脚本错误，${shown} 一直没有被记录，参与者很可能也会卡在这里。请在下面的预览里试一下。`,
        )}
        <Typography variant="body2" sx={{ mt: 0.5 }} data-testid="studio-walk-threw-error">
          {L(`The script error: ${where.error}`, `脚本错误：${where.error}`)}
        </Typography>
        {askButton(L('Let AI check it', '让 AI 检查'))}
      </Alert>
    );
  }
  if (walkSkippedPart(result)) {
    const names = walkMissedQuestions(result);
    const shown = missedNames(names);
    return (
      <Alert severity="warning" sx={{ mb: 1.5 }} data-testid="studio-walk-unmet">
        {L(
          `The walk-through reached the end in ${result.steps} steps, but these questions were never recorded on the way: ${shown}. ${(result.scriptErrors || []).length ? 'The page also threw a script error' : 'None of the study\'s images was on screen either'}, so the page probably skips that part. Please look at the preview below.`,
          `自动试走用 ${result.steps} 步走到了提交，但这几道题一路上都没有被记录：${shown}。${(result.scriptErrors || []).length ? '页面运行时还报了脚本错误' : '一路上也没有看到研究的图片'}，页面很可能跳过了这一部分。请看一下下面的预览。`,
        )}
        {(result.scriptErrors || []).length > 0 && (
          <Typography variant="body2" sx={{ mt: 0.5 }} data-testid="studio-walk-unmet-errors">
            {L(`The script error: ${result.scriptErrors[0]}`, `脚本错误：${result.scriptErrors[0]}`)}
          </Typography>
        )}
        {askButton(L('Let AI check it', '让 AI 检查'))}
      </Alert>
    );
  }
  if (walkSawNoImage(result)) {
    return (
      <Alert severity="warning" sx={{ mb: 1.5 }} data-testid="studio-walk-noimage">
        {L(
          `The walk-through reached the end in ${result.steps} steps, but none of the study's images was ever on screen. Please look at the preview below: do the images show?`,
          `自动试走用 ${result.steps} 步走到了提交，但一路上没有看到研究的图片出现在屏幕上。请看一下下面的预览：图片能显示吗？`,
        )}
        {askButton(L('Let AI check it', '让 AI 检查'))}
      </Alert>
    );
  }
  if (result.finished) {
    const missed = walkMissedQuestions(result);
    const counts = walkRecordCounts(result);
    const countsShown = counts.slice(0, 6).map((c) => L(`${c.name} ${c.count}`, `${c.name} ${c.count} 条`)).join(L(', ', '、')) + (counts.length > 6 ? L(' …', ' 等') : '');
    // One line: the verdict, "no contents yet" with its button, and the details behind an (i).
    const details = [
      (result.aiHelped || []).length > 0 && (
        <Typography key="ai" variant="caption" component="div" data-testid="studio-walk-ai-helped">
          {L(`An AI model worked these screens for the walk-through: ${result.aiHelped.join(', ')}.`, `这几屏程序不会做，由 AI 模型代为操作：${result.aiHelped.join('、')}。`)}
        </Typography>
      ),
      counts.length > 0 && (
        <Typography key="counts" variant="caption" component="div" data-testid="studio-walk-counts">
          {L(
            `Records stored by one walk: ${countsShown}. If a number is lower than your design asks for, the page skips part of it.`,
            `这一遍每题存下的记录数：${countsShown}。如果比你设计的数量少，说明页面漏了一部分。`,
          )}
        </Typography>
      ),
      missed.length > 0 && (
        <Typography key="missed" variant="caption" component="div" data-testid="studio-walk-unmet-soft">
          {L(
            `Not met on the way: ${missedNames(missed)}. Questions shown only after certain choices are normally among these.`,
            `试走时没有遇到的题：${missedNames(missed)}。只在某些选择下才出现的题，通常就在这里面。`,
          )}
        </Typography>
      ),
    ].filter(Boolean);
    // Screens the walk went past: still a pass, with one plain line that names them (never a warning).
    const skipped = walkSkippedScreens(result);
    const places = skipped.map((item) => item.position).filter((n) => Number.isInteger(n));
    const skippedShown = places.length === skipped.length
      ? L(`${places.length > 1 ? 'Screens' : 'Screen'} ${places.slice(0, 8).join(', ')}${places.length > 8 ? ` and ${places.length - 8} more` : ''}`, `第 ${places.slice(0, 8).join('、')}${places.length > 8 ? ` 等 ${places.length} ` : ' '}屏`)
      : L(`${skipped.length} ${skipped.length > 1 ? 'screens' : 'screen'}`, `有 ${skipped.length} 屏`);
    const okLine = (
      <Box sx={{ mb: skipped.length ? 0.25 : 0.75, display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, color: 'success.main', minWidth: 0 }} data-testid="studio-walk-ok">
          <CheckCircleOutline fontSize="small" />
          <Typography variant="body2" noWrap>{skipped.length
            ? L(`Walk-through passed: all ${result.contents?.total ?? ''} screens of the contents open and the walk reached the submit.`, `自动试走通过：目录 ${result.contents?.total ?? ''} 屏都能打开，走到了交卷。`)
            : result.contents
              ? L(`Walk-through passed: all ${result.contents.total} screens of the contents open and the submit was accepted.`, `自动试走通过：目录 ${result.contents.total} 屏都能打开，交卷被平台收下。`)
              : L(`Walk-through passed: the platform pressed through ${result.steps} steps and reached the end.`, `自动试走通过：平台点了 ${result.steps} 步，走到了提交。`)}</Typography>
        </Box>
        {result.noContents && (
          <Typography variant="body2" color="text.secondary" noWrap sx={{ flexShrink: 0 }} data-testid="studio-walk-no-contents">
            {L('· No contents yet', '· 还没有目录')}
            {onAskAi && <Button size="small" sx={{ py: 0, ml: 0.5, minWidth: 0, textTransform: 'none' }} onClick={() => onAskAi(contentsRequest(L))} data-testid="studio-walk-add-contents">{L('Let AI add them', '让 AI 补上')}</Button>}
          </Typography>
        )}
        {details.length > 0 && (
          <Tooltip title={<Box sx={{ display: 'grid', gap: 0.5 }}>{details}</Box>}>
            <IconButton size="small" sx={{ p: 0.25, flexShrink: 0 }} aria-label={L('Details of the walk-through', '试走详情')} data-testid="studio-walk-details">
              <InfoOutlined fontSize="inherit" />
            </IconButton>
          </Tooltip>
        )}
      </Box>
    );
    if (!skipped.length) return okLine;
    return (
      <Box sx={{ mb: 0.75 }}>
        {okLine}
        <Typography variant="body2" color="text.secondary" data-testid="studio-walk-skipped">
          {L(
            `${skippedShown} ${places.length === 1 || skipped.length === 1 ? 'needs' : 'need'} something the walk-through cannot do (dragging or drawing, for example), so it went past ${skipped.length === 1 ? 'it' : 'them'}. Try ${skipped.length === 1 ? 'it' : 'them'} once yourself before you publish.`,
            `${skippedShown}需要自动试走做不了的操作（比如拖动、涂画），试走跳过了。发布前可以自己点一下。`,
          )}
        </Typography>
      </Box>
    );
  }
  const stuck = result.stuck || {};
  if (stuck.kind === 'slow') {
    return (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 1.5, minWidth: 0 }} data-testid="studio-walk-slow">
        <Typography variant="body2" color="text.secondary" noWrap sx={{ minWidth: 0 }}>
          {L(
            `Walk-through not finished in time: ${result.steps} steps, still going forward, nothing wrong seen.`,
            `试走没在时限内走完：已走 ${result.steps} 步，一直在往前走，没发现问题。`,
          )}
        </Typography>
        <Button size="small" sx={{ py: 0, minWidth: 0, flexShrink: 0, textTransform: 'none' }} onClick={() => { walked.delete(key); setResult(null); setRound((n) => n + 1); }} data-testid="studio-walk-again">
          {L('Walk again', '重新试走')}
        </Button>
      </Box>
    );
  }
  if (stuck.kind === 'few_files') {
    return (
      <Alert severity="warning" sx={{ mb: 1.5 }} data-testid="studio-walk-fewfiles">
        <AlertTitle>{L('The page needs more files than the library has', '图片库的文件不够这个页面用')}</AlertTitle>
        {L(
          `With the files there now (${folderCounts(stuck, L)}) the walk-through stops at ${stuck.screen ? `"${stuck.screen}"` : 'one screen'}; with more files it reaches the end. Participants would be stopped at the same place. You could upload more files, or let the AI fit the page to what is there.`,
          `按现有的文件数（${folderCounts(stuck, L)}），自动试走停在${stuck.screen ? `「${stuck.screen}」` : '某一屏'}；文件多一些就能走到提交。参与者也会停在同一个地方。可以多传一些文件，或者让 AI 把页面改成适应现有数量。`,
        )}
        {askButton(L('Let AI fit the page', '让 AI 按现有文件改'))}
      </Alert>
    );
  }
  if (stuck.kind === 'screened') {
    return (
      <Alert severity="info" sx={{ mb: 1.5 }} data-testid="studio-walk-screened">
        {L(
          'The automatic walk-through was screened out by the page both times it tried, so it never saw the main part. Please click through the page below once and check that you reach the end.',
          '自动试走两次都被页面的筛选题筛掉了，没有走到正式内容。请自己在下面点一遍，确认能走到提交。',
        )}
      </Alert>
    );
  }
  if (stuck.kind === 'repeats') {
    const names = (stuck.questions || []).join(L(', ', '、'));
    return (
      <Alert severity="error" sx={{ mb: 1.5 }} data-testid="studio-walk-repeats">
        <AlertTitle>{L('Every round is stored again with the rounds after it', '每一轮都被后面的轮次重复存了一遍')}</AlertTitle>
        {L(
          `The page can be finished, but for ${names} it sends all earlier rounds again with every round. Nothing is lost, yet counts made from these records would be too high. The page should send one round at a time.`,
          `页面能走到提交，但 ${names} 这道题每一轮都把前面各轮又发了一遍。数据不会丢，但照这些记录数出来的结果会偏大。页面应当每次只发一轮。`,
        )}
        {fixLines(askButton(L('Let AI fix it', '让 AI 修好')))}
      </Alert>
    );
  }
  if (stuck.kind === 'goes_back') {
    return (
      <Alert severity="error" sx={{ mb: 1.5 }} data-testid="studio-walk-goes-back">
        <AlertTitle>{L('The page goes round in a circle', '页面在绕圈，走不到最后')}</AlertTitle>
        {L(
          `The button on "${stuck.from}" sends participants back to "${stuck.to}", which they have already done. They do it again, their earlier answers are replaced, and the page keeps coming back, so nobody can submit.`,
          `「${stuck.from}」的按钮把参与者送回了已经做完的「${stuck.to}」。他们会再做一遍，之前的答案被盖掉，页面一直绕回来，谁都交不了卷。`,
        )}
        {fixLines(askButton(L('Let AI fix it', '让 AI 修好')))}
      </Alert>
    );
  }
  if (stuck.kind === 'overwrites') {
    const names = (stuck.questions || []).join(L(', ', '、'));
    return (
      <Alert severity="error" sx={{ mb: 1.5 }} data-testid="studio-walk-overwrites">
        <AlertTitle>{L('Only the last screen\'s answer is saved', '只存下了最后一屏的答案')}</AlertTitle>
        {L(
          `The page can be finished, but ${names} is answered on several screens and holds one answer, so each screen replaces the one before. The page should record one entry per screen.`,
          `页面能走到提交，但 ${names} 在好几屏上都要回答，而它只存一个答案，每一屏都会把上一屏的盖掉。页面应当每一屏记一条。`,
        )}
        {fixLines(askButton(L('Let AI fix it', '让 AI 修好')))}
      </Alert>
    );
  }
  if (stuck.kind === 'unshown') {
    const names = (stuck.questions || []).join(L(', ', '、'));
    return (
      <Alert severity="error" sx={{ mb: 1.5 }} data-testid="studio-walk-unshown">
        <AlertTitle>{L('Answers are stored with pictures nobody saw', '答案被记到了没显示过的图片上')}</AlertTitle>
        {L(
          `The page can be finished, but ${names} is recorded under another question's picture, while the platform drew other pictures for it. Its results would be about pictures the participant never saw. Only one question of a screen should hold the picture.`,
          `页面能走到提交，但 ${names} 是在另一道题的图片下面作答的，而平台给它另抽了别的图片。它的结果会对应到参与者没看到的图片上。一屏里只应有一道题带图片。`,
        )}
        {fixLines(askButton(L('Let AI fix it', '让 AI 修好')))}
      </Alert>
    );
  }
  if (stuck.kind === 'blank') {
    const first = String((stuck.pictures || [])[0] || '');
    const at = /on the screen "([^"]+)"/.exec(first)?.[1] || '';
    return (
      <Alert severity="error" sx={{ mb: 1.5 }} data-testid="studio-walk-blank">
        <AlertTitle>{L('A picture does not show', '有图片没显示出来')}</AlertTitle>
        {L(
          `The page can be finished, but ${at ? `on "${at}"` : 'on one screen'} a picture has no file behind it, so participants see an empty frame and answer without seeing it.`,
          `页面能走到提交，但${at ? `「${at}」这一屏` : '有一屏'}的图片后面没有文件，参与者只看到空框，等于没看图就作答。`,
        )}
        {fixLines(askButton(L('Let AI fix it', '让 AI 修好')))}
      </Alert>
    );
  }
  if (stuck.kind === 'deadbox') {
    const first = String((stuck.boxes || [])[0] || '');
    return (
      <Alert severity="error" sx={{ mb: 1.5 }} data-testid="studio-walk-deadbox">
        <AlertTitle>{L('A choice cannot be ticked on its box', '有选项点方框选不上')}</AlertTitle>
        {L(
          `The page can be finished, but clicking the box of a choice${first ? ` ("${first}")` : ''} does not tick it; only clicking its words does. Participants who click the box get stuck.`,
          `页面能走到提交，但点选项${first ? `「${first}」` : ''}前面的小方框选不上，只有点文字才行。习惯点方框的参与者会卡住。`,
        )}
        {fixLines(askButton(L('Let AI fix it', '让 AI 修好')))}
      </Alert>
    );
  }
  const dead = DEAD_KINDS.has(stuck.kind);
  const rounds = roundsFault(stuck, L);
  const undeclared = rounds ? '' : undeclaredAnswerName(stuck);
  const screen = stuck.screen ? L(`the screen "${stuck.screen}"`, `「${stuck.screen}」这一屏`) : L('one screen', '某一屏');
  const fix = askButton(dead ? L('Let AI fix it', '让 AI 修好') : L('Let AI check it', '让 AI 看看'));
  // A page without contents: said under every result, and the AI request asks for them as well.
  const contentsNote = result.noContents ? (
    <Typography variant="body2" sx={{ mt: 0.5 }} data-testid="studio-walk-no-contents">
      {L('This page also has no contents yet, so the preview cannot list or open its screens; asking the AI includes adding them.', '这个页面还没有目录，预览没法列出各屏、跳到某一屏；让 AI 修时会一并补上。')}
    </Typography>
  ) : null;
  if (!dead) {
    // The walk found no way past a screen. That proves nothing about the page (see UNSURE_KINDS): one quiet
    // line naming the screen, and the AI only on a click.
    const place = stuck.kind === 'stays' && (stuck.screenTitle || stuck.screen)
      ? L(`"${stuck.screenTitle || stuck.screen}"${whereIn(stuck, L)}`, `「${stuck.screenTitle || stuck.screen}」${whereIn(stuck, L)}`)
      : screen;
    const text = stuck.kind === 'long'
      ? L(
        `The automatic walk-through pressed ${result.steps} times and had not reached the end${stuck.screen ? ` (it was at "${stuck.screen}")` : ''}. The study may simply be long. Please click through the page below once and check that you reach the end.`,
        `自动试走点了 ${result.steps} 步还没有走到提交${stuck.screen ? `（当时在「${stuck.screen}」）` : ''}，问卷可能本来就长。请自己在下面点一遍，确认能走到提交。`,
      )
      : stuck.kind === 'refused'
        ? L(
          `The automatic walk-through did not get past ${screen}: what the page recorded there was refused (${stuck.error}). If this screen needs dragging or sorting, the walk-through may simply not manage it. Please do this screen yourself in the page below.`,
          `自动试走没走过${screen}：页面在这里记录的答案被平台拒绝了（${stuck.error}）。如果这一屏需要拖动或排序，可能只是自动试走不会操作。请自己在下面把这一屏做一遍。`,
        )
        : stuck.same
          ? L(
            `The automatic walk-through pressed ${result.steps} times and stayed at ${screen}: after every press the screen says the same thing again and the page records nothing. It may simply not manage this screen. Please do this screen yourself in the page below.`,
            `自动试走点了 ${result.steps} 步，一直停在${screen}：每点一次，这一屏又回到同样的内容，页面什么也没有记录。可能只是它不会做这一屏。请自己在下面把这一屏做一遍。`,
          )
          : L(
            `The automatic walk-through did not get past ${place}${stuck.message ? `: the page shows "${stuck.message}"` : ''}. It may simply not manage this screen (one that needs dragging, drawing or recording, for example). Please do this screen yourself in the page below.`,
            `自动试走没走过${place}${stuck.message ? `：页面显示“${stuck.message}”` : ''}。可能只是它不会操作这一屏（比如需要拖动、画图或录音）。请自己在下面把这一屏做一遍。`,
          );
    return (
      <Box sx={{ mb: 1.5 }} data-testid={`studio-walk-${stuck.kind === 'long' ? 'long' : stuck.kind === 'refused' ? 'refused' : stuck.same ? 'same' : 'halt'}`}>
        <Typography variant="body2" color="text.secondary" data-testid="studio-walk-unsure">{text}</Typography>
        {contentsNote && <Box sx={{ color: 'text.secondary' }}>{contentsNote}</Box>}
        {fix}
      </Box>
    );
  }
  return (
    <Alert severity="error" sx={{ mb: 1.5 }} data-testid="studio-walk-stuck">
      <AlertTitle>{rounds && stuck.silent ? L('Some answers are not saved', '有些回答存不下来') : stuck.kind === 'screen_broken' ? L('Some screens do not open', '有几屏打不开') : stuck.kind === 'unrecorded' ? L('Participants cannot submit', '参与者交不了卷') : stuck.kind === 'early_end' ? (stuck.silent ? L('Some participants\' answers are not saved', '有一部分参与者的回答存不下来') : L('Some participants cannot submit', '有一部分参与者交不了卷')) : L('This page cannot be finished', '这个页面走不到最后')}</AlertTitle>
      {rounds && <span data-testid="studio-walk-rounds">{rounds.what}</span>}
      {stuck.kind === 'mismatch' && undeclared && L(
        `The automatic walk-through stops at ${screen}: the page records an answer named "${undeclared}", but no question with that name is declared, so the platform refuses it and the page does not go on. Every participant would be stuck here.`,
        `自动试走停在${screen}：页面在这里记录了一个名叫“${undeclared}”的答案，但问卷里没有声明这道题，平台不接受，页面就走不下去。每位参与者都会卡在这里。`,
      )}
      {stuck.kind === 'mismatch' && !undeclared && !rounds && L(
        `The walk-through tried the lowest and highest answer at ${screen}, and the platform refused what the page recorded (${stuck.error}). Participants who give that answer would be stuck here.`,
        `自动试走在${screen}试了最低和最高的答案，平台拒绝了页面记录的值（${stuck.error}）。给出这个答案的参与者会卡在这里。`,
      )}
      {stuck.kind === 'mismatch' && (stuck.others || []).length > 0 && (
        <Typography variant="body2" sx={{ mt: 0.5 }} data-testid="studio-walk-others">
          {L(
            `The same kind of disagreement was found in ${stuck.others.length} more question${stuck.others.length > 1 ? 's' : ''}: ${stuck.others.map((m) => m.name).join(', ')}. They are sent to the AI together.`,
            `另外还有 ${stuck.others.length} 道题有同样的问题：${stuck.others.map((m) => m.name).join('、')}。会一起交给 AI 修。`,
          )}
        </Typography>
      )}
      {stuck.kind === 'broken' && L(
        `The page stops with a script error (${stuck.error}), so participants may see only "Loading…" or a screen that does not go on.`,
        `页面出了脚本错误（${stuck.error}），参与者可能只看到“Loading…”，或者停在某一屏走不下去。`,
      )}
      {stuck.kind === 'early_end' && !rounds && stuck.recovered && L(
        `With some choices the page skips required questions (${(stuck.missing || []).join(', ')}), and the submit at the end is refused. Those participants have to go back and answer what they were meant to skip.`,
        `选某些选项时，页面跳过了必答题（${(stuck.missing || []).join('、')}），最后提交被拒绝。这些参与者要回头把本该跳过的题补答完才能交卷。`,
      )}
      {stuck.kind === 'early_end' && !rounds && stuck.silent && L(
        `With some choices the page stops at ${screen} and never submits. Participants who take that path see a last screen, but their answers are not saved.`,
        `选某些选项时，页面停在${screen}，没有提交。走这条路的参与者看到的是结束画面，但他们的回答没有存下来。`,
      )}
      {stuck.kind === 'early_end' && !rounds && !stuck.recovered && !stuck.silent && !(stuck.refused || []).length && L(
        `With some choices the page ends the survey at ${screen} while required questions are unanswered (${(stuck.missing || []).join(', ')}). Participants who take that path could never submit.`,
        `选某些选项时，页面在${screen}就结束了问卷，但必答题还没有答（${(stuck.missing || []).join('、')}）。走这条路的参与者永远交不了卷。`,
      )}
      {stuck.kind === 'early_end' && !rounds && !stuck.recovered && !stuck.silent && (stuck.refused || []).length > 0 && L(
        `The page recorded ${stuck.refused.map((item) => item.name).join(', ')} on the way, but the platform refused those answers${stuck.refused[0].message ? ` ("${stuck.refused[0].message}")` : ''} and the page went on all the same. At ${screen} these required questions are still unanswered, so participants could never submit.`,
        `页面在途中记录了 ${stuck.refused.map((item) => item.name).join('、')}，但平台拒绝了这些答案${stuck.refused[0].message ? `（“${stuck.refused[0].message}”）` : ''}，页面却照样往下走了。到${screen}时这些必答题仍然没有答案，参与者永远交不了卷。`,
      )}
      {stuck.kind === 'screen_broken' && L(
        `These screens of the page's contents do not open: ${(stuck.broken || []).slice(0, 4).map((b) => `"${b.title}" (${b.error})`).join('; ')}.`,
        `页面目录里这几屏打不开：${(stuck.broken || []).slice(0, 4).map((b) => `「${b.title}」（${b.error}）`).join('；')}。`,
      )}
      {stuck.kind === 'unrecorded' && L(
        `The automatic walk-through reached the submit at ${screen}, but the platform refused it every time: the page never recorded these required questions (${(stuck.missing || []).join(', ')}). Participants who leave them as they are would be stuck at the submit.`,
        `自动试走走到了${screen}的提交，但每次提交都被平台拒绝：页面一路上从没有记录这几道必答题（${(stuck.missing || []).join('、')}）。不去动它们的参与者会卡在提交这一步。`,
      )}
      {contentsNote}
      {fixLines(fix)}
    </Alert>
  );
}
