import React, { useEffect, useRef, useState } from 'react';
import {
  Box, Container, Typography, Button, TextField, InputAdornment,
  CircularProgress, Stack, MenuItem, ListSubheader, Menu,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import {
  Search, Article, DesignServices, KeyboardArrowDown, Close, Check,
} from '@mui/icons-material';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { templateUsePath } from '../lib/researcherEntry';
import PublicHeader, { PublicFooter } from '../components/layout/PublicHeader';
import { useRegion } from '../contexts/RegionContext';
import { tf } from '../contexts/adminI18n';
import HomeCiteButton from '../components/HomeCiteButton';
import DownloadListButton, { LIBRARY_ACTIONS_SX, libraryActionSx } from '../components/library/DownloadListButton';
import { downloadCsv, templatesListCsv } from '../lib/libraryListCsv';
import {
  matchesTemplateSearch, TemplatePreviewDialog, TemplateRow, templateDisplayName, useTemplateLibrary,
} from '../components/templates/TemplateLibrary';
import {
  CONCEPT_GROUPS, conceptGroup, dimensionLabel, facetCounts, facetLabel, parseFacets, templateSource, upgradeFacetTag,
} from '../lib/templateFacets';
import { fairDefaultOrder } from '../lib/fairOrder';

export const PAGE_SIZE = 50;

/** Source buttons; "all" is every template, Demo included (Peter 2026-12-22). */
export const SOURCES = ['all', 'paper', 'demo'];
/** Old links (?source=ai) open the tab that tab became. */
const OLD_SOURCES = { ai: 'demo' };
/** The tab /templates opens on when the address names none: paper replications (Peter 2026-12-17). */
export const DEFAULT_SOURCE = 'paper';
/** Dimensions offered as dropdown filters, in this order. */
export const FILTER_DIMENSIONS = ['concept', 'scene', 'modality', 'task', 'setting', 'participants', 'country'];

/** A filter value from an old link (?task=multi_rating) as today's id; '' when the tag no longer exists. */
export function currentFilterValue(key, value) {
  if (!value) return '';
  const now = upgradeFacetTag(`${key}:${value}`).find((tag) => tag.startsWith(`${key}:`));
  return now ? now.slice(key.length + 1) : '';
}

/**
 * filters: { source, q, concept, scene, modality, task, setting, participants, country };
 * every dropdown that is set must match one of the template's values.
 */
export function filterTemplates(templates, filters = {}) {
  const asked = OLD_SOURCES[filters.source] || filters.source;
  const source = SOURCES.includes(asked) ? asked : 'all';
  return templates.filter((tpl) => {
    if (!matchesTemplateSearch(tpl, filters.q)) return false;
    const src = templateSource(tpl);
    if (source !== 'all' && src !== source) return false;
    const facets = parseFacets(tpl.tags);
    return FILTER_DIMENSIONS.every((key) => !filters[key] || (facets[key] || []).includes(filters[key]));
  });
}

/**
 * A rounded filter button. Empty: "Concept ▾". Set: "Concept: Cycling ×" in
 * the primary tint; the × clears it. The menu lists values with counts.
 */
function FilterPill({ label, value, valueLabel, options, groups, allLabel, onChange }) {
  const [anchor, setAnchor] = useState(null);
  const active = Boolean(value);
  const pick = (v) => { setAnchor(null); onChange(v); };
  return (
    <>
      <Box
        component="button"
        type="button"
        aria-haspopup="listbox"
        aria-expanded={Boolean(anchor)}
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={(theme) => ({
          display: 'inline-flex', alignItems: 'center', gap: 0.25, height: 32, pl: 1.25, pr: active ? 0.5 : 0.75,
          borderRadius: 999, cursor: 'pointer', font: 'inherit', fontSize: 13, whiteSpace: 'nowrap',
          border: '1px solid',
          borderColor: active ? alpha(theme.palette.primary.main, 0.5) : theme.palette.divider,
          bgcolor: active ? alpha(theme.palette.primary.main, 0.08) : theme.palette.background.paper,
          color: active ? theme.palette.primary.main : theme.palette.text.primary,
          fontWeight: active ? 600 : 500,
          transition: 'border-color .15s, background-color .15s',
          '&:hover': { borderColor: active ? theme.palette.primary.main : theme.palette.text.secondary },
        })}
      >
        {active ? (
          <>
            <Box component="span" sx={{ fontWeight: 500, opacity: 0.75 }}>{label}:</Box>
            {valueLabel}
            <Box
              component="span"
              role="button"
              aria-label={`${label} ×`}
              onClick={(e) => { e.stopPropagation(); onChange(''); }}
              sx={{ display: 'inline-flex', ml: 0.25, p: 0.25, borderRadius: '50%', '&:hover': { bgcolor: 'action.hover' } }}
            >
              <Close sx={{ fontSize: 16 }} />
            </Box>
          </>
        ) : (
          <>
            {label}
            <KeyboardArrowDown sx={{ fontSize: 17, color: 'text.secondary' }} />
          </>
        )}
      </Box>
      <Menu
        anchorEl={anchor}
        open={Boolean(anchor)}
        onClose={() => setAnchor(null)}
        PaperProps={{ sx: { maxHeight: 380, minWidth: 220, mt: 0.75, borderRadius: 2 } }}
        MenuListProps={{ dense: true, role: 'listbox' }}
      >
        <MenuItem selected={!active} onClick={() => pick('')}>
          <Box sx={{ flex: 1 }}>{allLabel}</Box>
          {!active && <Check sx={{ fontSize: 16, color: 'primary.main' }} />}
        </MenuItem>
        {(groups || [{ id: null }]).flatMap((group) => {
          const inGroup = group.id ? options.filter((o) => o.group === group.id) : options;
          if (!inGroup.length) return [];
          return [
            group.id && (
              <ListSubheader key={`group-${group.id}`} disableSticky sx={{ lineHeight: '28px', fontSize: 12, fontWeight: 700, color: 'text.secondary', bgcolor: 'transparent' }}>
                {group.label}
              </ListSubheader>
            ),
            ...inGroup.map((o) => (
              <MenuItem key={o.value} selected={o.value === value} onClick={() => pick(o.value)}>
                <Box sx={{ flex: 1, pr: 2 }}>{o.label}</Box>
                {o.value === value
                  ? <Check sx={{ fontSize: 16, color: 'primary.main' }} />
                  : <Typography component="span" variant="caption" color="text.disabled">{o.n}</Typography>}
              </MenuItem>
            )),
          ].filter(Boolean);
        })}
      </Menu>
    </>
  );
}

/** The template a `?preview=<id>` link points at; nothing for an id the library does not list. */
export function linkedPreview(templates, id) {
  return (id && (templates || []).find((tpl) => tpl.id === id)) || null;
}

/** How many rows must be on screen for the row at `index` to be one of them: whole pages; 0 when there is no such row. */
export function limitToShow(index) {
  return index < 0 ? 0 : Math.ceil((index + 1) / PAGE_SIZE) * PAGE_SIZE;
}

/**
 * The address that shows a linked template in the list: its preview and, for
 * a demo, the Demo tab (the other tabs leave demos out). Any other filter is
 * dropped, because it could hide the row.
 */
export function addressShowing(template) {
  const next = new URLSearchParams();
  next.set('preview', template.id);
  const source = templateSource(template);
  if (source !== DEFAULT_SOURCE) next.set('source', SOURCES.includes(source) ? source : 'all');
  return next;
}

const scrollToRow = (id) => {
  const row = document.getElementById(`template-row-${id}`);
  if (row && row.scrollIntoView) row.scrollIntoView({ block: 'center' });
};

/**
 * /templates — opens on the paper-replication tab; newest first (the two latest years
 * rotate daily in the default view, see src/lib/fairOrder.js): one search box, a
 * row of source buttons and a few dropdowns (see src/lib/templateFacets.js).
 * The homepage shows only the newest few.
 */
export default function TemplatesPage() {
  const navigate = useNavigate();
  const { isAuthenticated, loading: authLoading } = useAuth();
  const signedIn = !authLoading && isAuthenticated;
  const { t, language } = useRegion();
  const zh = String(language || '').startsWith('zh');
  const { templates, loading } = useTemplateLibrary();
  const [params, setParams] = useSearchParams();
  const filters = Object.fromEntries(['source', 'q', ...FILTER_DIMENSIONS].map((k) => [
    k, FILTER_DIMENSIONS.includes(k) ? currentFilterValue(k, params.get(k)) : (params.get(k) || ''),
  ]));
  if (OLD_SOURCES[filters.source]) filters.source = OLD_SOURCES[filters.source];
  if (!SOURCES.includes(filters.source)) filters.source = DEFAULT_SOURCE;

  // The row to point out: the template a link opened, or the one last previewed
  // from the list. It stays marked after the preview closes, until a filter changes.
  const previewId = params.get('preview') || '';
  const [focusId, setFocusId] = useState(previewId);
  useEffect(() => { if (previewId) setFocusId(previewId); }, [previewId]);

  const update = (key, value) => {
    setFocusId('');
    const next = new URLSearchParams(params);
    if (key === 'source') {
      if (value === DEFAULT_SOURCE) next.delete(key); else next.set(key, value || 'all');
    } else if (!value) next.delete(key); else next.set(key, value);
    setParams(next, { replace: true });
  };

  // The search text lives in the URL, but the router applies URL changes with
  // a delay; an input bound straight to the URL loses characters typed in
  // between. So the box keeps its own text, and follows the URL only when the
  // change came from somewhere else (Clear filters, a link).
  const [query, setQuery] = useState(filters.q);
  const searchRef = useRef(null);
  useEffect(() => {
    if (document.activeElement !== searchRef.current) setQuery(filters.q);
  }, [filters.q]);

  const sourceLabel = (key) => (key === 'all' ? (t.tplAll || 'All') : facetLabel('source', key, zh));
  const countFor = (source) => filterTemplates(templates, { ...filters, source, q: filters.q }).length;
  // Default view (paper-replication tab, no search, no dropdown): the two latest years are
  // shuffled once a day so no template keeps the top spot (src/lib/fairOrder.js).
  // A search, a tab or a dropdown shows plain newest first.
  const defaultView = filters.source === DEFAULT_SOURCE && !filters.q && !FILTER_DIMENSIONS.some((k) => filters[k]);
  // The day is fixed when the page opens, so the list never reshuffles under the reader.
  const [openedAt] = useState(() => new Date());
  const filteredList = filterTemplates(templates, filters);
  const shown = defaultView ? fairDefaultOrder(filteredList, { now: openedAt }) : filteredList;
  // Dropdown options: values used by templates of the chosen source, most used first.
  const inSource = filterTemplates(templates, { source: filters.source });
  // Long lists render in pages of PAGE_SIZE; a new filter starts from the top again.
  const [limit, setLimit] = useState(PAGE_SIZE);
  const filterKey = JSON.stringify(filters);
  useEffect(() => { setLimit(PAGE_SIZE); }, [filterKey]);
  const anyDropdown = FILTER_DIMENSIONS.some((k) => filters[k]);

  // A link can open one template's preview directly: /templates?preview=<template id>.
  // The list behind the preview moves to that template's row, so closing the
  // preview leaves the reader at the template they came for.
  const linked = linkedPreview(templates, previewId);
  const focusIndex = focusId ? shown.findIndex((tpl) => tpl.id === focusId) : -1;
  const shownLimit = Math.max(limit, limitToShow(focusIndex));
  const linkedId = linked ? linked.id : '';
  const linkedInList = Boolean(linked) && focusId === linkedId && focusIndex >= 0;
  useEffect(() => {
    if (!linked || focusId !== linked.id) return;
    if (focusIndex >= 0) { scrollToRow(linked.id); return; }
    // The filters in the address hide this template: show it without them.
    const next = addressShowing(linked);
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the linked template or its place in the list changes
  }, [linkedId, linkedInList, focusId]);
  const closeLinked = () => {
    const next = new URLSearchParams(params);
    next.delete('preview');
    setParams(next, { replace: true });
    if (linkedId) setTimeout(() => scrollToRow(linkedId), 0);
  };

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default', display: 'flex', flexDirection: 'column' }}>
      <PublicHeader />

      <Container maxWidth="lg" sx={{ py: { xs: 4, md: 6 }, flex: 1 }} data-testid="templates-page">
        <Stack spacing={2} alignItems="flex-start" sx={{ mb: 3 }}>
          <Box>
            <Typography variant="h4" component="h1" fontWeight={700} sx={{ mb: 0.5 }}>
              {t.landTemplatesTitle}
            </Typography>
            <Typography variant="body1" color="text.secondary">
              {t.landTemplatesSubtitle}
            </Typography>
          </Box>
          <Box sx={{ ...LIBRARY_ACTIONS_SX, mb: 0 }} data-testid="templates-actions">
            <Button variant="outlined" size="small" startIcon={<Article />} onClick={() => navigate('/add-template')} sx={libraryActionSx(t.landRequestTemplate)}>
              {t.landRequestTemplate}
            </Button>
            <DownloadListButton
              zh={zh}
              count={templates.length}
              disabled={loading || templates.length === 0}
              data-testid="templates-download-list"
              onDownload={() => downloadCsv(templatesListCsv(templates, { zh, origin: window.location.origin }), 'sp-survey-templates')}
            />
            <Button variant="outlined" size="small" color="secondary" startIcon={<DesignServices />} onClick={() => navigate('/request-survey-design')} sx={libraryActionSx(t.landRequestDesign)}>
              {t.landRequestDesign}
            </Button>
            <HomeCiteButton
              language={language}
              size="small"
              label={zh ? '引用本库' : 'Cite the library'}
              data-testid="templates-cite"
            />
          </Box>
        </Stack>

        <TextField
          fullWidth
          placeholder={t.landSearchTemplates}
          value={query}
          onChange={(e) => { setQuery(e.target.value); update('q', e.target.value); }}
          inputRef={searchRef}
          InputProps={{ startAdornment: <InputAdornment position="start"><Search /></InputAdornment> }}
          inputProps={{ 'aria-label': t.landSearchTemplates }}
          sx={{ mb: 2, maxWidth: 720 }}
          size="small"
        />

        <Box
          role="tablist"
          aria-label={t.tplTypeFilter || 'Template type'}
          sx={{ display: 'flex', gap: { xs: 2, sm: 3 }, borderBottom: '1px solid', borderColor: 'divider', mb: 2, overflowX: 'auto' }}
        >
          {SOURCES.map((key) => {
            const active = filters.source === key;
            return (
              <Box
                key={key}
                component="button"
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => update('source', key)}
                sx={{
                  border: 0, bgcolor: 'transparent', cursor: 'pointer', font: 'inherit', px: 0, pb: 1.25, pt: 0.5,
                  mb: '-1px', whiteSpace: 'nowrap', display: 'flex', alignItems: 'baseline', gap: 0.75,
                  borderBottom: '2px solid', borderColor: active ? 'primary.main' : 'transparent',
                  color: active ? 'text.primary' : 'text.secondary', fontWeight: active ? 700 : 500, fontSize: 15,
                  '&:hover': { color: 'text.primary' },
                }}
              >
                {sourceLabel(key)}
                {!loading && (
                  <Box component="span" sx={{ fontSize: 12, fontWeight: 600, color: active ? 'primary.main' : 'text.disabled' }}>
                    {countFor(key)}
                  </Box>
                )}
              </Box>
            );
          })}
          {!loading && (
            <Typography variant="body2" color="text.secondary" sx={{ ml: 'auto', alignSelf: 'center', pb: 0.75, whiteSpace: 'nowrap', display: { xs: 'none', md: 'block' } }}>
              {tf(t.tplCount || '{n} templates', { n: shown.length })}
            </Typography>
          )}
        </Box>

        <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 2.5 }}>
          {FILTER_DIMENSIONS.map((key) => {
            const options = facetCounts(inSource, key);
            if (!options.length && !filters[key]) return null;
            return (
              <FilterPill
                key={key}
                label={dimensionLabel(key, zh)}
                value={filters[key]}
                valueLabel={filters[key] ? facetLabel(key, filters[key], zh) : ''}
                options={options.map(([value, n]) => ({
                  value, n, label: facetLabel(key, value, zh), group: key === 'concept' ? conceptGroup(value) : null,
                }))}
                groups={key === 'concept' ? CONCEPT_GROUPS.map((g) => ({ id: g.id, label: zh ? g.zh : g.en })) : null}
                allLabel={t.tplAll || 'All'}
                onChange={(v) => update(key, v)}
              />
            );
          })}
          {anyDropdown && (
            <Button size="small" sx={{ borderRadius: 999, color: 'text.secondary' }} onClick={() => {
              const next = new URLSearchParams(params);
              FILTER_DIMENSIONS.forEach((k) => next.delete(k));
              setFocusId('');
              setParams(next, { replace: true });
            }}>
              {t.tplClearFilters || 'Clear filters'}
            </Button>
          )}
          {!loading && (
            <Typography variant="body2" color="text.secondary" sx={{ ml: 'auto', display: { xs: 'block', md: 'none' } }}>
              {tf(t.tplCount || '{n} templates', { n: shown.length })}
            </Typography>
          )}
        </Stack>

        {loading ? (
          <Box sx={{ textAlign: 'center', py: 8 }}><CircularProgress /></Box>
        ) : shown.length === 0 ? (
          <Box sx={{ textAlign: 'center', py: 8 }}>
            <Typography color="text.secondary">
              {filters.q ? tf(t.landNoTemplates, { q: filters.q }) : (t.tplNoneOfType || 'No templates of this type yet.')}
            </Typography>
          </Box>
        ) : (
          <Box sx={{ borderTop: '1px solid', borderColor: 'divider' }}>
            {shown.slice(0, shownLimit).map((tpl) => (
              <TemplateRow
                key={tpl.id}
                template={tpl}
                onUse={() => navigate(templateUsePath(signedIn, tpl.id))}
                onFacet={update}
                activeConcept={filters.concept}
                highlighted={tpl.id === focusId}
                onPreview={() => setFocusId(tpl.id)}
              />
            ))}
            {shown.length > shownLimit && (
              <Box sx={{ textAlign: 'center', pt: 3 }}>
                <Button variant="outlined" onClick={() => setLimit(shownLimit + PAGE_SIZE)}>
                  {tf(t.tplShowMore || 'Show more ({n} left)', { n: shown.length - shownLimit })}
                </Button>
              </Box>
            )}
          </Box>
        )}
      </Container>

      {linked && (
        <TemplatePreviewDialog template={linked} templateId={linked.id} templateName={templateDisplayName(linked)} open onClose={closeLinked} />
      )}

      <PublicFooter />
    </Box>
  );
}
