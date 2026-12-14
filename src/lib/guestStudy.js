/**
 * The homepage prompt box, for visitors who are not signed in: what they asked
 * for and the page the AI wrote, kept in this browser until they sign in. Then
 * Studio takes it once: a page is imported into a new study (the same check as
 * any upload), a description alone is written by the AI as usual.
 */

const KEY = 'spGuestStudy';
// Kept a day: long enough to sign up later, short enough not to surprise anyone.
const KEEP_MS = 24 * 60 * 60 * 1000;

export const TRY_PATH = '/try';

function storage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** @param {{ prompt: string, html?: string, reply?: string, turns?: { role: 'user'|'ai', text: string }[] }} study */
export function saveGuestStudy(study, now = Date.now()) {
  const store = storage();
  const prompt = String(study?.prompt || '').trim();
  if (!store || !prompt) return;
  try {
    store.setItem(KEY, JSON.stringify({ prompt, html: study.html || '', reply: study.reply || '', turns: Array.isArray(study.turns) ? study.turns.slice(-40) : [], at: now }));
  } catch {
    // Full or blocked storage: the visitor just has to describe it again after signing in.
  }
}

export function peekGuestStudy(now = Date.now()) {
  const store = storage();
  if (!store) return null;
  try {
    const saved = JSON.parse(store.getItem(KEY) || 'null');
    if (!saved?.prompt || !(now - Number(saved.at) < KEEP_MS)) return null;
    return {
      prompt: String(saved.prompt),
      html: String(saved.html || ''),
      reply: String(saved.reply || ''),
      turns: Array.isArray(saved.turns) ? saved.turns.filter((t) => t && typeof t.text === 'string') : [],
    };
  } catch {
    return null;
  }
}

/** Read it once: later visits to Studio do not import it again. */
export function takeGuestStudy(now = Date.now()) {
  const saved = peekGuestStudy(now);
  clearGuestStudy();
  return saved;
}

export function clearGuestStudy() {
  try { storage()?.removeItem(KEY); } catch { /* nothing to clear */ }
}

/** Sign-up page that comes back to Studio, where the saved study is taken. */
export const GUEST_SIGNUP_PATH = `/login?signup=1&next=${encodeURIComponent('/studio')}`;
