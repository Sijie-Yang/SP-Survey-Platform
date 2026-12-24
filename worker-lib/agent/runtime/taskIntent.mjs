export const QUESTION_MODE_WRITE_REFUSED = '当前是问答模式，尚未修改。可以切换到调整模式执行这条请求。';

const EXPLAIN = /(?:how (?:to|do i|should)|what(?:'s| is) the difference|explain|区别|怎么(?:发布|设计|做)|如何(?:发布|设计|做)|告诉我如何|只(?:是)?解释|不要实际|先不要|不要真的|不要执行|do not (?:actually )?(?:publish|delete)|don't (?:actually )?(?:publish|delete)|without (?:actually )?(?:publish|deleting))/i;
const NEGATE_WRITE = /(?:不要实际|不要真的|不要执行|先不要|只(?:是)?解释|without (?:actually )?(?:doing|changing|publishing)|do not (?:actually )?(?:do|change|publish|delete)|don't (?:actually )?(?:do|change|publish|delete))/i;
const PROJECT_META = /(?:项目名称|项目名|项目描述|project name|project title|project description|rename the project|改(?:一下)?项目)/i;
const PUBLISH = /(?:\bpublish\b|发布到(?:参与者|主页|线上)?|正式发布)/i;
const DELETE = /(?:delete the (?:project|survey)|remove the project|删除项目|删掉这个项目)/i;
// A piece of the message that is nothing but the request to publish ("发布吧", "帮我把问卷发布一下",
// "publish it"). Kept strict on purpose: such a message publishes without a second question, anything
// looser ("发布后参与者能看到吗") does not.
const PUBLISH_NOW_ZH = /^(?:(?:好的?|行|可以|嗯|那就?|那|现在|请|麻烦|帮我|帮忙|你|直接|就|马上|立刻|立即|确认|仍然|还是|都)[、 ]*)*(?:把(?:它|问卷|调查|研究|这个|这份问卷|这个问卷|这个研究|新版本?|修改|改动)?)?(?:重新|再次|再|正式)?发布(?:吧|啦|一下|问卷|调查|研究|它|这个|这份问卷|新版本?|新的版本|出去|上线|到线上|到参与者|正式版本?)*[.~ ]*$/;
const PUBLISH_NOW_ZH_READY = /^(?:好的?[、 ]*|那[、 ]*|现在[、 ]*)*可以(?:重新|正式)?发布了[.~ ]*$/;
const PUBLISH_NOW_EN = /^(?:(?:ok(?:ay)?|yes|sure|great|good|please|now|so|go ahead and|go ahead|can you|could you|just|let'?s)[ ]*)*(?:re-?)?publish(?: (?:it|this|that|now|again|please|the (?:survey|study|page|questionnaire|changes|new version)|a new version|my (?:survey|study)))*[. ]*$/i;
const PUBLISH_HOLD = /(?:别|不要|不用|先不|暂不|暂时不|不想|取消|等一下|等等|算了|\bwait\b|\bhold on\b|\bnot yet\b|\bcancel\b|\bdon['’]?t\b|\bdo not\b)/i;
// The study's own settings (the Settings window): its name, its description, how many responses to collect.
// They are not part of the survey, so asking for them is never a draft edit (in SP-Scheme mode a draft edit rewrites the page).
const STUDY_NAME = /(?:(?:研究|项目|问卷|调查)(?:的)?(?:名称|名字)|项目名|研究名|study name|survey name|name of (?:the|this|my) (?:study|project|survey))/i;
const STUDY_RENAME = /(?:改名|重命名|改个名|换个名|rename (?:the|this|my) (?:project|study|survey)|rename (?:it|this)\b)/i;
// "把下一步按钮改名叫继续": a thing on the page gets other words, the study keeps its name.
const PAGE_THING = /(?:按钮|题目|这道题|选项|标签|量表|滑块|输入框|这一屏|这一页|\b(?:button|question|option|label|slider|scale|field|heading)\b)/i;
const STUDY_DESCRIPTION = /(?:(?:研究|项目)(?:的)?(?:描述|简介|说明|备注)|study description|description of (?:the|this|my) (?:study|project))/i;
const RESPONSE_LIMIT = /(?:答卷上限|(?:答卷|回答|作答|回收|样本|收集|份数|人数|参与者)(?:数量|数目|数|量)?(?:的)?(?:上限|限额|配额)|最多(?:只)?(?:收集?|回收|接受)\s*\d+\s*(?:份|人|个)|(?:收|回收|收集)(?:满|够|到|齐)\s*\d+\s*(?:份|人|个)|response (?:limit|quota|cap)|(?:limit|cap) (?:the )?(?:number of )?responses|(?:at most|no more than|up to|maximum of|max(?:imum)?) \d+ (?:responses|participants)|(?:stop|close)[^.;]{0,30}(?:at|after|when|once)[^.;]{0,20}\d+ (?:responses|participants))/i;
const LIMIT_VALUE = /(?:\d|不限|无上限|没有上限|取消|去掉|no limit|unlimited|remove)/i;
// What a change can be about: the survey's parts, and what a page shows or records (media, data, controls).
const DRAFT_OBJECT = /(?:问卷|调查|草稿|题目|问题|这道题|这题|当前题|这个标题|标题|主题色|语言|选项|页面|页序|必答|音频|视频|录音|声音|图片|照片|图像|数据|量表|滑条|滑块|按钮|说明|欢迎|结束语|背景|字体|颜色|required|title|theme|locale|choice|page|question|survey|questionnaire|draft|audio|video|sound|recording|image|photo|picture|slider|scale|button)/i;
const DRAFT_ACTION = /(?:改成|改为|改一下|设置成|设为|设成|修改|添加|新增|增加|加上|加入|加个|加一个|插入|删除|删掉|去掉|替换|调整|更新|重排|重做|换成|重新生成|加一[页题]|加一道|change|modify|update|revise|reorder|add|remove|set|make|rename|edit|regenerate|rebuild)/i;
const GENERATE = /(?:regenerate|rebuild|redesign|design|create|make|build|generate|draft).{0,48}(?:survey|questionnaire)|(?:重新生成|重新设计|重新制作|设计|创建|生成|制作|编写|构建|做).{0,48}(?:问卷|调查)/i;
// Asking why something happened, or whether it has happened, is a question, whatever change it mentions.
const WHY = /(?:为什么|为啥|怎么回事|\bwhy\b|了(?:吗|么|没|没有)\s*$)/i;
const PAGE_COUNT = /(?:现在|当前)?有几[页题]|多少[页题]|page count|how many pages|how many questions/i;
const CONTINUE = /继续刚才|继续该项|继续之前那|切换到调整并执行|continue (?:the )?(?:last|previous|prior) (?:task|change|edit)|switch to adjust and (?:run|execute)/i;
// Making an analysis on the Results page ("生成分析" for a question, an analysis panel of several), or
// removing a saved one: the survey itself is not changed, so this is never a draft edit (in SP-Scheme
// mode a draft edit rewrites the page; "删掉性别那题的分析" must not be read as "delete the question").
const RESULTS_ANALYSIS = /(?:生成分析|AI\s*分析|分析面板|(?:做|加|添加|新增|增加|生成|创建|建|出|跑|点)(?:一下|一个|个|上|出)?[^，,。；;]{0,16}分析|(?:删除|删掉|删了|删|去掉|移除|拿掉|撤掉)[^，,。；;]{0,16}(?:分析|面板)|(?:分析|面板)[^，,。；;]{0,8}(?:删除|删掉|删了|去掉|移除|拿掉|撤掉)|analysis panel|(?:generate|create|add|make|run|build|do)\b[^.;]{0,40}\banalys[ei]s|(?:remove|delete|drop|get rid of)\b[^.;]{0,40}\b(?:analys[ei]s|panels?)\b|\banaly[sz]e\b)/i;
// …unless the clause is about wording on the page, or asks what such a thing is.
const NOT_RESULTS_ANALYSIS = /(?:改成|改为|换成|替换|文字|说明|是什么|什么是|怎么用|在哪|wording|\btext\b|\brename\b|what(?:'s| is)|where is)/i;
// The "Recruitment and short link" window: which platform participants come from (Prolific, CloudResearch
// Connect, another panel), how they are sent back, and the study's short link. Settings of the study,
// never part of the survey, so asking for them is never a draft edit ("做完问卷后跳回 Prolific" must not
// be read as "make a survey").
const RECRUITMENT = /(?:招募|招(?:人|被试|参与者)|Prolific|CloudResearch|见数|Credamo|(?:做完|答完|填完|完成|提交)(?:问卷|调查)?(?:之后|以后|后)?(?:再|就)?(?:自动)?(?:跳转|跳回|跳到|返回|回到)|(?:跳转|返回|回跳)链接|(?:参与者|被试|用户)\s*(?:ID|编号)[^，,。；;]{0,6}参数|\brecruit(?:ment|ing)?\b|completion (?:redirect|url|link)|(?:redirect|return) (?:link|url)|(?:sent?|redirect(?:ed)?|go|taken) back to (?:the )?(?:panel|platform))/i;
const SHORT_LINK = /(?:短链接|短链|短网址|自定义链接|链接[^，,。；;]{0,8}(?:太长|短一点|短一些|缩短|简短)|\bshort(?:er)?[ -]?(?:link|url)\b|\bcustom (?:link|url)\b|\bvanity (?:link|url)\b|\bshorten\b[^.;]{0,24}\b(?:link|url)\b)/i;
// …unless the clause is about wording on the page, asks what such a thing is, or asks for a survey to be made.
const NOT_RECRUITMENT = /(?:文字|文案|欢迎语|标题|题目|说明里|写上|写着|写一句|页面上|是什么|什么是|怎么用|在哪|wording|\btext\b|\btitle\b|\bsentence\b|what(?:'s| is)|where is)/i;
const MAKES_SURVEY = /(?:(?:重新)?(?:设计|创建|生成|制作|编写|构建)|做一?[个份])[^，,。；;]{0,48}(?:问卷|调查)|(?:regenerate|rebuild|redesign|design|create|build|generate|draft)\b.{0,48}\b(?:survey|questionnaire)/i;
const CURRENT_QUESTION = /(?:这道题|这题|当前题|这个标题|this question|this title|the current question)/i;
const THEME_OR_REQUIRED = /(?:主题色|主色|theme(?:\s*color)?|locale|语言|设为必答|设成必答|改为必答|make (?:it )?required|set (?:it )?required)/i;

function textOf(message) {
  return String(message || '').trim();
}

export function isExplanationOrNegation(message) {
  const text = textOf(message);
  return EXPLAIN.test(text) || NEGATE_WRITE.test(text);
}

export function isPageCountQuestion(message) {
  return PAGE_COUNT.test(textOf(message));
}

export function requestsContinuePriorTask(message) {
  return CONTINUE.test(textOf(message));
}

export function requestsPublishOrDelete(message) {
  const text = textOf(message);
  if (isExplanationOrNegation(text)) return false;
  return PUBLISH.test(text) || DELETE.test(text);
}

/** The message asks, in so many words, to publish now (and nowhere says to wait). */
export function asksToPublishNow(message) {
  const text = textOf(message);
  if (!text || PUBLISH_HOLD.test(text) || isExplanationOrNegation(text)) return false;
  return text
    .split(/[。！？?!\n;；，,]+|\.\s+|然后|并且?|同时|另外|之后|顺便|\s+\b(?:and then|then|and)\b\s+/gi)
    .map((piece) => piece.trim())
    .filter(Boolean)
    .some((piece) => PUBLISH_NOW_ZH.test(piece) || PUBLISH_NOW_ZH_READY.test(piece) || PUBLISH_NOW_EN.test(piece));
}

// The image library's own actions: a new folder, files moved into a folder or out of folders, an empty folder
// removed, the library tidied. The survey is not changed by any of them.
const MEDIA_ORGANIZE = /(?:(?:新建|创建|建立?|加|添加|增加)(?:一个|个|几个|两个|三个)?[^，,。；;]{0,16}(?:文件夹|目录)|(?:移到|移动|移进|移入|移至|挪到|挪进|放到|放进|放入|放在|搬到|搬进|归到|归入|归类|分到|分进|拖到|拖进|转移)[^，,。；;]{0,40}(?:文件夹|目录|根目录)|(?:文件夹|目录)[^，,。；;]{0,24}(?:移|挪|拿|搬)出|整理(?:一下|下)?[^，,。；;]{0,12}(?:图片库|媒体库|素材库|文件夹)|(?:图片库|媒体库|素材库)[^，,。；;]{0,12}整理|(?:删除?|删掉|去掉|移除)[^，,。；;图片照]{0,16}(?:文件夹|目录)(?![里中内下的])|(?:文件夹|目录)\s*[\w\-"“”'「」]{0,24}\s*(?:也|都|给|直接)?(?:删除?|删掉|去掉|移除)|\b(?:create|make|add)\b[^.;]{0,24}\bfolders?\b|\bnew folder\b|\b(?:move|put|sort|group)\b[^;]{0,80}\b(?:in|into|to|out of|under)\b[^.;]{0,40}\b(?:folders?|library root)\b|\b(?:organi[sz]e|tidy(?: up)?|clean up|sort out)\b[^.;]{0,30}\b(?:image|media) library\b|\b(?:remove|delete)\b (?:the |this |that |an? )?(?:empty )?folders?\b(?!'s| of| with))/i;
const NOT_MEDIA_ORGANIZE = /(?:怎么|如何|在哪|是什么|what(?:'s| is)|where is|how (?:do|can|to)\b)/i;

// Files deleted from the image library: said with the library, a folder, or a file's name. An image taken
// off one question or one page is a change to the survey, not to the library.
const MEDIA_FILE_EXT = '(?:jpe?g|png|webp|gif|avif|bmp|svg|mp4|webm|mov|mp3|wav|ogg)';
const MEDIA_DELETE_ZH = '(?:删除?|删掉|删了|删光|清空|清掉|清除)';
const MEDIA_DELETE_FILES = new RegExp([
  `(?:文件夹|目录|图片库|媒体库|素材库)[^，,。；;]{0,40}${MEDIA_DELETE_ZH}`,
  `${MEDIA_DELETE_ZH}[^，,。；;]{0,40}(?:文件夹|目录|图片库|媒体库|素材库)`,
  `${MEDIA_DELETE_ZH}[^，,。；;]{0,60}\\.${MEDIA_FILE_EXT}(?![A-Za-z0-9])`,
  `\\.${MEDIA_FILE_EXT}(?![A-Za-z0-9])[^，,。；;]{0,40}${MEDIA_DELETE_ZH}`,
  '\\b(?:delete|remove|erase|clear(?: out)?|empty|wipe|get rid of)\\b[^;]{0,80}\\b(?:folders?|(?:image|media|picture|photo) library)\\b',
  `\\b(?:delete|remove|erase|get rid of)\\b[^;]{0,80}\\.${MEDIA_FILE_EXT}\\b`,
].join('|'), 'i');
// "Do not delete …": nothing is asked for.
const KEEP_THE_FILES = /(?:不要|别|不用|不必|无需|勿|不能)[^，,。；;]{0,4}(?:删|清空|清掉|清除)|\b(?:do not|don't|dont|never|no need to)\b[^.;]{0,12}\b(?:delete|remove|erase|clear|empty|wipe)\b/i;
const ABOUT_A_QUESTION = /(?:第\s*[\d一二三四五六七八九十两]+\s*(?:道|个)?[题页屏]|[这那]一?道?题|题目|问题里|页面[上里中]|\b(?:question|page|screen)s?\b)/i;

// Going back to a version that was published before ("Version history → Restore"). The survey is not
// rewritten for it: the platform puts the kept version back.
const VERSION_WORD_ZH = '(?:版本|第\\s*[\\d一二三四五六七八九十两]+\\s*版|[上前]一?[个次]?版|旧版|原版|老版|v\\s*\\d+)';
const RESTORE_VERB_ZH = '(?:恢复|退回|回退|回滚|回到|还原|倒回|换回|改回|切回|退到|滚回|用回)';
const VERSION_RESTORE = new RegExp([
  `${RESTORE_VERB_ZH}[^，,。；;]{0,20}${VERSION_WORD_ZH}`,
  `${VERSION_WORD_ZH}[^，,。；;]{0,12}${RESTORE_VERB_ZH}`,
  '(?:撤销|撤回|取消)[^，,。；;]{0,8}(?:发布|上线)',
  '\\b(?:roll(?:ed)?\\s*back|restore|revert|go back|switch back|return)\\b[^.;]{0,40}\\b(?:versions?|v\\s*\\d+|release|published)\\b',
  '\\b(?:undo|take back|unpublish)\\b[^.;]{0,20}\\b(?:publish(?:ing|ed)?|release)\\b',
  '\\bunpublish\\b',
].join('|'), 'i');
const NOT_VERSION_RESTORE = /(?:怎么|如何|在哪|是什么|有哪些|有几个|what(?:'s| is| are)|which|where is|how (?:do|can|to|many)\b)/i;

// "Do not go back …": nothing is asked for.
const KEEP_THE_VERSION = /(?:不要|别|不用|不必|无需|勿|不能)[^，,。；;]{0,4}(?:恢复|退回|回退|回滚|回到|还原|撤销|撤回)|\b(?:do not|don't|dont|never|no need to)\b[^.;]{0,12}\b(?:roll\s*back|restore|revert|go back|unpublish)\b/i;

// A copy of the whole study as a new study. A question or a page that is duplicated is a change to the
// survey, and "copy the link" asks for no copy at all.
const STUDY_WORD_ZH = '(?:研究|问卷|项目|调查|实验|study)';
const STUDY_COPY = new RegExp([
  `(?:复制|拷贝|克隆|另存|备份)[^，,。；;]{0,10}${STUDY_WORD_ZH}`,
  `${STUDY_WORD_ZH}[^，,。；;]{0,10}(?:复制|拷贝|克隆|另存)(?:一份|一个|出来|成|为)`,
  `(?:复制|拷贝|克隆|另存)(?:出)?(?:一份|一个新的|个副本)`,
  `(?:做|建|弄|搞|来|留|存)(?:一)?[个份]?(?:副本|拷贝)`,
  `再(?:做|建|弄|来|要)(?:一)?[个份](?:一样|一模一样|相同|同样)的`,
  '\\b(?:duplicate|clone|copy)\\b[^.;]{0,30}\\b(?:study|survey|project|questionnaire|experiment)\\b',
  '\\b(?:make|create|need|want|give me)\\b[^.;]{0,20}\\b(?:a|another)\\s+(?:copy|duplicate|clone)\\b',
].join('|'), 'i');
const NOT_STUDY_COPY = /(?:怎么|如何|在哪|是什么|能不能|可不可以|what(?:'s| is)|where is|how (?:do|can|to)\b|链接|网址|link\b|url\b|完成码|\bcode\b|剪贴板|clipboard|粘贴|paste|第\s*[\d一二三四五六七八九十两]+\s*(?:道|个)?[题页屏]|[这那]一?(?:道|个)?[题页屏]|题目|选项|(?:图片?|照片|文件)[^，,。；;]{0,8}(?:复制|拷贝)|(?:复制|拷贝)[这那几些一]{0,2}[张个些]?(?:图片?|照片|文件)|\b(?:question|page|screen|option)s?\b|\b(?:duplicate|clone|copy)\b[^.;,]{0,12}\b(?:image|file|photo|picture)s?\b)/i;
const KEEP_ONE_STUDY = /(?:不要|别|不用|不必|无需|勿)[^，,。；;]{0,4}(?:复制|拷贝|克隆|另存)|\b(?:do not|don't|dont|never|no need to)\b[^.;]{0,12}\b(?:duplicate|clone|copy)\b/i;

/** The clause asks for a copy of this study as a new study. */
function asksStudyCopy(clause) {
  return STUDY_COPY.test(clause) && !NOT_STUDY_COPY.test(clause) && !KEEP_ONE_STUDY.test(clause);
}

// The study's collected responses as files ("export the data"). An export of the survey itself, of
// images or of a chart is something else, and so is a question about what the answers show.
const DATA_WORD_ZH = '(?:数据|答卷|回答|回复|结果|问卷结果|csv|excel|表格)';
const DATA_DOWNLOAD = new RegExp([
  `(?:下载|导出|导一下|导一份|打包|拿到|发我|发给我|给我)[^，,。；;]{0,12}${DATA_WORD_ZH}`,
  `${DATA_WORD_ZH}[^，,。；;]{0,12}(?:下载|导出|打包|发我|发给我|给我一份|导给我)`,
  '\\b(?:download|export)\\b[^.;]{0,30}\\b(?:data|dataset|responses?|results?|answers?|csv|spreadsheet)\\b',
  '\\b(?:data|dataset|responses?|results?|answers?)\\b[^.;]{0,20}\\b(?:as|to|in)\\s+(?:a\\s+)?(?:csv|excel|zip|file|spreadsheet)\\b',
  '\\b(?:give|send|get)\\s+me\\b[^.;]{0,20}\\b(?:data|dataset|csv|responses|raw data)\\b',
].join('|'), 'i');
const NOT_DATA_DOWNLOAD = /(?:看看|说明了?什么|怎么样|总结|解释|讲讲|图片|照片|图像|媒体|图表|分析图|模板|html|页面|网页|问卷文件|链接|二维码|images?\b|photos?\b|pictures?\b|media\b|charts?\b|figures?\b|template|\bpage\b|\blink\b|qr\b)/i;
const KEEP_THE_DATA = /(?:不要|别|不用|不必|无需|勿)[^，,。；;]{0,4}(?:下载|导出|打包)|\b(?:do not|don't|dont|never|no need to)\b[^.;]{0,12}\b(?:download|export)\b/i;

/** The clause asks for the study's responses as files. */
function asksDataDownload(clause) {
  return DATA_DOWNLOAD.test(clause) && !NOT_DATA_DOWNLOAD.test(clause) && !KEEP_THE_DATA.test(clause);
}

/** The clause asks to go back to an earlier published version (or to take back a publish). */
function asksVersionRestore(clause) {
  return VERSION_RESTORE.test(clause) && !NOT_VERSION_RESTORE.test(clause) && !KEEP_THE_VERSION.test(clause) && !MAKES_SURVEY.test(clause);
}

/** The clause asks for something in the image library: a folder added or removed, files moved, files deleted. */
function asksMediaLibrary(clause) {
  const asked = MEDIA_ORGANIZE.test(clause) || (MEDIA_DELETE_FILES.test(clause) && !ABOUT_A_QUESTION.test(clause));
  return asked && !NOT_MEDIA_ORGANIZE.test(clause) && !KEEP_THE_FILES.test(clause) && !MAKES_SURVEY.test(clause);
}

/** The clause asks for the recruitment platform (its code, its return link) or the study's short link to be set. */
function asksRecruitment(clause) {
  if (!RECRUITMENT.test(clause) && !SHORT_LINK.test(clause)) return false;
  return !NOT_RECRUITMENT.test(clause) && !MAKES_SURVEY.test(clause);
}

/** The clause asks to change the study's name, its description or its response limit. */
function asksStudySetting(clause) {
  if (RESPONSE_LIMIT.test(clause)) return DRAFT_ACTION.test(clause) || LIMIT_VALUE.test(clause);
  if (STUDY_RENAME.test(clause)) return !PAGE_THING.test(clause);
  return (PROJECT_META.test(clause) || STUDY_NAME.test(clause) || STUDY_DESCRIPTION.test(clause)) && DRAFT_ACTION.test(clause);
}

export function requestsDraftChange(message) {
  return classifyUserIntent(message).draftWrite;
}

function splitClauses(message) {
  return textOf(message)
    .split(/[。！？?\n]+|(?:(?<=\S)(?:然后|并且|同时|另外))|(?:;|；)/g)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** What one clause asks for: usually one thing, two for "change the title to X and publish it". */
function classifyClause(clause) {
  const kind = classifyClauseBase(clause);
  // "帮我发布" names nothing of the survey, so it read as a question; it is a request to publish.
  if (kind === 'answer' && asksToPublishNow(clause)) return ['publish'];
  if (kind === 'publish') {
    const rest = classifyClauseBase(clause, { publish: false });
    if (rest === 'draft_edit' || rest === 'project_meta' || rest === 'recruitment') return [rest, 'publish'];
  }
  // "把这些图放进 night 文件夹，让第二题只用 night 的图": the files are moved and the survey is changed.
  if (kind === 'media_library') {
    const rest = classifyClauseBase(clause.replace(MEDIA_ORGANIZE, ' ').replace(MEDIA_DELETE_FILES, ' '), { media: false });
    if (rest === 'draft_edit') return ['media_library', 'draft_edit'];
  }
  return kind ? [kind] : [];
}

function classifyClauseBase(clause, { publish = true, media = true } = {}) {
  if (!clause) return null;
  if (CONTINUE.test(clause)) return 'draft_edit';
  if (isExplanationOrNegation(clause) || WHY.test(clause)) return 'answer';
  if (media && asksMediaLibrary(clause)) return 'media_library';
  // Before "publish": "go back to the version published before" names publishing and asks for a restore.
  if (asksVersionRestore(clause)) return 'version_restore';
  if (asksStudyCopy(clause)) return 'study_copy';
  if (asksDataDownload(clause)) return 'data_download';
  if (DELETE.test(clause)) return 'delete';
  if (publish && PUBLISH.test(clause)) return 'publish';
  if (asksStudySetting(clause)) return 'project_meta';
  if (STUDY_RENAME.test(clause) && PAGE_THING.test(clause)) return 'draft_edit';
  if (asksRecruitment(clause)) return 'recruitment';
  if (GENERATE.test(clause)) return 'draft_edit';
  if (/(?:加一[页题]|加一道|知情同意|add (?:a )?(?:page|question))/i.test(clause)) {
    return 'draft_edit';
  }
  if (RESULTS_ANALYSIS.test(clause) && !NOT_RESULTS_ANALYSIS.test(clause)) return 'results_analysis';
  if (THEME_OR_REQUIRED.test(clause) && (DRAFT_ACTION.test(clause) || CURRENT_QUESTION.test(clause))) {
    return 'draft_edit';
  }
  if (CURRENT_QUESTION.test(clause) && DRAFT_ACTION.test(clause)) return 'draft_edit';
  if (DRAFT_ACTION.test(clause) && DRAFT_OBJECT.test(clause)) return 'draft_edit';
  if (PAGE_COUNT.test(clause) && !DRAFT_ACTION.test(clause)) return 'answer';
  if (PAGE_COUNT.test(clause)) return 'answer';
  return 'answer';
}

// The requests Studio's walk-through check sends to the Assistant when a page cannot be finished
// (the admin scan reads them too). They ask for one thing: fix the page.
const WALK_FIX_STARTS = [
  'The platform walked through the page',
  'The platform\'s automatic walk-through',
  'The platform pressed through the page',
  'With the files now in the media library',
  '平台像参与者一样把页面走了一遍',
  '平台用几组不同的选项',
  '平台自动把页面',
  '平台的自动试走',
  '平台把页面走到了提交',
  '按图片库现有的文件数',
];
export const isWalkFixRequest = (message) => {
  const text = String(message || '').trimStart();
  return WALK_FIX_STARTS.some((start) => text.startsWith(start));
};

/**
 * A round of comments handed to the AI (Studio's "hand all to the AI"). Each comment is the
 * researcher's own words about a place on the page, so they hold words that read as other asks
 * (production 2026-12-24: "下一步按钮改名叫“继续”" read as renaming the study; after the page was
 * changed the model was reminded of a setting it had not changed, and its last words said nothing
 * had been done). A round asks for the page to be changed, nothing else.
 */
export const isNotesRound = (message) => /^(?:Please change the page for these \d+ notes\.|请按下面 \d+ 条批注修改页面。)/.test(String(message || '').trimStart());
/** The message points at things on the page (the line Studio adds for "point it out to the AI"). */
export const pointsAtPage = (message) => /(?:^|\n)\[(?:指着页面上的：|Pointing at: )[^\n]+\]\s*$/.test(String(message || ''));

export function classifyUserIntent(message, assistantMode = 'agent') {
  const text = textOf(message);
  // A walk-through fix request names screens, the contents (目录) and the media it met: words that
  // would read as other asks (seen 2026-12-23: "目录第 7 屏" read as organising the image library,
  // and the reply after the fix talked about the library). It asks for the page to be fixed, nothing else.
  const walkFix = isWalkFixRequest(text) || isNotesRound(text);
  // What is pointed at is on the page: "rename it", "its name" are about that thing, not about the study.
  const pointed = pointsAtPage(text);
  const continuePrior = !walkFix && requestsContinuePriorTask(text);
  const clauses = walkFix ? [] : splitClauses(text);
  const parts = walkFix ? ['draft_edit'] : (clauses.length ? clauses : [text]).flatMap(classifyClause).filter(Boolean);
  const unique = [...new Set(parts)];
  const explanation = !walkFix && isExplanationOrNegation(text);
  const pageCount = isPageCountQuestion(text);
  let goals = unique;
  if (pointed && goals.includes('project_meta')) goals = [...new Set(goals.map((goal) => (goal === 'project_meta' ? 'draft_edit' : goal)))];
  if (continuePrior && !goals.includes('draft_edit')) goals = ['draft_edit', ...goals];
  if (explanation) {
    goals = goals.map((goal) => (goal === 'publish' || goal === 'delete' || goal === 'draft_edit' || goal === 'results_analysis' || goal === 'recruitment' || goal === 'media_library' || goal === 'version_restore' || goal === 'study_copy' || goal === 'data_download'
      ? 'answer'
      : goal));
  }
  // "把标题改成 X，发布": one clause, a change and a request to publish.
  // A restore publishes the restored version by itself: "restore v2 and publish" asks for one thing.
  const versionRestore = goals.includes('version_restore');
  if (versionRestore) goals = goals.filter((goal) => goal !== 'publish');
  const publishNow = !walkFix && !explanation && !versionRestore && asksToPublishNow(text);
  if (publishNow && !goals.includes('publish')) goals = [...goals, 'publish'];
  if (!goals.length) goals = ['answer'];
  const mixed = goals.length > 1;
  const primary = goals.find((goal) => goal !== 'answer') || goals[0];
  const draftWrite = goals.includes('draft_edit');
  const publishOrDelete = goals.includes('publish') || goals.includes('delete');
  const projectMeta = goals.includes('project_meta');
  const write = draftWrite || publishOrDelete || projectMeta;
  return {
    goal: mixed ? 'mixed' : primary,
    goals,
    mixed,
    write,
    draftWrite,
    projectMeta,
    // Asks for an analysis to be made on the Results page; the survey is not changed.
    resultsAnalysis: goals.includes('results_analysis'),
    // Asks for the recruitment platform or the short link to be set; the survey is not changed.
    recruitment: goals.includes('recruitment'),
    // Asks for something in the image library (a folder, files moved or deleted); the survey is not changed.
    mediaLibrary: goals.includes('media_library'),
    // Asks to go back to an earlier published version; the platform restores it, the survey is not rewritten.
    versionRestore,
    // Asks for a copy of this study as a new study; this study is not changed.
    studyCopy: goals.includes('study_copy'),
    // Asks for the collected responses as files; the platform offers the download, nothing is changed.
    dataDownload: goals.includes('data_download'),
    publishOrDelete,
    publish: goals.includes('publish'),
    // Asked in so many words to publish now: done without asking again.
    publishNow,
    delete: goals.includes('delete'),
    continuePrior,
    pageCount,
    explanation,
    readOnly: assistantMode === 'question'
      ? !continuePrior
      : (!write || (pageCount && !draftWrite && !publishOrDelete && !projectMeta)),
  };
}

export function annotateHistoryForModel(messages = []) {
  return (messages || []).filter((item) => item?.content).map((item) => {
    if (item.role !== 'user') {
      return {
        role: item.role,
        content: String(item.content).slice(0, 4000),
      };
    }
    const status = item.metadata?.taskStatus
      || (item.metadata?.questionModeWriteRefused ? 'rejected' : 'unknown');
    return {
      role: 'user',
      content: `[Prior task — ${status}. Background only. Do not execute this request unless the current message explicitly continues it.]\n${item.content}`,
    };
  });
}

export function currentTaskMessage(message, intent = classifyUserIntent(message)) {
  const goals = (intent.goals || [intent.goal || 'answer']).join(', ');
  return `[Current task — this is the only request to execute now. Goals: ${goals}.]\n${textOf(message)}`;
}

export function initialLoadingStatus(assistantMode, intent = {}) {
  if (assistantMode === 'question' || intent.readOnly || (!intent.draftWrite && !intent.projectMeta && !intent.publishOrDelete && !intent.write)) {
    return 'Looking up the current settings…';
  }
  if (assistantMode === 'adjust') return 'Preparing the edit…';
  if (assistantMode === 'generate') return 'Designing the survey…';
  return 'Working on your request…';
}

export function summarizeWorkingCopy(focus = {}) {
  const copy = focus.workingCopy && typeof focus.workingCopy === 'object' ? focus.workingCopy : null;
  const page = focus.pageWorkingCopy && typeof focus.pageWorkingCopy === 'object' ? focus.pageWorkingCopy : null;
  if (!(focus.dirty || focus.pageDirty || focus.hasUnsavedChanges) || (!copy && !page)) return '';
  const fields = ['name', 'title', 'type', 'isRequired', 'description']
    .map((key) => (copy?.[key] != null && copy[key] !== '' ? `question.${key}=${String(copy[key]).slice(0, 120)}` : ''))
    .filter(Boolean);
  const complex = ['dimensions', 'choices', 'rows', 'columns', 'scaleMin', 'scaleMax', 'scaleStep', 'rateMin', 'rateMax', 'imageCount', 'imageSelectionMode', 'mediaAssignmentMode', 'mediaFolders', 'trialCount', 'budget'];
  complex.forEach((key) => {
    if (copy?.[key] == null) return;
    const raw = typeof copy[key] === 'object' ? JSON.stringify(copy[key]) : String(copy[key]);
    if (raw && raw !== '[]' && raw !== '{}') fields.push(`question.${key}=${raw.slice(0, 400)}`);
    else fields.push(`question.${key}=${raw}`);
  });
  if (page?.title) fields.push(`page.title=${String(page.title).slice(0, 120)}`);
  if (page?.description) fields.push(`page.description=${String(page.description).slice(0, 120)}`);
  if (page?.name) fields.push(`page.name=${String(page.name).slice(0, 80)}`);
  if (!fields.length) return '';
  return `\nUnsaved editor working copy (NOT saved; do not persist unless the user explicitly asks to save):\n- ${fields.join('\n- ')}`;
}
