/**
 * Incremental re-render with the real engines over REST and MCP (#351, D-161).
 *
 * CCE-1 a 5-scene project (html, Motion Canvas, HyperFrames, and Remotion when installed) with music, burned
 *       captions and a crossfade into scene 3: rendered, scene 3's headline edited over REST, rendered again. Only
 *       scene 3 renders (get_job's result: clipCache reused 4, rendered 1, with the first render's id); the file is
 *       byte for byte a cold render made with render_project `cache: false` over MCP; the unchanged scenes' clips
 *       are the first render's clips byte for byte, and the frames outside scene 3 match the first render's within
 *       H.264 noise (the whole video is encoded once, D-153).
 * CCE-2 get_clip_cache (read) and purge_clip_cache (admin: 403 for a render key over REST; dryRun, then purge over
 *       MCP, audit-logged).
 *
 * Skips without a browser unless RENDERWELD_REQUIRE_BROWSER=1.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { framePsnr, resolveTools, run } from '@renderweld/media-pipeline';
import { startServer, type StartedServer } from '../src/index';
import { makeTone, tempDir } from '../../../packages/core/test/helpers';
import { testDatabase } from './serverProcess';

const browser = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(browser && existsSync(browser));
const { dir, cleanup } = tempDir('renderweld-clipcache-e2e-');
const dataDir = join(dir, 'data');
const tools = resolveTools();
let server: StartedServer;
let renderKey: string;
let adminKey: string;
let dropDb: () => Promise<void> = async () => undefined;

describe('browser requirement', () => {
  it.runIf(process.env.RENDERWELD_REQUIRE_BROWSER === '1')('RENDERWELD_REQUIRE_BROWSER=1: a browser must be configured', () => {
    expect(hasBrowser).toBe(true);
  });
});

beforeAll(async () => {
  if (!hasBrowser) return;
  const database = await testDatabase(dir);
  dropDb = database.drop;
  server = await startServer(
    { dataDir, cacheDir: resolve(import.meta.dirname, '../../../.render-cache'), port: 0, host: '127.0.0.1' },
    { env: { ...database.env, RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_CHROMIUM_PATH: browser! }, quiet: true }
  );
  renderKey = (await server.service.keys.create('agent', ['read', 'write', 'render'])).key;
  adminKey = (await server.service.keys.create('admin', ['admin'])).key;
}, 120_000);
afterAll(async () => {
  await server?.close();
  await dropDb();
  cleanup();
});

async function api(method: string, path: string, body?: unknown, key = renderKey) {
  const res = await fetch(`${server.url}${path}`, {
    method,
    headers: { authorization: `Bearer ${key}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, json: text ? (JSON.parse(text) as any) : null };
}

async function mcp(key: string) {
  const client = new Client({ name: 'clip-cache-test', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  return client;
}
const toolJson = (r: any) => JSON.parse(r.content.find((c: any) => c.type === 'text').text);

async function finished(jobId: string) {
  for (;;) {
    const j = await api('GET', `/v1/jobs/${jobId}?wait=45`);
    if (j.json.status === 'succeeded' || j.json.status === 'failed') {
      expect(j.json.status, JSON.stringify(j.json.error)).toBe('succeeded');
      return j.json as { result: { renderId: string; clipCache: { reused: number; rendered: number; scenes: Array<{ sceneId: string; status: string; reason?: string; sourceRunId?: string }> } } };
    }
  }
}
const fileOf = (renderId: string) => join(dataDir, 'projects', 'cce', 'renders', renderId, 'final.mp4');
const sha256 = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');
async function framemd5(file: string): Promise<string[]> {
  const out = await run(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-i', file, '-map', '0:v', '-f', 'framemd5', '-'], 'framemd5');
  return out.stdout.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').at(-1)!.trim());
}

describe.runIf(hasBrowser)('incremental re-render with real engines (#351)', () => {
  it('CCE-1 editing scene 3 re-renders only scene 3; the video equals a cold render byte for byte', async () => {
    const caps = (await api('GET', '/v1/capabilities')).json as { engines: Array<{ id: string; available: boolean }> };
    const remotion = caps.engines.some((e) => e.id === 'remotion' && e.available);
    const scenes = [
      { id: 's1', engine: 'html', template: 'html-title', durationFrames: 45, props: { headline: 'One', kicker: 'HTML' } },
      { id: 's2', engine: 'motion-canvas', template: 'animated-explainer', durationFrames: 60, props: { title: 'Two', points: ['a', 'b'] } },
      { id: 's3', engine: 'html', template: 'html-title', durationFrames: 45, props: { headline: 'Three', kicker: 'Edited next' }, transitionIn: { type: 'crossfade', durationFrames: 8 } },
      { id: 's4', engine: 'hyperframes', template: 'hyperframes-title', durationFrames: 45, props: { headline: 'Four' } },
      remotion
        ? { id: 's5', engine: 'remotion', template: 'kinetic-title', durationFrames: 45, props: { headline: 'Five', subline: 'Remotion' } }
        : { id: 's5', engine: 'html', template: 'html-title', durationFrames: 45, props: { headline: 'Five' } },
    ];
    const total = scenes.reduce((n, s) => n + s.durationFrames, 0);
    const created = await api('POST', '/v1/projects', {
      schemaVersion: '0.2',
      projectId: 'cce',
      title: 'Incremental re-render',
      output: { width: 360, height: 640, fps: 30, format: 'mp4' },
      assets: [{ id: 'tone', uri: 'project://tone.mp3', mediaType: 'audio', license: { name: 'CC0-1.0', redistributable: true } }],
      audio: { voice: null, music: { asset: 'tone', volume: 0.8 }, sfx: [] },
      captions: { enabled: true, mode: 'burned', language: 'en', cues: [{ start: 0.3, end: 2.5, text: 'Five scenes' }, { start: 3.6, end: 7.5, text: 'One edited' }] },
      scenes,
    });
    expect(created.status, JSON.stringify(created.json)).toBe(201);
    mkdirSync(join(dataDir, 'projects', 'cce', 'assets'), { recursive: true });
    await makeTone(join(dataDir, 'projects', 'cce', 'assets', 'tone.mp3'), total / 30 + 1);

    let t = Date.now();
    const first = await finished((await api('POST', '/v1/projects/cce/renders', {})).json.job.id);
    const fullMs = Date.now() - t;
    expect(first.result.clipCache).toMatchObject({ reused: 0, rendered: 5 });

    expect((await api('PATCH', '/v1/projects/cce/scenes/s3', { props: { headline: 'Three, edited', kicker: 'Edited' } })).status).toBe(200);
    t = Date.now();
    const second = await finished((await api('POST', '/v1/projects/cce/renders', {})).json.job.id);
    const incrementalMs = Date.now() - t;
    expect(second.result.clipCache).toMatchObject({ reused: 4, rendered: 1 });
    expect(second.result.clipCache.scenes.map((s) => [s.sceneId, s.status, s.sourceRunId ?? s.reason])).toEqual([
      ['s1', 'reused', first.result.renderId],
      ['s2', 'reused', first.result.renderId],
      ['s3', 'rendered', 'miss'],
      ['s4', 'reused', first.result.renderId],
      ['s5', 'reused', first.result.renderId],
    ]);

    // A cold render of the same version over MCP: render_project with cache: false.
    const client = await mcp(renderKey);
    const started = toolJson(await client.callTool({ name: 'render_project', arguments: { projectId: 'cce', cache: false } }));
    const cold = await finished(started.job.id);
    await client.close();
    expect(cold.result.clipCache.scenes.every((s) => s.status === 'rendered' && s.reason === 'bypassed')).toBe(true);
    process.stdout.write(`clip cache e2e: full render ${fullMs} ms, scene 3 edited ${incrementalMs} ms (${scenes.map((s) => s.engine).join(', ')}; ${total} frames at 360x640)\n`);

    expect(sha256(fileOf(second.result.renderId))).toBe(sha256(fileOf(cold.result.renderId)));
    const [a, b, c] = await Promise.all([framemd5(fileOf(first.result.renderId)), framemd5(fileOf(second.result.renderId)), framemd5(fileOf(cold.result.renderId))]);
    expect(b).toEqual(c);
    expect(b).toHaveLength(total);
    // The unchanged scenes' clips are the first render's clips, byte for byte; scene 3's is new.
    const clip = (renderId: string, n: number, id: string) => sha256(join(dataDir, 'projects', 'cce', 'renders', renderId, 'clips', `0${n}-${id}.mp4`));
    for (const [n, id] of [[1, 's1'], [2, 's2'], [4, 's4'], [5, 's5']] as const) expect(clip(second.result.renderId, n, id), id).toBe(clip(first.result.renderId, n, id));
    expect(clip(second.result.renderId, 3, 's3')).not.toBe(clip(first.result.renderId, 3, 's3'));
    // The video is encoded once over the whole timeline (D-153), so frames outside scene 3 (frames 105-149) match
    // the first render's within H.264 noise, not bit for bit: x264's rate control sees the new scene.
    const psnr = await framePsnr(tools.ffmpeg, fileOf(first.result.renderId), fileOf(second.result.renderId));
    const outside = psnr.filter((_, f) => f < 105 || f >= 150);
    const inside = psnr.slice(105, 150);
    process.stdout.write(`clip cache e2e: PSNR against the first render outside scene 3 min ${Math.min(...outside).toFixed(1)} dB, inside scene 3 min ${Math.min(...inside).toFixed(1)} dB; frames identical outside scene 3: ${b.filter((x, f) => (f < 105 || f >= 150) && x === a[f]).length}/${outside.length}\n`);
    expect(Math.min(...outside)).toBeGreaterThan(40);
    expect(Math.min(...inside)).toBeLessThan(Math.min(...outside));
  }, 900_000);

  it('CCE-2 get_clip_cache, and purge_clip_cache for admins only', async () => {
    const status = await api('GET', '/v1/clip-cache');
    expect(status.status).toBe(200);
    expect(status.json).toMatchObject({ entries: 6, settings: { enabled: true, maxBytes: 2_147_483_648, maxAgeDays: 7 } });
    expect((await api('POST', '/v1/clip-cache/purge', {})).status).toBe(403);
    const client = await mcp(adminKey);
    const dry = toolJson(await client.callTool({ name: 'purge_clip_cache', arguments: { dryRun: true } }));
    expect(dry).toMatchObject({ dryRun: true, removed: { entries: 6 } });
    const done = toolJson(await client.callTool({ name: 'purge_clip_cache', arguments: {} }));
    expect(done.removed.entries).toBe(6);
    await client.close();
    expect((await api('GET', '/v1/clip-cache')).json).toMatchObject({ entries: 0, bytes: 0 });
    const audit = await api('GET', '/v1/audit?action=clip_cache.purge', undefined, adminKey);
    expect(audit.json.events?.[0]).toMatchObject({ action: 'clip_cache.purge', data: { entries: 6 } });
  }, 120_000);
});
