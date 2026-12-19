import React, { useState } from 'react';
import { Box, Button, Typography } from '@mui/material';
import { DownloadOutlined } from '@mui/icons-material';
import { supabase } from '../../lib/supabase';
import { downloadStudioResults } from '../../lib/studioResults';
import { recordUserStep } from '../../lib/userSteps';

/** The survey as the study has it now: the download needs its settings (what counts as a response). */
async function loadStudyConfig(projectId) {
  if (!supabase || !projectId) return {};
  const { data, error } = await supabase.from('projects').select('survey_config,survey_config_draft').eq('id', projectId).maybeSingle();
  if (error) throw new Error(error.message || String(error));
  return data?.survey_config_draft || data?.survey_config || {};
}

/**
 * With a reply in which the Assistant offered the study's data: one press downloads it. It is the same
 * download as the Results tab's own button, built in this browser with the researcher's own sign-in at
 * the moment of the press, so the conversation never holds a link to the data.
 * `download` is dataDownloadFromTools(): { responses } (responses may be null when not counted).
 * `load` and `run` can be replaced in tests.
 */
export default function AssistantDownloadData({ download, project, language = 'zh', load = loadStudyConfig, run = downloadStudioResults }) {
  const [state, setState] = useState('idle');
  const [error, setError] = useState('');
  if (!download || !project?.id) return null;
  const en = /^en/i.test(String(language || ''));
  const press = async () => {
    setState('busy');
    setError('');
    try {
      const config = await load(project.id);
      await run({ project, config });
      recordUserStep('export');
      setState('done');
    } catch (err) {
      setState('idle');
      setError(en ? `The data could not be downloaded: ${err?.message || err}` : `下载数据失败：${err?.message || err}`);
    }
  };
  const label = state === 'busy'
    ? (en ? 'Preparing…' : '正在准备…')
    : (en ? 'Download data' : '下载数据');
  return (
    <Box sx={{ mb: 1 }}>
      <Button size="small" variant="outlined" onClick={press} disabled={state === 'busy'} sx={{ mr: 1, textTransform: 'none' }}
        data-testid="ai-download-data" startIcon={<DownloadOutlined fontSize="small" />}>
        {label}
      </Button>
      {state === 'done' ? (
        <Typography component="span" variant="caption" color="text.secondary" data-testid="ai-download-data-done">
          {en ? 'Downloaded. Look in your downloads folder.' : '已下载，请到“下载”文件夹里找。'}
        </Typography>
      ) : null}
      {error ? (
        <Typography variant="caption" color="error" sx={{ display: 'block', mt: 0.5 }} data-testid="ai-download-data-error">{error}</Typography>
      ) : null}
    </Box>
  );
}
