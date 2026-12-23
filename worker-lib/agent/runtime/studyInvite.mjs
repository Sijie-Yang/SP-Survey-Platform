import { supabaseRest } from '../../supabaseUserClient.mjs';
import { emailLayout, escapeHtml } from '../../emailLayout.mjs';

/**
 * Invite someone to a study by email, and tell them by email.
 *
 * - The email has an account: they are added the way the editor's invite always did (the
 *   add_project_collaborator procedure, as the owner), then get a short email from the platform
 *   (Resend, when RESEND_API_KEY is set on the Worker) with a link to the study.
 * - No account uses the email yet: Supabase Auth invites them (its own "invite" email, sent
 *   through the same SMTP the sign-up and password emails use); the link lets them choose a
 *   password and then opens the study. They are added to the study at once.
 *
 * The invite itself never fails because an email could not be sent: the answer says whether one
 * went out (`emailed`), so the owner can send the link another way.
 */

const FROM = 'SP-Survey <no-reply@sp-survey.org>';
// Replies to an invite reach the team mailbox instead of the send-only address.
const REPLY_TO = 'contact@sp-survey.org';
const NO_ACCOUNT = /no account for that email/i;

export function cleanInviteEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254 ? email : '';
}

/**
 * The email for someone who already has an account, in one language: the one the inviter was using
 * (Chinese for a Chinese interface, English otherwise). Names go in 「」 / “”, never in plain ASCII
 * quotes, which some mail apps show as &#34;.
 */
export function inviteEmail({ inviter, study, link, language = 'en' }) {
  const zh = /^zh/i.test(String(language || ''));
  const who = inviter || (zh ? '有人' : 'Someone');
  const name = study || (zh ? '一个研究' : 'a study');
  const subject = zh ? `${who} 邀请你一起编辑「${name}」` : `${who} invited you to “${name}”`;
  const line = zh
    ? `${who} 邀请你在 SP-Survey 上一起编辑研究「${name}」。`
    : `${who} invited you to work on the study “${name}” on SP-Survey.`;
  const action = zh ? '打开研究' : 'Open the study';
  const text = `${line}\n${zh ? '打开：' : 'Open it: '}${link}`;
  const html = emailLayout({
    language: zh ? 'zh' : 'en',
    preheader: line,
    heading: zh ? '邀请你一起编辑研究' : 'You are invited to a study',
    paragraphs: [escapeHtml(line)],
    button: { label: action, url: link },
    after: [`<span style="color:#8a8a8a;font-size:13px">${zh ? '按钮打不开时，复制这个链接：' : 'If the button does not open, copy this link: '}${escapeHtml(link)}</span>`],
    reason: zh ? '你收到这封邮件，是因为有人在 sp-survey.org 用你的邮箱邀请了你。' : 'You received this email because someone invited your address on sp-survey.org.',
  });
  return { subject, text, html };
}

export async function sendInviteEmail(env, { to, inviter, study, link, language, fetchImpl = fetch }) {
  if (!env?.RESEND_API_KEY) return { sent: false, reason: 'no-mail-key' };
  const { subject, text, html } = inviteEmail({ inviter, study, link, language });
  try {
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [to], reply_to: REPLY_TO, subject, text, html }),
    });
    if (!res.ok) return { sent: false, reason: `mail-${res.status}` };
    return { sent: true };
  } catch {
    return { sent: false, reason: 'mail-failed' };
  }
}

function supabaseRoot(env) {
  return String(env.SUPABASE_URL || env.REACT_APP_SUPABASE_URL || '').replace(/\/+$/, '');
}

/** Supabase Auth's own invite: makes the account and sends its invite email. */
async function inviteNewAccount(env, { email, redirectTo, fetchImpl = fetch }) {
  const root = supabaseRoot(env);
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!root || !key) throw Object.assign(new Error('Invites need the Supabase service key on the Worker.'), { status: 500 });
  const res = await fetchImpl(`${root}/auth/v1/invite?redirect_to=${encodeURIComponent(redirectTo)}`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.id) {
    const message = data?.msg || data?.message || data?.error_description || `invite failed (${res.status})`;
    throw Object.assign(new Error(message), { status: res.status === 429 ? 429 : 502, code: 'INVITE_FAILED' });
  }
  return data;
}

/**
 * @param {object} p
 * @param {string} p.projectId
 * @param {string} p.email
 * @param {{ id: string }} p.user          the owner (signed in)
 * @param {string} p.accessToken           the owner's token (the add procedure checks ownership itself)
 * @param {string} p.inviter               the owner's name for the email
 * @param {string} p.origin                the site the links point to
 * @param {string} [p.language]           the inviter's interface language: the email's language
 */
export async function inviteToStudy(env, { projectId, email: rawEmail, user, accessToken, inviter, origin, language }, { rest = supabaseRest, fetchImpl = fetch } = {}) {
  const email = cleanInviteEmail(rawEmail);
  if (!email) throw Object.assign(new Error('enter a valid email'), { status: 400 });
  const rows = await rest(env, {
    path: '/rest/v1/projects',
    serviceRole: true,
    query: `?id=eq.${encodeURIComponent(projectId)}&select=user_id,name&limit=1`,
  });
  const project = Array.isArray(rows) ? rows[0] : null;
  if (!project || project.user_id !== user?.id) {
    throw Object.assign(new Error('only the project owner can add a collaborator'), { status: 403 });
  }
  const studyPath = `/studio/${encodeURIComponent(projectId)}`;
  const link = `${origin}${studyPath}`;

  let member;
  try {
    member = await rest(env, {
      path: '/rest/v1/rpc/add_project_collaborator',
      method: 'POST',
      accessToken,
      body: { p_project_id: projectId, p_email: email },
    });
  } catch (error) {
    if (!NO_ACCOUNT.test(String(error?.message || ''))) throw error;
    member = null;
  }

  if (member) {
    const mail = await sendInviteEmail(env, { to: email, inviter, study: project.name, link, language, fetchImpl });
    return { success: true, member, newAccount: false, emailed: mail.sent, emailProblem: mail.sent ? null : mail.reason, link };
  }

  // No account yet: Supabase sends its invite; the link sets a password, then opens the study.
  const redirectTo = `${origin}/login?reset=1&invited=1&next=${encodeURIComponent(studyPath)}`;
  const invited = await inviteNewAccount(env, { email, redirectTo, fetchImpl });
  await rest(env, {
    path: '/rest/v1/project_collaborators',
    method: 'POST',
    serviceRole: true,
    prefer: 'resolution=ignore-duplicates,return=minimal',
    body: { project_id: projectId, user_id: invited.id, email, invited_by: user.id },
  });
  return {
    success: true,
    member: { userId: invited.id, email, displayName: '' },
    newAccount: true,
    emailed: true,
    emailProblem: null,
    link,
  };
}
