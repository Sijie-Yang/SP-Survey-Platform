/**
 * The ethics application pack (ethicsPack.js) as a Word file (.docx), so the
 * researcher can copy and edit it into their committee's forms.
 *
 * Plain Office Open XML written by hand and zipped with fflate (no Word
 * library): A4, a cover page without footer, a running footer with
 * "Page X of Y", highlighted [placeholders], the SP-Survey logo and the
 * sample images.
 *
 * Pure: images come in as bytes with their pixel size.
 */
import { zipSync, strToU8 } from 'fflate';
import { placeholderRuns } from './ethicsPack.js';

const BRAND = '0B3B60';
const MUTED = '4B5563';
const RULE = 'D1D5DB';
const PAGE_W = 11906; // A4 in twips
const PAGE_H = 16838;
const MARGIN = 1134; // 2 cm
const CONTENT_W = PAGE_W - 2 * MARGIN;
const EMU_PER_TWIP = 635;
const SERIF = 'w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="SimSun" w:cs="Times New Roman"';
const SANS = 'w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Microsoft YaHei" w:cs="Arial"';

const xml = (s) => String(s ?? '')
  // Characters XML 1.0 does not allow.
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** One run; line breaks become <w:br/>. */
function run(text, { bold = false, color = '', size = 0, sans = false, highlight = false, caps = false } = {}) {
  const props = [
    sans ? `<w:rFonts ${SANS}/>` : '',
    bold ? '<w:b/>' : '',
    caps ? '<w:caps/>' : '',
    color ? `<w:color w:val="${color}"/>` : '',
    size ? `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>` : '',
    highlight ? '<w:highlight w:val="yellow"/>' : '',
  ].join('');
  const rPr = props ? `<w:rPr>${props}</w:rPr>` : '';
  return String(text).split('\n').map((line, i) => `<w:r>${rPr}${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${xml(line)}</w:t></w:r>`).join('');
}

/** Text with [placeholders] highlighted. */
function runs(text, opts = {}) {
  return placeholderRuns(text).map((r) => run(r.text, { ...opts, highlight: r.ph })).join('');
}

function para(content, { style = '', after = null, before = null, keepNext = false, shade = '', border = '', ind = '', align = '', pageBreakBefore = false } = {}) {
  const pPr = [
    style ? `<w:pStyle w:val="${style}"/>` : '',
    keepNext ? '<w:keepNext/>' : '',
    pageBreakBefore ? '<w:pageBreakBefore/>' : '',
    border,
    shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${shade}"/>` : '',
    after != null || before != null ? `<w:spacing${before != null ? ` w:before="${before}"` : ''}${after != null ? ` w:after="${after}"` : ''}/>` : '',
    ind,
    align ? `<w:jc w:val="${align}"/>` : '',
  ].join('');
  return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${content}</w:p>`;
}

const cellBorders = (bottom = RULE) => `<w:tcBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:right w:val="nil"/><w:bottom w:val="single" w:sz="4" w:color="${bottom}"/></w:tcBorders>`;

function cell(content, width, { shade = '', borders = cellBorders() } = {}) {
  return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${borders}${shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${shade}"/>` : ''}<w:tcMar><w:top w:w="50" w:type="dxa"/><w:bottom w:w="50" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tcMar></w:tcPr>${content}</w:tc>`;
}

function table(rows, widths) {
  const grid = widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="${CONTENT_W}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${rows.join('')}</w:tbl>${para('', { after: 60 })}`;
}

const widthsOf = (percents) => {
  const total = percents.reduce((s, p) => s + p, 0) || 1;
  const out = percents.map((p) => Math.floor((CONTENT_W * p) / total));
  out[out.length - 1] += CONTENT_W - out.reduce((s, w) => s + w, 0);
  return out;
};

const cellPara = (text, opts = {}) => para(runs(text, { size: 19, ...opts }), { after: 0 });

function kvTable(rows) {
  const widths = widthsOf([30, 70]);
  return table(rows.map(([k, v]) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cell(cellPara(k, { bold: true, color: MUTED, sans: true, size: 18 }), widths[0])}${cell(cellPara(v), widths[1])}</w:tr>`), widths);
}

function gridTable(head, rows, percents) {
  const widths = widthsOf(percents || head.map(() => 1));
  const header = `<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>${head.map((h, i) => cell(cellPara(h, { bold: true, color: 'FFFFFF', sans: true, size: 17 }), widths[i], { shade: BRAND, borders: cellBorders(BRAND) })).join('')}</w:tr>`;
  const body = rows.map((r, ri) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${r.map((c, i) => cell(cellPara(c), widths[i], { shade: ri % 2 ? 'FAFBFC' : '' })).join('')}</w:tr>`);
  return table([header, ...body], widths);
}

let drawingId = 0;
function drawing(rId, widthTwips, heightTwips) {
  drawingId += 1;
  const cx = Math.round(widthTwips * EMU_PER_TWIP);
  const cy = Math.round(heightTwips * EMU_PER_TWIP);
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${drawingId}" name="Picture ${drawingId}"/>`
    + '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
    + `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${drawingId}" name="image${drawingId}"/><pic:cNvPicPr/></pic:nvPicPr>`
    + `<pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
    + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>`
    + '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
}

const leftBar = (color, sz = 24) => `<w:pBdr><w:left w:val="single" w:sz="${sz}" w:space="8" w:color="${color}"/></w:pBdr>`;
const box = (color) => `<w:pBdr><w:top w:val="single" w:sz="6" w:space="6" w:color="${color}"/><w:left w:val="single" w:sz="24" w:space="8" w:color="${color}"/><w:bottom w:val="single" w:sz="6" w:space="6" w:color="${color}"/><w:right w:val="single" w:sz="6" w:space="8" w:color="${color}"/></w:pBdr>`;
const hanging = '<w:ind w:left="360" w:hanging="360"/>';

/**
 * @param {object} pack   buildEthicsPack() result
 * @param {object} [assets]
 * @param {{ data: Uint8Array, ext: 'png'|'jpeg', width: number, height: number }} [assets.logo]
 * @param {Record<string, { data, ext, width, height }>} [assets.images]  by stimulus URL
 * @returns {Uint8Array} the .docx file
 */
export function ethicsPackDocx(pack, { logo = null, images = {} } = {}) {
  drawingId = 0;
  const zh = pack.lang === 'zh';
  const media = [];
  const addMedia = (img) => {
    const n = media.length + 1;
    const rId = `rIdImg${n}`;
    media.push({ rId, path: `media/image${n}.${img.ext === 'jpeg' ? 'jpeg' : 'png'}`, data: img.data, ext: img.ext === 'jpeg' ? 'jpeg' : 'png' });
    return rId;
  };

  const body = [];
  // Cover
  if (logo?.data) {
    const h = 850; // 1.5 cm
    body.push(para(drawing(addMedia(logo), Math.round((h * logo.width) / logo.height), h), { after: 240 }));
  }
  body.push(para('', { border: `<w:pBdr><w:bottom w:val="single" w:sz="24" w:space="1" w:color="${BRAND}"/></w:pBdr>`, after: 600 }));
  body.push(para(run(zh ? '供伦理委员会审查的草稿材料' : 'Draft for ethics committee review', { bold: true, color: BRAND, sans: true, size: 18, caps: !zh }), { after: 80 }));
  body.push(para(run(pack.title), { style: 'Title' }));
  body.push(para(run(pack.subtitle, { color: MUTED, size: 22 }), { after: 480 }));
  body.push(para(run(pack.studyTitle, { bold: true, size: 30 }), { after: 240 }));
  body.push(kvTable(pack.cover));
  body.push(para(run(zh ? '目录' : 'Contents', { bold: true, sans: true, color: MUTED, size: 18 }), { before: 240, after: 60 }));
  pack.contents.forEach((c) => body.push(para(run(c, { color: MUTED, size: 19 }), { after: 20 })));
  body.push(para(run(zh ? '重要说明' : 'IMPORTANT', { bold: true, color: BRAND, sans: true, size: 17 }), { before: 480, after: 40, border: box(BRAND), shade: 'F3F6F9' }));
  body.push(para(runs(pack.notice, { sans: true, size: 19 }), { after: 0, border: box(BRAND), shade: 'F3F6F9' }));

  pack.sections.forEach((section, si) => {
    body.push(para(run(section.heading), { style: 'Heading1', pageBreakBefore: si === 0 }));
    section.blocks.forEach((b) => {
      switch (b.t) {
        case 'p': body.push(para(runs(b.text))); break;
        case 'h3': body.push(para(runs(b.text), { style: 'Heading2' })); break;
        case 'note': body.push(para(runs(b.text, { sans: true, size: 18 }), { shade: 'FFF8E6', border: leftBar('D97706') })); break;
        case 'list': b.items.forEach((item) => body.push(para(`${run('•\t')}${runs(item)}`, { ind: hanging, after: 60 }))); break;
        case 'olist': b.items.forEach((item, i) => body.push(para(`${run(`${i + 1}.\t`)}${runs(item)}`, { ind: hanging, after: 60 }))); break;
        case 'kv': body.push(kvTable(b.rows)); break;
        case 'table': body.push(gridTable(b.head, b.rows, b.widths)); break;
        case 'sign':
          body.push(para(runs(b.text), { border: box(RULE), after: 0, before: 120 }));
          body.push(para(run(`☐ ${zh ? '我同意' : 'I agree'}`, { bold: true, sans: true }), { border: box(RULE) }));
          break;
        case 'images': {
          const items = b.items.filter((im) => images[im.url]?.data);
          if (!items.length) break;
          const widths = widthsOf([1, 1, 1]);
          const rows = [];
          for (let i = 0; i < items.length; i += 3) {
            const cells = [0, 1, 2].map((k) => {
              const im = items[i + k];
              if (!im) return cell(para(''), widths[k], { borders: '<w:tcBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/></w:tcBorders>' });
              const img = images[im.url];
              const w = widths[k] - 200;
              const h = Math.round((w * img.height) / img.width);
              const content = para(drawing(addMedia(img), w, Math.min(h, 2400)), { after: 40 }) + cellPara(im.caption, { size: 15, color: MUTED, sans: true });
              return cell(content, widths[k], { borders: '<w:tcBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/></w:tcBorders>' });
            });
            rows.push(`<w:tr><w:trPr><w:cantSplit/></w:trPr>${cells.join('')}</w:tr>`);
          }
          body.push(table(rows, widths));
          break;
        }
        default: break;
      }
    });
  });

  const sectPr = `<w:sectPr><w:footerReference w:type="default" r:id="rIdFooter"/><w:pgSz w:w="${PAGE_W}" w:h="${PAGE_H}"/><w:pgMar w:top="${MARGIN + 113}" w:right="${MARGIN}" w:bottom="${MARGIN}" w:left="${MARGIN}" w:header="567" w:footer="567" w:gutter="0"/><w:titlePg/></w:sectPr>`;
  const document = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
    + `<w:body>${body.join('')}${sectPr}</w:body></w:document>`;

  const field = (instr, placeholder) => `<w:r><w:rPr><w:rFonts ${SANS}/><w:color w:val="6B7280"/><w:sz w:val="15"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:sz w:val="15"/></w:rPr><w:instrText xml:space="preserve"> ${instr} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:rFonts ${SANS}/><w:color w:val="6B7280"/><w:sz w:val="15"/></w:rPr><w:t>${placeholder}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
  const small = (text) => run(text, { color: '6B7280', size: 15, sans: true });
  const pageText = zh
    ? `${small('第 ')}${field('PAGE', '1')}${small(' / ')}${field('NUMPAGES', '1')}${small(' 页')}`
    : `${small('Page ')}${field('PAGE', '1')}${small(' of ')}${field('NUMPAGES', '1')}`;
  const footer = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + `<w:p><w:pPr><w:pBdr><w:top w:val="single" w:sz="4" w:space="4" w:color="${RULE}"/></w:pBdr><w:tabs><w:tab w:val="right" w:pos="${CONTENT_W}"/></w:tabs></w:pPr>${small(pack.footer)}<w:r><w:tab/></w:r>${pageText}</w:p></w:ftr>`;

  const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    + `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts ${SERIF}/><w:sz w:val="21"/><w:szCs w:val="21"/><w:lang w:val="${zh ? 'zh-CN' : 'en-GB'}" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault>`
    + '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="288" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
    + `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="80"/></w:pPr><w:rPr><w:rFonts ${SANS}/><w:b/><w:color w:val="111827"/><w:sz w:val="50"/><w:szCs w:val="50"/></w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="3" w:color="${RULE}"/></w:pBdr><w:spacing w:before="360" w:after="160"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:rFonts ${SANS}/><w:b/><w:color w:val="${BRAND}"/><w:sz w:val="27"/><w:szCs w:val="27"/></w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="60"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:rFonts ${SANS}/><w:b/><w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr></w:style>`
    + '</w:styles>';

  const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
    + '<Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>'
    + media.map((m) => `<Relationship Id="${m.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${m.path}"/>`).join('')
    + '</Relationships>';

  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Default Extension="png" ContentType="image/png"/>'
    + '<Default Extension="jpeg" ContentType="image/jpeg"/>'
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
    + '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>'
    + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
    + '</Types>';

  const rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
    + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
    + '</Relationships>';

  const core = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    + `<dc:title>${xml(`${pack.title}: ${pack.studyTitle}`)}</dc:title><dc:creator>SP-Survey</dc:creator><dc:description>${xml(pack.notice.replace(/[⟦⟧]/g, ''))}</dc:description><dc:identifier>${xml(pack.id)}</dc:identifier>`
    + '</cp:coreProperties>';

  const files = {
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rootRels),
    'docProps/core.xml': strToU8(core),
    'word/document.xml': strToU8(document),
    'word/styles.xml': strToU8(styles),
    'word/footer1.xml': strToU8(footer),
    'word/_rels/document.xml.rels': strToU8(rels),
  };
  media.forEach((m) => { files[`word/${m.path}`] = [m.data, { level: 0 }]; });
  return zipSync(files, { level: 6 });
}
