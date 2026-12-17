import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Webhook } from 'standardwebhooks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PluginRegistry, runInWorkspace, type WorkspaceRouter } from '@renderweld/core';
import { startServer, type StartedServer } from '../src/index';
import { fakeEngine, tempDir } from '../../../packages/core/test/helpers';
import { testDatabase } from './serverProcess';

/**
 * render_batch (#308) over REST and MCP (fake html engine, no browser), with a local receiver that verifies
 * every webhook with the official standardwebhooks library:
 *
 * BATCH-E2E-1 REST: render scope to start, read scope to follow; batch.completed once, signed, with the counts;
 *             outputs as signed links that download without a key; list_batches pages.
 * BATCH-E2E-2 a URL source goes through the SSRF-safe import: private, loopback and http:// refused, no batch.
 * BATCH-E2E-3 limits: more rows than render.batch.maxRows, or than the key may have queued, refused up front.
 * BATCH-E2E-4 another workspace sees none of it: batch, rows, outputs, data file; it cannot cancel it.
 * BATCH-E2E-5 MCP: render_batch (refused for a read key), get_batch, list_batches, get_batch_outputs, cancel_batch.
 * BATCH-E2E-6 url rows store the file, so they need the write scope as well as render: a render-only key is refused
 *             (REST and MCP) before anything is fetched or stored; its inline rows render.
 */
const { dir, cleanup } = tempDir('renderweld-batch-e2e-');
let server: StartedServer;
const keys = { admin: '', write: '', read: '', other: '', render: '' };
let dropDb: () => Promise<void> = async () => undefined;
const received: Array<{ path: string; headers: IncomingMessage['headers']; body: string }> = [];
let receiver: Server;
let secret = '';

const template = {
  schemaVersion: '0.2',
  projectId: 'promo',
  title: 'Promo for {{name}}',
  output: { width: 160, height: 288, fps: 30, format: 'mp4' },
  variables: { name: { type: 'text', default: 'Ada', maxChars: 40 } },
  assets: [],
  scenes: [
    { id: 'intro', engine: 'html', template: 'html-title', durationSeconds: 1, props: { headline: 'Welcome' } },
    { id: 'offer', engine: 'html', template: 'html-title', durationSeconds: 1, props: { headline: 'Hi {{name}}' } },
  ],
};

async function rest(key: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${server.url}${path}`, { method, headers: { authorization: `Bearer ${key}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : undefined };
}
const until = async (fn: () => boolean | Promise<boolean>, ms = 60_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('condition not met in time');
};
const batchEvents = (id: string) =>
  received.filter((r) => r.path === '/batches').map((r) => new Webhook(secret).verify(r.body, r.headers as Record<string, string>) as { type: string; dedupeKey?: string; data: any }).filter((e) => e.data.batch.id === id);

beforeAll(async () => {
  receiver = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      received.push({ path: (req.url ?? '/').split('?')[0]!, headers: req.headers, body });
      res.writeHead(200).end();
    });
  });
  await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
  const database = await testDatabase(dir);
  dropDb = database.drop;
  server = await startServer(
    { dataDir: join(dir, 'data'), port: 0, host: '127.0.0.1' },
    {
      registry: new PluginRegistry().registerEngine(fakeEngine('html', { cacheable: true })),
      env: {
        ...database.env,
        RENDERWELD_LICENCE_MODE: 'off',
        RENDERWELD_RATE_LIMIT_PER_MINUTE: '0',
        RENDERWELD_SECRET_KEY: 'batch-e2e-secret-key-0123456789abcdef',
        RENDERWELD_WEBHOOKS_ALLOW_HTTP: 'true',
        RENDERWELD_WEBHOOKS_ALLOW_PRIVATE_NETWORKS: 'true',
        RENDERWELD_RENDER_BATCH_MAX_ROWS: '5',
        RENDERWELD_MAX_QUEUED_JOBS_PER_KEY: '4',
      },
      quiet: true,
    }
  );
  const repos = server.service.repos as WorkspaceRouter;
  await repos.workspaces.create({ id: 'other', name: 'other', status: 'active', createdAt: new Date().toISOString() });
  repos.invalidateWorkspaces();
  keys.admin = (await server.service.keys.create('admin', ['admin', 'owner', 'read', 'write', 'render'])).key;
  keys.write = (await server.service.keys.create('batch-write', ['read', 'write', 'render'])).key;
  keys.read = (await server.service.keys.create('batch-read', ['read'])).key;
  keys.render = (await server.service.keys.create('batch-render', ['read', 'render'])).key;
  keys.other = (await runInWorkspace('other', () => server.service.keys.create('other', ['read', 'write', 'render']))).key;
  const hook = await rest(keys.admin, 'POST', '/v1/webhooks', { name: 'batches', url: `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/batches`, events: ['batch.completed'] });
  expect(hook.status, JSON.stringify(hook.json)).toBe(201);
  secret = hook.json.secret;
  expect((await rest(keys.write, 'POST', '/v1/projects', { manifest: template })).status).toBe(201);
  expect((await rest(keys.other, 'POST', '/v1/projects', { manifest: template })).status).toBe(201);
}, 60_000);
afterAll(async () => {
  await server?.close();
  receiver?.closeAllConnections();
  await new Promise((r) => receiver?.close(r));
  await dropDb();
  cleanup();
});

let batchId = '';

describe('BATCH-E2E render_batch over REST and MCP (#308)', () => {
  it('BATCH-E2E-1 starts with render scope, follows with read scope; batch.completed once, signed; outputs download without a key', async () => {
    expect((await rest(keys.read, 'POST', '/v1/projects/promo/batches', { rows: [{ name: 'Lin' }] })).status).toBe(403);
    const started = await rest(keys.write, 'POST', '/v1/projects/promo/batches', { rows: [{ name: 'Lin' }, { name: 'Grace' }] });
    expect(started.status, JSON.stringify(started.json)).toBe(202);
    batchId = started.json.batch.id;
    expect(started.json.batch).toMatchObject({ projectId: 'promo', rows: 2, status: 'running', options: { priority: 'batch' } });
    await until(async () => (await rest(keys.read, 'GET', `/v1/batches/${batchId}`)).json.batch.status === 'completed');
    await until(() => batchEvents(batchId).length > 0, 30_000);
    await new Promise((r) => setTimeout(r, 300));
    const sent = batchEvents(batchId);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: 'batch.completed', dedupeKey: `batch:${batchId}`, data: { batch: { status: 'completed', rows: 2, counts: { succeeded: 2, failed: 0 } } } });
    const got = await rest(keys.read, 'GET', `/v1/batches/${batchId}?limit=1`);
    expect(got.json.rows).toEqual([expect.objectContaining({ row: 0, status: 'succeeded', renderId: expect.stringMatching(/^run_/) })]);
    expect(got.json.nextCursor).toBe('1');
    const outs = await rest(keys.read, 'GET', `/v1/batches/${batchId}/outputs`);
    expect(outs.status).toBe(200);
    expect(outs.json.outputs).toHaveLength(2);
    const file = await fetch(outs.json.outputs[1].downloadUrl);
    expect(file.status).toBe(200);
    expect((await file.arrayBuffer()).byteLength).toBeGreaterThan(1000);
    // list_batches: keyset pages.
    const second = await rest(keys.write, 'POST', '/v1/projects/promo/batches', { rows: [{ name: 'Mo' }] });
    expect(second.status).toBe(202);
    const p1 = await rest(keys.read, 'GET', '/v1/batches?projectId=promo&limit=1');
    expect(p1.json.batches.map((b: { id: string }) => b.id)).toEqual([second.json.batch.id]);
    const p2 = await rest(keys.read, 'GET', `/v1/batches?projectId=promo&limit=1&cursor=${p1.json.nextCursor}`);
    expect(p2.json.batches.map((b: { id: string }) => b.id)).toEqual([batchId]);
    await until(async () => (await rest(keys.read, 'GET', `/v1/batches/${second.json.batch.id}`)).json.batch.status === 'completed');
  }, 120_000);

  it('BATCH-E2E-2 a URL source goes through the SSRF-safe import: loopback, private, link-local and http:// are refused', async () => {
    const before = (await rest(keys.read, 'GET', '/v1/batches')).json.batches.length;
    for (const url of ['https://127.0.0.1/rows.csv', 'https://10.1.2.3/rows.csv', 'https://169.254.169.254/latest/meta-data', 'https://localhost/rows.csv', 'http://example.com/rows.csv', `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/rows.csv`]) {
      const r = await rest(keys.write, 'POST', '/v1/projects/promo/batches', { url });
      expect(r.status, url).toBe(400);
      expect(r.json.error.code, url).toBe('url_not_allowed');
    }
    expect((await rest(keys.read, 'GET', '/v1/batches')).json.batches.length).toBe(before);
    expect(received.filter((r) => r.path === '/rows.csv')).toEqual([]);
  });

  it('BATCH-E2E-3 refuses a batch over render.batch.maxRows or over what the key may have queued, before anything is queued', async () => {
    const jobs = (await rest(keys.read, 'GET', '/v1/jobs?limit=200')).json.jobs.length;
    const six = await rest(keys.write, 'POST', '/v1/projects/promo/batches', { rows: Array.from({ length: 6 }, () => ({})) });
    expect(six.status).toBe(422);
    expect(six.json.error).toMatchObject({ code: 'render_limit_exceeded', details: { limits: [{ limit: 'render.batch.maxRows', max: 5, actual: 6 }, { limit: 'limits.maxQueuedJobsPerKey', max: 4, actual: 6 }] } });
    const five = await rest(keys.write, 'POST', '/v1/projects/promo/batches', { rows: Array.from({ length: 5 }, () => ({})) });
    expect(five.json.error).toMatchObject({ code: 'render_limit_exceeded', details: { limits: [{ limit: 'limits.maxQueuedJobsPerKey', max: 4, actual: 5 }] } });
    expect((await rest(keys.read, 'GET', '/v1/jobs?limit=200')).json.jobs.length).toBe(jobs);
  });

  it('BATCH-E2E-4 another workspace sees none of it: the batch, its rows and outputs, a data file; it cannot cancel it', async () => {
    for (const path of [`/v1/batches/${batchId}`, `/v1/batches/${batchId}/outputs`]) {
      const r = await rest(keys.other, 'GET', path);
      expect(r.status, path).toBe(404);
    }
    expect((await rest(keys.other, 'POST', `/v1/batches/${batchId}/cancel`)).status).toBe(404);
    expect((await rest(keys.other, 'GET', '/v1/batches')).json.batches).toEqual([]);
    const renderId = (await rest(keys.read, 'GET', `/v1/batches/${batchId}`)).json.rows[0].renderId;
    expect((await rest(keys.other, 'GET', `/v1/renders/${renderId}`)).status).toBe(404);
    // A data file of the default workspace, named from the other one.
    const form = new FormData();
    form.set('file', new Blob(['name\nZed\n'], { type: 'text/csv' }), 'rows.csv');
    const up = await fetch(`${server.url}/v1/assets`, { method: 'POST', headers: { authorization: `Bearer ${keys.write}` }, body: form });
    expect(up.status).toBe(201);
    const csv = (await up.json()).asset.id;
    const foreign = await rest(keys.other, 'POST', '/v1/projects/promo/batches', { dataAsset: csv });
    expect(foreign.status).toBe(404);
    expect((await rest(keys.other, 'GET', '/v1/batches')).json.batches).toEqual([]);
    // In its own workspace the file renders.
    const own = await rest(keys.write, 'POST', '/v1/projects/promo/batches', { dataAsset: csv });
    expect(own.status, JSON.stringify(own.json)).toBe(202);
    expect(own.json.batch.source).toEqual({ kind: 'asset', asset: csv });
    await until(async () => (await rest(keys.read, 'GET', `/v1/batches/${own.json.batch.id}`)).json.batch.status === 'completed');
  }, 120_000);

  it('BATCH-E2E-5 over MCP: render_batch needs the render scope; get_batch, list_batches, get_batch_outputs, cancel_batch', async () => {
    const connect = async (key: string) => {
      const client = new Client({ name: 'batch-e2e', version: '0' });
      await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
      const call = async (name: string, args: Record<string, unknown>) => {
        const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ type: string; text?: string }> };
        return { isError: res.isError === true, body: JSON.parse(res.content.find((c) => c.type === 'text')!.text!) };
      };
      return { client, call };
    };
    const reader = await connect(keys.read);
    const refused = await reader.call('render_batch', { projectId: 'promo', rows: [{ name: 'X' }] });
    expect(refused.isError).toBe(true);
    expect(refused.body.error.code).toBe('forbidden');
    const writer = await connect(keys.write);
    const started = await writer.call('render_batch', { projectId: 'promo', rows: [{ name: 'Una' }, { name: 'Ina' }] });
    expect(started.isError, JSON.stringify(started.body)).toBe(false);
    const id = started.body.batch.id;
    const cancelled = await writer.call('cancel_batch', { batchId: id });
    expect(cancelled.body.batch.cancelRequestedAt).toEqual(expect.any(String));
    await until(async () => (await reader.call('get_batch', { batchId: id })).body.batch.status === 'cancelled');
    const listed = await reader.call('list_batches', { projectId: 'promo', limit: 10 });
    expect(listed.body.batches.map((b: { id: string }) => b.id)).toContain(id);
    const outs = await reader.call('get_batch_outputs', { batchId: batchId });
    expect(outs.body.outputs.map((o: { downloadUrl?: string }) => typeof o.downloadUrl)).toEqual(['string', 'string']);
    expect((await reader.call('get_batch', { batchId: 'bat_nosuch' })).body.error.code).toBe('not_found');
    await reader.client.close();
    await writer.client.close();
  }, 120_000);

  it('BATCH-E2E-6 url rows need the write scope as well as render: refused for a render-only key, nothing fetched or stored', async () => {
    const url = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/render-only.csv`;
    const assets = (await rest(keys.write, 'GET', '/v1/assets?limit=200')).json.assets.length;
    const batches = (await rest(keys.read, 'GET', '/v1/batches?limit=200')).json.batches.length;
    const r = await rest(keys.render, 'POST', '/v1/projects/promo/batches', { url });
    expect(r.status).toBe(403);
    expect(r.json.error).toMatchObject({ code: 'forbidden', details: { scope: 'write' } });
    expect(r.json.error.message).toContain('"write" scope');
    const client = new Client({ name: 'batch-e2e-render', version: '0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${keys.render}` } } }));
    const m = (await client.callTool({ name: 'render_batch', arguments: { projectId: 'promo', url } })) as { isError?: boolean; content: Array<{ type: string; text?: string }> };
    expect(m.isError).toBe(true);
    expect(JSON.parse(m.content[0]!.text!).error.code).toBe('forbidden');
    await client.close();
    expect(received.filter((x) => x.path === '/render-only.csv')).toEqual([]);
    expect((await rest(keys.write, 'GET', '/v1/assets?limit=200')).json.assets.length).toBe(assets);
    expect((await rest(keys.read, 'GET', '/v1/batches?limit=200')).json.batches.length).toBe(batches);
    // With write and render the scope check passes (this loopback URL is then refused by the SSRF rules instead).
    expect((await rest(keys.write, 'POST', '/v1/projects/promo/batches', { url })).json.error.code).toBe('url_not_allowed');
    // Inline rows need only render.
    const inline = await rest(keys.render, 'POST', '/v1/projects/promo/batches', { rows: [{ name: 'Renderer' }] });
    expect(inline.status, JSON.stringify(inline.json)).toBe(202);
    await until(async () => (await rest(keys.read, 'GET', `/v1/batches/${inline.json.batch.id}`)).json.batch.status === 'completed');
  }, 60_000);
});
