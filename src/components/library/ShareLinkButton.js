import React, { useState } from 'react';
import { IconButton, Tooltip } from '@mui/material';
import { Share } from '@mui/icons-material';
import { uiPair } from '../../lib/uiLanguages';
import { useRegion } from '../../contexts/RegionContext';
import SharePosterDialog from './SharePosterDialog';

/**
 * Small share icon on a library entry: opens the share box (copy the link, or a QR-code
 * picture for WeChat). The tooltip says what the link opens.
 * `poster`: { byline, badge, imageUrl, scanLabel } for the picture; the title comes from `title`.
 */
export default function ShareLinkButton({ url, title, what, poster, heading, fileName, sx, 'data-testid': testId = 'share-link' }) {
  const { language } = useRegion();
  const L = (en, zh) => uiPair(language, en, zh);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tooltip title={what || L('Share', '分享')}>
        <IconButton
          size="small"
          onClick={(event) => { event.stopPropagation(); setOpen(true); }}
          aria-label={L('Share', '分享')}
          data-testid={testId}
          data-url={url}
          sx={{ color: 'text.secondary', '&:hover': { color: 'primary.main' }, ...sx }}
        >
          <Share fontSize="small" />
        </IconButton>
      </Tooltip>
      {open && (
        <SharePosterDialog
          open
          onClose={() => setOpen(false)}
          url={url}
          heading={heading}
          fileName={fileName}
          poster={{ ...poster, title }}
        />
      )}
    </>
  );
}
