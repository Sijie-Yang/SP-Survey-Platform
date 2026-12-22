import React, { useState } from 'react';
import { IconButton, Tooltip } from '@mui/material';
import { Share } from '@mui/icons-material';
import { uiPair } from '../../lib/uiLanguages';
import { useRegion } from '../../contexts/RegionContext';
import { shareOrCopy } from '../../lib/libraryLinks';

/**
 * Small share icon on a library entry: copies its link (phones: the share sheet).
 * The tooltip says what the link opens, and then that it was copied.
 */
export default function ShareLinkButton({ url, title, what, sx, 'data-testid': testId = 'share-link' }) {
  const { language } = useRegion();
  const L = (en, zh) => uiPair(language, en, zh);
  const [state, setState] = useState('');
  const tip = state === 'copied'
    ? L('Link copied', '链接已复制')
    : state === 'failed'
      ? `${L('Could not copy. The link:', '没能复制，链接是：')} ${url}`
      : (what || L('Copy link to share', '复制分享链接'));
  return (
    <Tooltip title={tip} onClose={() => setTimeout(() => setState(''), 200)}>
      <IconButton
        size="small"
        onClick={async (event) => {
          event.stopPropagation();
          const result = await shareOrCopy({ url, title });
          setState(result === 'copied' || result === 'failed' ? result : '');
        }}
        aria-label={L('Share', '分享')}
        data-testid={testId}
        data-url={url}
        sx={{ color: state === 'copied' ? 'success.main' : 'text.secondary', '&:hover': { color: 'primary.main' }, ...sx }}
      >
        <Share fontSize="small" />
      </IconButton>
    </Tooltip>
  );
}
