import React from 'react';
import { Button, Tooltip } from '@mui/material';
import { Download } from '@mui/icons-material';

const PHONE = '@media (max-width: 599.95px)';

/**
 * The row of small buttons under a library page's title (/templates, /papers).
 * Wide screens: one wrapping row. Phones: two equal columns; a button whose
 * text is too long for half the row takes a whole row (libraryActionSx), and
 * the short ones pair up, so no button text breaks onto a second line.
 */
export const LIBRARY_ACTIONS_SX = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 1,
  mb: 2,
  [PHONE]: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gridAutoFlow: 'row dense',
    width: '100%',
    '& .MuiButton-root': { width: '100%', minHeight: 40, px: 1, whiteSpace: 'nowrap' },
  },
};

// Half a phone row holds about 18 Latin letters next to an icon; a Chinese,
// Japanese or Korean character is about twice as wide as a Latin letter.
const HALF_ROW_UNITS = 18;

export function labelWidthUnits(label) {
  return [...String(label || '')].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e7f ? 2 : 1), 0);
}

/** sx for one button in LIBRARY_ACTIONS_SX: a long label gets the whole row on phones. */
export function libraryActionSx(label, sx = {}) {
  return labelWidthUnits(label) > HALF_ROW_UNITS ? { ...sx, [PHONE]: { gridColumn: '1 / -1' } } : sx;
}

/** "Download list" next to "Add a paper": the whole library with its tags as one CSV. */
export default function DownloadListButton({ zh, count, disabled, onDownload, sx, ...rest }) {
  return (
    <Tooltip title={zh ? `下载全部 ${count ?? ''} 条和标签（CSV，可用 Excel 打开）` : `Download all ${count ?? ''} entries with their tags (CSV, opens in Excel)`}>
      <span>
        <Button variant="outlined" size="small" startIcon={<Download />} disabled={disabled} onClick={onDownload} sx={sx} {...rest}>
          {zh ? '下载列表' : 'Download list'}
        </Button>
      </span>
    </Tooltip>
  );
}
