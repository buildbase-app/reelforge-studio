import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PluginRegistry } from '@renderweld/core';
import { startServer, type StartedServer } from '../src/index';
import { UI_EXTENSION, UI_MIME, UI_SESSION_PREFIX, VIEW_META, VIEWS, viewUri } from '../src/mcpApps';
import { fakeEngine, tempDir } from '../../../packages/core/test/helpers';
import { testDatabase } from './serverProcess';

/**
 * MCP Apps (#354): only a client that declares `io.modelcontextprotocol/ui` gets the `ui://` views, the links on the
 * tools and the view data; every other client gets the same answers as before. Media in the view data are
 * short-lived signed links to this server; no key reaches a view; a view's tool calls are scope-checked as usual.
 */
const { dir, cleanup } = tempDir('renderweld-mcp-apps-');
const views = join(dir, 'dashboard', 'mcp-apps');
const SECRET = 'test-secret-key-mcp-apps-0123456789-abcdef';
let server: StartedServer;
let admin: string;
let reader: string;
let dropDb: () => Promise<void> = async () => undefined;

const UI_CAPS = { extensions: { [UI_EXTENSION]: { mimeTypes: [UI_MIME] } } };
const VIEW_TOOLS = Object.fromEntries(VIEWS.flatMap((v) => v.tools.map((t) => [t, viewUri(v.id)])));

const manifest = {
  schemaVersion: '0.2',
  projectId: 'apps-reel',
  title: 'Apps',
  output: { width: 216, height: 384, fps: 30, format: 'mp4' },
  variants: [
    { id: 'vertical', width: 216, height: 384 },
    { id: 'square', width: 216, height: 216 },
  ],
  scenes: [
    { id: 'hook', engine: 'remotion', template: 'kinetic-title', durationFrames: 45, props: { headline: 'One' } },
    { id: 'outro', engine: 'remotion', template: 'kinetic-title', durationFrames: 48, props: { headline: 'Two' } },
  ],
};

/** The session id the server gave each client (the SDK transport keeps it). */
const transports = new WeakMap<Client, StreamableHTTPClientTransport>();
async function connect(key: string, ui: boolean) {
  const client = new Client({ name: 'apps-test', version: '0.0.0' }, ui ? { capabilities: UI_CAPS as never } : {});
  const transport = new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } });
  await client.connect(transport);
  transports.set(client, transport);
  return client;
}
const json = (r: any) => JSON.parse(r.content.find((c: any) => c.type === 'text').text);
/** A tool result with its signed links' signatures and expiry times masked (each call signs afresh), in structuredContent and in the JSON text. */
const masked = (v: unknown) =>
  JSON.parse(JSON.stringify(v).replace(/(expires=)\d+/g, '$1N').replace(/(sig=)[\w-]+/g, '$1S').replace(/(\\?"\w*ExpiresAt\\?":\s*\\?")[^"\\]+/g, '$1T'));

let renderId: string;
beforeAll(async () => {
  for (const v of VIEWS) {
    mkdirSync(views, { recursive: true });
    writeFileSync(join(views, `${v.id}.html`), `<!doctype html><html lang="en"><meta http-equiv="Content-Security-Policy" content="img-src %RENDERWELD_ORIGIN%"><title>${v.title}</title><p>${v.id}</p></html>`);
  }
  const database = await testDatabase(dir);
  dropDb = database.drop;
  server = await startServer(
    { dataDir: join(dir, 'data'), port: 0, host: '127.0.0.1', dashboardAssetsDir: join(dir, 'dashboard') },
    { registry: new PluginRegistry().registerEngine(fakeEngine('remotion', { frameRanges: true })), env: { ...database.env, RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_SECRET_KEY: SECRET }, quiet: true }
  );
  admin = (await server.service.keys.create('admin', ['admin', 'owner'])).key;
  reader = (await server.service.keys.create('reader', ['read'])).key;
  const c = await connect(admin, false);
  const created = await c.callTool({ name: 'create_project', arguments: { manifest } });
  expect(created.isError, JSON.stringify(created.content)).toBeFalsy();
  const r = json(await c.callTool({ name: 'render_project', arguments: { projectId: 'apps-reel' } }));
  for (const j of r.jobs) {
    const done = json(await c.callTool({ name: 'get_job', arguments: { jobId: j.id, waitSeconds: 45 } }));
    expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
    if (j.params.variant === 'vertical') renderId = done.result.renderId;
  }
  await c.close();
}, 120_000);
afterAll(async () => {
  await server?.close();
  await dropDb();
  cleanup();
});

describe('negotiation', () => {
  it('APPS-01 a client that declares the extension gets the views, the tool links, the extension and a session id; others get none', async () => {
    const ui = await connect(admin, true);
    const plain = await connect(admin, false);
    expect(transports.get(ui)!.sessionId).toMatch(new RegExp(`^${UI_SESSION_PREFIX.replace('.', '\\.')}[0-9a-f]{32}$`));
    expect(transports.get(plain)!.sessionId).toBeUndefined();
    expect((ui.getServerCapabilities() as any).extensions).toEqual({ [UI_EXTENSION]: {} });
    expect((plain.getServerCapabilities() as any).extensions).toBeUndefined();

    const uiTools = (await ui.listTools()).tools;
    const plainTools = (await plain.listTools()).tools;
    expect(Object.fromEntries(uiTools.filter((t) => t._meta?.ui).map((t) => [t.name, (t._meta!.ui as any).resourceUri]))).toEqual(VIEW_TOOLS);
    expect(plainTools.some((t) => t._meta)).toBe(false);
    // Apart from the links, the tool list is the same.
    expect(uiTools.map(({ _meta, ...t }) => t)).toEqual(plainTools);

    const uiResources = (await ui.listResources()).resources.filter((r) => r.uri.startsWith('ui://'));
    expect(uiResources.map((r) => [r.uri, r.mimeType])).toEqual(VIEWS.map((v) => [viewUri(v.id), UI_MIME]));
    expect((await plain.listResources()).resources.some((r) => r.uri.startsWith('ui://'))).toBe(false);
    await expect(plain.readResource({ uri: viewUri('player') })).rejects.toThrow();
    await ui.close();
    await plain.close();
  });

  it('APPS-02 a view: its HTML as built, the MCP App profile, a CSP that allows media from this server only', async () => {
    const ui = await connect(admin, true);
    for (const v of VIEWS) {
      const { contents } = await ui.readResource({ uri: viewUri(v.id) });
      expect(contents).toHaveLength(1);
      expect(contents[0]).toMatchObject({ uri: viewUri(v.id), mimeType: UI_MIME, text: expect.stringContaining(`<p>${v.id}</p>`) });
      expect((contents[0] as { text: string }).text).toContain(`content="img-src ${new URL(server.url).origin}"`);
      expect(contents[0]!._meta).toEqual({ ui: { csp: { connectDomains: [], resourceDomains: [new URL(server.url).origin], frameDomains: [] }, prefersBorder: true } });
    }
    await ui.close();
  });

  it('APPS-03 the same tool answers for both clients: the view data rides only in _meta, only for the extension', async () => {
    const ui = await connect(admin, true);
    const plain = await connect(admin, false);
    const calls: Array<[string, Record<string, unknown>]> = [
      ['get_render_output', { renderId, includePoster: false }],
      ['plan_render', { projectId: 'apps-reel' }],
      ['validate_project', { projectId: 'apps-reel' }],
      ['get_project', { projectId: 'apps-reel' }],
      ['list_renders', { projectId: 'apps-reel' }],
    ];
    for (const [name, args] of calls) {
      const a = (await ui.callTool({ name, arguments: args })) as any;
      const b = (await plain.callTool({ name, arguments: args })) as any;
      expect(b._meta, name).toBeUndefined();
      const { _meta, ...rest } = a;
      expect(masked(rest), name).toEqual(masked(b));
      if (VIEW_TOOLS[name]) expect(Object.keys(_meta), name).toEqual([VIEW_META]);
      else expect(_meta, name).toBeUndefined();
    }
    await ui.close();
    await plain.close();
  });

  it('APPS-04 per-request client capabilities (the 2026-07-28 way) turn the views on for that request alone', async () => {
    const post = async (meta?: Record<string, unknown>) => {
      const res = await fetch(`${server.url}/mcp`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${admin}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: meta ? { _meta: meta } : {} }),
      });
      expect(res.headers.get('mcp-session-id')).toBeNull();
      return (await res.json()).result.tools as Array<{ name: string; _meta?: any }>;
    };
    const on = await post({ 'io.modelcontextprotocol/clientCapabilities': UI_CAPS });
    expect(on.find((t) => t.name === 'get_render_output')?._meta).toEqual({ ui: { resourceUri: viewUri('player') } });
    expect((await post()).some((t) => t._meta)).toBe(false);
    // Another profile than HTML is not this extension's view.
    expect((await post({ 'io.modelcontextprotocol/clientCapabilities': { extensions: { [UI_EXTENSION]: { mimeTypes: ['text/uri-list'] } } } })).some((t) => t._meta)).toBe(false);
  });

  it('APPS-05 mcp.apps off, or views not built: the client that asks gets the plain answers', async () => {
    const patch = (on: boolean) =>
      fetch(`${server.url}/v1/config`, { method: 'PATCH', headers: { Authorization: `Bearer ${admin}`, 'content-type': 'application/json' }, body: JSON.stringify({ settings: { 'mcp.apps': on } }) });
    expect((await patch(false)).status).toBe(200);
    try {
      const ui = await connect(admin, true);
      expect(transports.get(ui)!.sessionId).toBeUndefined();
      expect((await ui.listTools()).tools.some((t) => t._meta)).toBe(false);
      expect(((await ui.callTool({ name: 'get_render_output', arguments: { renderId, includePoster: false } })) as any)._meta).toBeUndefined();
      await ui.close();
    } finally {
      expect((await patch(true)).status).toBe(200);
    }
    renameSync(join(views, 'player.html'), join(views, 'player.html.off'));
    try {
      const ui = await connect(admin, true);
      expect((await ui.listTools()).tools.some((t) => t._meta)).toBe(false);
      await ui.close();
    } finally {
      renameSync(join(views, 'player.html.off'), join(views, 'player.html'));
    }
  });
});

describe('view data', () => {
  it('APPS-06 player: signed links to this server that work without a key and expire within 15 minutes, the scene timeline, the variants side by side, the QA', async () => {
    const ui = await connect(admin, true);
    const r = (await ui.callTool({ name: 'get_render_output', arguments: { renderId, includePoster: false } })) as any;
    const v = r._meta[VIEW_META];
    expect(v).toMatchObject({ view: 'player', variant: 'vertical', media: { kind: 'video' }, scenes: [{ sceneId: 'hook', start: 0, end: 44 }, { sceneId: 'outro', start: 45, end: 92 }] });
    expect(v.qa).toMatchObject({ renderId, checks: { decode: 'pass' } });
    expect(v.variants.map((x: any) => [x.variant, x.width, x.height])).toEqual(expect.arrayContaining([['vertical', 216, 384], ['square', 216, 216]]));
    const links = [v.media.src, v.media.poster, v.contactSheet, ...v.variants.map((x: any) => x.media.src)];
    for (const l of links) {
      const u = new URL(l);
      expect(u.origin).toBe(new URL(server.url).origin);
      expect(Number(u.searchParams.get('expires')) * 1000 - Date.now()).toBeLessThanOrEqual(900_000);
      const res = await fetch(l); // no key
      expect(res.status, l).toBe(200);
      await res.arrayBuffer();
    }
    expect((await fetch(v.media.src)).headers.get('content-type')).toBe('video/mp4');
    await ui.close();
  });

  it('APPS-07 storyboard and QA report: scenes with timings, a thumbnail crop per scene from the newest contact sheet, the newest render\'s checks', async () => {
    const ui = await connect(admin, true);
    const s = ((await ui.callTool({ name: 'plan_render', arguments: { projectId: 'apps-reel' } })) as any)._meta[VIEW_META];
    expect(s).toMatchObject({ view: 'storyboard', projectId: 'apps-reel', fps: 30, scenes: [{ id: 'hook', startFrame: 0, durationFrames: 45, template: 'kinetic-title' }, { id: 'outro', startFrame: 45, durationFrames: 48 }] });
    expect(Object.keys(s.thumbnails.tiles).sort()).toEqual(['hook', 'outro']);
    expect(s.thumbnails.tiles.hook).toMatchObject({ x: expect.any(Number), y: expect.any(Number), w: expect.any(Number), h: expect.any(Number) });
    expect((await fetch(s.thumbnails.sheet)).headers.get('content-type')).toBe('image/jpeg');
    const q = ((await ui.callTool({ name: 'validate_project', arguments: { projectId: 'apps-reel' } })) as any)._meta[VIEW_META];
    expect(q).toMatchObject({ view: 'qa-report', scenes: [{ id: 'hook' }, { id: 'outro' }], newestRender: { checks: { decode: 'pass' } } });
    await ui.close();
  });
});

describe('security', () => {
  it('APPS-08 nothing a view can receive (its HTML, tool results with their _meta) holds a key, a bearer token or the server secret', async () => {
    const ui = await connect(admin, true);
    const seen: string[] = [];
    for (const v of VIEWS) seen.push(JSON.stringify(await ui.readResource({ uri: viewUri(v.id) })));
    for (const [name, args] of [
      ['get_render_output', { renderId, includePoster: false }],
      ['plan_render', { projectId: 'apps-reel' }],
      ['validate_project', { projectId: 'apps-reel' }],
      ['preview_scene', { projectId: 'apps-reel', sceneId: 'hook' }],
    ] as const) seen.push(JSON.stringify(await ui.callTool({ name, arguments: args })));
    const all = seen.join('\n');
    for (const secret of [admin, reader, SECRET, admin.slice(-16)]) expect(all).not.toContain(secret);
    expect(all).not.toMatch(/bearer/i);
    await ui.close();
  });

  it('APPS-09 a read-only key: a view\'s approve, cancel and render calls are refused by the server like any other call', async () => {
    const ui = await connect(reader, true);
    const plan = json(await ui.callTool({ name: 'plan_render', arguments: { projectId: 'apps-reel', variant: 'square' } }));
    for (const [name, args, scope] of [
      ['approve_render_plan', { projectId: 'apps-reel', planId: plan.planId, variant: 'square' }, 'approve'],
      ['render_project', { projectId: 'apps-reel', variant: 'square' }, 'render'],
      ['cancel_job', { jobId: 'job_missing' }, 'render'],
    ] as const) {
      const r = (await ui.callTool({ name, arguments: args })) as any;
      expect(r.isError, name).toBe(true);
      expect(json(r).error, name).toMatchObject({ code: 'forbidden', message: expect.stringContaining(`"${scope}" scope`) });
    }
    await ui.close();
  });
});
