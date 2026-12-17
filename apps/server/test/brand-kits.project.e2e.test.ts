import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PluginRegistry } from '@renderweld/core';
import { WORKFLOW_GUIDE, startServer, type StartedServer } from '../src/index';
import { fakeEngine, tempDir } from '../../../packages/core/test/helpers';

/**
 * A project names a brand kit (#296, part 2), over REST and MCP: validate_project reports the kit's rules as warnings
 * at their paths; validation.brandRules "fail" (PATCH /v1/config) makes them errors at once and render refuses; a
 * project pinned to a version is checked against that version; a missing kit is an error at brandKit.id; a project
 * asset may not take a kit's reserved id; a render pins the kit version in the job; the prompts and the workflow
 * guide tell agents to look for the kit first.
 */
const { dir, cleanup } = tempDir('renderweld-brand-kits-project-e2e-');
let server: StartedServer;
let owner = '';
let writer = '';
let client: Client;

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cf00000301010018dd8db00000000049454e44ae426082',
  'hex'
);

beforeAll(async () => {
  server = await startServer(
    { dataDir: join(dir, 'data'), port: 0, host: '127.0.0.1' },
    { registry: new PluginRegistry().registerEngine(fakeEngine('html')), env: { RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_RATE_LIMIT_PER_MINUTE: '0', RENDERWELD_PRE_AUTH_RATE_LIMIT_PER_MINUTE: '0' }, quiet: true }
  );
  owner = (await server.service.keys.create('owner', ['admin', 'owner'])).key;
  writer = (await server.service.keys.create('writer', ['read', 'write', 'render'])).key;
  client = new Client({ name: 'brand-kits-project-e2e', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${writer}` } } }));
}, 60_000);
afterAll(async () => {
  await client?.close();
  await server?.close();
  cleanup();
});

async function call(name: string, args: Record<string, unknown>) {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content as Array<{ type: string; text: string }>).find((c) => c.type === 'text')!.text;
  return { isError: Boolean(r.isError), data: JSON.parse(text) };
}
const rest = async (path: string, init: { method?: string; body?: unknown; key?: string } = {}) => {
  const r = await fetch(`${server.url}${path}`, {
    method: init.method ?? 'GET',
    headers: { authorization: `Bearer ${init.key ?? writer}`, ...(init.body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  return { status: r.status, json: (await r.json().catch(() => null)) as any };
};
const paths = (list: Array<{ path: string }>) => list.map((i) => i.path).sort();

const manifest = (projectId: string, brandKit: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  schemaVersion: '0.2',
  projectId,
  title: 'Brand kit e2e',
  theme: { base: 'default', tokens: { colors: { accent: '#ff00ff' } } },
  brandKit,
  output: { width: 320, height: 568, fps: 30, format: 'mp4' },
  scenes: [{ id: 'hook', engine: 'html', durationSeconds: 1, html: '<h1>A cheap deal</h1>', css: 'h1{color:var(--rf-text)}' }],
  ...extra,
});

describe('a project uses a brand kit (#296)', () => {
  let kitId = '';

  it('rules are warnings at their paths over MCP and REST, then errors with validation.brandRules "fail"; render refuses', async () => {
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(PNG)], { type: 'image/png' }), 'logo.png');
    form.set('license', JSON.stringify({ name: 'user-provided', redistributable: false }));
    const up = await fetch(`${server.url}/v1/assets`, { method: 'POST', headers: { authorization: `Bearer ${owner}` }, body: form });
    const logo = ((await up.json()) as { asset: { id: string } }).asset.id;
    const created = await rest('/v1/brand-kits', {
      method: 'POST',
      key: owner,
      body: {
        name: 'Acme',
        theme: { colors: { background: '#101418', surface: '#1b2128', text: '#f4f1ea', mutedText: '#c8c2b6', accent: '#e4572e', accent2: '#2e86e4' } },
        logos: { onDark: { asset: logo } },
        rules: { allowedColors: ['#101418', '#1b2128', '#f4f1ea', '#c8c2b6', '#e4572e', '#2e86e4'], bannedWords: ['cheap'], requireEndCard: true },
      },
    });
    expect(created.status).toBe(201);
    kitId = created.json.brandKit.id;

    expect((await rest('/v1/projects', { method: 'POST', body: manifest('bk-reel', { id: kitId }) })).status).toBe(201);
    const viaMcp = await call('validate_project', { projectId: 'bk-reel' });
    expect(viaMcp.isError).toBe(false);
    expect(viaMcp.data.ok).toBe(true);
    const brandWarnings = viaMcp.data.warnings.filter((w: { message: string }) => w.message.includes('brand kit "Acme" v1'));
    expect(paths(brandWarnings)).toEqual(['scenes.0.html', 'scenes.0.template', 'theme.tokens.colors.accent']);

    // Strict over REST, at once: the same problems are errors and the render is refused.
    expect((await rest('/v1/config', { method: 'PATCH', key: owner, body: { 'validation.brandRules': 'fail' } })).status).toBe(200);
    const strict = await rest('/v1/projects/bk-reel/validate', { method: 'POST' });
    expect(strict.status).toBe(200);
    expect(strict.json.ok).toBe(false);
    expect(paths(strict.json.errors.filter((e: { message: string }) => e.message.includes('validation.brandRules')))).toEqual(['scenes.0.html', 'scenes.0.template', 'theme.tokens.colors.accent']);
    const refused = await rest('/v1/projects/bk-reel/renders', { method: 'POST', body: {} });
    expect(refused.status).toBe(422);
    expect(refused.json.error.code).toBe('validation_failed');
    expect((await rest('/v1/config', { method: 'PATCH', key: owner, body: { 'validation.brandRules': null } })).status).toBe(200);
    expect((await rest('/v1/projects/bk-reel/validate', { method: 'POST' })).json.ok).toBe(true);
  });

  it('a pinned version is checked against that version; the newest is used without a pin; a render pins the version in the job', async () => {
    const v2 = await rest(`/v1/brand-kits/${kitId}`, { method: 'PATCH', key: owner, body: { rules: { bannedWords: ['deal'] } } });
    expect(v2.status).toBe(200);
    expect(v2.json.brandKit.version).toBe(2);
    const newest = await rest('/v1/projects/bk-reel/validate', { method: 'POST' });
    const banned = (r: { json: { warnings: Array<{ path: string; message: string }> } }) => r.json.warnings.filter((w) => w.path === 'scenes.0.html').map((w) => w.message).join('\n');
    expect(banned(newest)).toMatch(/"deal"[\s\S]*v2/);
    expect(banned(newest)).not.toMatch(/"cheap"/);

    expect((await rest('/v1/projects', { method: 'POST', body: manifest('bk-pinned', { id: kitId, version: 1 }) })).status).toBe(201);
    const pinned = await rest('/v1/projects/bk-pinned/validate', { method: 'POST' });
    expect(banned(pinned)).toMatch(/"cheap"[\s\S]*v1/);

    const job = await call('render_project', { projectId: 'bk-reel' });
    expect(job.isError).toBe(false);
    const stored = await server.service.jobs.get(job.data.job?.id ?? job.data.jobId ?? job.data.id);
    expect((stored.params as { brandKitVersion?: number }).brandKitVersion).toBe(2);
  });

  it('a missing kit is an error at brandKit.id; a project asset may not take a kit id', async () => {
    const made = await rest('/v1/projects', { method: 'POST', body: manifest('bk-missing', { id: 'bk_doesnotexist1' }) });
    const missing = await call('validate_project', { projectId: 'bk-missing' });
    expect(missing.data.ok).toBe(false);
    expect(missing.data.errors.find((e: { path: string }) => e.path === 'brandKit.id')?.message).toMatch(/list_brand_kits/);

    const clash = manifest('bk-clash', { id: kitId }, { assets: [{ id: 'brand-logo', uri: 'asset://ast-0000000000000123', mediaType: 'image' }] });
    const c = await rest('/v1/projects', { method: 'POST', body: clash });
    expect(c.status).toBe(201);
    const r = await rest('/v1/projects/bk-clash/validate', { method: 'POST' });
    expect(r.json.ok).toBe(false);
    expect(r.json.errors.map((e: { path: string }) => e.path)).toContain('assets.0.id');
  });

  it('the workflow guide, brief_intake and plan_reel tell agents to look for the brand kit before designing', async () => {
    const intake = await client.getPrompt({ name: 'brief_intake', arguments: { request: 'a reel for Acme' } });
    const plan = await client.getPrompt({ name: 'plan_reel', arguments: { brief: 'a reel for Acme' } });
    const text = (p: { messages: Array<{ content: unknown }> }) => p.messages.map((m) => (m.content as { text: string }).text).join('\n');
    expect(text(intake)).toMatch(/list_brand_kits/);
    expect(text(plan)).toContain(`- ${kitId} v2: Acme`);
    expect(text(plan)).toMatch(/Brand first/);
    expect(WORKFLOW_GUIDE).toMatch(/Brand first: call list_brand_kits before designing/);
  });
});
