import { supabaseRest } from '../../supabaseUserClient.mjs';
import { appendEvent, savedSoFar } from './sessions.mjs';

export const APPROVAL_RISKS = new Set(['publish', 'delete', 'upload']);

export function requiresApproval(tool = {}) {
  return APPROVAL_RISKS.has(tool.risk);
}

export async function requestRunApproval(env, {
  runId,
  sessionId,
  userId,
  toolCallId,
  toolName,
  risk,
  argumentsPreview = {},
}) {
  if (!APPROVAL_RISKS.has(risk)) {
    throw Object.assign(new Error(`Unsupported approval risk: ${risk}`), {
      status: 400,
      code: 'INVALID_APPROVAL_RISK',
    });
  }
  const rows = await supabaseRest(env, {
    path: '/rest/v1/ai_run_approvals',
    method: 'POST',
    serviceRole: true,
    body: {
      run_id: runId,
      session_id: sessionId,
      user_id: userId,
      tool_call_id: toolCallId,
      tool_name: toolName,
      risk,
      arguments_preview: argumentsPreview,
      status: 'pending',
    },
    prefer: 'resolution=merge-duplicates,return=representation',
  });
  const approval = Array.isArray(rows) ? rows[0] : rows;
  await supabaseRest(env, {
    path: '/rest/v1/ai_runs',
    method: 'PATCH',
    serviceRole: true,
    query: `?id=eq.${encodeURIComponent(runId)}&user_id=eq.${encodeURIComponent(userId)}`,
    body: {
      status: 'awaiting_approval',
      approval_request: approval || {
        toolCallId,
        toolName,
        risk,
        argumentsPreview,
      },
      updated_at: new Date().toISOString(),
    },
    prefer: 'return=minimal',
  });
  await appendEvent(env, {
    sessionId,
    runId,
    type: 'approval.ask',
    payload: {
      approvalId: approval?.id,
      toolCallId,
      toolName,
      risk,
      argumentsPreview,
    },
  });
  return approval;
}

export async function listPendingApprovals(env, userId, runId) {
  const rows = await supabaseRest(env, {
    path: '/rest/v1/ai_run_approvals',
    serviceRole: true,
    query: `?run_id=eq.${encodeURIComponent(runId)}`
      + `&user_id=eq.${encodeURIComponent(userId)}`
      + '&status=eq.pending&select=*&order=created_at.asc',
  });
  return Array.isArray(rows) ? rows : [];
}

export async function answerRunApproval(env, userId, approvalId, approved) {
  const rows = await supabaseRest(env, {
    path: '/rest/v1/ai_run_approvals',
    method: 'PATCH',
    serviceRole: true,
    query: `?id=eq.${encodeURIComponent(approvalId)}`
      + `&user_id=eq.${encodeURIComponent(userId)}`
      + '&status=eq.pending',
    body: {
      status: approved ? 'approved' : 'denied',
      decided_at: new Date().toISOString(),
    },
    prefer: 'return=representation',
  });
  const approval = Array.isArray(rows) ? rows[0] : rows;
  if (!approval) {
    throw Object.assign(new Error('Approval request not found or already decided.'), {
      status: 404,
      code: 'APPROVAL_NOT_FOUND',
    });
  }
  await appendEvent(env, {
    sessionId: approval.session_id,
    runId: approval.run_id,
    type: 'approval.answer',
    payload: {
      approvalId: approval.id,
      toolCallId: approval.tool_call_id,
      approved: Boolean(approved),
    },
  });
  const runQuery = `?id=eq.${encodeURIComponent(approval.run_id)}`
    + `&user_id=eq.${encodeURIComponent(userId)}`;
  const now = new Date().toISOString();
  // The part of the run that asked still holds the run's claim (for up to 90 s), and the part that
  // carries on comes under another name: unless the claim is given back here, that part cannot take
  // the run, and the run stays "queued" for ever (seen on production 2026-12-18: "Publish" pressed,
  // nothing happened). The claim is given back on "no" as well.
  const released = { claimed_by: null, lease_expires_at: null };
  let body;
  let savedBeforeAsking = {};
  if (approved) {
    // The next part reads the checkpoint stored on the run, so the go-ahead is written into it.
    const rows = await supabaseRest(env, {
      path: '/rest/v1/ai_runs',
      serviceRole: true,
      query: `${runQuery}&select=checkpoint&limit=1`,
    }).catch(() => null);
    const stored = Array.isArray(rows) ? rows[0]?.checkpoint : rows?.checkpoint;
    body = {
      status: 'queued',
      approval_request: null,
      updated_at: now,
      ...(stored && Object.keys(stored).length
        ? { checkpoint: withApprovedToolCall(stored, approval.tool_call_id) }
        : {}),
    };
  } else {
    body = { status: 'cancelled', approval_request: null, updated_at: now, finished_at: now };
    // What the run had saved before it asked: its last word below says so.
    const rows = await supabaseRest(env, {
      path: '/rest/v1/ai_runs',
      serviceRole: true,
      query: `${runQuery}&select=checkpoint&limit=1`,
    }).catch(() => null);
    savedBeforeAsking = savedSoFar(Array.isArray(rows) ? rows[0]?.checkpoint : rows?.checkpoint);
  }
  const patch = (extra) => supabaseRest(env, {
    path: '/rest/v1/ai_runs',
    method: 'PATCH',
    serviceRole: true,
    query: runQuery,
    body: { ...body, ...extra },
    prefer: 'return=minimal',
  });
  try {
    await patch(released);
  } catch {
    await patch({});
  }
  if (!approved) {
    // No part of the run is running that could say so itself: the run's last word is written here,
    // so the steps in the chat stop reading "working" and say what was turned down.
    await appendEvent(env, {
      sessionId: approval.session_id,
      runId: approval.run_id,
      type: 'run.status',
      payload: { status: 'cancelled', declined: approval.tool_name || true, ...savedBeforeAsking },
    });
  }
  return { approval, resume: Boolean(approved) };
}

/**
 * What the researcher was shown when they said yes to a tool call of this run (the stored preview);
 * null when there is no approved request for it.
 */
export async function approvedPreviewOf(env, { runId, userId, toolCallId }) {
  if (!runId || !userId || !toolCallId) return null;
  const rows = await supabaseRest(env, {
    path: '/rest/v1/ai_run_approvals',
    serviceRole: true,
    query: `?run_id=eq.${encodeURIComponent(runId)}`
      + `&user_id=eq.${encodeURIComponent(userId)}`
      + `&tool_call_id=eq.${encodeURIComponent(toolCallId)}`
      + '&status=eq.approved&select=arguments_preview&limit=1',
  });
  const row = Array.isArray(rows) ? rows[0] : rows;
  return row?.arguments_preview && typeof row.arguments_preview === 'object' ? row.arguments_preview : null;
}

/** A checkpoint with one more tool call the researcher said yes to. */
export function withApprovedToolCall(checkpoint, toolCallId) {
  const base = checkpoint && typeof checkpoint === 'object' ? checkpoint : {};
  if (!toolCallId) return base;
  return {
    ...base,
    approvedToolCalls: [...new Set([...(base.approvedToolCalls || []), toolCallId])],
  };
}

/**
 * The checkpoint a part of a run starts from: the one stored on the run, plus any go-ahead the job
 * itself carries (the job is made at the moment the researcher says yes).
 */
export function checkpointForJob(stored, jobCheckpoint) {
  const has = (value) => value && typeof value === 'object' && Object.keys(value).length > 0;
  if (!has(stored)) return jobCheckpoint || null;
  const approved = [...new Set([
    ...(stored.approvedToolCalls || []),
    ...((jobCheckpoint && jobCheckpoint.approvedToolCalls) || []),
  ])];
  return approved.length ? { ...stored, approvedToolCalls: approved } : stored;
}

/**
 * The request a run was started with, for the part that carries on after the researcher's answer.
 * A run stored without its request (every run before 2026-12-18, see createRun) gets it put together
 * from its own row and its message in the session's log, so it can still carry on.
 */
export function requestForResume(run = {}, events = []) {
  const stored = run?.request_payload && typeof run.request_payload === 'object' ? run.request_payload : {};
  if (String(stored.message || '').trim()) return stored;
  const said = [...(events || [])].reverse().find((event) => event?.type === 'user.message'
    && (event.run_id === run.id || event.runId === run.id || event.payload?.taskId === run.id));
  return {
    ...stored,
    message: String(said?.payload?.content || ''),
    projectId: stored.projectId || run.project_id || null,
    provider: stored.provider || run.provider || null,
    model: stored.model || run.model || null,
    assistantMode: stored.assistantMode || said?.payload?.assistantMode || run.assistant_mode || 'agent',
  };
}
