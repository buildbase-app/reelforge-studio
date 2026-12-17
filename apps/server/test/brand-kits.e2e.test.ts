import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PluginRegistry, runInWorkspace, type WorkspaceRouter } from '@renderweld/core';
import { startServer, type StartedServer } from '../src/index';
import { fakeEngine, tempDir } from '../../../packages/core/test/helpers';

/**
 * Brand kits over REST and MCP (#296): create, read, list with pages, update to a new version, archive and restore;
 * reads need read, changes need admin; every change is audited; asset ids must be stored images or fonts of the
 * caller's own workspace (another workspace's id reads as missing); another workspace's kit is a 404; an SVG logo is
 * stored sanitised; text is returned as the text it is.
 */
const { dir, cleanup } = tempDir('renderweld-brand-kits-e2e-');
let server: StartedServer;
const keys = { admin: "", writer: "", reader: "", b: "" };
let admin: Client;
const A = 'alpha';
const B = 'beta';

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cf00000301010018dd8db00000000049454e44ae426082',
  'hex'
);
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" onload="fetch(\'https://evil.example/onload\')">' +
  '<script>fetch("https://evil.example/script")</script><rect width="40" height="20" fill="#e4572e"/></svg>';

beforeAll(async () => {
  server = await startServer(
    { dataDir: join(dir, 'data'), port: 0, host: '127.0.0.1' },
    { registry: new PluginRegistry().registerEngine(fakeEngine('html')), env: { RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_RATE_LIMIT_PER_MINUTE: '0', RENDERWELD_PRE_AUTH_RATE_LIMIT_PER_MINUTE: '0' }, quiet: true }
  );
  const repos = server.service.repos as WorkspaceRouter;
  for (const id of [A, B]) await repos.workspaces.create({ id, name: id, status: 'active', createdAt: new Date().toISOString() });
  repos.invalidateWorkspaces();
  keys.admin = (await runInWorkspace(A, () => server.service.keys.create('alpha-admin', ['admin']))).key;
  keys.writer = (await runInWorkspace(A, () => server.service.keys.create('alpha-writer', ['read', 'write', 'render']))).key;
  keys.reader = (await runInWorkspace(A, () => server.service.keys.create('alpha-reader', ['read']))).key;
  keys.b = (await runInWorkspace(B, () => server.service.keys.create('beta-admin', ['admin']))).key;
  admin = new Client({ name: 'brand-kits-e2e', version: '0.0.0' });
  await admin.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${keys.admin}` } } }));
}, 60_000);
afterAll(async () => {
  await admin?.close();
  await server?.close();
  cleanup();
});

async function call(name: string, args: Record<string, unknown>) {
  const r = await admin.callTool({ name, arguments: args });
  const text = (r.content as Array<{ type: string; text: string }>).find((c) => c.type === 'text')!.text;
  return { isError: Boolean(r.isError), data: JSON.parse(text) };
}
const rest = async (path: string, init: { method?: string; body?: unknown; key?: string; headers?: Record<string, string> } = {}) => {
  const r = await fetch(`${server.url}${path}`, {
    method: init.method ?? 'GET',
    headers: { authorization: `Bearer ${init.key ?? keys.admin}`, ...(init.body === undefined ? {} : { 'content-type': 'application/json' }), ...init.headers },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  return { status: r.status, json: (await r.json().catch(() => null)) as any };
};
async function upload(key: string, data: Buffer, type: string, name: string): Promise<string> {
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(data)], { type }), name);
  form.set('license', JSON.stringify({ name: 'user-provided', redistributable: false }));
  const r = await fetch(`${server.url}/v1/assets`, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: form });
  expect(r.status).toBe(201);
  return ((await r.json()) as { asset: { id: string } }).asset.id;
}

describe('brand kits over REST and MCP (#296)', () => {
  let kitId = '';
  let png = '';
  let svg = '';

  it('creates a kit over REST with stored logos, reads it over MCP, and audits the change', async () => {
    png = await upload(keys.admin, PNG, 'image/png', 'logo-dark.png');
    svg = await upload(keys.admin, Buffer.from(SVG), 'image/svg+xml', 'logo-light.svg');
    // The SVG logo goes through the asset store's sanitiser: no script, no handler.
    const stored = await fetch(`${server.url}/v1/assets/${svg}/file`, { headers: { authorization: `Bearer ${keys.admin}` } }).then((r) => r.text());
    expect(stored).not.toMatch(/script|onload|evil\.example/i);
    const created = await rest('/v1/brand-kits', {
      method: 'POST',
      body: {
        name: 'Acme <b>',
        theme: { colors: { background: '#101418', text: '#f4f1ea', accent: '#e4572e' } },
        logos: { onLight: { asset: png }, onDark: { asset: svg, safeSpace: 0.5 } },
        voice: { tone: 'friendly', notes: 'Plain words.' },
        rules: { requireEndCard: true, bannedWords: ['cheap'] },
      },
    });
    expect(created.status).toBe(201);
    expect(created.json.warnings).toEqual([]);
    kitId = created.json.brandKit.id;
    expect(created.json.brandKit).toMatchObject({ id: expect.stringMatching(/^bk_/), name: 'Acme <b>', version: 1, status: 'active' });
    const got = await call('get_brand_kit', { brandKitId: kitId });
    expect(got.isError).toBe(false);
    expect(got.data).toMatchObject({ id: kitId, version: 1, logos: { onLight: { asset: png }, onDark: { asset: svg, safeSpace: 0.5 } }, rules: { bannedWords: ['cheap'] } });
    const audit = await rest('/v1/audit?action=brand_kit.*');
    expect(audit.json.events).toContainEqual(expect.objectContaining({ action: 'brand_kit.create', targetType: 'brand_kit', targetId: kitId, result: 'success', actorName: 'alpha-admin' }));
  });

  it('updates over MCP to a new version; the old one stays readable over REST; a stale version is refused', async () => {
    const up = await call('update_brand_kit', { brandKitId: kitId, patch: { theme: { colors: { accent: '#f4f1ea' } }, musicMood: 'warm acoustic, no vocals' }, expectedVersion: 1 });
    expect(up.isError).toBe(false);
    expect(up.data.brandKit).toMatchObject({ version: 2, musicMood: 'warm acoustic, no vocals', theme: { colors: { background: '#101418', accent: '#f4f1ea' } } });
    expect((await rest(`/v1/brand-kits/${kitId}?version=1`)).json).toMatchObject({ version: 1, latestVersion: 2, theme: { colors: { accent: '#e4572e' } } });
    const stale = await rest(`/v1/brand-kits/${kitId}`, { method: 'PATCH', body: { name: 'Stale' }, headers: { 'if-match': '1' } });
    expect(stale.status).toBe(409);
    expect(stale.json.error.code).toBe('version_conflict');
    const audit = await call('list_audit_events', { action: 'brand_kit.update' });
    expect(audit.data.events.map((e: { targetId: string }) => e.targetId)).toContain(kitId);
  });

  it('lists in pages, archives and restores', async () => {
    const second = await call('create_brand_kit', { brandKit: { name: 'Second' }, idempotencyKey: 'bk-second-1' });
    expect(second.isError).toBe(false);
    // The same idempotency key and arguments return the first result.
    expect((await call('create_brand_kit', { brandKit: { name: 'Second' }, idempotencyKey: 'bk-second-1' })).data.brandKit.id).toBe(second.data.brandKit.id);
    const page1 = await rest('/v1/brand-kits?limit=1');
    expect(page1.json.brandKits.map((k: { id: string }) => k.id)).toEqual([second.data.brandKit.id]);
    const page2 = await call('list_brand_kits', { limit: 1, cursor: page1.json.nextCursor });
    expect(page2.data).toMatchObject({ brandKits: [{ id: kitId, name: 'Acme <b>', version: 2 }], nextCursor: null });
    expect((await rest(`/v1/brand-kits/${kitId}/archive`, { method: 'POST' })).json.status).toBe('archived');
    expect((await call('list_brand_kits', {})).data.brandKits.map((k: { id: string }) => k.id)).toEqual([second.data.brandKit.id]);
    expect((await rest('/v1/brand-kits?includeArchived=true')).json.brandKits).toHaveLength(2);
    expect((await call('restore_brand_kit', { brandKitId: kitId })).data.status).toBe('active');
    const audit = await rest('/v1/audit?action=brand_kit.*');
    expect(audit.json.events.map((e: { action: string }) => e.action)).toEqual(expect.arrayContaining(['brand_kit.archive', 'brand_kit.restore']));
  });

  it('reads need read, changes need admin', async () => {
    expect((await rest('/v1/brand-kits', { key: keys.reader })).status).toBe(200);
    expect((await rest(`/v1/brand-kits/${kitId}`, { key: keys.reader })).status).toBe(200);
    for (const key of [keys.reader, keys.writer]) {
      expect((await rest('/v1/brand-kits', { method: 'POST', key, body: { name: 'Mine' } })).status).toBe(403);
      expect((await rest(`/v1/brand-kits/${kitId}`, { method: 'PATCH', key, body: { rules: null } })).status).toBe(403);
      expect((await rest(`/v1/brand-kits/${kitId}/archive`, { method: 'POST', key })).status).toBe(403);
    }
    expect((await rest(`/v1/brand-kits/${kitId}`)).json.rules).toEqual({ requireEndCard: true, bannedWords: ['cheap'] });
  });

  it("another workspace: the kit is a 404, and A's asset ids read as missing in B's kit", async () => {
    for (const r of [
      await rest(`/v1/brand-kits/${kitId}`, { key: keys.b }),
      await rest(`/v1/brand-kits/${kitId}`, { method: 'PATCH', key: keys.b, body: { name: 'B' } }),
      await rest(`/v1/brand-kits/${kitId}/archive`, { method: 'POST', key: keys.b }),
    ]) {
      expect(r.status).toBe(404);
      expect(JSON.stringify(r.json)).not.toContain('Acme');
    }
    expect((await rest('/v1/brand-kits', { key: keys.b })).json.brandKits).toEqual([]);
    const bKit = await rest('/v1/brand-kits', { method: 'POST', key: keys.b, body: { name: 'Beta', logos: { onLight: { asset: png } } } });
    expect(bKit.status).toBe(422);
    expect(bKit.json.error.details.issues).toEqual([{ path: 'logos.onLight.asset', message: expect.stringMatching(/no stored asset .* in this workspace/) }]);
    // A PNG of B's own is fine.
    const own = await upload(keys.b, PNG, 'image/png', 'b.png');
    expect(own).toBe(png); // content-addressed: the same bytes, the same id, stored again in B's workspace
    expect((await rest('/v1/brand-kits', { method: 'POST', key: keys.b, body: { name: 'Beta', logos: { onLight: { asset: own } } } })).status).toBe(201);
  });

  it('refuses a project-only asset and a wrong kind, at their paths', async () => {
    await rest('/v1/projects', {
      method: 'POST',
      body: { schemaVersion: '0.2', projectId: 'owned', title: 'Owned', output: { width: 320, height: 320, fps: 30, format: 'mp4' }, scenes: [{ id: 's', engine: 'html', template: 'html-title', durationSeconds: 2, props: { headline: 'x' } }] },
    });
    const form = new FormData();
    form.set('file', new Blob([SVG.replace('#e4572e', '#000000')], { type: 'image/svg+xml' }), 'project-logo.svg');
    form.set('projectId', 'owned');
    const r = await fetch(`${server.url}/v1/assets`, { method: 'POST', headers: { authorization: `Bearer ${keys.admin}` }, body: form });
    const projectLogo = ((await r.json()) as { asset: { id: string } }).asset.id;
    const bad = await call('create_brand_kit', { brandKit: { name: 'Bad', logos: { onDark: { asset: projectLogo } }, fonts: [{ asset: png }] } });
    expect(bad.isError).toBe(true);
    expect(bad.data.error.details.issues.map((i: { path: string }) => i.path)).toEqual(['logos.onDark.asset', 'fonts.0.asset']);
  });
});
