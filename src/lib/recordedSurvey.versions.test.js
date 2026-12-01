import { revisionNewestVersion, revisionVersionLabels } from './recordedSurvey';

const row = (rev, v) => ({ survey_metadata: { survey_revision: rev, ...(v ? { published_version: v } : {}) } });

test('names each revision by the published versions that used it', () => {
  const rows = [row('a', 1), row('a', 2), row('a', 3), row('a', 5), row('b', 4), row('c'), row(null)];
  const labels = revisionVersionLabels(rows, { beforeRelease: '发布前' });
  expect(labels).toEqual({ a: 'v1–v3, v5', b: 'v4', c: '发布前', historical_unknown: '' });
  expect(revisionNewestVersion(rows, 'a')).toBe(5);
  expect(revisionNewestVersion(rows, 'c')).toBe(0);
});

test('starts on the questions of the newest published version', () => {
  const { recordedRevisionSelection } = require('./recordedSurvey');
  const rows = [row('a', 1), row('a', 2), row('b', 3), row(null)];
  expect(recordedRevisionSelection(rows)).toBe('b');
  expect(recordedRevisionSelection(rows, 'a')).toBe('a');
  expect(recordedRevisionSelection([row('x'), row('y')])).toBe('x');
});
