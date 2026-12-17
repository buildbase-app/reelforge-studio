import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ResolvedAsset } from '@renderweld/core';
import { resolveTools, type Tools } from '@renderweld/media-pipeline';
import { builtinTheme, fpsValue, layoutPanes, layoutSceneProps, frameLayout, motionAt, motionRect, resolveMotion, toLayoutSpec, type OutputSettings, type Rect } from '@renderweld/project-schema';
import { renderHtmlScene } from '../src/index';
import { QUAD, edgeAt, makeQuadImage, readPictures } from '../../media-pipeline/test/media-fixtures';

/**
 * #436: pan and zoom over media in the html engine, measured on the rendered pixels. The picture is the four-colour
 * QUAD (200x100): its vertical edge (red | green in the top half) is the picture's middle, so where it lands in a
 * frame says the move's focus and scale. Every frame is compared with `motionRect(motionAt(t))`, the shared function.
 */

const browser = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(browser && existsSync(browser));
const dir = mkdtempSync(join(tmpdir(), 'reelforge-html-motion-'));
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
const theme = { ...builtinTheme('default')!.tokens, colors: { ...builtinTheme('default')!.tokens.colors, background: '#000000' } };
let tools: Tools;
let assets: Map<string, ResolvedAsset>;

beforeAll(async () => {
  tools = resolveTools();
  assets = new Map([['quad', { id: 'quad', file: await makeQuadImage(tools.ffmpeg, join(dir, 'quad.png')), mediaType: 'image' as const }]]);
}, 60_000);

const FRAMES = 30;
// A push in and a pan across, eased: every frame differs from the one before.
const MOVE = { from: { focusX: 0, focusY: 50, scale: 1 }, to: { focusX: 100, focusY: 50, scale: 1.3 }, easing: 'ease-in-out' as const };

async function render(name: string, output: OutputSettings, scene: Record<string, unknown>) {
  const res = await renderHtmlScene({
    scene: { id: name, engine: 'html', durationFrames: FRAMES, ...scene } as never,
    output,
    theme,
    out: join(dir, `${name}.mp4`),
    workDir: join(dir, `w-${name}`),
    ffmpeg: tools.ffmpeg,
    tools,
    assets,
  });
  return readPictures(tools.ffmpeg, res.out, output);
}

/** Where the picture's middle (red | green) is in frame k, as the shared function puts it. */
const expectedEdge = (box: Rect, output: OutputSettings, k: number, fit: 'cover' | 'contain' = 'cover') => {
  const m = resolveMotion(MOVE, { defaultEnd: (FRAMES - 1) / fpsValue(output.fps) })!;
  const r = motionRect(box, 200, 100, fit, motionAt(m, k / fpsValue(output.fps)));
  return r.x + r.width / 2;
};

describe.skipIf(!hasBrowser)('MOTION-HTML pan and zoom in the html engine (#436)', () => {
  it('html-title at 9:16, 1:1 and 16:9: every frame matches the shared transform, first = from, last = to; the picture moves', async () => {
    for (const [w, h] of [[180, 320], [320, 320], [320, 180]] as const) {
      const output: OutputSettings = { width: w, height: h, fps: 30, format: 'mp4' };
      const pics = await render(`title-${w}x${h}`, output, { template: 'html-title', props: { headline: 'Hi', media: { asset: 'quad', dim: 0, motion: MOVE } } });
      const box = { x: 0, y: 0, width: w, height: h };
      // A row in the top quarter, clear of the headline; the top half of the picture is red | green.
      const row = Math.round(h * 0.1);
      const seen: number[] = [];
      for (const k of [0, 5, 10, 15, 20, 25, FRAMES - 1]) {
        const at = edgeAt(pics[k]!, row, QUAD.tl, QUAD.tr);
        const want = expectedEdge(box, output, k);
        // Off the frame: the row is one colour (all green left of it, all red right of it).
        if (want <= 0) expect(at!, `${w}x${h} frame ${k}`).toBeLessThan(0.5);
        else if (want >= w) expect(at, `${w}x${h} frame ${k}`).toBeNull();
        else expect(Math.abs(at! - want), `${w}x${h} frame ${k}: edge at ${at}, expected ${want.toFixed(2)}`).toBeLessThan(1.5);
        seen.push(at ?? -1);
      }
      // The first frame is `from` (focus 0, scale 1: the picture's left edge at the frame's left), the last `to`.
      const m = resolveMotion(MOVE, { defaultEnd: (FRAMES - 1) / 30 })!;
      expect(motionAt(m, 0)).toEqual(MOVE.from);
      expect(motionAt(m, (FRAMES - 1) / 30)).toEqual(MOVE.to);
      expect(new Set(seen).size, `${w}x${h}: the edge moves`).toBeGreaterThan(2);
    }
  }, 300_000);

  it('a layout pane moves in its own box (contain, centred), the other pane holds still; two renders give the same frames (#311)', async () => {
    const output: OutputSettings = { width: 320, height: 320, fps: 30, format: 'mp4' };
    const props = { layout: { type: 'split', direction: 'horizontal' }, panes: [{ media: { asset: 'quad', fit: 'cover' } }, { media: { asset: 'quad', fit: 'contain', motion: { ...MOVE, from: { ...MOVE.from, focusX: 50 }, to: { ...MOVE.to, focusX: 50 } } } }] };
    const [a, b] = await Promise.all([render('pane-a', output, { template: 'html-layout', props }), render('pane-b', output, { template: 'html-layout', props })]);
    const pane = layoutPanes(frameLayout(320, 320), toLayoutSpec(layoutSceneProps.parse(props).layout), 2).panes[1]!;
    const m = resolveMotion({ ...MOVE, from: { ...MOVE.from, focusX: 50 }, to: { ...MOVE.to, focusX: 50 } }, { defaultEnd: (FRAMES - 1) / 30 })!;
    for (const k of [0, 15, FRAMES - 1]) {
      const r = motionRect(pane, 200, 100, 'contain', motionAt(m, k / 30));
      // The top edge of the contained picture (pane colour above it, red below), on a column inside the red quadrant.
      const top = edgeAt(a[k]!, Math.round(r.x + r.width * 0.25), a[k]!.at(r.x + r.width * 0.25, pane.y + 1), QUAD.tl, 'y');
      if (r.y > pane.y + 1) expect(Math.abs(top! - r.y), `frame ${k}: top at ${top}, expected ${r.y.toFixed(2)}`).toBeLessThan(1.5);
      // The still pane's middle stays put.
      expect(edgeAt(a[k]!, 10, QUAD.tl, QUAD.tr)).toBeCloseTo(edgeAt(a[0]!, 10, QUAD.tl, QUAD.tr)!, 1);
    }
    expect(a.length).toBe(FRAMES);
    const md5 = (p: { rgb: Buffer }) => createHash('md5').update(p.rgb).digest('hex');
    expect(b.map(md5)).toEqual(a.map(md5));
  }, 300_000);

  it('device-frame keeps its presets on the shared form: zoom-in about the focus, linear until the exit', async () => {
    const output: OutputSettings = { width: 320, height: 320, fps: 30, format: 'mp4' };
    const pics = await render('device', output, { template: 'device-frame', durationFrames: 90, props: { device: 'laptop', screen: { asset: 'quad', motion: 'zoom-in', focus: { x: 25, y: 50 } } } });
    // (Scanned from the frame's middle, inside the red quadrant.) Zooming about a point left of the middle pushes the picture's middle (red | green) to the right, evenly (linear).
    const mid = (k: number) => edgeAt(pics[k]!, 110, QUAD.tl, QUAD.tr, 'x', 160)!;
    expect(mid(55) - mid(35)).toBeGreaterThan(1);
    expect(Math.abs(mid(75) - mid(55) - (mid(55) - mid(35)))).toBeLessThan(0.75);
  }, 300_000);
});
