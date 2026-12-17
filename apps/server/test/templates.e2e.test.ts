import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { resolveTools, run } from '@renderweld/media-pipeline';
import { runInWorkspace, type WorkspaceRouter } from '@renderweld/core';
import { startServer, type StartedServer } from '../src/index';
import { createDefaultRegistry } from '../src/registry';
import { tempDir } from '../../../packages/core/test/helpers';
import { readPicture, type Picture } from '../../../packages/media-pipeline/test/media-fixtures';
import { testDatabase } from './serverProcess';

/**
 * Templates (#308) over REST and MCP on the real html engine: resolve_project (read scope) and render_project with
 * values (render scope), a value that looks like markup drawn as text (the templates escape props as they always do),
 * and an asset value of another workspace refused.
 */
const browser = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(browser && existsSync(browser));
const { dir, cleanup } = tempDir('renderweld-templates-e2e-');
const SIZE = { width: 360, height: 640 };
/** If this became markup, a red box would cover most of the frame. */
const HOSTILE = '<i style="position:fixed;left:0;top:0;width:999px;height:999px;background:red"></i><script>x</script>';

describe('browser requirement', () => {
  it.runIf(process.env.RENDERWELD_REQUIRE_BROWSER === '1')('has a browser when RENDERWELD_REQUIRE_BROWSER=1', () => {
    expect(hasBrowser, 'set RENDERWELD_CHROMIUM_PATH to a Chrome Headless Shell binary').toBe(true);
  });
});

describe.skipIf(!hasBrowser)('TEMPLATES-E2E variables over REST and MCP (#308)', () => {
  let server: StartedServer;
  const keys: Record<string, string> = {};
  let dropDb: () => Promise<void> = async () => undefined;
  const rest = (key: string, method: string, path: string, body?: unknown) =>
    fetch(`${server.url}${path}`, { method, headers: { authorization: `Bearer ${key}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  async function upload(key: string, colour: string): Promise<string> {
    const file = join(dir, `${colour.slice(1)}.png`);
    await run(resolveTools().ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${colour.replace('#', '0x')}:s=64x64`, '-frames:v', '1', file], 'fixture');
    const form = new FormData();
    form.set('file', new Blob([await import('node:fs/promises').then((f) => f.readFile(file))], { type: 'image/png' }), 'logo.png');
    const up = await fetch(`${server.url}/v1/assets`, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: form });
    expect(up.status).toBe(201);
    return (await up.json()).asset.id;
  }
  const template = (logo: string) => ({
    schemaVersion: '0.2',
    projectId: 'card',
    title: 'Card for {{name}}',
    output: { ...SIZE, fps: 30, format: 'mp4' },
    variables: { name: { type: 'text', default: 'Ada', required: true, maxChars: 120 }, logo: { type: 'asset', default: logo } },
    assets: [{ id: 'logo', uri: '{{logo}}', mediaType: 'image', license: { name: 'CC0-1.0', redistributable: true } }],
    scenes: [{ id: 'hello', engine: 'html', template: 'html-title', durationSeconds: 2, props: { headline: 'Card', subline: '{{name}}', logo: { asset: 'logo' } } }],
  });

  beforeAll(async () => {
    const database = await testDatabase(dir);
    dropDb = database.drop;
    server = await startServer({ dataDir: join(dir, 'data'), port: 0, host: '127.0.0.1' }, { registry: createDefaultRegistry({}), env: { ...database.env, RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_RATE_LIMIT_PER_MINUTE: '0', RENDERWELD_RENDER_CLIP_CACHE_ENABLED: 'false', RENDERWELD_CHROMIUM_PATH: browser! }, quiet: true });
    const repos = server.service.repos as WorkspaceRouter;
    await repos.workspaces.create({ id: 'other', name: 'other', status: 'active', createdAt: new Date().toISOString() });
    repos.invalidateWorkspaces();
    keys.write = (await server.service.keys.create('tpl-write', ['read', 'write', 'render'])).key;
    keys.read = (await server.service.keys.create('tpl-read', ['read'])).key;
    keys.other = (await runInWorkspace('other', () => server.service.keys.create('other', ['read', 'write', 'render']))).key;
  }, 60_000);
  afterAll(async () => {
    await server?.close();
    await dropDb();
    cleanup();
  });

  it('resolves over REST (read scope), refuses bad values at their path, and renders with values only with render scope', async () => {
    const logo = await upload(keys.write!, '#00aa00');
    const created = await rest(keys.write!, 'POST', '/v1/projects', { manifest: template(logo) });
    expect(created.status, await created.clone().text()).toBe(201);
    const resolved = await rest(keys.read!, 'POST', '/v1/projects/card/resolve', { values: { name: 'Grace' } });
    expect(resolved.status).toBe(200);
    const r = await resolved.json();
    expect(r).toMatchObject({ valid: true, values: { name: 'Grace', logo: `asset://${logo}` } });
    expect(r.manifest.title).toBe('Card for Grace');
    const bad = await rest(keys.read!, 'POST', '/v1/projects/card/resolve', { values: { name: 'x'.repeat(121) } });
    expect(bad.status).toBe(422);
    expect((await bad.json()).error).toMatchObject({ code: 'invalid_manifest', details: { issues: [{ path: 'values.name', variable: 'name' }] } });
    expect((await rest(keys.read!, 'POST', '/v1/projects/card/renders', { values: { name: 'Grace' } })).status).toBe(403);
    const v = await (await rest(keys.read!, 'POST', '/v1/projects/card/validate', { values: { name: 'Grace' } })).json();
    expect(v.ok).toBe(true);
  }, 60_000);

  it('draws a value that looks like markup as text: the same picture as without it, apart from the words', async () => {
    const frame = async (name: string) => {
      const started = await rest(keys.write!, 'POST', '/v1/projects/card/renders', { values: { name } });
      expect(started.status, await started.clone().text()).toBe(202);
      const { job } = await started.json();
      expect(job.params.values.name).toBe(name);
      const done = await (await rest(keys.write!, 'GET', `/v1/jobs/${job.id}?wait=240`)).json();
      expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
      const out = await rest(keys.write!, 'GET', `/v1/renders/${done.result.renderId}/output`);
      const file = join(dir, `${job.id}.mp4`);
      writeFileSync(file, Buffer.from(await out.arrayBuffer()));
      return readPicture(resolveTools().ffmpeg, file, 45, SIZE);
    };
    const plain = await frame('Plain');
    const hostile = await frame(HOSTILE);
    // Pure red pixels: as many as without the value (none), not a box over the frame.
    const red = (p: Picture) => {
      let n = 0;
      for (let i = 0; i < p.rgb.length; i += 3) if (p.rgb[i]! > 200 && p.rgb[i + 1]! < 50 && p.rgb[i + 2]! < 50) n++;
      return n / (p.rgb.length / 3);
    };
    expect(red(hostile)).toBeLessThan(red(plain) + 0.01);
  }, 240_000);

  it('over MCP: resolve_project and render_project with values; an asset of another workspace is refused', async () => {
    const client = new Client({ name: 'tpl-e2e', version: '0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${keys.write}` } } }));
    const call = async (name: string, args: Record<string, unknown>) => {
      const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ type: string; text?: string }> };
      return { isError: res.isError === true, body: JSON.parse(res.content.find((c) => c.type === 'text')!.text!) };
    };
    const ok = await call('resolve_project', { projectId: 'card', values: { name: 'Lin' } });
    expect(ok.isError).toBe(false);
    expect(ok.body.manifest.scenes[0].props.subline).toBe('Lin');
    const foreign = await upload(keys.other!, '#0000ff');
    const refused = await call('resolve_project', { projectId: 'card', values: { name: 'Lin', logo: foreign } });
    expect(refused.body.valid).toBe(false);
    expect(refused.body.errors).toContainEqual(expect.objectContaining({ path: 'assets.0.uri', variable: 'logo', message: expect.stringContaining('not in the asset store') }));
    const render = await call('render_project', { projectId: 'card', values: { name: 'Lin', logo: foreign } });
    expect(render.isError).toBe(true);
    expect(JSON.stringify(render.body)).toContain('validation_failed');
    const started = await call('render_project', { projectId: 'card', values: { name: 'Lin' } });
    expect(started.isError).toBe(false);
    expect(started.body.job.params.values).toEqual({ name: 'Lin', logo: expect.stringMatching(/^asset:\/\/ast-/) });
    await client.close();
    // The other workspace cannot see the template at all.
    expect((await rest(keys.other!, 'POST', '/v1/projects/card/resolve', { values: {} })).status).toBe(404);
  }, 60_000);
});
