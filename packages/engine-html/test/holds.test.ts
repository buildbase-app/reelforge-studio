import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { detectVideoIssues, resolveTools } from '@renderweld/media-pipeline';
import { COMPONENT_TEMPLATES, builtinTheme, type OutputSettings, type RenderScene } from '@renderweld/project-schema';
import { holdsFromAnimations, htmlEngine } from '../src/index';

/**
 * Holds by design (#972): the html engine reports where a built-in template is at rest, from its page's
 * animations, so the picture checks can tell its settled card from a stuck render.
 */
const browser = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(browser && existsSync(browser));
const dir = mkdtempSync(join(tmpdir(), 'renderweld-holds-'));
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

describe('holdsFromAnimations', () => {
  it('HOLD-01 the stretches no animation covers after the first movement, at least 0.25 s; endless animations leave none', () => {
    // Entrance 0-1.2 s (two overlapping animations), exit 5.5-6 s: the card holds from 1.2 s to 5.5 s.
    expect(holdsFromAnimations([[0, 800], [300, 1200], [5500, 6000]], 6)).toEqual([{ start: 1.2, end: 5.5 }]);
    // No exit (the scene holds its end): the hold runs to the end.
    expect(holdsFromAnimations([[0, 800], [300, 1200]], 6)).toEqual([{ start: 1.2, end: 6 }]);
    // A gap between staggered entrances counts when it is long enough; a beat under 0.25 s does not.
    expect(holdsFromAnimations([[0, 500], [2000, 2500], [2600, 3000]], 4)).toEqual([{ start: 0.5, end: 2 }, { start: 3, end: 4 }]);
    // A still before the first movement is not a hold; a negative delay starts at 0.
    expect(holdsFromAnimations([[1000, 1500]], 3)).toEqual([{ start: 1.5, end: 3 }]);
    expect(holdsFromAnimations([[-200, 400]], 1)).toEqual([{ start: 0.4, end: 1 }]);
    // An endless animation (end time sent as -1) or nothing animating: no hold.
    expect(holdsFromAnimations([[0, 500], [0, -1]], 4)).toEqual([]);
    expect(holdsFromAnimations([], 4)).toEqual([]);
  });
});

describe.skipIf(!hasBrowser)('the html engine reports holds (needs RENDERWELD_CHROMIUM_PATH)', () => {
  const output: OutputSettings = { width: 320, height: 568, fps: 30, format: 'mp4' };
  const theme = builtinTheme('midnight')!.tokens;
  const render = async (scene: RenderScene) =>
    htmlEngine().render(scene, {
      output,
      theme,
      out: join(dir, `${scene.id}.mp4`),
      workDir: join(dir, `work-${scene.id}`),
      cacheDir: join(dir, 'cache'),
      tools: resolveTools(),
      assets: new Map(),
      signal: new AbortController().signal,
      progress: () => undefined,
      log: () => undefined,
    });

  it('HOLD-02 a component template holds from the end of its entrance to its exit, or to its end with holdEnd; the freeze check finds the still there', async () => {
    const props = COMPONENT_TEMPLATES['cta-end-card'].examples[0];
    const leaving = await render({ id: 'cta', engine: 'html', template: 'cta-end-card', durationFrames: 150, props, assets: [] });
    const held = await render({ id: 'cta-held', engine: 'html', template: 'cta-end-card', durationFrames: 150, props, assets: [], holdEnd: true });
    expect(leaving.holds).toHaveLength(1);
    const [h] = leaving.holds!;
    expect(h!.start).toBeGreaterThan(0.5);
    expect(h!.start).toBeLessThan(2.5);
    expect(h!.end).toBeLessThan(5); // the exit
    expect(held.holds).toEqual([{ start: h!.start, end: 5 }]);
    // The picture really is still there, and its still starts after a fifth of the way to the hold (HOLD_ENTRANCE_SHARE).
    const tools = resolveTools();
    const { freezes } = await detectVideoIssues({ ffmpeg: tools.ffmpeg, input: held.file, durationSeconds: 5, freezeSeconds: 2, blackSeconds: 0 });
    expect(freezes).toHaveLength(1);
    expect(freezes[0]!.startSeconds).toBeGreaterThan(0.2 * h!.start);
    expect(freezes[0]!.startSeconds).toBeLessThanOrEqual(h!.start + 0.05);
    expect(freezes[0]!.endSeconds).toBe(5);
  }, 120_000);

  it('HOLD-03 agent-written html reports no hold, even when it holds still', async () => {
    const r = await render({ id: 'own', engine: 'html', durationFrames: 60, props: {}, assets: [], html: '<h1 class="t">Hello</h1>', css: '.t{color:#fff;animation:in .5s both}@keyframes in{from{opacity:0}}' });
    expect(r.holds).toBeUndefined();
  }, 120_000);
});
