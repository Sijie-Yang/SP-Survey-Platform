import React, { useMemo, useState } from 'react';
import { Box, Button, CircularProgress, Divider, IconButton, InputAdornment, List, ListItemButton, ListItemIcon, ListItemText, TextField, Tooltip, Typography } from '@mui/material';
import { Add, Close, FolderOutlined, Search, ViewListOutlined, ViewSidebarOutlined } from '@mui/icons-material';
import { Link as RouterLink } from 'react-router-dom';
import { projectKind, projectStatus } from '../../lib/studioProject';
import { adminProjectPath, studioPathForProject } from '../../lib/adminDeepLink';
import { setActiveProject } from '../../lib/projectManager';
import { KindIcon, StatusChip, StudioPanelHeader, useL } from './studioUi';

export const STUDIO_SIDEBAR_WIDTH = 264;
// A short list is read at a glance; the search box appears once it no longer is.
const SEARCH_FROM = 9;

// The list tells drafts, live studies and published studies apart; waiting changes show on the study's page.
function listStatus(project) {
  const status = projectStatus(project);
  return status.state === 'pending' ? { ...status, state: 'published' } : status;
}

/** New study, the researcher's studies (newest first), and the classic editor. */
export default function StudioSidebar({ projects, selectedId = null, localMode = false, onNavigate = () => {}, onCollapse = null }) {
  const L = useL();
  const [query, setQuery] = useState('');
  const canSearch = (projects?.length || 0) >= SEARCH_FROM;
  const shown = useMemo(() => {
    const words = canSearch ? query.trim().toLowerCase().split(/\s+/).filter(Boolean) : [];
    if (!projects || !words.length) return projects;
    return projects.filter((project) => {
      const name = String(project.name || '').toLowerCase();
      return words.every((word) => name.includes(word));
    });
  }, [projects, query, canSearch]);
  return (
    <Box
      component="nav"
      aria-label={L('My studies', '我的研究')}
      sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}
    >
      <StudioPanelHeader icon={<FolderOutlined />} title={L('My studies', '我的研究')}>
        {onCollapse && (
          <Tooltip title={L('Fold the list', '收起列表')}>
            <IconButton size="small" onClick={onCollapse} aria-label={L('Fold the list', '收起列表')} data-testid="studio-sidebar-close">
              <ViewSidebarOutlined fontSize="small" sx={{ transform: 'scaleX(-1)' }} />
            </IconButton>
          </Tooltip>
        )}
      </StudioPanelHeader>
      <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, px: 1.5, pt: 1.5, pb: 1.5 }}>
      <Button
        component={RouterLink}
        to={studioPathForProject(null)}
        onClick={onNavigate}
        startIcon={<Add />}
        variant="outlined"
        sx={{
          justifyContent: 'flex-start',
          bgcolor: 'background.paper',
          color: 'text.primary',
          borderColor: 'divider',
          borderRadius: '10px',
          py: 0.9,
          px: 1.5,
          mb: 1.25,
          flexShrink: 0,
          '&:hover': { borderColor: 'text.secondary', bgcolor: 'action.hover' },
        }}
      >
        {L('New study', '新建研究')}
      </Button>

      {canSearch ? (
        <TextField
          size="small"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={L(`Search ${projects.length} studies`, `搜索 ${projects.length} 个研究`)}
          inputProps={{ 'aria-label': L('Search my studies', '搜索我的研究'), 'data-testid': 'studio-project-search' }}
          InputProps={{
            startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment>,
            endAdornment: query ? (
              <InputAdornment position="end">
                <IconButton size="small" edge="end" aria-label={L('Clear the search', '清空搜索')} onClick={() => setQuery('')}><Close fontSize="small" /></IconButton>
              </InputAdornment>
            ) : null,
          }}
          sx={{ mb: 1, '& .MuiOutlinedInput-root': { borderRadius: '10px', fontSize: 14 } }}
        />
      ) : null}

      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', mx: -0.5, px: 0.5 }}>
        {projects === null ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}><CircularProgress size={22} aria-label={L('Loading', '加载中')} /></Box>
        ) : projects.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ px: 1.25, py: 1 }}>
            {L('No studies yet.', '还没有研究。')}
          </Typography>
        ) : shown.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ px: 1.25, py: 1 }} data-testid="studio-project-none">
            {L('No study with this name.', '没有这个名字的研究。')}
          </Typography>
        ) : (
          <List dense disablePadding data-testid="studio-project-list">
            {shown.map((project) => {
              const selected = project.id === selectedId;
              return (
                <ListItemButton
                  key={project.id}
                  component={RouterLink}
                  to={studioPathForProject(project.id)}
                  onClick={onNavigate}
                  selected={selected}
                  aria-current={selected ? 'page' : undefined}
                  sx={{
                    borderRadius: '8px',
                    mb: 0.25,
                    gap: 0.75,
                    py: 0.9,
                    '&.Mui-selected': { bgcolor: 'action.selected', '& .MuiListItemText-primary': { fontWeight: 600 } },
                  }}
                >
                  <ListItemText
                    primary={project.name || L('Untitled study', '未命名研究')}
                    primaryTypographyProps={{ noWrap: true, fontSize: 14 }}
                    sx={{ minWidth: 0, my: 0 }}
                  />
                  <KindIcon kind={projectKind(project)} />
                  {!localMode && <StatusChip status={listStatus(project)} />}
                </ListItemButton>
              );
            })}
          </List>
        )}
      </Box>

      <Divider sx={{ my: 1 }} />
      <ListItemButton
        component={RouterLink}
        to={adminProjectPath(selectedId)}
        onClick={() => {
          // The classic editor opens the study selected here.
          if (selectedId) setActiveProject(selectedId);
          onNavigate();
        }}
        data-testid="studio-classic-link"
        sx={{ borderRadius: '8px', flexGrow: 0 }}
      >
        <ListItemIcon sx={{ minWidth: 34 }}><ViewListOutlined fontSize="small" /></ListItemIcon>
        <ListItemText
          primary={L('Classic editor', '经典编辑器')}
          secondary={L('Build question by question', '一题一题地搭')}
          primaryTypographyProps={{ fontSize: 14, fontWeight: 600 }}
          secondaryTypographyProps={{ fontSize: 12 }}
        />
      </ListItemButton>
      </Box>
    </Box>
  );
}
