import React, { useEffect, useState } from 'react';
import { Avatar, Box, Divider, IconButton, ListItemIcon, ListItemText, Menu, MenuItem, Tooltip, Typography } from '@mui/material';
import { AdminPanelSettings, HubOutlined, Logout, SpaceDashboardOutlined } from '@mui/icons-material';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useRegion } from '../../contexts/RegionContext';
import { uiPair } from '../../lib/uiLanguages';

/**
 * The signed-in researcher's account, at the right end of the site's top bar
 * (so it is on every page, Studio included): who is signed in, the pages that
 * belong to the account rather than to one study, and sign out.
 */
export default function AccountMenu() {
  const { user, logout } = useAuth();
  const { t, language } = useRegion();
  const location = useLocation();
  const [anchor, setAnchor] = useState(null);
  const [admin, setAdmin] = useState(false);
  const email = user?.email || '';

  // Asked when the menu is first opened; the check's code is not loaded with every page.
  const opened = !!anchor;
  useEffect(() => {
    if (!user || !opened) return undefined;
    let cancelled = false;
    import('../../lib/templateManager')
      .then((lib) => lib.checkIsAdmin())
      .then((ok) => { if (!cancelled) setAdmin(!!ok); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [user, opened]);

  if (!user) return null;
  const label = uiPair(language, 'Account', '账号');
  const close = () => setAnchor(null);
  const page = (to, icon, primary, secondary, testId) => (
    // `from`: the account pages offer the way back to where the researcher was.
    <MenuItem component={RouterLink} to={to} state={{ from: `${location.pathname}${location.search}` }} onClick={close} data-testid={testId}>
      <ListItemIcon>{icon}</ListItemIcon>
      <ListItemText primary={primary} secondary={secondary} />
    </MenuItem>
  );

  return (
    <>
      <Tooltip title={label}>
        <IconButton
          onClick={(event) => setAnchor(event.currentTarget)}
          aria-label={label}
          aria-controls={anchor ? 'account-menu' : undefined}
          aria-haspopup="true"
          aria-expanded={anchor ? 'true' : undefined}
          data-testid="account-menu-button"
          size="small"
          sx={{ flexShrink: 0, p: 0.25 }}
        >
          <Avatar sx={{ width: 32, height: 32, fontSize: 15, fontWeight: 700, bgcolor: 'primary.main' }}>
            {(email.trim()[0] || '?').toUpperCase()}
          </Avatar>
        </IconButton>
      </Tooltip>
      <Menu
        id="account-menu"
        anchorEl={anchor}
        open={!!anchor}
        onClose={close}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        PaperProps={{ sx: { mt: 1, minWidth: 250, maxWidth: 'calc(100vw - 24px)' } }}
      >
        <Box sx={{ px: 2, pt: 0.5, pb: 1 }} data-testid="account-menu-email">
          <Typography variant="caption" color="text.secondary" component="div">{t.signedInAs}</Typography>
          <Typography variant="body2" noWrap sx={{ fontWeight: 600 }}>{email}</Typography>
        </Box>
        <Divider />
        {page('/studio', <SpaceDashboardOutlined fontSize="small" />, uiPair(language, 'Studio', '工作台'), uiPair(language, 'My studies', '我的研究'), 'account-menu-studio')}
        {page('/admin/integrations', <HubOutlined fontSize="small" />, t.integTitle, uiPair(language, 'Models and keys, connect your own AI', '模型和密钥、连接你自己的 AI'), 'account-menu-integrations')}
        {admin && page('/admin-dashboard', <AdminPanelSettings fontSize="small" />, t.adminDashboard, t.templatesAndProjects, 'account-menu-admin')}
        <Divider />
        <MenuItem onClick={() => { close(); logout(); }} data-testid="account-menu-signout">
          <ListItemIcon><Logout fontSize="small" /></ListItemIcon>
          <ListItemText primary={t.signOut} />
        </MenuItem>
      </Menu>
    </>
  );
}
