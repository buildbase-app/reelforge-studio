/**
 * The scene clip cache (#351) in fanned-out renders (D-097): an api instance and two workers on one database and
 * one shared data directory, fake engines (no browser).
 *
 * CCF-1 render.fanOut scenes+chunks: a 90-frame scene split into three chunks, two whole scenes. Scene "c" edited
 *       and rendered again: only c's unit renders, every other unit (each chunk included) reports `cache: reused`
 *       with the run that rendered it, and the file is byte for byte a cold fanned-out render (cache: false) of
 *       the same version. Then render.fanOut off: the single-worker render reuses the whole-scene clips the units
 *       kept (the chunks are other keys: the long scene renders whole).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PluginRegistry, RenderWeldService, UNIT_JOB_TYPE, createMemoryRepositories, type JobRecord, type Repositories } from '../src/index';
import { fakeEngine, tempDir } from './helpers';

const { dir, cleanup } = tempDir('renderweld-clipcache-fan-');
const repos: Repositories = createMemoryRepositories();
const remotion = fakeEngine('remotion', { frameRanges: true, cacheable: true });
const mc = fakeEngine('motion-canvas', { sceneColor: true, cacheable: true });
const ENV = { RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_RENDER_FAN_OUT: 'scenes+chunks', RENDERWELD_RENDER_CHUNK_SECONDS: '1', RENDERWELD_RENDER_CHUNK_MIN_SCENE_SECONDS: '2', RENDERWELD_RENDER_QA_SEEK_FRAMES: '0' };
const services: RenderWeldService[] = [];

async function instance(workerId: string, runJobs: boolean) {
  const s = await RenderWeldService.create(new PluginRegistry().registerEngine(remotion).registerEngine(mc), {
    repositories: repos,
    dataDir: join(dir, 'data'),
    configSources: { env: ENV },
    queue: { mode: 'database', workerId, runJobs, leaseMs: 5000, heartbeatMs: 100, pollMs: 30 },
    maintenance: false,
    storage: { sweep: false },
    webhooks: { worker: false },
  });
  services.push(s);
  return s;
}

let api: RenderWeldService;
beforeAll(async () => {
  api = await instance('api', false);
  for (const w of ['w1', 'w2']) await instance(w, true);
}, 60_000);
afterAll(async () => {
  for (const s of services) {
    await s.jobs.shutdown(0);
    await s.stop();
  }
  cleanup();
});

const manifest = {
  schemaVersion: '0.2',
  projectId: 'fanc',
  title: 'fan-out and the clip cache',
  output: { width: 160, height: 288, fps: 30, format: 'mp4' },
  assets: [],
  audio: { voice: null, music: null, sfx: [] },
  scenes: [
    { id: 'a', engine: 'remotion', template: 'kinetic-title', durationFrames: 90, props: { headline: 'Long', background: '#101010' } },
    { id: 'b', engine: 'motion-canvas', template: 'animated-explainer', durationFrames: 60, props: { title: 'B', points: ['x', 'y'], background: '#203040' } },
    { id: 'c', engine: 'motion-canvas', template: 'animated-explainer', durationFrames: 60, props: { title: 'C', points: ['x', 'y'], background: '#405060' } },
  ],
};

type Unit = { sceneId: string; range?: [number, number]; cache?: string; sourceRunId?: string; cacheReason?: string };
async function render(opts: { cache?: false } = {}) {
  const job = await api.startRender('fanc', opts);
  const done: JobRecord = await api.waitForJob(job.id, 60);
  expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
  const units = (await repos.jobs.list({ parentId: job.id })).filter((k) => k.type === UNIT_JOB_TYPE).map((u) => u.result as unknown as Unit);
  const runId = (job.params as { runId: string }).runId;
  return { runId, units, result: done.result as { clipCache?: { reused: number; rendered: number } }, file: join(dir, 'data', 'projects', 'fanc', 'renders', runId, 'final.mp4') };
}
const sha256 = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');
const label = (u: Unit) => `${u.sceneId}${u.range ? `[${u.range[0]}-${u.range[1]}]` : ''}`;

describe('scene clip cache with render fan-out (#351)', () => {
  it('CCF-1 scenes+chunks: an edited scene re-renders alone; the file equals a cold fanned-out render', async () => {
    await api.createProject(manifest);
    const first = await render();
    expect(first.units.map(label).sort()).toEqual(['a[0-29]', 'a[30-59]', 'a[60-89]', 'b', 'c']);
    expect(first.units.every((u) => u.cache === 'rendered' && u.cacheReason === 'miss')).toBe(true);

    await api.updateScene('fanc', 'c', { props: { title: 'C, edited', points: ['x', 'y'], background: '#aa2200' } });
    const second = await render();
    const by = Object.fromEntries(second.units.map((u) => [label(u), u]));
    expect(by.c).toMatchObject({ cache: 'rendered', cacheReason: 'miss' });
    for (const l of ['a[0-29]', 'a[30-59]', 'a[60-89]', 'b']) expect(by[l], l).toMatchObject({ cache: 'reused', sourceRunId: first.runId });
    expect(second.result.clipCache).toMatchObject({ reused: 4, rendered: 1 });

    const cold = await render({ cache: false });
    expect(cold.units.every((u) => u.cache === 'rendered' && u.cacheReason === 'bypassed')).toBe(true);
    expect(sha256(second.file)).toBe(sha256(cold.file));

    // One worker (fan-out off): b and c are whole-scene clips the units kept; a's chunks are other keys.
    await services[1]!.updateConfig({ 'render.fanOut': 'off' });
    for (const s of services) await s.settings.refresh();
    const before = { r: remotion.renders.length, m: mc.renders.length };
    const single = await render();
    expect(single.units).toEqual([]);
    expect(remotion.renders.length - before.r).toBe(1);
    expect(mc.renders.length - before.m).toBe(0);
    expect(single.result.clipCache).toMatchObject({ reused: 2, rendered: 1 });
  }, 180_000);
});
