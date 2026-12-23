/**
 * One look for every email the platform sends (welcome, study invite) and for the Supabase Auth
 * templates (scripts/build-auth-email-templates.mjs writes those from this same layout).
 *
 * Plain on purpose: the logo's black, white and grey, one logo image, one button, text links.
 * Tables and inline styles only, so Gmail, Outlook and Apple Mail draw it the same way; it reads
 * fine with images off (the name is text next to the logo).
 */

const SITE = 'https://sp-survey.org';
export const EMAIL_LOGO_URL = `${SITE}/email/logo.png`;
export const EMAIL_CONTACT = 'contact@sp-survey.org';
const PAPER_DOI_URL = 'https://doi.org/10.1177/23998083261516170';
const GITHUB_URL = 'https://github.com/Sijie-Yang/SP-Survey';

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,'PingFang SC','Microsoft YaHei',sans-serif";
const INK = '#111111';
const TEXT = '#333333';
const MUTED = '#8a8a8a';
const LINE = '#e6e6e6';

export function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** A text link in the body colour of the layout. `href` and `label` are escaped here. */
export function emailLink(href, label) {
  return `<a href="${escapeHtml(href)}" style="color:${INK};text-decoration:underline;white-space:nowrap">${escapeHtml(label ?? href)}</a>`;
}

const FOOTER = {
  zh: {
    sign: 'SP-Survey 团队',
    links: [['网站', SITE], ['模板库', `${SITE}/templates`], ['论文库', `${SITE}/papers`], ['GitHub', GITHUB_URL]],
    contact: '联系我们',
    cite: '在研究中用到 SP-Survey？欢迎引用：',
  },
  en: {
    sign: 'The SP-Survey team',
    links: [['Website', SITE], ['Templates', `${SITE}/templates`], ['Papers', `${SITE}/papers`], ['GitHub', GITHUB_URL]],
    contact: 'Contact',
    cite: 'Using SP-Survey in your research? Please cite:',
  },
};
const CITATION = 'Yang, S., Liang, X., Gu, Y., Quintana, M., Ito, K., Li, J., Torkko, J., Fan, Z., & Biljecki, F. (2026). SP-Survey: An open-source platform and template library for visual assessment of urban environments. <i>Environment and Planning B: Urban Analytics and City Science</i>.';

function footerBlock(lang, reason) {
  const f = FOOTER[lang];
  const small = `font-family:${FONT};font-size:12px;line-height:1.6;color:${MUTED}`;
  const link = (href, label) => `<a href="${escapeHtml(href)}" style="color:${MUTED};text-decoration:underline">${escapeHtml(label)}</a>`;
  const links = [...f.links.map(([label, href]) => link(href, label)), link(`mailto:${EMAIL_CONTACT}`, EMAIL_CONTACT)].join(' &nbsp;·&nbsp; ');
  return `<p style="${small};margin:0 0 10px">${links}</p>
<p style="${small};margin:0 0 10px">${escapeHtml(f.cite)} ${CITATION} ${link(PAPER_DOI_URL, PAPER_DOI_URL)}</p>${reason ? `
<p style="${small};margin:0">${escapeHtml(reason)}</p>` : ''}`;
}

/**
 * The whole HTML of one email.
 *
 * @param {object} mail
 * @param {string} [mail.language]  'zh…' → Chinese footer, anything else English; 'both' → English and Chinese (Auth templates)
 * @param {string} [mail.preheader] the grey line mail apps show after the subject
 * @param {string} mail.heading     plain text
 * @param {string[]} mail.paragraphs each one is HTML already (escape names with escapeHtml)
 * @param {{label: string, url: string}} [mail.button]
 * @param {string[]} [mail.after]   HTML paragraphs under the button
 * @param {string} [mail.reason]    why this person got the email (plain text, footer)
 * @param {boolean} [mail.rawUrl]   keep `button.url` as written (Auth template placeholders)
 */
export function emailLayout({ language = 'en', preheader = '', heading, paragraphs = [], button, after = [], reason = '', rawUrl = false }) {
  const both = language === 'both';
  const lang = /^zh/i.test(String(language || '')) ? 'zh' : 'en';
  const f = FOOTER[lang];
  const p = (html) => `<p style="font-family:${FONT};font-size:15px;line-height:1.7;color:${TEXT};margin:0 0 16px">${html}</p>`;
  const url = button ? (rawUrl ? button.url : escapeHtml(button.url)) : '';
  const buttonHtml = button ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px"><tr>
<td bgcolor="${INK}" style="border-radius:8px"><a href="${url}" style="display:inline-block;padding:12px 24px;font-family:${FONT};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px">${escapeHtml(button.label)}</a></td>
</tr></table>` : '';
  const sign = escapeHtml(both ? FOOTER.en.sign : f.sign);
  return `<!DOCTYPE html>
<html lang="${both ? 'en' : lang}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>SP-Survey</title></head>
<body style="margin:0;padding:0;background:#f4f4f5">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f4f4f5"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
<tr><td style="padding:0 4px 16px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="padding-right:10px"><a href="${SITE}"><img src="${EMAIL_LOGO_URL}" width="36" height="36" alt="" style="display:block;border:0;border-radius:8px"></a></td>
<td style="font-family:${FONT};font-size:18px;font-weight:700;color:${INK};letter-spacing:-0.2px"><a href="${SITE}" style="color:${INK};text-decoration:none">SP-Survey</a></td>
</tr></table>
</td></tr>
<tr><td bgcolor="#ffffff" style="background:#ffffff;border:1px solid ${LINE};border-radius:12px;padding:32px 32px 28px">
<h1 style="font-family:${FONT};font-size:22px;line-height:1.35;font-weight:700;color:${INK};margin:0 0 18px">${escapeHtml(heading)}</h1>
${paragraphs.map(p).join('\n')}
${buttonHtml}
${after.map(p).join('\n')}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid ${LINE};padding-top:18px;font-family:${FONT};font-size:14px;line-height:1.6;color:${TEXT}">${sign}</td></tr></table>
</td></tr>
<tr><td style="padding:20px 8px 0">
${footerBlock(lang, reason)}
</td></tr>
</table>
</td></tr></table>
</body>
</html>`;
}
