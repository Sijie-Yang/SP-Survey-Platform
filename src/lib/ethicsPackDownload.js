/**
 * Browser side of the ethics application pack: fetch the logo and the sample
 * images, then save the Word file, or open the print dialog for a PDF.
 */
import { ethicsPackFileName } from './ethicsPack.js';
import { ethicsPackDocx } from './ethicsPackDocx.js';
import { ethicsPackHtml } from './ethicsPackHtml.js';

const LOGO_PATH = '/logo-web-header.png';
const MAX_IMAGE_PX = 1000;

function saveBytes(bytes, filename, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`image failed: ${src}`));
    img.src = src;
  });
}

/** An image as bytes (PNG keeps transparency for the logo; photos become JPEG, at most 1000 px). */
async function imageAsset(src, { png = false } = {}) {
  const img = await loadImage(src);
  const scale = Math.min(1, MAX_IMAGE_PX / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!png) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(img, 0, 0, width, height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, png ? 'image/png' : 'image/jpeg', 0.85));
  if (!blob) throw new Error('image could not be encoded');
  return { data: new Uint8Array(await blob.arrayBuffer()), ext: png ? 'png' : 'jpeg', width, height };
}

const imageUrls = (pack) => pack.sections.flatMap((s) => s.blocks).filter((b) => b.t === 'images').flatMap((b) => b.items.map((im) => im.url));

/** Save the pack as .docx. Images that cannot be loaded are left out. */
export async function downloadEthicsPackDocx(pack) {
  const logo = await imageAsset(LOGO_PATH, { png: true }).catch(() => null);
  const images = {};
  await Promise.all(imageUrls(pack).map(async (url) => {
    try { images[url] = await imageAsset(url); } catch { /* left out */ }
  }));
  const bytes = ethicsPackDocx(pack, { logo, images });
  saveBytes(bytes, `${ethicsPackFileName(pack)}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
}

/**
 * Open the print dialog for the pack (the researcher picks "Save as PDF").
 * Prints from a hidden frame once its images have loaded; the frame's title
 * becomes the suggested file name.
 */
export function printEthicsPackPdf(pack) {
  return new Promise((resolve) => {
    const html = ethicsPackHtml(pack, { logoSrc: `${window.location.origin}${LOGO_PATH}` })
      .replace(/<title>[\s\S]*?<\/title>/, `<title>${ethicsPackFileName(pack)}</title>`);
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    document.body.appendChild(frame);
    const doc = frame.contentDocument;
    doc.open();
    doc.write(html);
    doc.close();
    const images = [...doc.images];
    const ready = Promise.all(images.map((img) => (img.complete ? null : new Promise((r) => { img.onload = r; img.onerror = r; }))));
    const timeout = new Promise((r) => setTimeout(r, 8000));
    Promise.race([ready, timeout]).then(() => {
      const win = frame.contentWindow;
      const parentTitle = document.title;
      // Chrome names the PDF after the top page's title when printing a frame.
      document.title = ethicsPackFileName(pack);
      win.focus();
      win.print();
      document.title = parentTitle;
      setTimeout(() => frame.remove(), 60000);
      resolve();
    });
  });
}
