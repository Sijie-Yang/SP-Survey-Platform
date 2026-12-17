import { SP_SITE_SDK_SOURCE, pageMediaFolderNames, prepareSiteDocument } from './spSite';
import { pageMediaCalls } from './spSchemeDiagnosis';

// The SDK runs inside the participant page; here it runs in jsdom with a boot block.
function startSdk(boot) {
  delete window.SPSite;
  window.__SP_SITE_BOOT__ = { questions: [], survey: { language: 'en' }, answers: {}, media: {}, ...boot };
  const sent = [];
  const realPost = window.parent.postMessage;
  window.parent.postMessage = (msg) => { sent.push(msg); };
  const areas = ['localStorage', 'sessionStorage'].map((area) => [area, Object.getOwnPropertyDescriptor(window, area)]);
  new Function(SP_SITE_SDK_SOURCE)(); // eslint-disable-line no-new-func
  return {
    sent,
    restore() {
      window.parent.postMessage = realPost;
      delete window.__SP_SITE_BOOT__;
      areas.forEach(([area, was]) => { if (was) Object.defineProperty(window, area, was); else delete window[area]; });
    },
  };
}
const streets = Array.from({ length: 12 }, (_, i) => ({ url: `https://media.sp-survey.org/u/p/streets/s${i + 1}.jpg`, name: `s${i + 1}.jpg`, type: 'image' }));

describe('SPSite.shuffle and SPSite.draw: the page does not write its own random part', () => {
  test('shuffle gives every item once in a new list and leaves the list given as it is', () => {
    const sdk = startSdk({});
    const list = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const orders = new Set();
    for (let i = 0; i < 30; i += 1) {
      const out = window.SPSite.shuffle(list);
      expect(out).not.toBe(list);
      expect([...out].sort()).toEqual(list);
      orders.add(out.join(''));
    }
    expect(list).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
    // A shuffle that does nothing (seen in a page a model wrote) would give one order.
    expect(orders.size).toBeGreaterThan(10);
    expect(window.SPSite.shuffle(null)).toEqual([]);
    sdk.restore();
  });

  test('draw gives that many files of the folder, none twice; without a number the whole folder', () => {
    const sdk = startSdk({ media: { streets } });
    const six = window.SPSite.draw('streets', 6);
    expect(six).toHaveLength(6);
    expect(new Set(six.map((f) => f.name)).size).toBe(6);
    six.forEach((f) => expect(streets).toContainEqual(f));
    expect(window.SPSite.draw('streets').map((f) => f.name).sort()).toEqual(streets.map((f) => f.name).sort());
    // More than the folder holds: what is there, never a file twice.
    expect(window.SPSite.draw('streets', 40)).toHaveLength(12);
    expect(window.SPSite.draw('nowhere', 3)).toEqual([]);
    // The folder's own list is not reordered by a draw.
    expect(window.SPSite.getMedia('streets').map((f) => f.name)).toEqual(streets.map((f) => f.name));
    sdk.restore();
  });

  test('a folder read with SPSite.draw counts as a folder the page reads', () => {
    const html = "<script>var files = SPSite.draw('streets', 6); var all = SPSite.getMedia(\"parks\"); var more = SPSite.draw(folderName, 2);</script>";
    expect(pageMediaFolderNames(html).sort()).toEqual(['parks', 'streets']);
    expect(pageMediaCalls(html)).toEqual({ folders: expect.arrayContaining(['streets', 'parks']), dynamic: true });
  });
});

describe('what the page saved in its own storage is there again after a refresh', () => {
  test('the storage starts with the text kept in the draft, and only new values are sent on', () => {
    jest.useFakeTimers();
    const sdk = startSdk({ state: { localStorage: { draw: '["s3.jpg","s7.jpg"]', group: 'B', broken: 5 }, sessionStorage: { step: '4' } } });
    expect(window.localStorage.getItem('draw')).toBe('["s3.jpg","s7.jpg"]');
    expect(window.localStorage.getItem('group')).toBe('B');
    expect(window.localStorage.getItem('broken')).toBeNull();
    expect(window.localStorage.length).toBe(2);
    expect(window.sessionStorage.getItem('step')).toBe('4');
    jest.advanceTimersByTime(500);
    expect(sdk.sent.filter((m) => m.type === 'state')).toEqual([]);
    window.localStorage.setItem('step', '5');
    jest.advanceTimersByTime(500);
    expect(sdk.sent.filter((m) => m.type === 'state')).toEqual([expect.objectContaining({ area: 'localStorage', key: 'step', value: '5' })]);
    sdk.restore();
    jest.useRealTimers();
  });

  test('without kept text the storage starts empty, as before', () => {
    const sdk = startSdk({});
    expect(window.localStorage.getItem('draw')).toBeNull();
    expect(window.localStorage.length).toBe(0);
    sdk.restore();
  });

  test('the kept text travels in the boot block of the page', () => {
    const doc = prepareSiteDocument('<html><head></head><body></body></html>', { boot: { questions: [], survey: {}, answers: {}, media: {}, state: { localStorage: { draw: '["a</script>"]' } } } });
    const boot = JSON.parse(/window\.__SP_SITE_BOOT__=(.*?);<\/script>/.exec(doc)[1]);
    expect(boot.state).toEqual({ localStorage: { draw: '["a</script>"]' } });
  });
});
