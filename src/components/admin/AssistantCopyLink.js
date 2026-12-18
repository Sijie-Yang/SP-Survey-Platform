import React, { useState } from 'react';
import { Button, Tooltip } from '@mui/material';
import { CheckCircle, ContentCopy } from '@mui/icons-material';

/**
 * Under a reply in which the Assistant set up recruitment or the short link: one press copies the
 * link exactly as the platform built it. The link for a recruitment platform carries placeholders
 * ({{%PROLIFIC_PID%}}) that must arrive unchanged, so it is never left to be copied out of the
 * model's own sentence.
 * `link` is linkToCopyFromTools(): { url, kind: 'platform' | 'short', platform }.
 */
export default function AssistantCopyLink({ link, language = 'zh' }) {
  const [copied, setCopied] = useState(false);
  if (!link?.url) return null;
  const en = /^en/i.test(String(language || ''));
  const name = { prolific: 'Prolific', connect: 'CloudResearch Connect' }[link.platform] || '';
  const label = link.kind === 'short'
    ? (en ? 'Copy the short link' : '复制短链接')
    : name
      ? (en ? `Copy the link for ${name}` : `复制贴到 ${name} 的链接`)
      : (en ? 'Copy the link for the panel' : '复制给招募平台的链接');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // The link is also written out in the reply.
    }
  };
  return (
    <Tooltip title={link.url} placement="top-start">
      <Button size="small" variant="outlined" sx={{ mb: 1, mr: 1, textTransform: 'none' }} data-testid="ai-copy-link" onClick={copy}
        startIcon={copied ? <CheckCircle color="success" fontSize="small" /> : <ContentCopy fontSize="small" />}>
        {copied ? (en ? 'Copied' : '已复制') : label}
      </Button>
    </Tooltip>
  );
}
