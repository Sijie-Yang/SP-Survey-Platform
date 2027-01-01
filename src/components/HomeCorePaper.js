import React from 'react';
import { Box, Link } from '@mui/material';
import { uiPair } from '../lib/uiLanguages';
import { PLATFORM_PAPER, PLATFORM_REPOSITORY } from '../lib/platformCitation';
import HomeCiteButton from './HomeCiteButton';

const initials = (given) => given.split(/[\s-]+/).filter(Boolean).map((g) => `${g[0]}.`).join(' ');

/** "Yang, S., Liang, X., …, & Biljecki, F." (APA author list). */
export function corePaperAuthors(paper = PLATFORM_PAPER) {
  const names = paper.authors.map((a) => `${a.family}, ${initials(a.given)}`);
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')}, & ${names[names.length - 1]}`;
}

const linkSx = {
  color: 'inherit',
  textDecorationColor: 'rgba(255,255,255,0.5)',
  '&:hover': { textDecorationColor: 'white' },
};

/**
 * The platform paper written out in full on the homepage hero, as a
 * research-site "Core Paper" line: authors (year). Title. Journal.
 * [PDF] [ResearchGate] [Code] [Cite]. The title opens the journal page.
 */
export default function HomeCorePaper({ language, label }) {
  const L = (en, zh) => uiPair(language, en, zh);
  const p = PLATFORM_PAPER;
  const volume = p.volume ? `, ${p.volume}${p.issue ? `(${p.issue})` : ''}` : '';
  const bracket = (key, node) => (
    <Box component="span" key={key} sx={{ whiteSpace: 'nowrap' }}>
      {' '}[{node}]
    </Box>
  );
  const extLink = (href, text, testId) => (
    <Link href={href} target="_blank" rel="noopener noreferrer" sx={linkSx} data-testid={testId}>{text}</Link>
  );

  return (
    <Box
      data-testid="home-core-paper"
      sx={{
        mt: { xs: 3, md: 3.5 },
        mx: 'auto',
        maxWidth: 820,
        px: { xs: 2, sm: 2.75 },
        py: { xs: 1.5, sm: 1.75 },
        borderRadius: 3,
        bgcolor: 'rgba(0,0,0,0.32)',
        border: '1px solid rgba(255,255,255,0.18)',
        backdropFilter: 'blur(10px)',
        textAlign: 'left',
        fontSize: { xs: '0.82rem', sm: '0.92rem' },
        lineHeight: 1.6,
        color: 'rgba(255,255,255,0.9)',
        textShadow: '0 1px 8px rgba(0,0,0,0.35)',
      }}
    >
      <Box component="strong" sx={{ color: 'white' }}>{label || L('Core Paper', '核心论文')} — </Box>
      {corePaperAuthors(p)} ({p.year}).{' '}
      <Link
        href={`https://doi.org/${p.doi}`}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="home-core-paper-title"
        sx={{ color: 'white', fontWeight: 700, textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}
      >
        {p.title}
      </Link>
      . <i>{p.journal}</i>{volume}.
      {bracket('pdf', extLink(p.pdf, 'PDF', 'home-core-paper-pdf'))}
      {p.researchGate && bracket('rg', extLink(p.researchGate, 'ResearchGate', 'home-core-paper-rg'))}
      {bracket('code', extLink(PLATFORM_REPOSITORY, L('Code', '代码'), 'home-core-paper-code'))}
      {bracket('cite', <HomeCiteButton language={language} inline data-testid="home-core-paper-cite" />)}
    </Box>
  );
}
