import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { builtinTheme, type OutputSettings, type RenderScene } from '@renderweld/project-schema';
import { type ResolvedAsset } from '@renderweld/core';
import { TEST_FONTS } from '../../media-pipeline/test/media-fixtures';
import { renderHyperframesScene } from '../src/index';

/**
 * Missing glyphs (#303) in HyperFrames scenes: U+20BB7 (𠮷) is in no font of the test machine; the Noto Sans JP subset
 * of the test fixtures has it (packages/engine-html/test/glyphs.test.ts says more).
 */
const browser = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(browser && existsSync(browser));
const dir = mkdtempSync(join(tmpdir(), 'renderweld-hf-glyphs-'));
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
const output: OutputSettings = { width: 360, height: 640, fps: 30, format: 'mp4' };
const base = builtinTheme('default')!.tokens;
const jp = new Map<string, ResolvedAsset>([['jp', { id: 'jp', file: join(TEST_FONTS, 'noto-sans-jp-subset.woff2'), mediaType: 'font' }]]);

describe.skipIf(!hasBrowser)('GLYPH-HF missing glyphs in HyperFrames scenes (#303)', () => {
  let n = 0;
  const render = async (scene: RenderScene, fontFamily: string, assets = new Map<string, ResolvedAsset>()) => {
    const id = `${scene.id}-${++n}`;
    const res = await renderHyperframesScene({ scene, output, theme: { ...base, fontFamily }, out: join(dir, `${id}.mp4`), workDir: join(dir, `w-${id}`), cacheDir: join(dir, 'cache'), assets, textCheck: true });
    expect(res.text, 'the check ran').toBeDefined();
    return res.text!.glyphs!;
  };
  const title: RenderScene = { id: 'title', engine: 'hyperframes', template: 'hyperframes-title', durationFrames: 30, props: { headline: '𠮷野家 opens', subline: 'Tokyo' } };

  it('a template prop with a character no font has is reported with its prop path, for the whole scene', async () => {
    const g = await render(title, 'Inter, sans-serif');
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ codePoints: [0x20bb7], path: 'props.headline', startFrame: 0, endFrame: 30 });
  }, 180_000);

  it('the same scene with a project font that has it reports nothing; text that shows later in agent html is checked too', async () => {
    expect(await render(title, '"Noto Sans JP", Inter, sans-serif', jp)).toEqual([]);
    const late: RenderScene = {
      id: 'late',
      engine: 'hyperframes',
      durationFrames: 30,
      props: {},
      html: '<div class="clip" data-start="0" data-duration="1" style="position:absolute;inset:0;background:#000;color:#fff"><p id="later" style="opacity:0;font:30px Inter">\u{20000} soon</p></div>',
    };
    const g = await render(late, 'Inter, sans-serif');
    expect(g.map((x) => [x.element, x.codePoints, x.path])).toEqual([['p#later', [0x20000], 'html']]);
  }, 180_000);
});
