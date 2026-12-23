import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { exportResponses } from './resultsHandlers.mjs';
import { syntheticResponses, syntheticSurveyConfig } from '../../src/lib/__fixtures__/syntheticResults.js';

const PROJECT_ID = '11111111-2222-4333-8444-555555555555';

// A small stand-in for the database: no slim-rows function (404, so the loader
// reads plain rows), key pages by cursor, rows by id.
function stubFetch({ project, responses }) {
  const original = globalThis.fetch;
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    if (u.pathname.includes('/rest/v1/rpc/')) return json({ code: 'PGRST202', message: 'no such function' }, 404);
    if (u.pathname.endsWith('/rest/v1/projects')) return json([project]);
    if (u.pathname.endsWith('/rest/v1/survey_responses')) {
      const ids = u.searchParams.get('id');
      if (ids) return json(responses.filter((r) => ids.includes(JSON.stringify(r.id))));
      const sorted = [...responses].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      const after = /created_at\.lt\."([^"]+)"/.exec(u.searchParams.get('or') || '')?.[1];
      const rest = after ? sorted.filter((r) => r.created_at < after) : sorted;
      return json(rest.slice(0, Number(u.searchParams.get('limit')) || rest.length).map(({ id, created_at, project_id }) => ({ id, created_at, project_id })));
    }
    return json([]);
  };
  return () => { globalThis.fetch = original; };
}

describe('dataset_package export (Agent API / MCP / Python SDK)', () => {
  it('returns the same citable package files as the Results page', async () => {
    const config = syntheticSurveyConfig({ images: 6 });
    const responses = syntheticResponses(12, { config }).map((r, i) => ({ ...r, id: `r${i}`, project_id: PROJECT_ID, created_at: new Date(Date.UTC(2026, 8, 1, i)).toISOString() }));
    const project = {
      id: PROJECT_ID,
      name: 'Street study',
      user_id: 'u1',
      survey_config: config,
      metadata: { datasetRelease: { title: 'Street perception 2026', license: 'CC0-1.0', authors: [{ name: 'Sijie Yang' }], doi: '10.5281/zenodo.42' } },
    };
    const restore = stubFetch({ project, responses });
    try {
      const env = { SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'a' };
      const result = await exportResponses(env, { userId: 'u1', serviceRole: true }, PROJECT_ID, { format: 'dataset_package' });
      assert.match(result.datasetPackage.folder, /^street-perception-2026_v1\.0_/);
      const paths = result.datasetPackage.files.map((f) => f.path);
      for (const p of ['README.md', 'LICENSE', 'CITATION.cff', 'datapackage.json', 'stimuli/manifest.csv', 'survey/survey.json', 'data/responses_wide.csv', 'data/references.bib']) {
        assert.ok(paths.includes(p), `missing ${p}`);
      }
      const cff = result.datasetPackage.files.find((f) => f.path === 'CITATION.cff').content;
      assert.match(cff, /10\.5281\/zenodo\.42/);
      const wide = result.datasetPackage.files.find((f) => f.path === 'data/responses_wide.csv').content;
      assert.match(wide, /P0001/);
    } finally {
      restore();
    }
  });
});

describe('MCP tools used by the Python SDK', () => {
  it('lists the read-only silicon tools and the dataset_package format', async () => {
    const { handleMcpRequest } = await import('../mcp/server.mjs');
    const req = new Request('https://sp-survey.org/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    const res = await handleMcpRequest(req, {}, { kind: 'mcp', userId: 'u1', scopes: [] });
    const { result } = await res.json();
    const names = result.tools.map((t) => t.name);
    assert.ok(names.includes('silicon_list_runs'));
    assert.ok(names.includes('silicon_run_responses'));
    const exp = result.tools.find((t) => t.name === 'survey_export_responses');
    assert.ok(exp.inputSchema.properties.format.enum.includes('dataset_package'));
  });

  it('silicon tools need the results:read scope', async () => {
    const { handleMcpRequest } = await import('../mcp/server.mjs');
    const req = new Request('https://sp-survey.org/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'silicon_list_runs', arguments: { projectId: PROJECT_ID } } }) });
    const res = await handleMcpRequest(req, {}, { kind: 'mcp', userId: 'u1', scopes: ['surveys:read'] });
    const { result } = await res.json();
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /results:read/);
  });
});

describe('Qualtrics import over MCP', () => {
  const call = async (args, scopes = ['surveys:write']) => {
    const { handleMcpRequest } = await import('../mcp/server.mjs');
    const req = new Request('https://sp-survey.org/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'survey_import_qualtrics', arguments: args } }) });
    const env = { SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'a' };
    const res = await handleMcpRequest(req, env, { kind: 'mcp', userId: 'u1', scopes });
    return (await res.json()).result;
  };

  it('needs surveys:write and rejects files that are not .qsf', async () => {
    const denied = await call({ qsf: {} }, ['surveys:read']);
    assert.equal(denied.isError, true);
    const bad = await call({ qsf: '{"project":{}}' });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /not a Qualtrics survey file/);
  });

  it('creates a project from the converted survey and returns the report', async () => {
    const { QUALTRICS_SAMPLE } = await import('../../src/lib/__fixtures__/qualtricsSample.js');
    const original = globalThis.fetch;
    const posted = [];
    globalThis.fetch = async (url, init = {}) => {
      if (init.method === 'POST' && String(url).includes('/rest/v1/projects')) {
        const row = JSON.parse(init.body);
        posted.push(row);
        return new Response(JSON.stringify([row]), { status: 201, headers: { 'content-type': 'application/json' } });
      }
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    };
    try {
      const result = await call({ qsf: JSON.stringify(QUALTRICS_SAMPLE) });
      const body = JSON.parse(result.content[0].text);
      assert.equal(result.isError, false, result.content[0].text);
      assert.equal(body.qualtricsReport.converted, 11);
      assert.equal(posted.length, 1);
      const config = Array.isArray(posted[0]) ? posted[0][0].survey_config : posted[0].survey_config;
      assert.equal(config.title, 'Street perception pilot');
      assert.ok(config.pages.some((p) => p.elements.some((e) => e.name === 'safety_matrix' && e.type === 'matrix')));
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('Silicon batch tools over MCP', () => {
  const call = async (name, args, scopes = ['surveys:write', 'results:read']) => {
    const { handleMcpRequest } = await import('../mcp/server.mjs');
    const req = new Request('https://sp-survey.org/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } }) });
    const env = { SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'a' };
    const res = await handleMcpRequest(req, env, { kind: 'mcp', userId: 'u1', scopes });
    return (await res.json()).result;
  };

  it('lists the four new tools', async () => {
    const { handleMcpRequest } = await import('../mcp/server.mjs');
    const req = new Request('https://sp-survey.org/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    const res = await handleMcpRequest(req, {}, { kind: 'mcp', userId: 'u1', scopes: [] });
    const names = (await res.json()).result.tools.map((t) => t.name);
    for (const name of ['silicon_personas', 'silicon_personas_add', 'silicon_start_run', 'silicon_run_control']) assert.ok(names.includes(name), name);
  });

  it('starting or resuming a run needs confirm:true, and writing needs surveys:write', async () => {
    const start = await call('silicon_start_run', { projectId: PROJECT_ID });
    assert.equal(start.isError, true);
    assert.match(start.content[0].text, /confirm:true/);
    const resume = await call('silicon_run_control', { runId: 'r1', action: 'resume' });
    assert.equal(resume.isError, true);
    assert.match(resume.content[0].text, /confirm:true/);
    const denied = await call('silicon_personas_add', { projectId: PROJECT_ID, personas: [{ name: 'A01' }] }, ['results:read']);
    assert.equal(denied.isError, true);
    assert.match(denied.content[0].text, /surveys:write/);
  });

  it('adds personas only to the caller\'s own project, filtered by user', async () => {
    const calls = [];
    const restore = mockFetch(async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method || 'GET', body: init.body });
      if (String(url).includes('/rest/v1/projects')) return new Response(JSON.stringify([{ id: PROJECT_ID }]), { status: 200 });
      if (String(url).includes('/rest/v1/silicon_personas')) {
        const rows = JSON.parse(init.body).map((row, i) => ({ ...row, id: `p${i}` }));
        return new Response(JSON.stringify(rows), { status: 201 });
      }
      return new Response('[]', { status: 200 });
    });
    try {
      const result = await call('silicon_personas_add', { projectId: PROJECT_ID, personas: [{ name: 'A01', prompt: 'You are 30.' }, { name: 'A02' }] });
      assert.notEqual(result.isError, true, result.content?.[0]?.text);
      const body = JSON.parse(result.content[0].text);
      assert.deepEqual(body.created.map((p) => p.name), ['A01', 'A02']);
      const projectRead = calls.find((c) => c.url.includes('/rest/v1/projects'));
      assert.match(projectRead.url, /user_id=eq\.u1/);
      const dup = await call('silicon_personas_add', { projectId: PROJECT_ID, personas: [{ name: 'A01' }, { name: 'A01' }] });
      assert.equal(dup.isError, true);
    } finally {
      restore();
    }
  });
});

function mockFetch(handler) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  return () => { globalThis.fetch = original; };
}
