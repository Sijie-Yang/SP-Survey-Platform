import { paperShareUrl, templateLibraryPath, templateTryPath, templateTryUrl } from './libraryLinks';

test('template and paper links', () => {
  expect(templateTryPath('2025-danish-citizen')).toBe('/templates/2025-danish-citizen');
  expect(templateTryUrl('a b', 'https://sp-survey.org/')).toBe('https://sp-survey.org/templates/a%20b');
  expect(templateLibraryPath('x')).toBe('/templates?preview=x');
  expect(paperShareUrl('1234-uuid', 'https://sp-survey.org')).toBe('https://sp-survey.org/papers?paper=1234-uuid');
});
