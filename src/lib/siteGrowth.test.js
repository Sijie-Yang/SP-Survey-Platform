jest.mock('./supabase', () => ({ supabase: { rpc: jest.fn() } }));

function freshModule() {
  let mod;
  let supabase;
  jest.isolateModules(() => {
    mod = require('./siteGrowth');
    supabase = require('./supabase').supabase;
  });
  return { mod, supabase };
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

test('an internal account answer stops this browser counting itself', async () => {
  const { mod, supabase } = freshModule();
  supabase.rpc.mockResolvedValue({ data: 'internal', error: null });
  mod.recordSiteVisit();
  await new Promise((r) => setTimeout(r, 0));
  expect(supabase.rpc).toHaveBeenCalledTimes(1);
  expect(window.localStorage.getItem('sp_site_internal_browser')).toBe('1');

  // A new tab (new session storage, new page load) does not call again.
  window.sessionStorage.clear();
  const again = freshModule();
  again.mod.recordSiteVisit();
  expect(again.supabase.rpc).not.toHaveBeenCalled();
});

test('an ordinary visit is counted and leaves no internal mark', async () => {
  const { mod, supabase } = freshModule();
  supabase.rpc.mockResolvedValue({ data: 'counted', error: null });
  mod.recordSiteVisit();
  await new Promise((r) => setTimeout(r, 0));
  expect(supabase.rpc).toHaveBeenCalledWith('record_site_visit', { p_new_visitor: true });
  expect(window.localStorage.getItem('sp_site_internal_browser')).toBeNull();
});
