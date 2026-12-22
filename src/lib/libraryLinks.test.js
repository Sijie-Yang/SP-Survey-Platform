import { paperShareUrl, shareOrCopy, templateLibraryPath, templateTryPath, templateTryUrl } from './libraryLinks';

test('template and paper links', () => {
  expect(templateTryPath('2025-danish-citizen')).toBe('/templates/2025-danish-citizen');
  expect(templateTryUrl('a b', 'https://sp-survey.org/')).toBe('https://sp-survey.org/templates/a%20b');
  expect(templateLibraryPath('x')).toBe('/templates?preview=x');
  expect(paperShareUrl('1234-uuid', 'https://sp-survey.org')).toBe('https://sp-survey.org/papers?paper=1234-uuid');
});

test('a computer copies the link', async () => {
  const writeText = jest.fn().mockResolvedValue();
  await expect(shareOrCopy({ url: 'u', title: 't' }, { clipboard: { writeText }, share: jest.fn() })).resolves.toBe('copied');
  expect(writeText).toHaveBeenCalledWith('u');
  await expect(shareOrCopy({ url: 'u' }, { clipboard: { writeText: () => Promise.reject(new Error('no')) } })).resolves.toBe('failed');
});

test('a phone opens the share sheet', async () => {
  const before = window.matchMedia;
  window.matchMedia = () => ({ matches: true });
  const share = jest.fn().mockResolvedValue();
  await expect(shareOrCopy({ url: 'u', title: 't' }, { share, clipboard: { writeText: jest.fn() } })).resolves.toBe('shared');
  expect(share).toHaveBeenCalledWith({ url: 'u', title: 't' });
  window.matchMedia = before;
});
