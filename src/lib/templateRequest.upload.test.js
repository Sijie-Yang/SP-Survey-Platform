import { submitPaperTemplateRequest, MAX_DATASET_IMAGES } from './templateRequest';

jest.mock('./r2', () => ({ getR2ServerUrl: () => '' }));

function jsonResponse(body, status = 200) {
  return Promise.resolve({ ok: status < 300, status, json: () => Promise.resolve(body) });
}

describe('guest paper-template upload', () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; });

  it('uploads 3000 images with an editKey, skips a file that keeps failing, attaches the rest', async () => {
    expect(MAX_DATASET_IMAGES).toBe(3000);
    const calls = { upload: 0, patch: null };
    let inFlight = 0;
    let maxInFlight = 0;
    global.fetch = jest.fn(async (url, init) => {
      if (url === '/api/template-request' && init.method === 'POST') {
        return jsonResponse({ success: true, templateId: '2026-a-b', editKey: 'k' });
      }
      if (url === '/api/template-request' && init.method === 'PATCH') {
        calls.patch = JSON.parse(init.body);
        return jsonResponse({ success: true, imageCount: calls.patch.images.length });
      }
      if (url.startsWith('/api/template-request/upload?')) {
        calls.upload += 1;
        expect(init.headers['X-Edit-Key']).toBe('k');
        const q = new URLSearchParams(url.split('?')[1]);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 0));
        inFlight -= 1;
        if (q.get('name') === 'bad.jpg') return jsonResponse({ success: false, error: 'boom' }, 500);
        const key = `templates/2026-a-b/dataset/${q.get('index')}_${q.get('name')}`;
        return jsonResponse({ success: true, key, url: `https://m/${key}` });
      }
      throw new Error(`unexpected ${url}`);
    });

    // Small files skip compression (<= 300 KB), so no canvas is needed in jsdom.
    const files = Array.from({ length: 3200 }, (_, i) => new File(['x'], i === 5 ? 'bad.jpg' : `img${i}.jpg`, { type: 'image/jpeg' }));
    const res = await submitPaperTemplateRequest({
      name: 'P', author: 'A', paperUrl: 'https://x.org', files, supplementaryFiles: [],
    });

    expect(calls.upload).toBe(3000 - 1 + 3); // 3000 picked; bad.jpg tried 3 times
    expect(maxInFlight).toBeLessThanOrEqual(4);
    expect(calls.patch.images).toHaveLength(2999);
    expect(calls.patch.images[0].name).toBe('img0.jpg');
    expect(res.failed).toEqual([{ name: 'bad.jpg', error: 'boom' }]);
    expect(res.imageCount).toBe(2999);
  }, 60000);
});
