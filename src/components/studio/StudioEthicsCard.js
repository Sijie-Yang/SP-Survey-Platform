import React, { useState } from 'react';
import { Box, Button, Typography } from '@mui/material';
import { GavelOutlined } from '@mui/icons-material';
import EthicsPackDialog from '../admin/EthicsPackDialog';
import { readEthicsApproval } from '../../lib/ethicsPack';
import { StudioCard, useL } from './studioUi';

/**
 * Ethics: one button that opens the application pack export and the place to
 * record the committee's approval. Shows the recorded approval, if any.
 */
export default function StudioEthicsCard({ project, config, onSaveConfig }) {
  const L = useL();
  const [open, setOpen] = useState(false);
  const approval = readEthicsApproval(config);
  return (
    <StudioCard title={L('Ethics', '伦理审批')} data-testid="studio-ethics">
      {approval ? (
        <Box sx={{ mb: 1.5 }}>
          <Typography variant="body2" color="text.secondary">{L('Approval you recorded:', '你登记的批准：')}</Typography>
          <Typography variant="body2" data-testid="studio-ethics-approval">
            {[approval.committee, approval.reference].filter(Boolean).join(' · ')}
          </Typography>
        </Box>
      ) : (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {L('Need ethics approval before you send the link? Export the application documents, written from this survey.', '发链接前需要过伦理审批？一键导出申请材料，内容按这份问卷自动生成。')}
        </Typography>
      )}
      <Button size="small" variant="outlined" startIcon={<GavelOutlined />} onClick={() => setOpen(true)}>
        {approval ? L('Ethics documents and approval', '申请材料与批准号') : L('Export application documents', '导出申请材料')}
      </Button>
      <EthicsPackDialog
        open={open}
        onClose={() => setOpen(false)}
        project={project}
        config={config}
        onSaveApproval={(value) => onSaveConfig({ ethics: value }, { quiet: true })}
      />
    </StudioCard>
  );
}
