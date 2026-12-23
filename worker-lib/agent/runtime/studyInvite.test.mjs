import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanInviteEmail, inviteEmail, inviteToStudy, sendInviteEmail } from './studyInvite.mjs';

const owner = { id: 'owner-1' };
const env = { SUPABASE_URL: 'https://sb.test', SUPABASE_SERVICE_ROLE_KEY: 'svc', RESEND_API_KEY: 're_test' };

function fakeRest({ ownerId = 'owner-1', addReply, addError } = {}) {
  const calls = [];
  const rest = async (_env, req) => {
    calls.push(req);
    if (req.path === '/rest/v1/projects') return [{ user_id: ownerId, name: '街景安全感' }];
    if (req.path === '/rest/v1/rpc/add_project_collaborator') {
      if (addError) throw new Error(addError);
      return addReply || { userId: 'u2', email: 'lin@example.com', displayName: 'lin' };
    }
    if (req.path === '/rest/v1/project_collaborators') return null;
    throw new Error(`unexpected ${req.path}`);
  };
  return { rest, calls };
}

function fakeFetch(replies = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: init?.body ? JSON.parse(init.body) : null });
    const reply = Object.entries(replies).find(([key]) => url.includes(key))?.[1] || { ok: true, status: 200, json: {} };
    return { ok: reply.ok, status: reply.status, json: async () => reply.json };
  };
  return { fetchImpl, calls };
}

const base = { projectId: 'proj_1', user: owner, accessToken: 'tok', inviter: 'Peter', origin: 'https://sp-survey.org' };

describe('invite to a study by email', () => {
  it('someone with an account is added as the owner and gets an email with the study link', async () => {
    const { rest, calls } = fakeRest();
    const mail = fakeFetch({ 'api.resend.com': { ok: true, status: 200, json: { id: 'm1' } } });
    const out = await inviteToStudy(env, { ...base, email: ' Lin@Example.com ' }, { rest, fetchImpl: mail.fetchImpl });
    assert.equal(out.emailed, true);
    assert.equal(out.newAccount, false);
    const add = calls.find((c) => c.path.endsWith('add_project_collaborator'));
    assert.equal(add.accessToken, 'tok');
    assert.equal(add.serviceRole, undefined);
    assert.deepEqual(add.body, { p_project_id: 'proj_1', p_email: 'lin@example.com' });
    const sent = mail.calls[0];
    assert.match(sent.url, /api\.resend\.com\/emails/);
    assert.equal(sent.init.headers.Authorization, 'Bearer re_test');
    assert.deepEqual(sent.body.to, ['lin@example.com']);
    assert.match(sent.body.from, /no-reply@sp-survey\.org/);
    assert.equal(sent.body.reply_to, 'contact@sp-survey.org');
    assert.equal(sent.body.subject, 'Peter invited you to “街景安全感”');
    assert.doesNotMatch(sent.body.subject, /["]/);
    assert.match(sent.body.html, /https:\/\/sp-survey\.org\/studio\/proj_1/);
  });

  it('no mail key on the Worker: still added, the answer says no email went out and gives the link', async () => {
    const { rest } = fakeRest();
    const mail = fakeFetch();
    const out = await inviteToStudy({ ...env, RESEND_API_KEY: '' }, { ...base, email: 'lin@example.com' }, { rest, fetchImpl: mail.fetchImpl });
    assert.equal(out.success, true);
    assert.equal(out.emailed, false);
    assert.equal(out.emailProblem, 'no-mail-key');
    assert.equal(out.link, 'https://sp-survey.org/studio/proj_1');
    assert.equal(mail.calls.length, 0);
  });

  it('the mail service refuses: still added, emailed false', async () => {
    const { rest } = fakeRest();
    const mail = fakeFetch({ 'api.resend.com': { ok: false, status: 429, json: {} } });
    const out = await inviteToStudy(env, { ...base, email: 'lin@example.com' }, { rest, fetchImpl: mail.fetchImpl });
    assert.equal(out.success, true);
    assert.equal(out.emailed, false);
    assert.equal(out.emailProblem, 'mail-429');
  });

  it('no account yet: Supabase invites them (set a password, then the study) and they are added at once', async () => {
    const { rest, calls } = fakeRest({ addError: 'no account for that email' });
    const auth = fakeFetch({ '/auth/v1/invite': { ok: true, status: 200, json: { id: 'new-user' } } });
    const out = await inviteToStudy(env, { ...base, email: 'new@example.com' }, { rest, fetchImpl: auth.fetchImpl });
    assert.equal(out.newAccount, true);
    assert.equal(out.emailed, true);
    const invite = auth.calls[0];
    assert.match(invite.url, /^https:\/\/sb\.test\/auth\/v1\/invite\?redirect_to=/);
    const redirect = decodeURIComponent(invite.url.split('redirect_to=')[1]);
    assert.equal(redirect, 'https://sp-survey.org/login?reset=1&invited=1&next=%2Fstudio%2Fproj_1');
    assert.equal(invite.init.headers.Authorization, 'Bearer svc');
    assert.deepEqual(invite.body, { email: 'new@example.com' });
    const row = calls.find((c) => c.path === '/rest/v1/project_collaborators');
    assert.equal(row.serviceRole, true);
    assert.deepEqual(row.body, { project_id: 'proj_1', user_id: 'new-user', email: 'new@example.com', invited_by: 'owner-1' });
    assert.equal(auth.calls.some((c) => c.url.includes('resend')), false);
  });

  it('only the owner may invite, and the email must look like one', async () => {
    const { rest } = fakeRest({ ownerId: 'someone-else' });
    await assert.rejects(inviteToStudy(env, { ...base, email: 'lin@example.com' }, { rest, fetchImpl: fakeFetch().fetchImpl }), /only the project owner/);
    await assert.rejects(inviteToStudy(env, { ...base, email: 'not-an-email' }, { rest: fakeRest().rest, fetchImpl: fakeFetch().fetchImpl }), /valid email/);
  });

  it('other refusals of the add procedure are passed on, nobody is invited', async () => {
    const { rest } = fakeRest({ addError: 'that person already owns this project' });
    const auth = fakeFetch();
    await assert.rejects(inviteToStudy(env, { ...base, email: 'me@example.com' }, { rest, fetchImpl: auth.fetchImpl }), /already owns/);
    assert.equal(auth.calls.length, 0);
  });

  it('the email is in the inviter\'s language only, names escaped', () => {
    const zh = inviteEmail({ inviter: '测试A', study: '[测试] 邀请邮件', link: 'https://sp-survey.org/studio/p', language: 'zh' });
    assert.equal(zh.subject, '测试A 邀请你一起编辑「[测试] 邀请邮件」');
    assert.doesNotMatch(zh.text + zh.html, /invited you/);
    const en = inviteEmail({ inviter: '<b>x</b>', study: 'A & B', link: 'https://sp-survey.org/studio/p', language: 'en' });
    assert.match(en.html, /&lt;b&gt;x&lt;\/b&gt;/);
    assert.match(en.html, /A &amp; B/);
    assert.doesNotMatch(en.text + en.html + en.subject, /邀请/);
    assert.match(inviteEmail({ inviter: 'P', study: 'S', link: 'l', language: 'ja' }).subject, /invited you/);
    assert.equal(cleanInviteEmail(' A@B.co '), 'a@b.co');
    assert.equal(cleanInviteEmail('a@b'), '');
  });

  it('sendInviteEmail never throws', async () => {
    const out = await sendInviteEmail(env, { to: 'a@b.co', inviter: 'P', study: 'S', link: 'l', fetchImpl: async () => { throw new Error('down'); } });
    assert.deepEqual(out, { sent: false, reason: 'mail-failed' });
  });
});
