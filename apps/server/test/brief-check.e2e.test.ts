import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PluginRegistry, runInWorkspace, type WorkspaceRouter } from '@renderweld/core';
import { startServer, type StartedServer } from '../src/index';
import { fakeEngine, tempDir } from '../../../packages/core/test/helpers';

/**
 * brief_check over REST and MCP (#297): the same questions both ways for a saved project and for a draft; reading
 * needs read, recording answers also needs write (as update_project) and is audited; another workspace's project is
 * a 404; with a strict brief (brief.strict, or validation.briefStrict "fail") render_project refuses with
 * brief_incomplete and the open questions, over REST and MCP alike.
 */
const { dir, cleanup } = tempDir('renderweld-brief-check-e2e-');
let server: StartedServer;
const keys = { writer: '', reader: '', b: '' };
const clients: Client[] = [];
const A = 'alpha';
const B = 'beta';

beforeAll(async () => {
  server = await startServer(
    { dataDir: join(dir, 'data'), port: 0, host: '127.0.0.1' },
    { registry: new PluginRegistry().registerEngine(fakeEngine('html')), env: { RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_RATE_LIMIT_PER_MINUTE: '0', RENDERWELD_PRE_AUTH_RATE_LIMIT_PER_MINUTE: '0' }, quiet: true }
  );
  const repos = server.service.repos as WorkspaceRouter;
  for (const id of [A, B]) await repos.workspaces.create({ id, name: id, status: 'active', createdAt: new Date().toISOString() });
  repos.invalidateWorkspaces();
  keys.writer = (await runInWorkspace(A, () => server.service.keys.create('alpha-writer', ['read', 'write', 'render']))).key;
  keys.reader = (await runInWorkspace(A, () => server.service.keys.create('alpha-reader', ['read']))).key;
  keys.b = (await runInWorkspace(B, () => server.service.keys.create('beta-writer', ['read', 'write', 'render']))).key;
}, 60_000);
afterAll(async () => {
  for (const c of clients) await c.close().catch(() => undefined);
  await server?.close();
  cleanup();
});

async function mcp(key: string) {
  const c = new Client({ name: 'brief-check-e2e', version: '0.0.0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  clients.push(c);
  return async (name: string, args: Record<string, unknown>) => {
    const r = await c.callTool({ name, arguments: args });
    const text = (r.content as Array<{ type: string; text: string }>).find((x) => x.type === 'text')!.text;
    return { isError: Boolean(r.isError), data: JSON.parse(text) };
  };
}
const rest = async (path: string, init: { method?: string; body?: unknown; key?: string } = {}) => {
  const r = await fetch(`${server.url}${path}`, {
    method: init.method ?? 'POST',
    headers: { authorization: `Bearer ${init.key ?? keys.writer}`, ...(init.body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  return { status: r.status, json: (await r.json().catch(() => null)) as any };
};
/** A square (1:1) video for LinkedIn: no goal, audience, length or language yet. */
const manifest = (projectId: string, brief: Record<string, unknown> = { platform: 'linkedin' }) => ({
  schemaVersion: '0.2',
  projectId,
  title: 'Brief check',
  brief,
  output: { width: 720, height: 720, fps: 30, format: 'mp4' },
  scenes: [{ id: 's', engine: 'html', template: 'html-title', durationSeconds: 2, props: { headline: 'Hello' } }],
});
const ids = (r: { questions: Array<{ id: string }> }) => r.questions.map((q) => q.id);

describe('brief_check over REST and MCP (#297)', () => {
  it('BCE-01 the same ranked questions over REST and MCP, for a saved project and for a draft', async () => {
    expect((await rest('/v1/projects', { body: manifest('square') })).status).toBe(201);
    const call = await mcp(keys.reader);
    const viaRest = await rest('/v1/projects/square/brief-check', { key: keys.reader });
    const viaMcp = await call('brief_check', { projectId: 'square' });
    expect(viaRest.status).toBe(200);
    expect(viaMcp.isError).toBe(false);
    expect(viaMcp.data).toEqual(viaRest.json);
    expect(viaRest.json).toMatchObject({ projectId: 'square', version: 1, complete: false, strict: false, required: ['goal', 'audience', 'length'] });
    // A square video for LinkedIn: no size question (the platform explains it).
    expect(ids(viaRest.json)).not.toContain('size');
    expect(viaRest.json.questions[0]).toMatchObject({ id: 'goal', rank: 1, field: 'brief.goal', kind: 'missing', impact: 'high', required: true, why: expect.any(String), options: expect.any(Array) });

    const draft = { brief: { platform: 'youtube' }, output: { width: 1080, height: 1920 } };
    const draftRest = await rest('/v1/brief-check', { key: keys.reader, body: { manifest: draft, answers: { 'size-platform': '1920x1080' } } });
    const draftMcp = await call('brief_check', { manifest: draft, answers: { 'size-platform': '1920x1080' } });
    expect(draftRest.status).toBe(200);
    expect(draftMcp.data).toEqual(draftRest.json);
    expect(draftRest.json).toMatchObject({ recorded: ['size-platform'], manifest: { output: { width: 1920, height: 1080 }, brief: { answered: { 'size-platform': '1920x1080' } } } });
    expect((await rest('/v1/brief-check', { key: keys.reader, body: {} })).json.error.code).toBe('bad_request');
    expect((await call('brief_check', {})).data.error.code).toBe('bad_request');
    // Nothing was stored by the draft.
    expect((await rest('/v1/projects', { method: 'GET', key: keys.reader })).json.projects.map((p: { id: string }) => p.id)).toEqual(['square']);
  });

  it('BCE-02 recording answers needs write over REST and MCP, writes a new version and is audited', async () => {
    const reader = await mcp(keys.reader);
    const writer = await mcp(keys.writer);
    const denied = await rest('/v1/projects/square/brief-check', { key: keys.reader, body: { answers: { goal: 'Book a demo' } } });
    expect(denied).toMatchObject({ status: 403, json: { error: { code: 'forbidden', details: { scope: 'write' } } } });
    expect((await reader('brief_check', { projectId: 'square', answers: { goal: 'Book a demo' } })).data.error).toMatchObject({ code: 'forbidden' });

    const r = await rest('/v1/projects/square/brief-check', { body: { answers: { goal: 'Book a demo', audience: 'ops leads' } } });
    expect(r).toMatchObject({ status: 200, json: { version: 2, recorded: ['goal', 'audience'], required: ['length'] } });
    const m = await writer('brief_check', { projectId: 'square', answers: { length: '2' }, expectedVersion: 2 });
    expect(m.data).toMatchObject({ version: 3, complete: true, required: [] });
    expect((await writer('brief_check', { projectId: 'square', answers: { music: 'none' }, expectedVersion: 2 })).data.error.code).toBe('version_conflict');
    expect((await rest('/v1/projects/square/brief-check?expectedVersion=2', { body: { answers: { music: 'none' } } })).json.error.code).toBe('version_conflict');
    const stored = (await rest('/v1/projects/square', { method: 'GET' })).json;
    expect(stored.manifest.brief).toMatchObject({ goal: 'Book a demo', audience: 'ops leads', targetSeconds: 2, answered: { goal: 'Book a demo', audience: 'ops leads', length: '2' } });
    const audit = await runInWorkspace(A, () => server.service.listAuditEvents({ action: 'project.brief_answer' }));
    expect(audit.events.map((e) => (e.data as { questions: string[] }).questions)).toEqual([['length'], ['goal', 'audience']]); // newest first
  });

  it('BCE-03 another workspace\'s project is not found over REST and MCP, with or without answers', async () => {
    const b = await mcp(keys.b);
    expect((await rest('/v1/projects/square/brief-check', { key: keys.b })).status).toBe(404);
    expect((await rest('/v1/projects/square/brief-check', { key: keys.b, body: { answers: { goal: 'x' } } })).status).toBe(404);
    expect((await b('brief_check', { projectId: 'square' })).data.error.code).toBe('not_found');
    expect((await b('brief_check', { projectId: 'square', answers: { goal: 'x' } })).data.error.code).toBe('not_found');
    expect((await rest('/v1/projects/square', { method: 'GET' })).json.meta.version).toBe(3);
  });

  it('BCE-04 a strict brief refuses render_project with brief_incomplete over REST and MCP; answering lets it render', async () => {
    const call = await mcp(keys.writer);
    expect((await rest('/v1/projects', { body: manifest('strict', { strict: true, goal: 'Book a demo', audience: 'ops leads', targetSeconds: 2 }) })).status).toBe(201);
    const viaRest = await rest('/v1/projects/strict/renders', { body: {} });
    expect(viaRest.status).toBe(422);
    expect(viaRest.json.error).toMatchObject({ code: 'brief_incomplete', details: { setting: 'brief.strict', questions: [{ id: 'platform', field: 'brief.platform' }, { id: 'size', field: 'output' }] } });
    const viaMcp = await call('render_project', { projectId: 'strict' });
    expect(viaMcp.isError).toBe(true);
    expect(viaMcp.data.error).toEqual(viaRest.json.error);
    // validate_project reports each as an error at its field; a preview still runs.
    const v = await call('validate_project', { projectId: 'strict' });
    expect(v.data.ok).toBe(false);
    expect(v.data.errors.map((e: { path: string }) => e.path)).toEqual(['brief.platform', 'output']);
    expect((await rest('/v1/projects/strict/preview', { body: {} })).status).toBe(202);

    // The server-wide setting does the same for a project without brief.strict.
    expect((await rest('/v1/projects', { body: manifest('server') })).status).toBe(201);
    await server.service.updateConfig({ 'validation.briefStrict': 'fail' });
    try {
      expect((await call('render_project', { projectId: 'server' })).data.error).toMatchObject({ code: 'brief_incomplete', details: { setting: 'validation.briefStrict' } });
      expect((await rest('/v1/projects/server/renders', { body: {} })).json.error.code).toBe('brief_incomplete');
    } finally {
      await server.service.updateConfig({ 'validation.briefStrict': null });
    }
    expect((await rest('/v1/projects/server/renders', { body: {} })).status).toBe(202);

    await call('brief_check', { projectId: 'strict', answers: { platform: 'linkedin' } });
    expect((await rest('/v1/projects/strict/renders', { body: {} })).status).toBe(202);
  });
});
