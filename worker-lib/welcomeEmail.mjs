/**
 * One welcome email right after sign-up, saying how to reach the team.
 *
 * Supabase "Confirm email" is off on purpose, so Supabase sends nothing at sign-up. The browser
 * calls POST /api/welcome-email once the new account is signed in; the Worker checks the account
 * really is new (made in the last 30 minutes) and has not had the email yet (app_metadata
 * welcome_email_at, which only the service role can write), marks it, then sends through Resend.
 * Sent from no-reply@, replies go to contact@. Nothing here ever blocks sign-up.
 */

import { emailLayout, emailLink, escapeHtml, EMAIL_CONTACT } from './emailLayout.mjs';

export const WELCOME_FROM = 'SP-Survey <no-reply@sp-survey.org>';
export const WELCOME_REPLY_TO = 'contact@sp-survey.org';
const NEW_ACCOUNT_MS = 30 * 60 * 1000;
const SITE = 'https://sp-survey.org';

/** The email in one language: Chinese for a Chinese interface, English otherwise. */
export function welcomeEmail({ language = 'en' } = {}) {
  const zh = /^zh/i.test(String(language || ''));
  const lines = zh
    ? {
      subject: '欢迎使用 SP-Survey',
      hello: '欢迎使用 SP-Survey',
      start: '在工作台里用一句话描述你的研究，AI 会帮你做出第一版问卷。也可以从模板库里挑一个已发表研究的问卷直接改。',
      open: '打开工作台',
      contact: '有任何问题或想法，直接回复这封邮件就能找到我们，或写信到',
      forumLead: '也可以在论坛提问：',
      sign: 'SP-Survey 团队',
      reason: '你收到这封邮件，是因为你刚在 sp-survey.org 注册了账号。只发这一次。',
    }
    : {
      subject: 'Welcome to SP-Survey',
      hello: 'Welcome to SP-Survey',
      start: 'Describe your study in a sentence in Studio and the AI drafts the first version of your survey. Or start from a template of a published study and change it.',
      open: 'Open Studio',
      contact: 'Questions or ideas? Just reply to this email to reach us, or write to',
      forumLead: 'You can also ask in the forum: ',
      sign: 'The SP-Survey team',
      reason: 'You received this email because you just signed up at sp-survey.org. We only send it once.',
    };
  const studio = `${SITE}/studio`;
  const forum = `${SITE}/forum`;
  const text = [lines.hello, '', lines.start, studio, '', `${lines.contact} ${EMAIL_CONTACT}`, `${lines.forumLead}${forum}`, '', lines.sign].join('\n');
  const html = emailLayout({
    language: zh ? 'zh' : 'en',
    preheader: lines.start,
    heading: lines.hello,
    paragraphs: [escapeHtml(lines.start)],
    button: { label: lines.open, url: studio },
    after: [
      `${escapeHtml(lines.contact)} ${emailLink(`mailto:${EMAIL_CONTACT}`, EMAIL_CONTACT)}${zh ? '。' : '.'}`,
      `${escapeHtml(lines.forumLead)}${emailLink(forum, 'sp-survey.org/forum')}`,
    ],
    reason: lines.reason,
  });
  return { subject: lines.subject, text, html };
}

function supabaseRoot(env) {
  return String(env.SUPABASE_URL || env.REACT_APP_SUPABASE_URL || '').replace(/\/+$/, '');
}

/**
 * Send the welcome email to `user` (the signed-in caller, from getUserFromBearer) once.
 * Answers { sent, reason? }; never throws.
 */
export async function sendWelcomeEmail(env, { user, language, now = Date.now(), fetchImpl = fetch }) {
  if (!user?.id || !user.email) return { sent: false, reason: 'no-user' };
  if (!env?.RESEND_API_KEY) return { sent: false, reason: 'no-mail-key' };
  const created = Date.parse(user.created_at || '');
  if (!Number.isFinite(created) || now - created > NEW_ACCOUNT_MS) return { sent: false, reason: 'not-new' };
  if (user.app_metadata?.welcome_email_at) return { sent: false, reason: 'already-sent' };
  const root = supabaseRoot(env);
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!root || !key) return { sent: false, reason: 'no-service-role' };
  try {
    // Mark first, so a second call (double click, two tabs) does not send twice.
    const mark = await fetchImpl(`${root}/auth/v1/admin/users/${encodeURIComponent(user.id)}`, {
      method: 'PUT',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ app_metadata: { ...(user.app_metadata || {}), welcome_email_at: new Date(now).toISOString() } }),
    });
    if (!mark.ok) return { sent: false, reason: `mark-${mark.status}` };
    const { subject, text, html } = welcomeEmail({ language });
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: WELCOME_FROM, to: [user.email], reply_to: WELCOME_REPLY_TO, subject, text, html }),
    });
    if (!res.ok) return { sent: false, reason: `mail-${res.status}` };
    return { sent: true };
  } catch {
    return { sent: false, reason: 'mail-failed' };
  }
}
