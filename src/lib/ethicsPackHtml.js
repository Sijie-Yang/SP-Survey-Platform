/**
 * The ethics application pack (ethicsPack.js) as one printable HTML page:
 * A4, cover page, running footer with page numbers. The browser prints it to
 * PDF ("Save as PDF"), which keeps Chinese text and images exact.
 *
 * Pure (string in, string out).
 */

import { placeholderRuns } from './ethicsPack.js';

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Escaped text with [placeholders] highlighted and line breaks kept. */
function rich(text) {
  return placeholderRuns(text)
    .map((r) => (r.ph ? `<mark>${esc(r.text)}</mark>` : esc(r.text)))
    .join('')
    .replace(/\n/g, '<br>');
}

function block(b) {
  switch (b.t) {
    case 'p': return `<p>${rich(b.text)}</p>`;
    case 'h3': return `<h3>${rich(b.text)}</h3>`;
    case 'note': return `<div class="note">${rich(b.text)}</div>`;
    case 'sign': return `<div class="sign"><p>${rich(b.text)}</p><div class="box">☐ ${b.lang === 'zh' ? '我同意' : 'I agree'}</div></div>`;
    case 'list': return `<ul>${b.items.map((x) => `<li>${rich(x)}</li>`).join('')}</ul>`;
    case 'olist': return `<ol>${b.items.map((x) => `<li>${rich(x)}</li>`).join('')}</ol>`;
    case 'kv': return `<table class="kv">${b.rows.map(([k, v]) => `<tr><th>${rich(k)}</th><td>${rich(v)}</td></tr>`).join('')}</table>`;
    case 'table': {
      const cols = (b.widths || []).map((w) => `<col style="width:${w}%">`).join('');
      return `<table class="grid"><colgroup>${cols}</colgroup><thead><tr>${b.head.map((h) => `<th>${rich(h)}</th>`).join('')}</tr></thead>`
        + `<tbody>${b.rows.map((r) => `<tr>${r.map((c) => `<td>${rich(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    }
    case 'images': return `<div class="images">${b.items.map((im) => `<figure><img src="${esc(im.src || im.url)}" alt=""><figcaption>${esc(im.caption)}</figcaption></figure>`).join('')}</div>`;
    default: return '';
  }
}

/**
 * @param {object} pack  buildEthicsPack() result
 * @param {object} [opts]
 * @param {string} [opts.logoSrc]  URL or data: URL of the SP-Survey logo
 * @param {(url:string)=>string} [opts.imageSrc]  maps a stimulus URL to what the page loads
 * @param {boolean} [opts.toolbar]  a bar on screen (not printed) with a "Save as PDF" button
 * @param {string} [opts.title]  page title; browsers suggest it as the PDF file name
 */
export function ethicsPackHtml(pack, { logoSrc = '/logo-web-header.png', imageSrc = (u) => u, toolbar = false, title = '' } = {}) {
  const zh = pack.lang === 'zh';
  const sections = pack.sections.map((s) => `<section id="${esc(s.id)}"><h2>${esc(s.heading)}</h2>${s.blocks.map((b) => block(b.t === 'images'
    ? { ...b, items: b.items.map((im) => ({ ...im, src: imageSrc(im.url) })) }
    : { ...b, lang: pack.lang })).join('')}</section>`).join('');
  return `<!doctype html>
<html lang="${zh ? 'zh-CN' : 'en'}">
<head>
<meta charset="utf-8">
<title>${esc(title || `${pack.title} – ${pack.studyTitle}`)}</title>
<style>
@page { size: A4; margin: 22mm 20mm 20mm 20mm;
  @bottom-left { content: "${esc(pack.footer).replace(/"/g, '\\"')}"; font: 7.5pt Helvetica, Arial, sans-serif; color: #6b7280; }
  @bottom-right { content: "${zh ? '第 " counter(page) " / " counter(pages) " 页' : 'Page " counter(page) " of " counter(pages) "'}"; font: 7.5pt Helvetica, Arial, sans-serif; color: #6b7280; }
}
@page :first { @bottom-left { content: none; } @bottom-right { content: none; } }
:root { --ink: #111827; --muted: #4b5563; --rule: #d1d5db; --brand: #0b3b60; --soft: #f3f6f9; }
* { box-sizing: border-box; }
html { background: #fff; }
body { margin: 0; color: var(--ink); font: 10.5pt/1.55 "Times New Roman", Times, "Songti SC", "SimSun", "Noto Serif CJK SC", serif; }
.sheet { max-width: 170mm; margin: 0 auto; }
@media screen { body { background: #e5e7eb; } .sheet { background: #fff; padding: 22mm 20mm; margin: 24px auto; box-shadow: 0 1px 6px rgba(0,0,0,.15); max-width: 210mm; } }
h1, h2, h3, th, .kicker, figcaption, .meta, .note, mark { font-family: Helvetica, Arial, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif; }
.cover { min-height: 245mm; display: flex; flex-direction: column; page-break-after: always; break-after: page; }
.cover .logo { height: 15mm; align-self: flex-start; }
.cover .rule { border-top: 2.5pt solid var(--brand); margin: 9mm 0 12mm; }
.kicker { font-size: 9pt; letter-spacing: .16em; text-transform: uppercase; color: var(--brand); font-weight: 700; }
.cover h1 { font-size: 25pt; line-height: 1.2; margin: 3mm 0 2mm; color: var(--ink); }
.cover .sub { font-size: 11pt; color: var(--muted); margin: 0 0 12mm; }
.cover .study { font-size: 15pt; font-weight: 700; margin: 0 0 8mm; }
.cover .spacer { flex: 1; }
.contents { margin: 0 0 10mm; font-size: 9.5pt; color: var(--muted); columns: 2; column-gap: 10mm; padding-left: 0; list-style: none; }
.contents li { break-inside: avoid; margin: 0 0 1mm; }
.notice { border: 1pt solid var(--brand); border-left-width: 4pt; background: var(--soft); padding: 4mm 5mm; font: 9.5pt/1.5 Helvetica, Arial, "PingFang SC", "Microsoft YaHei", sans-serif; }
.notice strong { display: block; color: var(--brand); letter-spacing: .08em; text-transform: uppercase; font-size: 8.5pt; margin-bottom: 1mm; }
h2 { font-size: 13.5pt; color: var(--brand); border-bottom: .75pt solid var(--rule); padding-bottom: 1.5mm; margin: 9mm 0 4mm; break-after: avoid; }
section:first-of-type h2 { margin-top: 0; }
h3 { font-size: 10.5pt; margin: 4.5mm 0 1mm; break-after: avoid; }
p { margin: 0 0 2.5mm; }
ul, ol { margin: 0 0 3mm; padding-left: 6mm; }
li { margin: 0 0 1.2mm; }
table { width: 100%; border-collapse: collapse; margin: 0 0 4mm; font-size: 9.5pt; }
table.kv th { width: 30%; text-align: left; vertical-align: top; font-weight: 600; color: var(--muted); padding: 1.8mm 3mm 1.8mm 0; border-bottom: .5pt solid var(--rule); font-size: 9pt; }
table.kv td { padding: 1.8mm 0; border-bottom: .5pt solid var(--rule); vertical-align: top; }
table.grid th { background: var(--brand); color: #fff; text-align: left; padding: 1.6mm 2mm; font-size: 8.5pt; font-weight: 600; }
table.grid td { padding: 1.6mm 2mm; border-bottom: .5pt solid var(--rule); vertical-align: top; overflow-wrap: anywhere; }
table.grid tr:nth-child(even) td { background: #fafbfc; }
table.grid tr { break-inside: avoid; }
thead { display: table-header-group; }
.note { background: #fff8e6; border-left: 3pt solid #d97706; padding: 2.5mm 4mm; margin: 0 0 4mm; font-size: 9pt; }
mark { background: #fff1a8; color: inherit; padding: 0 .4mm; font-size: .92em; }
.images { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3mm; margin: 0 0 4mm; }
figure { margin: 0; break-inside: avoid; }
figure img { width: 100%; height: 34mm; object-fit: cover; display: block; border: .5pt solid var(--rule); }
figcaption { font-size: 7.5pt; color: var(--muted); margin-top: 1mm; overflow-wrap: anywhere; }
.sign { border: .75pt solid var(--rule); padding: 3mm 4mm; margin-top: 3mm; }
.sign .box { font-family: Helvetica, Arial, sans-serif; font-weight: 600; }
.toolbar { position: sticky; top: 0; z-index: 5; display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 10px 16px; background: #0b3b60; color: #fff; font: 14px/1.4 Helvetica, Arial, "PingFang SC", "Microsoft YaHei", sans-serif; }
.toolbar span { flex: 1; min-width: 200px; }
.toolbar button { font: inherit; font-weight: 600; padding: 7px 16px; border: 0; border-radius: 6px; background: #fff; color: #0b3b60; cursor: pointer; }
@media print { .toolbar { display: none; } }
</style>
</head>
<body>
${toolbar ? `<div class="toolbar"><span>${zh ? '预览。黄色[方括号]要在 Word 里填好再提交；这里可以直接存成 PDF 留档或给同事看。' : 'Preview. Fill in the yellow [brackets] in the Word file before you submit; save this as a PDF to keep or to show colleagues.'}</span><button type="button" onclick="window.print()">${zh ? '存为 PDF' : 'Save as PDF'}</button></div>` : ''}
<div class="sheet">
  <div class="cover">
    <img class="logo" src="${esc(logoSrc)}" alt="SP-Survey">
    <div class="rule"></div>
    <div class="kicker">${zh ? '供伦理委员会审查的草稿材料' : 'Draft for ethics committee review'}</div>
    <h1>${esc(pack.title)}</h1>
    <p class="sub">${esc(pack.subtitle)}</p>
    <p class="study">${esc(pack.studyTitle)}</p>
    ${block({ t: 'kv', rows: pack.cover })}
    <div class="spacer"></div>
    <ol class="contents">${pack.contents.map((c) => `<li>${esc(c)}</li>`).join('')}</ol>
    <div class="notice"><strong>${zh ? '重要说明' : 'Important'}</strong>${rich(pack.notice)}</div>
  </div>
  ${sections}
</div>
</body>
</html>`;
}
