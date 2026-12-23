/**
 * One welcome email right after sign-up, saying how to reach the team.
 *
 * Supabase "Confirm email" is off on purpose, so Supabase sends nothing at sign-up. The browser
 * calls POST /api/welcome-email once the new account is signed in; the Worker checks the account
 * really is new (made in the last 30 minutes) and has not had the email yet (app_metadata
 * welcome_email_at, which only the service role can write), marks it, then sends through Resend.
 * Sent from no-reply@, replies go to contact@. Nothing here ever blocks sign-up.
 */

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
      hello: '你好，欢迎注册 SP-Survey！',
      start: '在工作台里用一句话描述你的研究，AI 会帮你做出第一版问卷：',
      open: '打开工作台',
      contact: '使用中有任何问题或想法，直接回复这封邮件，或写信到 contact@sp-survey.org，我们会尽快回复。也可以在论坛提问：',
      sign: 'SP-Survey 团队',
    }
    : {
      subject: 'Welcome to SP-Survey',
      hello: 'Hi, and welcome to SP-Survey!',
      start: 'Describe your study in a sentence in Studio and the AI drafts the first version of your survey:',
      open: 'Open Studio',
      contact: 'Questions or ideas? Just reply to this email or write to contact@sp-survey.org and we will get back to you. You can also ask in the forum:',
      sign: 'The SP-Survey team',
    };
  const studio = `${SITE}/studio`;
  const forum = `${SITE}/forum`;
  const text = [lines.hello, '', lines.start, studio, '', lines.contact, forum, '', lines.sign].join('\n');
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:1.6;color:#222;max-width:520px">
<p>${lines.hello}</p>
<p>${lines.start}</p>
<p><a href="${studio}" style="display:inline-block;padding:10px 18px;background:#1976d2;color:#fff;border-radius:8px;text-decoration:none;font-weight:600">${lines.open}</a></p>
<p>${lines.contact.replace('contact@sp-survey.org', '<a href="mailto:contact@sp-survey.org">contact@sp-survey.org</a>')} <a href="${forum}">${forum.replace('https://', '')}</a></p>
<p>${lines.sign}</p>
</div>`;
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
