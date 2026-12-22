import React, { lazy, Suspense, useState, useEffect } from 'react';
import { isStale, loadPageData, peekPageData } from '../../lib/pageDataCache';
import {
  Box, Typography, Button, Card, CardContent, Chip, CircularProgress,
  Stack, Dialog, DialogTitle, DialogContent, DialogActions, Skeleton, IconButton, Tooltip, useMediaQuery,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import {
  Article, Dataset, Preview, MenuBook, EditNote, Download, Close, OpenInNew,
} from '@mui/icons-material';
import ShareLinkButton from '../library/ShareLinkButton';
import { templateTryPath, templateTryUrl } from '../../lib/libraryLinks';
import TemplateChangeRequestDialog from './TemplateChangeRequestDialog';
import TemplateDownloadDialog from './TemplateDownloadDialog';
import { recordLibraryEvent, recordPaperEvent } from '../../lib/libraryUsage';
import { facetLabel, parseFacets, templateAuthorName, templateSource } from '../../lib/templateFacets';
import { supabase } from '../../lib/supabase';
import { stripOwnResponseSupabase } from '../../lib/ownResponseSupabase';
import { projectTemplates } from '../../lib/projectTemplates';
import { useRegion } from '../../contexts/RegionContext';
import { tf } from '../../contexts/adminI18n';
import { filterMediaByType } from '../../lib/mediaUtils';
import {
  collectImageUrls, COVER_PROBE_COLUMNS, coverCandidatesForTemplate, coverProbeEntries, DEFAULT_TEMPLATE_COVER, hashString,
  loadCoverIndex, useCoverCandidate,
} from '../../lib/templateCover';
import { listPreviewMedia } from '../../lib/previewMediaLibrary';
import { paperTemplateDoc } from '../../pages/paperTemplateDocs';
import SchemePageCover from '../SchemePageCover';
import PaperCiteButton from '../library/PaperCiteButton';
import { fadeInOnLoad } from '../../lib/motion';

/*
 * The public template library: loading, ordering and the cards. Used by the
 * homepage (a few newest ones) and by /templates (all of them).
 */

// SurveyJS is heavy and only needed when a template preview is opened.
const SurveyPreview = lazy(() => import('../admin/SurveyPreview'));
const CLAMP = (lines) => ({
  display: '-webkit-box',
  WebkitLineClamp: lines,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
});

export function normalizeCategory(raw) {
  const c = raw?.toLowerCase() || '';
  if (c.includes('ai')) return 'ai';
  if (c.includes('urban')) return 'urban';
  return 'academic';
}

/**
 * Templates built with SP-Scheme (an LLM-designed participant page uploaded as
 * the whole survey). Recognised by an "SP-Scheme" tag, or by name or id, so the
 * name itself need not say SP-Scheme; no column or SQL needed.
 */
const SP_SCHEME_RE = /sp[\s_-]?scheme/i;
export function isSpSchemeTemplate(tpl) {
  if (Array.isArray(tpl?.tags) && tpl.tags.some((tag) => typeof tag === 'string' && SP_SCHEME_RE.test(tag))) return true;
  return SP_SCHEME_RE.test(`${tpl?.name || ''} ${tpl?.id || ''}`);
}

/**
 * Newest first: paper year, then when it went online. (The admin pin only
 * orders the editor's template list, not the public library.)
 */
export function sortNewestFirst(list) {
  return [...list].sort((a, b) =>
    ((Number(b.year) || 0) - (Number(a.year) || 0))
    || String(b.created_at || '').localeCompare(String(a.created_at || '')));
}

/** The one public name: the paper's full title when the template has one. */
export function templateDisplayName(tpl) {
  return tpl?.paper?.title || tpl?.name || '';
}

/** Free-text match on name, author, description and id. */
export function matchesTemplateSearch(tpl, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  return [tpl.name, tpl.author, tpl.description, tpl.id, tpl.year && String(tpl.year),
    tpl.paper?.title, tpl.paper?.venue, ...(tpl.paper?.authors || [])]
    .some((v) => v?.toLowerCase().includes(q));
}

function getStaticTemplates() {
  return projectTemplates.map((tpl) => ({
    id: tpl.id,
    name: tpl.name,
    description: tpl.description,
    author: templateAuthorName(tpl.author),
    year: tpl.year,
    category: normalizeCategory(tpl.category),
    paper_url: null,
    dataset: null,
  }));
}

/** Family name from "Ito K.", "Ito, Koichi" or "Koichi Ito". */
function familyName(raw) {
  const name = String(raw || '').trim();
  if (!name) return '';
  if (name.includes(',')) return name.split(',')[0].trim();
  const parts = name.split(/\s+/);
  if (parts.length === 1) return parts[0];
  const isInitials = (w) => /^(?:[A-Z]\.?-?)+$/.test(w);
  if (isInitials(parts[parts.length - 1])) {
    const family = parts.filter((w) => !isInitials(w));
    return family.join(' ') || parts[0];
  }
  return parts[parts.length - 1];
}

/** One-line author list: "Kang, Zhang & Ratti" or "Kang et al." for more than three. */
export function shortAuthors(authors) {
  const names = (authors || []).map(familyName).filter(Boolean);
  if (names.length === 0) return '';
  if (names.length > 3) return `${names[0]} et al.`;
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}

/**
 * The published paper behind each template, from the paper library
 * (approved papers linked by template_id). Missing papers just mean the row
 * falls back to the template's own name.
 */
async function loadTemplatePapers() {
  if (!supabase) return {};
  try {
    const { data, error } = await supabase
      .from('research_papers')
      .select('id, template_id, title, venue, year, doi, paper_url, authors')
      .eq('status', 'approved')
      .not('template_id', 'is', null);
    if (error) return {};
    const byTemplate = {};
    for (const row of data || []) {
      if (row.template_id && !byTemplate[row.template_id]) byTemplate[row.template_id] = row;
    }
    return byTemplate;
  } catch {
    return {};
  }
}

/**
 * The library entries needed to pick each template's cover, by template id.
 * Reads only the first few entries of each library (a whole library can be
 * hundreds of entries, megabytes over all templates). A library whose first
 * entries hold no image (audio first, say) is then read in full, so the cover
 * is still its first image.
 */
async function loadCoverLibraries() {
  const libraryById = {};
  const probe = await supabase
    .from('templates')
    .select(`id, ${COVER_PROBE_COLUMNS}`)
    .eq('is_approved', true)
    .is('thumbnail_url', null);
  if (probe.error) {
    console.warn('Template covers: light query failed, reading whole libraries', probe.error);
    const full = await supabase
      .from('templates')
      .select('id, preloaded_images')
      .eq('is_approved', true)
      .is('thumbnail_url', null);
    for (const row of full.data || []) libraryById[row.id] = row.preloaded_images || [];
    return libraryById;
  }
  const unresolved = [];
  for (const row of probe.data || []) {
    const entries = coverProbeEntries(row);
    libraryById[row.id] = entries;
    if (entries.length && !collectImageUrls(entries).length) unresolved.push(row.id);
  }
  if (unresolved.length) {
    const full = await supabase.from('templates').select('id, preloaded_images').in('id', unresolved);
    for (const row of full.data || []) libraryById[row.id] = row.preloaded_images || [];
  }
  return libraryById;
}

// The built-in list shown when the database cannot be read is never kept.
function markOffline(list) {
  Object.defineProperty(list, 'offline', { value: true });
  return list;
}

async function loadTemplates() {
  const papersPromise = loadTemplatePapers();
  const previewPoolPromise = listPreviewMedia().catch(() => []);
  const coverIndexPromise = loadCoverIndex();
  try {
    if (supabase) {
      const librariesPromise = loadCoverLibraries().catch(() => ({}));
      const { data, error } = await supabase
        .from('templates')
        .select('id, name, description, author, year, category, paper_url, dataset, thumbnail_url, show_on_landing, created_at, tags')
        .eq('is_approved', true)
        .order('year', { ascending: false });
      if (!error && data?.length > 0) {
        const [libraryById, previewPool, coverIndex, papers] = await Promise.all([librariesPromise, previewPoolPromise, coverIndexPromise, papersPromise]);
        const previewUrls = filterMediaByType(previewPool, 'image')
          .map((img) => img.url)
          .filter(Boolean);
        const normalized = await Promise.all(data.map(async (tpl) => {
          const withLibrary = { ...tpl, preloaded_images: libraryById[tpl.id] || [] };
          // A few fallbacks are plenty (the list is also kept in the browser).
          const coverCandidates = (await coverCandidatesForTemplate(withLibrary, previewUrls, coverIndex, { ownFirst: true })).slice(0, 4);
          return {
            id: tpl.id,
            name: tpl.name,
            description: tpl.description,
            author: templateAuthorName(tpl.author),
            year: tpl.year,
            category: normalizeCategory(tpl.category),
            paper_url: tpl.paper_url,
            dataset: tpl.dataset,
            thumbnail_url: coverCandidates[0],
            coverCandidates,
            // The cover an admin set, as opposed to one picked from the library.
            own_thumbnail: tpl.thumbnail_url || null,
            show_on_landing: tpl.show_on_landing,
            created_at: tpl.created_at || null,
            paper: papers[tpl.id] || null,
            tags: Array.isArray(tpl.tags) ? tpl.tags : [],
            rawCategory: tpl.category || '',
          };
        }));
        return sortNewestFirst(normalized);
      }
    }
    const [previewPool, coverIndex] = await Promise.all([previewPoolPromise, coverIndexPromise]);
    const previewUrls = filterMediaByType(previewPool, 'image').map((img) => img.url).filter(Boolean);
    return markOffline(sortNewestFirst(await Promise.all(getStaticTemplates().map(async (tpl) => {
      const coverCandidates = await coverCandidatesForTemplate(tpl, previewUrls, coverIndex);
      return { ...tpl, thumbnail_url: coverCandidates[0], coverCandidates };
    }))));
  } catch {
    const coverIndex = await loadCoverIndex().catch(() => ({}));
    return markOffline(sortNewestFirst(await Promise.all(getStaticTemplates().map(async (tpl) => {
      const coverCandidates = await coverCandidatesForTemplate(tpl, [], coverIndex);
      return { ...tpl, thumbnail_url: coverCandidates[0], coverCandidates };
    }))));
  }
}

/** All approved templates, newest first. */
// Kept between pages (and, for a returning visitor, between visits): the list
// shows at once and is refreshed in the background when older than a minute.
const TEMPLATE_LIST_CACHE = 'templates-v1';
const TEMPLATE_LIST_FRESH_MS = 60 * 1000;

export function useTemplateLibrary() {
  const [templates, setTemplates] = useState(() => peekPageData(TEMPLATE_LIST_CACHE, { persist: true })?.value || []);
  const [loading, setLoading] = useState(() => !peekPageData(TEMPLATE_LIST_CACHE, { persist: true }));
  useEffect(() => {
    let cancelled = false;
    const held = peekPageData(TEMPLATE_LIST_CACHE, { persist: true });
    if (held && !isStale(held, TEMPLATE_LIST_FRESH_MS)) return undefined;
    loadPageData(TEMPLATE_LIST_CACHE, loadTemplates, { persist: true, keep: (list) => list?.length > 0 && !list.offline })
      .then((list) => { if (!cancelled && list?.length) setTemplates(list); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);
  return { templates, loading };
}

/**
 * One template's survey and its images, loaded while `active` (the preview dialog
 * and the try page /templates/<id> share it). Also reports the template's name.
 */
export function useTemplateSurvey(templateId, active = true) {
  const [config, setConfig] = useState(null);
  const [preloadedImages, setPreloadedImages] = useState([]);
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!active || !templateId) return undefined;
    let cancelled = false;
    recordLibraryEvent('template', templateId, 'preview');
    setConfig(null);
    setPreloadedImages([]);
    setError('');
    setLoading(true);

    const fetchConfig = async () => {
      try {
        if (supabase) {
          const { data, error: err } = await supabase
            .from('templates')
            .select('name, survey_config, preloaded_images')
            .eq('id', templateId)
            .single();
          if (cancelled) return;
          if (!err && data?.survey_config) {
            setName(data.name || '');
            setConfig(stripOwnResponseSupabase(data.survey_config));
            setPreloadedImages(Array.isArray(data.preloaded_images) ? data.preloaded_images : []);
            return;
          }
        }
        const res = await fetch(`/project_templates/${encodeURIComponent(templateId)}.json`);
        if (cancelled) return;
        if (res.ok) {
          const tpl = await res.json();
          if (cancelled) return;
          setName(tpl.name || '');
          setConfig(stripOwnResponseSupabase(tpl.config || tpl.survey_config || null));
          setPreloadedImages(Array.isArray(tpl.preloadedImages) ? tpl.preloadedImages : []);
        } else {
          setError('Preview not available for this template.');
        }
      } catch {
        if (!cancelled) setError('Failed to load preview.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchConfig();
    return () => { cancelled = true; };
  }, [active, templateId]);

  return { config, preloadedImages, name, loading, error };
}

/** What the share picture of a template says (src/lib/sharePoster.js). */
export function templatePoster(zh, { byline = '', imageUrl = '' } = {}) {
  return {
    byline,
    imageUrl,
    badge: zh ? 'SP-Survey 模板 · 扫码试做，回答不会被记录' : 'SP-Survey template · try it, answers are not recorded',
    scanLabel: zh ? '扫码试做' : 'Scan to try it',
  };
}

/**
 * The template's try link: open it full page (as a participant, nothing recorded) or share it.
 */
function TryLinkButtons({ templateId, title, zh, compact = false, byline = '', imageUrl = '' }) {
  const label = zh ? '全屏试做' : 'Try full page';
  const tip = zh ? '像参与者一样从头做一遍，回答不会被记录' : 'Do it from the start as a participant; answers are not recorded';
  return (
    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ flexShrink: 0 }}>
      <Tooltip title={tip}>
        {compact ? (
          <IconButton size="small" href={templateTryPath(templateId)} target="_blank" rel="noopener" aria-label={label} data-testid="template-try-open">
            <OpenInNew fontSize="small" />
          </IconButton>
        ) : (
          <Button size="small" variant="outlined" startIcon={<OpenInNew fontSize="small" />} href={templateTryPath(templateId)} target="_blank" rel="noopener" data-testid="template-try-open">
            {label}
          </Button>
        )}
      </Tooltip>
      <ShareLinkButton
        url={templateTryUrl(templateId)}
        title={title}
        what={zh ? '分享：复制试做链接，或生成发微信用的二维码图' : 'Share: copy the try link, or a QR picture for WeChat'}
        heading={zh ? '分享模板' : 'Share template'}
        poster={templatePoster(zh, { byline, imageUrl })}
        fileName={`template-${templateId}`}
        data-testid="template-share"
      />
    </Stack>
  );
}

/** Authors · year · journal of a library template (its paper when it has one). */
export function templateByline(template) {
  if (!template) return '';
  const paper = template.paper;
  const names = paper ? (shortAuthors(paper.authors) || template.author) : template.author;
  return [names, paper?.year || template.year, paper?.venue].filter(Boolean).join(' · ');
}

/** `template` (the library entry, optional) gives the share picture its authors, journal and cover. */
export function TemplatePreviewDialog({ templateId, templateName, open, onClose, template = null }) {
  const { t, language } = useRegion();
  const zh = String(language || '').startsWith('zh');
  const { config, preloadedImages, loading, error } = useTemplateSurvey(templateId, open);
  const shareByline = templateByline(template);
  const firstImage = (preloadedImages.find((img) => !img?.type || img.type === 'image') || {}).url || '';
  const shareImage = template?.thumbnail_url || (template?.coverCandidates || [])[0] || firstImage;

  // Phones: the preview takes the whole screen, with a one-line title and a close button.
  const phone = useMediaQuery('(max-width: 599.95px)');

  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth fullScreen={phone}
      PaperProps={{ sx: phone ? {} : { height: '90vh' } }}>
      {phone ? (
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 1, pl: 2, pr: 1, borderBottom: 1, borderColor: 'divider' }}>
          <Typography variant="subtitle1" fontWeight={700} noWrap sx={{ flex: 1, minWidth: 0 }}>
            {tf(t.landPreviewTitle, { name: templateName })}
          </Typography>
          <TryLinkButtons templateId={templateId} title={templateName} zh={zh} compact byline={shareByline} imageUrl={shareImage} />
          <IconButton onClick={onClose} aria-label={t.landClose} edge="end">
            <Close />
          </IconButton>
        </DialogTitle>
      ) : (
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            {tf(t.landPreviewTitle, { name: templateName })}
            <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>{t.landReadOnly}</Typography>
          </Box>
          <TryLinkButtons templateId={templateId} title={templateName} zh={zh} byline={shareByline} imageUrl={shareImage} />
        </DialogTitle>
      )}
      <DialogContent sx={{ p: 0, overflow: 'auto', display: 'flex', flexDirection: 'column' }}>
        {loading && (
          <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', flex: 1, py: 6 }}>
            <CircularProgress />
          </Box>
        )}
        {error && (
          <Box sx={{ p: 3 }}>
            <Typography color="text.secondary">{error}</Typography>
          </Box>
        )}
        {config && !loading && (
          <Suspense fallback={<Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress /></Box>}>
          <SurveyPreview
            config={config}
            currentProject={{
              id: `tpl-${templateId}`,
              name: templateName,
              preloadedImages,
            }}
            showMediaAssignment={false}
            hideSiteImportNotice={phone}
          />
          </Suspense>
        )}
      </DialogContent>
      {!phone && (
        <DialogActions>
          <Button onClick={onClose}>{t.landClose}</Button>
        </DialogActions>
      )}
    </Dialog>
  );
}

/**
 * A larger card for an SP-Scheme example: cover, what it is, preview and use.
 * The cover is the image an admin set for the template, otherwise the page
 * itself (drawn the same way on every load), never a random library picture.
 */
export function SchemeExampleCard({ template, onUse }) {
  const { t } = useRegion();
  const [previewOpen, setPreviewOpen] = useState(false);
  const title = String(template.name || '').replace(/^\s*sp[\s_-]?scheme\s*[:：·|-]?\s*/i, '') || template.name;
  const paper = template.paper;
  const paperHref = paper?.paper_url || (paper?.doi ? `https://doi.org/${paper.doi}` : template.paper_url);

  return (
    <>
      <Card data-testid={`sp-scheme-example-${template.id}`} sx={{
        borderRadius: 2,
        overflow: 'hidden',
        boxShadow: '0 2px 10px rgba(0,0,0,0.07)',
        display: 'flex',
        flexDirection: 'column',
      }}>
        <Box
          component="button"
          type="button"
          onClick={() => setPreviewOpen(true)}
          aria-label={`${t.landPreview}: ${title}`}
          sx={{ display: 'block', width: '100%', p: 0, border: 0, cursor: 'pointer', bgcolor: 'grey.100', borderBottom: '1px solid', borderColor: 'divider' }}
        >
          {template.own_thumbnail ? (
            <Box component="img" className="sp-img-fade" src={template.own_thumbnail} alt="" onLoad={fadeInOnLoad} sx={{ display: 'block', width: '100%', height: 190, objectFit: 'cover', objectPosition: 'top' }} />
          ) : (
            <SchemePageCover templateId={template.id} height={190} fallback={<Skeleton variant="rectangular" animation="wave" sx={{ width: '100%', height: '100%' }} />} />
          )}
        </Box>
        <CardContent sx={{ p: 2.5, flex: 1, display: 'flex', flexDirection: 'column' }}>
          <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 0.5, lineHeight: 1.35, ...CLAMP(2) }}>
            {title}
          </Typography>
          {paper ? (
            <Typography variant="caption" color="text.secondary" sx={{ mb: 1, ...CLAMP(2) }}>
              {[shortAuthors(paper.authors) || template.author, paper.year || template.year].filter(Boolean).join(' · ')}
              {paper.venue && (
                <>
                  {' · '}
                  <Box component="span" sx={{ fontStyle: 'italic' }}>{paper.venue}</Box>
                </>
              )}
            </Typography>
          ) : (template.author || template.year) && (
            <Typography variant="caption" color="text.secondary" sx={{ mb: 1 }}>
              {[template.author, template.year].filter(Boolean).join(' · ')}
            </Typography>
          )}
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2, flex: 1, ...CLAMP(3) }}>
            {template.description || ''}
          </Typography>
          <Stack direction="row" spacing={0.5} alignItems="center">
            {paperHref && (
              <Button size="small" startIcon={<Article />} href={paperHref} target="_blank" rel="noopener noreferrer" onClick={() => paper && recordPaperEvent(paper, 'open')} sx={{ fontSize: '0.75rem', minWidth: 0, px: 1 }}>
                {t.landPaper}
              </Button>
            )}
            {paper?.title && <PaperCiteButton paper={paper} />}
            <Button size="small" variant="outlined" startIcon={<Preview />} onClick={() => setPreviewOpen(true)} sx={{ '&&': { ml: 'auto' } }}>
              {t.landPreview}
            </Button>
            <Button size="small" variant="contained" onClick={onUse} sx={{ '&&': { ml: 1 } }}>
              {t.landUse}
            </Button>
          </Stack>
        </CardContent>
      </Card>

      <TemplatePreviewDialog
        template={template}
        templateId={template.id}
        templateName={title}
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
      />
    </>
  );
}

export function TemplateCard({ template, onUse }) {
  const { t } = useRegion();
  const [previewOpen, setPreviewOpen] = useState(false);
  const isAI = template.category === 'ai';
  const isUrban = template.category === 'urban';
  const chipColor = isAI ? 'primary' : isUrban ? 'warning' : 'success';
  const chipLabel = isAI ? t.landChipAi : isUrban ? t.landChipUrban : t.landChipAcademic;
  const { src: thumb, onError: onThumbError } = useCoverCandidate(template.coverCandidates || [template.thumbnail_url || DEFAULT_TEMPLATE_COVER]);
  const coverPos = `${hashString(template.id) % 80}% ${hashString(`${template.id}-y`) % 80}%`;

  return (
    <>
      <Card sx={{
        height: 258,
        borderRadius: 2,
        overflow: 'hidden',
        boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
        display: 'flex',
        flexDirection: 'column',
      }}>
        <Box
          sx={{
            height: 110,
            flexShrink: 0,
            bgcolor: 'grey.100',
            backgroundImage: `url(${thumb})`,
            backgroundSize: 'cover',
            backgroundPosition: coverPos,
            position: 'relative',
          }}
        >
          <Box
            component="img"
            src={thumb}
            alt=""
            onError={onThumbError}
            sx={{ display: 'none' }}
          />
          <Chip
            label={chipLabel}
            size="small"
            color={chipColor}
            variant="outlined"
            sx={{
              position: 'absolute',
              top: 10,
              left: 10,
              bgcolor: 'rgba(255,255,255,0.94)',
              fontWeight: 600,
              // Filled chips use contrast (white) text; white bg made that invisible.
              borderColor: `${chipColor}.main`,
              color: `${chipColor}.dark`,
            }}
          />
        </Box>
        <CardContent sx={{ p: 2, flex: 1, minHeight: 0, boxSizing: 'border-box', display: 'flex', flexDirection: 'column' }}>
          <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.35, flexShrink: 0, lineHeight: 1.35, ...CLAMP(2) }}>
            {templateDisplayName(template)}
          </Typography>

          <Typography variant="caption" color="text.secondary" sx={{ mb: 0.75, flexShrink: 0, ...CLAMP(1) }}>
            {[template.author, template.year].filter(Boolean).join(' · ') || '\u00A0'}
          </Typography>

          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.25, flex: 1, fontSize: '0.8rem', lineHeight: 1.4, ...CLAMP(1) }}>
            {template.description || ''}
          </Typography>

          <Box sx={{ display: 'flex', gap: 1, flexShrink: 0, flexWrap: 'wrap', alignItems: 'center' }}>
            {paperTemplateDoc(template.id) && (
              <Button size="small" href={`/docs/${template.id}`} sx={{ fontSize: '0.75rem', minWidth: 0, px: 1 }}>
                {t.navDocs}
              </Button>
            )}
            {template.paper_url && (
              <Button size="small" startIcon={<Article />} href={template.paper_url} target="_blank" sx={{ fontSize: '0.75rem', minWidth: 0, px: 1 }}>
                {t.landPaper}
              </Button>
            )}
            {template.paper?.title && <PaperCiteButton paper={template.paper} sx={{ ml: -0.5 }} />}
            {template.dataset && (
              <Button size="small" startIcon={<Dataset />} href={`https://huggingface.co/datasets/${template.dataset}`} target="_blank" sx={{ fontSize: '0.75rem', minWidth: 0, px: 1 }}>
                {t.landDataset}
              </Button>
            )}
            <Button size="small" variant="outlined" startIcon={<Preview />} onClick={() => setPreviewOpen(true)} sx={{ ml: 'auto', fontSize: '0.75rem', whiteSpace: 'nowrap' }}>
              {t.landPreview}
            </Button>
            <Button size="small" variant="contained" onClick={onUse} sx={{ fontSize: '0.75rem' }}>
              {t.landUse}
            </Button>
          </Box>
        </CardContent>
      </Card>

      <TemplatePreviewDialog
        template={template}
        templateId={template.id}
        templateName={templateDisplayName(template)}
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
      />
    </>
  );
}

/**
 * One compact line per template for /templates, so hundreds stay scannable:
 * the paper's full title, then authors · year · journal · type, with small
 * icon actions and "Use" on the right.
 */
export function TemplateRow({ template, onUse, onFacet, activeConcept, highlighted = false, onPreview }) {
  const { t, language } = useRegion();
  const zh = String(language || '').startsWith('zh');
  const [previewOpen, setPreviewOpenState] = useState(false);
  // Opening a preview also tells the list, which keeps this row marked afterwards.
  const setPreviewOpen = (open) => { if (open && onPreview) onPreview(); setPreviewOpenState(open); };
  const [requestOpen, setRequestOpen] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const source = templateSource(template);
  const typeColor = source === 'demo' ? 'secondary.main' : 'success.dark';
  const typeLabel = facetLabel('source', source, zh);
  const facets = parseFacets(template.tags);
  // Shown under the title, each one a filter link: how it asks, what it shows, what it measures.
  const facetBits = [
    ...(facets.task || []).map((v) => ['task', v]),
    ...(facets.modality || []).map((v) => ['modality', v]),
    // The concept being filtered on comes first, so the row shows why it matched.
    ...(facets.concept || [])
      .slice().sort((a, b) => (b === activeConcept) - (a === activeConcept))
      .slice(0, 4).map((v) => ['concept', v]),
    ...(facets.city || facets.country || []).slice(0, 2).map((v) => [facets.city ? 'city' : 'country', v]),
  ];
  const { src: thumb, onError: onThumbError } = useCoverCandidate(template.coverCandidates || [template.thumbnail_url || DEFAULT_TEMPLATE_COVER]);
  const paper = template.paper;
  const title = templateDisplayName(template);
  const byline = paper
    ? [shortAuthors(paper.authors) || template.author, paper.year || template.year].filter(Boolean).join(' · ')
    : [template.author, template.year].filter(Boolean).join(' · ');
  const paperHref = paper?.paper_url || (paper?.doi ? `https://doi.org/${paper.doi}` : template.paper_url);
  const iconSx = { color: 'text.secondary', '&:hover': { color: 'primary.main' } };

  return (
    <>
      <Box
        id={`template-row-${template.id}`}
        data-testid={`template-row-${template.id}`}
        aria-current={highlighted ? 'true' : undefined}
        sx={(theme) => ({
          display: 'flex',
          flexDirection: { xs: 'column', sm: 'row' },
          alignItems: { xs: 'stretch', sm: 'center' },
          gap: { xs: 0.5, sm: 2 },
          py: 1.25,
          px: { xs: 0, sm: 1 },
          borderBottom: '1px solid',
          borderColor: 'divider',
          '&:hover': { bgcolor: 'action.hover' },
          // The template a link opened, or the one last previewed: tinted, with a bar on the left.
          ...(highlighted && {
            bgcolor: alpha(theme.palette.primary.main, 0.08),
            boxShadow: `inset 3px 0 0 ${theme.palette.primary.main}`,
            pl: { xs: 1, sm: 1.5 },
            '&:hover': { bgcolor: alpha(theme.palette.primary.main, 0.12) },
          }),
        })}
      >
        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', gap: 1.5, alignItems: 'flex-start' }}>
        <Box
          component="button"
          type="button"
          onClick={() => setPreviewOpen(true)}
          aria-label={`${t.landPreview}: ${title}`}
          sx={{ flexShrink: 0, width: 56, height: 40, mt: 0.25, p: 0, border: 0, borderRadius: 0.75, overflow: 'hidden', cursor: 'pointer', bgcolor: 'grey.100' }}
        >
          <Box component="img" className="sp-img-fade" src={thumb} alt="" onError={onThumbError} onLoad={fadeInOnLoad} loading="lazy" sx={{ display: 'block', width: '100%', height: '100%', objectFit: 'cover' }} />
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography
            component="h2"
            title={title}
            onClick={() => setPreviewOpen(true)}
            sx={{ fontWeight: 600, fontSize: '0.95rem', lineHeight: 1.35, cursor: 'pointer', ...CLAMP(2), '&:hover': { color: 'primary.main' } }}
          >
            {title}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ fontSize: '0.8rem', mt: 0.25, ...CLAMP(1) }}>
            {byline}
            {paper?.venue && (
              <>
                {byline ? ' · ' : ''}
                <Box component="span" sx={{ fontStyle: 'italic' }}>{paper.venue}</Box>
              </>
            )}
            {(byline || paper?.venue) ? ' · ' : ''}
            <Box component="span" sx={{ color: typeColor, fontWeight: 600 }}>{typeLabel}</Box>
          </Typography>
          {facetBits.length > 0 && (
            <Box sx={{ mt: 0.25, fontSize: '0.75rem', color: 'text.secondary', ...CLAMP(1) }}>
              {facetBits.map(([key, value], i) => (
                <React.Fragment key={`${key}:${value}`}>
                  {i > 0 && ' · '}
                  <Box
                    component={onFacet && key !== 'city' ? 'button' : 'span'}
                    type={onFacet && key !== 'city' ? 'button' : undefined}
                    onClick={onFacet && key !== 'city' ? () => onFacet(key, value) : undefined}
                    sx={{ p: 0, border: 0, bgcolor: 'transparent', font: 'inherit', color: 'inherit', cursor: onFacet && key !== 'city' ? 'pointer' : 'default', '&:hover': onFacet && key !== 'city' ? { color: 'primary.main', textDecoration: 'underline' } : undefined }}
                  >
                    {facetLabel(key, value, zh)}
                  </Box>
                </React.Fragment>
              ))}
            </Box>
          )}
        </Box>
        </Box>
        <Stack direction="row" spacing={0.25} alignItems="center" sx={{ flexShrink: 0, justifyContent: { xs: 'flex-end', sm: 'flex-start' } }}>
          {paperTemplateDoc(template.id) && (
            <Tooltip title={t.navDocs}>
              <IconButton size="small" href={`/docs/${template.id}`} aria-label={t.navDocs} sx={iconSx}><MenuBook fontSize="small" /></IconButton>
            </Tooltip>
          )}
          {paperHref && (
            <Tooltip title={t.landPaper}>
              <IconButton size="small" href={paperHref} target="_blank" rel="noopener noreferrer" onClick={() => recordPaperEvent(paper, 'open')} aria-label={t.landPaper} sx={iconSx}><Article fontSize="small" /></IconButton>
            </Tooltip>
          )}
          {paper?.title && <PaperCiteButton paper={paper} />}
          {template.dataset && (
            <Tooltip title={t.landDataset}>
              <IconButton size="small" href={`https://huggingface.co/datasets/${template.dataset}`} target="_blank" rel="noopener noreferrer" aria-label={t.landDataset} sx={iconSx}><Dataset fontSize="small" /></IconButton>
            </Tooltip>
          )}
          <ShareLinkButton
            url={templateTryUrl(template.id)}
            title={title}
            what={zh ? '分享：复制试做链接，或生成发微信用的二维码图' : 'Share: copy the try link, or a QR picture for WeChat'}
            heading={zh ? '分享模板' : 'Share template'}
            poster={templatePoster(zh, { byline: templateByline(template), imageUrl: thumb })}
            fileName={`template-${template.id}`}
            sx={iconSx}
            data-testid="template-share"
          />
          <Tooltip title={zh ? '下载模板和媒体库（ZIP）' : 'Download template + media (ZIP)'}>
            <IconButton size="small" onClick={() => setDownloadOpen(true)} aria-label={zh ? '下载模板' : 'Download template'} sx={iconSx}><Download fontSize="small" /></IconButton>
          </Tooltip>
          <Tooltip title={t.tplRequestChange || 'Request a change'}>
            <IconButton size="small" onClick={() => setRequestOpen(true)} aria-label={t.tplRequestChange || 'Request a change'} sx={iconSx}><EditNote fontSize="small" /></IconButton>
          </Tooltip>
          {/* Preview sits next to Use at the same size, so people see they can try it first. */}
          <Button size="small" variant="outlined" startIcon={<Preview fontSize="small" />} onClick={() => setPreviewOpen(true)} sx={{ '&&': { ml: 1 }, minWidth: 56, fontSize: '0.75rem', whiteSpace: 'nowrap' }}>
            {t.landPreview}
          </Button>
          <Button size="small" variant="contained" onClick={onUse} sx={{ '&&': { ml: 1 }, minWidth: 56, fontSize: '0.75rem', whiteSpace: 'nowrap' }}>
            {t.landUse}
          </Button>
        </Stack>
      </Box>

      <TemplatePreviewDialog
        template={template}
        templateId={template.id}
        templateName={title}
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
      />
      <TemplateChangeRequestDialog
        template={template}
        title={title}
        open={requestOpen}
        onClose={() => setRequestOpen(false)}
      />
      {downloadOpen && (
        <TemplateDownloadDialog
          template={template}
          title={title}
          open={downloadOpen}
          onClose={() => setDownloadOpen(false)}
        />
      )}
    </>
  );
}
