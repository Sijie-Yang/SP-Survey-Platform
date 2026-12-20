/**
 * A study's AI conversation is shared by the people working on the study (its owner and the
 * people the owner invited). These helpers are what the chat needs to follow a run that someone
 * else started: which run is going on, who sent it, and the plain words shown meanwhile.
 */

const ACTIVE = new Set(['queued', 'running', 'awaiting_approval']);
// A run row that has not moved for this long is not waited for (the server ends such runs).
const STALE_MS = 20 * 60 * 1000;

/** The run going on in the conversation now (newest first in `runs`), or null. */
export function activeRunIn(runs, now = Date.now()) {
  for (const run of runs || []) {
    if (!run || !ACTIVE.has(run.status)) continue;
    if (run.status === 'running' && run.lease_expires_at && Date.parse(run.lease_expires_at) < now) continue;
    const since = Date.parse(run.updated_at || run.started_at || run.created_at || '');
    if (Number.isFinite(since) && now - since > STALE_MS) continue;
    return run;
  }
  return null;
}

/** The name on the message that started this run (the sender), or ''. */
export function runSenderName(messages, runId) {
  if (!runId) return '';
  for (const message of messages || []) {
    if (message?.role !== 'user') continue;
    const id = message.runId || message.metadata?.runId;
    if (id === runId && message.metadata?.author?.name) return message.metadata.author.name;
  }
  return '';
}

/** The line shown while another person's message is being worked on. */
export function othersRunStatus(name, pair) {
  const who = String(name || '').trim();
  return who
    ? pair(`AI is working on ${who}'s message…`, `AI 正在处理 ${who} 的消息…`)
    : pair('AI is working on a message from someone on this study…', 'AI 正在处理协作者的消息…');
}

/** Whether a message in the chat is someone else's (it carries a sender that is not this person). */
export function isOthersMessage(message, currentUserId) {
  const author = message?.metadata?.author;
  return Boolean(author?.id && currentUserId && author.id !== currentUserId);
}

/** A queued message's sender label, and whether this person may take it back (only their own). */
export function queuedItemView(item, currentUserId) {
  const mine = !item?.user_id || !currentUserId || item.user_id === currentUserId;
  return { mine, name: mine ? '' : String(item?.author?.name || '') };
}

/** Where a comment points, in a few words (the same labels as "Point it out to the AI"). */
export function commentWhere(comment, label, language = 'zh') {
  const targets = Array.isArray(comment?.targets) ? comment.targets : [];
  if (!targets.length || typeof label !== 'function') return '';
  return targets.map((target) => label(target, language)).join(/^en/i.test(String(language || '')) ? ', ' : ' ');
}
