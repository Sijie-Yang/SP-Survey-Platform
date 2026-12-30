import { useEffect } from 'react';
import { runPageWalk } from '../lib/pageWalkRun';

/**
 * /walk-runner: a bare page for the server's walk (worker-lib/agent/pageWalkServer.mjs). The server
 * opens it in a real browser and calls window.__spWalk(html): the same walk-through as Studio's, so
 * the two never differ. It loads no account, no study and sends nothing; the page under test runs in
 * the walk's own sandboxed frame.
 */
export default function WalkRunnerPage() {
  useEffect(() => {
    window.__spWalk = (html, options) => runPageWalk(html, options);
    return () => { delete window.__spWalk; };
  }, []);
  return <p data-testid="walk-runner" style={{ font: '14px system-ui', margin: 16 }}>SP-Survey page walk</p>;
}
