import QRCode from 'qrcode';

/**
 * A share picture for places that show no link cards (WeChat above all): the cover picture,
 * the title, one line under it, and a QR code of the link. Drawn in the browser on a canvas,
 * so it needs nothing on the server. Pictures from other sites must allow cross-origin reads
 * (media.sp-survey.org does); one that does not is left out rather than spoiling the canvas.
 */

const W = 1080;
const PAD = 72;
const FONT = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC", "Segoe UI", Roboto, Arial, sans-serif';
const INK = '#111827';
const MUTED = '#4b5563';
const BAND = '#1f2937';

const CJK = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;

/** Words for Latin text, single characters for Chinese/Japanese/Korean; spaces kept with the word before. */
export function wrapTokens(text) {
  const tokens = [];
  let word = '';
  for (const ch of Array.from(String(text || ''))) {
    if (CJK.test(ch)) {
      if (word) { tokens.push(word); word = ''; }
      tokens.push(ch);
    } else if (ch === ' ') {
      tokens.push(`${word} `);
      word = '';
    } else {
      word += ch;
    }
  }
  if (word) tokens.push(word);
  return tokens;
}

/** Lines that fit `maxWidth` (measured by `measure`), at most `maxLines`; the last one ends in "…" when cut. */
export function wrapLines(text, maxWidth, maxLines, measure) {
  const lines = [];
  let line = '';
  const tokens = wrapTokens(text);
  for (let i = 0; i < tokens.length; i += 1) {
    const next = line + tokens[i];
    if (measure(next.trimEnd()) <= maxWidth || !line) {
      line = next;
      continue;
    }
    lines.push(line.trimEnd());
    line = tokens[i].trimStart();
    if (lines.length === maxLines) {
      line = '';
      // Cut: put "…" at the end of the last line that is kept.
      let last = lines[maxLines - 1];
      while (last && measure(`${last}…`) > maxWidth) last = Array.from(last).slice(0, -1).join('');
      lines[maxLines - 1] = `${last.trimEnd()}…`;
      return lines;
    }
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines;
}

function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) { resolve(null); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawCover(ctx, img, x, y, w, h) {
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / scale;
  const sh = h / scale;
  const sx = (img.naturalWidth - sw) / 2;
  const sy = (img.naturalHeight - sh) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** The link as shown under the QR code: no https://, no trailing slash. */
export function displayLink(url) {
  return String(url || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
}

/** True when the canvas can still be read (no picture from a site that forbids it). */
function canvasReadable(canvas) {
  try { canvas.getContext('2d').getImageData(0, 0, 1, 1); return true; } catch { return false; }
}

/**
 * Draws the picture and resolves to a canvas.
 * { url, title, byline, badge, imageUrl, scanLabel, scanHint }
 */
export async function drawSharePoster({ url, title, byline = '', badge = '', imageUrl = '', scanLabel = 'Scan to open', scanHint = '' }, { tryImage = true } = {}) {
  const [cover, logo, qr] = await Promise.all([
    tryImage ? loadImage(imageUrl) : Promise.resolve(null),
    loadImage('/logo-header.png'),
    QRCode.toDataURL(url, { width: 560, margin: 1, errorCorrectionLevel: 'M' }).then(loadImage),
  ]);

  const measureCanvas = document.createElement('canvas').getContext('2d');
  const titleFont = `700 58px ${FONT}`;
  const bylineFont = `400 34px ${FONT}`;
  measureCanvas.font = titleFont;
  const titleLines = wrapLines(title, W - PAD * 2, 4, (s) => measureCanvas.measureText(s).width);
  measureCanvas.font = bylineFont;
  const bylineLines = byline ? wrapLines(byline, W - PAD * 2, 2, (s) => measureCanvas.measureText(s).width) : [];

  const coverH = cover ? 720 : 0;
  const badgeH = badge ? 64 : 0;
  const titleH = titleLines.length * 76;
  const bylineH = bylineLines.length ? 20 + bylineLines.length * 48 : 0;
  const qrBox = 340;
  const footerH = 132;
  const height = coverH + PAD + badgeH + titleH + bylineH + 56 + qrBox + 56 + footerH;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, height);
  ctx.textBaseline = 'top';

  if (cover) drawCover(ctx, cover, 0, 0, W, coverH);
  let y = coverH + PAD;

  if (badge) {
    ctx.font = `600 32px ${FONT}`;
    ctx.fillStyle = '#1d4ed8';
    ctx.fillText(badge, PAD, y);
    y += badgeH;
  }

  ctx.font = titleFont;
  ctx.fillStyle = INK;
  titleLines.forEach((line, i) => ctx.fillText(line, PAD, y + i * 76));
  y += titleH;

  if (bylineLines.length) {
    y += 20;
    ctx.font = bylineFont;
    ctx.fillStyle = MUTED;
    bylineLines.forEach((line, i) => ctx.fillText(line, PAD, y + i * 48));
    y += bylineLines.length * 48;
  }

  // The QR code with what to do, in a light box.
  y += 56;
  ctx.fillStyle = '#f3f4f6';
  roundRect(ctx, PAD, y, W - PAD * 2, qrBox, 28);
  ctx.fill();
  const qrSize = qrBox - 60;
  ctx.fillStyle = '#ffffff';
  roundRect(ctx, PAD + 30, y + 30, qrSize, qrSize, 16);
  ctx.fill();
  if (qr) ctx.drawImage(qr, PAD + 42, y + 42, qrSize - 24, qrSize - 24);
  const textX = PAD + 30 + qrSize + 44;
  const textW = W - PAD - 30 - textX;
  ctx.fillStyle = INK;
  ctx.font = `700 46px ${FONT}`;
  ctx.fillText(scanLabel, textX, y + 76);
  let ty = y + 144;
  if (scanHint) {
    ctx.font = `400 30px ${FONT}`;
    ctx.fillStyle = MUTED;
    wrapLines(scanHint, textW, 2, (s) => ctx.measureText(s).width).forEach((line, i) => ctx.fillText(line, textX, ty + i * 42));
    ty += 96;
  }
  ctx.font = `400 26px ui-monospace, Menlo, Consolas, monospace`;
  ctx.fillStyle = '#6b7280';
  wrapLines(displayLink(url).replace(/([/?=&])/g, '$1 ').trim(), textW, 2, (s) => ctx.measureText(s).width)
    .forEach((line, i) => ctx.fillText(line.replace(/([/?=&]) /g, '$1'), textX, ty + i * 36));
  y += qrBox + 56;

  // Footer: the platform.
  ctx.fillStyle = BAND;
  ctx.fillRect(0, y, W, footerH);
  if (logo) {
    const lh = 60;
    const lw = (logo.naturalWidth / logo.naturalHeight) * lh;
    ctx.drawImage(logo, PAD, y + (footerH - lh) / 2, lw, lh);
  }
  ctx.font = `500 30px ${FONT}`;
  ctx.fillStyle = '#d1d5db';
  ctx.textAlign = 'right';
  ctx.fillText('sp-survey.org', W - PAD, y + (footerH - 30) / 2);
  ctx.textAlign = 'left';

  // A picture that loaded but cannot be read would spoil saving: draw again without it.
  if (cover && !canvasReadable(canvas)) return drawSharePoster({ url, title, byline, badge, imageUrl, scanLabel, scanHint }, { tryImage: false });
  return canvas;
}

export function canvasToBlob(canvas, type = 'image/png') {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), type));
}
