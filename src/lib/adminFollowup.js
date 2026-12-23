import { supabase } from './supabase';
import { tr } from './adminLang';

// 平台管理 → 用户 → 下一步: who to contact next and what to do.
// The whole SOP is fixed rules on the account's own data plus the admin's
// follow-up record (admin_user_followups in supabase/admin_users.sql).
// Nothing here is guessed by a model.

/**
 * The road from sign-up to a published paper. `cooldown` = days before the
 * same stage asks again after a contact (Infinity = once). `priority` 1 is
 * the most urgent (closest to a paper).
 */
export const STAGES = [
  {
    key: 'new', phase: 'early', priority: 3, cooldown: Infinity,
    get phaseLabel() { return tr('前期', 'Early'); },
    get label() { return tr('新注册', 'New'); },
    get when() { return tr('注册 14 天内，还没有项目', 'Signed up in the last 14 days, no project yet'); },
    get todo() { return tr('发欢迎：问研究题目，给一个最接近的模板，告诉他在首页对 AI 说一句话就能出第一版。', 'Welcome: ask about their research, point to the closest template, tell them one sentence to the AI on the homepage makes a first version.'); },
  },
  {
    key: 'building', phase: 'early', priority: 2, cooldown: 14,
    get phaseLabel() { return tr('前期', 'Early'); },
    get label() { return tr('搭问卷', 'Building'); },
    get when() { return tr('有项目、没发布，2–45 天没动静', 'Has a project, not published, quiet for 2–45 days'); },
    get todo() { return tr('先展开他的项目看一眼，再问卡在哪一步：缺图片教上传，页面有问题帮修，想发布就教发布。', 'Open their project first, then ask where they are stuck: no images → how to upload, page problem → help fix, ready → how to publish.'); },
  },
  {
    key: 'waiting', phase: 'middle', priority: 2, cooldown: 7,
    get phaseLabel() { return tr('中期', 'Middle'); },
    get label() { return tr('等回答', 'Waiting'); },
    get when() { return tr('已发布、真实回答不到 5 份，2 天以上没动静', 'Published, fewer than 5 real responses, quiet for 2+ days'); },
    get todo() { return tr('帮他发出去：确认链接能打开，建议招募渠道（Prolific、见数、问卷星、朋友圈），提醒先自己试填一份。', 'Help them launch: check the link opens, suggest recruiting channels (Prolific, social media), remind them to test-fill once.'); },
  },
  {
    key: 'collecting', phase: 'middle', priority: 1, cooldown: 30,
    get phaseLabel() { return tr('中期', 'Middle'); },
    get label() { return tr('收数据中', 'Collecting'); },
    get when() { return tr('至少 5 份真实回答，最近一份在 14 天内', 'At least 5 real responses, the latest within 14 days'); },
    get todo() { return tr('问目标样本量和截止时间；看一眼数据质量（太快、重复）；告诉他结果页能直接出图和导出。', 'Ask the target sample and deadline; glance at data quality (too fast, duplicates); tell them Results makes charts and exports.'); },
  },
  {
    key: 'ended', phase: 'late', priority: 1, cooldown: 30,
    get phaseLabel() { return tr('后期', 'Late'); },
    get label() { return tr('数据收完', 'Data done'); },
    get when() { return tr('至少 5 份真实回答，最近一份在 14 天前', 'At least 5 real responses, the latest more than 14 days ago'); },
    get todo() { return tr('帮他把数据用起来：导出数据包、Methods 段落和图；问打算投哪里、用下来的感受。开始写了就把论文进展改成「写作中」。', 'Help them use the data: dataset package, Methods text and figures; ask where they will publish and how it went. Once writing, set paper progress to “Writing”.'); },
  },
  {
    key: 'writing', phase: 'paper', priority: 1, cooldown: 30,
    get phaseLabel() { return tr('论文', 'Paper'); },
    get label() { return tr('写论文', 'Writing'); },
    get when() { return tr('论文进展是「写作中」或「已投稿」', 'Paper progress is “Writing” or “Submitted”'); },
    get todo() { return tr('每月问一次进展；提醒引用 SP-Survey 平台论文（首页「引用」按钮）。投稿、发表后改论文进展。', 'Ask monthly how it goes; remind them to cite the SP-Survey paper (Cite button on the homepage). Update paper progress when submitted or published.'); },
  },
  {
    key: 'published', phase: 'paper', priority: 1, cooldown: Infinity,
    get phaseLabel() { return tr('论文', 'Paper'); },
    get label() { return tr('论文已发表', 'Published'); },
    get when() { return tr('论文进展是「已发表」', 'Paper progress is “Published”'); },
    get todo() { return tr('闭环：论文加进论文库、做成模板、发一条 News，请他转发。都做完把论文进展改成「已闭环」。', 'Close the loop: add the paper to the library, make it a template, post News, ask them to share. Then set paper progress to “Closed”.'); },
  },
  {
    key: 'closed', phase: 'paper', priority: 9, cooldown: Infinity,
    get phaseLabel() { return tr('完成', 'Done'); },
    get label() { return tr('已闭环', 'Closed'); },
    get when() { return tr('论文进展是「已闭环」', 'Paper progress is “Closed”'); },
    get todo() { return tr('不用再做什么。', 'Nothing left to do.'); },
  },
];

/** Fewer real responses than this are most likely the researcher's own tries, not data. */
export const MIN_RESPONSES = 5;
/** Quiet longer than this: not asked any more (except the paper stages, which the admin sets). */
export const COLD_DAYS = 120;

const BY_KEY = Object.fromEntries(STAGES.map((s) => [s.key, s]));
export const stageByKey = (key) => BY_KEY[key] || null;

export const PAPER = [
  { key: 'none', get label() { return tr('还没有', 'Not yet'); } },
  { key: 'writing', get label() { return tr('写作中', 'Writing'); } },
  { key: 'submitted', get label() { return tr('已投稿', 'Submitted'); } },
  { key: 'published', get label() { return tr('已发表', 'Published'); } },
  { key: 'closed', get label() { return tr('已闭环', 'Closed'); } },
];

const DAY = 24 * 60 * 60 * 1000;
const days = (from, now) => {
  const t = from ? new Date(from).getTime() : NaN;
  return Number.isFinite(t) ? Math.floor((now - t) / DAY) : null;
};

/** Which stage of the road this account is on (see STAGES). */
export function stageOf(row, now = Date.now()) {
  const paper = row.followup?.paper_status || 'none';
  if (paper === 'closed') return BY_KEY.closed;
  if (paper === 'published') return BY_KEY.published;
  if (paper === 'writing' || paper === 'submitted') return BY_KEY.writing;
  if (row.responses >= MIN_RESPONSES) {
    const since = days(row.lastResponse, now);
    return since != null && since <= 14 ? BY_KEY.collecting : BY_KEY.ended;
  }
  if (row.published > 0) return BY_KEY.waiting;
  if (row.projects > 0) return BY_KEY.building;
  return BY_KEY.new;
}

/**
 * Whether this account needs a contact now.
 * → { state: 'due' | 'waiting' | 'muted' | 'none', stage, nextAt? }
 * 'waiting' = contacted at this stage, asks again on `nextAt`.
 */
export function followupState(row, now = Date.now()) {
  const stage = stageOf(row, now);
  const f = row.followup || {};
  if (f.muted) return { state: 'muted', stage };
  if (stage.key === 'closed') return { state: 'none', stage };
  if (stage.phase !== 'paper' && row.idle != null && row.idle > COLD_DAYS) return { state: 'none', stage };
  // Stage conditions (when is this stage worth a message at all).
  const signedUp = days(row.signedUp, now);
  if (stage.key === 'new' && (signedUp == null || signedUp > 14)) return { state: 'none', stage };
  if ((stage.key === 'building' || stage.key === 'waiting') && (row.idle == null || row.idle < 2 || (stage.key === 'building' && row.idle > 45))) {
    return { state: 'none', stage };
  }
  if (f.contacted_at && f.contacted_stage === stage.key) {
    if (stage.cooldown === Infinity) return { state: 'waiting', stage, nextAt: null };
    const next = new Date(new Date(f.contacted_at).getTime() + stage.cooldown * DAY);
    if (next.getTime() > now) return { state: 'waiting', stage, nextAt: next.toISOString().slice(0, 10) };
  }
  return { state: 'due', stage };
}

/** The 下一步 list: due first by priority, then closest to a paper, then most responses, then most recent. */
export function nextSteps(rows, now = Date.now()) {
  const order = STAGES.map((s) => s.key);
  const all = rows.map((row) => ({ row, ...followupState(row, now) }));
  const due = all.filter((x) => x.state === 'due').sort((a, b) => (a.stage.priority - b.stage.priority)
    || (order.indexOf(b.stage.key) - order.indexOf(a.stage.key))
    || (b.row.responses - a.row.responses)
    || ((a.row.idle ?? 1e9) - (b.row.idle ?? 1e9)));
  const waiting = all.filter((x) => x.state === 'waiting')
    .sort((a, b) => String(a.nextAt || '9999').localeCompare(String(b.nextAt || '9999')));
  const muted = all.filter((x) => x.state === 'muted');
  const byStage = Object.fromEntries(STAGES.map((s) => [s.key, all.filter((x) => x.stage.key === s.key).length]));
  return { due, waiting, muted, byStage };
}

const ZH_MAIL = /@(qq|163|126|sina|sohu|foxmail|yeah|139|aliyun)\.(com|cn)$|\.cn$/i;

/** A short message to start from, in Chinese for Chinese mailboxes, else English. */
export function messageFor(row, stage) {
  const zh = ZH_MAIL.test(row.email || '');
  const project = row.projectList?.[0]?.name || '';
  const p = project ? (zh ? `「${project}」` : `“${project}”`) : (zh ? '你的问卷' : 'your study');
  const n = row.responses;
  const text = {
    new: [
      '你好，我是 SP-Survey 的杨斯捷。看到你刚注册，想问一下你在做什么方向的研究？我可以帮你找一个最接近的模板，或者帮你把第一版问卷搭起来。',
      "Hi, I'm Sijie Yang from SP-Survey. I saw you just signed up — what is your research about? I'm happy to point you to the closest template or help you set up a first version.",
    ],
    building: [
      `你好，我是 SP-Survey 的杨斯捷。看到你在搭${p}，进展还顺利吗？如果卡在图片、题目或者发布，告诉我，我帮你看。`,
      `Hi, I'm Sijie Yang from SP-Survey. I saw you are building ${p} — how is it going? If you are stuck on images, questions or publishing, let me know and I'll take a look.`,
    ],
    waiting: [
      `你好，${p}已经发布了，链接可以正常打开。需要招募渠道或者分享文案的话，我可以帮忙。`,
      `Hi, ${p} is published and the link works. If you need recruiting channels or a text to share it, I'm happy to help.`,
    ],
    collecting: [
      `你好，${p}已经收到 ${n} 份回答了，进展不错！目标样本量大概多少？结果页可以直接看分析、导出数据，有问题随时找我。`,
      `Hi, ${p} already has ${n} responses — nice progress! What sample size are you aiming for? The Results page shows the analysis and exports the data; ask me anytime.`,
    ],
    ended: [
      `你好，${p}的数据好像收得差不多了（${n} 份）。需要帮忙导出、做分析或者写 Methods 吗？也很想听听你用下来的感受。`,
      `Hi, data collection for ${p} seems done (${n} responses). Would help with exporting, analysis or the Methods section be useful? I'd also love to hear how it went.`,
    ],
    writing: [
      '你好，论文进展怎么样了？如果用到了 SP-Survey，麻烦引用我们的平台论文（网站首页有「引用」按钮）。发表了告诉我，我们可以收进论文库。',
      "Hi, how is the paper going? If SP-Survey helped, please cite our platform paper (Cite button on the homepage). Tell me when it's out and we'll add it to the library.",
    ],
    published: [
      '恭喜论文发表！我们想把它收进 SP-Survey 论文库，并做成模板让大家复现，你看可以吗？',
      "Congratulations on the paper! We'd love to add it to the SP-Survey library and turn it into a template others can reuse — would that be OK?",
    ],
  }[stage.key];
  return text ? text[zh ? 0 : 1] : '';
}

export async function setUserFollowup(userId, action, value) {
  if (!supabase) return { data: null, error: tr('Supabase 未配置', 'Supabase is not configured') };
  const { data, error } = await supabase.rpc('set_user_followup', { p_user_id: userId, p_action: action, p_value: String(value ?? '') });
  return error ? { data: null, error: error.message || String(error) } : { data, error: null };
}
