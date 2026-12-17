/**
 * APA and BibTeX for one paper of the library (or the paper behind a
 * template), from what the library stores: title, authors, year, venue, DOI.
 * Authors come in several shapes ("Yang S.", "Chang J.H.", "Sijie Yang",
 * "Yang, Sijie"); each is turned into family name + initials.
 */

const isInitials = (w) => /^(?:[A-Z]\.?-?)+$/.test(w);

function initialsOf(given) {
  return String(given || '')
    .split(/[\s.]+/)
    .filter(Boolean)
    .map((part) => part.split('-').map((p) => (p ? `${p[0].toUpperCase()}.` : '')).join('-'))
    .join(' ');
}

function initialsFromCompact(word) {
  // "J.H." / "JH" / "J.-H." → "J. H." / "J.-H."
  const letters = String(word).replace(/\./g, '');
  if (letters.includes('-')) return letters.split('-').map((p) => `${p}.`).join('-');
  return letters.split('').map((c) => `${c}.`).join(' ');
}

/** "Yang S." → { family: 'Yang', initials: 'S.' } */
export function parseAuthor(raw) {
  const name = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!name) return null;
  if (name.includes(',')) {
    const [family, given] = name.split(',').map((s) => s.trim());
    const g = given || '';
    return { family, initials: isInitials(g.replace(/\s/g, '')) ? initialsFromCompact(g.replace(/\s/g, '')) : initialsOf(g) };
  }
  const parts = name.split(' ');
  if (parts.length === 1) return { family: parts[0], initials: '' };
  const last = parts[parts.length - 1];
  if (isInitials(last)) {
    const initials = parts.filter(isInitials).map(initialsFromCompact).join(' ');
    return { family: parts.filter((w) => !isInitials(w)).join(' '), initials };
  }
  return { family: last, initials: initialsOf(parts.slice(0, -1).join(' ')) };
}

function apaName(a) {
  return a.initials ? `${a.family}, ${a.initials}` : a.family;
}

function apaAuthors(list) {
  const names = list.map(apaName);
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  if (names.length <= 20) return `${names.slice(0, -1).join(', ')}, & ${names[names.length - 1]}`;
  return `${names.slice(0, 19).join(', ')}, … ${names[names.length - 1]}`;
}

function bibKey(paper, authors) {
  const family = (authors[0]?.family || 'paper').normalize('NFD').replace(/[^A-Za-z]/g, '').toLowerCase() || 'paper';
  const word = String(paper.title || '').toLowerCase().normalize('NFD')
    .split(/[^a-z]+/).find((w) => w.length > 3 && !['with', 'from', 'what', 'when', 'using', 'their', 'into'].includes(w)) || '';
  return `${family}${paper.year || ''}${word}`;
}

const bibEscape = (s) => String(s || '').replace(/([{}])/g, '\\$1');

/** { apa, bibtex } for a library paper. */
export function paperCitations(paper = {}) {
  const authors = (paper.authors || []).map(parseAuthor).filter(Boolean);
  const year = paper.year ? String(paper.year) : 'n.d.';
  const title = String(paper.title || '').trim().replace(/\.$/, '');
  const doi = String(paper.doi || '').trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
  const link = doi ? `https://doi.org/${doi}` : (paper.paper_url || '');
  const venue = String(paper.venue || '').trim();

  const apa = [
    authors.length ? `${apaAuthors(authors)} (${year}).` : `${title}. (${year}).`,
    authors.length ? `${title}.` : '',
    venue ? `${venue}.` : '',
    link,
  ].filter(Boolean).join(' ');

  const fields = [
    ['title', `{${bibEscape(title)}}`],
    ['author', authors.map((a) => (a.initials ? `${a.family}, ${a.initials}` : a.family)).join(' and ')],
    ['journal', bibEscape(venue)],
    ['year', paper.year ? String(paper.year) : ''],
    ['doi', doi],
    ['url', doi ? '' : (paper.paper_url || '')],
  ].filter(([, v]) => v);
  const bibtex = `@article{${bibKey(paper, authors)},\n${fields.map(([k, v]) => `  ${k} = {${v}}`).join(',\n')}\n}`;

  return { apa, bibtex };
}
