import {
  continueLinkFor, createMemoryServices, createOnlineServices, createProgressSaver, leavingRpc, loadProgressByToken,
  memorySharedTables, newProgressToken, progressPayload, recordFromPage, studySavesProgress,
} from './participantServices';
import { answerServiceRequest } from './spSiteServicesHost';

// jsdom has no Web Crypto; browsers do.
if (!globalThis.crypto?.getRandomValues) Object.defineProperty(globalThis, 'crypto', { value: require('crypto').webcrypto, configurable: true });

describe('which studies keep progress on the platform', () => {
  test('a page using a stored ability does; an ordinary page does not', () => {
    expect(studySavesProgress({ spSite: { html: '<script>SPSite.saveFile(f)</script>' } })).toBe(true);
    expect(studySavesProgress({ spSite: { html: '<script>SPSite.shared.claim("a","b")</script>' } })).toBe(true);
    expect(studySavesProgress({ spSite: { html: '<script>SPSite.mark("image_on", { name: f.name })</script>' } })).toBe(true);
    expect(studySavesProgress({ spSite: { html: '<script>SPSite.syncFlash()</script>' } })).toBe(true);
    expect(studySavesProgress({ spSite: { html: '<script>var g = SPSite.gaze.track(img, { name: f.name })</script>' } })).toBe(true);
    expect(studySavesProgress({ spSite: { html: '<script>SPSite.vr.show(file, { name: file.name })</script>' } })).toBe(true);
    expect(studySavesProgress({ spSite: { html: '<script>SPSite.answer("q", 1)</script>' } })).toBe(false);
    expect(studySavesProgress({ spSite: { html: '<script>SPSite.location()</script>' } })).toBe(false);
    expect(studySavesProgress({ saveProgress: true, spSite: { html: '' } })).toBe(true);
    expect(studySavesProgress({ pages: [] })).toBe(false);
  });

  test('the secret never goes to the platform; the stimuli travel apart', () => {
    const out = progressPayload({ surveyData: { a: 1 }, finalSurveyJson: { pages: [] }, progressToken: 'secret', participantId: 'p1' });
    expect(out.draft).toEqual({ surveyData: { a: 1 }, participantId: 'p1' });
    expect(out.surveyJson).toEqual({ pages: [] });
  });

  test('a continue link keeps the study link and its parameters', () => {
    expect(continueLinkFor('https://sp-survey.org/s/ride?PROLIFIC_PID=x#top', 'abc')).toBe('https://sp-survey.org/s/ride?PROLIFIC_PID=x&continue=abc');
    expect(continueLinkFor('https://sp-survey.org/s/ride?continue=old', 'new')).toBe('https://sp-survey.org/s/ride?continue=new');
    expect(continueLinkFor('https://sp-survey.org/s/ride', '')).toBe('');
    expect(newProgressToken()).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('shared cells follow the same rules as the database', () => {
  test('a cell holds at most its capacity; a second person is told it is full', () => {
    const t = memorySharedTables();
    expect(t.claim('slots', 'sat-09', 'p1').ok).toBe(true);
    const second = t.claim('slots', 'sat-09', 'p2');
    expect(second.ok).toBe(false);
    expect(second.reason).toBe('full');
    expect(t.list('slots', 'p2').cells).toEqual({ 'sat-09': 1 });
    expect(t.claim('groups', 'A', 'p1', { capacity: 2 }).ok).toBe(true);
    expect(t.claim('groups', 'A', 'p2', { capacity: 2 }).ok).toBe(true);
    expect(t.claim('groups', 'A', 'p3', { capacity: 2 }).reason).toBe('full');
  });

  test('one place per person when asked; a move gives the old place back only when the new one is free', () => {
    const t = memorySharedTables();
    t.claim('slots', 'sat-09', 'p1', { maxPerPerson: 1 });
    expect(t.claim('slots', 'sun-14', 'p1', { maxPerPerson: 1 }).reason).toBe('limit');
    t.claim('slots', 'sun-14', 'p2');
    const blocked = t.claim('slots', 'sun-14', 'p1', { from: 'sat-09', maxPerPerson: 1 });
    expect(blocked.ok).toBe(false);
    expect(blocked.mine).toEqual(['sat-09']);
    const moved = t.claim('slots', 'mon-10', 'p1', { from: 'sat-09', maxPerPerson: 1 });
    expect(moved.ok).toBe(true);
    expect(moved.mine).toEqual(['mon-10']);
    expect(t.claim('slots', 'sat-09', 'p3').ok).toBe(true);
    expect(t.claim('slots', 'x', 'p1', { from: 'not-mine' }).reason).toBe('not_held');
  });

  test('taking a place one already holds is fine; giving it back frees it', () => {
    const t = memorySharedTables();
    t.claim('slots', 'a', 'p1');
    expect(t.claim('slots', 'a', 'p1').already).toBe(true);
    t.release('slots', 'a', 'p1');
    expect(t.claim('slots', 'a', 'p2').ok).toBe(true);
    expect(t.list('bad name!', 'p1').ok).toBe(false);
  });
});

describe('records', () => {
  test('a record needs a plain list name and an item that fits', () => {
    expect(recordFromPage({ list: 'track', item: { lat: 1 } })).toMatchObject({ list: 'track', item: { lat: 1 } });
    expect(recordFromPage({ list: '_history', item: 1 }).error).toBe('bad_list_name');
    expect(recordFromPage({ list: 'track', item: 'x'.repeat(30000) }).error).toBe('too_large');
  });

  test('online records wait on the phone until they are sent, and survive a failed send', async () => {
    const sent = [];
    let offline = true;
    const storage = new Map();
    const rpc = jest.fn(async (name, args) => {
      if (offline) return { data: null, error: { message: 'Failed to fetch' } };
      if (name === 'add_participant_records') { sent.push(...args.p_items); return { data: { ok: true, added: args.p_items.length }, error: null }; }
      if (name === 'get_participant_records') return { data: { ok: true, items: sent.filter((r) => r.list === args.p_list).map((r) => ({ item: r.item, at: r.at })) }, error: null };
      return { data: { ok: false }, error: null };
    });
    const services = createOnlineServices({
      rpc,
      identity: () => ({ projectId: 'proj', participantId: 'p1', token: 't'.repeat(64) }),
      storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) },
      flushEveryMs: 0,
      nav: null,
      doc: null,
    });
    await services.addRecord({ list: 'track', item: { lat: 1 } });
    await services.addRecord({ list: 'track', item: { lat: 2 } });
    expect(JSON.parse(storage.get('sp_record_queue_proj_p1'))).toHaveLength(2);
    const whileOffline = await services.getRecords({ list: 'track' });
    expect(whileOffline.items.map((r) => r.item.lat)).toEqual([1, 2]);
    offline = false;
    const back = await services.getRecords({ list: 'track' });
    expect(back.ok).toBe(true);
    expect(back.items.map((r) => r.item.lat)).toEqual([1, 2]);
    expect(storage.has('sp_record_queue_proj_p1')).toBe(false);
    services.dispose();
  });

  test('shared calls carry the participant and the rules', async () => {
    const rpc = jest.fn(async () => ({ data: { ok: true, cells: {}, mine: [] }, error: null }));
    const services = createOnlineServices({ rpc, identity: () => ({ projectId: 'proj', participantId: 'p1', token: 'tok' }), storage: null, flushEveryMs: 0, nav: null, doc: null });
    await services.shared({ op: 'claim', table: 'slots', cell: 'sat', capacity: 1, maxPerPerson: 1, from: 'fri' });
    expect(rpc).toHaveBeenCalledWith('shared_claim', expect.objectContaining({ p_project_id: 'proj', p_participant_id: 'p1', p_token: 'tok', p_tbl: 'slots', p_cell: 'sat', p_capacity: 1, p_max_per_person: 1, p_from: 'fri' }));
    services.dispose();
  });
});

describe('progress saver', () => {
  test('the stimuli go once; later saves send only the draft; a finished participant is never saved again', async () => {
    const calls = [];
    let reply = { ok: true };
    const rpc = async (name, args) => { calls.push(args); return { data: reply, error: null }; };
    const saver = createProgressSaver({ rpc, identity: () => ({ projectId: 'proj', participantId: 'p1', token: 'tok' }), delayMs: 5 });
    saver.queue({ surveyData: { a: 1 }, finalSurveyJson: { pages: [1] }, progressToken: 'tok' });
    await saver.flush();
    saver.queue({ surveyData: { a: 2 }, finalSurveyJson: { pages: [1] } });
    await saver.flush();
    expect(calls[0].p_survey_json).toEqual({ pages: [1] });
    expect(calls[1].p_survey_json).toBeNull();
    expect(calls[1].p_draft).toEqual({ surveyData: { a: 2 } });
    expect(JSON.stringify(calls)).not.toContain('"progressToken"');
    reply = { ok: false, reason: 'completed' };
    saver.queue({ surveyData: { a: 3 } });
    await saver.flush();
    expect(saver.stopped).toBe(true);
    saver.queue({ surveyData: { a: 4 } });
    await saver.flush();
    expect(calls).toHaveLength(3);
  });

  test('the same draft is not sent twice: an old tab coming back does not undo newer progress', async () => {
    const calls = [];
    const rpc = async (name, args) => { calls.push(args); return { data: { ok: true }, error: null }; };
    const saver = createProgressSaver({ rpc, identity: () => ({ projectId: 'proj', participantId: 'p1', token: 'tok' }), delayMs: 5 });
    saver.queue({ surveyData: { a: 1 }, finalSurveyJson: { pages: [1] } });
    await saver.flush();
    saver.queue({ surveyData: { a: 1 }, finalSurveyJson: { pages: [1] } });
    expect(await saver.flush()).toEqual({ ok: true, unchanged: true });
    expect(calls).toHaveLength(1);
    saver.queue({ surveyData: { a: 2 }, finalSurveyJson: { pages: [1] } });
    await saver.flush();
    expect(calls).toHaveLength(2);
  });

  test('a draft just loaded from a continue link is not sent back', async () => {
    const calls = [];
    const rpc = async (name, args) => { calls.push(args); return { data: { ok: true }, error: null }; };
    const saver = createProgressSaver({ rpc, identity: () => ({ projectId: 'proj', participantId: 'p1', token: 'tok' }), delayMs: 5 });
    saver.alreadySaved({ surveyData: { step: 3 }, finalSurveyJson: { pages: [] }, progressToken: 'tok' });
    saver.queue({ surveyData: { step: 3 }, finalSurveyJson: { pages: [] } });
    await saver.flush();
    expect(calls).toHaveLength(0);
    saver.queue({ surveyData: { step: 4 }, finalSurveyJson: { pages: [] } });
    await saver.flush();
    expect(calls).toHaveLength(1);
    expect(calls[0].p_survey_json).toBeNull();
  });

  test('saving while the tab closes goes through the request that survives it', async () => {
    const normal = jest.fn(async () => ({ data: { ok: true }, error: null }));
    const leaving = jest.fn(async () => ({ data: { ok: true }, error: null }));
    const saver = createProgressSaver({ rpc: normal, rpcLeaving: leaving, identity: () => ({ projectId: 'proj', participantId: 'p1', token: 'tok' }), delayMs: 5 });
    saver.queue({ surveyData: { a: 1 } });
    await saver.flush({ leaving: true });
    expect(leaving).toHaveBeenCalledTimes(1);
    expect(normal).not.toHaveBeenCalled();
  });

  test('the closing-tab request: keepalive with the public key; a big body goes the normal way', async () => {
    const fetchImpl = jest.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }));
    const rpc = jest.fn(async () => ({ data: { ok: true }, error: null }));
    const call = leavingRpc({ url: 'https://x.supabase.co', anonKey: 'anon', rpc, fetchImpl, maxBytes: 200 });
    expect(await call('save_participant_progress', { p: 1 })).toEqual({ data: { ok: true }, error: null });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://x.supabase.co/rest/v1/rpc/save_participant_progress');
    expect(init.keepalive).toBe(true);
    expect(init.headers.apikey).toBe('anon');
    await call('save_participant_progress', { p: 'x'.repeat(300) });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('a continue link brings back the draft with its stimuli and secret', async () => {
    const rpc = async () => ({ data: { participant_id: 'p9', draft: { surveyData: { step: 2 } }, survey_json: { pages: [] }, completed: false, updated_at: '2026-12-19T00:00:00Z' }, error: null });
    const saved = await loadProgressByToken(rpc, 'proj', 'tok');
    expect(saved.participantId).toBe('p9');
    expect(saved.draft).toEqual({ surveyData: { step: 2 }, finalSurveyJson: { pages: [] }, participantId: 'p9', progressToken: 'tok' });
    expect(await loadProgressByToken(async () => ({ data: null, error: null }), 'proj', 'tok')).toBeNull();
  });
});

describe('the page asks, the platform answers', () => {
  const ask = (services, data) => new Promise((resolve) => {
    const replies = [];
    answerServiceRequest({ type: 'svc', requestId: 7, ...data }, { services, reply: (m) => { replies.push(m); if (m.type === 'result') resolve(m); } });
  });

  test('in a walk-through the position is made up at once and marked so', async () => {
    const services = createMemoryServices({ fakeLocation: true, nav: null, doc: null });
    const res = await ask(services, { op: 'location', args: {} });
    expect(res.result).toMatchObject({ ok: true, preview: true });
    services.dispose();
  });

  test('a preview keeps a file in memory and answers with its id', async () => {
    const services = createMemoryServices({ nav: null, doc: null });
    const file = new Blob(['x'], { type: 'image/png' });
    file.arrayBuffer = async () => new ArrayBuffer(1);
    const res = await ask(services, { op: 'file', args: { file, label: 'pickup' } });
    expect(res.result.ok).toBe(true);
    expect(res.result.file).toMatchObject({ label: 'pickup', size: 1, preview: true });
    services.dispose();
  });

  test('no position in a browser without one; an unknown request is answered too', async () => {
    const services = createMemoryServices({ nav: null, doc: null });
    expect((await ask(services, { op: 'location', args: {} })).result).toEqual({ ok: false, error: 'unsupported' });
    expect((await ask(services, { op: 'nothing' })).result.error).toBe('unknown_request');
    expect(answerServiceRequest({ type: 'answer' }, { services, reply: () => {} })).toBe(false);
    services.dispose();
  });
});

describe('eye tracking requests', () => {
  const ask = (op, gaze) => new Promise((resolve) => {
    answerServiceRequest({ type: 'svc', op, requestId: 'r1', args: {} }, { services: null, gaze, reply: (m) => { if (m.type === 'result') resolve(m.result); } });
  });
  test('without a camera host (the walk-through) every step passes as preview', async () => {
    expect(await ask('gaze-calibrate', null)).toEqual({ ok: true, preview: true, accuracy: null });
    expect(await ask('gaze-start', null)).toEqual({ ok: true, preview: true });
  });
  test('with a camera host the request goes to it and points come back as messages', async () => {
    const sent = [];
    const gaze = { calibrate: async () => ({ ok: true, accuracy: 0.06 }), start: (onPoint) => { onPoint({ x: 10, y: 20, clock_ms: 5 }); return { ok: true }; }, stop: () => ({ ok: true }), end: () => ({ ok: true }) };
    expect(await ask('gaze-calibrate', gaze)).toEqual({ ok: true, accuracy: 0.06 });
    await new Promise((resolve) => {
      answerServiceRequest({ type: 'svc', op: 'gaze-start', requestId: 'r2', args: {} }, { services: null, gaze, reply: (m) => { sent.push(m); if (m.type === 'result') resolve(); } });
    });
    expect(sent[0]).toEqual({ type: 'gaze-point', x: 10, y: 20, clock_ms: 5 });
    expect(await ask('gaze-nope', gaze)).toEqual({ ok: false, error: 'unknown_request' });
  });
});

describe('360 panorama requests', () => {
  const ask = (pano) => new Promise((resolve) => {
    answerServiceRequest({ type: 'svc', op: 'vr-show', requestId: 'r1', args: { url: 'https://x/p.jpg' } }, { services: null, pano, reply: (m) => { if (m.type === 'result') resolve(m.result); } });
  });
  test('the walk-through (no viewer) counts the panorama as seen at once', async () => {
    expect(await ask(null)).toEqual({ ok: true, preview: true, mode: 'screen', seconds: 0, points: [] });
  });
  test('the viewer gets the request', async () => {
    const pano = { show: async (args) => ({ ok: true, mode: 'vr', seconds: 3, points: [[1, 0.5, 0.5]], url: args.url }) };
    expect(await ask(pano)).toMatchObject({ ok: true, mode: 'vr', url: 'https://x/p.jpg' });
  });
});
