/**
 * What a researcher does in the "Recruitment and short link" window, done for
 * them by the Assistant: choose the recruitment platform (Prolific, CloudResearch
 * Connect, another panel) with its code or return link, and give the study a
 * short link (/s/name).
 *
 * Plain code on purpose, like survey_update_settings: each action changes
 * exactly the setting it names and never the page. Every rule about codes,
 * links and names is the one the window itself uses (src/lib/recruitment.js,
 * src/lib/publicSlug.js): nothing here is left to a model.
 *
 * The functions are pure but for the `io` they are handed, so they are tested
 * without a database.
 */
import {
  PLATFORM_PRESETS,
  PROLIFIC_RETURN_BASE,
  cleanCode,
  cleanReturnUrl,
  normalizeRecruitment,
  platformStudyLink,
  recruitmentMissing,
} from '../../src/lib/recruitment.js';
import { customSurveyShareUrl, validatePublicSlug } from '../../src/lib/publicSlug.js';

export const RECRUITMENT_TOOL = 'survey_set_recruitment';
export const SHORT_LINK_TOOL = 'survey_set_short_link';
export const RECRUITMENT_TOOLS = Object.freeze([RECRUITMENT_TOOL, SHORT_LINK_TOOL]);

export const RECRUITMENT_DESCRIPTION = 'Set, change or switch off the study\'s recruitment platform: what the "Recruitment and short link" window does. Use it when the researcher recruits paid participants through Prolific, CloudResearch Connect or another panel (Credamo and the like). With it set, a participant who arrives from the platform is sent back there by the platform once the answers are saved, and each platform ID can submit only once. platform: "prolific", "connect", "other", or "none" to switch it off. Prolific needs completionCode (the code from Prolific\'s "Completion code" box; a pasted Prolific completion link works too) and may have quotaFullCode. Connect needs returnUrl (the completion redirect link from the Connect project). Another panel needs idParam (the name the panel uses for the participant ID in the link, such as uid) and may have returnUrl, with {id} where the participant ID belongs. Pass only what the researcher gave: never make up a code, a link or a parameter name; what is still missing can be added later with another call. With no arguments it changes nothing and reports the current setting. The result gives the link to paste on the platform and the steps to do there: pass both on. It never changes the page or the questions.';

export const RECRUITMENT_PARAMETERS = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    platform: { type: 'string', enum: ['prolific', 'connect', 'other', 'none'], description: 'The recruitment platform. "none" switches recruitment off. Leave out to change a field of the platform that is already set.' },
    completionCode: { type: 'string', description: 'Prolific only: the completion code exactly as Prolific gave it.' },
    quotaFullCode: { type: 'string', description: 'Prolific only, optional: the code for participants who arrive after the response limit is reached. "" removes it.' },
    returnUrl: { type: 'string', description: 'Connect or another panel: the link participants are sent to when they finish. For another panel write {id} where the participant ID belongs. "" removes it.' },
    idParam: { type: 'string', description: 'Another panel only: the name of the link parameter that carries the participant ID, such as uid.' },
  },
});

export const SHORT_LINK_DESCRIPTION = 'Give the study a short link (https://…/s/name), change it or remove it: the "Custom link" box of the "Recruitment and short link" window. slug: the name after /s/, 2 to 40 characters, lowercase letters, digits and single hyphens (for example street-safety). When the researcher asked for a short link without saying the name, choose a short one from the study\'s topic in English words. The long link keeps working whatever happens here. A study that already has a short link keeps it unless you pass replaceExisting: true, which you do only when the researcher asked to change it: the old short link stops working at once, so printed QR codes and links already sent out with it break. remove: true takes the short link away (only when asked). With no arguments it changes nothing and reports the current links. It takes effect at once, without publishing, and never changes the page.';

export const SHORT_LINK_PARAMETERS = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    slug: { type: 'string', description: 'The name after /s/: lowercase letters, digits and single hyphens, 2 to 40 characters.' },
    replaceExisting: { type: 'boolean', description: 'true only when the researcher asked to change a short link the study already has.' },
    remove: { type: 'boolean', description: 'true to remove the short link, only when the researcher asked for that.' },
  },
});

function fail(message, code, path) {
  return Object.assign(new Error(message), { status: 400, code, path });
}

const given = (value) => value !== undefined && value !== null;
const PARAM_RE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

const PLATFORM_ALIASES = {
  prolific: 'prolific',
  connect: 'connect',
  cloudresearch: 'connect',
  'cloudresearch connect': 'connect',
  'cloud research': 'connect',
  'cloud research connect': 'connect',
  other: 'other',
  credamo: 'other',
  见数: 'other',
  none: 'none',
  off: 'none',
  no: 'none',
  remove: 'none',
};

/** A Prolific completion link pasted where the code belongs: the code is its cc value. */
export function codeFromProlificLink(value) {
  const text = String(value ?? '').trim();
  if (!/^https?:\/\//i.test(text)) return '';
  try {
    const url = new URL(text);
    if (!/(^|\.)prolific\.(?:com|co|ac)$/i.test(url.hostname)) return '';
    return cleanCode(url.searchParams.get('cc'));
  } catch {
    return '';
  }
}

const platformName = (platform) => (platform === 'other' ? 'the panel' : PLATFORM_PRESETS[platform]?.label || platform);

/** What the researcher does on the platform's own site, in order. */
export function platformSteps(setting) {
  if (!setting) return [];
  if (setting.platform === 'prolific') {
    return [
      'On Prolific, create a study and choose "URL parameters" for how to record Prolific IDs.',
      'Paste the link below as the study URL, exactly as it is (Prolific fills in the {{%…%}} parts itself).',
      'For completion choose "Redirect", and give the completion code Prolific shows there to be saved here (done when a code is set).',
    ];
  }
  if (setting.platform === 'connect') {
    return [
      'In the Connect project, turn on adding the participant ID to the link and name the parameter participantId.',
      'Paste the link below as the survey link.',
      'Copy Connect\'s completion redirect link to be saved here (done when a return link is set).',
    ];
  }
  return [
    `Ask the panel to add the participant ID to the link as ?${setting.idParam || 'uid'}=…`,
    'Give the panel the link below.',
    'If the panel gives a completion link, have it saved here; without one, participants see the thank-you page.',
  ];
}

const MISSING_WORDS = {
  completionCode: 'the completion code (the code in the "Completion code" box when the study is created on Prolific)',
  returnUrl: 'the completion redirect link (copied from the Connect project\'s settings)',
  idParam: 'the name of the link parameter the panel uses for the participant ID (for example uid for …?uid=12345; the panel\'s support can tell)',
};

const MISSING_SHORT = { completionCode: 'the completion code', returnUrl: 'the return link', idParam: 'the participant ID parameter' };

/** The setting as it is stored: only the fields the chosen platform uses. */
function storedSetting(setting) {
  if (!setting) return undefined;
  const out = { platform: setting.platform };
  if (setting.platform === 'prolific') {
    out.completionCode = setting.completionCode || '';
    if (setting.quotaFullCode) out.quotaFullCode = setting.quotaFullCode;
  } else if (setting.returnUrl) {
    out.returnUrl = setting.returnUrl;
  }
  if (setting.platform === 'other') out.idParam = setting.idParam || '';
  return out;
}

/** One setting in plain words (also the study-state line). */
export function describeRecruitment(setting) {
  if (!setting) return 'no recruitment platform';
  const name = PLATFORM_PRESETS[setting.platform].label;
  if (setting.platform === 'prolific') {
    return `${name}${setting.completionCode ? `, completion code ${setting.completionCode}` : ', no completion code yet'}${setting.quotaFullCode ? `, code when places are full ${setting.quotaFullCode}` : ''}`;
  }
  if (setting.platform === 'connect') return `${name}${setting.returnUrl ? `, return link ${setting.returnUrl}` : ', no return link yet'}`;
  return `another panel${setting.idParam ? `, participant ID parameter "${setting.idParam}"` : ', participant ID parameter not given yet'}${setting.returnUrl ? `, return link ${setting.returnUrl}` : ''}`;
}

/** What the result tells about a setting: the link for the platform, the steps, what is missing. */
function settingReport(setting, participantUrl) {
  if (!setting) return { recruitment: null, missing: [], complete: false };
  const missing = recruitmentMissing(setting);
  return {
    recruitment: storedSetting(setting),
    missing,
    complete: missing.length === 0,
    platformLink: participantUrl ? platformStudyLink(participantUrl, setting) : null,
    steps: platformSteps(setting),
  };
}

function settingNote(setting, { published = false, changed = true } = {}) {
  const missing = recruitmentMissing(setting);
  const name = platformName(setting.platform);
  const notes = [];
  if (missing.length) {
    notes.push(`Still missing: ${missing.map((key) => MISSING_WORDS[key]).join('; ')}. Until it is given, participants are NOT sent back to ${name}. Ask the researcher for it and save it with another call; never make one up.`);
  } else if (setting.platform === 'prolific') {
    notes.push('A participant who arrives from Prolific is sent back to Prolific with the completion code once the answers are saved.');
  } else if (setting.returnUrl) {
    notes.push(`A participant who arrives from ${name} is sent to the return link once the answers are saved.`);
  } else {
    notes.push('No return link is set, so a participant from the panel sees the thank-you page at the end; their panel ID is recorded with the response.');
  }
  notes.push(`Give the researcher platformLink as the link to paste on ${name}, on a line of its own inside a code block so that not one character of it changes (the chat also shows a button that copies it), and the steps in their language.`);
  notes.push('Only people who arrive with a platform ID are sent back, and each platform ID can submit once; opening the plain link oneself shows the thank-you page. Results and exports get the columns recruit_platform and recruit_id.');
  if (changed && published) notes.push('The study is published: this takes effect for participants after publishing again (say so, and offer to publish).');
  if (changed) notes.push('The page and the questions were not changed.');
  return notes.join(' ');
}

/**
 * Set, change or switch off the recruitment platform.
 *
 * @param {{ platform?: string, completionCode?: string, quotaFullCode?: string, returnUrl?: string, idParam?: string }} args
 * @param {{ read: Function, save: Function }} io
 *   read() → { surveyConfig, draftUpdatedAt, publishedVersion, urls: { participant } }
 *   save({ surveyConfig, expectedDraftUpdatedAt, writer }) → { draftUpdatedAt, surveyConfig }
 */
export async function setRecruitment(args, { read, save }) {
  const rawPlatform = String(args?.platform ?? '').trim().toLowerCase();
  const asked = rawPlatform ? PLATFORM_ALIASES[rawPlatform] : '';
  if (rawPlatform && !asked) {
    throw fail('platform must be "prolific", "connect", "other" (any other panel) or "none". Nothing was changed.', 'INVALID_RECRUITMENT', 'platform');
  }
  const fields = ['completionCode', 'quotaFullCode', 'returnUrl', 'idParam'].filter((key) => given(args?.[key]));

  const draft = await read();
  const config = draft?.surveyConfig || {};
  const before = normalizeRecruitment(config);
  const published = Number(draft?.publishedVersion) > 0;
  const participantUrl = draft?.urls?.participant || draft?.urls?.liveSurvey || '';

  // Nothing asked: say what is set.
  if (!asked && !fields.length) {
    return {
      summary: 'Recruitment setting read',
      saved: false,
      listed: true,
      ...settingReport(before, participantUrl),
      now: describeRecruitment(before),
      pageChanged: false,
      note: before
        ? `Nothing was changed. ${settingNote(before, { changed: false })}`
        : 'Nothing was changed. No recruitment platform is set: participants open the plain link and see the thank-you page at the end. To set one, call again with platform (and the code or link the researcher gave).',
    };
  }

  if (asked === 'none') {
    if (fields.length) throw fail('With platform "none" pass nothing else. Nothing was changed.', 'INVALID_RECRUITMENT', 'platform');
    if (!config.recruitment) {
      return {
        summary: 'No recruitment platform was set',
        saved: true,
        settingUnchanged: true,
        recruitment: null,
        pageChanged: false,
        note: 'Nothing needed changing: the study had no recruitment platform. Say so.',
      };
    }
    const next = { ...config };
    delete next.recruitment;
    const saved = await save({ surveyConfig: next, expectedDraftUpdatedAt: draft?.draftUpdatedAt, writer: { tool: RECRUITMENT_TOOL } });
    return {
      summary: 'Recruitment platform switched off',
      saved: true,
      recruitmentSaved: true,
      recruitment: null,
      previous: storedSetting(before) || null,
      pageChanged: false,
      ...(published ? { needsPublish: true } : {}),
      note: `No recruitment platform is set now: nobody is sent back to a platform, and the plain participant link is the one to share.${published ? ' The study is published: this takes effect for participants after publishing again (say so, and offer to publish).' : ''} The page and the questions were not changed.`,
      draftUpdatedAt: saved?.draftUpdatedAt || null,
      surveyConfig: saved?.surveyConfig || next,
    };
  }

  const platform = asked || before?.platform;
  if (!platform) {
    throw fail('No recruitment platform is set yet, so say which one: platform "prolific", "connect" or "other". Ask the researcher when they did not say. Nothing was changed.', 'INVALID_RECRUITMENT', 'platform');
  }
  const name = platformName(platform);
  const next = before?.platform === platform ? { ...before } : { platform };

  if (platform === 'prolific') {
    // A pasted Prolific completion link carries the code.
    const fromLink = codeFromProlificLink(args?.returnUrl) || codeFromProlificLink(args?.completionCode);
    if (given(args?.returnUrl) && !fromLink) {
      throw fail('Prolific sends participants back with a completion code, not with a return link. Pass completionCode (the code from Prolific\'s "Completion code" box). Nothing was changed.', 'INVALID_RECRUITMENT', 'returnUrl');
    }
    if (given(args?.idParam)) {
      throw fail('Prolific needs no idParam: the platform knows Prolific\'s own link parameters. Nothing was changed.', 'INVALID_RECRUITMENT', 'idParam');
    }
    if (fromLink) next.completionCode = fromLink;
    else if (given(args?.completionCode)) {
      const text = String(args.completionCode).trim();
      const code = cleanCode(text);
      if (text && !code) throw fail('A completion code holds letters, digits, "-" and "_" only, at most 64 characters. Ask the researcher for the code exactly as Prolific shows it. Nothing was changed.', 'INVALID_RECRUITMENT', 'completionCode');
      next.completionCode = code;
    }
    if (given(args?.quotaFullCode)) {
      const text = String(args.quotaFullCode).trim();
      const code = cleanCode(text);
      if (text && !code) throw fail('The code for when places are full holds letters, digits, "-" and "_" only, at most 64 characters. Nothing was changed.', 'INVALID_RECRUITMENT', 'quotaFullCode');
      next.quotaFullCode = code;
    }
  } else {
    if (given(args?.completionCode) || given(args?.quotaFullCode)) {
      throw fail(`${platform === 'connect' ? 'CloudResearch Connect' : 'Another panel'} sends participants back with a return link (returnUrl), not with a completion code here. When the panel only gives ONE code for participants to copy, that is survey_set_completion_code instead. Nothing was changed.`, 'INVALID_RECRUITMENT', 'completionCode');
    }
    if (given(args?.returnUrl)) {
      const text = String(args.returnUrl).trim();
      const url = cleanReturnUrl(text);
      if (text && !url) throw fail('returnUrl must be a whole link that starts with https:// (or http://). Ask the researcher for the link exactly as the platform gives it. Nothing was changed.', 'INVALID_RECRUITMENT', 'returnUrl');
      next.returnUrl = url;
    }
    if (platform === 'connect' && given(args?.idParam)) {
      throw fail('Connect needs no idParam: its parameter is always participantId. Nothing was changed.', 'INVALID_RECRUITMENT', 'idParam');
    }
    if (platform === 'other' && given(args?.idParam)) {
      const text = String(args.idParam).trim().replace(/^[?&]/, '').replace(/=.*$/, '');
      if (text && !PARAM_RE.test(text)) throw fail('idParam is the bare name of the link parameter (letters, digits and "_", starting with a letter), for example uid. Nothing was changed.', 'INVALID_RECRUITMENT', 'idParam');
      next.idParam = text;
    }
  }

  const stored = storedSetting(normalizeRecruitment({ recruitment: storedSetting(next) }));
  const after = normalizeRecruitment({ recruitment: stored });
  if (before && JSON.stringify(storedSetting(before)) === JSON.stringify(stored)) {
    return {
      summary: 'The recruitment setting already was as asked',
      saved: true,
      settingUnchanged: true,
      ...settingReport(before, participantUrl),
      pageChanged: false,
      note: `Nothing needed changing: the study already had this setting. ${settingNote(before, { changed: false })}`,
    };
  }

  const nextConfig = { ...config, recruitment: stored };
  const saved = await save({ surveyConfig: nextConfig, expectedDraftUpdatedAt: draft?.draftUpdatedAt, writer: { tool: RECRUITMENT_TOOL } });
  const missing = recruitmentMissing(after);
  return {
    summary: `Recruitment set to ${platform === 'other' ? 'another panel' : name}${missing.length ? `, still missing ${MISSING_SHORT[missing[0]]}` : ''}`,
    now: describeRecruitment(after),
    saved: true,
    recruitmentSaved: true,
    ...settingReport(after, participantUrl),
    previous: storedSetting(before) || null,
    pageChanged: false,
    ...(published ? { needsPublish: true } : {}),
    note: settingNote(after, { published }),
    draftUpdatedAt: saved?.draftUpdatedAt || null,
    surveyConfig: saved?.surveyConfig || nextConfig,
  };
}

const SLUG_RULE = '2 to 40 characters: lowercase letters, digits and single hyphens (no hyphen first or last)';

/**
 * Set, change or remove the study's short link.
 *
 * @param {{ slug?: string, replaceExisting?: boolean, remove?: boolean }} args
 * @param {{ read: Function, saveSlug: Function }} io
 *   read() → { project: { publicSlug }, surveyConfig, urls: { participant, liveSurvey }, origin? }
 *   saveSlug(slug | '') → { publicSlug } ; throws with slugCode 'taken' | 'forbidden' | 'unavailable' | 'invalid' | 'reserved'
 */
export async function setShortLink(args, { read, saveSlug }) {
  const remove = args?.remove === true;
  const raw = String(args?.slug ?? '').trim();
  // A whole link pasted for the name: the name is what follows /s/.
  const typed = raw.replace(/^https?:\/\/[^/]+/i, '').replace(/^\/?s\//i, '').replace(/^\/+|\/+$/g, '');
  if (remove && typed) throw fail('Pass either slug or remove: true, not both. Nothing was changed.', 'INVALID_SHORT_LINK', 'slug');

  const draft = await read();
  const longUrl = draft?.urls?.liveSurvey || '';
  const origin = longUrl ? new URL(longUrl).origin : 'https://sp-survey.org';
  const before = validatePublicSlug(draft?.project?.publicSlug || draft?.project?.public_slug || '');
  const current = before.ok ? before.slug : '';
  const recruitment = normalizeRecruitment(draft?.surveyConfig || {});
  const linkFor = (slug) => (slug ? customSurveyShareUrl(origin, slug) : longUrl);
  const platformLinkFor = (slug) => (recruitment ? platformStudyLink(linkFor(slug), recruitment) : null);

  if (!remove && !typed) {
    return {
      summary: 'Short link read',
      saved: false,
      listed: true,
      shortLink: current ? linkFor(current) : null,
      slug: current || null,
      longLink: longUrl || null,
      pageChanged: false,
      note: current
        ? 'Nothing was changed. Both links open the same survey.'
        : 'Nothing was changed. The study has only its long link. To make a short one, call again with slug.',
    };
  }

  if (remove) {
    if (!current) {
      return {
        summary: 'The study had no short link',
        saved: true,
        settingUnchanged: true,
        shortLink: null,
        slug: null,
        longLink: longUrl || null,
        pageChanged: false,
        note: 'Nothing needed changing: the study has no short link. Say so.',
      };
    }
    await saveSlug('');
    return {
      summary: `Short link /s/${current} removed`,
      saved: true,
      shortLinkSaved: true,
      shortLink: null,
      slug: null,
      previousShortLink: linkFor(current),
      longLink: longUrl || null,
      participantUrl: longUrl || null,
      ...(recruitment ? { platformLink: platformLinkFor(''), recruitmentPlatform: recruitment.platform } : {}),
      pageChanged: false,
      note: `The short link ${linkFor(current)} no longer works, as of now: anyone who has it (a printed QR code, a link already sent out) reaches nothing. The long link still works; give it to the researcher.${recruitment ? ' The link pasted on the recruitment platform has to be replaced by platformLink.' : ''} Nothing else was changed.`,
    };
  }

  const check = validatePublicSlug(typed);
  if (!check.ok || !check.slug) {
    throw fail(check.code === 'reserved'
      ? `"${check.slug}" is a reserved name. Choose another (${SLUG_RULE}). Nothing was changed.`
      : `The name after /s/ must be ${SLUG_RULE}. A name in another script has to be written in English words or pinyin. Nothing was changed.`,
    'INVALID_SHORT_LINK', 'slug');
  }
  const slug = check.slug;
  if (slug === current) {
    return {
      summary: `The short link already was /s/${slug}`,
      saved: true,
      settingUnchanged: true,
      shortLink: linkFor(slug),
      slug,
      longLink: longUrl || null,
      pageChanged: false,
      note: 'Nothing needed changing: the study already has this short link. Give it to the researcher.',
    };
  }
  if (current && args?.replaceExisting !== true) {
    return {
      summary: `Not changed: the study already has the short link /s/${current}`,
      saved: false,
      exists: true,
      shortLink: linkFor(current),
      slug: current,
      longLink: longUrl || null,
      pageChanged: false,
      note: `The study already has the short link ${linkFor(current)}, and nothing was changed. Changing it makes the old one stop working at once (printed QR codes, links already sent out). When the researcher asked to change it, call again with the same slug and replaceExisting: true. When they only asked for a short link, give them the one they have.`,
    };
  }

  try {
    await saveSlug(slug);
  } catch (error) {
    if (error?.slugCode === 'taken') {
      return {
        summary: `Not saved: /s/${slug} is used by another study`,
        saved: false,
        taken: true,
        shortLink: current ? linkFor(current) : null,
        slug: current || null,
        longLink: longUrl || null,
        pageChanged: false,
        note: `The name "${slug}" is already used by another study, so nothing was changed. Call again with another name (add a word or a year), or ask the researcher which name they would like.`,
      };
    }
    if (error?.slugCode === 'forbidden') {
      return {
        summary: 'Not saved: only the owner of the study can set its short link',
        saved: false,
        forbidden: true,
        pageChanged: false,
        note: 'Only the owner of the study can set or change its short link, so nothing was changed. Say that.',
      };
    }
    if (error?.slugCode === 'unavailable') {
      return {
        summary: 'Not saved: short links are not switched on for this site',
        saved: false,
        unavailable: true,
        pageChanged: false,
        note: 'Short links are not switched on for this site yet, so nothing was changed. Say that, and give the long link.',
      };
    }
    throw error;
  }
  return {
    summary: current ? `Short link changed to /s/${slug}` : `Short link set: /s/${slug}`,
    saved: true,
    shortLinkSaved: true,
    shortLink: linkFor(slug),
    slug,
    ...(current ? { previousShortLink: linkFor(current) } : {}),
    longLink: longUrl || null,
    participantUrl: linkFor(slug),
    ...(recruitment ? { platformLink: platformLinkFor(slug), recruitmentPlatform: recruitment.platform } : {}),
    pageChanged: false,
    note: `${linkFor(slug)} now opens the survey, at once and without publishing. The long link keeps working too.${current ? ` The old short link ${linkFor(current)} no longer works: say so plainly (printed QR codes and links already sent out with it break).` : ''}${recruitment ? ' A recruitment platform is set: the link to paste there is now platformLink (the one pasted before still works when it was the long link).' : ''} Give the researcher the short link written out in full. Nothing else was changed.`,
  };
}

/** What both system prompts say about these two actions. */
export const RECRUITMENT_RULE = 'Recruitment and the short link are the researcher\'s own settings (the "Recruitment and short link" window), and you can set them for them: survey_set_recruitment chooses the recruitment platform (Prolific, CloudResearch Connect, or another panel) with its completion code or return link, and survey_set_short_link gives the study a short link (/s/name). Neither changes the survey, so never rewrite the page or the questions for such a request, and never write a platform\'s code or return link into the page. A Prolific completion code belongs in survey_set_recruitment (it sends participants back to Prolific); survey_set_completion_code is for a panel that has every participant copy one code from the thank-you page. Never make up a code, a link or a parameter name: save what the researcher gave, say what is still missing and ask for it. After setting recruitment, give the link to paste on the platform from the result, written out in full, and the steps. When a result says nothing was saved, say that and why, in plain words.';

/** Asked to set recruitment or a short link, and the reply came without the call. */
export const RECRUITMENT_NOT_DONE_NOTE = '[Platform] The researcher asked about recruitment through a platform or about the study\'s short link, and neither survey_set_recruitment nor survey_set_short_link was called, so nothing was set. If you mean to set it, call the tool now with only what they gave (call it with no arguments to see what is set). If you need something from them first (which platform, the code, the link, the name), ask for it and say plainly that nothing was changed yet. Never say it is set without the call.';

// A run of characters a link can be made of (an HTML-escaped "&" counts as one).
const LINK_RUN = /(?:&amp;|[A-Za-z0-9\-._~:/?#@&=%{}+])+/g;
// What is left of a link when the characters a model gets wrong are taken out: braces and percent signs.
const linkSkeleton = (value) => String(value)
  .replace(/&amp;/g, '&')
  .replace(/%7B/gi, '{')
  .replace(/%7D/gi, '}')
  .replace(/%25/g, '%')
  .replace(/[{}%]/g, '');
const TEMPLATE_SUFFIXES = Object.values(PLATFORM_PRESETS)
  .map((preset) => preset.linkSuffix)
  .filter((suffix) => suffix && /[{}%]/.test(suffix));

/**
 * The reply as the researcher gets it: a platform link the model copied with a brace too many or
 * too few (Prolific's {{%PROLIFIC_PID%}} placeholders) is put right, character for character.
 * A link pasted on Prolific with one wrong brace sends no participant ID. Only a run that is the
 * platform's own ending apart from braces and percent signs is touched; anything else stays.
 */
export function repairPlatformLinks(text) {
  const content = String(text ?? '');
  if (!TEMPLATE_SUFFIXES.length || !content) return content;
  return content.replace(LINK_RUN, (run) => {
    for (const suffix of TEMPLATE_SUFFIXES) {
      const key = suffix.slice(0, suffix.indexOf('=') + 1);
      const at = run.indexOf(key);
      if (at < 0) continue;
      const head = run.slice(0, at);
      let tail = run.slice(at);
      // A full stop or colon after the link belongs to the sentence.
      const trail = (tail.match(/[.:?#]+$/) || [''])[0];
      if (trail) tail = tail.slice(0, tail.length - trail.length);
      if (tail !== suffix && linkSkeleton(tail) === linkSkeleton(suffix)) return `${head}${suffix}${trail}`;
    }
    return run;
  });
}
