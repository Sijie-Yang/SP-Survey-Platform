import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  RECRUITMENT_NOT_DONE_NOTE,
  RECRUITMENT_TOOL,
  RECRUITMENT_TOOLS,
  SHORT_LINK_TOOL,
  codeFromProlificLink,
  repairPlatformLinks,
  setRecruitment,
  setShortLink,
} from '../recruitmentActions.mjs';
import { setProjectPublicSlug } from '../projectHandlers.mjs';
import { createDesignerTools } from './designerTools.mjs';
import { applyAssistantModeToTools, getAssistantModePolicy } from './modes.mjs';
import { DESIGNER_SYSTEM, SP_SCHEME_DESIGNER_SYSTEM, notDoneReminder } from './designerChat.mjs';
import { classifyUserIntent } from './taskIntent.mjs';
import { classifyUserIntent as classifyInBrowser } from '../../../src/hooks/taskIntent.js';
import { studyStateText } from './studyState.mjs';
import { normalizeRecruitment, readRecruitmentContext, recruitmentReturnUrl } from '../../../src/lib/recruitment.js';

const PAGE = '<!doctype html><html><body><script type="application/json" id="sp-scheme">{}</script><p>page</p></body></html>';
const LONG = 'https://sp-survey.org/survey?project=p1';

function study({ recruitment = undefined, publishedVersion = 0, slug = '', taken = [] } = {}) {
  const state = {
    config: { title: 'Streets', pages: [{ name: 'p1', elements: [{ type: 'text', name: 'age' }] }], spSite: { id: 'site_1', html: PAGE }, ...(recruitment ? { recruitment } : {}) },
    stamp: 't1',
    version: publishedVersion,
    slug,
    draftSaves: [],
    slugSaves: [],
  };
  return {
    state,
    io: {
      read: async () => ({
        project: { name: 'Streets', publicSlug: state.slug },
        surveyConfig: JSON.parse(JSON.stringify(state.config)),
        draftUpdatedAt: state.stamp,
        publishedVersion: state.version,
        urls: { liveSurvey: LONG, participant: state.slug ? `https://sp-survey.org/s/${state.slug}` : LONG },
      }),
      save: async (body) => {
        assert.equal(body.expectedDraftUpdatedAt, state.stamp, 'saves with the stamp it read');
        state.draftSaves.push(body);
        state.config = body.surveyConfig;
        state.stamp = `t${state.draftSaves.length + 1}`;
        return { draftUpdatedAt: state.stamp, surveyConfig: state.config };
      },
      saveSlug: async (next) => {
        if (taken.includes(next)) throw Object.assign(new Error('slug_taken'), { slugCode: 'taken' });
        state.slugSaves.push(next);
        state.slug = next;
        return { publicSlug: next || null };
      },
    },
  };
}

describe('setting the recruitment platform for the researcher', () => {
  it('Prolific with its code: saved to the draft, the page untouched, the link to paste handed back', async () => {
    const { state, io } = study();
    const result = await setRecruitment({ platform: 'prolific', completionCode: 'C1A2B3C4' }, io);
    assert.equal(result.saved, true);
    assert.equal(result.recruitmentSaved, true);
    assert.deepEqual(state.config.recruitment, { platform: 'prolific', completionCode: 'C1A2B3C4' });
    assert.equal(state.config.spSite.html, PAGE, 'the page is as it was');
    assert.equal(state.draftSaves[0].writer.tool, RECRUITMENT_TOOL);
    assert.equal(result.complete, true);
    assert.deepEqual(result.missing, []);
    assert.equal(result.platformLink, `${LONG}&PROLIFIC_PID={{%PROLIFIC_PID%}}&STUDY_ID={{%STUDY_ID%}}&SESSION_ID={{%SESSION_ID%}}`);
    assert.equal(result.steps.length, 3);
    assert.equal(result.summary, 'Recruitment set to Prolific');
    assert.equal(result.pageChanged, false);
    assert.equal(result.needsPublish, undefined, 'not published: nothing to publish again');
    // What is stored is what the participant page reads: a Prolific participant goes back with the code.
    const setting = normalizeRecruitment(state.config);
    const context = readRecruitmentContext(setting, '?PROLIFIC_PID=abc123');
    assert.equal(recruitmentReturnUrl(setting, context), 'https://app.prolific.com/submissions/complete?cc=C1A2B3C4');
  });

  it('a platform without its code is saved and reported as not complete: the code is asked for, never made up', async () => {
    const { state, io } = study();
    const result = await setRecruitment({ platform: 'prolific' }, io);
    assert.equal(result.saved, true);
    assert.deepEqual(state.config.recruitment, { platform: 'prolific', completionCode: '' });
    assert.equal(result.complete, false);
    assert.deepEqual(result.missing, ['completionCode']);
    assert.equal(result.summary, 'Recruitment set to Prolific, still missing the completion code');
    assert.match(result.note, /NOT sent back/);
    assert.match(result.note, /never make one up/);
  });

  it('a later call adds what was missing and keeps the rest', async () => {
    const { state, io } = study({ recruitment: { platform: 'prolific', completionCode: 'OLD1', quotaFullCode: 'FULL9' } });
    const result = await setRecruitment({ completionCode: 'NEW2' }, io);
    assert.deepEqual(state.config.recruitment, { platform: 'prolific', completionCode: 'NEW2', quotaFullCode: 'FULL9' });
    assert.deepEqual(result.previous, { platform: 'prolific', completionCode: 'OLD1', quotaFullCode: 'FULL9' });
  });

  it('a pasted Prolific completion link gives the code', async () => {
    assert.equal(codeFromProlificLink('https://app.prolific.com/submissions/complete?cc=C1A2B3C4'), 'C1A2B3C4');
    assert.equal(codeFromProlificLink('https://evil.example/complete?cc=C1A2B3C4'), '');
    assert.equal(codeFromProlificLink('C1A2B3C4'), '');
    for (const args of [
      { platform: 'prolific', completionCode: 'https://app.prolific.com/submissions/complete?cc=C1A2B3C4' },
      { platform: 'prolific', returnUrl: 'https://app.prolific.com/submissions/complete?cc=C1A2B3C4' },
    ]) {
      const { state, io } = study();
      await setRecruitment(args, io);
      assert.deepEqual(state.config.recruitment, { platform: 'prolific', completionCode: 'C1A2B3C4' });
    }
  });

  it('Connect takes its return link; another panel its ID parameter and an optional link with {id}', async () => {
    const connect = study();
    const first = await setRecruitment({ platform: 'connect', returnUrl: 'https://connect.cloudresearch.com/participant/project/abc/complete' }, connect.io);
    assert.deepEqual(connect.state.config.recruitment, { platform: 'connect', returnUrl: 'https://connect.cloudresearch.com/participant/project/abc/complete' });
    assert.equal(first.platformLink, LONG, 'Connect adds its own parameters');
    assert.equal(first.summary, 'Recruitment set to CloudResearch Connect');

    const other = study();
    const second = await setRecruitment({ platform: 'other', idParam: '?uid=', returnUrl: 'https://panel.example/done?u={id}' }, other.io);
    assert.deepEqual(other.state.config.recruitment, { platform: 'other', returnUrl: 'https://panel.example/done?u={id}', idParam: 'uid' });
    assert.equal(second.summary, 'Recruitment set to another panel');
    const setting = normalizeRecruitment(other.state.config);
    assert.equal(recruitmentReturnUrl(setting, readRecruitmentContext(setting, '?uid=77')), 'https://panel.example/done?u=77');

    const bare = study();
    const third = await setRecruitment({ platform: 'other' }, bare.io);
    assert.deepEqual(third.missing, ['idParam']);
    assert.equal(third.summary, 'Recruitment set to another panel, still missing the participant ID parameter');
  });

  it('what does not fit is refused with nothing changed', async () => {
    const cases = [
      [{ platform: 'mturk' }, 'platform'],
      [{ platform: 'prolific', completionCode: 'has space!' }, 'completionCode'],
      [{ platform: 'prolific', returnUrl: 'https://example.com/back' }, 'returnUrl'],
      [{ platform: 'prolific', idParam: 'uid' }, 'idParam'],
      [{ platform: 'connect', completionCode: 'ABC' }, 'completionCode'],
      [{ platform: 'connect', returnUrl: 'javascript:alert(1)' }, 'returnUrl'],
      [{ platform: 'other', idParam: '9 lives' }, 'idParam'],
      [{ platform: 'none', completionCode: 'ABC' }, 'platform'],
      [{ completionCode: 'ABC' }, 'platform'],
    ];
    for (const [args, path] of cases) {
      const { state, io } = study();
      await assert.rejects(() => setRecruitment(args, io), (error) => {
        assert.equal(error.code, 'INVALID_RECRUITMENT', JSON.stringify(args));
        assert.equal(error.path, path, JSON.stringify(args));
        assert.match(error.message, /Nothing was changed/);
        return true;
      });
      assert.equal(state.draftSaves.length, 0);
    }
  });

  it('asked again for the same thing: nothing is saved twice', async () => {
    const { state, io } = study({ recruitment: { platform: 'prolific', completionCode: 'C1A2B3C4' } });
    const result = await setRecruitment({ platform: 'prolific', completionCode: 'C1A2B3C4' }, io);
    assert.equal(result.settingUnchanged, true);
    assert.equal(state.draftSaves.length, 0);
    assert.ok(result.platformLink, 'the link is still handed back');
  });

  it('switching platform starts clean; "none" switches it off', async () => {
    const { state, io } = study({ recruitment: { platform: 'prolific', completionCode: 'C1A2B3C4' }, publishedVersion: 2 });
    const changed = await setRecruitment({ platform: 'other', idParam: 'uid' }, io);
    assert.deepEqual(state.config.recruitment, { platform: 'other', idParam: 'uid' });
    assert.equal(changed.needsPublish, true, 'a published study needs publishing again');
    assert.match(changed.note, /after publishing again/);
    const off = await setRecruitment({ platform: 'none' }, io);
    assert.equal(off.recruitmentSaved, true);
    assert.equal('recruitment' in state.config, false);
    assert.equal(off.summary, 'Recruitment platform switched off');
    const again = await setRecruitment({ platform: 'none' }, io);
    assert.equal(again.settingUnchanged, true);
    assert.equal(state.draftSaves.length, 2);
  });

  it('with no arguments it only reports', async () => {
    const set = study({ recruitment: { platform: 'prolific', completionCode: 'C1A2B3C4' } });
    const listed = await setRecruitment({}, set.io);
    assert.equal(listed.saved, false);
    assert.equal(listed.listed, true);
    assert.equal(listed.recruitment.completionCode, 'C1A2B3C4');
    assert.ok(listed.platformLink);
    assert.equal(set.state.draftSaves.length, 0);
    const none = await setRecruitment({}, study().io);
    assert.equal(none.recruitment, null);
    assert.match(none.note, /No recruitment platform is set/);
  });
});

describe('the study\'s short link', () => {
  it('sets one for a study that has none, without touching the draft', async () => {
    const { state, io } = study();
    const result = await setShortLink({ slug: 'Street-Safety' }, io);
    assert.equal(result.saved, true);
    assert.equal(result.shortLinkSaved, true);
    assert.deepEqual(state.slugSaves, ['street-safety']);
    assert.equal(result.shortLink, 'https://sp-survey.org/s/street-safety');
    assert.equal(result.longLink, LONG);
    assert.equal(result.summary, 'Short link set: /s/street-safety');
    assert.equal(state.draftSaves.length, 0);
    assert.match(result.note, /without publishing/);
  });

  it('a whole link pasted for the name is read as its name', async () => {
    const { state, io } = study();
    await setShortLink({ slug: 'https://sp-survey.org/s/night-walk/' }, io);
    assert.deepEqual(state.slugSaves, ['night-walk']);
  });

  it('an existing short link is kept unless the change was asked for', async () => {
    const { state, io } = study({ slug: 'old-name' });
    const kept = await setShortLink({ slug: 'new-name' }, io);
    assert.equal(kept.saved, false);
    assert.equal(kept.exists, true);
    assert.equal(kept.shortLink, 'https://sp-survey.org/s/old-name');
    assert.deepEqual(state.slugSaves, []);
    const changed = await setShortLink({ slug: 'new-name', replaceExisting: true }, io);
    assert.equal(changed.shortLinkSaved, true);
    assert.equal(changed.previousShortLink, 'https://sp-survey.org/s/old-name');
    assert.match(changed.note, /old short link .* no longer works/);
    assert.equal(changed.summary, 'Short link changed to /s/new-name');
    const same = await setShortLink({ slug: 'new-name' }, io);
    assert.equal(same.settingUnchanged, true);
  });

  it('a name another study uses is reported, nothing changed', async () => {
    const { state, io } = study({ taken: ['streets'] });
    const result = await setShortLink({ slug: 'streets' }, io);
    assert.equal(result.saved, false);
    assert.equal(result.taken, true);
    assert.equal(result.summary, 'Not saved: /s/streets is used by another study');
    assert.equal(state.slug, '');
  });

  it('names that cannot be a link are refused before anything is written', async () => {
    for (const slug of ['a', 'admin', '夜间散步', 'two  words', '-lead', 'x'.repeat(41)]) {
      const { state, io } = study();
      await assert.rejects(() => setShortLink({ slug }, io), (error) => {
        assert.equal(error.code, 'INVALID_SHORT_LINK', slug);
        return true;
      });
      assert.deepEqual(state.slugSaves, []);
    }
    await assert.rejects(() => setShortLink({ slug: 'abc', remove: true }, study().io), { code: 'INVALID_SHORT_LINK' });
  });

  it('removes it only when asked, and says the old link is dead', async () => {
    const { state, io } = study({ slug: 'old-name', recruitment: { platform: 'prolific', completionCode: 'C1' } });
    const result = await setShortLink({ remove: true }, io);
    assert.equal(result.shortLinkSaved, true);
    assert.deepEqual(state.slugSaves, ['']);
    assert.equal(result.shortLink, null);
    assert.match(result.note, /no longer works/);
    assert.ok(result.platformLink.startsWith(`${LONG}&PROLIFIC_PID=`), 'the recruitment link goes back to the long link');
    const none = await setShortLink({ remove: true }, io);
    assert.equal(none.settingUnchanged, true);
  });

  it('with a recruitment platform set, the new link for the platform comes with it', async () => {
    const { io } = study({ recruitment: { platform: 'prolific', completionCode: 'C1' } });
    const result = await setShortLink({ slug: 'streets' }, io);
    assert.equal(result.platformLink, 'https://sp-survey.org/s/streets?PROLIFIC_PID={{%PROLIFIC_PID%}}&STUDY_ID={{%STUDY_ID%}}&SESSION_ID={{%SESSION_ID%}}');
  });

  it('with no arguments it only reports', async () => {
    const { state, io } = study({ slug: 'old-name' });
    const result = await setShortLink({}, io);
    assert.equal(result.listed, true);
    assert.equal(result.shortLink, 'https://sp-survey.org/s/old-name');
    assert.deepEqual(state.slugSaves, []);
  });
});

describe('the short link is written for the owner only', () => {
  const env = { SUPABASE_URL: 'https://db.example', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service' };
  const withFetch = async (handler, run) => {
    const calls = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null, auth: init.headers?.Authorization });
      const { status = 200, data = null } = handler(String(url), init) || {};
      return new Response(data == null ? '' : JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
    };
    try { return await run(calls); } finally { globalThis.fetch = original; }
  };

  it('a queued run (no token) writes the owner\'s row, and only theirs', async () => {
    await withFetch((url, init) => (init.method === 'PATCH' ? { data: [{ id: 'p1', public_slug: 'streets' }] } : { data: [{ id: 'p1', user_id: 'u1' }] }), async (calls) => {
      const result = await setProjectPublicSlug(env, null, 'p1', 'Streets', 'u1');
      assert.equal(result.publicSlug, 'streets');
      const patch = calls.find((call) => call.method === 'PATCH');
      assert.match(patch.url, /id=eq\.p1&user_id=eq\.u1/);
      assert.equal(patch.body.public_slug, 'streets');
      assert.equal(patch.auth, 'Bearer service');
      assert.ok(calls.every((call) => /user_id=eq\.u1/.test(call.url)), 'every call is bound to the owner');
    });
  });

  it('with the researcher\'s own token the database function decides', async () => {
    await withFetch(() => ({ data: { projectId: 'p1', publicSlug: null } }), async (calls) => {
      const result = await setProjectPublicSlug(env, 'user-token', 'p1', '');
      assert.equal(result.publicSlug, null);
      assert.equal(calls.length, 1);
      assert.match(calls[0].url, /rpc\/set_project_public_slug$/);
      assert.deepEqual(calls[0].body, { p_project_id: 'p1', p_slug: '' });
      assert.equal(calls[0].auth, 'Bearer user-token');
    });
  });

  it('a taken name, a foreign study and a bad name come back as what they are', async () => {
    await withFetch((url, init) => (init.method === 'PATCH'
      ? { status: 409, data: { code: '23505', message: 'duplicate key value violates unique constraint "projects_public_slug_key"' } }
      : { data: [{ id: 'p1', user_id: 'u1' }] }), async () => {
      await assert.rejects(() => setProjectPublicSlug(env, null, 'p1', 'streets', 'u1'), { slugCode: 'taken' });
    });
    await withFetch(() => ({ status: 403, data: { code: '42501', message: 'not_owner' } }), async () => {
      await assert.rejects(() => setProjectPublicSlug(env, 'user-token', 'p1', 'streets'), { slugCode: 'forbidden' });
    });
    await withFetch(() => ({ data: [] }), async (calls) => {
      await assert.rejects(() => setProjectPublicSlug(env, null, 'p1', 'admin', 'u1'), { slugCode: 'reserved' });
      assert.equal(calls.length, 0, 'a bad name never reaches the database');
    });
  });
});

describe('the Assistant has the two tools where it may change the study', () => {
  const names = (mode) => createDesignerTools({ assistantMode: mode }).map((tool) => tool.name);

  it('SP-Scheme and Classic modes have them; question mode does not get to use them', () => {
    for (const mode of ['spscheme', 'agent']) {
      for (const tool of RECRUITMENT_TOOLS) assert.ok(names(mode).includes(tool), `${mode} has ${tool}`);
    }
    const question = applyAssistantModeToTools(createDesignerTools({ assistantMode: 'agent' }), getAssistantModePolicy('question', {}));
    for (const tool of RECRUITMENT_TOOLS) assert.equal(question.some((item) => item.name === tool), false);
    assert.equal(names('generate').includes(RECRUITMENT_TOOL), false);
  });

  it('they need the right to change the study and never ask for a confirmation box', () => {
    for (const name of RECRUITMENT_TOOLS) {
      const tool = createDesignerTools({ assistantMode: 'spscheme' }).find((item) => item.name === name);
      assert.equal(tool.minPermission, 'edit_draft');
      assert.equal(tool.risk, undefined);
      assert.equal(tool.parameters.additionalProperties, false);
    }
  });

  it('a wrong argument comes back as something the model can repair', async () => {
    const tool = createDesignerTools({ assistantMode: 'spscheme', projectId: 'p1' }).find((item) => item.name === RECRUITMENT_TOOL);
    await assert.rejects(() => tool.execute({ platform: 'mturk' }), (error) => {
      assert.equal(error.code, 'INVALID_TOOL_ARGUMENTS');
      return true;
    });
  });

  it('both system prompts name them and say the page is not touched', () => {
    for (const prompt of [DESIGNER_SYSTEM, SP_SCHEME_DESIGNER_SYSTEM]) {
      assert.match(prompt, /survey_set_recruitment/);
      assert.match(prompt, /survey_set_short_link/);
      assert.match(prompt, /Never make up a code, a link or a parameter name/);
    }
  });
});

describe('a request about recruitment or the short link is never read as a change to the survey', () => {
  const asks = [
    '我在 Prolific 上招人，完成码是 C1A2B3C4',
    '帮我设置 Prolific 招募',
    '做完问卷后跳回 Prolific，完成码 ABC123',
    '把完成后跳转链接改成 https://connect.cloudresearch.com/participant/project/abc/complete',
    '给这个问卷加一个短链接 street-safety',
    '把问卷的短链接改成 night-walk',
    '链接太长了，能不能短一点',
    '我用见数招募，参与者编号的参数是 uid',
    '不用招募平台了，关掉吧',
    'Set up Prolific, the completion code is C1A2B3',
    'Give this study a short link called street-safety',
    'Participants should be sent back to the panel when they finish',
  ];
  const edits = [
    '把欢迎页的文字改成“本研究通过 Prolific 招募参与者”',
    '做一个街景安全感问卷，通过 Prolific 招募 200 人',
    '设计一个问卷调查，招募大学生评价校园绿化',
    'Create a survey about street safety, I will recruit on Prolific',
    'Change the title to "Recruitment study"',
  ];

  for (const [where, classify] of [['worker', classifyUserIntent], ['browser', classifyInBrowser]]) {
    it(`${where}: such a request is its own kind, with no draft write`, () => {
      for (const message of asks) {
        for (const mode of ['spscheme', 'agent']) {
          const intent = classify(message, mode);
          assert.equal(intent.recruitment, true, message);
          assert.equal(intent.draftWrite, false, message);
        }
      }
    });
    it(`${where}: wording on the page and a new survey stay changes to the survey`, () => {
      for (const message of edits) {
        const intent = classify(message, 'spscheme');
        assert.equal(intent.recruitment, false, message);
        assert.equal(intent.draftWrite, true, message);
      }
    });
    it(`${where}: with "then publish" both are asked; a question about it is a question`, () => {
      assert.deepEqual(classify('设好 Prolific 完成码 ABC123 然后发布', 'spscheme').goals, ['recruitment', 'publish']);
      assert.equal(classify('招募平台是什么', 'spscheme').recruitment, false);
      assert.equal(classify('为什么参与者做完后没有跳回 Prolific', 'spscheme').recruitment, false);
      assert.equal(classify('答卷上限设成 200', 'spscheme').recruitment, false);
    });
  }
});

describe('asked for recruitment and answered without the call', () => {
  const reminder = (intent) => notDoneReminder({ intent, hasStudyTools: true });

  it('is told once that nothing was set', () => {
    const intent = classifyUserIntent('帮我设置 Prolific 招募', 'spscheme');
    assert.equal(reminder(intent)('已经帮你设置好了。', { succeeded: [] }), RECRUITMENT_NOT_DONE_NOTE);
    assert.equal(reminder(intent)('已经帮你设置好了。', { succeeded: ['survey_get_draft'] }), RECRUITMENT_NOT_DONE_NOTE);
  });

  it('is left alone once one of the tools ran (or the fixed code was set)', () => {
    const intent = classifyUserIntent('帮我设置 Prolific 招募', 'spscheme');
    for (const name of [RECRUITMENT_TOOL, SHORT_LINK_TOOL, 'survey_set_completion_code']) {
      assert.equal(reminder(intent)('好了。', { succeeded: [name] }), '');
    }
  });

  it('does not apply where the Assistant may not change the study', () => {
    const intent = classifyUserIntent('帮我设置 Prolific 招募', 'spscheme');
    assert.equal(notDoneReminder({ intent, hasStudyTools: false }), null);
  });
});

describe('the study state says what is set', () => {
  const row = (extra = {}, config = {}) => ({
    id: 'p1',
    user_id: 'u1',
    name: 'Streets',
    survey_config_draft: { pages: [{ name: 'a', elements: [{ type: 'rating', name: 'q1' }] }], ...config },
    ...extra,
  });

  it('nothing set', () => {
    const text = studyStateText(row());
    assert.match(text, /Recruitment platform: none set\./);
    assert.match(text, /Short link: none/);
  });

  it('a complete and an incomplete setting, and the short link', () => {
    const done = studyStateText(row({ public_slug: 'street-safety' }, { recruitment: { platform: 'prolific', completionCode: 'C1A2B3C4' } }));
    assert.match(done, /Recruitment platform: Prolific, completion code C1A2B3C4\./);
    assert.match(done, /Short link: \/s\/street-safety/);
    const open = studyStateText(row({}, { recruitment: { platform: 'other' } }));
    assert.match(open, /Recruitment platform: another panel, participant ID parameter not given yet\. Not complete yet/);
  });
});

describe('the reply carries the platform link character for character', () => {
  const SUFFIX = 'PROLIFIC_PID={{%PROLIFIC_PID%}}&STUDY_ID={{%STUDY_ID%}}&SESSION_ID={{%SESSION_ID%}}';
  const SHORT = `https://sp-survey.org/s/night-walk?${SUFFIX}`;
  const LONG_LINK = `https://sp-survey.org/survey?project=p1&${SUFFIX}`;

  it('takes off the brace a model adds at the end (seen with DeepSeek V4.1 Flash on production)', () => {
    const reply = `设置好了。把这条链接贴到 Prolific：\n\n\`\`\`\n${SHORT}}\n\`\`\`\n\n完成码是 C1A2B3C4。`;
    const fixed = repairPlatformLinks(reply);
    assert.ok(fixed.includes(`\n${SHORT}\n`));
    assert.ok(!fixed.includes('}}}'));
    assert.ok(fixed.endsWith('完成码是 C1A2B3C4。'));
  });

  it('puts back braces and percent signs that went missing, in the long link too', () => {
    assert.equal(repairPlatformLinks(`Link: ${LONG_LINK.replace('{{%STUDY_ID%}}', '{%STUDY_ID%}')}`), `Link: ${LONG_LINK}`);
    assert.equal(repairPlatformLinks(SHORT.replace(/[{}]/g, '')), SHORT);
    assert.equal(repairPlatformLinks(SHORT.replace(/&/g, '&amp;')), SHORT);
    assert.equal(repairPlatformLinks(SHORT.replace(/\{/g, '%7B').replace(/\}/g, '%7D')), SHORT);
  });

  it('keeps the full stop of the sentence and the text around the link', () => {
    assert.equal(repairPlatformLinks(`Paste ${SHORT}}. Then press Save.`), `Paste ${SHORT}. Then press Save.`);
    assert.equal(repairPlatformLinks(`把 ${SHORT}} 贴进去`), `把 ${SHORT} 贴进去`);
    assert.equal(repairPlatformLinks(`[link](${SHORT}})`), `[link](${SHORT})`);
  });

  it('leaves an exact link, an example with a real ID, and a part of the ending alone', () => {
    const untouched = [
      `贴这条：${SHORT}`,
      'https://sp-survey.org/s/night-walk?PROLIFIC_PID=5f3a9c&STUDY_ID=abc&SESSION_ID=xyz',
      'Prolific 会把 PROLIFIC_PID={{%PROLIFIC_PID%}} 换成参与者编号。',
      'https://sp-survey.org/s/night-walk?uid=123',
      'https://app.prolific.com/submissions/complete?cc=C1A2B3C4',
      '没有链接的普通回复。',
      '',
    ];
    untouched.forEach((text) => assert.equal(repairPlatformLinks(text), text));
    assert.equal(repairPlatformLinks(null), '');
  });

  it('repairs every copy in the reply', () => {
    const fixed = repairPlatformLinks(`${SHORT}}\n\n或者长链接 ${LONG_LINK}}`);
    assert.equal(fixed, `${SHORT}\n\n或者长链接 ${LONG_LINK}`);
  });
});

describe('a short link set while a platform is set says which platform', () => {
  it('names the platform next to the link to paste there', async () => {
    const { io } = study({ recruitment: { platform: 'prolific', completionCode: 'C1A2B3C4' } });
    const set = await setShortLink({ slug: 'night-walk' }, io);
    assert.equal(set.recruitmentPlatform, 'prolific');
    assert.match(set.platformLink, /^https:\/\/sp-survey\.org\/s\/night-walk\?PROLIFIC_PID=/);
    const removed = await setShortLink({ remove: true }, io);
    assert.equal(removed.recruitmentPlatform, 'prolific');
    const plain = await setShortLink({ slug: 'plain' }, study().io);
    assert.equal('recruitmentPlatform' in plain, false);
  });
});
