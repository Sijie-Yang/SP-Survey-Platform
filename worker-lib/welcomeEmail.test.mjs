import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sendWelcomeEmail, welcomeEmail } from './welcomeEmail.mjs';

const env = { RESEND_API_KEY: 're_x', SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'srv' };
const now = Date.parse('2026-12-23T13:00:00Z');
const newUser = { id: 'u1', email: 'lin@example.com', created_at: '2026-12-23T12:59:00Z', app_metadata: { provider: 'email' } };

function recorder(status = 200) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: init?.body ? JSON.parse(init.body) : null });
    return { ok: status < 400, status };
  };
  return { calls, fetchImpl };
}

describe('welcome email', () => {
  it('a new account is marked, then gets one email from no-reply that replies to contact@', async () => {
    const { calls, fetchImpl } = recorder();
    const out = await sendWelcomeEmail(env, { user: newUser, language: 'zh', now, fetchImpl });
    assert.deepEqual(out, { sent: true });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, 'https://db.example/auth/v1/admin/users/u1');
    assert.equal(calls[0].init.method, 'PUT');
    assert.deepEqual(calls[0].body.app_metadata, { provider: 'email', welcome_email_at: '2026-12-23T13:00:00.000Z' });
    const mail = calls[1].body;
    assert.equal(calls[1].url, 'https://api.resend.com/emails');
    assert.match(mail.from, /no-reply@sp-survey\.org/);
    assert.equal(mail.reply_to, 'contact@sp-survey.org');
    assert.deepEqual(mail.to, ['lin@example.com']);
    assert.equal(mail.subject, '欢迎使用 SP-Survey');
    assert.match(mail.text, /contact@sp-survey\.org/);
  });

  it('old accounts, already-welcomed accounts and missing keys get nothing', async () => {
    const { calls, fetchImpl } = recorder();
    const old = { ...newUser, created_at: '2026-12-20T00:00:00Z' };
    assert.equal((await sendWelcomeEmail(env, { user: old, now, fetchImpl })).reason, 'not-new');
    const done = { ...newUser, app_metadata: { welcome_email_at: '2026-12-23T12:59:30Z' } };
    assert.equal((await sendWelcomeEmail(env, { user: done, now, fetchImpl })).reason, 'already-sent');
    assert.equal((await sendWelcomeEmail({ ...env, RESEND_API_KEY: '' }, { user: newUser, now, fetchImpl })).reason, 'no-mail-key');
    assert.equal(calls.length, 0);
  });

  it('no email when the account cannot be marked', async () => {
    const { calls, fetchImpl } = recorder(500);
    const out = await sendWelcomeEmail(env, { user: newUser, now, fetchImpl });
    assert.deepEqual(out, { sent: false, reason: 'mark-500' });
    assert.equal(calls.length, 1);
  });

  it('English for every non-Chinese interface', () => {
    assert.equal(welcomeEmail({ language: 'ja' }).subject, 'Welcome to SP-Survey');
    assert.equal(welcomeEmail({ language: 'zh-TW' }).subject, '欢迎使用 SP-Survey');
    assert.match(welcomeEmail({ language: 'en' }).html, /mailto:contact@sp-survey\.org/);
  });
});
