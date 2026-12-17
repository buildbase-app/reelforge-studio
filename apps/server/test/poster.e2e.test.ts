/**
 * The poster of a real template scene (#312, render.poster.select auto): the first frame of the hold the html
 * engine reports for the built-in template (#972), so the poster shows the finished title, not the empty or half-drawn
 * first frame of its entrance. Skips without a browser unless RENDERWELD_REQUIRE_BROWSER=1.
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { RenderWeldService, createMemoryRepositories } from '@renderweld/core';
import { frameStats, resolveTools } from '@renderweld/media-pipeline';
import { createDefaultRegistry } from '../src/registry';
import { tempDir } from '../../../packages/core/test/helpers';

const browser = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(browser && existsSync(browser));
const { dir, cleanup } = tempDir('renderweld-poster-e2e-');
const tools = resolveTools();
let svc: RenderWeldService | undefined;
afterAll(async () => {
  await svc?.jobs.shutdown(0);
  await svc?.stop();
  cleanup();
});

describe('browser requirement', () => {
  it.runIf(process.env.RENDERWELD_REQUIRE_BROWSER === '1')('RENDERWELD_REQUIRE_BROWSER=1: a browser must be configured', () => {
    expect(hasBrowser).toBe(true);
  });
});

describe.runIf(hasBrowser)('poster of a template scene (#312)', () => {
  it('POS-E1 html-title: the poster is the settled title after its entrance, not frame 0', async () => {
    svc = await RenderWeldService.create(createDefaultRegistry({}), {
      repositories: createMemoryRepositories(),
      dataDir: join(dir, 'data'),
      cacheDir: resolve(import.meta.dirname, '../../../.render-cache'),
      configSources: { env: { RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_RENDER_CLIP_CACHE_ENABLED: 'false', RENDERWELD_RENDER_QA_SEEK_FRAMES: '0' } },
      maintenance: false,
      storage: { sweep: false },
      webhooks: { worker: false },
    });
    await svc.createProject({
      schemaVersion: '0.2',
      projectId: 'poster',
      title: 'poster',
      output: { width: 360, height: 640, fps: 30, format: 'mp4' },
      assets: [],
      scenes: [{ id: 'title', engine: 'html', template: 'html-title', durationFrames: 90, props: { headline: 'Posters show the title', kicker: 'HTML', subline: 'After the entrance' } }],
    } as never);
    const done = await svc.jobs.waitFor((await svc.startRender('poster')).id, 300_000);
    expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
    const renderId = done.result!.renderId as string;
    const m = (await svc.getRenderManifest(renderId)) as { poster: { reason: string; frame: number; atSeconds: number }; scenes: Array<{ holds?: Array<{ start: number }> }> };
    expect(m.scenes[0]!.holds?.length).toBeGreaterThan(0);
    expect(m.poster.reason).toBe('first_scene_hold');
    expect(m.poster.frame).toBe(Math.round(m.scenes[0]!.holds![0]!.start * 30));
    expect(m.poster.frame).toBeGreaterThan(0);
    const video = (await svc.renderFile(renderId)).path;
    const poster = (await svc.renderFile(renderId, 'poster.png')).path;
    const first = await frameStats(tools.ffmpeg, video, 0);
    const held = await frameStats(tools.ffmpeg, video, m.poster.frame);
    const shown = await frameStats(tools.ffmpeg, poster, 0);
    // Frame 0 is the entrance's start (little or no text: a narrow luma range); the poster has the whole title.
    expect(held.yMax - held.yMin).toBeGreaterThan(first.yMax - first.yMin);
    expect(shown.yMax - shown.yMin).toBeGreaterThan(100);
  }, 300_000);
});
