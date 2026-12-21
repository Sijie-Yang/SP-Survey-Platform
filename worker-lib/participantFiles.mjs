/**
 * Files a participant saves from a study page (a photo, a recording, a GPS file):
 *   POST /api/participant-files       the file's bytes as the body; who sends it in headers
 *   GET  /api/participant-files?project=<id>&file=<id>
 *        the researcher (signed in, owner or collaborator: the database decides) or the
 *        participant who saved it (same headers as the upload) reads it back.
 *
 * The participant is known by the secret token their browser holds (supabase/participant_progress.sql):
 * the database checks it, binding it on first use. Files go to storage under
 * `_participant-files/<project>/<random id>/`, never into the study's image library, and each
 * file is listed as a row of the participant's records (list "_files"), so the researcher sees
 * whose file it is and when it came.
 */

export const PARTICIPANT_FILE_PREFIX = '_participant-files/';
export const PARTICIPANT_FILE_MAX_BYTES = 50 * 1024 * 1024;
export const PARTICIPANT_FILE_MAX_COUNT = 500;

const HEADER = {
  project: 'x-sp-project',
  participant: 'x-sp-participant',
  token: 'x-sp-token',
  name: 'x-sp-file-name',
  label: 'x-sp-file-label',
};

function reply(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function decodeHeader(value) {
  try { return decodeURIComponent(String(value || '')); } catch { return String(value || ''); }
}

/** A file name safe for a storage key: letters, digits, dot, dash, underscore; never empty. */
export function safeFileName(name, type = '') {
  const base = String(name || '').split(/[\\/]/).pop().normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/^[._]+/, '').slice(-80);
  if (base && /\.[A-Za-z0-9]{1,8}$/.test(base)) return base;
  const ext = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'video/mp4': 'mp4', 'application/json': 'json', 'text/csv': 'csv', 'application/gpx+xml': 'gpx' })[String(type).split(';')[0]] || 'bin';
  return `${base || 'file'}.${ext}`;
}

function who(request) {
  const h = request.headers;
  return {
    projectId: decodeHeader(h.get(HEADER.project)).slice(0, 256),
    participantId: decodeHeader(h.get(HEADER.participant)).slice(0, 200),
    token: decodeHeader(h.get(HEADER.token)).slice(0, 200),
  };
}

/**
 * deps (bound in worker.js; plain functions here so tests need no network):
 *   tokenOk(projectId, participantId, token) → boolean
 *   countFiles(projectId, participantId) → number
 *   addFileRecord(projectId, participantId, item) → void
 *   findFileForResearcher(accessToken, projectId, fileId) → item | null   (RLS decides)
 *   findFileForParticipant(projectId, participantId, fileId) → item | null
 *   researcherToken(request) → access token of a signed-in user, or null
 *   put(key, body, type), get(key) → { body, contentType } | null, remove(key)
 *   newId() → string
 */
export async function handleParticipantFiles(request, deps) {
  const url = new URL(request.url);
  if (url.pathname !== '/api/participant-files') return null;

  if (request.method === 'POST') {
    const { projectId, participantId, token } = who(request);
    if (!projectId || !participantId || token.length < 20) return reply({ ok: false, error: 'missing_participant' }, 400);
    const length = Number(request.headers.get('content-length') || 0);
    if (length > PARTICIPANT_FILE_MAX_BYTES) return reply({ ok: false, error: 'too_large', maxBytes: PARTICIPANT_FILE_MAX_BYTES }, 413);
    if (!(await deps.tokenOk(projectId, participantId, token))) return reply({ ok: false, error: 'not_allowed' }, 403);
    if ((await deps.countFiles(projectId, participantId)) >= PARTICIPANT_FILE_MAX_COUNT) {
      return reply({ ok: false, error: 'too_many', maxCount: PARTICIPANT_FILE_MAX_COUNT }, 429);
    }
    const bytes = await request.arrayBuffer();
    if (!bytes.byteLength) return reply({ ok: false, error: 'empty' }, 400);
    if (bytes.byteLength > PARTICIPANT_FILE_MAX_BYTES) return reply({ ok: false, error: 'too_large', maxBytes: PARTICIPANT_FILE_MAX_BYTES }, 413);
    const type = String(request.headers.get('content-type') || 'application/octet-stream').split(';')[0].slice(0, 100);
    const name = safeFileName(decodeHeader(request.headers.get(HEADER.name)), type);
    const label = decodeHeader(request.headers.get(HEADER.label)).slice(0, 200);
    const id = deps.newId();
    const key = `${PARTICIPANT_FILE_PREFIX}${projectId}/${id}/${name}`;
    await deps.put(key, bytes, type);
    const item = { id, name, type, size: bytes.byteLength, key, ...(label ? { label } : {}) };
    try {
      await deps.addFileRecord(projectId, participantId, item);
    } catch (err) {
      // Not listed means nobody would ever find it: do not keep it.
      await deps.remove(key).catch(() => {});
      throw err;
    }
    return reply({ ok: true, file: { id, name, type, size: bytes.byteLength, ...(label ? { label } : {}) } });
  }

  if (request.method === 'GET') {
    const projectId = String(url.searchParams.get('project') || '').slice(0, 256);
    const fileId = String(url.searchParams.get('file') || '').slice(0, 100);
    if (!projectId || !/^[A-Za-z0-9-]{8,100}$/.test(fileId)) return reply({ ok: false, error: 'bad_request' }, 400);
    let item = null;
    const access = await deps.researcherToken(request);
    if (access) {
      item = await deps.findFileForResearcher(access, projectId, fileId);
    } else {
      const p = who(request);
      if (p.projectId !== projectId || !p.participantId || !(await deps.tokenOk(projectId, p.participantId, p.token))) {
        return reply({ ok: false, error: 'not_allowed' }, 403);
      }
      item = await deps.findFileForParticipant(projectId, p.participantId, fileId);
    }
    // The key must be this study's file: a record can only point inside its own study's folder.
    if (!item?.key || !String(item.key).startsWith(`${PARTICIPANT_FILE_PREFIX}${projectId}/${fileId}/`)) {
      return reply({ ok: false, error: 'not_found' }, 404);
    }
    const obj = await deps.get(item.key);
    if (!obj) return reply({ ok: false, error: 'not_found' }, 404);
    return new Response(obj.body, {
      status: 200,
      headers: {
        'content-type': obj.contentType || item.type || 'application/octet-stream',
        'content-disposition': `inline; filename="${String(item.name || 'file').replace(/"/g, '')}"`,
        'cache-control': 'private, max-age=3600',
      },
    });
  }

  return reply({ ok: false, error: 'method_not_allowed' }, 405);
}

/** The deps above, over the database's REST API and the storage backend. */
export function participantFileDeps(env, { supabaseRest, backend, researcherToken }) {
  const eq = (v) => `eq.${encodeURIComponent(v)}`;
  return {
    researcherToken,
    newId: () => crypto.randomUUID(),
    tokenOk: async (projectId, participantId, token) => {
      const ok = await supabaseRest(env, {
        path: '/rest/v1/rpc/participant_token_ok',
        method: 'POST',
        serviceRole: true,
        body: { p_project_id: projectId, p_participant_id: participantId, p_token: token },
      });
      return ok === true;
    },
    countFiles: async (projectId, participantId) => {
      const rows = await supabaseRest(env, {
        path: '/rest/v1/participant_records',
        serviceRole: true,
        query: `?select=id&project_id=${eq(projectId)}&participant_id=${eq(participantId)}&list=eq._files&limit=${PARTICIPANT_FILE_MAX_COUNT + 1}`,
      });
      return Array.isArray(rows) ? rows.length : 0;
    },
    addFileRecord: async (projectId, participantId, item) => {
      await supabaseRest(env, {
        path: '/rest/v1/participant_records',
        method: 'POST',
        serviceRole: true,
        prefer: 'return=minimal',
        body: { project_id: projectId, participant_id: participantId, list: '_files', item },
      });
    },
    findFileForResearcher: async (accessToken, projectId, fileId) => {
      const rows = await supabaseRest(env, {
        path: '/rest/v1/participant_records',
        accessToken,
        query: `?select=item&project_id=${eq(projectId)}&list=eq._files&item->>id=${eq(fileId)}&limit=1`,
      });
      return Array.isArray(rows) && rows[0] ? rows[0].item : null;
    },
    findFileForParticipant: async (projectId, participantId, fileId) => {
      const rows = await supabaseRest(env, {
        path: '/rest/v1/participant_records',
        serviceRole: true,
        query: `?select=item&project_id=${eq(projectId)}&participant_id=${eq(participantId)}&list=eq._files&item->>id=${eq(fileId)}&limit=1`,
      });
      return Array.isArray(rows) && rows[0] ? rows[0].item : null;
    },
    put: (key, body, type) => backend.put(key, body, type),
    get: (key) => backend.get(key),
    remove: (key) => backend.delete([key]),
  };
}
