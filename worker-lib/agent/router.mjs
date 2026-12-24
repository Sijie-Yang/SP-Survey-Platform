/**
 * Route /api/agent/* and OAuth/MCP discovery endpoints.
 */

import {
  getUserFromAccessToken,
  getUserFromBearer,
  jsonResponse,
  errorResponse,
} from '../auth/supabaseJwt.mjs';
import { supabaseRest } from '../supabaseUserClient.mjs';
import {
  deleteCredential,
  deleteProviderCredential,
  getCredentialStatus,
  listProviderProfiles,
  resolveAssistantBinding,
  saveProviderProfile,
  saveUserAiSettings,
  storeCredential,
  validateApiKeyWithProvider,
} from './credentials.mjs';
import { handleAgentChat } from './chatHandler.mjs';
import { handleSurveyTranslate } from './translate.mjs';
import { handleResultsAiAnalysis } from './resultsAiAnalysis.mjs';
import { handleWalkStep } from './walkStep.mjs';
import { handleSpSchemeFetchPage } from './spSchemeFetchPage.mjs';
import { switchSpSchemeEditor } from './spSchemeSwitch.mjs';
import { handleGuestEvent, handleGuestGenerate } from './guestGenerate.mjs';
import { useAgentRuntime } from './runtime/flags.mjs';
import { queuedPayload, startDesignerRun, startNextQueued } from './runtime/designerChat.mjs';
import { authorOf } from './runtime/projectAccess.mjs';
import { addStudyComment, openComments, resolveStudyComment } from './runtime/studyComments.mjs';
import { retypeStudyPageText } from './runtime/pageTextEdit.mjs';
import { inviteToStudy } from './runtime/studyInvite.mjs';
import {
  applyAssistantModeToTools,
  assistantModeFromEvents,
  getAssistantModePolicy,
  normalizeAssistantMode,
} from './runtime/modes.mjs';
import {
  appendEvent,
  archiveSession,
  cancelRun,
  discardSessionInput,
  enqueueSessionInput,
  getOwnedRun,
  getSession,
  listEvents,
  listEventsAfter,
  listQueuedSessionInput,
  listSessionRuns,
  listSessions,
  renameSession,
} from './runtime/sessions.mjs';
import {
  answerRunApproval,
  requestForResume,
  withApprovedToolCall,
  listPendingApprovals,
} from './runtime/approvals.mjs';
import { dispatchAgentRun } from './runtime/runDispatcher.mjs';
import { eventsToUiMessages, PROVIDERS } from './runtime/index.mjs';
import { PROTOCOLS, CATALOG_VERSION } from './runtime/catalog.mjs';
import { publicCatalog, resolveModel } from './runtime/registry.mjs';
import { estimateReviewCost, normalizeReviewOptions, REVIEW_ROLES } from './runtime/review.mjs';
import { applyReviewRevisions } from './runtime/reviewRun.mjs';
import { createDesignerTools } from './runtime/designerTools.mjs';
import { listProviderModels } from './runtime/providers.mjs';
import { assertCustomProviderDraft, assertProtocol } from './runtime/validators.mjs';
import { loadProviderCredential } from './credentials.mjs';
import {
  cancelSiliconRun,
  createSiliconPersona,
  createSiliconRun,
  deleteSiliconPersona,
  exportSiliconRun,
  getSiliconCompare,
  getSiliconProgress,
  getSiliconRun,
  listSiliconPersonas,
  listSiliconResponses,
  listSiliconRuns,
  listSiliconTasks,
  processSiliconChunk,
  resumeSiliconRun,
  retryFailedSiliconRun,
  updateSiliconPersona,
} from '../silicon/handlers.mjs';
import {
  acquireLease,
  applyProjectOperations,
  createProject,
  deleteProject,
  getDraft,
  handleAgentDiscovery,
  listProjects,
  listVersions,
  previewUrls,
  publishProject,
  releaseLease,
  rollbackProject,
  saveDraft,
  updateProjectMeta,
  validateProject,
} from './projectHandlers.mjs';
import {
  applyMainPage,
  createFromTemplate,
  deleteProjectMedia,
  duplicateProject,
  exportProject,
  getMediaDataset,
  getTemplate,
  importMediaFromTemplate,
  importProject,
  listProjectMedia,
  listTemplates,
  saveAsTemplate,
  updateMediaDataset,
  uploadProjectMedia,
} from './projectLifecycle.mjs';
import {
  deleteResponse,
  exportResponses,
  listResponses,
  summarizeResponses,
} from './resultsHandlers.mjs';
import {
  getSkill,
  listSkills,
  saveSkill,
} from './skillHandlers.mjs';
import {
  authorizationServerMetadata,
  createAuthorizationCode,
  exchangeAuthorizationCode,
  listUserConnections,
  protectedResourceMetadata,
  refreshAccessToken,
  registerClient,
  resolveMcpAccessToken,
  revokeConnectionByHash,
  revokeToken,
  DEFAULT_SCOPES,
} from '../oauth/mcpOAuth.mjs';
import { handleMcpRequest } from '../mcp/server.mjs';
import { handleMcpTransferRoutes } from '../mcp/transferRoutes.mjs';

/** OAuth token/revoke bodies are usually form-urlencoded (RFC 6749), not JSON. */
async function parseOAuthBody(request) {
  const contentType = request.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return await request.json().catch(() => ({}));
  }
  const text = await request.text();
  if (!text) return {};
  if (contentType.includes('application/x-www-form-urlencoded') || text.includes('=')) {
    return Object.fromEntries(new URLSearchParams(text));
  }
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

/** A queued message as the chat shows it: who sent it, never the editor state or model it carries. */
function publicInboxItem(item) {
  if (!item || typeof item !== 'object') return item;
  const author = item.payload?.author;
  return {
    id: item.id,
    user_id: item.user_id,
    content: item.content,
    target: item.target,
    kind: item.kind,
    status: item.status,
    created_at: item.created_at,
    author: author && typeof author === 'object' ? { id: author.id || item.user_id, name: author.name || '' } : null,
  };
}

async function resolveAuth(request, env, { allowMcp = false } = {}) {
  const header = request.headers.get('Authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1];

  const supabaseUser = await getUserFromAccessToken(token, env);
  if (supabaseUser) {
    return {
      kind: 'supabase',
      userId: supabaseUser.user.id,
      user: supabaseUser.user,
      accessToken: token,
      scopes: DEFAULT_SCOPES,
    };
  }

  if (allowMcp) {
    const mcp = await resolveMcpAccessToken(env, token);
    if (mcp) {
      return {
        kind: 'mcp',
        userId: mcp.userId,
        scopes: mcp.scopes,
        clientId: mcp.clientId,
        resource: mcp.resource,
      };
    }
  }
  return null;
}

function unauthorized(request, env) {
  const issuer = (env.APP_URL || new URL(request.url).origin).replace(/\/$/, '');
  return new Response(JSON.stringify({
    success: false,
    error: 'Authentication required',
    code: 'UNAUTHENTICATED',
  }), {
    status: 401,
    headers: {
      'content-type': 'application/json',
      'WWW-Authenticate': `Bearer realm="sp-survey", resource_metadata="${issuer}/.well-known/oauth-protected-resource"`,
    },
  });
}

/** MCP opaque tokens must carry the matching OAuth scope; browser Supabase JWTs are full-access. */
function requireAgentScope(auth, scope) {
  if (!auth || auth.kind === 'supabase') return;
  const scopes = auth.scopes || [];
  if (!scopes.includes(scope)) {
    throw Object.assign(new Error(`Missing scope: ${scope}`), {
      status: 403,
      code: 'insufficient_scope',
    });
  }
}

/** Token endpoint errors in the OAuth 2.0 shape (RFC 6749 §5.2): { error, error_description }. */
/** GET /api/agent/sessions/:id (not …/:id/inbox, which has its own route and used to get the whole session). */
export function isSessionRead(pathname) {
  return pathname.startsWith('/api/agent/sessions/') && !pathname.endsWith('/inbox');
}

export function oauthErrorResponse(error) {
  const code = error?.oauthError || (error?.status >= 500 ? 'server_error' : 'invalid_request');
  return new Response(JSON.stringify({
    error: code,
    error_description: error?.message || code,
  }), {
    status: code === 'server_error' ? 500 : 400,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

export async function handleAgentAndMcpRoutes(request, env, ctx = null) {
  const url = new URL(request.url);
  const { pathname } = url;

  // Discovery
  if (pathname === '/.well-known/oauth-protected-resource' && request.method === 'GET') {
    return jsonResponse(protectedResourceMetadata(request, env));
  }
  if (
    (pathname === '/.well-known/oauth-authorization-server'
      || pathname === '/.well-known/openid-configuration')
    && request.method === 'GET'
  ) {
    return jsonResponse(authorizationServerMetadata(request, env));
  }

  // Lightweight DB probe for Codex / ops (no secrets).
  if (pathname === '/oauth/db-check' && request.method === 'GET') {
    const supabaseUrl = (env.SUPABASE_URL || env.REACT_APP_SUPABASE_URL || '').replace(/\/$/, '');
    let host = null;
    try { host = supabaseUrl ? new URL(supabaseUrl).host : null; } catch { host = null; }
    const hasServiceRole = Boolean(env.SUPABASE_SERVICE_ROLE_KEY);
    const hasAnon = Boolean(env.SUPABASE_ANON_KEY || env.REACT_APP_SUPABASE_ANON_KEY);
    if (!supabaseUrl || !hasServiceRole) {
      return jsonResponse({
        ok: false,
        host,
        hasServiceRole,
        hasAnon,
        error: 'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY missing on Worker',
      }, { status: 503 });
    }
    try {
      await supabaseRest(env, {
        path: '/rest/v1/mcp_oauth_clients',
        serviceRole: true,
        query: '?select=client_id&limit=1',
      });
      return jsonResponse({ ok: true, host, hasServiceRole, hasAnon, table: 'mcp_oauth_clients' });
    } catch (error) {
      return jsonResponse({
        ok: false,
        host,
        hasServiceRole,
        hasAnon,
        table: 'mcp_oauth_clients',
        supabaseMessage: String(error.message || ''),
        supabaseCode: error.details?.code || null,
        supabaseHint: error.details?.hint || null,
        supabaseStatus: error.status || null,
      }, { status: 503 });
    }
  }

  // Homepage try without an account: the built-in AI writes a first page (limited per visitor and day).
  if (pathname === '/api/agent/sp-scheme/guest-generate' && request.method === 'POST') {
    try {
      const body = await request.json().catch(() => ({}));
      return jsonResponse(await handleGuestGenerate(env, request, body));
    } catch (error) {
      return errorResponse(error, 500);
    }
  }

  // Homepage try: the visitor pressed Save / sign up (a number per day, nothing else).
  if (pathname === '/api/agent/sp-scheme/guest-event' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    return jsonResponse(await handleGuestEvent(env, body).catch(() => ({ success: true })));
  }

  // OAuth endpoints
  if (pathname === '/oauth/register' && request.method === 'POST') {
    try {
      const body = await request.json();
      const auth = await getUserFromBearer(request, env);
      const result = await registerClient(env, body, auth?.user?.id || null);
      return jsonResponse(result, { status: 201 });
    } catch (error) {
      const msg = String(error.message || '');
      const code = error.details?.code || null;
      const missingTable = code === 'PGRST205'
        || /schema cache/i.test(msg)
        || /could not find the table/i.test(msg)
        || /relation .*mcp_oauth_clients.* does not exist/i.test(msg);
      if (missingTable) {
        return errorResponse(Object.assign(new Error(
          'OAuth tables are missing or not visible to the API. In the Supabase project matching Worker SUPABASE_URL, run supabase/agent_mcp_platform.sql, GRANT to service_role, then: NOTIFY pgrst, \'reload schema\';',
        ), {
          status: 503,
          code: 'MIGRATION_REQUIRED',
          details: {
            supabaseMessage: msg,
            supabaseCode: code,
            supabaseHint: error.details?.hint || null,
          },
        }), 503);
      }
      // Surface real errors (wrong service role key, RLS, etc.) instead of fake migration.
      return errorResponse(Object.assign(error, {
        details: {
          ...(error.details || {}),
          supabaseMessage: msg,
          supabaseCode: code,
        },
      }), error.status || 400);
    }
  }

  if (pathname === '/oauth/authorize' && request.method === 'GET') {
    // Consent UI lives in the React SPA (CRA :3000 / production origin),
    // not on the API host (:3001 Worker/Express). Prefer APP_URL.
    const spaOrigin = (env.APP_URL || env.MCP_RESOURCE || url.origin).replace(/\/$/, '');
    const consent = new URL('/oauth/mcp', spaOrigin);
    url.searchParams.forEach((value, key) => consent.searchParams.set(key, value));
    return Response.redirect(consent.toString(), 302);
  }

  if (pathname === '/oauth/approve' && request.method === 'POST') {
    try {
      const auth = await getUserFromBearer(request, env);
      if (!auth) return unauthorized(request, env);
      const body = await request.json();
      const scopes = Array.isArray(body.scopes) && body.scopes.length
        ? body.scopes
        : DEFAULT_SCOPES;
      const { code, expiresAt } = await createAuthorizationCode(env, {
        clientId: body.client_id,
        userId: auth.user.id,
        redirectUri: body.redirect_uri,
        codeChallenge: body.code_challenge,
        codeChallengeMethod: body.code_challenge_method || 'S256',
        scopes,
        resource: body.resource || null,
      });
      return jsonResponse({ success: true, code, expiresAt });
    } catch (error) {
      return errorResponse(error, 400);
    }
  }

  if (pathname === '/oauth/token' && request.method === 'POST') {
    try {
      const body = await parseOAuthBody(request);
      if (body.grant_type === 'refresh_token') {
        return jsonResponse(await refreshAccessToken(env, body, request));
      }
      if (body.grant_type && body.grant_type !== 'authorization_code') {
        return oauthErrorResponse(Object.assign(new Error(`Unsupported grant_type: ${String(body.grant_type).slice(0, 40)}`), { oauthError: 'unsupported_grant_type' }));
      }
      return jsonResponse(await exchangeAuthorizationCode(env, body, request));
    } catch (error) {
      return oauthErrorResponse(error);
    }
  }

  if (pathname === '/oauth/revoke' && request.method === 'POST') {
    try {
      const body = await parseOAuthBody(request);
      return jsonResponse(await revokeToken(env, body));
    } catch (error) {
      return errorResponse(error, 400);
    }
  }

  // MCP
  if (pathname === '/mcp') {
    const auth = await resolveAuth(request, env, { allowMcp: true });
    if (!auth) return unauthorized(request, env);
    return handleMcpRequest(request, env, auth);
  }

  // Signed upload / download links handed out by MCP tools (the token is the credential).
  if (pathname.startsWith('/api/mcp/')) {
    const transfer = await handleMcpTransferRoutes(request, env);
    if (transfer) return transfer;
  }

  // Agent API
  if (!pathname.startsWith('/api/agent')) return null;

  if (pathname === '/api/agent' && request.method === 'GET') {
    return jsonResponse(await handleAgentDiscovery(request, env));
  }

  const auth = await resolveAuth(request, env, { allowMcp: true });
  if (!auth) return unauthorized(request, env);

  try {
    // Credentials
    if (pathname === '/api/agent/credentials/status' && request.method === 'GET') {
      return jsonResponse(await getCredentialStatus(env, auth.userId));
    }
    if (pathname === '/api/agent/credentials/openai' && request.method === 'POST') {
      if (auth.kind !== 'supabase') {
        return errorResponse(Object.assign(new Error('Store credentials via browser session'), { status: 403 }));
      }
      const body = await request.json();
      if (body?.validateOnly && body?.apiKey) {
        const validated = await validateApiKeyWithProvider(body.apiKey, {
          provider: body.provider,
          baseUrl: body.baseUrl,
          protocol: body.protocol,
          models: body.models,
        });
        return jsonResponse(validated);
      }
      if (!body?.apiKey) {
        return errorResponse(Object.assign(new Error('apiKey required'), { status: 400 }));
      }
      const validation = await validateApiKeyWithProvider(body.apiKey, {
        provider: body.provider,
        baseUrl: body.baseUrl,
        protocol: body.protocol,
        models: body.models,
      });
      return jsonResponse(await storeCredential(env, auth.userId, body.apiKey, {
        provider: body.provider,
        baseUrl: body.baseUrl,
        validated: validation.validated,
      }));
    }
    if (pathname === '/api/agent/credentials/openai' && request.method === 'DELETE') {
      if (auth.kind !== 'supabase') {
        return errorResponse(Object.assign(new Error('Revoke credentials via browser session'), { status: 403 }));
      }
      return jsonResponse(await deleteCredential(env, auth.userId));
    }
    if (pathname === '/api/agent/credentials/providers' && request.method === 'GET') {
      const providerId = new URL(request.url).searchParams.get('provider');
      return jsonResponse({
        success: true,
        catalogVersion: CATALOG_VERSION,
        protocols: PROTOCOLS,
        providers: publicCatalog({
          providerId,
          summariesOnly: !providerId,
        }),
      });
    }
    if (pathname === '/api/agent/credentials/profiles' && request.method === 'PUT') {
      if (auth.kind !== 'supabase') {
        return errorResponse(Object.assign(new Error('Store credentials via browser session'), { status: 403 }));
      }
      const body = await request.json();
      if (body.protocol) assertProtocol(body.protocol);
      if (body.custom) assertCustomProviderDraft(body);
      return jsonResponse(await saveProviderProfile(env, auth.userId, body || {}));
    }
    if (pathname === '/api/agent/credentials/providers' && request.method === 'POST') {
      if (auth.kind !== 'supabase') {
        return errorResponse(Object.assign(new Error('Store credentials via browser session'), { status: 403 }));
      }
      const body = await request.json();
      if (body.protocol) assertProtocol(body.protocol);
      if (body.custom) assertCustomProviderDraft(body);
      const profile = {
        provider: body.provider,
        baseUrl: body.baseUrl,
        displayName: body.displayName,
        protocol: body.protocol,
        models: body.models,
        defaultInput: body.defaultInput,
        compat: body.compat,
        retryPolicy: body.retryPolicy,
      };
      if (body?.apiKey) {
        const validation = await validateApiKeyWithProvider(body.apiKey, {
          provider: body.provider,
          baseUrl: body.baseUrl,
          protocol: body.protocol,
          models: body.models,
        });
        return jsonResponse(await storeCredential(env, auth.userId, body.apiKey, {
          ...profile,
          validated: validation.validated,
        }));
      }
      const existing = await loadProviderCredential(env, auth.userId, body.provider).catch(() => null);
      if (existing?.apiKey) {
        await saveProviderProfile(env, auth.userId, profile);
        return jsonResponse({
          success: true,
          provider: body.provider,
          hint: existing.hint,
        });
      }
      return jsonResponse(await saveProviderProfile(env, auth.userId, profile));
    }
    if (pathname.startsWith('/api/agent/credentials/providers/') && request.method === 'DELETE') {
      if (auth.kind !== 'supabase') {
        return errorResponse(Object.assign(new Error('Revoke credentials via browser session'), { status: 403 }));
      }
      const provider = decodeURIComponent(pathname.slice('/api/agent/credentials/providers/'.length));
      return jsonResponse(await deleteProviderCredential(env, auth.userId, provider));
    }
    if (pathname === '/api/agent/credentials/settings' && request.method === 'PUT') {
      if (auth.kind !== 'supabase') {
        return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      }
      const body = await request.json();
      return jsonResponse(await saveUserAiSettings(env, auth.userId, body || {}));
    }
    if (pathname === '/api/agent/credentials/models' && request.method === 'GET') {
      const url = new URL(request.url);
      const provider = url.searchParams.get('provider') || 'deepseek';
      const profiles = await listProviderProfiles(env, auth.userId);
      const profile = profiles.find((row) => row.provider === provider);
      try {
        const cred = await loadProviderCredential(env, auth.userId, provider);
        return jsonResponse(await listProviderModels(cred.apiKey, provider, cred.baseUrl || profile?.base_url, {
          protocol: profile?.protocol,
        }));
      } catch {
        return jsonResponse({ success: true, models: PROVIDERS[provider]?.catalog || [], fetched: false });
      }
    }
    if (pathname === '/api/agent/credentials/models' && request.method === 'POST') {
      if (auth.kind !== 'supabase') {
        return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      }
      const body = await request.json();
      const provider = body.provider || 'custom';
      let apiKey = String(body.apiKey || '').trim();
      let baseUrl = body.baseUrl || '';
      const protocol = body.protocol;
      if (!apiKey) {
        const cred = await loadProviderCredential(env, auth.userId, provider).catch(() => null);
        apiKey = cred?.apiKey || '';
        baseUrl = baseUrl || cred?.baseUrl || '';
      }
      if (!apiKey) {
        return errorResponse(Object.assign(new Error('API key required to fetch models'), { status: 400, code: 'MISSING_CREDENTIAL' }));
      }
      return jsonResponse(await listProviderModels(apiKey, provider, baseUrl, { protocol }));
    }

    // Connections (Integrations UI)
    if (pathname === '/api/agent/connections' && request.method === 'GET') {
      if (auth.kind !== 'supabase') {
        return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      }
      return jsonResponse(await listUserConnections(env, auth.userId));
    }
    if (pathname.startsWith('/api/agent/connections/') && request.method === 'DELETE') {
      if (auth.kind !== 'supabase') {
        return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      }
      const tokenHash = decodeURIComponent(pathname.slice('/api/agent/connections/'.length));
      return jsonResponse(await revokeConnectionByHash(env, auth.userId, tokenHash));
    }

    // Chat (browser assistant — requires stored BYOK)
    if (pathname === '/api/agent/chat' && request.method === 'POST') {
      if (auth.kind !== 'supabase') {
        return errorResponse(Object.assign(new Error('Chat requires browser session'), { status: 403 }));
      }
      const body = await request.json();
      if (body?.apiKey) {
        return errorResponse(Object.assign(new Error('Do not send apiKey in body. Store it via /api/agent/credentials/openai'), { status: 400 }));
      }
      const assistantMode = normalizeAssistantMode(body?.assistantMode);
      if (useAgentRuntime(env) && !body?.legacy) {
        const run = await startDesignerRun(env, auth.userId, {
          ...body,
          assistantMode,
          accessToken: auth.accessToken,
          // The sender's name goes with the message: a study's conversation can be shared.
          author: authorOf(auth.user),
        }, request, ctx);
        return jsonResponse(run, { status: 202 });
      }
      const result = await handleAgentChat(env, auth.userId, { ...body, assistantMode });
      return jsonResponse({ ...result, assistantMode });
    }

    if (pathname === '/api/agent/translate' && request.method === 'POST') {
      if (auth.kind !== 'supabase') {
        return errorResponse(Object.assign(new Error('Translation requires a browser session'), { status: 403 }));
      }
      const body = await request.json();
      if (body?.apiKey) {
        return errorResponse(Object.assign(new Error('Do not send apiKey in body. Store it via /api/agent/credentials/openai'), { status: 400 }));
      }
      return jsonResponse(await handleSurveyTranslate(env, auth.userId, body));
    }

    if (pathname === '/api/agent/results/ai-analysis' && request.method === 'POST') {
      if (auth.kind !== 'supabase') {
        return errorResponse(Object.assign(new Error('Analysis requires a browser session'), { status: 403 }));
      }
      const body = await request.json();
      return jsonResponse(await handleResultsAiAnalysis(env, auth.userId, body));
    }

    if (pathname === '/api/agent/walk-step' && request.method === 'POST') {
      if (auth.kind !== 'supabase') {
        return errorResponse(Object.assign(new Error('The walk-through requires a browser session'), { status: 403 }));
      }
      const body = await request.json();
      return jsonResponse(await handleWalkStep(env, auth.userId, body));
    }

    if (pathname === '/api/agent/sp-scheme/switch' && request.method === 'POST') {
      if (auth.kind !== 'supabase') {
        return errorResponse(Object.assign(new Error('Switching editors requires a browser session'), { status: 403 }));
      }
      const body = await request.json();
      return jsonResponse(await switchSpSchemeEditor(env, { accessToken: auth.accessToken, userId: auth.userId }, body));
    }

    if (pathname === '/api/agent/sp-scheme/fetch-page' && request.method === 'POST') {
      if (auth.kind !== 'supabase') {
        return errorResponse(Object.assign(new Error('Page import requires a browser session'), { status: 403 }));
      }
      const body = await request.json();
      return jsonResponse(await handleSpSchemeFetchPage(body));
    }

    if (pathname === '/api/agent/sessions' && request.method === 'GET') {
      if (auth.kind !== 'supabase') return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      const url = new URL(request.url);
      const sessions = await listSessions(env, auth.userId, {
        projectId: url.searchParams.get('projectId'),
        mode: url.searchParams.get('mode') || 'designer',
      });
      return jsonResponse({ success: true, sessions });
    }
    if (isSessionRead(pathname) && request.method === 'GET') {
      if (auth.kind !== 'supabase') return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      const sessionId = decodeURIComponent(pathname.slice('/api/agent/sessions/'.length).split('/')[0]);
      const session = await getSession(env, auth.userId, sessionId);
      if (!session) return errorResponse(Object.assign(new Error('Session not found'), { status: 404 }));
      const params = new URL(request.url).searchParams;
      const after = Number(params.get('after') || 0);
      // light=1: what a person watching a shared conversation needs every few seconds. The whole
      // log is read only when something was added since `after`.
      if (params.get('light') === '1') {
        const newer = await listEventsAfter(env, sessionId, after, 1);
        const runs = await listSessionRuns(env, auth.userId, sessionId, 3);
        const inbox = await listQueuedSessionInput(env, sessionId).catch(() => []);
        const base = { success: true, light: true, session, run: runs[0] || null, runs, inbox: inbox.map(publicInboxItem) };
        if (!newer.length) return jsonResponse({ ...base, events: [], nextCursor: after });
        const allEvents = await listEvents(env, sessionId);
        return jsonResponse({
          ...base,
          assistantMode: session.assistant_mode || assistantModeFromEvents(allEvents),
          events: allEvents.filter((event) => Number(event.seq || 0) > after),
          messages: eventsToUiMessages(allEvents),
          comments: openComments(allEvents),
          nextCursor: allEvents.at(-1)?.seq || after,
        });
      }
      const allEvents = await listEvents(env, sessionId);
      const events = after > 0
        ? allEvents.filter((event) => Number(event.seq || 0) > after)
        : allEvents;
      const runs = await listSessionRuns(env, auth.userId, sessionId);
      return jsonResponse({
        success: true,
        session,
        run: runs[0] || null,
        runs,
        assistantMode: session.assistant_mode || assistantModeFromEvents(allEvents),
        events,
        messages: eventsToUiMessages(allEvents),
        comments: openComments(allEvents),
        nextCursor: allEvents.at(-1)?.seq || after,
      });
    }
    // Invite someone to a study by email (owner only); they are told by email.
    const inviteRoute = pathname.match(/^\/api\/agent\/projects\/([^/]+)\/invite$/);
    if (inviteRoute && request.method === 'POST') {
      if (auth.kind !== 'supabase') return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      const body = await request.json().catch(() => ({}));
      return jsonResponse(await inviteToStudy(env, {
        projectId: decodeURIComponent(inviteRoute[1]),
        email: body?.email,
        user: auth.user,
        accessToken: auth.accessToken,
        inviter: authorOf(auth.user)?.name || '',
        origin: new URL(request.url).origin,
        language: body?.language,
      }));
    }
    // Comments on a study (pointing at its page), shared by everyone on the study.
    const commentRoute = pathname.match(/^\/api\/agent\/projects\/([^/]+)\/comments(?:\/([^/]+)\/resolve)?$/);
    if (commentRoute && request.method === 'POST') {
      if (auth.kind !== 'supabase') return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      const projectId = decodeURIComponent(commentRoute[1]);
      const body = await request.json().catch(() => ({}));
      if (commentRoute[2]) {
        return jsonResponse(await resolveStudyComment(env, auth.userId, {
          projectId,
          commentId: decodeURIComponent(commentRoute[2]),
          how: body?.how,
          author: authorOf(auth.user),
        }));
      }
      return jsonResponse(await addStudyComment(env, auth.userId, {
        projectId,
        text: body?.text,
        targets: body?.targets,
        kind: body?.kind,
        where: body?.where,
        author: authorOf(auth.user),
      }), { status: 201 });
    }
    // Retype a piece of the page's text in place (Studio's notes): the platform replaces it itself, no AI.
    const pageText = pathname.match(/^\/api\/agent\/projects\/([^/]+)\/page-text$/);
    if (pageText && request.method === 'POST') {
      if (auth.kind !== 'supabase') return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      const body = await request.json().catch(() => ({}));
      return jsonResponse(await retypeStudyPageText(env, { accessToken: auth.accessToken, userId: auth.userId }, {
        projectId: decodeURIComponent(pageText[1]),
        original: body?.original,
        replacement: body?.replacement,
      }, request));
    }
    if (pathname.startsWith('/api/agent/sessions/') && pathname.endsWith('/steer') && request.method === 'POST') {
      if (auth.kind !== 'supabase') return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      const sessionId = decodeURIComponent(pathname.slice('/api/agent/sessions/'.length, -'/steer'.length));
      const session = await getSession(env, auth.userId, sessionId);
      if (!session) return errorResponse(Object.assign(new Error('Session not found'), { status: 404 }));
      const body = await request.json();
      if (!String(body?.content || '').trim()) {
        return errorResponse(Object.assign(new Error('content is required'), { status: 400 }));
      }
      // Into a run someone else started, a message only waits its turn ("after this task").
      const activeRuns = await listSessionRuns(env, auth.userId, sessionId, 3).catch(() => []);
      const othersRun = activeRuns.find((run) => ['queued', 'running', 'awaiting_approval'].includes(run.status) && run.user_id !== auth.userId);
      const target = othersRun ? 'after-run' : (body.target || 'next-step');
      const input = await enqueueSessionInput(env, {
        sessionId,
        userId: auth.userId,
        content: body.content,
        kind: body.kind || 'steer',
        target,
        payload: queuedPayload({
          assistantMode: body.assistantMode || body.payload?.assistantMode || session.assistant_mode,
          projectId: body.projectId || body.payload?.projectId || session.project_id || null,
          parentRunId: body.parentRunId || body.payload?.parentRunId || null,
          editorContext: body.editorContext || body.payload?.editorContext || null,
          provider: body.provider || null,
          model: body.model || null,
          reasoningEffort: body.reasoningEffort || null,
          language: body.language || null,
          author: authorOf(auth.user),
        }),
      });
      return jsonResponse({ success: true, input }, { status: 202 });
    }
    if (pathname.startsWith('/api/agent/sessions/') && pathname.endsWith('/inbox') && request.method === 'GET') {
      if (auth.kind !== 'supabase') return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      const sessionId = decodeURIComponent(pathname.slice('/api/agent/sessions/'.length, -'/inbox'.length));
      const session = await getSession(env, auth.userId, sessionId);
      if (!session) return errorResponse(Object.assign(new Error('Session not found'), { status: 404 }));
      return jsonResponse({
        success: true,
        inbox: (await listQueuedSessionInput(env, sessionId)).map(publicInboxItem),
      });
    }
    if (pathname.startsWith('/api/agent/inbox/') && request.method === 'DELETE') {
      if (auth.kind !== 'supabase') return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      const itemId = decodeURIComponent(pathname.slice('/api/agent/inbox/'.length));
      const item = await discardSessionInput(env, auth.userId, itemId);
      if (!item) return errorResponse(Object.assign(new Error('Inbox item not found'), { status: 404 }));
      return jsonResponse({ success: true, item });
    }
    if (pathname.startsWith('/api/agent/sessions/') && request.method === 'PATCH') {
      if (auth.kind !== 'supabase') return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      const sessionId = decodeURIComponent(pathname.slice('/api/agent/sessions/'.length));
      const body = await request.json();
      return jsonResponse({ success: true, session: await renameSession(env, auth.userId, sessionId, body?.title) });
    }
    if (pathname.startsWith('/api/agent/sessions/') && request.method === 'DELETE') {
      if (auth.kind !== 'supabase') return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      const sessionId = decodeURIComponent(pathname.slice('/api/agent/sessions/'.length));
      return jsonResponse(await archiveSession(env, auth.userId, sessionId));
    }
    if (pathname === '/api/agent/review/estimate' && request.method === 'POST') {
      if (auth.kind !== 'supabase') return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      const body = await request.json();
      const options = normalizeReviewOptions(body?.review);
      const provider = String(body?.provider || '');
      const model = String(body?.model || '');
      const profiles = await listProviderProfiles(env, auth.userId);
      const binding = provider && model
        ? await resolveAssistantBinding(env, auth.userId, provider, model, { receiverProfiles: profiles })
        : null;
      const modelRecord = binding ? resolveModel(provider, model, binding.profile) : null;
      let surveyConfig = null;
      if (body?.projectId) {
        const draft = await getDraft(env, auth.accessToken, body.projectId, request).catch(() => null);
        surveyConfig = draft?.surveyConfig || null;
      }
      const estimate = estimateReviewCost({ options, surveyConfig, cost: modelRecord?.cost || null });
      return jsonResponse({
        success: true,
        ...estimate,
        roles: REVIEW_ROLES.map(({ id, name, emoji }) => ({ id, name, emoji })),
        route: binding ? { provider, model, source: binding.source } : null,
      });
    }
    if (pathname.startsWith('/api/agent/runs/') && pathname.endsWith('/review/apply') && request.method === 'POST') {
      if (auth.kind !== 'supabase') return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      const runId = decodeURIComponent(pathname.slice('/api/agent/runs/'.length, -'/review/apply'.length));
      const run = await getOwnedRun(env, auth.userId, runId);
      if (!run) return errorResponse(Object.assign(new Error('Run not found'), { status: 404 }));
      const body = await request.json().catch(() => ({}));
      const events = await listEvents(env, run.session_id);
      const applyTool = applyAssistantModeToTools(createDesignerTools({
        env,
        accessToken: auth.accessToken,
        projectId: run.project_id,
        request,
        writerSource: 'assistant',
        assistantMode: 'adjust',
      }), getAssistantModePolicy('adjust')).find((tool) => tool.name === 'survey_apply_operations');
      const applied = await applyReviewRevisions({
        events,
        runId,
        rounds: Array.isArray(body?.rounds) ? body.rounds : [],
        applyTool,
        appendEvent: (event) => appendEvent(env, {
          sessionId: run.session_id,
          runId,
          type: event.type,
          payload: event.payload,
        }),
        ctx: { userId: auth.userId, projectId: run.project_id, assistantMode: 'review' },
      });
      const nextEvents = await listEvents(env, run.session_id);
      return jsonResponse({ ...applied, messages: eventsToUiMessages(nextEvents) });
    }
    if (pathname.startsWith('/api/agent/runs/') && pathname.endsWith('/cancel') && request.method === 'POST') {
      if (auth.kind !== 'supabase') return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      const runId = decodeURIComponent(pathname.slice('/api/agent/runs/'.length, -'/cancel'.length));
      const stopped = await cancelRun(env, auth.userId, runId);
      // A run stopped while it waited (in line, or for an answer) has no worker to go on to the
      // next queued message: start it here. A running one does that itself when it sees the stop.
      if (stopped?.success && stopped.idle && stopped.sessionId) {
        await startNextQueued(env, { sessionId: stopped.sessionId, fallbackUserId: auth.userId, body: { projectId: stopped.projectId }, request, ctx }).catch(() => null);
      }
      return jsonResponse(stopped);
    }
    if (pathname.startsWith('/api/agent/runs/') && pathname.endsWith('/approvals') && request.method === 'GET') {
      if (auth.kind !== 'supabase') return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      const runId = decodeURIComponent(pathname.slice('/api/agent/runs/'.length, -'/approvals'.length));
      if (!await getOwnedRun(env, auth.userId, runId)) {
        return errorResponse(Object.assign(new Error('Run not found'), { status: 404 }));
      }
      return jsonResponse({
        success: true,
        approvals: await listPendingApprovals(env, auth.userId, runId),
      });
    }
    if (pathname.startsWith('/api/agent/approvals/') && request.method === 'POST') {
      if (auth.kind !== 'supabase') return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      const approvalId = decodeURIComponent(pathname.slice('/api/agent/approvals/'.length));
      const body = await request.json();
      const decision = await answerRunApproval(env, auth.userId, approvalId, body?.approved === true);
      if (decision.resume) {
        const run = await getOwnedRun(env, auth.userId, decision.approval.run_id);
        if (run) {
          const checkpoint = withApprovedToolCall(run.checkpoint, decision.approval.tool_call_id);
          await dispatchAgentRun(env, ctx, {
            kind: 'designer',
            userId: auth.userId,
            sessionId: run.session_id,
            runId: run.id,
            body: requestForResume(run, String(run.request_payload?.message || '').trim() ? [] : await listEvents(env, run.session_id)),
            checkpoint,
          });
        }
      }
      return jsonResponse({ success: true, ...decision }, { status: decision.resume ? 202 : 200 });
    }
    if (pathname.startsWith('/api/agent/runs/') && request.method === 'GET') {
      if (auth.kind !== 'supabase') return errorResponse(Object.assign(new Error('Forbidden'), { status: 403 }));
      const runId = decodeURIComponent(pathname.slice('/api/agent/runs/'.length));
      const run = await getOwnedRun(env, auth.userId, runId);
      if (!run) return errorResponse(Object.assign(new Error('Run not found'), { status: 404 }));
      return jsonResponse({ success: true, run });
    }

    if (pathname.startsWith('/api/agent/silicon/') && auth.kind !== 'supabase') {
      return errorResponse(Object.assign(new Error('Silicon samples require a browser session'), { status: 403 }));
    }
    if (pathname === '/api/agent/silicon/personas' && request.method === 'GET') {
      const url = new URL(request.url);
      return jsonResponse(await listSiliconPersonas(env, auth, url.searchParams.get('projectId')));
    }
    if (pathname === '/api/agent/silicon/personas' && request.method === 'POST') {
      const body = await request.json();
      return jsonResponse(await createSiliconPersona(env, auth, body));
    }
    if (pathname.startsWith('/api/agent/silicon/personas/') && request.method === 'PATCH') {
      const id = decodeURIComponent(pathname.slice('/api/agent/silicon/personas/'.length));
      const body = await request.json();
      return jsonResponse(await updateSiliconPersona(env, auth, id, body));
    }
    if (pathname.startsWith('/api/agent/silicon/personas/') && request.method === 'DELETE') {
      const id = decodeURIComponent(pathname.slice('/api/agent/silicon/personas/'.length));
      return jsonResponse(await deleteSiliconPersona(env, auth, id));
    }
    if (pathname === '/api/agent/silicon/tasks' && request.method === 'GET') {
      return jsonResponse(await listSiliconTasks(env, auth, ctx));
    }
    if (pathname === '/api/agent/silicon/runs' && request.method === 'GET') {
      const url = new URL(request.url);
      return jsonResponse(await listSiliconRuns(env, auth, url.searchParams.get('projectId')));
    }
    if (pathname === '/api/agent/silicon/runs' && request.method === 'POST') {
      const body = await request.json();
      return jsonResponse(await createSiliconRun(env, auth, body, request, ctx), { status: 202 });
    }
    if (pathname.startsWith('/api/agent/silicon/runs/') && pathname.endsWith('/process') && request.method === 'POST') {
      const runId = decodeURIComponent(pathname.slice('/api/agent/silicon/runs/'.length, -'/process'.length));
      return jsonResponse(await processSiliconChunk(env, auth, runId, ctx));
    }
    if (pathname.startsWith('/api/agent/silicon/runs/') && pathname.endsWith('/cancel') && request.method === 'POST') {
      const runId = decodeURIComponent(pathname.slice('/api/agent/silicon/runs/'.length, -'/cancel'.length));
      return jsonResponse(await cancelSiliconRun(env, auth, runId));
    }
    if (pathname.startsWith('/api/agent/silicon/runs/') && pathname.endsWith('/resume') && request.method === 'POST') {
      const runId = decodeURIComponent(pathname.slice('/api/agent/silicon/runs/'.length, -'/resume'.length));
      return jsonResponse(await resumeSiliconRun(env, auth, runId, ctx), { status: 202 });
    }
    if (pathname.startsWith('/api/agent/silicon/runs/') && pathname.endsWith('/retry-failed') && request.method === 'POST') {
      const runId = decodeURIComponent(pathname.slice('/api/agent/silicon/runs/'.length, -'/retry-failed'.length));
      return jsonResponse(await retryFailedSiliconRun(env, auth, runId, ctx), { status: 202 });
    }
    if (pathname.startsWith('/api/agent/silicon/runs/') && pathname.endsWith('/progress') && request.method === 'GET') {
      const url = new URL(request.url);
      const runId = decodeURIComponent(pathname.slice('/api/agent/silicon/runs/'.length, -'/progress'.length));
      return jsonResponse(await getSiliconProgress(env, auth, runId, url.searchParams.get('after') || 0));
    }
    if (pathname.startsWith('/api/agent/silicon/runs/') && pathname.endsWith('/responses') && request.method === 'GET') {
      const runId = decodeURIComponent(pathname.slice('/api/agent/silicon/runs/'.length, -'/responses'.length));
      return jsonResponse(await listSiliconResponses(env, auth, runId));
    }
    if (pathname.startsWith('/api/agent/silicon/runs/') && pathname.endsWith('/compare') && request.method === 'GET') {
      const runId = decodeURIComponent(pathname.slice('/api/agent/silicon/runs/'.length, -'/compare'.length));
      return jsonResponse(await getSiliconCompare(env, auth, runId));
    }
    if (pathname.startsWith('/api/agent/silicon/runs/') && pathname.endsWith('/export') && request.method === 'GET') {
      const runId = decodeURIComponent(pathname.slice('/api/agent/silicon/runs/'.length, -'/export'.length));
      return jsonResponse(await exportSiliconRun(env, auth, runId));
    }
    if (pathname.startsWith('/api/agent/silicon/runs/') && request.method === 'GET') {
      const runId = decodeURIComponent(pathname.slice('/api/agent/silicon/runs/'.length));
      return jsonResponse(await getSiliconRun(env, auth, runId));
    }

    // Projects
    if (pathname === '/api/agent/projects' && request.method === 'GET') {
      if (auth.kind === 'mcp') {
        // Use MCP tool path semantics via service-filtered list
        const { default: unused } = { default: null };
        void unused;
      }
      if (!auth.accessToken) {
        // MCP opaque — list via service role filtered in a thin call
        const { supabaseRest } = await import('../supabaseUserClient.mjs');
        const rows = await supabaseRest(env, {
          path: '/rest/v1/projects',
          serviceRole: true,
          query: `?user_id=eq.${encodeURIComponent(auth.userId)}&select=id,name,description,updated_at,draft_updated_at,published_at,published_version,last_writer&order=updated_at.desc`,
        });
        return jsonResponse({
          success: true,
          projects: (rows || []).map((row) => ({
            id: row.id,
            name: row.name,
            description: row.description || '',
            updatedAt: row.updated_at,
            draftUpdatedAt: row.draft_updated_at,
            publishedAt: row.published_at,
            publishedVersion: row.published_version || 0,
            lastWriter: row.last_writer || null,
          })),
        });
      }
      return jsonResponse(await listProjects(env, auth.accessToken));
    }

    if (pathname === '/api/agent/projects' && request.method === 'POST') {
      if (!auth.accessToken) {
        return errorResponse(Object.assign(new Error('Creating projects via MCP opaque token: use MCP tool survey_create_project'), { status: 400 }));
      }
      const body = await request.json();
      return jsonResponse(await createProject(env, auth.accessToken, auth.userId, body, request), { status: 201 });
    }

    if (pathname === '/api/agent/projects/import' && request.method === 'POST') {
      if (!auth.accessToken) {
        return errorResponse(Object.assign(new Error('Use MCP tools for opaque MCP tokens'), { status: 400 }));
      }
      const body = await request.json();
      return jsonResponse(await importProject(env, {
        accessToken: auth.accessToken,
        userId: auth.userId,
      }, body, request), { status: 201 });
    }

    if (pathname === '/api/agent/projects/from-template' && request.method === 'POST') {
      if (!auth.accessToken) {
        return errorResponse(Object.assign(new Error('Use MCP tools for opaque MCP tokens'), { status: 400 }));
      }
      const body = await request.json();
      return jsonResponse(await createFromTemplate(env, {
        accessToken: auth.accessToken,
        userId: auth.userId,
      }, body, request), { status: 201 });
    }

    if (pathname === '/api/agent/skills' && request.method === 'GET') {
      requireAgentScope(auth, 'surveys:read');
      return jsonResponse(await listSkills(env, {
        accessToken: auth.accessToken,
        userId: auth.userId,
        serviceRole: !auth.accessToken,
      }));
    }
    if (pathname === '/api/agent/skills' && request.method === 'POST') {
      requireAgentScope(auth, 'surveys:write');
      const body = await request.json().catch(() => ({}));
      if (!body.confirm) {
        return errorResponse(Object.assign(new Error('Set confirm:true to save a skill.'), { status: 400 }));
      }
      return jsonResponse(await saveSkill(env, {
        accessToken: auth.accessToken,
        userId: auth.userId,
        serviceRole: true,
      }, body), { status: 201 });
    }
    const skillMatch = pathname.match(/^\/api\/agent\/skills\/([^/]+)$/);
    if (skillMatch && request.method === 'GET') {
      requireAgentScope(auth, 'surveys:read');
      return jsonResponse(await getSkill(env, {
        accessToken: auth.accessToken,
        userId: auth.userId,
        serviceRole: true,
      }, decodeURIComponent(skillMatch[1])));
    }

    if (pathname === '/api/agent/templates' && request.method === 'GET') {
      if (!auth.accessToken) {
        return errorResponse(Object.assign(new Error('Use MCP tools for opaque MCP tokens'), { status: 400 }));
      }
      return jsonResponse(await listTemplates(env, {
        accessToken: auth.accessToken,
        userId: auth.userId,
      }));
    }

    const templateMatch = pathname.match(/^\/api\/agent\/templates\/([^/]+)$/);
    if (templateMatch && request.method === 'GET') {
      if (!auth.accessToken) {
        return errorResponse(Object.assign(new Error('Use MCP tools for opaque MCP tokens'), { status: 400 }));
      }
      return jsonResponse(await getTemplate(env, {
        accessToken: auth.accessToken,
        userId: auth.userId,
      }, decodeURIComponent(templateMatch[1])));
    }

    const projectMatch = pathname.match(/^\/api\/agent\/projects\/([^/]+)(?:\/(.*))?$/);
    if (projectMatch) {
      const projectId = decodeURIComponent(projectMatch[1]);
      const action = projectMatch[2] || '';

      if (!auth.accessToken) {
        return errorResponse(Object.assign(new Error('Use MCP /mcp tools for opaque MCP tokens'), { status: 400 }));
      }

      const jwtCtx = { accessToken: auth.accessToken, userId: auth.userId, serviceRole: false };

      if (!action && request.method === 'PATCH') {
        const body = await request.json();
        return jsonResponse(await updateProjectMeta(env, auth.accessToken, projectId, body, auth.userId));
      }
      if (!action && request.method === 'DELETE') {
        return jsonResponse(await deleteProject(env, auth.accessToken, projectId, auth.userId));
      }
      if (action === 'duplicate' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        return jsonResponse(await duplicateProject(env, jwtCtx, projectId, body, request), { status: 201 });
      }
      if (action === 'export' && request.method === 'GET') {
        return jsonResponse(await exportProject(env, jwtCtx, projectId));
      }
      if (action === 'save-as-template' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        if (!body.confirm) {
          return errorResponse(Object.assign(new Error('Set confirm:true to submit as template.'), { status: 400 }));
        }
        return jsonResponse(await saveAsTemplate(env, jwtCtx, projectId, body));
      }
      if (action === 'main-page' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        if (!body.confirm) {
          return errorResponse(Object.assign(new Error('Set confirm:true to apply to Main Page.'), { status: 400 }));
        }
        return jsonResponse(await applyMainPage(env, jwtCtx, projectId, body));
      }
      if (action === 'media' && request.method === 'GET') {
        return jsonResponse(await listProjectMedia(env, jwtCtx, projectId));
      }
      if (action === 'media/import-template' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        if (!body.confirm) {
          return errorResponse(Object.assign(new Error('Set confirm:true to import template media.'), { status: 400 }));
        }
        return jsonResponse(await importMediaFromTemplate(env, jwtCtx, projectId, body));
      }
      if (action === 'media' && request.method === 'DELETE') {
        const body = await request.json().catch(() => ({}));
        if (!body.confirm) {
          return errorResponse(Object.assign(new Error('Set confirm:true to delete media.'), { status: 400 }));
        }
        return jsonResponse(await deleteProjectMedia(env, jwtCtx, projectId, body));
      }
      if (action === 'media/upload' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        return jsonResponse(await uploadProjectMedia(env, jwtCtx, projectId, body), { status: 201 });
      }
      if (action === 'media-dataset' && request.method === 'GET') {
        return jsonResponse(await getMediaDataset(env, jwtCtx, projectId));
      }
      if (action === 'media-dataset' && request.method === 'PATCH') {
        const body = await request.json().catch(() => ({}));
        return jsonResponse(await updateMediaDataset(env, jwtCtx, projectId, body));
      }
      if (action === 'responses' && request.method === 'GET') {
        requireAgentScope(auth, 'results:read');
        const url = new URL(request.url);
        const filters = {
          includePractice: url.searchParams.get('includePractice') === 'true',
          includeAnswers: url.searchParams.get('includeAnswers') === 'true',
          dataSource: url.searchParams.get('dataSource') || undefined,
          siliconRunId: url.searchParams.get('siliconRunId') || undefined,
          excludeFlagged: url.searchParams.get('excludeFlagged') === 'true',
          dateFrom: url.searchParams.get('dateFrom') || undefined,
          dateTo: url.searchParams.get('dateTo') || undefined,
          timezone: url.searchParams.get('timezone') || undefined,
          sessionId: url.searchParams.get('sessionId') || undefined,
          surveyRevision: url.searchParams.get('surveyRevision') || undefined,
          limit: url.searchParams.get('limit') || undefined,
          offset: url.searchParams.get('offset') || undefined,
        };
        return jsonResponse(await listResponses(env, jwtCtx, projectId, filters));
      }
      if (action === 'responses/export' && request.method === 'GET') {
        requireAgentScope(auth, 'results:read');
        const url = new URL(request.url);
        const filters = {
          format: url.searchParams.get('format') || 'json',
          includePractice: url.searchParams.get('includePractice') === 'true',
          excludeFlagged: url.searchParams.get('excludeFlagged') === 'true',
          dataSource: url.searchParams.get('dataSource') || undefined,
          siliconRunId: url.searchParams.get('siliconRunId') || undefined,
          dateFrom: url.searchParams.get('dateFrom') || undefined,
          dateTo: url.searchParams.get('dateTo') || undefined,
          timezone: url.searchParams.get('timezone') || undefined,
          sessionId: url.searchParams.get('sessionId') || undefined,
          surveyRevision: url.searchParams.get('surveyRevision') || undefined,
          questionName: url.searchParams.get('questionName') || undefined,
        };
        return jsonResponse(await exportResponses(env, jwtCtx, projectId, filters));
      }
      if (action === 'results/summary' && request.method === 'GET') {
        requireAgentScope(auth, 'results:read');
        const url = new URL(request.url);
        const filters = {
          view: url.searchParams.get('view') || undefined,
          includePractice: url.searchParams.get('includePractice') === 'true',
          excludeFlagged: url.searchParams.get('excludeFlagged') === 'true',
          dataSource: url.searchParams.get('dataSource') || undefined,
          siliconRunId: url.searchParams.get('siliconRunId') || undefined,
          dateFrom: url.searchParams.get('dateFrom') || undefined,
          dateTo: url.searchParams.get('dateTo') || undefined,
          timezone: url.searchParams.get('timezone') || undefined,
          sessionId: url.searchParams.get('sessionId') || undefined,
          surveyRevision: url.searchParams.get('surveyRevision') || undefined,
          questionName: url.searchParams.get('questionName') || undefined,
          dimensionId: url.searchParams.get('dimensionId') || undefined,
          mediaKey: url.searchParams.get('mediaKey') || undefined,
          catalogOffset: url.searchParams.get('catalogOffset') || undefined,
          catalogLimit: url.searchParams.get('catalogLimit') || undefined,
        };
        return jsonResponse(await summarizeResponses(env, jwtCtx, projectId, filters));
      }
      if (action === 'responses' && request.method === 'DELETE') {
        requireAgentScope(auth, 'surveys:write');
        const body = await request.json().catch(() => ({}));
        if (!body.confirm) {
          return errorResponse(Object.assign(new Error('Set confirm:true to delete a response.'), { status: 400 }));
        }
        return jsonResponse(await deleteResponse(env, jwtCtx, projectId, body));
      }
      if (action === 'draft' && request.method === 'GET') {
        requireAgentScope(auth, 'surveys:read');
        return jsonResponse(await getDraft(env, auth.accessToken, projectId, request));
      }
      if (action === 'draft' && request.method === 'PUT') {
        requireAgentScope(auth, 'surveys:write');
        const body = await request.json();
        const writer = auth.kind === 'mcp' ? 'codex' : 'browser-ai';
        return jsonResponse(await saveDraft(env, auth.accessToken, projectId, body, writer));
      }
      if (action === 'operations' && request.method === 'POST') {
        requireAgentScope(auth, 'surveys:write');
        const body = await request.json();
        return jsonResponse(await applyProjectOperations(env, auth.accessToken, projectId, body, 'codex'));
      }
      if (action === 'publish' && request.method === 'POST') {
        requireAgentScope(auth, 'surveys:publish');
        const body = await request.json().catch(() => ({}));
        return jsonResponse(await publishProject(env, auth.accessToken, projectId, body));
      }
      if (action === 'versions' && request.method === 'GET') {
        return jsonResponse(await listVersions(env, auth.accessToken, projectId));
      }
      if (action === 'rollback' && request.method === 'POST') {
        const body = await request.json();
        return jsonResponse(await rollbackProject(env, auth.accessToken, projectId, body));
      }
      if (action === 'validate' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        return jsonResponse(await validateProject(env, auth.accessToken, projectId, body));
      }
      if (action === 'preview-url' && request.method === 'GET') {
        return jsonResponse(await previewUrls(env, auth.accessToken, projectId, request));
      }
      if (action === 'lease' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        return jsonResponse(await acquireLease(env, auth.accessToken, auth.userId, projectId, body));
      }
      if (action === 'lease' && request.method === 'DELETE') {
        const body = await request.json().catch(() => ({}));
        return jsonResponse(await releaseLease(env, auth.accessToken, projectId, body));
      }
    }

    return jsonResponse({ success: false, error: 'Not found' }, { status: 404 });
  } catch (error) {
    return errorResponse(error);
  }
}
