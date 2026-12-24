import { cleanPointed } from '../pointedTargets.mjs';
import { appendEvent, createSession, findActiveProjectSession } from './sessions.mjs';
import { cleanAuthor, projectAccess } from './projectAccess.mjs';

/**
 * Comments on a study: a person on the study points at a thing on the page (the same pointing as
 * "Point it out to the AI") and leaves a note for the others. Anyone on the study can hand a
 * comment to the AI ("让 AI 改") or mark it resolved. Comments live in the study's shared
 * conversation as events of their own (never shown to the model, never a chat message), so they
 * reach everyone the same way the conversation does, and two people writing at once never
 * overwrite each other.
 */
export const COMMENT_ADD = 'comment.add';
export const COMMENT_RESOLVE = 'comment.resolve';
const MAX_TEXT = 2000;
// What a comment is about: a thing clicked on the page, words selected on it, the whole screen, or the whole study.
const COMMENT_KINDS = new Set(['thing', 'words', 'screen', 'general']);

/** The screen (and round) a comment was made on, cut down to short plain values; null when not given. */
export function cleanWhere(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.screenId == null ? '' : raw.screenId).slice(0, 80);
  const title = String(raw.title == null ? '' : raw.title).replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!id && !title) return null;
  const whole = (value, max) => Math.max(0, Math.min(max, Math.floor(Number(value)) || 0));
  const rounds = Math.max(1, whole(raw.rounds, 500));
  // The page inside one round (a step), for a screen whose rounds hold several pages.
  const steps = whole(raw.steps, 20);
  return {
    screenId: id, title, round: Math.min(whole(raw.round, 499), rounds - 1), rounds,
    ...(steps > 1 ? { step: Math.min(whole(raw.step, 19), steps - 1), steps, stepTitle: String(raw.stepTitle == null ? '' : raw.stepTitle).replace(/\s+/g, ' ').trim().slice(0, 80) } : {}),
  };
}

/** The comments still open, oldest first: { id, text, targets, author, createdAt }. */
export function openComments(events = []) {
  const open = new Map();
  for (const event of events || []) {
    if (event?.type === COMMENT_ADD && event.payload?.id && !open.has(event.payload.id)) {
      open.set(event.payload.id, {
        id: event.payload.id,
        text: String(event.payload.text || ''),
        targets: Array.isArray(event.payload.targets) ? event.payload.targets : [],
        kind: COMMENT_KINDS.has(event.payload.kind) ? event.payload.kind : 'thing',
        where: event.payload.where || null,
        author: event.payload.author || null,
        createdAt: event.created_at || event.createdAt || null,
      });
    } else if (event?.type === COMMENT_RESOLVE && event.payload?.id) {
      open.delete(event.payload.id);
    }
  }
  return [...open.values()];
}

async function studyConversation(env, userId, projectId, { access = projectAccess } = {}) {
  if (!await access(env, userId, projectId).catch(() => null)) {
    throw Object.assign(new Error('Project not found'), { status: 404, code: 'PROJECT_NOT_FOUND' });
  }
  const found = await findActiveProjectSession(env, userId, projectId);
  if (found) return found;
  return createSession(env, { userId, projectId, mode: 'designer', title: 'Comments' });
}

/** Leave a comment on the study, pointing at one or more things on its page. */
export async function addStudyComment(env, userId, { projectId, text, targets, author, kind, where }, deps = {}) {
  const words = String(text || '').trim().slice(0, MAX_TEXT);
  if (!projectId || !words) throw Object.assign(new Error('projectId and text are required'), { status: 400 });
  const session = await studyConversation(env, userId, projectId, deps);
  const comment = {
    id: `c_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
    text: words,
    targets: cleanPointed(targets).slice(0, 6),
    kind: COMMENT_KINDS.has(kind) ? kind : 'thing',
    ...(cleanWhere(where) ? { where: cleanWhere(where) } : {}),
    author: cleanAuthor(author),
  };
  await appendEvent(env, { sessionId: session.id, type: COMMENT_ADD, payload: comment });
  return { success: true, sessionId: session.id, comment };
}

/** Mark a comment resolved: `how` says whether it was handed to the AI ('ai') or just closed. */
export async function resolveStudyComment(env, userId, { projectId, commentId, how = 'resolved', author }, deps = {}) {
  if (!projectId || !commentId) throw Object.assign(new Error('projectId and commentId are required'), { status: 400 });
  const session = await studyConversation(env, userId, projectId, deps);
  await appendEvent(env, {
    sessionId: session.id,
    type: COMMENT_RESOLVE,
    payload: { id: String(commentId).slice(0, 40), how: how === 'ai' ? 'ai' : 'resolved', by: cleanAuthor(author) },
  });
  return { success: true, sessionId: session.id };
}
