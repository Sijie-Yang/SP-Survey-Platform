import React, { lazy, Suspense, useEffect } from 'react';
import { createBrowserRouter, createRoutesFromElements, RouterProvider, Route, Navigate, useLocation } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';
import { Box, CircularProgress } from '@mui/material';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { RegionProvider } from './contexts/RegionContext';
import { createCustomTheme, DEFAULT_THEME_KEY } from './themes/themeConfig';
import { ToastProvider } from './components/layout/ToastProvider';
import { loginRedirectPath } from './lib/researcherEntry';
import { recordUserStep } from './lib/userSteps';
import RouteErrorPage from './pages/RouteErrorPage';

const QuestionPreviewPage = lazy(() => import('./components/admin/QuestionPreviewPage'));
const SurveyApp = lazy(() => import('./SurveyApp'));
const AdminApp = lazy(() => import('./AdminApp'));
const StudioPage = lazy(() => import('./pages/StudioPage'));
const LoginPage = lazy(() => import('./pages/LoginPage'));
const GuestTryPage = lazy(() => import('./pages/GuestTryPage'));
const LandingPage = lazy(() => import('./pages/LandingPage'));
const LiveSurveysPage = lazy(() => import('./pages/LiveSurveysPage'));
const PapersLibraryPage = lazy(() => import('./pages/PapersLibraryPage'));
const TemplatesPage = lazy(() => import('./pages/TemplatesPage'));
const TemplateTryPage = lazy(() => import('./pages/TemplateTryPage'));
const RequestTemplatePage = lazy(() => import('./pages/RequestTemplatePage'));
const RequestSurveyDesignPage = lazy(() => import('./pages/RequestSurveyDesignPage'));
const TeamPage = lazy(() => import('./pages/TeamPage'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));
const SkillEditorPage = lazy(() => import('./pages/SkillEditorPage'));
const SkillLibraryPage = lazy(() => import('./pages/SkillLibraryPage'));
const IntegrationsPage = lazy(() => import('./pages/IntegrationsPage'));
const McpOAuthPage = lazy(() => import('./pages/McpOAuthPage'));
const SpBenchPage = lazy(() => import('./pages/SpBenchPage'));
const NewsPage = lazy(() => import('./pages/NewsPage'));
const ForumPage = lazy(() => import('./pages/ForumPage'));
const ContributePage = lazy(() => import('./pages/ContributePage'));
const DocsPage = lazy(() => import('./pages/DocsPage'));
const PublicationsPage = lazy(() => import('./pages/PublicationsPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));
const PrivacyPage = lazy(() => import('./pages/PrivacyPage'));
const StatusPage = lazy(() => import('./pages/StatusPage'));
const WalkRunnerPage = lazy(() => import('./pages/WalkRunnerPage'));

const theme = createCustomTheme(DEFAULT_THEME_KEY);

// Participant pages never fetch code they do not need (phones, slow networks).
const PARTICIPANT_PATH = /^\/(survey|s\/|question-preview|oauth)/;

/**
 * Once the first page is drawn and the browser is idle, fetch the code of the
 * pages people go to next, so a click on Templates, Papers, Studio or the
 * editor does not wait for it. Researcher pages only when signed in.
 */
function PrefetchNextPages() {
  const { isAuthenticated, loading } = useAuth();
  useEffect(() => {
    if (loading || PARTICIPANT_PATH.test(window.location.pathname)) return undefined;
    if (navigator.connection?.saveData) return undefined;
    const run = () => {
      const pages = [
        () => import('./pages/LandingPage'),
        () => import('./pages/TemplatesPage'),
        () => import('./pages/PapersLibraryPage'),
      ];
      if (isAuthenticated) pages.push(() => import('./pages/StudioPage'), () => import('./AdminApp'));
      pages.reduce((chain, load) => chain.then(() => load().catch(() => {})), Promise.resolve());
    };
    const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 1500));
    const cancel = window.cancelIdleCallback || clearTimeout;
    const handle = idle(run, { timeout: 4000 });
    return () => cancel(handle);
  }, [isAuthenticated, loading]);
  return null;
}

function ProtectedAdmin() {
  const { isAuthenticated, loading } = useAuth();
  const location = useLocation();
  // Noted in the background, once a day at most (src/lib/userSteps.js).
  useEffect(() => {
    if (isAuthenticated) recordUserStep('open');
  }, [isAuthenticated]);

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh' }}>
        <CircularProgress />
      </Box>
    );
  }

  if (!isAuthenticated) {
    // After signing in, the researcher lands on the same link (project and tab included).
    return <Navigate to={loginRedirectPath(location)} replace />;
  }

  return <AdminApp />;
}

function ProtectedStudio() {
  const { isAuthenticated, loading } = useAuth();
  const location = useLocation();
  // Noted in the background, once a day at most (src/lib/userSteps.js).
  useEffect(() => {
    if (isAuthenticated) recordUserStep('open');
  }, [isAuthenticated]);

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh' }}>
        <CircularProgress />
      </Box>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to={loginRedirectPath(location)} replace />;
  }

  return <StudioPage />;
}

function ProtectedAdminDashboard() {
  const { isAuthenticated, loading } = useAuth();

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh' }}>
        <CircularProgress />
      </Box>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  return <AdminDashboard />;
}

function ProtectedSkillLibrary() {
  const { isAuthenticated, loading } = useAuth();

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh' }}>
        <CircularProgress />
      </Box>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  return <SkillLibraryPage />;
}

function ProtectedSkillEditor() {
  const { isAuthenticated, loading } = useAuth();

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh' }}>
        <CircularProgress />
      </Box>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  return <SkillEditorPage />;
}

function ProtectedIntegrations() {
  const { isAuthenticated, loading } = useAuth();

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh' }}>
        <CircularProgress />
      </Box>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  return <IntegrationsPage />;
}

const router = createBrowserRouter(createRoutesFromElements(
              // One error page for every route: a part of the app that failed to load is fetched
              // again and the page reloaded once; otherwise plain words and a reload button
              // (before: the router's own "Unexpected Application Error!" page for developers).
              <Route errorElement={<RouteErrorPage />}>
                <Route path="/" element={<LandingPage />} />
                <Route path="/templates" element={<TemplatesPage />} />
                <Route path="/templates/:templateId" element={<TemplateTryPage />} />
                <Route path="/papers" element={<PapersLibraryPage />} />
                <Route path="/publications" element={<PublicationsPage />} />
                <Route path="/contribute" element={<ContributePage />} />
                <Route path="/docs" element={<DocsPage />} />
                <Route path="/docs/:docId" element={<DocsPage />} />
                <Route path="/tutorial" element={<Navigate to="/docs/2013-salesses-collaborative" replace />} />
                <Route path="/news" element={<NewsPage />} />
                <Route path="/news/:slug" element={<NewsPage />} />
                <Route path="/forum" element={<ForumPage />} />
                <Route path="/forum/:id" element={<ForumPage />} />
                <Route path="/add-template" element={<RequestTemplatePage />} />
                <Route path="/request-template" element={<RequestTemplatePage />} />
                <Route path="/request-survey-design" element={<RequestSurveyDesignPage />} />
                <Route path="/team" element={<TeamPage />} />
                <Route path="/live" element={<LiveSurveysPage />} />
                <Route path="/bench" element={<SpBenchPage />} />
                <Route path="/survey" element={<SurveyApp />} />
                <Route path="/s/:slug" element={<SurveyApp />} />
                <Route path="/privacy" element={<PrivacyPage />} />
                <Route path="/status" element={<StatusPage />} />
                <Route path="/login" element={<LoginPage />} />
                <Route path="/try" element={<GuestTryPage />} />
                <Route path="/oauth/mcp" element={<McpOAuthPage />} />
                <Route path="/studio" element={<ProtectedStudio />} />
                <Route path="/studio/:projectId" element={<ProtectedStudio />} />
                <Route path="/admin" element={<ProtectedAdmin />} />
                <Route path="/admin/integrations" element={<ProtectedIntegrations />} />
                <Route path="/admin-dashboard" element={<ProtectedAdminDashboard />} />
                <Route path="/skills" element={<ProtectedSkillLibrary />} />
                <Route path="/skill-editor" element={<ProtectedSkillEditor />} />
                <Route path="/skill-editor/:id" element={<ProtectedSkillEditor />} />
                <Route path="*" element={<NotFoundPage />} />
              </Route>
));

export default function App() {
  // A preview only consumes its parent's draft snapshot; never load auth, projects or responses.
  if (window.location.pathname === '/question-preview') {
    return <ThemeProvider theme={theme}><CssBaseline /><RegionProvider>
      <Suspense fallback={<CircularProgress aria-label="Loading preview" />}><QuestionPreviewPage /></Suspense>
    </RegionProvider></ThemeProvider>;
  }
  // The server's page walk: only the walk code, never auth, projects or responses.
  if (window.location.pathname === '/walk-runner') {
    return <Suspense fallback={null}><WalkRunnerPage /></Suspense>;
  }
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <ToastProvider>
        <AuthProvider>
          <RegionProvider>
              <PrefetchNextPages />
              <Suspense fallback={<Box role="status" sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress aria-label="Loading" /></Box>}>
              <RouterProvider router={router} />

              </Suspense>

          </RegionProvider>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
