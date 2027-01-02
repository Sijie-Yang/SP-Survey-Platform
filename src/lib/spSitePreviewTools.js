/**
 * Preview-only helper for SP-Scheme pages: lets a viewer click through a
 * page screen by screen ("下一页") without answering or waiting.
 *
 * Every SP-Scheme page is its own small app (its own steps, checks and
 * timers), so the platform cannot jump to "page 3". Instead, on each skip
 * request this script, injected only into previews, does what a hurried
 * participant would do on the current screen:
 *   1. answers what is still empty (radio, checkbox, select, slider, text);
 *   2. presses the page's forward button (Next / Continue / Start / Finish …);
 *   3. if the screen is still there, clicks one option in each group of
 *      clickable choices (rating buttons, images to pick);
 *   4. if it is still there, fast-forwards the page's clock (timers, Date,
 *      videos) until the screen changes, so timed views end at once.
 * It stops as soon as the screen changes, so one press = one screen.
 *
 * Never injected into participant links. Pages keep running in real time
 * until a skip is requested.
 */
export const SP_SITE_PREVIEW_TOOLS_SOURCE = String.raw`
(function () {
  if (window.__SP_PREVIEW_TOOLS__) return;
  window.__SP_PREVIEW_TOOLS__ = true;

  // ---- A clock the preview can move forward --------------------------------
  var offset = 0;
  var RealDate = Date;
  var realNow = RealDate.now.bind(RealDate);
  function now() { return realNow() + offset; }
  function PreviewDate() {
    var a = arguments;
    if (!(this instanceof PreviewDate)) return new RealDate(now()).toString();
    if (a.length === 0) return new RealDate(now());
    return new (Function.prototype.bind.apply(RealDate, [null].concat(Array.prototype.slice.call(a))))();
  }
  PreviewDate.prototype = RealDate.prototype;
  try { RealDate.prototype.constructor = PreviewDate; } catch (e) { /* keep the original */ }
  PreviewDate.now = now;
  PreviewDate.parse = RealDate.parse;
  PreviewDate.UTC = RealDate.UTC;
  window.Date = PreviewDate;
  if (window.performance && performance.now) {
    var realPerf = performance.now.bind(performance);
    try { performance.now = function () { return realPerf() + offset; }; } catch (e) { /* read-only */ }
  }
  if (window.requestAnimationFrame) {
    var realRaf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = function (cb) {
      return realRaf(function () { cb(window.performance ? performance.now() : now()); });
    };
  }

  var realSetTimeout = window.setTimeout.bind(window);
  var realClearTimeout = window.clearTimeout.bind(window);
  var realSetInterval = window.setInterval.bind(window);
  var realClearInterval = window.clearInterval.bind(window);
  var timers = {};
  function invoke(fn, args) {
    if (typeof fn === 'function') fn.apply(window, args);
    else if (typeof fn === 'string') (0, eval)(fn);
  }
  window.setTimeout = function (fn, ms) {
    var args = Array.prototype.slice.call(arguments, 2);
    var delay = Math.max(0, Number(ms) || 0);
    var id = realSetTimeout(function () { delete timers[id]; invoke(fn, args); }, delay);
    timers[id] = { fn: fn, args: args, due: now() + delay, repeat: 0 };
    return id;
  };
  window.clearTimeout = function (id) { delete timers[id]; realClearTimeout(id); };
  window.setInterval = function (fn, ms) {
    var args = Array.prototype.slice.call(arguments, 2);
    var delay = Math.max(1, Number(ms) || 0);
    var id = realSetInterval(function () { if (timers[id]) timers[id].due = now() + delay; invoke(fn, args); }, delay);
    timers[id] = { fn: fn, args: args, due: now() + delay, repeat: delay };
    return id;
  };
  window.clearInterval = function (id) { delete timers[id]; realClearInterval(id); };

  function wait(ms) { return new Promise(function (resolve) { realSetTimeout(resolve, ms); }); }

  // Pictures a page loads ahead of showing them (new Image()): many pages
  // start a trial only when its picture has arrived.
  var RealImage = window.Image;
  var preloading = [];
  window.Image = function (w, h) {
    var im = arguments.length > 1 ? new RealImage(w, h) : arguments.length ? new RealImage(w) : new RealImage();
    preloading.push(im);
    return im;
  };
  window.Image.prototype = RealImage.prototype;
  // Pictures a page paints on a canvas (a 360° panorama, a picture it zooms or crops) are on screen
  // too, though no img shows them: every canvas notes the sources drawn on it (2D drawImage, WebGL
  // textures), and a canvas drawn from another canvas takes that one's sources along.
  var CANVAS_SRC = '__spDrawn';
  function drawnSource(src) {
    if (!src) return '';
    if (src[CANVAS_SRC]) return src[CANVAS_SRC].join('|');
    return String(src.currentSrc || src.src || '');
  }
  function noteDrawn(canvas, src) {
    var from = drawnSource(src);
    if (!canvas || !from) return;
    var list = canvas[CANVAS_SRC] || (canvas[CANVAS_SRC] = []);
    from.split('|').forEach(function (s) { if (s && list.indexOf(s) < 0) { list.push(s); if (list.length > 50) list.shift(); } });
  }
  function wrapDraw(proto, name, srcAt) {
    if (!proto || typeof proto[name] !== 'function') return;
    var real = proto[name];
    proto[name] = function () {
      try { noteDrawn(this.canvas, arguments[srcAt(arguments.length)]); } catch (e) { /* never in the page's way */ }
      return real.apply(this, arguments);
    };
  }
  // Pixels read from one canvas (getImageData) and put on another (putImageData), as a panorama
  // viewer does to project its picture: the sources of every canvas read go along with them.
  var readFrom = { __spDrawn: [] };
  [window.CanvasRenderingContext2D, window.OffscreenCanvasRenderingContext2D].forEach(function (ctx) {
    if (!ctx) return;
    wrapDraw(ctx.prototype, 'drawImage', function () { return 0; });
    var realGet = ctx.prototype.getImageData;
    if (typeof realGet === 'function') {
      ctx.prototype.getImageData = function () {
        try { noteDrawn(readFrom, this.canvas); } catch (e) { /* never in the page's way */ }
        return realGet.apply(this, arguments);
      };
    }
    var realPut = ctx.prototype.putImageData;
    if (typeof realPut === 'function') {
      ctx.prototype.putImageData = function () {
        try { noteDrawn(this.canvas, readFrom); } catch (e) { /* never in the page's way */ }
        return realPut.apply(this, arguments);
      };
    }
  });
  [window.WebGLRenderingContext, window.WebGL2RenderingContext].forEach(function (gl) {
    if (!gl) return;
    // texImage2D(target, level, internalformat, format, type, source) or the long form ending in the source.
    wrapDraw(gl.prototype, 'texImage2D', function (n) { return n - 1; });
    wrapDraw(gl.prototype, 'texSubImage2D', function (n) { return n - 1; });
  });
  function canvasPictures() {
    var out = [];
    all('canvas').forEach(function (el) { (el[CANVAS_SRC] || []).forEach(function (s) { out.push(s); }); });
    return out;
  }
  function imagesLoading() {
    preloading = preloading.filter(function (im) { return im.src && !im.complete; });
    return preloading.length > 0 || Array.prototype.some.call(document.images, function (im) { return im.src && !im.complete && visible(im); });
  }
  // "tries" tenths of a second at most. Looked at every 10 ms: a picture is usually there within a few.
  async function imagesReady(tries) {
    var waited = false;
    for (var w = 0; w < tries * 10 && imagesLoading(); w += 1) { waited = true; await wait(10); }
    if (waited) await wait(10); // their load handlers run just after
  }

  // Answers travel to the platform and back; a page usually moves on only
  // after that reply, so count the ones still on their way.
  var inflight = 0;
  // Who waits for the last reply.
  var idle = [];
  function track(name) {
    var original = window.SPSite && window.SPSite[name];
    if (typeof original !== 'function') return;
    window.SPSite[name] = function () {
      var done = function () {
        inflight = Math.max(0, inflight - 1);
        if (inflight) return;
        var told = idle;
        idle = [];
        told.forEach(function (go) { go(); });
      };
      inflight += 1;
      var p;
      try { p = original.apply(window.SPSite, arguments); } catch (e) { done(); throw e; }
      if (p && typeof p.then === 'function') p.then(done, done); else done();
      return p;
    };
  }
  track('answer');
  track('complete');
  // Goes on the moment the last reply is in (the page's own "then" has run by then), after 3 s at the latest.
  async function replies() {
    if (inflight <= 0) return;
    await Promise.race([new Promise(function (resolve) { idle.push(resolve); }), wait(3000)]);
  }

  // ---- What is on screen -----------------------------------------------------
  function visible(el) {
    if (!el || !el.getClientRects || !el.getClientRects().length) return false;
    var s = window.getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) !== 0;
  }
  function all(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)).filter(visible); }
  function label(el) {
    return String(el.innerText || el.value || el.getAttribute('aria-label') || el.title || '').replace(/\s+/g, ' ').trim();
  }
  // Trial counters ("Image 3 of 17", "2 / 40") tell trials apart.
  var COUNTER_RE = /(^|[^0-9:.])([0-9]{1,4})\s*(?:of|out of|\/|／)\s*([0-9]{1,4})(?![0-9:])/gi;
  function counters() {
    var text = document.body ? String(document.body.innerText || '') : '';
    var out = [], m;
    COUNTER_RE.lastIndex = 0;
    while ((m = COUNTER_RE.exec(text)) && out.length < 10) out.push(m[2] + '/' + m[3]);
    return out.join(',');
  }
  // Other digits are left out so a running countdown ("12 s") does not count as a new screen.
  function signature() {
    var parts = [];
    all('img,video,audio,canvas').forEach(function (el) { parts.push(el.tagName + ':' + (el.currentSrc || el.src || el.width)); });
    all('input,select,textarea').forEach(function (el) { parts.push((el.name || el.id || el.type) + ':' + el.type); });
    all('h1,h2,h3,h4,legend,button,[role=button]').forEach(function (el) { parts.push(label(el)); });
    // Colour swatches and pictures drawn as backgrounds.
    all('[style*="background"]').forEach(function (el) { parts.push(el.getAttribute('style')); });
    all('.prog,.progress,[class*=prog],[class*=step],[class*=counter]').forEach(function (el) { parts.push(label(el)); });
    // The words on screen (a new stimulus word, a new statement).
    parts.push(document.body ? String(document.body.innerText || '').slice(0, 3000) : '');
    return parts.join('|').replace(/[0-9]+/g, '') + '#' + counters();
  }

  function pictures() {
    return all('img,video').map(function (el) { return el.currentSrc || el.src || ''; }).join('|');
  }
  // What makes a screen this screen: its pictures, fields, headings and trial counter. A message that comes up
  // ("please answer every row") or a choice that lights up leaves it as it is.
  function sceneBody() {
    var parts = [];
    all('img,video,audio,canvas').forEach(function (el) { parts.push(el.tagName + ':' + (el.currentSrc || el.src || el.width)); });
    all('input,select,textarea').forEach(function (el) { parts.push((el.name || el.id || el.type) + ':' + el.type); });
    all('h1,h2,h3,h4,legend').forEach(function (el) { parts.push(label(el)); });
    return parts.join('|');
  }
  function scene() { return sceneBody() + '#' + counters(); }

  // 取消 / 移除 / 上移 / 下移: the small buttons beside something already chosen ("your picks: 1st … [up] [down] [remove]").
  // Pressed as a choice, 取消 took away the tile just picked, so a "pick 3 of 12" screen never unlocked and the
  // walk went past it; the answer the page then sends was never tried (a refused one went unseen, 2026-12-30).
  var BACK_RE = /\b(back|previous|prev|undo|again|over|restart|reset|close|pause|cancel|clear|remove|delete|replay)\b|上一|返回|重新|撤销|取消|移除|上移|下移|清除|删除|关闭|暂停|✕|×|‹|&lsaquo;/i;
  var FORWARD_RE = /\b(next|continue|start|begin|submit|finish|finished|done|proceed|go|ok|okay|i agree|agree|enter|confirm|save|send|complete|play|show|ready)\b|下一|继续|开始|提交|完成|确定|确认|进入|同意|保存|›|→|»|▶/i;

  // A language switch (EN | 中文) changes the words on screen and nothing else: pressing it is not an answer
  // and not the way forward. It is left alone until nothing else on the screen can be pressed (a first screen
  // that only asks for the language).
  var LANG_RE = /^(en|eng|english|zh|zh-cn|zh-tw|cn|中文|中|英|英文|简体|繁體|简体中文|繁體中文|日本語|한국어|français|español|deutsch|português|italiano|русский|bahasa|bahasa melayu|bahasa indonesia|melayu|ไทย|tiếng việt|العربية|हिन्दी|தமிழ்|nederlands|türkçe)$/i;
  var langOk = false;
  function languageSwitch(el) {
    if (!el || !el.getAttribute) return false;
    if (el.hasAttribute('data-lang') || el.hasAttribute('data-language') || el.hasAttribute('data-locale') || el.hasAttribute('hreflang')) return true;
    return LANG_RE.test(label(el));
  }

  function clickables() {
    return all('button,input[type=submit],input[type=button],a[role=button],[role=button],a[href="#"]').filter(function (el) {
      return !el.disabled && el.getAttribute('aria-disabled') !== 'true';
    });
  }
  // A button that leaves the study ("不同意", "退出研究", "I do not agree"): not the way forward. "不同意" holds
  // the forward word "同意", and it used to be pressed on every walk, so the main part was never walked.
  // The second walk (other choices) still presses it, as before: that is the walk that meets an early end.
  // A button that also says how to go on ("完成并退出", "Submit and exit") stays a forward button.
  var DECLINE_RE = /不同意|不参加|不参与|不愿意|拒绝|退出|放弃|\b(decline|disagree|do not agree|don['’]?t agree|not agree|no,? thanks|exit|quit|withdraw|opt out)\b/gi;
  function declines(t) {
    DECLINE_RE.lastIndex = 0;
    if (!DECLINE_RE.test(t)) return false;
    return !FORWARD_RE.test(t.replace(DECLINE_RE, ' '));
  }
  // A button that keeps the progress and leaves for now ("保存并稍后继续", "Save and continue later") on a
  // task over several visits: not the way forward, unless it also finishes ("提交并离开").
  var LATER_RE = /稍后|以后再|先离开|暂时离开|保存并离开|下次再|\b(later|save and (exit|leave|quit)|leave for now|come back)\b/i;
  var FINISH_RE = /提交|完成|\b(submit|finish)\b/i;
  function leavesForNow(t) { return LATER_RE.test(t) && !FINISH_RE.test(t); }
  // A button that only shows the picture larger ("放大看细节", "zoom"). It is no choice: pressed as one, it
  // opened a large view over the screen, the walk took that for a new screen and began again at the same
  // button, and the 1–7 rows under the picture were never answered (production 2026-12-24, a street rating
  // study that works for participants was reported as a screen that cannot be finished).
  var ZOOM_RE = /放大|大图|原图|看细节|全屏|\b(zoom|enlarge|magnify|full ?screen|view larger|larger)\b|🔍/i;
  function forwardButton() {
    var buttons = clickables().filter(function (b) { var t = label(b); return t && !BACK_RE.test(t) && !leavesForNow(t) && (langOk || !languageSwitch(b)) && (window.__SP_WALK_ALT__ || !declines(t)); });
    var forward = buttons.filter(function (b) { return FORWARD_RE.test(label(b)); });
    if (forward.length) return forward[forward.length - 1];
    // The only button on screen is the way forward, unless it is a picture to choose
    // or the page's real forward button is there, switched off.
    if (buttons.length !== 1 || buttons[0].querySelector('img,picture,video') || lockedForward()) return null;
    return buttons[0];
  }

  // A forward button that is there but switched off: the page wants every
  // row answered first.
  function isOff(el) { return el.disabled || el.getAttribute('aria-disabled') === 'true'; }
  function lockedForwardButton() {
    return all('button,input[type=submit],input[type=button],[role=button]').filter(function (el) {
      var t = label(el);
      return isOff(el) && FORWARD_RE.test(t) && !BACK_RE.test(t) && !leavesForNow(t);
    })[0] || null;
  }
  function lockedForward() { return !!lockedForwardButton(); }

  // ---- Answering what is empty -----------------------------------------------
  function setValue(el, value) {
    var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    var desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, value); else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function groupKey(el) {
    if (el.name) return el.type + ':' + el.name;
    var box = el.closest('fieldset,[role=radiogroup],tr,li,.row,.item,.q,div');
    // No box around it at all (two "I agree" ticks straight in a <section>): each stands alone. They used
    // to fall into one group, only the first was ticked, and a page that works was reported as stuck.
    return el.type + ':box:' + Array.prototype.indexOf.call(document.querySelectorAll('*'), box || el);
  }
  // Ticks one radio or checkbox the way a participant does: on its box when the box is on screen, else on
  // its words. A box that stays empty after its own click while its words tick it is a page fault (the page
  // undoes the box's click, e.g. preventDefault on the label and a toggle by hand): said to the walk once.
  var deadBoxSaid = [];
  function tick(pick) {
    var lab = pick.closest('label') || (pick.id && document.querySelector('label[for="' + pick.id + '"]'));
    if (!visible(pick) && lab) lab.click();
    else {
      pick.click();
      if (!pick.checked && lab && visible(lab) && !pick.disabled) {
        lab.click();
        var words = label(lab).slice(0, 80);
        if (pick.checked && deadBoxSaid.indexOf(words) < 0) {
          deadBoxSaid.push(words);
          window.parent.postMessage({ source: 'sp-site', type: 'dead-box', message: words || pick.type }, '*');
        }
      }
    }
    if (!pick.checked) { pick.checked = true; pick.dispatchEvent(new Event('input', { bubbles: true })); pick.dispatchEvent(new Event('change', { bubbles: true })); }
  }
  // One more tick in a group of checkboxes that has a tick already and an empty box left. For a screen whose
  // forward button did nothing with one tick: "I am the guardian" and "I am the child" in one box both have
  // to be ticked. On a fresh screen no group has a tick yet, so nothing is touched.
  function tickOneMore() {
    var groups = {};
    Array.prototype.slice.call(document.querySelectorAll('input[type=checkbox]')).forEach(function (el) {
      if (el.disabled) return;
      var lab = el.closest('label') || (el.id && document.querySelector('label[for="' + el.id + '"]'));
      if (visible(el) || (lab && visible(lab))) (groups[groupKey(el)] = groups[groupKey(el)] || []).push(el);
    });
    var keys = Object.keys(groups);
    for (var i = 0; i < keys.length; i += 1) {
      var list = groups[keys[i]];
      var rest = list.filter(function (el) { return !el.checked; });
      if (rest.length && rest.length < list.length) { tick(rest[0]); return true; }
    }
    return false;
  }
  var rangeTurn = 0;
  function fillInputs() {
    var changed = false;
    var groups = {};
    all('input[type=radio],input[type=checkbox]').forEach(function (el) {
      if (el.disabled) return;
      (groups[groupKey(el)] = groups[groupKey(el)] || []).push(el);
    });
    // Radios hidden behind styled labels count too.
    Array.prototype.slice.call(document.querySelectorAll('input[type=radio],input[type=checkbox]')).forEach(function (el) {
      if (el.disabled || visible(el)) return;
      var lab = el.closest('label') || (el.id && document.querySelector('label[for="' + el.id + '"]'));
      if (lab && visible(lab)) (groups[groupKey(el)] = groups[groupKey(el)] || []).push(el);
    });
    Object.keys(groups).forEach(function (k) {
      var list = groups[k];
      if (list.some(function (el) { return el.checked; })) return;
      // The walk-through check's second pass takes the last choice of a
      // single-choice question, to meet a path that ends the survey early.
      var pick = window.__SP_WALK_ALT__ && list[0].type === 'radio' ? list[list.length - 1] : list[0];
      // Third pass: the one in the middle.
      if (window.__SP_WALK_EDGE__ && list[0].type === 'radio') pick = list[Math.floor(list.length / 2)];
      tick(pick);
      changed = true;
    });
    // Lists with the same options (rank 1-6 with one list per item) get
    // different values, so a "use each rank once" check passes.
    var used = {};
    all('select').forEach(function (el) {
      if (el.disabled || (el.value && el.selectedIndex > 0) || (el.value && el.options[0] && el.options[0].value)) return;
      var opts = Array.prototype.filter.call(el.options, function (o) { return o.value && !o.disabled; });
      if (!opts.length) return;
      var key = opts.map(function (o) { return o.value; }).join('|');
      var n = used[key] = (used[key] || 0) + 1;
      setValue(el, opts[window.__SP_WALK_ALT__ ? (opts.length - (n % opts.length)) % opts.length : (n - 1) % opts.length].value);
      changed = true;
    });
    all('input[type=range]').forEach(function (el) {
      if (el.disabled || el.dataset.spPreviewFilled) return;
      var min = Number(el.min || 0), max = Number(el.max || 100);
      el.dataset.spPreviewFilled = '1';
      ['pointerdown', 'mousedown'].forEach(function (t) { el.dispatchEvent(new Event(t, { bubbles: true })); });
      // The walk-through check tries the two ends in turn (top first), so a
      // scale the page offers but the question does not accept shows up.
      var value = Math.round((min + max) / 2);
      if (window.__SP_WALK_ENDS__) value = (rangeTurn++ % 2 === 0) ? max : min;
      setValue(el, String(value));
      ['pointerup', 'mouseup', 'click'].forEach(function (t) { el.dispatchEvent(new Event(t, { bubbles: true })); });
      changed = true;
    });
    all('input:not([type]),input[type=text],input[type=number],input[type=email],input[type=tel],input[type=url],input[type=date],textarea').forEach(function (el) {
      if (el.disabled || el.readOnly || String(el.value).trim()) return;
      var v = 'preview';
      if (el.type === 'number') {
        var lo = el.min !== '' ? Number(el.min) : NaN, hi = el.max !== '' ? Number(el.max) : NaN;
        v = String(!isNaN(lo) && !isNaN(hi) ? Math.round((lo + hi) / 2) : !isNaN(lo) ? lo : !isNaN(hi) ? Math.min(hi, 30) : 30);
        // The other passes of the walk-through check try the two ends (an age below the limit ends the survey).
        if (window.__SP_WALK_ALT__) v = String(!isNaN(lo) ? lo : 1);
        if (window.__SP_WALK_EDGE__) v = String(!isNaN(hi) ? hi : 99);
      } else if (el.type === 'email') v = 'preview@example.com';
      else if (el.type === 'tel') v = '12345678';
      else if (el.type === 'url') v = 'https://example.com';
      else if (el.type === 'date') v = new RealDate(realNow()).toISOString().slice(0, 10);
      else if (el.inputMode === 'numeric' || el.inputMode === 'decimal' || /\d|0-9/.test(el.pattern || '')) {
        v = '30';
        // "Exactly 4 digits" (a postcode, a year): as many digits as the box or its label asks for.
        var lab = el.id ? document.querySelector('label[for="' + el.id + '"]') : null;
        var hint = (el.pattern || '') + ' ' + (lab ? label(lab) : '') + ' ' + (el.placeholder || '') + ' ' + (el.title || '') + ' ' + (el.parentElement ? label(el.parentElement).slice(0, 200) : '');
        var want = /\{([0-9]{1,2})\}/.exec(el.pattern || '') || /([0-9]{1,2})\s*-?\s*(?:digits?|位)/i.exec(hint);
        if (want && Number(want[1]) >= 1 && Number(want[1]) <= 12) v = '123456789012'.slice(0, Number(want[1]));
      }
      else if (el.maxLength > 0 && el.maxLength < 7) v = 'p';
      else if (el.tagName === 'TEXTAREA') {
        // Long enough for pages that ask for "at least five lines".
        v = 'Preview answer, written by the preview so the page can go on.';
        v = [v, v, v, v, v, v].join('\n');
      }
      if (el.minLength > v.length) v = new Array(Math.ceil(el.minLength / v.length) + 1).join(v + ' ');
      if (el.maxLength > 0) v = v.slice(0, el.maxLength);
      setValue(el, v);
      changed = true;
    });
    // A photo or file to give (often a hidden box behind a "take photo" button): a tiny picture made
    // here, so a screen that waits for a photo can be passed. Nothing is sent anywhere in a preview.
    Array.prototype.slice.call(document.querySelectorAll('input[type=file]')).forEach(function (el) {
      if (el.disabled || (el.files && el.files.length) || el.dataset.spPreviewFilled) return;
      if (typeof DataTransfer !== 'function' || typeof File !== 'function') return;
      try {
        var raw = atob(PREVIEW_PNG), bytes = new Uint8Array(raw.length);
        for (var i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
        var audio = /audio/i.test(el.accept || ''), video = /video/i.test(el.accept || '');
        var file = new File([bytes], audio ? 'preview.webm' : video ? 'preview.mp4' : 'preview.png', { type: audio ? 'audio/webm' : video ? 'video/mp4' : 'image/png' });
        var dt = new DataTransfer();
        dt.items.add(file);
        el.files = dt.files;
        el.dataset.spPreviewFilled = '1';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        changed = true;
      } catch (e) { /* this browser cannot set a file box */ }
    });
    return changed;
  }
  var PREVIEW_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  // Sliders or number boxes that must add up to a total (100 points over five items): the page keeps its
  // forward button off until they do. The whole total goes to the first one, the rest to their lowest value.
  async function fillToTotal() {
    var list = all('input[type=range],input[type=number]').filter(function (el) { return !el.disabled && !el.readOnly; });
    if (list.length < 2) return false;
    var totals = [];
    try {
      (window.SPSite.getQuestions() || []).forEach(function (q) { if (q && q.kind === 'allocation' && q.budget > 0) totals.push(Number(q.budget)); });
    } catch (e) { /* no questions */ }
    var top = Number(list[0].max);
    if (isFinite(top) && top > 0 && list.every(function (el) { return Number(el.max) === top; })) totals.push(top);
    totals.push(100);
    var low = function (el) { var m = Number(el.min); return isFinite(m) ? m : 0; };
    for (var t = 0; t < totals.length; t += 1) {
      if (totals.indexOf(totals[t]) !== t) continue;
      var rest = 0;
      for (var i = 1; i < list.length; i += 1) rest += low(list[i]);
      for (var k = 0; k < list.length; k += 1) {
        ['pointerdown', 'mousedown'].forEach(function (type) { list[k].dispatchEvent(new Event(type, { bubbles: true })); });
        setValue(list[k], String(k === 0 ? Math.max(low(list[0]), totals[t] - rest) : low(list[k])));
        ['pointerup', 'mouseup', 'click'].forEach(function (type) { list[k].dispatchEvent(new Event(type, { bubbles: true })); });
      }
      // A page that saves each box first switches its button on when the save is in.
      if (inflight > 0) { await replies(); await wait(0); }
      if (forwardButton()) return true;
    }
    return false;
  }

  // Rows of radio buttons with the same number of choices that may not get the same answer ("most" and
  // "least" out of four photos): the page keeps its forward button off while two rows agree. Each row
  // takes the choice one further along than the row before it.
  function spreadRadios() {
    var groups = {};
    var order = [];
    Array.prototype.slice.call(document.querySelectorAll('input[type=radio]')).forEach(function (el) {
      if (el.disabled) return;
      var lab = el.closest('label') || (el.id && document.querySelector('label[for="' + el.id + '"]'));
      if (!visible(el) && !(lab && visible(lab))) return;
      var k = groupKey(el);
      if (!groups[k]) { groups[k] = []; order.push(k); }
      groups[k].push(el);
    });
    var n = order.length ? groups[order[0]].length : 0;
    if (order.length < 2 || n < order.length) return false;
    if (!order.every(function (k) { return groups[k].length === n; })) return false;
    var first = 0;
    groups[order[0]].forEach(function (el, i) { if (el.checked) first = i; });
    var changed = false;
    order.forEach(function (k, g) {
      var pick = groups[k][(first + g) % n];
      if (pick.checked) return;
      tick(pick);
      changed = true;
    });
    return changed;
  }

  // Roles of something a participant presses. A role that only names a set of things (group, radiogroup,
  // list) or describes one (img, heading) is not one: a row of 1–7 buttons inside role="group" was taken
  // for the thing to press, the buttons in it were dropped as "inside it", and the walk stopped there.
  var PRESS_ROLE_RE = /^(button|radio|option|slider|checkbox|switch|tab|link|menuitem|menuitemradio|menuitemcheckbox|gridcell|treeitem|spinbutton)$/i;
  // Clickable choices the page drew itself: rating buttons, images to pick.
  function optionItems() {
    var forward = forwardButton();
    var areas = dragTargets().filter(drawingArea);
    var cands = all('button,[role=button],[role=radio],[role=option],[role=slider],[data-v],[data-value],img,figure,.opt,.option,.choice,.card,div,span,li,td').filter(function (el) {
      if (el === forward || el.disabled || BACK_RE.test(label(el)) || leavesForNow(label(el)) || ZOOM_RE.test(label(el))) return false;
      if (!langOk && languageSwitch(el)) return false;
      if (el.querySelector('input,select,textarea') || el.closest('label')) return false;
      if (el.closest('a[href]:not([href="#"])')) return false;
      // What sits inside a drawing area is a mark the participant drew (a box, a point), not a choice:
      // pressing it usually takes the mark away again.
      if (areas.some(function (a) { return a !== el && a.contains(el); })) return false;
      var s = window.getComputedStyle(el);
      return el.tagName === 'BUTTON' || PRESS_ROLE_RE.test(String(el.getAttribute('role') || '').trim()) || s.cursor === 'pointer';
    });
    // Keep the outermost clickable element of each nested pair.
    return cands.filter(function (el) { return !cands.some(function (o) { return o !== el && o.contains(el); }); });
  }
  function optionGroups() {
    var cands = optionItems();
    var groups = [];
    cands.forEach(function (el) {
      var g = groups.filter(function (x) { return x.parent === el.parentElement; })[0];
      if (!g) groups.push(g = { parent: el.parentElement, items: [] });
      g.items.push(el);
    });
    function isOn(el) {
      var cls = typeof el.className === 'string' ? el.className : '';
      return /\b(selected|active|on|chosen|picked|checked|sel)\b/.test(cls)
        || el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true';
    }
    // Only what is not chosen yet.
    return groups.map(function (g) {
      return { parent: g.parent, answered: g.items.some(isOn), items: g.items.filter(function (el) { return !isOn(el); }) };
    }).filter(function (g) { return g.items.length; });
  }
  function emptyGroups() {
    return optionGroups().some(function (g) { return !g.answered; });
  }

  // Sliders, dividers and pictures the page lets you drag; drawing canvases.
  function pointer(el, type, x, y) {
    var o = { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: type === 'up' ? 0 : 1, button: 0 };
    var names = { down: ['pointerdown', 'mousedown'], move: ['pointermove', 'mousemove'], up: ['pointerup', 'mouseup'] }[type];
    // Sent to the dragged element itself; it bubbles to the page's document listeners.
    try { el.dispatchEvent(new PointerEvent(names[0], o)); } catch (e) { /* old browser */ }
    el.dispatchEvent(new MouseEvent(names[1], o));
    try {
      var touch = new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
      el.dispatchEvent(new TouchEvent({ down: 'touchstart', move: 'touchmove', up: 'touchend' }[type], { bubbles: true, cancelable: true, touches: type === 'up' ? [] : [touch], targetTouches: type === 'up' ? [] : [touch], changedTouches: [touch] }));
    } catch (e) { /* no touch support */ }
  }
  function dragTargets() {
    var cands = all('canvas,svg,[draggable=true],img,div,span').filter(function (el) {
      var s = window.getComputedStyle(el);
      if (/grab|move|resize|crosshair/.test(s.cursor) || el.getAttribute('draggable') === 'true' || el.tagName === 'CANVAS') return true;
      if (s.touchAction === 'none') return true;
      // Pictures placed on a drag board.
      var p = el.parentElement;
      return el.tagName === 'IMG' && p && window.getComputedStyle(p).touchAction === 'none' && s.position === 'absolute';
    });
    // The innermost one: the handle, not its track; the pictures, not their board.
    return cands.filter(function (el) { return !cands.some(function (o) { return o !== el && el.contains(o); }); }).slice(0, 40);
  }
  // An area to draw on (boxes or points on a picture), not a handle to move: large, and it takes the
  // pointer itself.
  function drawingArea(el) {
    if (el.tagName === 'CANVAS') return true;
    if (el.tagName === 'IMG' || el.getAttribute('draggable') === 'true') return false;
    var r = el.getBoundingClientRect();
    if (r.width < 120 || r.height < 90) return false;
    var s = window.getComputedStyle(el);
    return s.touchAction === 'none' || /crosshair/.test(s.cursor);
  }
  // How often each drawing area was drawn on: the next mark goes to another part of it, so a page that
  // asks for "at least two boxes" gets two different ones.
  var drawn = typeof WeakMap === 'function' ? new WeakMap() : null;
  var SPOTS = [[0.12, 0.14], [0.56, 0.14], [0.12, 0.56], [0.56, 0.56], [0.34, 0.34], [0.34, 0.08]];
  async function dragAll(before) {
    var cands = dragTargets();
    for (var i = 0; i < cands.length; i += 1) {
      var r = cands[i].getBoundingClientRect();
      var x = r.left + r.width / 2, y = r.top + r.height / 2;
      var dx = Math.max(20, Math.min(160, r.width * 0.3)), dy = cands[i].tagName === 'CANVAS' ? Math.min(60, r.height * 0.2) : 12 * ((i % 5) - 2);
      var times = drawn && drawn.get(cands[i]) || 0;
      if (drawingArea(cands[i]) && (times > 0 || cands[i].tagName !== 'CANVAS')) {
        var spot = SPOTS[times % SPOTS.length];
        x = r.left + r.width * spot[0]; y = r.top + r.height * spot[1];
        dx = r.width * 0.3; dy = r.height * 0.3;
      }
      if (drawn) drawn.set(cands[i], times + 1);
      pointer(cands[i], 'down', x, y);
      for (var step = 1; step <= 6; step += 1) { pointer(cands[i], 'move', x + (dx * step) / 6, y + (dy * step) / 6); }
      pointer(cands[i], 'up', x + dx, y + dy);
      // A crosshair asks for one click on a spot (a point on a plan or a picture).
      if (/crosshair/.test(window.getComputedStyle(cands[i]).cursor)) {
        try { cands[i].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 })); } catch (e) { /* old browser */ }
      }
      await wait(15);
      if (signature() !== before && !forwardButton()) return true;
    }
    if (!cands.length) return false;
    var b = forwardButton();
    if (b) { press(b); return settle(before); }
    return signature() !== before;
  }

  // A picture that asks for points ("click where you would stop, then where it feels unsafe"): one click
  // per point, each on another part of the picture, for as long as the forward button stays off.
  // (2026-12-24, Peter's street and window study: the screen had such a picture and a row of tags under
  // it. The tags were tapped on and off for ever, the picture was never clicked, the walk said the screen
  // stays, and the automatic fix answered by making every "next" always clickable: nothing was required
  // any more.)
  function pointAreas() {
    var marked = dragTargets().filter(function (el) { return /crosshair/.test(window.getComputedStyle(el).cursor); });
    if (marked.length) return marked;
    // A picture that takes the click with nothing on it to say so (img.onclick, production 2026-12-24:
    // "click the place that draws your eye" on a plain image, and the walk said it could not go on by
    // itself). Only reached while the forward button is locked and nothing else has opened it: the
    // large pictures of the screen. A click on a picture that takes none does nothing.
    return all('img,canvas,svg').filter(function (el) {
      var r = el.getBoundingClientRect();
      return r.width >= 120 && r.height >= 80;
    }).slice(0, 3);
  }
  async function markPoints(here, limit) {
    var did = false;
    for (var n = 0; n < limit && lockedForward(); n += 1) {
      var areas = pointAreas();
      if (!areas.length) break;
      for (var i = 0; i < areas.length; i += 1) {
        var r = areas[i].getBoundingClientRect();
        var times = drawn && drawn.get(areas[i]) || 0;
        var spot = SPOTS[times % SPOTS.length];
        var x = r.left + r.width * spot[0], y = r.top + r.height * spot[1];
        if (drawn) drawn.set(areas[i], times + 1);
        pointer(areas[i], 'down', x, y);
        pointer(areas[i], 'up', x, y);
        try { areas[i].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 })); } catch (e) { /* old browser */ }
        did = true;
        // One picture at a time, as a participant: a click that sends an answer gets its reply first. All
        // pictures clicked in one go made a page that moves on in each reply move on several times.
        await beat();
        if (scene() !== here) return did;
      }
    }
    return did;
  }

  // ---- Moving the clock ----------------------------------------------------------
  function endMedia() {
    all('video,audio').forEach(function (el) {
      try {
        if (isFinite(el.duration) && el.duration > 0) el.currentTime = Math.max(0, el.duration - 0.05);
        el.dispatchEvent(new Event('ended'));
      } catch (e) { /* ignore */ }
    });
  }
  var fired = 0;
  async function fastForward(before, limitMs, ready) {
    var target = now() + limitMs;
    endMedia();
    for (var round = 0; round < 4000; round += 1) {
      var next = null, nextId = null;
      Object.keys(timers).forEach(function (id) {
        var t = timers[id];
        if (t.due <= target && (!next || t.due < next.due)) { next = t; nextId = id; }
      });
      if (!next) break;
      if (next.due > now()) offset += next.due - now();
      if (next.repeat) next.due = now() + next.repeat;
      else { delete timers[nextId]; realClearTimeout(Number(nextId)); }
      fired += 1;
      try { invoke(next.fn, next.args); } catch (e) { console.error(e); }
      // Let promises and replies run now and then; look at the screen after
      // every timer, so one tick of a slideshow is one screen.
      if (round % 4 === 3) await wait(0);
      if (signature() !== before) return true;
      if (ready != null && round % 4 === 3 && controls() !== ready) return true;
    }
    await wait(20);
    return signature() !== before || (ready != null && controls() !== ready);
  }

  // Did the click move the page on? Short delays after it (a fade, a 400 ms
  // pause before the next picture) are run through at once.
  // The screen has changed: wait until it stops changing (a page that takes the old screen away and
  // draws the new one a moment later), 60 ms at most. Most pages draw in one go, and this takes 8 ms.
  async function calm() {
    var seen = signature();
    for (var i = 0; i < 7; i += 1) {
      await wait(8);
      var next = signature();
      if (next === seen) return;
      seen = next;
    }
  }
  // How long to wait before each look at the screen after a press (90 ms in all, as before; most pages
  // have moved on at the first look).
  var LOOKS = [0, 4, 8, 16, 30, 32];
  async function settle(before) {
    await replies();
    for (var i = 0; i < LOOKS.length; i += 1) {
      await wait(LOOKS[i]);
      if (inflight > 0) await replies();
      if (signature() !== before) { await calm(); return true; }
    }
    if (await fastForward(before, 2500)) { await calm(); return true; }
    await replies();
    await wait(60);
    return signature() !== before;
  }

  // After a choice many pages show a blank pause (fixation cross, 500 ms gap)
  // before the next trial; run past it so one press lands on something to see.
  async function pastShortPause() {
    for (var i = 0; i < 5; i += 1) {
      if (forwardButton() || all('input,select,textarea,img,video,canvas,svg').length) return;
      await imagesReady(20);
      var soon = Object.keys(timers).some(function (id) { return timers[id].due - now() <= 1500; });
      if (!soon) return;
      var sig = signature();
      var target = now() + 1500;
      await fastForward(sig, Math.max(1, target - now()));
    }
  }

  // What can be pressed right now; a change means the page unlocked something.
  function controls() {
    return clickables().length + ':' + optionGroups().length + ':' + (forwardButton() ? label(forwardButton()) : '');
  }

  // A real press: some pages listen for pointerdown rather than click.
  function press(el) {
    var r = el.getBoundingClientRect();
    var o = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 };
    var cancelled = false;
    try { cancelled = !el.dispatchEvent(new PointerEvent('pointerdown', o)); } catch (e) { /* old browser */ }
    el.dispatchEvent(new MouseEvent('mousedown', o));
    try { el.dispatchEvent(new PointerEvent('pointerup', o)); } catch (e) { /* old browser */ }
    el.dispatchEvent(new MouseEvent('mouseup', o));
    // A page that handled pointerdown itself (and cancelled it) gets no click.
    if (!cancelled && document.contains(el)) el.click();
  }

  // The switched-off forward button of the last try, and how many tries in a row have met it.
  var lastLocked = null;
  var lockedTries = 0;
  // Try what a participant would do on this screen. Returns how it moved on, or ''.
  // After a press inside one try: let the page's handlers run, and when the press sent an answer, wait for
  // the platform's reply before the next press. A participant cannot press twice within a millisecond; the
  // walk could, and a page that moves on in the reply of each save then moved on twice (a screen was
  // jumped and the walk blamed the question on it, 2026-12-30).
  async function beat() {
    await wait(0);
    if (inflight > 0) await replies();
  }
  async function act(base, tapAll) {
    langOk = !!tapAll;
    var b = forwardButton();
    // The forward button only brought up a message ("please answer every row"):
    // same screen, same button, rows still without a choice. Answer the rows and press it again.
    var told = false;
    var here = scene();
    var hereBody = sceneBody();
    if (b) {
      press(b);
      if (await settle(base)) {
        if (!(document.contains(b) && visible(b) && scene() === here && emptyGroups())) {
          if (!(document.contains(b) && visible(b) && scene() === here)) return 'button';
          // Same screen, same button, and a group of ticks is only partly ticked: the page may want them
          // all. One more tick and the button again, until the screen changes or every box is ticked.
          for (var more = 0; more < 8 && tickOneMore(); more += 1) {
            await wait(8);
            var before = signature();
            press(b);
            await settle(before);
            if (!(document.contains(b) && visible(b) && scene() === here)) break;
          }
          return 'button';
        }
        told = true;
        base = signature();
      } else if (document.contains(b) && visible(b) && scene() === here) {
        // The press changed nothing at all: the same, one more tick and the button again.
        for (var extra = 0; extra < 8 && tickOneMore(); extra += 1) {
          await wait(8);
          var was = signature();
          press(b);
          if (await settle(was) && !(document.contains(b) && visible(b) && scene() === here)) return 'button';
        }
      }
    }
    // Clickable choices. First one per group (a rating row, a pair of
    // pictures); the page often moves on at once, or unlocks its forward
    // button when every row has an answer.
    var groups = optionGroups();
    // With a locked forward button the rows are answered in one go; without
    // one each press may itself be the step forward, so wait after each.
    var quick = !b && lockedForward();
    var locked = quick ? lockedForwardButton() : null;
    // The very same switched-off button as on the last try: what was chosen then did not switch it on
    // (tabs with one thing to choose under each: the same tab and the same picture every time left the
    // other tabs empty for ever). Each further try starts one choice further along in every row.
    if (locked && locked === lastLocked) lockedTries += 1; else { lastLocked = locked; lockedTries = 0; }
    var shift = locked ? lockedTries : 0;
    // How often this try went on after the page drew other choices on the same screen.
    var turns = 0;
    // A further try at the same switched-off button, and number boxes on the screen: boxes that must
    // add up to a total (60 minutes over five stops) keep it off whatever else is chosen.
    if (shift && await fillToTotal()) {
      b = forwardButton();
      if (b) { press(b); if (await settle(base)) return 'button'; }
    }
    // Where each tapped choice sits among the choices: a page that draws the screen anew after every tap
    // has new elements in the same places.
    var places = optionItems();
    var tapped = {};
    function untapped() {
      var fresh = optionItems();
      for (var n = 0; n < fresh.length; n += 1) if (!tapped[n] && !fresh[n].disabled) { tapped[n] = true; return fresh[n]; }
      return null;
    }
    for (var g = 0; g < groups.length; g += 1) {
      // The page drew its choices anew in the same places (the tab pressed was the one already open):
      // what was read before is gone from the page, so read the rows again.
      if (quick && groups[g].items.some(function (el) { return !document.contains(el); })) {
        groups = optionGroups();
        places = optionItems();
        if (g >= groups.length) break;
      }
      var items = groups[g].items.filter(function (el) { return visible(el) && !el.disabled; });
      if (!items.length) continue;
      // Start in the middle, one further along for each row, so rows like
      // "most" and "least" do not get the same answer.
      var from = (Math.floor(items.length / 2) + g + shift) % items.length;
      // Second pass of the walk-through check: the choice before it.
      if (window.__SP_WALK_ALT__) from = (from + items.length - 1) % items.length;
      // Third pass: the first choice (the last one where the other passes already took the first), which is
      // often the one that skips a part ("0 times", "none").
      if (window.__SP_WALK_EDGE__) from = ((items.length >= 4 ? 0 : items.length - 1) + g) % items.length;
      tapped[places.indexOf(items[from])] = true;
      press(items[from]);
      if (told) {
        // The message may go away at the first choice; that is not the next screen.
        await beat();
        if (scene() !== here || !document.contains(b)) { await calm(); return 'option'; }
      } else if (quick) {
        await beat();
        if (scene() !== here) {
          // A number beside the row that shows the choice just made ("4 / 7") reads like a trial counter.
          // The same pictures, fields and headings, with the choice and the forward button still the
          // very same elements: the page drew nothing new, so this is the same screen and the next
          // row is answered. (It was taken for the next trial, the first row was answered again and
          // again, and the walk stopped on a page that works.)
          var redrawn = sceneBody() !== hereBody || !document.contains(items[from]) || !document.contains(locked);
          if (redrawn) {
            // Other choices, and the switched-off forward button is still the very same element: the
            // page kept the screen and showed another part of it (a tab). Go on with the rows as they
            // are now, starting after the one just pressed. Anything else is the next screen.
            if (!(document.contains(locked) && isOff(locked)) || turns >= 4) { await calm(); return 'option'; }
            turns += 1;
            await calm();
            groups = optionGroups();
            places = optionItems();
            hereBody = sceneBody();
          }
          here = scene();
        }
        if (forwardButton()) break;
      } else if (await settle(base)) return 'option';
    }
    if (turns) {
      // What was chosen under that tab is being saved; once it is in, the page says with its forward
      // button whether that was all. Nothing else is tapped: this try is over either way.
      await replies();
      await calm();
      b = forwardButton();
      if (b) { press(b); if (await settle(base)) return 'button'; }
      return 'option';
    }
    // Still locked after one choice per row, and a picture on the screen asks for points: give it some
    // before anything else is tapped again (tapping a tag a second time takes it off).
    if (quick && !forwardButton() && await markPoints(here, 4) && scene() !== here) { await calm(); return 'drag'; }
    // Still locked after one choice per row: a tap-to-rank screen wants every item tapped.
    for (var q = 0; quick && !forwardButton() && q < 60; q += 1) {
      var more = untapped();
      if (!more) break;
      press(more);
      await beat();
      if (scene() !== here) { await calm(); return 'option'; }
    }
    if (quick && !forwardButton() && await settle(base)) return 'option';
    b = forwardButton();
    if (b) { press(b); if (await settle(base)) return 'button'; }
    // Still here, and waiting did not help either: a tap-to-rank page wants
    // every item tapped, and then its button pressed. Taps that change nothing
    // on the page are not choices: three of them and this is given up.
    var dead = 0;
    for (var k = 0; tapAll && k < 40 && dead < 3; k += 1) {
      var item = untapped();
      if (!item) break;
      var html = document.body.innerHTML;
      press(item);
      await beat();
      if (scene() !== here) { await calm(); return 'option'; }
      if (document.body.innerHTML === html) { dead += 1; continue; }
      dead = 0;
      var after = forwardButton();
      if (after) { press(after); if (await settle(base)) return 'button'; }
    }
    if (tapAll && k > 0 && await settle(base)) return 'option';
    if (await dragAll(base)) return 'drag';
    fillInputs();
    b = forwardButton();
    if (b) { press(b); if (await settle(base)) return 'button'; }
    if (!b && lockedForward() && await fillToTotal()) {
      b = forwardButton();
      if (b) { press(b); if (await settle(base)) return 'button'; }
    }
    // Every row answered and the button still off: rows that must differ from one another.
    if (!b && lockedForward() && spreadRadios()) {
      await beat();
      b = forwardButton();
      if (b) { press(b); if (await settle(base)) return 'button'; }
    }
    return '';
  }

  // ---- A screen told in words, and steps done on it ------------------------------
  // For a screen the helper cannot work by itself (a map, a drawing, a drag board): what is on it, every
  // control numbered, so a model can say what a participant would do; then those steps are done here.
  var described = [];
  function fileFor(el) {
    try {
      var raw = atob(PREVIEW_PNG), bytes = new Uint8Array(raw.length);
      for (var i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
      var dt = new DataTransfer();
      dt.items.add(new File([bytes], 'preview.png', { type: 'image/png' }));
      el.files = dt.files;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    } catch (e) { return false; }
  }
  function pageMessage() {
    return all('.error,.err,.warn,.warning,.alert,[role=alert],[aria-live]').map(label).filter(Boolean).join(' | ').slice(0, 400);
  }
  function describe() {
    var seen = [];
    var list = all('input,select,textarea,button,[role=button],[role=radio],[role=option],[role=slider],[role=checkbox],[draggable=true],canvas,svg,img,a[href="#"],label,div,span,li,td').filter(function (el) {
      if (el.type === 'hidden') return false;
      if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') return false;
      var tag = el.tagName;
      if (/^(INPUT|SELECT|TEXTAREA|BUTTON|CANVAS)$/.test(tag) || el.getAttribute('role') || el.getAttribute('draggable') === 'true') return true;
      var s = window.getComputedStyle(el);
      return /pointer|grab|move|crosshair/.test(s.cursor) || s.touchAction === 'none';
    });
    // Hidden file boxes behind a "take photo" button count too.
    Array.prototype.slice.call(document.querySelectorAll('input[type=file]')).forEach(function (el) { if (list.indexOf(el) < 0 && !el.disabled) list.push(el); });
    // The outermost clickable of each nested pair, except form fields, which are always kept.
    list = list.filter(function (el) {
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return true;
      return !list.some(function (o) { return o !== el && o.contains(el) && !/^(INPUT|SELECT|TEXTAREA)$/.test(o.tagName); });
    }).slice(0, 80);
    described = list;
    list.forEach(function (el, i) {
      var r = el.getBoundingClientRect();
      var item = { n: i, tag: el.tagName.toLowerCase(), label: label(el).slice(0, 80) };
      if (el.type) item.type = el.type;
      if (el.id) item.id = el.id.slice(0, 40);
      if (el.type === 'checkbox' || el.type === 'radio') item.checked = !!el.checked;
      else if (el.value != null && el.tagName !== 'BUTTON' && typeof el.value === 'string') item.value = el.value.slice(0, 40);
      if (el.tagName === 'SELECT') item.options = Array.prototype.map.call(el.options, function (o) { return o.value; }).slice(0, 20);
      if (el.disabled) item.disabled = true;
      if (el.type === 'file' && el.files && el.files.length) item.hasFile = true;
      item.box = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
      seen.push(item);
    });
    var heads = all('h1,h2,h3,h4,legend');
    return {
      screen: heads.length ? label(heads[0]).slice(0, 120) : '',
      text: String(document.body ? document.body.innerText || '' : '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim().slice(0, 2500),
      message: pageMessage(),
      controls: seen,
    };
  }
  // Steps: { do: 'click' | 'type' | 'choose' | 'drag' | 'draw' | 'file' | 'wait', n, text, value, to, dx, dy, ms }.
  async function doSteps(steps) {
    var base = signature();
    var done = 0;
    for (var i = 0; i < steps.length && i < 30; i += 1) {
      var st = steps[i] || {};
      var el = described[Number(st.n)];
      if (st.do === 'wait') { await fastForward(signature(), Math.min(15 * 60 * 1000, Number(st.ms) || 3000)); done += 1; continue; }
      if (!el || !document.contains(el)) continue;
      var r = el.getBoundingClientRect();
      if (st.do === 'click') {
        if ((el.type === 'checkbox' || el.type === 'radio') && !visible(el) && el.closest('label')) el.closest('label').click(); else press(el);
      } else if (st.do === 'type' || st.do === 'choose') {
        setValue(el, String(st.text != null ? st.text : st.value != null ? st.value : ''));
      } else if (st.do === 'file') {
        if (!fileFor(el)) continue;
      } else if (st.do === 'drag' || st.do === 'draw') {
        var x = r.left + r.width * (st.do === 'draw' ? 0.3 : 0.5), y = r.top + r.height * (st.do === 'draw' ? 0.3 : 0.5);
        var to = described[Number(st.to)];
        var tr = to && document.contains(to) ? to.getBoundingClientRect() : null;
        var x2 = tr ? tr.left + tr.width / 2 : x + r.width * (Number(st.dx) || 0.3);
        var y2 = tr ? tr.top + tr.height / 2 : y + r.height * (Number(st.dy) || 0.3);
        pointer(el, 'down', x, y);
        for (var k = 1; k <= 6; k += 1) pointer(tr ? to : el, 'move', x + ((x2 - x) * k) / 6, y + ((y2 - y) * k) / 6);
        pointer(tr ? to : el, 'up', x2, y2);
        if (st.do === 'draw' || /crosshair/.test(window.getComputedStyle(el).cursor)) {
          try { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x2, clientY: y2, button: 0 })); } catch (e) { /* old browser */ }
        }
      } else continue;
      done += 1;
      await replies();
      await wait(30);
    }
    var moved = await settle(base);
    return { moved: moved || signature() !== base, done: done };
  }

  // ---- One skip ----------------------------------------------------------------
  var busy = false;
  // Two elements of one screen with the same id, where the page's own code looks that id up: getElementById
  // finds only the first (a button and the box beside it named alike), so what the page reads is the wrong
  // element and the participant cannot go on. Said once per id, as a script problem of the page.
  var toldIds = {};
  function pageScriptText() {
    return Array.prototype.slice.call(document.querySelectorAll('script:not([src])')).map(function (el) { return el.textContent || ''; }).join('\n');
  }
  function sharedIds() {
    var seen = {};
    Array.prototype.slice.call(document.querySelectorAll('body [id]')).forEach(function (el) {
      if (el.closest('svg')) return;
      (seen[el.id] = seen[el.id] || []).push(el);
    });
    var code = null;
    Object.keys(seen).forEach(function (id) {
      if (seen[id].length < 2 || toldIds[id]) return;
      if (code === null) code = pageScriptText();
      var q = id.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
      var qt = '[\'"\\x60]';
      if (!new RegExp('getElementById\\(\\s*' + qt + q + qt + '|' + qt + '#' + q + '(' + qt + '|[\\s.:\\[])').test(code)) return;
      toldIds[id] = true;
      var kinds = seen[id].slice(0, 3).map(function (el) { return el.tagName.toLowerCase() + (el.type ? '[type=' + el.type + ']' : ''); }).join(' and ');
      var heads = all('h1,h2,h3,h4,legend');
      var where = heads.length ? ' on the screen "' + label(heads[0]).slice(0, 60) + '"' : '';
      window.parent.postMessage({ source: 'sp-site', type: 'problem', kind: 'script', message: 'Two elements' + where + ' have the same id "' + id + '" (' + kinds + '), and the page\'s code looks that id up: document.getElementById finds only the first, so the page reads or changes the wrong element. Give each element its own id.' }, '*');
    });
  }
  async function skip() {
    if (busy) return { moved: false, busy: true };
    busy = true;
    try { sharedIds(); } catch (e) { /* a check of the page, never a reason to stop the walk */ }
    var alert0 = window.alert, confirm0 = window.confirm;
    window.alert = function (m) { console.info('[preview] alert:', m); };
    window.confirm = function () { return true; };
    try {
      // Many pages keep their buttons off until the picture has loaded.
      await imagesReady(40);
      var start = signature();
      for (var pass = 0; pass < 3; pass += 1) {
        for (var i = 0; i < 3 && fillInputs(); i += 1) await wait(8);
        var base = signature();
        if (pass === 0 && base !== start && !forwardButton()) return { moved: true };
        var lock = lockedForwardButton();
        var round = counters();
        var shown = pictures();
        var step = await act(base, pass > 0);
        var chained = false;
        // A screen that asks for several things before its forward button comes on (draw two boxes, name
        // each in a pop-up, pick one of them): the first drag is not the screen done. Carry on with the
        // same screen (same switched-off button, same pictures, same round) until that button has been
        // pressed, so one press is still one screen.
        for (var more = 0; step === 'drag' || (more > 0 && step && step !== 'button' && step !== 'time'); more += 1) {
          if (more >= 14 || !lock || !document.contains(lock) || !visible(lock) || counters() !== round || pictures() !== shown) break;
          // The button has come on: press it, and the screen is done.
          if (!isOff(lock)) { chained = true; press(lock); if (await settle(signature())) step = 'button'; break; }
          for (var f = 0; f < 3 && fillInputs(); f += 1) await wait(8);
          var again = await act(signature(), false);
          if (!again) break;
          chained = true;
          step = again;
        }
        // The button was pressed and the screen is still the same one, with only a notice added ("saved",
        // then the next screen 0.7 s later): run that short wait now. Otherwise the next press finds the
        // same button, presses it a second time, and the page jumps over a screen.
        if (chained && step === 'button' && document.contains(lock) && visible(lock) && counters() === round && pictures() === shown) {
          await fastForward(signature(), 2500);
          await calm();
        }
        if (step) return { moved: true, step: step };
        // Nothing to press yet: run the clock until the screen changes or
        // something becomes pressable (buttons that unlock after a few seconds).
        var ready = controls();
        var firedBefore = fired;
        if (await fastForward(base, 15 * 60 * 1000, ready)) {
          if (signature() !== base) return { moved: true, step: 'time' };
        } else if (pass > 0 && controls() === ready && fired === firedBefore) break;
        // Try again: timers ran (a choice that unlocks after a few seconds),
        // or the screen wants more than one tap.
      }
      return { moved: false };
    } catch (e) {
      return { moved: false, error: String(e && e.message || e) };
    } finally {
      window.alert = alert0; window.confirm = confirm0;
      busy = false;
    }
  }

  // Tell the walk-through when the page's own scripts have run (they draw the first screen). This script
  // sits in the head: a press sent before the body's script has run finds "Loading…" and nothing to press,
  // and the walk reported a page that works as stopped "at one screen" (a page that starts a quarter of a
  // second late was enough).
  // And when the browser has given this frame its size. A frame gets it with the browser's next drawing of the
  // page around it: at once in a tab in view, up to a second later in a pane that is not shown, and not at all
  // in a tab in the background. Until then nothing here has a place on screen (no element is "visible", the
  // window is 0 wide), so the helper found nothing to press on a page that was there, and the walk reported it
  // as stopped "at one screen".
  function sized() { return window.innerWidth > 0 && window.innerHeight > 0; }
  var announced = false;
  function announce() {
    if (announced || !sized()) return;
    announced = true;
    window.removeEventListener('resize', announce);
    window.parent.postMessage({ source: 'sp-site', type: 'preview-started' }, '*');
  }
  function started() {
    window.addEventListener('resize', announce);
    (function look() {
      announce();
      if (!announced) realSetTimeout(look, 20);
    })();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', started);
  else started();

  window.addEventListener('message', function (e) {
    var d = e.data;
    if (e.source !== window.parent || !d || d.source !== 'sp-site-host') return;
    if (d.type === 'preview-describe') {
      var told = { screen: '', text: '', message: '', controls: [] };
      try { told = describe(); } catch (err) { told.message = String(err && err.message || err); }
      window.parent.postMessage({ source: 'sp-site', type: 'preview-describe-done', requestId: d.requestId, screen: told.screen, text: told.text, message: told.message, controls: told.controls }, '*');
      return;
    }
    if (d.type === 'preview-act') {
      var acts = Array.isArray(d.steps) ? d.steps : [];
      (busy ? Promise.resolve({ moved: false, done: 0, busy: true }) : (busy = true, doSteps(acts).catch(function (err) { return { moved: false, done: 0, error: String(err && err.message || err) }; }).then(function (r) { busy = false; return r; })))
        .then(function (r) { return r.moved ? pastShortPause().then(function () { return r; }) : r; })
        .then(function (r) {
          window.parent.postMessage({ source: 'sp-site', type: 'preview-act-done', requestId: d.requestId, moved: !!r.moved, done: r.done || 0, message: pageMessage(), error: r.error || '' }, '*');
        });
      return;
    }
    if (d.type === 'screen-message') {
      window.parent.postMessage({ source: 'sp-site', type: 'screen-message-done', requestId: d.requestId, message: pageMessage() }, '*');
      return;
    }
    if (d.type !== 'preview-skip') return;
    skip().then(function (r) {
      return r.moved ? pastShortPause().then(function () { return r; }) : r;
    }).then(function (r) {
      // Where the page stands now: its first heading and its forward button (for the walk-through check).
      var heads = all('h1,h2,h3,h4,legend');
      var fwd = forwardButton();
      // What is on screen, digits and pictures included: the same value twice means the very same screen again.
      var parts = [];
      var pics = [];
      var note = function (src) {
        parts.push(src);
        var m = /spw-([0-9]+)/.exec(String(src || ''));
        if (m && pics.indexOf(Number(m[1])) < 0) pics.push(Number(m[1]));
      };
      all('img,video,audio').forEach(function (el) { note(el.currentSrc || el.src || ''); });
      canvasPictures().forEach(note);
      all('[style*="background"]').forEach(function (el) { note(el.getAttribute('style')); });
      all('h1,h2,h3,h4,legend,button,[role=button]').forEach(function (el) { parts.push(label(el)); });
      parts.push(document.body ? String(document.body.innerText || '').slice(0, 3000) : '');
      var text = parts.join('|');
      var hashOf = function (value) {
        var h = 5381;
        for (var i = 0; i < value.length; i += 1) h = ((h * 33) ^ value.charCodeAt(i)) >>> 0;
        return h.toString(36);
      };
      // The words alone, numbers included: the same value press after press means the screen says the same
      // thing again (same round, same question), whatever pictures it shows this time.
      var words = document.body ? String(document.body.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 3000) : '';
      window.parent.postMessage(Object.assign({
        source: 'sp-site', type: 'preview-skip-done', requestId: d.requestId,
        screen: heads.length ? label(heads[0]).slice(0, 80) : '',
        button: fwd ? label(fwd).slice(0, 60) : '',
        state: hashOf(text),
        words: words ? hashOf(words) : '',
        // A one-off timer with more than four seconds to go: a timed screen (a picture shown for 15 s)
        // moves on by itself, with no press. Shorter ones are run through on a press, or are the
        // platform's own (the look for a new screen after a press lasts 2.5 s, a notice 3.5 s).
        waiting: Object.keys(timers).some(function (id) { return !timers[id].repeat && timers[id].due - now() > 4000; }),
        pics: pics,
        // Nothing a participant could do here, and nothing the page is waiting for: a last screen.
        bare: !r.moved && !clickables().length && !optionGroups().length && !Object.keys(timers).length
          && !all('input,select,textarea,video,audio,canvas,a[href],[draggable=true]').length,
      }, r), '*');
    });
  });
})();
`;
