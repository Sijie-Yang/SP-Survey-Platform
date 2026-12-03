import React from 'react';
import { Button, Tooltip } from '@mui/material';
import { Download } from '@mui/icons-material';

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
