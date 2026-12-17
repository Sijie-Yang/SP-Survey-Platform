/**
 * Live progress of an Assistant run, so the researcher sees what the AI is
 * doing while it works (its thinking, its reply as it is written, how far the
 * page writer has got) instead of a bare "step 3" for a minute.
 *
 * The model streams; this turns the stream into a few `assistant.progress`
 * events: at most one every `everyMs`, each the latest state (not a delta),
 * written in order. Progress never stops or slows the run: a failed write is
 * dropped.
 */

export const PROGRESS_EVERY_MS = 1500;
const THINKING_TAIL = 240;
const REPLY_MAX = 4000;

const oneLine = (text) => String(text || '').replace(/\s+/g, ' ').trim();

/** The end of the model's thinking, from a sentence start where there is one. */
export function thinkingTail(text, max = THINKING_TAIL) {
  const flat = oneLine(text);
  if (flat.length <= max) return flat;
  const cut = flat.slice(-max);
  const start = cut.search(/(?<=[。！？.!?;；]\s?)\S/);
  return start > 0 && start < max / 2 ? cut.slice(start) : `…${cut}`;
}

/**
 * The payload for what a model call has produced so far:
 * phase 'replying' (writing its answer), 'calling' (writing a tool call) or 'thinking'.
 */
export function modelProgress(live = {}) {
  if (live.text && oneLine(live.text)) return { phase: 'replying', text: String(live.text).slice(0, REPLY_MAX) };
  if (live.toolChars > 0) return { phase: 'calling', chars: live.toolChars };
  return { phase: 'thinking', text: thinkingTail(live.thinking) };
}

/**
 * @param {(payload: object) => Promise<unknown>} write writes one progress event
 * @param {{ everyMs?: number, now?: () => number }} [options]
 */
export function createProgressReporter(write, { everyMs = PROGRESS_EVERY_MS, now = () => Date.now() } = {}) {
  let last = -Infinity;
  let waiting = null;
  let timer = null;
  let chain = Promise.resolve();
  let stopped = false;
  const send = () => {
    timer = null;
    if (stopped || !waiting) return;
    const payload = waiting;
    waiting = null;
    last = now();
    chain = chain.then(() => write(payload)).catch(() => null);
  };
  return {
    /** The latest state; sent now or when the interval is up. */
    report(payload) {
      if (stopped || !payload) return;
      waiting = payload;
      const wait = everyMs - (now() - last);
      if (wait <= 0) send();
      else if (!timer) timer = setTimeout(send, wait);
    },
    /** Drops anything not sent yet and waits for what was sent, so later events stay in order. */
    async settle() {
      if (timer) clearTimeout(timer);
      timer = null;
      waiting = null;
      await chain;
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
      waiting = null;
    },
  };
}
