import { readFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PluginRegistry, runInWorkspace, type WorkspaceRouter } from '@renderweld/core';
import { startServer, type StartedServer } from '../src/index';
import { fakeEngine, makeTone, tempDir } from '../../../packages/core/test/helpers';
import { testDatabase } from './serverProcess';

/**
 * Storage lifecycle over REST and MCP (#312, docs/providers/storage.md STO-47..STO-49): the scopes of the matrix
 * (legal holds admin, the orphan sweep owner), 409 legal_hold from the delete endpoints, holds and the sweep kept to
 * each workspace, a workspace with holds not deleted, and the audit entries in the right workspace.
 */
const { dir, cleanup } = tempDir('reelforge-lifecycle-');
const sample = JSON.parse(readFileSync(new URL('../../../examples/sample-reel.json', import.meta.url), 'utf8'));
let server: StartedServer;
let repos: WorkspaceRouter;
let dropDb: () => Promise<void> = async () => undefined;
const A = 'alpha';
const keys = { owner: '', admin: '', writer: '', alphaAdmin: '' };
let run = '';
let asset = '';
let alphaAsset = '';

async function rest(method: string, path: string, key: string, body?: unknown) {
  const res = await fetch(`${server.url}${path}`, {
    method,
    headers: { authorization: `Bearer ${key}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: res.status, json, text };
}

async function upload(key: string, file: string) {
  const form = new FormData();
  form.set('file', new Blob([readFileSync(file)], { type: 'audio/mpeg' }), 'tone.mp3');
  form.set('license', JSON.stringify({ name: 'CC0-1.0', redistributable: true }));
  const res = await fetch(`${server.url}/v1/assets`, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: form });
  expect(res.status).toBe(201);
  return (await res.json()).asset.id as string;
}

async function mcp(key: string, name: string, args: Record<string, unknown>) {
  const client = new Client({ name: 'reelforge-lifecycle-test', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  try {
    const r: any = await client.callTool({ name, arguments: args });
    const text = r.content?.find((c: any) => c.type === 'text')?.text ?? '';
    return { isError: Boolean(r.isError), json: JSON.parse(text) };
  } finally {
    await client.close();
  }
}

/** An object of a workspace written two days ago (the local driver's modifiedAt is the file's mtime). */
async function oldObject(key: string) {
  const d = server.service.storage.rootDriver;
  await d.put(key, Buffer.from(key));
  const p = d.localPath(key)!;
  const t = new Date(Date.now() - 2 * 86_400_000);
  utimesSync(p, t, t);
}

beforeAll(async () => {
  for (const n of [1, 2]) await makeTone(join(dir, `tone${n}.mp3`), n);
  const database = await testDatabase(dir);
  dropDb = database.drop;
  server = await startServer(
    { dataDir: join(dir, 'data'), port: 0, host: '127.0.0.1' },
    {
      registry: new PluginRegistry().registerEngine(fakeEngine('remotion')).registerEngine(fakeEngine('motion-canvas')),
      env: { ...database.env, RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_RATE_LIMIT_PER_MINUTE: '0', RENDERWELD_PRE_AUTH_RATE_LIMIT_PER_MINUTE: '0', RENDERWELD_SECRET_KEY: 'lifecycle-test-secret-key-0123456789' },
      quiet: true,
    }
  );
  repos = server.service.repos as WorkspaceRouter;
  await repos.workspaces.create({ id: A, name: A, status: 'active', createdAt: new Date().toISOString() });
  repos.invalidateWorkspaces();
  keys.owner = (await server.service.keys.create('owner', ['admin', 'owner'])).key;
  keys.admin = (await server.service.keys.create('admin', ['admin'])).key;
  keys.writer = (await server.service.keys.create('writer', ['read', 'write', 'render'])).key;
  keys.alphaAdmin = (await runInWorkspace(A, () => server.service.keys.create('alpha-admin', ['admin']))).key;
  expect((await rest('POST', '/v1/projects', keys.writer, { manifest: { ...sample, projectId: 'lc-reel' } })).status).toBe(201);
  const job = await rest('POST', '/v1/projects/lc-reel/renders', keys.writer, {});
  expect(job.status).toBe(202);
  const done = await rest('GET', `/v1/jobs/${job.json.job.id}?wait=60`, keys.writer);
  expect(done.json.status).toBe('succeeded');
  run = done.json.result.renderId;
  asset = await upload(keys.writer, join(dir, 'tone1.mp3'));
  alphaAsset = await upload(keys.alphaAdmin, join(dir, 'tone2.mp3'));
}, 120_000);

afterAll(async () => {
  await server?.close();
  await dropDb();
  cleanup();
});

describe('storage lifecycle over REST and MCP (#312)', () => {
  it('STO-47 scopes: legal holds need admin, the orphan sweep needs owner (REST and MCP)', async () => {
    expect((await rest('GET', '/v1/legal-holds', keys.writer)).status).toBe(403);
    expect((await rest('PUT', `/v1/legal-holds/render/${run}`, keys.writer, { reason: 'x' })).status).toBe(403);
    expect((await rest('DELETE', `/v1/legal-holds/render/${run}`, keys.writer)).status).toBe(403);
    expect((await rest('POST', '/v1/storage/orphans', keys.admin, {})).status).toBe(403);
    expect((await rest('POST', '/v1/storage/orphans', keys.alphaAdmin, {})).status).toBe(403);
    expect((await mcp(keys.writer, 'set_legal_hold', { targetType: 'render', targetId: run, reason: 'x' })).json.error.code).toBe('forbidden');
    expect((await mcp(keys.writer, 'list_legal_holds', {})).json.error.code).toBe('forbidden');
    expect((await mcp(keys.admin, 'run_orphan_sweep', {})).json.error.code).toBe('forbidden');
    const dry = await rest('POST', '/v1/storage/orphans', keys.owner, {});
    expect(dry.status).toBe(200);
    expect(dry.json.dryRun).toBe(true);
    expect((await rest('POST', '/v1/storage/orphans', keys.owner, { graceHours: 0 })).status).toBe(400);
    expect((await rest('PUT', `/v1/legal-holds/job/${run}`, keys.admin, { reason: 'x' })).status).toBe(400);
    expect((await rest('PUT', `/v1/legal-holds/render/${run}`, keys.admin, {})).status).toBe(400);
  }, 60_000);

  it('STO-48 a held render, project or asset answers 409 legal_hold on delete over REST and MCP; holds and their audit stay in their workspace', async () => {
    const set = await rest('PUT', `/v1/legal-holds/render/${run}`, keys.admin, { reason: 'Case 7' });
    expect(set.status).toBe(200);
    expect(set.json.hold).toMatchObject({ targetType: 'render', targetId: run, reason: 'Case 7' });
    const del = await rest('DELETE', `/v1/renders/${run}`, keys.writer);
    expect(del.status).toBe(409);
    expect(del.json.error).toMatchObject({ code: 'legal_hold', details: { targetType: 'render', targetId: run, reason: 'Case 7' } });
    expect((await mcp(keys.writer, 'delete_render', { renderId: run })).json.error.code).toBe('legal_hold');
    expect((await rest('DELETE', '/v1/projects/lc-reel', keys.writer)).json.error.code).toBe('legal_hold');
    const out = await rest('GET', `/v1/renders/${run}`, keys.writer);
    expect(out.json.retention).toMatchObject({ deletesAt: null, legalHold: { on: 'render', reason: 'Case 7' } });
    expect((await mcp(keys.admin, 'set_legal_hold', { targetType: 'asset', targetId: asset, reason: 'Case 8' })).isError).toBe(false);
    expect((await rest('DELETE', `/v1/assets/${asset}`, keys.writer)).json.error.code).toBe('legal_hold');

    // Workspace alpha's admin sees none of it and cannot set, clear or read the default workspace's holds.
    expect((await rest('GET', '/v1/legal-holds', keys.alphaAdmin)).json.holds).toEqual([]);
    expect((await rest('PUT', `/v1/legal-holds/render/${run}`, keys.alphaAdmin, { reason: 'x' })).status).toBe(404);
    expect((await rest('PUT', `/v1/legal-holds/asset/${asset}`, keys.alphaAdmin, { reason: 'x' })).status).toBe(404);
    expect((await rest('DELETE', `/v1/legal-holds/render/${run}`, keys.alphaAdmin)).status).toBe(404);
    expect((await mcp(keys.alphaAdmin, 'clear_legal_hold', { targetType: 'asset', targetId: asset })).json.error.code).toBe('not_found');
    expect((await rest('GET', '/v1/legal-holds', keys.admin)).json.holds.map((h: any) => `${h.targetType}/${h.targetId}`).sort()).toEqual([`asset/${asset}`, `render/${run}`]);

    // Each workspace's holds are its own objects, under its own prefix.
    expect((await rest('PUT', `/v1/legal-holds/asset/${alphaAsset}`, keys.alphaAdmin, { reason: 'Alpha case' })).status).toBe(200);
    const objects = (await server.service.storage.rootDriver.list('')).map((o) => o.key).filter((k) => k.includes('legal-holds/'));
    expect(objects.sort()).toEqual([`legal-holds/assets/${asset}.json`, `legal-holds/renders/${run}.json`, `workspaces/${A}/legal-holds/assets/${alphaAsset}.json`].sort());

    // A workspace with holds is not deleted.
    const wsDel = await rest('DELETE', `/v1/workspaces/${A}`, keys.owner);
    expect(wsDel.status).toBe(409);
    expect(wsDel.json.error).toMatchObject({ code: 'legal_hold', details: { holds: [{ targetType: 'asset', targetId: alphaAsset }] } });

    // Audit: each set and clear is in its own workspace's trail, by the key that did it.
    expect((await rest('DELETE', `/v1/legal-holds/asset/${asset}`, keys.admin)).status).toBe(200);
    const own = (await repos.forWorkspace('default').audit.list({ limit: 200 })).filter((e) => e.action.startsWith('legal_hold.'));
    const ok = own.filter((e) => e.result === 'success');
    expect(ok.map((e) => `${e.action} ${e.targetType}`).sort()).toEqual(['legal_hold.clear asset', 'legal_hold.set asset', 'legal_hold.set render']);
    expect(ok.find((e) => e.targetType === 'render')).toMatchObject({ targetId: run, actorType: 'api_key', data: { reason: 'Case 7' } });
    // Refused attempts are in the trail too, naming what they tried to hold.
    expect(own.filter((e) => e.result === 'denied').map((e) => `${e.action} ${e.targetType}/${e.targetId === run ? 'RUN' : e.targetId}`)).toEqual(expect.arrayContaining(['legal_hold.set render/RUN', 'legal_hold.clear render/RUN']));
    const alpha = (await repos.forWorkspace(A).audit.list({ limit: 200 })).filter((e) => e.action.startsWith('legal_hold.'));
    expect(alpha.filter((e) => e.result === 'success').map((e) => `${e.action} ${e.targetId}`)).toEqual([`legal_hold.set ${alphaAsset}`]);
    // Alpha's refused probes of the default workspace's ids are in alpha's own trail, not the default's.
    expect(alpha.filter((e) => e.result !== 'success').every((e) => e.actorId !== ok[0]!.actorId)).toBe(true);
    expect(own.some((e) => alpha.some((x) => x.id === e.id))).toBe(false);
    expect((await rest('DELETE', `/v1/assets/${asset}`, keys.writer)).status).toBe(200);
  }, 60_000);

  it('STO-49 the orphan sweep covers every workspace under its own prefix and never touches referenced files; a real run is audited', async () => {
    await oldObject('assets/ast-0000000000000001/file.png');
    await oldObject(`workspaces/${A}/assets/ast-0000000000000002/file.png`);
    await oldObject(`workspaces/${A}/projects/alpha-gone/renders/run_x/final.mp4`);
    const before = (await server.service.storage.rootDriver.list('')).map((o) => o.key).sort();
    const dry = await rest('POST', '/v1/storage/orphans', keys.owner, { dryRun: true });
    expect(dry.status).toBe(200);
    const listed = dry.json.orphans.map((o: any) => `${o.workspaceId ?? '-'}:${o.prefix}`).sort();
    expect(listed).toEqual(['-:assets/ast-0000000000000001/', `${A}:assets/ast-0000000000000002/`, `${A}:projects/alpha-gone/`]);
    expect((await server.service.storage.rootDriver.list('')).map((o) => o.key).sort()).toEqual(before);
    const real = await mcp(keys.owner, 'run_orphan_sweep', { dryRun: false });
    expect(real.isError).toBe(false);
    expect(real.json.totals).toMatchObject({ groups: 3, objects: 3 });
    const after = (await server.service.storage.rootDriver.list('')).map((o) => o.key).sort();
    expect(after).toEqual(before.filter((k) => !/ast-000000000000000[12]|alpha-gone/.test(k)));
    // The render, alpha's held asset and both workspaces' holds are still there.
    expect(after.some((k) => k.startsWith(`projects/lc-reel/renders/${run}/`))).toBe(true);
    expect(after.some((k) => k.startsWith(`workspaces/${A}/assets/${alphaAsset}/`))).toBe(true);
    expect(after.filter((k) => k.includes('legal-holds/'))).toHaveLength(2);
    const audit = (await repos.forWorkspace('default').audit.list({ limit: 200 })).find((e) => e.action === 'storage.orphan_sweep');
    expect(audit?.data).toMatchObject({ orphans: expect.arrayContaining(['assets/ast-0000000000000001/', `${A}:assets/ast-0000000000000002/`]) });
  }, 60_000);
});
