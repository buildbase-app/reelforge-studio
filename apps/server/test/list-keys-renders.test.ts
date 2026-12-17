import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PluginRegistry, encodeCursor } from '@renderweld/core';
import { startServer, type StartedServer } from '../src/index';
import { fakeEngine, tempDir } from '../../../packages/core/test/helpers';
import { testDatabase } from './serverProcess';

/**
 * Paged list_keys and list_renders over REST and MCP (#201), on the server's database (RENDERWELD_TEST_DB):
 * limit / cursor / nextCursor as D-102, the same pages on both transports; list_renders reads the database and never
 * the storage driver, answers what get_render_output answers, and drops renders that are deleted (delete_render, or
 * files gone from storage, cleared by the cleanup).
 */
const { dir, cleanup } = tempDir('renderweld-list-keys-renders-');
const sample = JSON.parse(readFileSync(new URL('../../../examples/sample-reel.json', import.meta.url), 'utf8'));
const dataDir = join(dir, 'data');
const PROJECT = 'lk-reel';
let server: StartedServer;
let env: Record<string, string>;
let adminKey: string;
let readKey: string;
const runIds: string[] = [];
let dropDb: () => Promise<void> = async () => undefined;
const registry = () => new PluginRegistry().registerEngine(fakeEngine('remotion')).registerEngine(fakeEngine('motion-canvas'));
const start = () => startServer({ dataDir, port: 0, host: '127.0.0.1' }, { registry: registry(), env: { ...env, RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_STORAGE_SWEEP_INTERVAL_MINUTES: '0' }, quiet: true });

beforeAll(async () => {
  const database = await testDatabase(dir);
  dropDb = database.drop;
  env = database.env;
  server = await start();
  adminKey = (await server.service.keys.create('admin', ['admin', 'owner'])).key;
  readKey = (await server.service.keys.create('reader', ['read'])).key;
  for (let i = 0; i < 9; i++) await server.service.keys.create(`agent-${i}`, ['read', 'render']);
  await server.service.createProject({ ...sample, projectId: PROJECT });
  await server.service.createProject({ ...sample, projectId: 'lk-other' });
  for (const start of [() => server.service.startRender(PROJECT), () => server.service.preview(PROJECT), () => server.service.startRender(PROJECT), () => server.service.startRender(PROJECT)]) {
    const job = await server.service.jobs.waitFor((await start()).id, 120_000);
    expect(job.status, JSON.stringify(job.error)).toBe('succeeded');
    runIds.unshift(job.result!.renderId as string);
  }
  // A new process: nothing in memory, everything from the database.
  await server.close();
  server = await start();
}, 240_000);
afterAll(async () => {
  await server?.close();
  await dropDb();
  cleanup();
});

async function rest(path: string, key = adminKey, init: RequestInit = {}) {
  const r = await fetch(`${server.url}${path}`, { ...init, headers: { authorization: `Bearer ${key}` } });
  const text = await r.text();
  return { status: r.status, json: (text ? JSON.parse(text) : null) as any };
}

async function mcp<T>(key: string, fn: (call: (name: string, args?: Record<string, unknown>) => Promise<{ isError: boolean; json: any }>) => Promise<T>) {
  const client = new Client({ name: 'renderweld-list-test', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  try {
    return await fn(async (name, args = {}) => {
      const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ type: string; text?: string }> };
      const text = r.content.find((c) => c.type === 'text')?.text ?? '';
      let json: unknown = text;
      try {
        json = JSON.parse(text);
      } catch {
        // SDK input validation errors are plain text
      }
      return { isError: r.isError === true, json };
    });
  } finally {
    await client.close();
  }
}

/** Every page over REST and over MCP; both must give the same items in the same order. */
async function walkBoth(path: string, tool: string, args: Record<string, unknown>, field: string, limit: number) {
  const viaRest: any[] = [];
  let cursor: string | null = null;
  do {
    const r = await rest(`${path}?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    expect(r.status).toBe(200);
    expect(r.json[field].length).toBeLessThanOrEqual(limit);
    viaRest.push(...r.json[field]);
    cursor = r.json.nextCursor;
  } while (cursor);
  const viaMcp: any[] = await mcp(adminKey, async (call) => {
    const out: any[] = [];
    let c: string | null = null;
    do {
      const r = await call(tool, { ...args, limit, ...(c ? { cursor: c } : {}) });
      expect(r.isError, JSON.stringify(r.json)).toBe(false);
      out.push(...r.json[field]);
      c = r.json.nextCursor;
    } while (c);
    return out;
  });
  return { viaRest, viaMcp };
}

/** The fields of a render that are signed when it is read (a second apart they differ). */
const unsigned = (r: any) => JSON.parse(JSON.stringify(r, (k, v) => (k === 'downloadUrl' || k === 'downloadUrlExpiresAt' ? undefined : v)));

describe('list_keys (#201)', () => {
  it('LKR-01 pages newest first over REST and MCP, the same pages, every key once', async () => {
    const { viaRest, viaMcp } = await walkBoth('/v1/keys', 'list_keys', {}, 'keys', 4);
    expect(viaRest.map((k) => k.id)).toEqual(viaMcp.map((k) => k.id));
    expect(viaRest).toHaveLength(11);
    expect(new Set(viaRest.map((k) => k.id)).size).toBe(11);
    const order = [...viaRest].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    expect(viaRest.map((k) => k.id)).toEqual(order.map((k) => k.id));
    expect(JSON.stringify(viaRest)).not.toMatch(/"(hash|salt)"/);
    // Without arguments: the first page (50), with nextCursor null here.
    const first = await rest('/v1/keys');
    expect(first.json.keys).toHaveLength(11);
    expect(first.json.nextCursor).toBeNull();
  });

  it('LKR-02 bad limits and cursors are 400 on both transports; a cursor of another list is refused; admin only', async () => {
    for (const q of ['limit=0', 'limit=201', 'limit=x', 'cursor=nope', `cursor=${encodeCursor('projects', '', { createdAt: '2026-01-01T00:00:00.000Z', id: 'x' })}`]) {
      const r = await rest(`/v1/keys?${q}`);
      expect(r.status, q).toBe(400);
      expect(r.json.error.code).toBe('bad_request');
    }
    expect((await rest('/v1/keys', readKey)).status).toBe(403);
    await mcp(adminKey, async (call) => {
      expect((await call('list_keys', { limit: 0 })).isError).toBe(true);
      expect((await call('list_keys', { cursor: encodeCursor('renders', PROJECT, { createdAt: '2026-01-01T00:00:00.000Z', id: 'x' }) })).json.error.code).toBe('bad_request');
    });
  });
});

describe('list_renders (#201)', () => {
  it('LKR-03 pages newest first over REST and MCP with the same items get_render_output answers', async () => {
    const { viaRest, viaMcp } = await walkBoth(`/v1/projects/${PROJECT}/renders`, 'list_renders', { projectId: PROJECT }, 'renders', 3);
    expect(viaRest.map((r) => r.renderId)).toEqual(runIds);
    expect(viaMcp.map((r) => r.renderId)).toEqual(runIds);
    expect(viaRest.map((r) => r.kind)).toEqual(['render', 'render', 'preview', 'render']);
    for (const r of viaRest) {
      const one = await rest(`/v1/renders/${r.renderId}`);
      expect(unsigned(r)).toEqual(unsigned(one.json));
      // The links work.
      expect((await fetch(r.downloadUrl)).status).toBe(200);
    }
    expect((await rest('/v1/projects/lk-other/renders')).json).toEqual({ renders: [], nextCursor: null });
    // A cursor is bound to its project.
    const page = await rest(`/v1/projects/${PROJECT}/renders?limit=1`);
    expect((await rest(`/v1/projects/lk-other/renders?cursor=${encodeURIComponent(page.json.nextCursor)}`)).status).toBe(400);
    expect((await rest('/v1/projects/lk-nosuch/renders')).status).toBe(404);
  });

  it('LKR-04 reads the database only: no storage driver call, whatever the page size', async () => {
    const driver = server.service.storage.driver as unknown as Record<string, (...a: unknown[]) => unknown>;
    const io = ['list', 'get', 'stat', 'put', 'delete', 'copy', 'head', 'exists'].filter((m) => typeof driver[m] === 'function');
    expect(io).toEqual(expect.arrayContaining(['list', 'get', 'stat']));
    const spies = io.map((m) => vi.spyOn(driver, m));
    try {
      for (const limit of [1, 2, 50]) expect((await rest(`/v1/projects/${PROJECT}/renders?limit=${limit}`)).status).toBe(200);
      await mcp(readKey, async (call) => expect((await call('list_renders', { projectId: PROJECT })).json.renders).toHaveLength(4));
      for (const [i, s] of spies.entries()) expect(s.mock.calls.length, `storage driver ${io[i]}`).toBe(0);
      // The control: get_render_output does read storage, so the spies see calls when there are some.
      await rest(`/v1/renders/${runIds[0]}`);
      expect(spies.reduce((n, s) => n + s.mock.calls.length, 0)).toBeGreaterThan(0);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });

  it('LKR-05 the first download shows in the list as get_render_output shows it', async () => {
    const id = runIds[1]!;
    expect((await fetch(`${server.url}/v1/renders/${id}/output`, { headers: { authorization: `Bearer ${adminKey}` } })).status).toBe(200);
    const listed = (await rest(`/v1/projects/${PROJECT}/renders`)).json.renders.find((r: any) => r.renderId === id);
    const one = (await rest(`/v1/renders/${id}`)).json;
    expect(one.retention.downloadedAt).toEqual(expect.any(String));
    expect(listed.retention).toEqual(one.retention);
  });

  it('LKR-06 a deleted render leaves the list: delete_render at once, files gone from storage at the next cleanup', async () => {
    const [newest, second] = runIds as [string, string];
    expect((await rest(`/v1/renders/${newest}`, adminKey, { method: 'DELETE' })).status).toBeLessThan(300);
    expect((await rest(`/v1/projects/${PROJECT}/renders`)).json.renders.map((r: any) => r.renderId)).toEqual(runIds.slice(1));
    // Outside the server (an operator, a bucket lifecycle rule): the files of one render disappear.
    const d = server.service.storage.driver;
    for (const o of await d.list(`projects/${PROJECT}/renders/${second}/`)) await d.delete(o.key);
    expect((await rest(`/v1/projects/${PROJECT}/renders`)).json.renders.map((r: any) => r.renderId)).toContain(second);
    const dry = await fetch(`${server.url}/v1/storage/cleanup`, { method: 'POST', headers: { authorization: `Bearer ${adminKey}`, 'content-type': 'application/json' }, body: '{"dryRun":true}' });
    expect(dry.status).toBe(200);
    expect((await rest(`/v1/projects/${PROJECT}/renders`)).json.renders.map((r: any) => r.renderId)).toContain(second);
    const real = await fetch(`${server.url}/v1/storage/cleanup`, { method: 'POST', headers: { authorization: `Bearer ${adminKey}`, 'content-type': 'application/json' }, body: '{}' });
    expect(real.status).toBe(200);
    expect((await rest(`/v1/projects/${PROJECT}/renders`)).json.renders.map((r: any) => r.renderId)).toEqual(runIds.slice(2));
  });
});
