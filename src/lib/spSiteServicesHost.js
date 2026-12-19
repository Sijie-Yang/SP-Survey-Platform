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
export function answerServiceRequest(data, { services, reply }) {
  if (!data || data.type !== 'svc') return false;
  const args = data.args && typeof data.args === 'object' ? data.args : {};
  const answer = (result) => {
    if (data.requestId) reply({ type: 'result', requestId: data.requestId, result: result || { ok: false, error: 'no_answer' } });
  };
  if (!services) { answer({ ok: false, error: 'unsupported' }); return true; }
  const op = String(data.op || '');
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
