import { useEffect, useState } from 'react';
import { getCollectingSurveyRows } from '../lib/projectManager';
import { countCollectingSurveys } from '../lib/collectingSurveys';

/**
 * Published surveys this account owns that are still open for responses.
 * Reads only this account's own rows with their release stamps
 * (getCollectingSurveyRows), never the full project list.
 */
export function useCollectingSurveyCount({ userId = null, refreshKey = '', pollMs = 60000 } = {}) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      getCollectingSurveyRows()
        .then((projects) => {
          if (!cancelled) setCount(countCollectingSurveys(projects, { userId }));
        })
        .catch(() => {
          if (!cancelled) setCount(0);
        });
    };
    load();
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(load, pollMs);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [userId, refreshKey, pollMs]);

  return count;
}
