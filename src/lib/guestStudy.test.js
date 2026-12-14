import { clearGuestStudy, peekGuestStudy, saveGuestStudy, takeGuestStudy } from './guestStudy';
import { prepareGuestPage } from './guestStudyImport';
import { buildExampleSite } from './spScheme';

describe('guest study kept in the browser', () => {
  beforeEach(() => clearGuestStudy());

  it('keeps the description and page until Studio takes them once', () => {
    saveGuestStudy({ prompt: '  street safety  ', html: '<html></html>', reply: 'ok' });
    expect(peekGuestStudy()).toEqual({ prompt: 'street safety', html: '<html></html>', reply: 'ok', turns: [] });
    expect(takeGuestStudy()).toEqual({ prompt: 'street safety', html: '<html></html>', reply: 'ok', turns: [] });
    expect(takeGuestStudy()).toBeNull();
  });

  it('forgets it after a day and ignores an empty description', () => {
    saveGuestStudy({ prompt: 'x' }, 1000);
    expect(peekGuestStudy(1000 + 23 * 3600 * 1000)).not.toBeNull();
    expect(peekGuestStudy(1000 + 25 * 3600 * 1000)).toBeNull();
    clearGuestStudy();
    saveGuestStudy({ prompt: '   ' });
    expect(peekGuestStudy()).toBeNull();
  });
});

describe('guest page check', () => {
  it('turns an SP-Scheme page into a preview config', () => {
    const { config } = prepareGuestPage(buildExampleSite());
    expect(config.spSite.html).toContain('<');
    expect(config.pages.length).toBeGreaterThan(0);
  });

  it('gives no config for a page that is not SP-Scheme', () => {
    expect(prepareGuestPage('<!doctype html><html><body>hi</body></html>').config).toBeNull();
  });
});
