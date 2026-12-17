/**
 * A blank study (no page, no question, no file in the media library) and a
 * message that says nothing about it ("帮我做个问卷",
 * "make a survey", "你好"): there is nothing to build from, and a model left
 * to it writes a generic form a minute later. The platform answers at once
 * instead, with one short question and three ready-made starts the
 * researcher can press (as a chat assistant asks one question when it must).
 */

const STRIP = /[\s,.!?;:，。！？；：、~…'"“”‘’()（）[\]【】]+/g;

const CONTENT_FREE_ZH = /^(?:请|麻烦|能不能|可以|帮忙)?(?:你)?(?:帮我|给我|替我|帮忙)?(?:做|建|写|生成|设计|创建|新建|搞|弄|出|来)(?:一下)?(?:一个|一份|个|份|一套)?(?:新的)?(?:问卷|调查|调查问卷|研究|实验|survey)(?:吧|呗|一下|好吗|可以吗)?$/i;
const CONTENT_FREE_EN = /^(?:please|pls|can you|could you)?(?:help me)?(?:make|create|build|design|write|generate|start|do)(?:me)?(?:a|an|my)?(?:new)?(?:survey|questionnaire|study|experiment)(?:please|for me)?$/i;
const GREETING = /^(?:你好|您好|嗨|哈喽|在吗|在不在|hi|hello|hey|start|开始|test|测试)$/i;

/** The message gives nothing to build a study from. */
export function isContentFreeRequest(message) {
  const flat = String(message || '').toLowerCase().replace(STRIP, '');
  if (!flat || flat.length > 24) return false;
  return CONTENT_FREE_ZH.test(flat) || CONTENT_FREE_EN.test(flat) || GREETING.test(flat);
}

const STARTS = {
  zh: [
    '参与者两两比较街景照片，选出哪一张看起来更安全，一共 20 组，最后问年龄和性别。',
    '给参与者看 12 张公园照片，每张按 1–7 分评价舒适程度和想不想去，最后问多久去一次公园。',
    '每次给参与者看同一条街改造前和改造后的两张照片，选更喜欢哪一张，一共 8 组。',
  ],
  en: [
    'Participants compare two street photos at a time and pick the one that looks safer, 20 pairs, then age and gender.',
    'Show 12 park photos; participants rate each on comfort and on wanting to go there (1–7), then how often they visit parks.',
    'Show the same street before and after a redesign; participants pick the one they prefer, 8 pairs.',
  ],
};

/** The reply: one question, and three starts the researcher can press. */
export function openingReply(message, language = '') {
  // The researcher's own words decide the language; a bare "hi" or "test" follows the interface.
  const text = String(message || '');
  const flat = text.toLowerCase().replace(STRIP, '');
  const zh = /[一-鿿]/.test(text) || (!CONTENT_FREE_EN.test(flat) && /^zh/i.test(String(language || '')));
  return {
    content: zh
      ? '想做什么研究？说一句就行：参与者看什么（比如街景、公园、室内照片），回答什么（打分、两两比较、选图、问卷题）。也可以点下面一个例子直接开始，之后随时再改。'
      : 'What would you like to study? One sentence is enough: what participants look at (street views, parks, interiors) and what they answer (ratings, pairwise choices, picking images, questions). Or press one of these to start, and change it afterwards.',
    suggestions: STARTS[zh ? 'zh' : 'en'],
  };
}
