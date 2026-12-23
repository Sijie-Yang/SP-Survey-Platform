#!/usr/bin/env node
/**
 * Writes the Supabase Auth email templates (Dashboard → Authentication → Emails) in the same look
 * as the platform's own emails (worker-lib/emailLayout.mjs). Supabase keeps one template per kind,
 * so each one is English first, then Chinese. Paste each file into the matching template.
 *
 *   node scripts/build-auth-email-templates.mjs [outDir]   (default docs/email-templates)
 */
import fs from 'node:fs';
import path from 'node:path';
import { emailLayout } from '../worker-lib/emailLayout.mjs';

const zh = (text) => `<span lang="zh">${text}</span>`;
const ignore = ['If you did not ask for this, you can ignore this email.', zh('如果这不是你本人的操作，忽略这封邮件即可。')];

export const AUTH_TEMPLATES = {
  'reset-password': {
    subject: 'Reset your SP-Survey password · 重置 SP-Survey 密码',
    heading: 'Reset your password',
    paragraphs: ['Press the button to choose a new password for your SP-Survey account.', zh('点击下面的按钮，为你的 SP-Survey 账号设置新密码。')],
    button: 'Choose a new password · 设置新密码',
    after: ignore,
  },
  'invite-user': {
    subject: 'You are invited to SP-Survey · 邀请你加入 SP-Survey',
    heading: 'You are invited to a study',
    paragraphs: ['Someone invited you to work on a study on SP-Survey. Press the button to choose a password and open it.', zh('有人邀请你在 SP-Survey 上一起编辑研究。点击按钮设置密码后即可打开。')],
    button: 'Accept the invite · 接受邀请',
    after: [],
  },
  'confirm-signup': {
    subject: 'Confirm your SP-Survey email · 确认你的 SP-Survey 邮箱',
    heading: 'Confirm your email',
    paragraphs: ['Press the button to confirm this address for your SP-Survey account.', zh('点击下面的按钮，确认这个邮箱属于你的 SP-Survey 账号。')],
    button: 'Confirm email · 确认邮箱',
    after: ignore,
  },
  'magic-link': {
    subject: 'Your SP-Survey sign-in link · SP-Survey 登录链接',
    heading: 'Sign in to SP-Survey',
    paragraphs: ['Press the button to sign in. The link works once.', zh('点击下面的按钮登录。链接只能用一次。')],
    button: 'Sign in · 登录',
    after: ignore,
  },
  'change-email': {
    subject: 'Confirm your new email for SP-Survey · 确认新的 SP-Survey 邮箱',
    heading: 'Confirm your new email',
    paragraphs: ['Press the button to confirm this as the new address of your SP-Survey account.', zh('点击下面的按钮，确认把这个邮箱设为你 SP-Survey 账号的新邮箱。')],
    button: 'Confirm new email · 确认新邮箱',
    after: ignore,
  },
};

export function authTemplateHtml(name) {
  const t = AUTH_TEMPLATES[name];
  return emailLayout({
    language: 'both',
    preheader: t.paragraphs[0],
    heading: t.heading,
    paragraphs: t.paragraphs,
    button: { label: t.button, url: '{{ .ConfirmationURL }}' },
    after: t.after,
    reason: 'You received this email because of a request made with this address on sp-survey.org.',
    rawUrl: true,
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = path.resolve(process.argv[2] || 'docs/email-templates');
  fs.mkdirSync(out, { recursive: true });
  const index = ['# Supabase Auth email templates', '', 'Written by `node scripts/build-auth-email-templates.mjs`. Paste each file into Supabase → Authentication → Emails, with its subject.', ''];
  for (const [name, t] of Object.entries(AUTH_TEMPLATES)) {
    fs.writeFileSync(path.join(out, `${name}.html`), authTemplateHtml(name));
    index.push(`- \`${name}.html\` — subject: ${t.subject}`);
  }
  fs.writeFileSync(path.join(out, 'README.md'), `${index.join('\n')}\n`);
  console.log(`wrote ${Object.keys(AUTH_TEMPLATES).length} templates to ${out}`);
}
