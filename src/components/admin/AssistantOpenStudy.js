import React from 'react';
import { Button } from '@mui/material';
import { OpenInNew } from '@mui/icons-material';
import { adminProjectPath, studioPathForProject } from '../../lib/adminDeepLink';

/**
 * Under a reply in which the Assistant made a copy of the study: one press opens the copy, in the
 * editor the researcher is in (Studio, or the classic editor). The address is built by the platform
 * from the copy's id, so it is never left to be copied out of the model's own sentence.
 * `study` is studyCopyFromTools(): { id, name }.
 */
export default function AssistantOpenStudy({ study, language = 'zh' }) {
  if (!study?.id) return null;
  const en = /^en/i.test(String(language || ''));
  const classic = typeof window !== 'undefined' && /^\/admin(?:\/|$)/.test(window.location?.pathname || '');
  const href = classic ? adminProjectPath(study.id) : studioPathForProject(study.id);
  return (
    <Button size="small" variant="outlined" href={href} sx={{ mb: 1, mr: 1, textTransform: 'none' }} data-testid="ai-open-study-copy"
      title={study.name || undefined} startIcon={<OpenInNew fontSize="small" />}>
      {en ? 'Open the copy' : '打开副本'}
    </Button>
  );
}
