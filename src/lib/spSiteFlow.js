/**
 * SPSite.flow: the part of a page that is the same in every study, kept by the
 * platform instead of written again by each page: which screen and which round
 * is on show, going on, coming back after a refresh, the contents the preview
 * and the walk-through read, and submitting at the end.
 *
 * Why (2026-12-24): pages written by a model kept their screens in several
 * lists that had to agree and wrote their own next(); one page dropped a list
 * and stopped on its first screen ("screens is not defined"), another went
 * "next" after its last round and never called SPSite.complete(), so nobody
 * could submit. With flow a page gives ONE list and says next(); there is
 * nothing to leave out. What a screen shows and where it goes next (next, to
 * another screen by id, finish early) stays the page's own choice.
 *
 * A list entry: { id, title, draw, rounds?, steps?, end?, screenedOut? }.
 * - draw(round, flow) draws the screen (round counts from 0; 0 for a screen that
 *   does not repeat).
 * - rounds: N makes next() go through N rounds before the next screen, so the
 *   page keeps no counter of its own.
 * - steps: [{ title, draw }, …] (two or more) splits one round into pages that
 *   follow each other (look, rate, say why): next() goes through the steps of a
 *   round, then to the next round, then to the next screen. Each step has its
 *   own draw(round, flow, step); a step without one uses the entry's draw. The
 *   contents list the steps under each round, so a researcher can open "round
 *   3, step 2" directly. (2026-12-24, Peter: a round often holds several pages,
 *   and with the page keeping its own step counter the contents could not show
 *   or open them.)
 *   An entry with no draw of its own and ONE step is that step's screen (models
 *   write `steps: [{ title, draw }]` for a round of one page; before, such an
 *   entry was dropped and the page submitted right after the screen before it).
 * - end: true marks a screen that ends the study (a thank-you, a "you do not
 *   qualify" with screenedOut: true). Going to it SUBMITS first: a page cannot
 *   show "thank you" with nothing saved. A participant then gets the
 *   platform's own completion page and never the page's end screen as well (two
 *   last pages); the end screen is drawn only in a preview, once the submit is
 *   accepted. next() never walks into an end screen on the way.
 * - start() with no argument continues where this participant stopped: the
 *   platform keeps the page's storage with their draft.
 *
 * Inside the source (kept free of comments, as every page carries a copy):
 * - roundsOf: rounds may be a number or a function that gives one; 1 when absent.
 * - keep/kept: the place is saved on the platform only (S.platform); a page
 *   opened by itself starts afresh, as its answers do. End screens are not kept.
 * - submit: one submit; a second press, or an end screen with a button of its
 *   own, gets the same reply; a refused submit stays where it was and may be
 *   tried again.
 * - moved: next() and to() answer ONLY about a submit ({ ok: true } or the
 *   refusal). When they opened another screen or round their promise stays
 *   open for good: the screen that asked is gone, and whatever it had planned
 *   for "after next()" must not run over the new screen. (2026-12-24: a model
 *   added a screen after the last one and left the old last screen's
 *   "Submitting…" line in place; it ran after the move and wiped the new
 *   screen, so nobody could finish.)
 * - The function given to S.screens opens a screen for the contents (preview,
 *   walk-through): it draws, and neither submits nor saves the place. The
 *   contents get each screen's number of rounds and can open one round; the
 *   list is given again when a number of rounds changes (rounds counted from
 *   images that arrive later).
 *
 * The same source runs in the platform runtime (spSite.js) and in the page's
 * own preview stand-in (spScheme.js): it only uses SPSite's public calls.
 * Plain ES5, no template literals and no backslashes, as it is pasted into both.
 */
export const SP_SITE_FLOW_SOURCE = `flow: function (list) {
      var S = window.SPSite, items = [], at = -1, round = 0, step = 0, ended = null, told = null, KEY = 'sp-flow';
      (Array.isArray(list) ? list : []).forEach(function (x) { if (x && x.id != null && (drawOf(x) || stepsIn(x).length)) items.push(x); });
      function drawOf(x) {
        var one = [];
        if (typeof x.draw === 'function') return x.draw;
        (Array.isArray(x.steps) ? x.steps : []).forEach(function (s) { if (s && typeof s.draw === 'function') one.push(s.draw); });
        return one.length === 1 ? one[0] : null;
      }
      function stepsIn(x) {
        var out = [];
        (x && Array.isArray(x.steps) ? x.steps : []).forEach(function (s) { if (s && typeof (s.draw || x.draw) === 'function') out.push(s); });
        return out.length > 1 ? out : [];
      }
      function stepsOf(i) { return items[i] ? stepsIn(items[i]) : []; }
      function find(id) { for (var i = 0; i < items.length; i += 1) if (String(items[i].id) === String(id)) return i; return -1; }
      function roundsOf(i) {
        var r = items[i] ? items[i].rounds : 1;
        if (typeof r === 'function') { try { r = r(); } catch (e) { r = 1; } }
        r = Math.floor(Number(r));
        return r > 1 ? r : 1;
      }
      function keep() {
        if (S.platform !== true || at < 0 || items[at].end) return;
        try { window.localStorage.setItem(KEY, JSON.stringify({ id: String(items[at].id), round: round, step: step })); } catch (e) { }
      }
      function kept() {
        if (S.platform !== true) return null;
        try { var k = JSON.parse(window.localStorage.getItem(KEY) || 'null'); return k && k.id != null ? k : null; } catch (e) { return null; }
      }
      function show(i, r, s, remember) {
        var parts;
        if (i < 0 || i >= items.length) return false;
        at = i;
        parts = stepsOf(i);
        round = Math.max(0, Math.min(roundsOf(i) - 1, Math.floor(Number(r)) || 0));
        step = Math.max(0, Math.min(parts.length - 1, Math.floor(Number(s)) || 0));
        if (remember) keep();
        tell();
        S.showing(items[i].id, round, step);
        (parts.length && parts[step].draw ? parts[step].draw : drawOf(items[i]))(round, api, step);
        return true;
      }
      function open(id, r, s) {
        var i = find(id), same;
        if (i < 0) i = 0;
        same = i === at && r == null;
        show(i, same ? round : r, s == null ? (same ? step : 0) : s, false);
      }
      function tell() {
        var list = [], sig;
        for (var i = 0; i < items.length; i += 1) list.push({ id: items[i].id, title: items[i].title, rounds: roundsOf(i), steps: stepsOf(i).map(function (s) { return String(s.title || ''); }) });
        sig = JSON.stringify(list);
        if (sig === told) return;
        told = sig;
        S.screens(list, open);
      }
      function moved() { return new Promise(function () {}); }
      function nextScreen(from) { for (var i = from + 1; i < items.length; i += 1) if (!items[i].end) return i; return -1; }
      function endScreen(out) { for (var i = 0; i < items.length; i += 1) if (items[i].end && !!items[i].screenedOut === out) return i; return -1; }
      function submit(out, endAt) {
        if (ended) return ended;
        ended = Promise.resolve(S.complete(out ? { screenedOut: true } : undefined)).then(function (reply) {
          if (!reply || reply.ok !== true) { ended = null; return reply || { ok: false, error: 'The answers were not submitted.' }; }
          if (endAt >= 0 && !(S.platform === true && !(S.isPreview && S.isPreview()))) show(endAt, 0, 0, false);
          return reply;
        });
        return ended;
      }
      var api = {
        start: function (id, r, s) {
          var i = -1, k;
          if (id == null) { k = kept(); if (k) { i = find(k.id); r = k.round; s = k.step; } }
          else i = typeof id === 'number' ? id : find(id);
          if (i < 0 || i >= items.length) { i = nextScreen(-1); r = 0; s = 0; }
          return show(i < 0 ? 0 : i, r, s, true);
        },
        next: function () {
          if (ended) return ended;
          if (at >= 0 && step + 1 < stepsOf(at).length) { show(at, round, step + 1, true); return moved(); }
          if (at >= 0 && round + 1 < roundsOf(at)) { show(at, round + 1, 0, true); return moved(); }
          var i = nextScreen(at);
          if (i >= 0) { show(i, 0, 0, true); return moved(); }
          return submit(false, endScreen(false));
        },
        to: function (id, r, s) {
          var i = find(id);
          if (i < 0) return Promise.resolve({ ok: false, error: 'Unknown screen "' + id + '"' });
          if (items[i].end) return submit(!!items[i].screenedOut, i);
          if (ended) return ended;
          show(i, r, s, true);
          return moved();
        },
        finish: function (opts) { var out = !!(opts && opts.screenedOut); return submit(out, endScreen(out)); },
        redraw: function () { return show(at, round, step, false); },
        current: function () { return at < 0 ? null : String(items[at].id); },
        index: function () { return at; },
        count: function () { return items.length; },
        round: function () { return round; },
        rounds: function () { return at < 0 ? 1 : roundsOf(at); },
        step: function () { return step; },
        steps: function () { return at < 0 ? 1 : (stepsOf(at).length || 1); }
      };
      tell();
      return api;
    },`;
