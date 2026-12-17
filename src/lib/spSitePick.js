/**
 * "Point it out to the AI": in Studio's preview the researcher presses one
 * button, then clicks the thing on the page they want changed. This script,
 * injected only into that preview, tells the platform what was clicked: its
 * words, what kind of thing it is, the screen it is on, and the ids and
 * classes around it. The platform (not the AI model) finds the matching lines
 * of the page's code from that (worker-lib/agent/pointedTargets.mjs).
 *
 * While pointing is on, a click is only a pointer: it never answers a
 * question or presses the page's own button. One click, then pointing is off.
 *
 * Never injected into participant links.
 */
export const SP_SITE_PICK_SOURCE = String.raw`
(function () {
  if (window.__SP_PICK__) return;

  function clean(text, max) {
    return String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, max);
  }
  function visible(el) {
    if (!el || !el.getClientRects || !el.getClientRects().length) return false;
    var s = window.getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) !== 0;
  }
  function words(el) {
    return clean(el.innerText || el.value || el.getAttribute('aria-label') || el.title || '', 400);
  }

  // The thing the researcher means: the button, picture, field or line of text under the pointer.
  var MEANT = 'button,[role=button],a,label,select,textarea,input,img,video,audio,canvas,svg,h1,h2,h3,h4,h5,h6,p,li,td,th,legend,figcaption,summary';
  function meant(node) {
    var el = node && node.nodeType === 1 ? node : node && node.parentElement;
    if (!el || el === document.documentElement || el === document.body) return null;
    if (el.closest('[data-sp-pick-ui]')) return null;
    var hit = el.closest(MEANT) || el;
    // A tick box or radio button inside its label: the whole choice, words and all.
    if (hit.tagName === 'INPUT' && /^(radio|checkbox)$/i.test(hit.type) && hit.closest('label')) hit = hit.closest('label');
    return hit;
  }

  function kindOf(el) {
    var tag = el.tagName.toLowerCase();
    var type = String(el.getAttribute('type') || '').toLowerCase();
    if (tag === 'input' && type === 'range') return 'slider';
    if (tag === 'input' && (type === 'radio' || type === 'checkbox')) return 'choice';
    if (tag === 'label' && el.querySelector('input[type=radio],input[type=checkbox]')) return 'choice';
    if (tag === 'input' && (type === 'button' || type === 'submit')) return 'button';
    if (tag === 'input' || tag === 'select' || tag === 'textarea') return 'field';
    if (tag === 'button' || tag === 'a' || el.getAttribute('role') === 'button') return el.querySelector('img,picture,video') && !words(el) ? 'image' : 'button';
    if (tag === 'img' || tag === 'video' || tag === 'audio' || tag === 'canvas' || tag === 'svg') return 'image';
    if (/^h[1-6]$/.test(tag) || tag === 'legend') return 'heading';
    return 'text';
  }

  // The words that belong to a field, slider or choice: its label.
  function labelOf(el) {
    var lab = el.closest('label') || (el.id ? document.querySelector('label[for="' + String(el.id).replace(/["\\]/g, '\\$&') + '"]') : null);
    if (lab) return words(lab);
    return clean(el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.title || '', 200);
  }

  // The nearest heading or question text above the thing, for things with few words of their own.
  function near(el) {
    for (var box = el.parentElement, depth = 0; box && box !== document.body && depth < 6; box = box.parentElement, depth += 1) {
      var heads = box.querySelectorAll('h1,h2,h3,h4,legend,label,p,[class*=question],[class*=title],[class*=prompt]');
      for (var i = 0; i < heads.length; i += 1) {
        var head = heads[i];
        if (head === el || head.contains(el) || el.contains(head) || !visible(head)) continue;
        if (!(head.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        var text = words(head);
        if (text) return clean(text, 160);
      }
    }
    return '';
  }

  // What tells this screen from the others: its first heading and its counter ("3 / 20").
  function screenOf() {
    var heads = document.querySelectorAll('h1,h2,h3,legend');
    var title = '';
    for (var i = 0; i < heads.length && !title; i += 1) if (visible(heads[i])) title = words(heads[i]);
    var body = document.body ? String(document.body.innerText || '') : '';
    var counter = /(^|[^0-9:.])([0-9]{1,4})\s*(?:of|out of|\/|／)\s*([0-9]{1,4})(?![0-9:])/i.exec(body);
    return { title: clean(title, 120), counter: counter ? counter[2] + ' / ' + counter[3] : '' };
  }

  function step(el) {
    var tag = el.tagName.toLowerCase();
    var id = el.id ? '#' + el.id : '';
    var cls = typeof el.className === 'string' ? el.className.split(/\s+/).filter(Boolean).slice(0, 3).map(function (c) { return '.' + c; }).join('') : '';
    return tag + id + cls;
  }
  function pathOf(el) {
    var parts = [];
    for (var at = el; at && at !== document.body && at !== document.documentElement && parts.length < 4; at = at.parentElement) parts.unshift(step(at));
    return parts.join(' > ');
  }
  // The thing's own id and classes, and those of the nearest box around it that has an id.
  function classesOf(el) {
    return typeof el.className === 'string' ? el.className.split(/\s+/).filter(Boolean).slice(0, 6).map(function (c) { return c.slice(0, 80); }) : [];
  }
  function names(el) {
    var box = null;
    var around = [];
    for (var at = el.parentElement, depth = 0; at && at !== document.body && depth < 5; at = at.parentElement, depth += 1) {
      if (depth < 3) classesOf(at).forEach(function (c) { if (around.length < 8 && around.indexOf(c) < 0) around.push(c); });
      if (at.id && !box) box = at;
    }
    // A choice is its label; the id the code knows it by is on the box inside.
    var inner = !el.id && el.tagName === 'LABEL' ? el.querySelector('input,select,textarea') : null;
    var id = el.id || (inner && inner.id) || '';
    return {
      id: String(id).slice(0, 80),
      classes: classesOf(el),
      boxId: box ? String(box.id).slice(0, 80) : '',
      boxClasses: around,
    };
  }
  function fileOf(el) {
    var media = /^(img|video|audio)$/i.test(el.tagName) ? el : el.querySelector && el.querySelector('img,video,audio');
    var src = media ? String(media.currentSrc || media.src || '') : '';
    if (!/^https?:/i.test(src)) return '';
    try { return clean(decodeURIComponent(src.split(/[?#]/)[0].split('/').pop() || ''), 120); } catch (e) { return ''; }
  }

  /** What the platform is told about the clicked thing. x, y: where the click was, to take the one line of text under it. */
  function describe(el, x, y) {
    var kind = kindOf(el);
    var text = kind === 'field' || kind === 'slider' || kind === 'choice' ? labelOf(el) : words(el);
    if (kind === 'image' && !text) text = clean(el.getAttribute('alt') || el.getAttribute('aria-label') || '', 200);
    // A click on bare words inside a big box: only the line under the pointer, not everything in the box.
    if (kind === 'text' && text.length > 160 && x != null && document.caretRangeFromPoint) {
      try {
        var range = document.caretRangeFromPoint(x, y);
        var node = range && range.startContainer;
        var line = node && node.nodeType === 3 ? clean(node.nodeValue, 400) : '';
        if (line.length >= 2) text = line;
      } catch (e) { /* the whole box then */ }
    }
    var open = '';
    try {
      var bare = el.cloneNode(false);
      // A picture written into the page (src="data:…") says nothing and is long.
      Array.prototype.slice.call(bare.attributes).forEach(function (a) { if (a.value.length > 80) bare.setAttribute(a.name, a.value.slice(0, 40) + '…'); });
      open = clean(bare.outerHTML.replace(/<\/[a-z0-9-]+>\s*$/i, ''), 240);
    } catch (e) { /* none */ }
    var screen = screenOf();
    var found = names(el);
    var field = el.getAttribute('name') || (el.querySelector && el.querySelector('input,select,textarea') ? (el.querySelector('input,select,textarea').getAttribute('name') || '') : '');
    return {
      kind: kind,
      tag: el.tagName.toLowerCase(),
      text: clean(text, 300),
      near: text && kind !== 'image' && kind !== 'slider' && kind !== 'field' ? '' : near(el),
      file: fileOf(el),
      name: clean(field, 80),
      id: found.id,
      classes: found.classes,
      boxId: found.boxId,
      boxClasses: found.boxClasses,
      path: clean(pathOf(el), 240),
      open: open,
      screen: screen.title,
      counter: screen.counter,
    };
  }

  // ---- Pointing ---------------------------------------------------------------
  // While pointing, a see-through cover lies over the whole page and takes every click, so
  // the page itself is never pressed, and a thing that takes no clicks of its own (a button
  // that is still disabled, something with pointer-events: none) can be pointed at too:
  // what lies under the pointer is looked up by position.
  var on = false;
  var frame = null;
  var cover = null;
  var style = null;
  function post(message) {
    message.source = 'sp-site';
    try { window.parent.postMessage(message, '*'); } catch (e) { /* no host */ }
  }
  function under(x, y) {
    var list = document.elementsFromPoint ? document.elementsFromPoint(x, y) : [];
    for (var i = 0; i < list.length; i++) {
      if (!list[i].closest('[data-sp-pick-ui]')) return list[i];
    }
    return null;
  }
  function outline(el) {
    if (!frame) return;
    if (!el) { frame.style.display = 'none'; return; }
    var r = el.getBoundingClientRect();
    frame.style.display = 'block';
    frame.style.left = (r.left - 3) + 'px';
    frame.style.top = (r.top - 3) + 'px';
    frame.style.width = (r.width + 6) + 'px';
    frame.style.height = (r.height + 6) + 'px';
  }
  function start() {
    if (on) return;
    on = true;
    cover = document.createElement('div');
    cover.setAttribute('data-sp-pick-ui', '');
    cover.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;z-index:2147483646;background:transparent;cursor:crosshair;touch-action:manipulation';
    frame = document.createElement('div');
    frame.setAttribute('data-sp-pick-ui', '');
    frame.style.cssText = 'position:fixed;display:none;z-index:2147483647;border:2px solid #E5372B;border-radius:6px;background:rgba(229,55,43,.10);box-sizing:border-box;transition:all .06s ease-out';
    frame.style.setProperty('pointer-events', 'none', 'important');
    style = document.createElement('style');
    style.setAttribute('data-sp-pick-ui', '');
    // Everything can be found by position while pointing; the cover is on top, so the page gets none of it.
    style.textContent = '*{pointer-events:auto !important}';
    (document.body || document.documentElement).appendChild(cover);
    (document.body || document.documentElement).appendChild(frame);
    (document.head || document.documentElement).appendChild(style);
  }
  function stop() {
    if (!on) return;
    on = false;
    [cover, frame, style].forEach(function (node) {
      if (node && node.parentNode) node.parentNode.removeChild(node);
    });
    cover = null;
    frame = null;
    style = null;
  }
  // While pointing, the page itself hears nothing of the pointer.
  function swallow(event) {
    if (!on) return;
    event.stopImmediatePropagation();
    if (event.type === 'mousedown' || event.type === 'pointerdown') event.preventDefault();
  }
  ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'dblclick', 'contextmenu'].forEach(function (type) {
    window.addEventListener(type, swallow, true);
  });
  window.addEventListener('mousemove', function (event) {
    if (on) outline(meant(under(event.clientX, event.clientY)));
  }, true);
  window.addEventListener('click', function (event) {
    if (!on) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    var x = event.clientX;
    var y = event.clientY;
    var el = meant(under(x, y));
    if (!el) return;
    // The cover goes first: the line of text under the pointer is looked up by position as well.
    stop();
    post({ type: 'picked', target: describe(el, x, y) });
  }, true);
  window.addEventListener('keydown', function (event) {
    if (!on || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    stop();
    post({ type: 'pick-cancelled' });
  }, true);
  window.addEventListener('message', function (event) {
    var data = event.data;
    if (!data || data.source !== 'sp-site-host' || data.type !== 'pick-mode') return;
    if (data.on) start(); else stop();
  });

  window.__SP_PICK__ = { describe: describe, meant: meant };
})();
`;

export const MAX_POINTED = 6;

const KIND_ZH = { button: '按钮', image: '图片', slider: '滑条', choice: '选项', field: '输入框', heading: '标题', text: '文字' };
const KIND_EN = { button: 'button', image: 'picture', slider: 'slider', choice: 'choice', field: 'input field', heading: 'heading', text: 'text' };

function short(text, max) {
  const clean = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

/** The mark of the n-th thing pointed at (0-based): ①, ②, … */
export function pointedMark(index) {
  return String.fromCharCode(0x2460 + Math.max(0, Math.min(19, index)));
}

/**
 * A clicked thing in a few words, for the label over the message box:
 * 「开始」按钮 / 图片（3 / 20） / the button "Start".
 */
export function pointedLabel(target, language = 'zh') {
  const zh = !/^en/i.test(String(language || ''));
  const kind = (zh ? KIND_ZH : KIND_EN)[target?.kind] || (zh ? KIND_ZH.text : KIND_EN.text);
  const words = short(target?.text, zh ? 14 : 24);
  // A thing with no words of its own: the file it showed, the words above it, or where on which screen.
  const where = short(target?.file, 24) || short(target?.near, zh ? 12 : 22) || target?.counter || short(target?.screen, zh ? 12 : 22);
  if (zh) return words ? `「${words}」${kind}` : `${kind}${where ? `（${where}）` : ''}`;
  return words ? `${kind} "${words}"` : `${kind}${where ? ` (${where})` : ''}`;
}

/**
 * The line added under the researcher's message, so the conversation shows
 * (now and when read again later) what "this" was:
 * [指着页面上的：① 「开始」按钮 ② 图片（3 / 20）]
 */
export function pointedLine(targets, language = 'zh') {
  const list = (Array.isArray(targets) ? targets : []).slice(0, MAX_POINTED);
  if (!list.length) return '';
  const zh = !/^en/i.test(String(language || ''));
  const items = list.map((target, index) => `${list.length > 1 ? `${pointedMark(index)} ` : ''}${pointedLabel(target, language)}`).join(zh ? ' ' : ', ');
  return zh ? `[指着页面上的：${items}]` : `[Pointing at: ${items}]`;
}

/** The message as it is sent: the researcher's words, then the line saying what they pointed at. */
export function messageWithPointed(message, targets, language = 'zh') {
  const line = pointedLine(targets, language);
  const text = String(message || '').trim();
  return line ? `${text}\n\n${line}` : text;
}

/** The list with one more thing pointed at: the same thing twice is kept once, and the oldest goes when there are too many. */
export function addPointed(list, target) {
  const current = Array.isArray(list) ? list : [];
  if (!target || typeof target !== 'object') return current;
  const key = (item) => JSON.stringify([item.kind, item.text, item.path, item.id, item.screen, item.counter, item.file]);
  if (current.some((item) => key(item) === key(target))) return current;
  return [...current, target].slice(-MAX_POINTED);
}
