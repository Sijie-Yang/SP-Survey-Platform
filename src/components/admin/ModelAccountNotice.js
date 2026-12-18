import React from 'react';
import { Button, Stack, Typography } from '@mui/material';
import { uiPair } from '../../lib/uiLanguages';
import { modelAccountText, providerAccountPages } from '../../lib/modelAccountError';

/**
 * A run that failed because of the researcher's own model account (no credit
 * left, a wrong key, a rate cap), said in plain words in the interface
 * language, with the ways out: the free platform model (sends the same
 * request again with it) and the provider's own top-up or key page.
 * The buttons show only under the latest message.
 */
export default function ModelAccountNotice({
  account,
  language = 'zh',
  latest = false,
  modelOptions = [],
  lastRequest = '',
  disabled = false,
  onRouteChange,
  onSendMessage,
}) {
  const L = (en, zh) => uiPair(language, en, zh);
  const free = account?.shared ? null : modelOptions.find((option) => option.shared);
  const pages = providerAccountPages(account?.provider);
  const page = account?.kind === 'key' ? pages.keys : (account?.kind === 'credits' ? pages.billing : '');
  const retryWithFree = () => {
    if (!free) return;
    const effort = free.defaultEffort || (free.reasoningEfforts ? Object.keys(free.reasoningEfforts)[0] : '') || '';
    onRouteChange?.(free.value);
    if (lastRequest) onSendMessage?.({ message: lastRequest, route: free.value, effort });
  };
  return (
    <>
      <Typography variant="body2" data-testid="ai-model-account" sx={{ whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>
        {modelAccountText(account, L, { hasFree: Boolean(free) })}
      </Typography>
      {latest && (free || (!account?.shared && page)) ? (
        <Stack direction="row" useFlexGap sx={{ mt: 1, flexWrap: 'wrap', gap: 1 }}>
          {free ? (
            <Button
              size="small"
              variant="contained"
              disableElevation
              disabled={disabled}
              data-testid="ai-model-account-free"
              onClick={retryWithFree}
              sx={{ textTransform: 'none' }}
            >
              {lastRequest
                ? L('Use the free model and send again', '换成免费模型，重新发送')
                : L('Use the free model', '换成免费模型')}
            </Button>
          ) : null}
          {!account?.shared && page ? (
            <Button
              size="small"
              variant="outlined"
              href={page}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="ai-model-account-page"
              sx={{ textTransform: 'none' }}
            >
              {account.kind === 'key'
                ? L(`Check the key at ${pages.name}`, `去 ${pages.name} 检查钥匙`)
                : L(`Top up at ${pages.name}`, `去 ${pages.name} 充值`)}
            </Button>
          ) : null}
        </Stack>
      ) : null}
    </>
  );
}
