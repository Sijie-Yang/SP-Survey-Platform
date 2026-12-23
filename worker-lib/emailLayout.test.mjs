import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { emailLayout, emailLink } from './emailLayout.mjs';
import { welcomeEmail } from './welcomeEmail.mjs';
import { inviteEmail } from './agent/runtime/studyInvite.mjs';
import { AUTH_TEMPLATES, authTemplateHtml } from '../scripts/build-auth-email-templates.mjs';

describe('email layout', () => {
  it('every platform email carries the logo, the contact address, the citation and one button', () => {
    const mails = [
      welcomeEmail({ language: 'zh' }).html,
      welcomeEmail({ language: 'en' }).html,
      inviteEmail({ inviter: 'Peter', study: '街景', link: 'https://sp-survey.org/studio/p1', language: 'zh' }).html,
    ];
    for (const html of mails) {
      assert.match(html, /https:\/\/sp-survey\.org\/email\/logo\.png/);
      assert.match(html, /mailto:contact@sp-survey\.org/);
      assert.match(html, /doi\.org\/10\.1177\/23998083261516170/);
      assert.equal(html.match(/<td bgcolor="#111111"/g).length, 1);
      assert.doesNotMatch(html, /<script|<style/i);
    }
  });

  it('names and links from people are escaped', () => {
    const html = inviteEmail({ inviter: '<b>x</b>', study: '"a"&b', link: 'https://sp-survey.org/s?a=1&b=2', language: 'en' }).html;
    assert.doesNotMatch(html, /<b>x<\/b>/);
    assert.match(html, /href="https:\/\/sp-survey\.org\/s\?a=1&amp;b=2"/);
    assert.equal(emailLink('https://a.b/?x="y"', '<i>'), '<a href="https://a.b/?x=&quot;y&quot;" style="color:#111111;text-decoration:underline;white-space:nowrap">&lt;i&gt;</a>');
  });

  it('Auth templates keep the Supabase link placeholder as written, in both languages', () => {
    for (const name of Object.keys(AUTH_TEMPLATES)) {
      const html = authTemplateHtml(name);
      assert.match(html, /href="\{\{ \.ConfirmationURL \}\}"/);
      assert.match(html, /lang="zh"/);
    }
    assert.match(emailLayout({ heading: 'Hi', language: 'zh' }), /SP-Survey 团队/);
  });
});
