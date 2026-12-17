/**
 * Template holds (#972, D-162) survive the scene clip cache (#351, D-161).
 *
 * CCH-1 a scene whose engine reports holds is rendered, then reused from the cache: the reused clip carries the
 *       same holds into the render manifest, so the picture checks still treat its settled card as a hold by design
 *       instead of a freeze.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PluginRegistry, RenderWeldService, createMemoryRepositories, type JobRecord } from '../src/index';
import { fakeEngine, tempDir } from './helpers';

const { dir, cleanup } = tempDir('renderweld-clipcache-holds-');
const HOLDS = [{ start: 0.4, end: 1.4 }];
const engine = fakeEngine('remotion', { sceneColor: true, cacheable: true, holds: HOLDS });
let svc: RenderWeldService;
const dataDir = join(dir, 'data');

beforeAll(async () => {
  svc = await RenderWeldService.create(new PluginRegistry().registerEngine(engine), {
    repositories: createMemoryRepositories(),
    dataDir,
    configSources: { env: { RENDERWELD_LICENCE_MODE: 'off' } },
    maintenance: false,
    storage: { sweep: false },
    webhooks: { worker: false },
  });
}, 60_000);
afterAll(async () => {
  await svc.jobs.shutdown(0);
  await svc.stop();
  cleanup();
});

type Manifest = { scenes: Array<{ sceneId: string; holds?: Array<{ start: number; end: number }>; cache?: { status: string } }> };

async function render(projectId: string) {
  const before = engine.renders.length;
  const job = await svc.startRender(projectId, {});
  const done: JobRecord = await svc.jobs.waitFor(job.id, 120_000);
  expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
  const { renderId } = done.result as unknown as { renderId: string };
  const manifest = JSON.parse(readFileSync(join(dataDir, 'projects', projectId, 'renders', renderId, 'render-manifest.json'), 'utf8')) as Manifest;
  return { manifest, rendered: engine.renders.length - before };
}

describe('template holds through the clip cache (#972, #351)', () => {
  it('CCH-1 a clip reused from the cache keeps its holds', async () => {
    await svc.createProject({
      schemaVersion: '0.2',
      projectId: 'holds',
      title: 'holds',
      output: { width: 160, height: 288, fps: 30, format: 'mp4' },
      assets: [],
      audio: { voice: null, music: null, sfx: [] },
      scenes: [{ id: 's1', engine: 'remotion', template: 'kinetic-title', durationFrames: 45, props: { headline: 'Hold', background: '#224466' } }],
    });
    const first = await render('holds');
    expect(first.rendered).toBe(1);
    expect(first.manifest.scenes[0]).toMatchObject({ sceneId: 's1', holds: HOLDS, cache: { status: 'rendered' } });

    const second = await render('holds');
    expect(second.rendered).toBe(0);
    expect(second.manifest.scenes[0]).toMatchObject({ sceneId: 's1', holds: HOLDS, cache: { status: 'reused' } });
  }, 180_000);
});
