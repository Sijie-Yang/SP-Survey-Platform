import React, { useCallback, useEffect, useMemo, useRef, useState, memo } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Alert, Box, Button, Chip, CircularProgress, Container, IconButton,
  Paper, Stack, TextField, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import { Clear, OpenInNew, Search } from '@mui/icons-material';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';
import ShareLinkButton from '../components/library/ShareLinkButton';
import { paperShareUrl, templateLibraryPath } from '../lib/libraryLinks';
import { uiPair } from '../lib/uiLanguages';
import PublicHeader, { PublicFooter } from '../components/layout/PublicHeader';
import { getPublicPaperAbstract, listPublicResearchPapers } from '../lib/researchPaperStore';
import { isStale, peekPageData, putPageData } from '../lib/pageDataCache';
import { ensureAnalysisMeta } from '../lib/researchPaperMeta.mjs';
import { filterLabel, normalizeMetaFilters, paperMatchesMetaFilters } from '../lib/researchPaperAnalytics';
import { cardTitle } from '../components/papers/paperLibraryLabels';
import { isChineseLanguage } from '../lib/uiLanguages';
import PaperLibraryAnalytics from '../components/papers/PaperLibraryAnalytics';
import { useRegion } from '../contexts/RegionContext';
import HomeCiteButton from '../components/HomeCiteButton';
import PaperCiteButton from '../components/library/PaperCiteButton';
import AddPaperButton from '../components/papers/AddPaperButton';
import DownloadListButton, { LIBRARY_ACTIONS_SX, libraryActionSx } from '../components/library/DownloadListButton';
import { downloadCsv, papersListCsv } from '../lib/libraryListCsv';
import { tf } from '../contexts/adminI18n';
import { recordPaperEvent } from '../lib/libraryUsage';
import { fairDefaultOrder } from '../lib/fairOrder';

const ROW_H = 56;
// Phones: one card per paper (full title, then year · authors, then template + link).
const CARD_H = 110;
const PHONE_QUERY = '(max-width: 599.95px)';
const COLS = '52px minmax(0, 1fr) 64px 120px 104px';

function sourceLabel(s) {
  if (s === 'semantic_scholar') return 'S2';
  if (s === 'scopus') return 'Scopus';
  if (s === 'user_submitted') return 'community';
  return s;
}

/**
 * Authors · venue line. The abstract shows as its hover text; the list comes
 * without abstracts, so it is fetched the first time the line is hovered.
 */
function PaperByline({ paper, children }) {
  const [abstract, setAbstract] = useState(paper.abstract || '');
  const loadAbstract = () => {
    if (abstract) return;
    getPublicPaperAbstract(paper.id).then((text) => { if (text) setAbstract(text); });
  };
  return (
    <Typography
      variant="caption"
      color="text.secondary"
      noWrap
      display="block"
      title={abstract}
      onMouseEnter={loadAbstract}
    >
      {children}
    </Typography>
  );
}

function sortPapersStable(rows) {
  return [...(rows || [])].sort((a, b) => {
    const ya = a.year || 0;
    const yb = b.year || 0;
    if (ya !== yb) return yb - ya;
    const sa = Number(a.relevance_score) || 0;
    const sb = Number(b.relevance_score) || 0;
    if (sa !== sb) return sb - sa;
    const ta = String(a.title || '').localeCompare(String(b.title || ''), undefined, { sensitivity: 'base' });
    if (ta !== 0) return ta;
    return String(a.id || a.doi || a.title || '').localeCompare(String(b.id || b.doi || b.title || ''));
  });
}

function normalizePaper(p, i = 0) {
  const paper = {
    id: p.id || p.doi || `paper-${i}`,
    doi: p.doi || '',
    title: p.title || '',
    authors: p.authors || [],
    year: p.year || null,
    abstract: p.abstract || '',
    venue: p.venue || '',
    paper_url: p.paper_url || (p.doi ? `https://doi.org/${p.doi}` : null),
    keywords: Array.isArray(p.keywords) ? p.keywords : [],
    relevance_score: p.relevance_score ?? null,
    sources: p.sources || ['scopus'],
    template_id: p.template_id || null,
    analysis_meta: p.analysis_meta || {},
  };
  paper.analysis_meta = ensureAnalysisMeta(paper);
  return paper;
}

async function loadShortlistFallback() {
  const res = await fetch('/research/scopus-shortlist.json');
  if (!res.ok) throw new Error(`Could not load shortlist (${res.status})`);
  const payload = await res.json();
  return (payload.papers || []).map((p, i) => normalizePaper(p, i));
}

/**
 * The paper's template: a clear link to it in the template library, where its row is
 * marked and its preview opens (try link, share, use and download are there).
 */
function TemplateChip({ templateId, paper }) {
  const { language } = useRegion();
  if (!templateId) return <Typography variant="caption" color="text.disabled">—</Typography>;
  return (
    <Chip
      size="small"
      color="success"
      variant="outlined"
      label={templateId}
      title={uiPair(language, `Open this paper's survey template (${templateId})`, `打开这篇论文的问卷模板（${templateId}）`)}
      component={RouterLink}
      to={templateLibraryPath(templateId)}
      clickable
      onClick={() => recordPaperEvent(paper, 'template')}
      data-testid="paper-template-link"
      sx={{ maxWidth: '100%', '& .MuiChip-label': { overflow: 'hidden', textOverflow: 'ellipsis' } }}
    />
  );
}

function PaperShareButton({ paper }) {
  const { language } = useRegion();
  if (!paper?.id || String(paper.id).startsWith('paper-')) return null;
  return (
    <ShareLinkButton
      url={paperShareUrl(paper.id)}
      title={paper.title}
      what={uiPair(language, 'Share: copy the link, or a QR picture for WeChat', '分享：复制链接，或生成发微信用的二维码图')}
      heading={uiPair(language, 'Share paper', '分享论文')}
      poster={{
        byline: [(paper.authors || []).slice(0, 3).join(', ') + ((paper.authors || []).length > 3 ? ' et al.' : ''), paper.year, paper.venue].filter(Boolean).join(' · '),
        badge: uiPair(language, 'SP-Survey paper library', 'SP-Survey 论文库'),
      }}
      fileName="paper"
      data-testid="paper-share"
    />
  );
}

/** Phone layout: the whole title is shown; heights vary, so rows are measured. */
function PapersCardList({ rows }) {
  const { t } = useRegion();
  const parentRef = useRef(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => CARD_H,
    overscan: 8,
  });
  return (
    <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
      <Box ref={parentRef} sx={{ height: '75vh', overflow: 'auto', position: 'relative' }}>
        <Box sx={{ height: virtualizer.getTotalSize(), width: '100%', position: 'relative' }}>
          {virtualizer.getVirtualItems().map((vRow) => {
            const paper = rows[vRow.index];
            const href = paper.paper_url || (paper.doi ? `https://doi.org/${paper.doi}` : null);
            const authors = (paper.authors || []).slice(0, 2).join(', ');
            return (
              <Box
                key={paper.id || `${paper.doi}-${vRow.index}`}
                data-index={vRow.index}
                ref={virtualizer.measureElement}
                sx={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  transform: `translateY(${vRow.start}px)`,
                  px: 1.5,
                  pt: 1.25,
                  pb: 0.75,
                  borderBottom: 1,
                  borderColor: 'divider',
                }}
              >
                <Typography variant="body2" fontWeight={600} sx={{ lineHeight: 1.4, wordBreak: 'break-word' }}>
                  {paper.title}
                </Typography>
                <PaperByline paper={paper}>
                  {[paper.year, authors, paper.venue].filter(Boolean).join(' · ') || '—'}
                </PaperByline>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.25 }}>
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    {paper.template_id && <TemplateChip templateId={paper.template_id} paper={paper} />}
                  </Box>
                  <PaperShareButton paper={paper} />
                  <PaperCiteButton paper={paper} />
                  {href && (
                    <Button
                      size="small"
                      component="a"
                      href={href}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => recordPaperEvent(paper, 'open')}
                      endIcon={<OpenInNew fontSize="small" />}
                      sx={{ flexShrink: 0, py: 0 }}
                    >
                      {t.papersOpen}
                    </Button>
                  )}
                </Box>
              </Box>
            );
          })}
        </Box>
      </Box>
    </Paper>
  );
}

const PapersList = memo(function PapersList({ rows }) {
  const phone = useMediaQuery(PHONE_QUERY);
  if (phone && rows.length) return <PapersCardList rows={rows} />;
  return <PapersTable rows={rows} />;
});

function PapersTable({ rows }) {
  const { t } = useRegion();
  const parentRef = useRef(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_H,
    overscan: 16,
  });

  if (!rows.length) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
        {t.papersNoMatch}
      </Typography>
    );
  }

  return (
    <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: COLS,
          gap: 1,
          px: 1.5,
          py: 0.75,
          bgcolor: 'grey.50',
          borderBottom: 1,
          borderColor: 'divider',
          fontWeight: 700,
          typography: 'caption',
          color: 'text.secondary',
        }}
      >
        <Box textAlign="right">#</Box>
        <Box>{t.papersColTitle}</Box>
        <Box textAlign="center">{t.papersColYear}</Box>
        <Box>{t.papersColTemplate}</Box>
        <Box textAlign="right">{t.papersColLink}</Box>
      </Box>
      <Box ref={parentRef} sx={{ height: '70vh', overflow: 'auto', position: 'relative' }}>
        <Box sx={{ height: virtualizer.getTotalSize(), width: '100%', position: 'relative' }}>
          {virtualizer.getVirtualItems().map((vRow) => {
            const paper = rows[vRow.index];
            const href = paper.paper_url
              || (paper.doi ? `https://doi.org/${paper.doi}` : null);
            return (
              <Box
                key={paper.id || `${paper.doi}-${vRow.index}`}
                sx={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: `${vRow.size}px`,
                  transform: `translateY(${vRow.start}px)`,
                  display: 'grid',
                  gridTemplateColumns: COLS,
                  gap: 1,
                  alignItems: 'center',
                  px: 1.5,
                  borderBottom: 1,
                  borderColor: 'divider',
                  '&:hover': { bgcolor: 'action.hover' },
                }}
              >
                <Typography variant="caption" color="text.secondary" textAlign="right">
                  {vRow.index + 1}
                </Typography>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={600} noWrap title={paper.title}>
                    {paper.title}
                  </Typography>
                  <PaperByline paper={paper}>
                    {(paper.authors || []).slice(0, 2).join(', ') || '—'}
                    {paper.venue ? ` · ${paper.venue}` : ''}
                    {paper.doi ? ` · ${paper.doi}` : ''}
                    {(paper.sources || []).length
                      ? ` · ${(paper.sources || []).map(sourceLabel).join(', ')}`
                      : ''}
                  </PaperByline>
                </Box>
                <Typography variant="body2" textAlign="center">{paper.year || '—'}</Typography>
                <Box sx={{ minWidth: 0 }}>
                  <TemplateChip templateId={paper.template_id} paper={paper} />
                </Box>
                <Box display="flex" justifyContent="flex-end" alignItems="center">
                  <PaperShareButton paper={paper} />
                  <PaperCiteButton paper={paper} />
                  {href ? (
                    <Tooltip title={t.papersOpen}>
                      <IconButton
                        size="small"
                        component="a"
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        onClick={() => recordPaperEvent(paper, 'open')}
                      >
                        <OpenInNew fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  ) : (
                    <Typography variant="caption" color="text.disabled">—</Typography>
                  )}
                </Box>
              </Box>
            );
          })}
        </Box>
      </Box>
    </Paper>
  );
}

// Kept between page changes in the site; refreshed in the background after a minute.
const PAPER_LIST_CACHE = 'papers-page-v1';
const PAPER_LIST_FRESH_MS = 60 * 1000;

/** Public browse of the urban-perception paper library. */
export default function PapersLibraryPage() {
  const { t, language } = useRegion();
  const zh = isChineseLanguage(language);
  const navigate = useNavigate();
  const [papers, setPapers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sourceNote, setSourceNote] = useState('');
  const [activeFilter, setActiveFilter] = useState('');
  const [metaFilters, setMetaFilters] = useState([]);
  /** all | with | without — filter by linked survey template */
  const [templateFilter, setTemplateFilter] = useState('all');
  const searchRef = useRef(null);
  // A shared paper link (/papers?paper=<id>) shows that paper only, until its chip is closed.
  const [params, setParams] = useSearchParams();
  const sharedPaperId = params.get('paper') || '';
  const clearSharedPaper = useCallback(() => {
    const next = new URLSearchParams(params);
    next.delete('paper');
    setParams(next, { replace: true });
  }, [params, setParams]);

  useEffect(() => {
    let cancelled = false;
    // Back on this page within the site: show the list we already have at once.
    const held = peekPageData(PAPER_LIST_CACHE);
    if (held) {
      setPapers(held.value.papers);
      setSourceNote(held.value.note);
      setLoading(false);
      if (!isStale(held, PAPER_LIST_FRESH_MS)) return undefined;
    }
    (async () => {
      if (!held) setLoading(true);
      setError('');
      try {
        let rows = [];
        let note = '';
        let liveError = '';
        try {
          rows = await listPublicResearchPapers();
        } catch (err) {
          liveError = err.message || String(err);
          rows = [];
        }
        if (!rows.length) {
          rows = await loadShortlistFallback();
          note = `From published Scopus shortlist (${rows.length})`
            + (liveError
              ? ` — live library unread (${liveError}). Run public RLS + analysis_meta migration, then refresh.`
              : ' — live library empty or public read policy not applied yet.');
        } else {
          rows = rows.map((p, i) => normalizePaper(p, i));
        }
        const sorted = sortPapersStable(rows);
        // Only the live library is kept; the shortlist fallback is asked again next time.
        if (!liveError && sorted.length && !note.startsWith('From published')) {
          putPageData(PAPER_LIST_CACHE, { papers: sorted, note });
        }
        if (!cancelled) {
          setPapers(sorted);
          setSourceNote(note);
        }
      } catch (err) {
        if (!cancelled) setError(err.message || String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Any search or filter means browsing again: the shared paper's view ends.
  const browsing = Boolean(activeFilter || metaFilters.length || templateFilter !== 'all');
  useEffect(() => {
    if (browsing && sharedPaperId) clearSharedPaper();
  }, [browsing]); // eslint-disable-line react-hooks/exhaustive-deps

  const linkedTemplateCount = useMemo(
    () => papers.filter((p) => !!p.template_id).length,
    [papers],
  );

  // Default view (no search, no filter): the two latest years are shuffled once
  // a day so no paper keeps the top spot (src/lib/fairOrder.js). Any search or
  // filter shows plain newest first.
  const [openedAt] = useState(() => new Date());
  const filtered = useMemo(() => {
    if (sharedPaperId) return papers.filter((p) => p.id === sharedPaperId || (p.doi && p.doi === sharedPaperId));
    const q = activeFilter.trim().toLowerCase();
    if (!q && !metaFilters.length && templateFilter === 'all') {
      return fairDefaultOrder(papers, { now: openedAt, idOf: (p) => p.doi || p.id || p.title });
    }
    return papers.filter((p) => {
      if (templateFilter === 'with' && !p.template_id) return false;
      if (templateFilter === 'without' && p.template_id) return false;
      if (!paperMatchesMetaFilters(p, metaFilters)) return false;
      if (!q) return true;
      const hay = [
        p.title,
        p.doi,
        p.venue,
        p.template_id,
        ...(p.authors || []),
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [papers, activeFilter, metaFilters, templateFilter, openedAt, sharedPaperId]);

  const runSearch = useCallback(() => {
    setActiveFilter((searchRef.current?.value || '').trim());
  }, []);

  const clearSearch = useCallback(() => {
    if (searchRef.current) searchRef.current.value = '';
    setActiveFilter('');
  }, []);

  const toggleMetaFilter = useCallback((next) => {
    setMetaFilters((prev) => {
      const normalizedNext = normalizeMetaFilters([next])[0];
      if (!normalizedNext) return prev;
      const exists = prev.find(
        (f) => f.dimension === normalizedNext.dimension && f.id === normalizedNext.id,
      );
      if (exists) {
        return prev.filter(
          (f) => !(f.dimension === normalizedNext.dimension && f.id === normalizedNext.id),
        );
      }
      // One active value per canonical meta field (replace)
      return normalizeMetaFilters([
        ...prev.filter((f) => f.dimension !== normalizedNext.dimension),
        normalizedNext,
      ]);
    });
  }, []);

  const clearMetaFilters = useCallback(() => setMetaFilters([]), []);

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default', display: 'flex', flexDirection: 'column' }}>
      <PublicHeader />

      <Container maxWidth="lg" sx={{ py: 4, flex: 1 }}>
        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" sx={{ mb: 1 }}>
          <Typography variant="h4" fontWeight={800} sx={{ width: { xs: '100%', sm: 'auto' } }}>
            {t.papersTitle}
          </Typography>
          <Chip size="small" component={RouterLink} to="/publications" clickable variant="outlined"
            label={uiPair(language, 'Research using SP-Survey · how to cite', '用 SP-Survey 完成的研究 · 如何引用')} />
          {!loading && (
            <Chip size="small" label={tf(t.papersCount, { n: papers.length })} color="primary" variant="outlined" />
          )}
        </Stack>
        <Typography variant="body1" color="text.secondary" sx={{ mb: 2, maxWidth: 720 }}>
          {t.papersBody}
          {/* Only the fallback list is worth a note; the normal library needs none. */}
          {sourceNote.startsWith('From published') ? ` (${sourceNote})` : ''}
        </Typography>
        {/* Phones: add-a-paper across the top, the other four as two equal pairs. */}
        <Box sx={LIBRARY_ACTIONS_SX} data-testid="papers-actions">
          <AddPaperButton language={language} sx={{ fontWeight: 700, gridColumn: '1 / -1' }} />
          <DownloadListButton
            zh={zh}
            count={papers.length}
            disabled={loading || papers.length === 0}
            sx={{ fontWeight: 700 }}
            data-testid="papers-download-list"
            onDownload={() => downloadCsv(papersListCsv(papers, { zh, origin: window.location.origin }), 'sp-survey-papers')}
          />
          <Button
            variant="outlined"
            size="small"
            sx={libraryActionSx(t.landRequestTemplate, { fontWeight: 700 })}
            onClick={() => navigate('/add-template')}
          >
            {t.landRequestTemplate}
          </Button>
          <Button
            variant="outlined"
            color="secondary"
            size="small"
            sx={libraryActionSx(t.landRequestDesign, { fontWeight: 700 })}
            onClick={() => navigate('/request-survey-design')}
          >
            {t.landRequestDesign}
          </Button>
          <HomeCiteButton
            language={language}
            size="small"
            label={zh ? '引用本库' : 'Cite the library'}
            sx={{ fontWeight: 700 }}
            data-testid="papers-cite"
          />
        </Box>

        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" sx={{ mb: 2 }}>
          <TextField
            size="small"
            placeholder={t.papersSearchPlaceholder}
            inputRef={searchRef}
            defaultValue=""
            onKeyDown={(e) => { if (e.key === 'Enter') runSearch(); }}
            sx={{ width: { xs: '100%', sm: 320 } }}
            inputProps={{ autoComplete: 'off' }}
          />
          <Button size="small" variant="contained" startIcon={<Search />} onClick={runSearch}>
            {t.papersSearch}
          </Button>
          <Chip
            label={tf(zh ? '只看有模板的（{n}）' : 'Only with template ({n})', { n: linkedTemplateCount })}
            color={templateFilter === 'with' ? 'success' : 'default'}
            variant={templateFilter === 'with' ? 'filled' : 'outlined'}
            onClick={() => setTemplateFilter((prev) => (prev === 'with' ? 'all' : 'with'))}
            title={t.papersWithTemplateTitle}
            sx={{ fontWeight: 700 }}
          />
        </Stack>

        {(sharedPaperId || activeFilter || metaFilters.length > 0 || templateFilter !== 'all') && (
          <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
            <Typography variant="caption" color="text.secondary" fontWeight={700}>
              {zh ? '当前筛选：' : 'Filters:'}
            </Typography>
            {sharedPaperId ? (
              <Chip size="small" color="primary" label={zh ? '分享的这篇论文' : 'Shared paper'} onDelete={clearSharedPaper} data-testid="papers-shared-chip" />
            ) : null}
            {activeFilter ? (
              <Chip size="small" label={`“${activeFilter}”`} onDelete={clearSearch} />
            ) : null}
            {templateFilter !== 'all' ? (
              <Chip
                size="small"
                color="success"
                label={templateFilter === 'with' ? (zh ? '有模板' : 'Has template') : (zh ? '无模板' : 'No template')}
                onDelete={() => setTemplateFilter('all')}
              />
            ) : null}
            {metaFilters.map((f) => (
              <Chip
                key={`${f.dimension}:${f.id}`}
                size="small"
                color="primary"
                variant="outlined"
                label={`${cardTitle(zh, f.dimension)}：${f.label || filterLabel(f)}`}
                onDelete={() => toggleMetaFilter(f)}
                sx={{ fontWeight: 700 }}
              />
            ))}
            <Button
              size="small"
              startIcon={<Clear />}
              onClick={() => { clearSearch(); clearMetaFilters(); setTemplateFilter('all'); if (sharedPaperId) clearSharedPaper(); }}
            >
              {zh ? '全部清除' : 'Clear all'}
            </Button>
          </Stack>
        )}

        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>
        )}

        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
            <CircularProgress />
          </Box>
        ) : (
          <>
            <PaperLibraryAnalytics
              papers={filtered}
              filters={metaFilters}
              onToggleFilter={toggleMetaFilter}
              zh={zh}
            />
            <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.75 }}>
              {sharedPaperId || activeFilter || metaFilters.length || templateFilter !== 'all'
                ? tf(t.papersShowing, { shown: filtered.length, total: papers.length })
                : tf(t.papersCount, { n: filtered.length })}
              {templateFilter === 'with' ? t.papersHasTemplateSuffix : ''}
              {templateFilter === 'without' ? t.papersNoTemplateSuffix : ''}
              {activeFilter ? ` · “${activeFilter}”` : ''}
            </Typography>
            <PapersList rows={filtered} />
          </>
        )}
      </Container>

      <PublicFooter />
    </Box>
  );
}
