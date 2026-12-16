import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveTools } from '@renderweld/media-pipeline';
import { startServer, type StartedServer } from '../src/index';
import { createDefaultRegistry } from '../src/registry';
import { tempDir } from '../../../packages/core/test/helpers';
import { inkRatio, readPicture } from '../../../packages/media-pipeline/test/media-fixtures';

/**
 * Built-in icons (#441) end to end: an agent finds an icon by name and by tag with list_assets (MCP and REST),
 * names it in the `icon` prop of html-title and hyperframes-title, and the render draws it on both engines in the
 * scene's accent colour. An unknown name is refused at its prop path, and assets.builtins false (a runtime
 * setting) empties the list and refuses icons at once.
 */

const browser = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(browser && existsSync(browser));
const { dir, cleanup } = tempDir('renderweld-icons-e2e-');
let server: StartedServer;
let owner: string;
let client: Client;

beforeAll(async () => {
  server = await startServer(
    { dataDir: join(dir, 'data'), port: 0, host: '127.0.0.1' },
    {
      registry: createDefaultRegistry({}),
      env: { RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_RATE_LIMIT_PER_MINUTE: '0', RENDERWELD_PRE_AUTH_RATE_LIMIT_PER_MINUTE: '0', ...(browser ? { RENDERWELD_CHROMIUM_PATH: browser } : {}) },
      quiet: true,
    }
  );
  owner = (await server.service.keys.create('owner', ['admin', 'owner'])).key;
  client = new Client({ name: 'icons-e2e', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${owner}` } } }));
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
const rest = async (path: string, init: { method?: string; body?: unknown } = {}) => {
  const r = await fetch(`${server.url}${path}`, {
    method: init.method ?? 'GET',
    headers: { authorization: `Bearer ${owner}`, ...(init.body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  return { status: r.status, json: (await r.json()) as any };
};

const manifest = (icon: string) => ({
  schemaVersion: '0.2',
  projectId: 'icons',
  title: 'Icons',
  output: { width: 320, height: 320, fps: 30, format: 'mp4' },
  scenes: [
    { id: 'html', engine: 'html', template: 'html-title', durationFrames: 45, props: { headline: 'Ship it', accent: '#20c040', icon } },
    { id: 'hf', engine: 'hyperframes', template: 'hyperframes-title', durationFrames: 45, props: { headline: 'Ship it', accent: '#20c040', icon } },
  ],
});

describe('built-in icons over MCP and REST (#441)', () => {
  it('list_assets kind=icon finds an icon by name and by tag, over MCP and REST', async () => {
    const byName = await call('list_assets', { kind: 'icon', q: 'rocket', limit: 5 });
    expect(byName.isError).toBe(false);
    expect(byName.data.assets[0]).toMatchObject({ id: 'icon:rocket', kind: 'icon', name: 'rocket', builtin: true, license: { name: 'ISC' } });
    expect(byName.data.iconSet).toMatchObject({ name: 'Lucide', package: expect.stringMatching(/^lucide-static@\d+\.\d+\.\d+$/) });
    const byTag = await call('list_assets', { kind: 'icon', q: 'deployment' });
    expect(byTag.data.assets.map((a: { name: string }) => a.name)).toContain('rocket');
    const viaRest = await rest('/v1/assets?kind=icon&q=launch&limit=50');
    expect(viaRest.status).toBe(200);
    expect(viaRest.json.assets.map((a: { name: string }) => a.name)).toContain('rocket');
    expect((await rest('/v1/assets?kind=sound')).status).toBe(400);
  });

  it('an unknown icon is refused at its prop path', async () => {
    const r = await call('create_project', { manifest: { ...manifest('rokcet'), projectId: 'bad-icon' } });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.data)).toMatch(/scenes\.0\.props\.icon.*unknown icon \\"rokcet\\"/);
  });

  it('assets.builtins false empties the list and refuses icons; turning it back on restores both', async () => {
    expect((await rest('/v1/config', { method: 'PATCH', body: { 'assets.builtins': false } })).status).toBe(200);
    try {
      expect((await call('list_assets', { kind: 'icon', q: 'rocket' })).data).toMatchObject({ assets: [], nextCursor: null, builtins: false });
      const off = await call('create_project', { manifest: { ...manifest('rocket'), projectId: 'icons-off' } });
      expect(off.isError).toBe(true);
      expect(JSON.stringify(off.data)).toMatch(/scenes\.0\.props\.icon.*assets\.builtins: false/);
    } finally {
      await rest('/v1/config', { method: 'PATCH', body: { 'assets.builtins': null } });
    }
    expect((await call('list_assets', { kind: 'icon', q: 'rocket' })).data.assets[0].name).toBe('rocket');
  });

  it.skipIf(!hasBrowser)('a project names the icon on html and HyperFrames scenes, and the render draws it in the accent colour', async () => {
    const render = async (projectId: string, props: Record<string, unknown>) => {
      const m = manifest('square');
      const created = await call('create_project', { manifest: { ...m, projectId, scenes: m.scenes.map((s) => ({ ...s, props: { headline: 'Ship it', accent: '#20c040', ...props } })) } });
      expect(created.isError, JSON.stringify(created.data)).toBe(false);
      const { job } = (await call('render_project', { projectId })).data;
      let status = job;
      for (let i = 0; i < 300 && !['succeeded', 'failed', 'cancelled'].includes(status.status); i++) {
        await new Promise((r) => setTimeout(r, 1000));
        status = (await call('get_job', { jobId: job.id })).data;
      }
      expect(status.status, JSON.stringify(status.error)).toBe('succeeded');
      const out = (await call('get_render_output', { jobId: job.id, includePoster: false })).data;
      const res = await fetch(out.downloadUrl);
      expect(res.status).toBe(200);
      const file = join(dir, `${projectId}.mp4`);
      writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      return file;
    };
    const withIcon = await render('icons', { icon: 'square' });
    const without = await render('no-icons', {});
    const tools = resolveTools();
    const size = { width: 320, height: 320 };
    const green = (file: string, f: number) => readPicture(tools.ffmpeg, file, f, size).then((p) => inkRatio(p, [32, 192, 64], undefined, 50));
    // Settled frames of the html scene (30) and the HyperFrames scene (75): the icon's green outline on top of the
    // accent bar both renders have (a 35 px square with a 3 px stroke is about 0.25 % of the frame).
    for (const f of [30, 45 + 30]) {
      const a = await green(withIcon, f);
      const b = await green(without, f);
      expect(a - b, `frame ${f}: ${b} -> ${a}`).toBeGreaterThan(0.0015);
    }
  }, 300_000);
});
