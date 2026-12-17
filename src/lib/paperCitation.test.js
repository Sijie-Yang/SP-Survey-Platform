import { paperCitations, parseAuthor } from './paperCitation';

test('author shapes become family + initials', () => {
  expect(parseAuthor('Yang S.')).toEqual({ family: 'Yang', initials: 'S.' });
  expect(parseAuthor('Chang J.H.')).toEqual({ family: 'Chang', initials: 'J. H.' });
  expect(parseAuthor('Sijie Yang')).toEqual({ family: 'Yang', initials: 'S.' });
  expect(parseAuthor('Yang, Sijie')).toEqual({ family: 'Yang', initials: 'S.' });
  expect(parseAuthor('Van der Berg A.')).toEqual({ family: 'Van der Berg', initials: 'A.' });
});

test('APA and BibTeX for a library paper', () => {
  const c = paperCitations({
    title: 'Evaluating human perception of building exteriors using street view imagery',
    authors: ['Liang X.', 'Chang J.H.', 'Gao S.', 'Zhao T.', 'Biljecki F.'],
    year: 2024,
    venue: 'Building and Environment',
    doi: '10.1016/j.buildenv.2024.111875',
  });
  expect(c.apa).toBe('Liang, X., Chang, J. H., Gao, S., Zhao, T., & Biljecki, F. (2024). Evaluating human perception of building exteriors using street view imagery. Building and Environment. https://doi.org/10.1016/j.buildenv.2024.111875');
  expect(c.bibtex).toContain('@article{liang2024evaluating,');
  expect(c.bibtex).toContain('author = {Liang, X. and Chang, J. H. and Gao, S. and Zhao, T. and Biljecki, F.}');
  expect(c.bibtex).toContain('doi = {10.1016/j.buildenv.2024.111875}');
});

test('no DOI falls back to the paper link; no year says n.d.', () => {
  const c = paperCitations({ title: 'A paper', authors: ['Kim J.'], paper_url: 'https://example.org/p' });
  expect(c.apa).toBe('Kim, J. (n.d.). A paper. https://example.org/p');
  expect(c.bibtex).toContain('url = {https://example.org/p}');
});
