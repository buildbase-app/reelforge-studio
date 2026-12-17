import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ResolvedAsset } from '@renderweld/core';
import { framePsnr, resolveTools, type Tools } from '@renderweld/media-pipeline';
import { builtinTheme, frameLayout, layoutPanes, layoutSceneProps, motionAt, motionRect, resolveMotion, toLayoutSpec, type OutputSettings, type RenderScene } from '@renderweld/project-schema';
import { renderRemotionScene } from '../src/index';
import { QUAD, edgeAt, makeQuadImage, readPictures } from '../../media-pipeline/test/media-fixtures';

/**
 * #436: pan and zoom in the Remotion adapter (kinetic-title's background, remotion-layout's panes), measured on the
 * rendered pixels against the shared `motionRect(motionAt(t))`; a frame-range chunk shows the same frames as the
 * whole render. Skips without a browser, as the other Remotion render tests do.
 */

const hasBrowser = Boolean(process.env.RENDERWELD_CHROMIUM_PATH && existsSync(process.env.RENDERWELD_CHROMIUM_PATH));
const dir = mkdtempSync(join(tmpdir(), 'reelforge-remotion-motion-'));
const cacheDir = resolve(__dirname, '../../../.render-cache');
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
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

const render = (name: string, scene: RenderScene, frameRange?: [number, number]) =>
  renderRemotionScene({ scene, output, theme, out: join(dir, `${name}.mp4`), cacheDir, concurrency: 2, assets, tools, workDir: join(dir, `w-${name}`), ...(frameRange ? { frameRange } : {}) });

describe.skipIf(!hasBrowser)('MOTION-REM pan and zoom in the Remotion adapter (#436)', () => {
  it('kinetic-title background: every frame matches the shared transform; a chunk from frame 10 equals the whole render there', async () => {
    const scene: RenderScene = { id: 'kt', engine: 'remotion', template: 'kinetic-title', durationFrames: FRAMES, props: { headline: 'Hi', media: { asset: 'quad', fit: 'cover', dim: 0, motion: MOVE } } };
    const whole = await render('kt', scene);
    const pics = await readPictures(tools.ffmpeg, whole.out, output);
    const m = resolveMotion(MOVE, { defaultEnd: (FRAMES - 1) / 30 })!;
    const seen = new Set<number>();
    for (const k of [0, 5, 10, 15, 20, 25, FRAMES - 1]) {
      const r = motionRect({ x: 0, y: 0, width: 320, height: 320 }, 200, 100, 'cover', motionAt(m, k / 30));
      const want = r.x + r.width / 2;
      const at = edgeAt(pics[k]!, 30, QUAD.tl, QUAD.tr);
      if (want <= 0) expect(at!, `frame ${k}`).toBeLessThan(0.5);
      else if (want >= 320) expect(at, `frame ${k}`).toBeNull();
      else expect(Math.abs(at! - want), `frame ${k}: edge at ${at}, expected ${want.toFixed(2)}`).toBeLessThan(1.5);
      seen.add(Math.round((at ?? -1) * 10));
    }
    expect(seen.size).toBeGreaterThan(3);
    // Fan-out chunk: frames 10-19 rendered alone are the whole render's frames 10-19 (Remotion's own encodes, crf 18).
    const chunk = await render('kt-chunk', scene, [10, 19]);
    const part = await readPictures(tools.ffmpeg, chunk.out, output);
    for (const k of [0, 9]) expect(Math.abs(edgeAt(part[k]!, 30, QUAD.tl, QUAD.tr)! - edgeAt(pics[10 + k]!, 30, QUAD.tl, QUAD.tr)!), `chunk frame ${k}`).toBeLessThan(0.3);
    const same = await framePsnr(tools.ffmpeg, whole.out, chunk.out, 10);
    const shifted = await framePsnr(tools.ffmpeg, whole.out, chunk.out, 11);
    expect(same).toHaveLength(10);
    expect(Math.min(...same)).toBeGreaterThan(Math.min(...shifted) + 3);
    expect(Math.min(...same)).toBeGreaterThan(40);
  }, 300_000);

  it('remotion-layout: a pane moves in its own box (contain), with its object-position and transform baked per frame', async () => {
    const pane2 = { asset: 'quad', fit: 'contain', motion: { ...MOVE, from: { ...MOVE.from, focusX: 50 }, to: { ...MOVE.to, focusX: 50 } } };
    const props = { layout: { type: 'split', direction: 'horizontal' }, panes: [{ media: { asset: 'quad', fit: 'cover' } }, { media: pane2 }] };
    const res = await render('layout', { id: 'rl', engine: 'remotion', template: 'remotion-layout', durationFrames: FRAMES, props });
    const pics = await readPictures(tools.ffmpeg, res.out, output);
    const pane = layoutPanes(frameLayout(320, 320), toLayoutSpec(layoutSceneProps.parse(props).layout), 2).panes[1]!;
    const m = resolveMotion(pane2.motion, { defaultEnd: (FRAMES - 1) / 30 })!;
    for (const k of [0, 15, FRAMES - 1]) {
      const r = motionRect(pane, 200, 100, 'contain', motionAt(m, k / 30));
      const col = Math.round(r.x + r.width * 0.25);
      const top = edgeAt(pics[k]!, col, pics[k]!.at(col, pane.y + 1), QUAD.tl, 'y');
      expect(Math.abs(top! - r.y), `frame ${k}: top at ${top}, expected ${r.y.toFixed(2)}`).toBeLessThan(1.5);
    }
  }, 300_000);
});
