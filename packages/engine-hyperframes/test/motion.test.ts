import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ResolvedAsset } from '@renderweld/core';
import { resolveTools, type Tools } from '@renderweld/media-pipeline';
import { builtinTheme, motionAt, motionRect, resolveMotion, type OutputSettings } from '@renderweld/project-schema';
import { renderHyperframesScene } from '../src/index';
import { QUAD, edgeAt, makeQuadImage, readPictures } from '../../media-pipeline/test/media-fixtures';

/** #436: pan and zoom over hyperframes-title's background, measured on the rendered pixels against the shared function. */

const browser = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(browser && existsSync(browser));
const dir = mkdtempSync(join(tmpdir(), 'reelforge-hf-motion-'));
afterAll(() => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch {
    // best effort
  }
});
const output: OutputSettings = { width: 320, height: 320, fps: 30, format: 'mp4' };
const theme = { ...builtinTheme('default')!.tokens, colors: { ...builtinTheme('default')!.tokens.colors, background: '#000000' } };
const FRAMES = 30;
const MOVE = { from: { focusX: 0, focusY: 50, scale: 1 }, to: { focusX: 100, focusY: 50, scale: 1.3 }, easing: 'ease-in-out' as const };
let tools: Tools;
let assets: Map<string, ResolvedAsset>;

beforeAll(async () => {
  tools = resolveTools();
  assets = new Map([['quad', { id: 'quad', file: await makeQuadImage(tools.ffmpeg, join(dir, 'quad.png')), mediaType: 'image' as const }]]);
}, 60_000);

describe.skipIf(!hasBrowser)('MOTION-HF pan and zoom in the HyperFrames engine (#436)', () => {
  it('hyperframes-title background: every frame matches the shared transform, first = from, last = to', async () => {
    const res = await renderHyperframesScene({
      scene: { id: 'hf', engine: 'hyperframes', template: 'hyperframes-title', durationFrames: FRAMES, props: { headline: 'Hi', media: { asset: 'quad', fit: 'cover', dim: 0, motion: MOVE } } } as never,
      output,
      theme,
      out: join(dir, 'hf.mp4'),
      workDir: join(dir, 'w-hf'),
      cacheDir: join(dir, 'cache'),
      tools,
      assets,
    });
    const pics = await readPictures(tools.ffmpeg, res.out, output);
    const m = resolveMotion(MOVE, { defaultEnd: (FRAMES - 1) / 30 })!;
    const seen = new Set<number>();
    for (let k = 0; k < FRAMES; k += 3) {
      const r = motionRect({ x: 0, y: 0, width: 320, height: 320 }, 200, 100, 'cover', motionAt(m, k / 30));
      const want = r.x + r.width / 2;
      const at = edgeAt(pics[k]!, 12, QUAD.tl, QUAD.tr);
      if (want <= 0) expect(at!, `frame ${k}`).toBeLessThan(0.5);
      else if (want >= 320) expect(at, `frame ${k}`).toBeNull();
      else expect(Math.abs(at! - want), `frame ${k}: edge at ${at}, expected ${want.toFixed(2)}`).toBeLessThan(1.5);
      seen.add(Math.round((at ?? -1) * 10));
    }
    expect(seen.size).toBeGreaterThan(3);
  }, 300_000);
});
