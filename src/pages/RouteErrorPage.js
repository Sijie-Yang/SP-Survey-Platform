import React, { useEffect, useState } from 'react';
import { useRouteError } from 'react-router-dom';
import { isChunkLoadError, recoverFromChunkError, refetchPastCache } from '../lib/chunkRecovery';

/**
 * Shown when a page of the app could not be shown at all.
 *
 * Kept free of anything that is loaded on demand, and of the app's own contexts: it is the page
 * for when those failed. A part of the app that did not load is fetched again and the page
 * reloaded by itself, once (src/lib/chunkRecovery.js); only when that did not help does the
 * visitor see this page, in plain words, with a button.
 */
function interfaceIsChinese() {
  try {
    const stored = window.localStorage.getItem('sp-survey-language');
    if (stored) return /^zh/i.test(stored);
  } catch { /* fall through */ }
  return /^zh/i.test(String(typeof navigator !== 'undefined' ? navigator.language : ''));
}

export default function RouteErrorPage() {
  const error = useRouteError();
  const loadFailed = isChunkLoadError(error);
  // While the automatic reload is being tried nothing is shown: the page is about to be replaced.
  const [trying, setTrying] = useState(loadFailed);
  useEffect(() => {
    let live = true;
    if (!loadFailed) return undefined;
    recoverFromChunkError(error).then((reloading) => { if (live && !reloading) setTrying(false); });
    return () => { live = false; };
  }, [error, loadFailed]);
  useEffect(() => { if (error) console.error('[route error]', error); }, [error]);

  if (trying) return <div role="status" aria-busy="true" style={{ minHeight: '60vh' }} />;
  const zh = interfaceIsChinese();
  const title = loadFailed
    ? (zh ? '页面没有加载完整' : 'The page did not load completely')
    : (zh ? '这个页面出错了' : 'Something went wrong on this page');
  const body = loadFailed
    ? (zh
      ? '网站可能刚刚更新过，重新加载一次通常就好。已保存的内容不受影响。'
      : 'The site may have just been updated. Reloading once usually fixes it; what you have saved is not affected.')
    : (zh
      ? '重新加载一次通常就好，已保存的内容不受影响。如果还是这样，请把下面这行字发给我们。'
      : 'Reloading once usually fixes it; what you have saved is not affected. If it stays like this, please send us the line below.');
  const detail = String(error?.message || error?.statusText || error || '').slice(0, 300);
  return (
    <div role="alert" data-testid="route-error" style={{ maxWidth: 600, margin: '12vh auto', padding: '0 24px', fontFamily: 'system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif', color: '#1f2933', textAlign: 'center' }}>
      <h1 style={{ fontSize: 22, fontWeight: 700, margin: '0 0 12px' }}>{title}</h1>
      <p style={{ fontSize: 15, lineHeight: 1.7, color: '#52606d', margin: '0 0 24px' }}>{body}</p>
      <button
        type="button"
        onClick={() => { (loadFailed ? refetchPastCache(error) : Promise.resolve()).finally(() => window.location.reload()); }}
        style={{ fontSize: 15, fontWeight: 600, padding: '10px 22px', borderRadius: 8, border: 0, background: '#1f2933', color: '#fff', cursor: 'pointer' }}
      >
        {zh ? '重新加载' : 'Reload'}
      </button>
      {!loadFailed && detail ? (
        <p style={{ fontSize: 12, color: '#9aa5b1', margin: '28px 0 0', wordBreak: 'break-word' }}>{detail}</p>
      ) : null}
    </div>
  );
}
