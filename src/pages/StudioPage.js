import React, { useCallback, useEffect, useState } from 'react';
import { Box, Button, Drawer, IconButton, Tooltip, useMediaQuery } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { Add, Close, MenuOpen, ViewListOutlined, ViewSidebarOutlined } from '@mui/icons-material';
import { Link as RouterLink } from 'react-router-dom';
import { useParams } from 'react-router-dom';
import PublicHeader from '../components/layout/PublicHeader';
import StudioSidebar, { STUDIO_SIDEBAR_WIDTH } from '../components/studio/StudioSidebar';
import StudioNewStudy from '../components/studio/StudioNewStudy';
import StudioProject from '../components/studio/StudioProject';
import { useL } from '../components/studio/studioUi';
import { isStudioLocalMode, listStudioProjects } from '../lib/studioData';
import { sortProjectsNewestFirst } from '../lib/studioProject';
import { adminProjectPath, studioPathForProject } from '../lib/adminDeepLink';
import { setActiveProject } from '../lib/projectManager';

const HEADER_HEIGHT = 64;
const RAIL_WIDTH = 60;
const SIDEBAR_KEY = 'sp-studio-sidebar';

/** Whether the list of studies is open: what the researcher chose last, else open only on the new-study screen. */
function sidebarStartsOpen(projectId) {
  try {
    const saved = window.localStorage.getItem(SIDEBAR_KEY);
    if (saved === 'open') return true;
    if (saved === 'closed') return false;
  } catch {
    // no storage: use the default
  }
  return !projectId;
}

/** The folded list of studies: open it, start a new study, or go to the classic editor. */
function StudioRail({ selectedId, onOpen }) {
  const L = useL();
  const item = { width: 40, height: 40, borderRadius: '10px' };
  return (
    <Box component="nav" aria-label={L('My studies', '我的研究')} sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, py: 2, height: '100%' }}>
      <Tooltip title={L('Show my studies', '展开我的研究')} placement="right">
        <IconButton onClick={onOpen} sx={item} aria-label={L('Show my studies', '展开我的研究')} data-testid="studio-sidebar-open">
          <ViewSidebarOutlined />
        </IconButton>
      </Tooltip>
      <Tooltip title={L('New study', '新建研究')} placement="right">
        <IconButton component={RouterLink} to={studioPathForProject(null)} sx={{ ...item, border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }} aria-label={L('New study', '新建研究')}>
          <Add />
        </IconButton>
      </Tooltip>
      <Box sx={{ flex: 1 }} />
      <Tooltip title={L('Classic editor', '经典编辑器')} placement="right">
        <IconButton
          component={RouterLink}
          to={adminProjectPath(selectedId)}
          onClick={() => { if (selectedId) setActiveProject(selectedId); }}
          sx={item}
          aria-label={L('Classic editor', '经典编辑器')}
        >
          <ViewListOutlined />
        </IconButton>
      </Tooltip>
    </Box>
  );
}

/**
 * Studio: the simple workspace. A list of studies on the left, and either the
 * "new study" screen (/studio) or one study on one screen (/studio/:projectId).
 * The classic editor stays at /admin as an equal choice.
 */
export default function StudioPage() {
  const L = useL();
  const { projectId = null } = useParams();
  const theme = useTheme();
  const desktop = useMediaQuery(theme.breakpoints.up('md'), { noSsr: true });
  const localMode = isStudioLocalMode();
  const [projects, setProjects] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => sidebarStartsOpen(projectId));
  const toggleSidebar = (open) => {
    setSidebarOpen(open);
    try { window.localStorage.setItem(SIDEBAR_KEY, open ? 'open' : 'closed'); } catch { /* not kept */ }
  };

  const reloadProjects = useCallback(async () => {
    try {
      setProjects(await listStudioProjects());
    } catch {
      setProjects([]);
    }
  }, []);

  // After a write on the study's page, its row in the list changes in place.
  const projectSaved = useCallback((saved) => {
    if (!saved?.id) return;
    setProjects((prev) => (prev ? sortProjectsNewestFirst(prev.map((p) => (p.id === saved.id ? { ...p, ...saved } : p))) : prev));
  }, []);

  useEffect(() => { reloadProjects(); }, [reloadProjects]);
  // The Assistant made a copy of a study: the list has one more.
  useEffect(() => {
    window.addEventListener('sp-studies-changed', reloadProjects);
    return () => window.removeEventListener('sp-studies-changed', reloadProjects);
  }, [reloadProjects]);
  useEffect(() => { setDrawerOpen(false); }, [projectId, desktop]);

  const sidebar = (
    <StudioSidebar
      projects={projects}
      selectedId={projectId}
      localMode={localMode}
      onNavigate={() => setDrawerOpen(false)}
      onCollapse={desktop ? () => toggleSidebar(false) : null}
    />
  );

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default', display: 'flex', flexDirection: 'column' }}>
      <PublicHeader />
      <Box sx={{ flex: 1, display: 'flex', minHeight: 0 }}>
        {desktop && (
          <Box
            component="aside"
            sx={{
              width: sidebarOpen ? STUDIO_SIDEBAR_WIDTH : RAIL_WIDTH,
              flexShrink: 0,
              position: 'sticky',
              top: HEADER_HEIGHT,
              alignSelf: 'flex-start',
              height: `calc(100vh - ${HEADER_HEIGHT}px)`,
              borderRight: '1px solid',
              borderColor: 'divider',
              bgcolor: 'background.default',
            }}
          >
            {sidebarOpen ? sidebar : <StudioRail selectedId={projectId} onOpen={() => toggleSidebar(true)} />}
          </Box>
        )}
        <Box component="main" sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          {!desktop && (
            <Box sx={{ px: 2, py: 1, bgcolor: 'background.paper', borderBottom: '1px solid', borderColor: 'divider' }}>
              <Button
                size="small"
                startIcon={<MenuOpen />}
                onClick={() => setDrawerOpen(true)}
                sx={{ color: 'text.primary' }}
                aria-controls={drawerOpen ? 'studio-drawer' : undefined}
                aria-expanded={drawerOpen}
              >
                {L('My studies', '我的研究')}
              </Button>
            </Box>
          )}
          <Box sx={{ flex: 1, minHeight: 0 }}>
            {projectId
              ? <StudioProject key={projectId} projectId={projectId} onProjectsChanged={reloadProjects} onProjectSaved={projectSaved} />
              : <StudioNewStudy onProjectsChanged={reloadProjects} />}
          </Box>
        </Box>
      </Box>

      {!desktop && (
        <Drawer
          id="studio-drawer"
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          PaperProps={{ sx: { width: Math.min(STUDIO_SIDEBAR_WIDTH + 16, 320), maxWidth: '85vw', bgcolor: 'background.default' } }}
        >
          <Box sx={{ display: 'flex', justifyContent: 'flex-end', px: 1, pt: 1 }}>
            <Tooltip title={L('Close', '关闭')}>
              <IconButton onClick={() => setDrawerOpen(false)} aria-label={L('Close', '关闭')}><Close /></IconButton>
            </Tooltip>
          </Box>
          <Box sx={{ flex: 1, minHeight: 0 }}>{sidebar}</Box>
        </Drawer>
      )}
    </Box>
  );
}
