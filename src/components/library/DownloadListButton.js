import React from 'react';
import { Button, Tooltip } from '@mui/material';
import { Download } from '@mui/icons-material';

/**
 * The row of small buttons under a library page's title (/templates, /papers).
 * Wide screens: one wrapping row. Phones: two equal columns, so the buttons
 * line up instead of each taking its own width.
 */
export const LIBRARY_ACTIONS_SX = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 1,
  mb: 2,
  '@media (max-width: 599.95px)': {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    width: '100%',
    '& .MuiButton-root': { width: '100%', minHeight: 40, lineHeight: 1.25, px: 1 },
  },
};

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
