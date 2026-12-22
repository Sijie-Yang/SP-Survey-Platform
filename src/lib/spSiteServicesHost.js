/**
 * The platform's side of SPSite.location / watchLocation / keepScreenOn / saveFile / addRecord /
 * getRecords / shared (the page's side is in SP_SITE_SDK_SOURCE, spSite.js). One function for
 * every place that hosts a page: the participant link and previews (SpSiteFrame) and the
 * walk-through check (spSiteWalk). `services` is one of participantServices.js.
 */

/**
 * Answer one { type: 'svc' } message from the page. `reply(message)` posts to the page.
 * Returns true when the message was one of these.
 */
export function answerServiceRequest(data, { services, reply, gaze = null, pano = null }) {
  if (!data || data.type !== 'svc') return false;
  const args = data.args && typeof data.args === 'object' ? data.args : {};
  const answer = (result) => {
    if (data.requestId) reply({ type: 'result', requestId: data.requestId, result: result || { ok: false, error: 'no_answer' } });
  };
  const op = String(data.op || '');
  // Eye tracking: `gaze` = { calibrate(args), start(onPoint), stop(), end() } where the platform can open the
  // camera (the participant link and the preview). Without it (the walk-through) every step passes, unseen.
  if (op.startsWith('gaze-')) {
    const run = gaze ? {
      'gaze-calibrate': () => gaze.calibrate(args),
      'gaze-start': () => gaze.start((point) => reply({ type: 'gaze-point', ...point })),
      'gaze-stop': () => gaze.stop(),
      'gaze-end': () => gaze.end(),
    }[op] : () => (op === 'gaze-calibrate' ? { ok: true, preview: true, accuracy: null } : { ok: true, preview: true });
    if (!run) { answer({ ok: false, error: 'unknown_request' }); return true; }
    Promise.resolve().then(run).then(answer, (err) => answer({ ok: false, error: 'failed', message: String(err?.message || err).slice(0, 300) }));
    return true;
  }
  // A 360° panorama shown full screen by the platform (`pano` = { show(args) }). Without it (the walk-through)
  // the panorama counts as seen at once, with nothing recorded.
  if (op === 'vr-show') {
    const run = pano ? () => pano.show(args) : () => ({ ok: true, preview: true, mode: 'screen', seconds: 0, points: [] });
    Promise.resolve().then(run).then(answer, (err) => answer({ ok: false, error: 'failed', message: String(err?.message || err).slice(0, 300) }));
    return true;
  }
  if (!services) { answer({ ok: false, error: 'unsupported' }); return true; }
  if (op === 'watch') {
    const id = Number(args.id) || 0;
    services.watchLocation(id, (point) => reply({ type: 'location-point', id, point }), args);
    return true;
  }
  if (op === 'unwatch') {
    services.stopWatch(Number(args.id) || 0);
    return true;
  }
  const run = {
    location: () => services.location(args),
    awake: () => services.keepAwake(args),
    file: () => services.saveFile(args),
    record: () => services.addRecord(args),
    records: () => services.getRecords(args),
    shared: () => services.shared(args),
  }[op];
  if (!run) { answer({ ok: false, error: 'unknown_request' }); return true; }
  Promise.resolve()
    .then(run)
    .then(answer, (err) => answer({ ok: false, error: 'failed', message: String(err?.message || err).slice(0, 300) }));
  return true;
}
