import { supabaseRest } from '../../supabaseUserClient.mjs';

/**
 * Who may use a study's AI conversation: its owner and the people the owner invited
 * (project_collaborators, the same list the editor's "invite" button fills).
 *
 * Returns { ownerId, role: 'owner' | 'collaborator' } or null when this person is neither.
 * When the study row cannot be read here (an older database, a failed read) the person is
 * taken as its owner, as before collaborators existed: the reads that follow are filtered by
 * that id, so nobody reaches another person's study that way.
 */
export async function projectAccess(env, userId, projectId, { rest = supabaseRest } = {}) {
  if (!userId || !projectId) return null;
  let rows;
  try {
    rows = await rest(env, {
      path: '/rest/v1/projects',
      serviceRole: true,
      query: `?id=eq.${encodeURIComponent(projectId)}&select=user_id&limit=1`,
    });
  } catch {
    return { ownerId: userId, role: 'owner' };
  }
  const ownerId = Array.isArray(rows) ? rows[0]?.user_id : null;
  if (!ownerId) return { ownerId: userId, role: 'owner' };
  if (ownerId === userId) return { ownerId, role: 'owner' };
  try {
    const members = await rest(env, {
      path: '/rest/v1/project_collaborators',
      serviceRole: true,
      query: `?project_id=eq.${encodeURIComponent(projectId)}&user_id=eq.${encodeURIComponent(userId)}&select=user_id&limit=1`,
    });
    if (Array.isArray(members) && members.length) return { ownerId, role: 'collaborator' };
  } catch {
    // No collaborators table: only the owner.
  }
  return null;
}

/** The name shown beside a message in a shared conversation: what the person set, else their email's name. */
export function authorOf(user) {
  if (!user?.id) return null;
  const meta = user.user_metadata && typeof user.user_metadata === 'object' ? user.user_metadata : {};
  const named = [meta.display_name, meta.full_name, meta.name].find((value) => typeof value === 'string' && value.trim());
  const email = typeof user.email === 'string' ? user.email : '';
  const name = (named || email.split('@')[0] || '').trim().slice(0, 60);
  return { id: user.id, name };
}

/** An author object as it was stored: id + name only, both strings. */
export function cleanAuthor(value) {
  if (!value || typeof value !== 'object' || typeof value.id !== 'string' || !value.id) return null;
  return { id: value.id.slice(0, 80), name: String(value.name || '').slice(0, 60) };
}

const ACTIVE = new Set(['queued', 'running', 'awaiting_approval']);
// A run row that says it is still going but has not moved for this long is not waited for.
const STALE_MS = 20 * 60 * 1000;

/**
 * The run that is going on in this conversation now (anyone's), or null. A message sent
 * while one is going waits behind it, so two people's requests never change the study at once.
 */
export function activeRunOf(runs, now = Date.now()) {
  for (const run of runs || []) {
    if (!run || !ACTIVE.has(run.status)) continue;
    if (run.status === 'running' && run.lease_expires_at && Date.parse(run.lease_expires_at) < now) continue;
    const since = Date.parse(run.updated_at || run.started_at || run.created_at || '');
    if (Number.isFinite(since) && now - since > STALE_MS) continue;
    return run;
  }
  return null;
}
