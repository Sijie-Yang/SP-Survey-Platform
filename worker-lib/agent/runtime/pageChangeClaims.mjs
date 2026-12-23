/**
 * SP-Scheme mode: the model must not say the page changed when it did not.
 *
 * A weak model, given an error message, may answer "The range is now set to
 * 1–7" without calling the write tool. These checks let the platform notice
 * that from the words alone: a reply that claims a change while no page was
 * saved gets a plain note that the page is unchanged (loop.mjs). A message
 * that reports a problem is a request to change the page, so the platform
 * writes it itself when the model does not (designerChat.mjs).
 */

// "is now set to", "has been updated", "I've changed", "已修改", "改好了" …
const CLAIM_EN = /\b(?:(?:is|are) now (?:correctly |properly )?(?:set|configured|fixed|updated|changed|switched|recorded)\b|(?:has|have) been (?:updated|changed|fixed|set|switched|replaced|added|removed|corrected|adjusted|converted|made)\b|I(?:'ve| have)? (?:updated|changed|fixed|set|switched|replaced|added|removed|corrected|adjusted|converted|made|rewrote|rebuilt)\b|(?:updated|changed|fixed|corrected|adjusted) (?:the|it|your|all|each|both)\b)/i;
const CLAIM_ZH = /(?:已(?:经)?(?:把|将)?[^。！？\n]{0,20}?(?:更新|修改|改为|改成|改好|修复|修正|设置|设为|调整|替换|换成|添加|加上|删除|去掉|转换)|改好了|修好了)/;

/** The reply says the page was changed. */
export function claimsPageChange(text) {
  const t = String(text || '');
  return CLAIM_EN.test(t) || CLAIM_ZH.test(t);
}

// An error the platform or page showed, or words that the page does not work.
const PROBLEM = /(?:\bExpected (?:a|an|one|true)\b|\btrial \d+:|\berror\b|\bdoesn['’]?t work|\bdoes not work|\bnot working|\bcan(?:not|['’]t) (?:continue|go on|proceed|move|finish|submit|select|choose|drag|click)|\bstuck\b|\bbroken\b|\bwon['’]?t (?:let|go|move|continue|load|show)|\bbug\b|\bfix (?:it|this|the)\b|报错|错误|出错|卡住|卡在|无法(?:继续|提交|选择|下一|进入|显示|加载)|不能(?:继续|提交|选|下一|进入|显示)|没法|点不了|走不下去|显示不出|修一下|修好|修复)/i;

/** The researcher reports a problem with the page (pasted error text, "it doesn't work"). */
export function reportsPageProblem(message) {
  return PROBLEM.test(String(message || ''));
}

/**
 * The note added to a reply that claims a change when the page was not saved,
 * and to every reply after the page writer handed the page back as it was
 * (`writerReturnedSame`): whatever the reply says, the page is the same.
 */
export function unchangedPageNote(text, { writerReturnedSame = false } = {}) {
  const zh = /[一-鿿]/.test(String(text || ''));
  if (writerReturnedSame) {
    return zh
      ? '（平台核对：AI 这次交回的页面和之前完全一样，没有任何改动，所以上面说的修改并没有发生。请换个说法再说一次要改什么。）'
      : '(Platform check: the page the AI handed back is exactly the same as before, so nothing described above was changed. Please say again what to change, in other words.)';
  }
  return zh
    ? '（平台核对：这次回复没有保存任何改动，页面和之前一样。请再说一次要改什么，或换个说法。）'
    : '(Platform check: nothing was saved in this reply, so the page is the same as before. Please say again what to change.)';
}

/**
 * The platform's own line under a reply that does not say the page was changed although this run wrote and
 * saved it. Seen on production (2026-12-23): after a fix was saved, the model's last words were about
 * something else (an empty image library), and the researcher could not tell that the page had been fixed.
 * `note` is the page writer's own account of what it changed. '' when the reply already says so.
 */
export function savedPageNote(text, pageSaved, { message = '' } = {}) {
  // Only when the model was given a reminder after the save (pageSaved.afterReminder, set by the loop): its
  // last reply then answers the reminder, and its report of the page is not what the researcher reads.
  // A reply that reports the page in its own words ("页面已经建好了") needs no second line.
  if (!pageSaved || pageSaved.afterReminder !== true || claimsPageChange(text)) return '';
  const zh = /[一-鿿]/.test(`${message || ''}`) || (!message && /[一-鿿]/.test(String(text || '')));
  const note = String(pageSaved.note || '').trim();
  if (zh) {
    return `（平台核对：这次${pageSaved.created ? '已经写好页面并保存' : '已经修改页面并保存'}。${note ? `页面编写记录：${note}` : ''}）`;
  }
  return `(Platform check: the page was ${pageSaved.created ? 'written' : 'changed'} and saved in this reply.${note ? ` The page writer's note: ${note}` : ''})`;
}

// "仅检查并解释, "只看一下", "先别改", "only check", "just explain": look, and change nothing.
const CHECK_ONLY = /(?:(?:仅|只|光)(?:需要?|是|要|想)?(?:帮我|帮忙|请)?(?:检查|查看|查一下|看一下|看看|解释|分析|诊断|排查)|只看不改|先(?:别|不要|不用)(?:修改|改动|改|动|修)|\b(?:only|just) (?:check|inspect|explain|diagnose|look)\b|\bcheck(?:ing)? only\b|\bwithout (?:changing|editing|modifying|touching)\b)/i;

/** The researcher asks to look at the page and says, in so many words, not to change it. */
export function asksOnlyToCheck(message) {
  return CHECK_ONLY.test(String(message || ''));
}

// A question about how the page behaves: answering it takes the page's code, not the list of questions.
const ABOUT_PAGE = /(?:检查|排查|诊断|解释|为什么|为何|怎么回事|怎么会|什么原因|是不是(?:有|出)?(?:问题|bug|错)|有没有(?:问题|bug|错)|\bcheck\b|\binspect\b|\bexplain\b|\bwhy\b|\bdiagnos\w*|\bwhat(?:'s| is) wrong\b|\bhow (?:does|do|is|are)\b)/i;

/** The researcher asks how the page behaves or why something happens on it. */
export function asksAboutPage(message) {
  const text = String(message || '');
  return CHECK_ONLY.test(text) || ABOUT_PAGE.test(text);
}

/** Words the researcher put in quotes ("正在提交…"), longest first: what a long page is searched for. */
export function quotedWords(message) {
  const found = [];
  const re = /[“"「『‘']([^“”"「」『』‘’'\n]{2,60})[”"」』’']/g;
  let m;
  while ((m = re.exec(String(message || ''))) && found.length < 6) found.push(m[1].trim());
  return found.filter(Boolean).sort((a, b) => b.length - a.length);
}
