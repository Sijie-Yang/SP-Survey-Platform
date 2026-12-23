/**
 * SPSite.flow: the part of a page that is the same in every study, kept by the
 * platform instead of written again by each page: which screen is on show,
 * going to the next one, the contents the preview and the walk-through read,
 * and submitting after the last screen.
 *
 * Why (2026-12-24): pages written by a model kept their screens in several
 * lists that had to agree and wrote their own next(); one page dropped a list
 * and stopped on its first screen ("screens is not defined"), another went
 * "next" on its last screen and never called SPSite.complete(), so nobody
 * could submit. With flow a page gives ONE list and says next(); there is
 * nothing to leave out. What a screen shows and where it goes next (next, to
 * another screen by id, finish early) stays the page's own choice.
 *
 * The same source runs in the platform runtime (spSite.js) and in the page's
 * own preview stand-in (spScheme.js): it only uses SPSite's public calls.
 * Plain ES5, no template literals and no backslashes, as it is pasted into both.
 */
export const SP_SITE_FLOW_SOURCE = `flow: function (list, options) {
      var S = window.SPSite, items = [], at = -1, o = options || {};
      (Array.isArray(list) ? list : []).forEach(function (x) { if (x && x.id != null && typeof x.draw === 'function') items.push(x); });
      function find(id) { for (var i = 0; i < items.length; i += 1) if (String(items[i].id) === String(id)) return i; return -1; }
      function show(i, fresh) {
        if (i < 0 || i >= items.length) return false;
        at = i;
        if (fresh && typeof o.reset === 'function') o.reset(String(items[i].id));
        S.showing(items[i].id);
        items[i].draw(api);
        return true;
      }
      var api = {
        start: function (id) { var i = id == null ? 0 : (typeof id === 'number' ? id : find(id)); return show(i < 0 || i >= items.length ? 0 : i, false); },
        next: function () {
          if (at + 1 < items.length) { show(at + 1, true); return Promise.resolve({ ok: true, moved: true }); }
          return api.finish();
        },
        to: function (id) {
          var i = find(id);
          if (i < 0) return Promise.resolve({ ok: false, error: 'Unknown screen "' + id + '"' });
          show(i, true);
          return Promise.resolve({ ok: true, moved: true });
        },
        finish: function (opts) { return S.complete(opts); },
        redraw: function () { return show(at, false); },
        current: function () { return at < 0 ? null : String(items[at].id); },
        index: function () { return at; },
        count: function () { return items.length; }
      };
      S.screens(items, function (id) { var i = find(id); show(i < 0 ? 0 : i, true); });
      return api;
    },`;
