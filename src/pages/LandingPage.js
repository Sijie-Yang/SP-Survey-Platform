import React, { useState, useEffect, useRef } from 'react';
import {
  Box, Container, Typography, Button, Card, CardContent,
  Chip, CircularProgress, Divider, Avatar, Stack,
} from '@mui/material';
import {
  Article, OpenInNew, MenuBook, Collections, LibraryBooks,
  AutoAwesome, BarChart, CloudUpload, Share, Public, GitHub, EmojiEvents,
} from '@mui/icons-material';
import { listPublicLiveSurveys, computeLiveStatus } from '../lib/liveSurveyManager';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { WORKSPACE_PATH, researcherEntryPath, templateUsePath } from '../lib/researcherEntry';
import PublicHeader, { PublicFooter, GITHUB_REPO_URL } from '../components/layout/PublicHeader';
import { useGithubStars } from '../lib/useGithubStars';
import { useRegion } from '../contexts/RegionContext';
import { tf } from '../contexts/adminI18n';
import { getBenchPublic } from '../lib/spBenchApi';
import StreetscapeAtmosphere from '../components/StreetscapeAtmosphere';
import SiteFeedbackButton from '../components/SiteFeedbackButton';
import HomeCiteButton from '../components/HomeCiteButton';
import HomeCorePaper from '../components/HomeCorePaper';
import HomePromptBox from '../components/HomePromptBox';
import { PLATFORM_PAPER } from '../lib/platformCitation';
import { revealRef } from '../lib/motion';
import {
  isSpSchemeTemplate, SchemeExampleCard, TemplateCard, useTemplateLibrary,
} from '../components/templates/TemplateLibrary';
import { fairDefaultOrder } from '../lib/fairOrder';
import { templateSource } from '../lib/templateFacets';
import { labelWidthUnits } from '../components/library/DownloadListButton';
import { countPublicResearchPapers } from '../lib/researchPaperStore';

const CLAMP = (lines) => ({
  display: '-webkit-box',
  WebkitLineClamp: lines,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
});

// Glass outline button on the hero photo. On phones the buttons sit in one
// grid with three levels: start (solid, full width), the two libraries (half
// width each), then six small links, three per row. `order` places a button
// in that grid; `small` marks one of the six small links.
const PHONE = '@media (max-width: 599.95px)';

export function heroButtonSx(order, small = false) {
  return {
    color: 'white',
    borderColor: 'rgba(255,255,255,0.55)',
    bgcolor: 'rgba(255,255,255,0.06)',
    backdropFilter: 'blur(8px)',
    '&:hover': { borderColor: 'white', bgcolor: 'rgba(255,255,255,0.14)' },
    [PHONE]: {
      order,
      gridColumn: small ? 'span 2' : 'span 3',
      width: '100%',
      minWidth: 0,
      minHeight: small ? 38 : 46,
      px: small ? 0.5 : 1.25,
      py: 0.75,
      fontSize: small ? '0.8rem' : '0.9rem',
      fontWeight: small ? 500 : 700,
      lineHeight: 1.25,
      borderRadius: 2.5,
      ...(small ? { borderColor: 'rgba(255,255,255,0.35)' } : null),
      '& .MuiButton-startIcon': small ? { display: 'none' } : { mr: 0.75 },
    },
  };
}

// Section headings: smaller on phones so a title is not three lines tall.
const SECTION_TITLE_SIZE = { xs: '1.6rem', sm: '1.9rem', md: '2.125rem' };

// How many templates / SP-Scheme examples the homepage shows; the rest are on /templates.
export const HOME_TEMPLATE_COUNT = 6;
export const HOME_SCHEME_COUNT = 3;
// The team's own studies rebuilt as SP-Scheme pages are the homepage examples
// (Peter 2026-12-17); the other SP-Scheme templates stay on /templates.
export const HOME_SCHEME_IDS = ['2025-yang-thermal', '2026-peng-city', '2024-liang-building'];

/** The SP-Scheme examples the homepage shows: the featured ones, else the newest few. */
export function homeSchemeExamples(schemeExamples) {
  const featured = HOME_SCHEME_IDS.map((id) => schemeExamples.find((tpl) => tpl.id === id)).filter(Boolean);
  return featured.length ? featured : schemeExamples.slice(0, HOME_SCHEME_COUNT);
}

export { isSpSchemeTemplate };

export default function LandingPage() {
  const navigate = useNavigate();
  const { isAuthenticated, loading: authLoading } = useAuth();
  const workspacePath = researcherEntryPath(!authLoading && isAuthenticated);
  // Templates are listed in the classic editor's sidebar.
  const signedIn = !authLoading && isAuthenticated;
  const { t, language } = useRegion();
  const githubStars = useGithubStars();
  const { templates, loading: loadingTemplates } = useTemplateLibrary();
  const [onlineLiveCount, setOnlineLiveCount] = useState(0);
  const [benchSummary, setBenchSummary] = useState(null);
  const [paperCount, setPaperCount] = useState(0);
  const heroBgRef = useRef(null);
  const [openedAt] = useState(() => new Date());
  const heroContentRef = useRef(null);

  useEffect(() => {
    listPublicLiveSurveys().then((rows) => {
      setOnlineLiveCount(rows.filter((r) => computeLiveStatus(r) === 'online').length);
    }).catch(() => setOnlineLiveCount(0));
    getBenchPublic()
      .then((res) => {
        if (res?.enabled) {
          const top = [...(res.leaderboard || [])]
            .sort((a, b) => (b.overall_score ?? -Infinity) - (a.overall_score ?? -Infinity))
            .slice(0, 3);
          setBenchSummary({ settings: res.settings, top });
        } else {
          setBenchSummary(null);
        }
      })
      .catch(() => setBenchSummary(null));
    countPublicResearchPapers().then(setPaperCount).catch(() => setPaperCount(0));
  }, []);

  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) return undefined;
    let raf = 0;
    // Write the parallax straight to the DOM: setting state here re-rendered
    // the whole landing page (and generated new CSS classes) every frame.
    let last = -1;
    const apply = (y) => {
      if (y === last) return;
      last = y;
      const bg = heroBgRef.current;
      const content = heroContentRef.current;
      if (bg) {
        // Avoid transform on first paint — Safari often refuses muted autoplay
        // inside a transformed ancestor until a later navigation/gesture.
        bg.style.transform = y > 0 ? `translateY(${y * 0.22}px) scale(${1 + y * 0.00025})` : '';
        bg.style.opacity = y > 0 ? String(Math.max(0.55, 1 - y / 420)) : '';
        bg.style.willChange = y > 0 ? 'transform, opacity' : '';
      }
      if (content) {
        content.style.opacity = String(Math.max(0.75, 1 - y / 520));
        content.style.transform = `translateY(${y * 0.08}px)`;
      }
    };
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        apply(Math.min(220, Math.max(0, window.scrollY)));
      });
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  // The homepage shows only a few; /templates lists all of them. Same fair
  // order as /templates: the two latest years rotate daily (src/lib/fairOrder.js).
  const schemeExamples = fairDefaultOrder(templates.filter(isSpSchemeTemplate), { now: openedAt });
  // Like /templates, the homepage list shows paper replications only (Peter 2026-12-17).
  const libraryTemplates = fairDefaultOrder(
    templates.filter((tpl) => !isSpSchemeTemplate(tpl) && templateSource(tpl) === 'paper'),
    { now: openedAt },
  );
  const homeTemplates = libraryTemplates.filter((tpl) => tpl.show_on_landing !== false).slice(0, HOME_TEMPLATE_COUNT);
  const homeSchemes = homeSchemeExamples(schemeExamples);

  // The library buttons say how many entries each list holds, read live
  // (Peter 2026-12-21); the template button opens the whole list, so the number matches.
  const isEnglish = String(language || '').startsWith('en');
  const countText = (n) => new Intl.NumberFormat(language || 'en').format(n);
  // Same set as the "All" tab of /templates (filterTemplates there): every template, Demo included.
  const templateCount = loadingTemplates ? 0 : templates.length;
  const heroLibraries = [
    ['/templates?source=all', <Collections key="i" />, templateCount
      ? tf(t.landBrowseTemplates || 'Browse {n} templates', { n: countText(templateCount) })
      : (isEnglish ? 'Template library' : t.navTemplates)],
    ['/papers', <LibraryBooks key="i" />, paperCount
      ? tf(t.landBrowsePapers || 'Browse {n} papers', { n: countText(paperCount) })
      : (isEnglish ? 'Paper library' : t.navPaperLibrary)],
  ];
  const wideLibraries = heroLibraries.some(([, , label]) => labelWidthUnits(label) > 16);

  const features = [
    { icon: <CloudUpload color="primary" />, title: t.landFeatUploadTitle, desc: t.landFeatUploadDesc },
    { icon: <AutoAwesome color="secondary" />, title: t.landFeatAiTitle, desc: t.landFeatAiDesc },
    { icon: <Share color="success" />, title: t.landFeatShareTitle, desc: t.landFeatShareDesc },
    { icon: <BarChart color="warning" />, title: t.landFeatResultsTitle, desc: t.landFeatResultsDesc },
  ];


  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default', display: 'flex', flexDirection: 'column' }}>
      <PublicHeader />

      {onlineLiveCount > 0 && (
        <Box sx={{ bgcolor: 'success.50', borderBottom: '1px solid', borderColor: 'success.light', py: 1.5, px: 2 }}>
          <Container maxWidth="lg" sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap' }}>
            <Typography variant="body2" fontWeight={600}>
              {tf(onlineLiveCount === 1 ? t.landLiveBannerOne : t.landLiveBannerMany, { n: onlineLiveCount })}
            </Typography>
            <Button size="small" variant="contained" color="success" startIcon={<Public />} onClick={() => navigate('/live')}>
              {t.landBrowseLive}
            </Button>
          </Container>
        </Box>
      )}

      <Box
        className="sp-landing-hero"
        sx={{
          position: 'relative',
          color: 'white',
          textAlign: 'center',
          minHeight: { xs: 360, md: 440 },
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        }}
      >
        <Box
          ref={heroBgRef}
          sx={{
            position: 'absolute',
            inset: 0,
          }}
        >
          <StreetscapeAtmosphere />
        </Box>
        <Container
          ref={heroContentRef}
          maxWidth="md"
          sx={{
            position: 'relative',
            zIndex: 1,
            py: { xs: 6, md: 10 },
            px: { xs: 2.5, sm: 3 },
          }}
        >
          <Box
            component="img"
            className="sp-landing-hero-brand"
            src="/logo-centre.png"
            alt="SP-Survey"
            sx={{
              height: { xs: 100, md: 150 },
              objectFit: 'contain',
              mb: { xs: 2, md: 3 },
              filter: 'drop-shadow(0 8px 28px rgba(0,0,0,0.35))',
            }}
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
          />
          <Typography
            className="sp-landing-hero-title"
            component="h1"
            sx={{
              mb: 1.5,
              fontWeight: 800,
              fontSize: { xs: '1.9rem', sm: '2.4rem', md: '2.8rem' },
              letterSpacing: '-0.03em',
              lineHeight: 1.12,
              textShadow: '0 2px 28px rgba(0,0,0,0.45)',
            }}
          >
            {t.landHeroTitle}
          </Typography>
          <Typography
            className="sp-landing-hero-sub"
            sx={{
              opacity: 0.92,
              mb: 3.5,
              fontWeight: 400,
              fontSize: { xs: '1rem', md: '1.15rem' },
              maxWidth: 560,
              mx: 'auto',
              lineHeight: 1.55,
              textWrap: 'balance',
              textShadow: '0 1px 16px rgba(0,0,0,0.4)',
            }}
          >
            {t.landHeroLine2}
          </Typography>

          <HomePromptBox language={language} signedIn={signedIn} />

          {/* Hero buttons. Wide screens: two centred rows. Phones: one grid of
              equal buttons, the main one across the top (Peter 2026-12-18). */}
          <Box
            className="sp-landing-hero-cta"
            data-testid="hero-buttons"
            sx={{
              display: { xs: 'grid', sm: 'block' },
              gridTemplateColumns: 'repeat(6, 1fr)',
              gap: 1,
              maxWidth: { xs: 420, sm: 'none' },
              mx: { xs: 'auto', lg: -8 },
              '& .MuiButton-root': { whiteSpace: 'nowrap' },
            }}
          >
            <Stack
              direction="row"
              spacing={1.75}
              useFlexGap
              flexWrap="wrap"
              justifyContent="center"
              alignItems="center"
              sx={{ display: { xs: 'contents', sm: 'flex' } }}
            >
              <Button
                variant="outlined"
                size="large"
                onClick={() => navigate(workspacePath)}
                data-testid="hero-start"
                sx={{
                  ...heroButtonSx(0),
                  fontWeight: 700,
                  // Phones: the one solid button across the top, so it is clear where to start.
                  [PHONE]: {
                    ...heroButtonSx(0)[PHONE],
                    gridColumn: '1 / -1',
                    minHeight: 50,
                    fontSize: '1rem',
                    bgcolor: 'white',
                    color: 'primary.main',
                    borderColor: 'white',
                    '&:hover': { bgcolor: 'grey.100', borderColor: 'white' },
                  },
                }}
              >
                {workspacePath === WORKSPACE_PATH ? t.navOpenWorkspace : t.landStartFree}
              </Button>
              <Button
                variant="outlined"
                size="large"
                onClick={() => navigate('/docs')}
                startIcon={<MenuBook />}
                sx={heroButtonSx(3, true)}
              >
                {t.navDocs}
              </Button>
              <Button
                variant="outlined"
                size="large"
                href={PLATFORM_PAPER.pdf}
                target="_blank"
                rel="noopener noreferrer"
                startIcon={<Article />}
                data-testid="hero-read-paper"
                sx={heroButtonSx(4, true)}
              >
                {t.landReadPaper}
              </Button>
              <Button
                variant="outlined"
                size="large"
                href={`https://doi.org/${PLATFORM_PAPER.doi}`}
                target="_blank"
                rel="noopener noreferrer"
                startIcon={<OpenInNew />}
                data-testid="hero-epb"
                sx={heroButtonSx(5, true)}
              >
                {t.landEpbJournal}
              </Button>
              <Button
                variant="outlined"
                size="large"
                href={PLATFORM_PAPER.researchGate}
                target="_blank"
                rel="noopener noreferrer"
                startIcon={<Article />}
                data-testid="hero-researchgate"
                sx={heroButtonSx(6, true)}
              >
                ResearchGate
              </Button>
              <HomeCiteButton language={language} sx={heroButtonSx(7, true)} />
            </Stack>

            {/* One tap to the two libraries, right under the main buttons. */}
            <Stack
              className="sp-landing-hero-libraries"
              direction="row"
              spacing={1.75}
              useFlexGap
              flexWrap="wrap"
              justifyContent="center"
              sx={{ display: { xs: 'contents', sm: 'flex' }, mt: { sm: 1.75 } }}
            >
              {heroLibraries.map(([to, icon, label], i) => (
                <Button
                  key={to}
                  variant="outlined"
                  size="large"
                  href={to}
                  onClick={(e) => { e.preventDefault(); navigate(to); }}
                  startIcon={icon}
                  data-testid={`hero-link-${to.split('?')[0].slice(1)}`}
                  sx={{
                    ...heroButtonSx(1 + i),
                    // A long name (some languages) would break in half a row: each library gets its own row.
                    [PHONE]: { ...heroButtonSx(1 + i)[PHONE], ...(wideLibraries ? { gridColumn: '1 / -1' } : null) },
                    fontWeight: 700,
                    borderColor: 'rgba(255,255,255,0.75)',
                    bgcolor: 'rgba(255,255,255,0.12)',
                    '&:hover': { borderColor: 'white', bgcolor: 'rgba(255,255,255,0.2)' },
                  }}
                >
                  {label}
                </Button>
              ))}
              <Button
                variant="outlined"
                size="large"
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                startIcon={<GitHub />}
                sx={heroButtonSx(8, true)}
              >
                {githubStars !== null ? `GitHub · ★ ${githubStars}` : 'GitHub'}
              </Button>
            </Stack>
          </Box>

          <HomeCorePaper language={language} label={t.landCorePaper} />
        </Container>
      </Box>

      {benchSummary && (
        <Box
          sx={{
            borderBottom: '1px solid',
            borderColor: 'divider',
            bgcolor: 'grey.50',
            py: 1.25,
            px: 2,
          }}
        >
          <Container
            maxWidth="lg"
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 2,
              flexWrap: 'wrap',
            }}
          >
            <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0, flex: 1 }}>
              <EmojiEvents fontSize="small" color="warning" />
              <Typography variant="subtitle2" fontWeight={800} noWrap>
                {benchSummary.settings?.title || t.navSpBench || 'SP-Bench'}
              </Typography>
              <Chip size="small" variant="outlined" label={benchSummary.settings?.method_version || 'v1'} />
              <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ display: { xs: 'none', md: 'flex' } }}>
                {benchSummary.top.slice(0, 3).map((row, idx) => (
                  <Chip
                    key={row.run_id || idx}
                    size="small"
                    variant="outlined"
                    label={`#${idx + 1} ${row.model_name}${row.overall_score != null ? ` · ${Number(row.overall_score).toFixed(2)}` : ''}`}
                  />
                ))}
              </Stack>
            </Stack>
            <Button size="small" variant="text" onClick={() => navigate('/bench')} sx={{ fontWeight: 700 }}>
              {t.benchViewLeaderboard || 'View leaderboard'} →
            </Button>
          </Container>
        </Box>
      )}

      <Container maxWidth="lg" sx={{ py: { xs: 5, md: 8 } }}>
        <Typography ref={revealRef} variant="h4" fontWeight={700} textAlign="center" sx={{ mb: { xs: 2.5, md: 5 }, fontSize: SECTION_TITLE_SIZE, textWrap: 'balance' }}>
          {t.landFeaturesTitle}
        </Typography>
        {/* Phones: four slim rows (icon left, text right) instead of four tall cards. */}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: 'repeat(4, 1fr)' }, gap: { xs: 1.25, sm: 3 } }}>
          {features.map((f, i) => (
            <Card
              key={i}
              ref={revealRef}
              style={{ '--sp-i': i }}
              data-testid="home-feature"
              sx={{
                height: { xs: 'auto', sm: 220 },
                borderRadius: 2,
                boxShadow: '0 2px 12px rgba(0,0,0,0.06)',
              }}
            >
              <CardContent
                sx={{
                  p: { xs: 2, sm: 3 },
                  '&:last-child': { pb: { xs: 2, sm: 3 } },
                  height: '100%',
                  boxSizing: 'border-box',
                  display: 'flex',
                  flexDirection: { xs: 'row', sm: 'column' },
                  alignItems: { xs: 'flex-start', sm: 'stretch' },
                  gap: { xs: 1.75, sm: 0 },
                }}
              >
                <Avatar sx={{ bgcolor: 'grey.100', width: 40, height: 40, mb: { xs: 0, sm: 1.5 }, flexShrink: 0 }}>{f.icon}</Avatar>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 0.5, lineHeight: 1.35 }}>{f.title}</Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ ...CLAMP(3) }}>{f.desc}</Typography>
                </Box>
              </CardContent>
            </Card>
          ))}
        </Box>
      </Container>

      <Divider />

      {!loadingTemplates && schemeExamples.length > 0 && (
        <Box sx={{ bgcolor: 'grey.50', borderBottom: '1px solid', borderColor: 'divider' }} data-testid="sp-scheme-gallery">
          <Container maxWidth="lg" sx={{ py: { xs: 5, md: 8 } }}>
            <Box ref={revealRef} sx={{ textAlign: 'center', mb: { xs: 3, md: 4 } }}>
              <Chip icon={<AutoAwesome />} label="SP-Scheme" color="secondary" variant="outlined" sx={{ mb: 1.5, fontWeight: 700 }} />
              <Typography variant="h4" fontWeight={700} sx={{ mb: 1, fontSize: SECTION_TITLE_SIZE, textWrap: 'balance' }}>
                {t.landSchemeTitle || 'Surveys designed by AI with SP-Scheme'}
              </Typography>
              <Typography variant="body1" color="text.secondary" sx={{ maxWidth: 680, mx: 'auto' }}>
                {t.landSchemeSubtitle || 'Each page was designed by a language model from the SP-Scheme spec, then uploaded as the whole survey. Participants get exactly this page; the platform records and analyses the answers. Preview one, or start your own from it.'}
              </Typography>
            </Box>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: `repeat(${Math.min(homeSchemes.length, 3)}, 1fr)` }, gap: 3 }}>
              {homeSchemes.map((tpl, i) => (
                <Box key={tpl.id} ref={revealRef} style={{ '--sp-i': i }} sx={{ display: 'grid' }}>
                  <Box className="sp-lift" sx={{ display: 'grid', borderRadius: 2 }}>
                    <SchemeExampleCard template={tpl} onUse={() => navigate(templateUsePath(signedIn, tpl.id))} />
                  </Box>
                </Box>
              ))}
            </Box>
          </Container>
        </Box>
      )}

      <Container maxWidth="lg" sx={{ py: { xs: 5, md: 8 } }} data-testid="home-template-library">
        <Box ref={revealRef} sx={{ textAlign: 'center', mb: { xs: 3, md: 5 } }}>
          <Typography variant="h4" fontWeight={700} sx={{ mb: 1, fontSize: SECTION_TITLE_SIZE, textWrap: 'balance' }}>
            {t.landTemplatesTitle}
          </Typography>
          <Typography variant="body1" color="text.secondary">
            {t.landLatestTemplatesSubtitle || t.landTemplatesSubtitle}
          </Typography>
        </Box>

        {loadingTemplates ? (
          <Box sx={{ textAlign: 'center', py: 6 }}><CircularProgress /></Box>
        ) : (
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: 'repeat(3, 1fr)' }, gap: 2 }}>
            {homeTemplates.map((tpl, i) => (
              <Box key={tpl.id} ref={revealRef} style={{ '--sp-i': i % 3 }}>
                <Box className="sp-lift" sx={{ borderRadius: 2 }}>
                  <TemplateCard template={tpl} onUse={() => navigate(templateUsePath(signedIn, tpl.id))} />
                </Box>
              </Box>
            ))}
          </Box>
        )}

        <Box sx={{ textAlign: 'center', mt: 4 }}>
          <Button variant="contained" size="large" onClick={() => navigate('/templates?source=all')} sx={{ fontWeight: 700 }}>
            {loadingTemplates
              ? (t.landViewAllTemplatesShort || 'View all templates →')
              : tf(t.landViewAllTemplates || 'View all {n} templates →', { n: countText(templateCount) })}
          </Button>
        </Box>
      </Container>

      <Box sx={{ bgcolor: 'primary.main', color: 'white', py: { xs: 6, md: 8 }, textAlign: 'center' }}>
        <Container ref={revealRef} maxWidth="sm">
          <Typography variant="h4" fontWeight={700} sx={{ mb: 2, fontSize: SECTION_TITLE_SIZE, textWrap: 'balance' }}>
            {t.landCtaTitle}
          </Typography>
          <Typography sx={{ mb: 4, opacity: 0.88 }}>
            {t.landCtaBody}
          </Typography>
          <Button
            variant="contained"
            size="large"
            onClick={() => navigate(workspacePath)}
            sx={{ bgcolor: 'white', color: 'primary.main', fontWeight: 700, px: 5, py: 1.5, '&:hover': { bgcolor: 'grey.100' } }}
          >
            {workspacePath === WORKSPACE_PATH ? t.navOpenWorkspace : t.landGetStarted}
          </Button>
        </Container>
      </Box>

      <PublicFooter />
      <SiteFeedbackButton hideAtTopOnPhones />
    </Box>
  );
}
