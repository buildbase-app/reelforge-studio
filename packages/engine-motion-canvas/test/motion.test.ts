import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ResolvedAsset } from '@renderweld/core';
import { resolveTools, type Tools } from '@renderweld/media-pipeline';
import { builtinTheme, frameLayout, layoutPanes, layoutSceneProps, motionAt, motionRect, resolveMotion, toLayoutSpec, type OutputSettings, type RenderScene } from '@renderweld/project-schema';
import { renderMotionCanvasScene } from '../src/index';
import { QUAD, edgeAt, makeQuadImage, readPictures } from '../../media-pipeline/test/media-fixtures';

/**
 * #436: pan and zoom in Motion Canvas (animated-explainer's background, motion-canvas-layout's panes): the picture's
 * rectangle is the shared `motionRect(motionAt(t))` of each frame, measured on the rendered pixels.
 */

const browser = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(browser && existsSync(browser));
const dir = mkdtempSync(join(tmpdir(), 'reelforge-mc-motion-'));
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

const render = async (name: string, scene: RenderScene) => {
  const out = join(dir, `${name}.mp4`);
  await renderMotionCanvasScene({ scene, output, theme, out, cacheDir, ffmpeg: tools.ffmpeg, tools, assets, workDir: join(dir, `w-${name}`) });
  return readPictures(tools.ffmpeg, out, output);
};

describe.skipIf(!hasBrowser)('MOTION-MC pan and zoom in Motion Canvas (#436)', () => {
  it('animated-explainer background: every frame matches the shared transform, first = from, last = to', async () => {
    const pics = await render('ex', { id: 'ex', engine: 'motion-canvas', template: 'animated-explainer', durationFrames: FRAMES, props: { title: 'Hi', points: ['One'], media: { asset: 'quad', fit: 'cover', dim: 0, motion: MOVE } } });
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

  it('motion-canvas-layout: a pane moves in its own box (contain), the other holds still', async () => {
    const pane2 = { asset: 'quad', fit: 'contain', motion: { ...MOVE, from: { ...MOVE.from, focusX: 50 }, to: { ...MOVE.to, focusX: 50 } } };
    const props = layoutSceneProps.parse({ layout: { type: 'split', direction: 'horizontal' }, panes: [{ media: { asset: 'quad', fit: 'cover' } }, { media: pane2 }] });
    const pics = await render('layout', { id: 'ml', engine: 'motion-canvas', template: 'motion-canvas-layout', durationFrames: FRAMES, props });
    const pane = layoutPanes(frameLayout(320, 320), toLayoutSpec(props.layout), 2).panes[1]!;
    const m = resolveMotion(pane2.motion, { defaultEnd: (FRAMES - 1) / 30 })!;
    for (const k of [0, 15, FRAMES - 1]) {
      const r = motionRect(pane, 200, 100, 'contain', motionAt(m, k / 30));
      const col = Math.round(r.x + r.width * 0.25);
      const top = edgeAt(pics[k]!, col, pics[k]!.at(col, pane.y + 1), QUAD.tl, 'y');
      expect(Math.abs(top! - r.y), `frame ${k}: top at ${top}, expected ${r.y.toFixed(2)}`).toBeLessThan(1.5);
      expect(edgeAt(pics[k]!, 10, QUAD.tl, QUAD.tr)).toBeCloseTo(edgeAt(pics[0]!, 10, QUAD.tl, QUAD.tr)!, 1);
    }
  }, 300_000);
});
