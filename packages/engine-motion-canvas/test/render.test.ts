import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { PipelineError, checkExpectation, frameStats, probe, resolveTools } from '@renderweld/media-pipeline';
import { builtinTheme } from '@renderweld/project-schema';
import type { OutputSettings, RenderScene as Scene } from '@renderweld/project-schema';
import { renderMotionCanvasScene, resolveBrowser } from '../src/index';

function browserAvailable(): boolean {
  try {
    resolveBrowser();
    return true;
  } catch {
    return false;
  }
}

// In CI RENDERWELD_REQUIRE_BROWSER=1 turns a missing browser into a failure instead of a skip.
describe('browser requirement', () => {
  it.runIf(process.env.RENDERWELD_REQUIRE_BROWSER === '1')('a browser must be configured', () => {
    expect(browserAvailable()).toBe(true);
  });
});

const dir = mkdtempSync(join(tmpdir(), 'reelforge-mc-'));
const cacheDir = resolve(__dirname, '../../../.render-cache');
// Chrome can still be flushing its profile when the suite ends; retry ENOTEMPTY/EBUSY.
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

const output: OutputSettings = { width: 360, height: 640, fps: 30, format: 'mp4' };
const scene: Scene = {
  id: 'contract',
  engine: 'motion-canvas',
  template: 'animated-explainer',
  durationFrames: 60,
  props: { title: 'Contract test', points: ['One', 'Two'] },
  assets: [],
};

describe('resolveBrowser', () => {
  it('explains how to fix a missing browser', () => {
    expect(() =>
      resolveBrowser('/nonexistent/a', { RENDERWELD_CHROMIUM_PATH: '/nonexistent/b' }, () => undefined)
    ).toThrow(/Set RENDERWELD_CHROMIUM_PATH.*\/nonexistent\/a, \/nonexistent\/b/);
  });

  it('prefers an explicit path, then the environment variable', () => {
    const exe = process.execPath; // any file that exists
    expect(resolveBrowser(exe, { RENDERWELD_CHROMIUM_PATH: '/nope' }, () => undefined)).toBe(exe);
    expect(resolveBrowser(undefined, { RENDERWELD_CHROMIUM_PATH: exe }, () => undefined)).toBe(exe);
  });
});

describe.skipIf(!browserAvailable())('renderMotionCanvasScene (needs Chromium)', () => {
  it('animated-explainer eases its entrances with the theme motion.ease (#311)', async () => {
    const tools = resolveTools();
    const midnight = builtinTheme('midnight')!.tokens;
    const own = join(dir, 'mc-ease-own.mp4');
    const late = join(dir, 'mc-ease-late.mp4');
    await renderMotionCanvasScene({ scene, output, theme: midnight, out: own, cacheDir, ffmpeg: tools.ffmpeg });
    await renderMotionCanvasScene({ scene, output, theme: { ...midnight, motion: { ease: [1, 0, 1, 0] } }, out: late, cacheDir, ffmpeg: tools.ffmpeg });
    // Frame 8 of 60: the title fade (0.4 s) is well under way with ease-out cubic, barely started with the late curve.
    const a = await frameStats(tools.ffmpeg, own, 8);
    const b = await frameStats(tools.ffmpeg, late, 8);
    expect(a.yAvg - b.yAvg).toBeGreaterThan(1);
    expect(a.yMax - b.yMax).toBeGreaterThan(30);
  }, 240_000);

  it('renders the exact frame count at the requested size and frame rate', async () => {
    const tools = resolveTools();
    const out = join(dir, 'mc.mp4');
    let lastProgress = 0;
    const res = await renderMotionCanvasScene({
      scene,
      output,
      out,
      cacheDir,
      ffmpeg: tools.ffmpeg,
      onProgress: (d) => (lastProgress = d),
    });
    expect(res.frames).toBe(60);
    expect(lastProgress).toBe(60);
    const info = await probe(tools.ffprobe, out);
    expect(checkExpectation(info, { width: 360, height: 640, fps: 30, frames: 60, audio: false })).toEqual([]);
  }, 120_000);

  it('fails with a PipelineError naming the stage for an unknown template', async () => {
    const tools = resolveTools();
    const out = join(dir, 'never.mp4');
    const err = await renderMotionCanvasScene({
      scene: { ...scene, template: 'no-such-template' },
      output,
      out,
      cacheDir,
      ffmpeg: tools.ffmpeg,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(PipelineError);
    expect((err as PipelineError).stage).toBe('render:contract');
    expect(String((err as PipelineError).log)).toMatch(/unknown Motion Canvas template/);
    expect(existsSync(out) && (await probe(tools.ffprobe, out).catch(() => null))).toBeFalsy();
  }, 120_000);

  it('scales to other sizes, wraps long points, reads the theme and never starts blank', async () => {
    const tools = resolveTools();
    const out = join(dir, 'mc-landscape.mp4');
    const long = 'A long point that has to wrap onto a second line to fit the width';
    const res = await renderMotionCanvasScene({
      scene: { ...scene, props: { title: 'A longer title that has to wrap as well', points: [long, long, long, long] } },
      output: { width: 640, height: 360, fps: 30, format: 'mp4' },
      theme: builtinTheme('midnight')!.tokens,
      out,
      cacheDir,
      ffmpeg: tools.ffmpeg,
    });
    expect(res.frames).toBe(60);
    const info = await probe(tools.ffprobe, out);
    expect(checkExpectation(info, { width: 640, height: 360, fps: 30, frames: 60, audio: false })).toEqual([]);
    const first = await frameStats(tools.ffmpeg, out, 0);
    expect(first.yMax - first.yMin).toBeGreaterThan(40);
  }, 120_000);

  it('can be cancelled', async () => {
    const tools = resolveTools();
    const controller = new AbortController();
    const err = await renderMotionCanvasScene({
      scene: { ...scene, durationFrames: 300 },
      output,
      out: join(dir, 'cancel.mp4'),
      cacheDir,
      ffmpeg: tools.ffmpeg,
      signal: controller.signal,
      onProgress: (d) => {
        if (d === 10) controller.abort();
      },
    }).catch((e) => e);
    expect(err).toBeInstanceOf(PipelineError);
  }, 120_000);
});
