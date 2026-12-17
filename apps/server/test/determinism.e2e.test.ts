/**
 * Determinism (#311, D-153) with the real engines: the same project and settings give the same bytes.
 *
 * DET-1 an MP4 with every engine available here (html, HyperFrames, Motion Canvas; Remotion when installed), music,
 * burned captions and crossfades, rendered twice: the same file, byte for byte. The html engine's frames used to
 * differ between runs (screenshots of a compositor frame that lagged; D-153), which broke hash checks and caching.
 * DET-2 WebM: the same file twice (Matroska wrote random segment and track UIDs).
 * DET-3 render fan-out with chunks (Remotion only, the engine that renders frame ranges): two fanned-out renders are
 * the same file, and every frame on either side of a chunk boundary matches the single-worker render within H.264
 * noise (each chunk is its own encode, so the bytes cannot match; the pictures the engine draws do).
 *
 * Skips without a browser unless RENDERWELD_REQUIRE_BROWSER=1; DET-3 also skips without Remotion (D-143).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RenderWeldService, createMemoryRepositories, type Repositories } from '@renderweld/core';
import { framePsnr, probe, resolveTools } from '@renderweld/media-pipeline';
import { createDefaultRegistry } from '../src/registry';
import { makeTone, tempDir } from '../../../packages/core/test/helpers';

const browser = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(browser && existsSync(browser));
const { dir, cleanup } = tempDir('renderweld-determinism-');
const cacheDir = resolve(import.meta.dirname, '../../../.render-cache');
const tools = resolveTools();
const services: RenderWeldService[] = [];

const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

async function service(name: string, opts: { repos?: Repositories; env?: Record<string, string>; worker?: string; runJobs?: boolean } = {}) {
  const s = await RenderWeldService.create(createDefaultRegistry({}), {
    repositories: opts.repos ?? createMemoryRepositories(),
    dataDir: join(dir, name),
    cacheDir,
    // The scene clip cache off (#351): every render must really render, or the hashes compare a copy with itself.
    configSources: { env: { RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_RENDER_CLIP_CACHE_ENABLED: 'false', ...opts.env } },
    ...(opts.worker ? { queue: { mode: 'database' as const, workerId: opts.worker, runJobs: opts.runJobs ?? true, leaseMs: 30_000, heartbeatMs: 500, pollMs: 50 } } : {}),
    maintenance: false,
    storage: { sweep: false },
    webhooks: { worker: false },
  });
  services.push(s);
  return s;
}

const scene = (id: string, engine: string, durationFrames: number, headline: string, transition = false) => ({
  ...(engine === 'remotion'
    ? { id, engine, template: 'kinetic-title', durationFrames, props: { headline, subline: 'Same input, same bytes', accent: '#ff3d71', background: '#0b0b14' } }
    : engine === 'motion-canvas'
      ? { id, engine, template: 'animated-explainer', durationFrames, props: { title: headline, points: ['One', 'Two'], accent: '#00d1b2', background: '#0b0b14' } }
      : engine === 'html'
        ? { id, engine, template: 'html-title', durationFrames, props: { headline, kicker: 'HTML', subline: 'Words rise in one by one' } }
        : { id, engine, template: 'hyperframes-title', durationFrames, props: { headline } }),
  ...(transition ? { transitionIn: { type: 'crossfade', durationFrames: 8 } } : {}),
});

function manifest(projectId: string, scenes: unknown[], seconds: number, format: 'mp4' | 'webm' = 'mp4') {
  return {
    schemaVersion: '0.2',
    projectId,
    title: projectId,
    output: { width: 360, height: 640, fps: 30, format },
    assets: [{ id: 'tone', uri: 'project://tone.mp3', mediaType: 'audio', license: { name: 'CC0-1.0', redistributable: true } }],
    audio: { voice: null, music: { asset: 'tone', volume: 0.8, fadeInSeconds: 0.3, fadeOutSeconds: 0.3 }, sfx: [] },
    captions: { enabled: true, mode: 'both', language: 'en', cues: [{ start: 0.3, end: 1.6, text: 'The same project' }, { start: 2, end: seconds - 0.2, text: 'gives the same file' }] },
    scenes,
  };
}

async function create(svc: RenderWeldService, m: ReturnType<typeof manifest>, seconds: number, dataDir: string) {
  await svc.createProject(m);
  mkdirSync(join(dir, dataDir, 'projects', m.projectId, 'assets'), { recursive: true });
  await makeTone(join(dir, dataDir, 'projects', m.projectId, 'assets', 'tone.mp3'), seconds + 1);
}

async function render(svc: RenderWeldService, projectId: string) {
  const done = await svc.jobs.waitFor((await svc.startRender(projectId)).id, 600_000);
  expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
  return (await svc.renderFile(done.result!.renderId as string)).path;
}

let single: RenderWeldService;
let engines: string[] = [];
let remotion = false;

describe('browser requirement', () => {
  it.runIf(process.env.RENDERWELD_REQUIRE_BROWSER === '1')('RENDERWELD_REQUIRE_BROWSER=1: a browser must be configured', () => {
    expect(hasBrowser).toBe(true);
  });
});

beforeAll(async () => {
  if (!hasBrowser) return;
  single = await service('single');
  const caps = single.capabilities();
  const available = (id: string) => caps.engines.some((e) => e.id === id && e.available);
  remotion = available('remotion');
  engines = ['html', 'hyperframes', 'motion-canvas', ...(remotion ? ['remotion'] : [])].filter(available);
}, 60_000);
afterAll(async () => {
  for (const s of services) {
    await s.jobs.shutdown(0);
    await s.stop();
  }
  cleanup();
});

describe.runIf(hasBrowser)('determinism (#311, D-153)', () => {
  it('DET-1 the same project rendered twice is the same MP4, byte for byte (every engine here, music, burned captions, crossfades)', async () => {
    expect(engines).toEqual(expect.arrayContaining(['html', 'hyperframes', 'motion-canvas']));
    const scenes = engines.map((e, i) => scene(`s${i}`, e, 60, `Scene ${i + 1}`, i > 0));
    const seconds = scenes.length * 2;
    await create(single, manifest('det-mp4', scenes, seconds), seconds, 'single');
    const a = await render(single, 'det-mp4');
    const b = await render(single, 'det-mp4');
    expect(a).not.toBe(b);
    const info = await probe(tools.ffprobe, a);
    expect(info.frames).toBe(scenes.length * 60);
    expect(info.hasAudio).toBe(true);
    expect(sha256(b)).toBe(sha256(a));
  }, 600_000);

  it('DET-2 WebM (VP9 and Opus) rendered twice is the same file', async () => {
    const scenes = [scene('a', 'html', 45, 'WebM twice'), scene('b', 'html', 45, 'Same bytes', true)];
    await create(single, manifest('det-webm', scenes, 3, 'webm'), 3, 'single');
    const a = await render(single, 'det-webm');
    const b = await render(single, 'det-webm');
    expect(a.endsWith('.webm')).toBe(true);
    expect(sha256(b)).toBe(sha256(a));
  }, 300_000);

  it('DET-3 fan-out with chunks: two fanned-out renders are the same file; frames at every chunk boundary match one worker within encoding noise', async (ctx) => {
    if (!remotion) ctx.skip();
    // 90 frames of Remotion in 1 s chunks (0-29, 30-59, 60-89) over two workers, then an html card.
    const scenes = [scene('long', 'remotion', 90, 'One scene, three chunks'), scene('card', 'html', 30, 'Joined')];
    const m = manifest('det-chunks', scenes, 4);
    await create(single, m, 4, 'single');
    const one = await render(single, 'det-chunks');

    const repos = createMemoryRepositories();
    const env = { RENDERWELD_RENDER_FAN_OUT: 'scenes+chunks', RENDERWELD_RENDER_CHUNK_SECONDS: '1', RENDERWELD_RENDER_CHUNK_MIN_SCENE_SECONDS: '2' };
    const api = await service('fan', { repos, env, worker: 'api', runJobs: false });
    for (const w of ['w1', 'w2']) await service('fan', { repos, env, worker: w });
    await create(api, m, 4, 'fan');
    const fanned: string[] = [];
    for (let i = 0; i < 2; i++) {
      const job = await api.startRender('det-chunks');
      await api.jobs.waitFor(job.id, 600_000).catch(() => undefined);
      const done = await api.getJob(job.id);
      expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
      expect((done.params as { chunks?: Record<string, unknown> }).chunks).toEqual({ '0': [[0, 29], [30, 59], [60, 89]] });
      fanned.push((await api.renderFile(done.result!.renderId as string)).path);
    }
    expect(sha256(fanned[1]!)).toBe(sha256(fanned[0]!));

    // Against one worker: the chunked file has every frame once, and the frames on both sides of each boundary
    // (and every other frame) are the same pictures, up to the H.264 noise of two different encodes.
    expect((await probe(tools.ffprobe, fanned[0]!)).frames).toBe(120);
    const psnr = await framePsnr(tools.ffmpeg, one, fanned[0]!);
    expect(psnr).toHaveLength(120);
    for (const f of [29, 30, 59, 60, 89, 90]) expect(psnr[f], `frame ${f}`).toBeGreaterThan(40);
    // A frame off by one would show: the shifted comparison is clearly worse where the picture moves.
    const shifted = await framePsnr(tools.ffmpeg, one, fanned[0]!, 1);
    expect(Math.min(...[29, 30, 59, 60].map((f) => psnr[f]! - shifted[f]!))).toBeGreaterThan(0);
  }, 900_000);
});
