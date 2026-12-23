/**
 * Which image folders linked to an SP-Scheme page (spSite.mediaFolders) still
 * matter. No imports, so the worker and the browser share it.
 *
 * A page can show images in four ways: it calls SPSite.getMedia/draw, it
 * declares questions whose images the platform draws (imageCount, media
 * slots, image/media types), it keeps a list of its own image names that the
 * platform fills from the linked folder, or it names files of a folder
 * ("streets/a.jpg"). A page that does none of these shows no images, and a
 * folder linked to it must not keep the study from being published.
 */

const MEDIA_CALL_RE = /SPSite\s*\.\s*(?:getMedia|draw|imageSlot)\s*\(/;
const IMAGE_SLOT_WORD_RE = /^(photo|image|img|stimul|media)|^(pic|pics|picture|pictures)$/;
const SLOT_RE = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\[\s*((?:(?:'[^'\n]*'|"[^"\n]*")\s*,?\s*)*)\]/g;

const isSlotName = (name) => String(name || '')
  .replace(/([a-z\d])([A-Z])/g, '$1 $2')
  .split(/[^A-Za-z]+/)
  .some((word) => IMAGE_SLOT_WORD_RE.test(word.toLowerCase()));

function elementsOf(list, out = []) {
  (Array.isArray(list) ? list : []).forEach((element) => {
    if (!element || typeof element !== 'object') return;
    out.push(element);
    elementsOf(element.elements, out);
    elementsOf(element.templateElements, out);
  });
  return out;
}

/** True when a question gets images: drawn by the platform or from its own media slots. */
export function questionUsesImages(element) {
  const type = String(element?.type || '').toLowerCase();
  return Number(element?.imageCount) > 0
    || (Array.isArray(element?.mediaSlots) && element.mediaSlots.length > 0)
    || (Array.isArray(element?.mediaFolders) && element.mediaFolders.length > 0)
    || /^(image|media)/.test(type);
}

/** True when the page itself reads the library or keeps an image list the platform fills. */
export function pageHtmlUsesImages(html) {
  const text = String(html || '');
  if (MEDIA_CALL_RE.test(text)) return true;
  SLOT_RE.lastIndex = 0;
  let m;
  while ((m = SLOT_RE.exec(text))) if (isSlotName(m[1])) return true;
  return false;
}

/** True when the study's page or its questions show images from the library. */
export function pageUsesImages(config) {
  if (!config?.spSite?.html) return false;
  if (pageHtmlUsesImages(config.spSite.html)) return true;
  return (config.pages || []).some((page) => elementsOf(page?.elements).some(questionUsesImages));
}

/**
 * The linked folders that still matter: all of them while the page shows
 * images, otherwise only those the page names in its own code.
 */
export function foldersPageStillUses(config, folders = config?.spSite?.mediaFolders || []) {
  const list = (Array.isArray(folders) ? folders : []).filter(Boolean);
  if (!list.length || pageUsesImages(config)) return list;
  const html = String(config?.spSite?.html || '');
  return list.filter((folder) => {
    const name = String(folder).replace(/^\/+|\/+$/g, '');
    return name && (html.includes(`${name}/`) || html.includes(`'${name}'`) || html.includes(`"${name}"`));
  });
}

/**
 * A new page that names no folders and brings no images of its own keeps
 * the folders the old page was linked to, as long as it still shows images.
 * A page without images drops them (it would otherwise ask for uploads it
 * never uses and could not be published). Changes `next` in place.
 */
export function carryOldPageFolders(next, base, plan) {
  if (!next?.spSite || plan || next.spSite.mediaFolders?.length) return next;
  const old = foldersPageStillUses(next, base?.spSite?.mediaFolders || []);
  if (old.length) next.spSite.mediaFolders = [...old];
  return next;
}
