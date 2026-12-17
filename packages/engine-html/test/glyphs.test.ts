import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ResolvedAsset } from '@renderweld/core';
import { resolveTools } from '@renderweld/media-pipeline';
import { builtinTheme, type OutputSettings, type RenderScene } from '@renderweld/project-schema';
import { renderHtmlScene } from '../src/index';
import { TEST_FONTS } from '../../media-pipeline/test/media-fixtures';

/**
 * Missing glyphs (#303): characters no font in the element's font chain (nor any installed font) can draw are found
 * while the scene renders. U+20BB7 (𠮷, the first character of the Japanese name 𠮷野家) is in CJK Extension B, which
 * none of the test machine's fonts covers (fc-list ':charset=20bb7' is empty); the Noto Sans JP subset in the test
 * fixtures has it.
 */

const browser = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(browser && existsSync(browser));
const dir = mkdtempSync(join(tmpdir(), 'renderweld-glyphs-'));
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
const output: OutputSettings = { width: 360, height: 360, fps: 30, format: 'mp4' };
const theme = builtinTheme('default')!.tokens;
const jp = new Map<string, ResolvedAsset>([['jp', { id: 'jp', file: join(TEST_FONTS, 'noto-sans-jp-subset.woff2'), mediaType: 'font' }]]);

describe.skipIf(!hasBrowser)('GLYPH-HTML missing glyphs in the html engine (#303)', () => {
  const tools = hasBrowser ? resolveTools() : (null as never);
  let n = 0;
  const render = async (scene: Omit<RenderScene, 'id' | 'engine' | 'durationFrames'>, fontFamily: string, assets = new Map<string, ResolvedAsset>(), frames = 30) => {
    const s = { id: `g${++n}`, engine: 'html', durationFrames: frames, ...scene } as RenderScene;
    const res = await renderHtmlScene({ scene: s, output, theme: { ...theme, fontFamily }, out: join(dir, `${s.id}.mp4`), ffmpeg: tools.ffmpeg, tools, assets, workDir: join(dir, `w${n}`), textCheck: true });
    return res.text!.glyphs!;
  };

  it('a character no font has is reported with its element, font list, code point and prop path', async () => {
    const g = await render({ template: 'html-title', props: { headline: '𠮷野家 opens', kicker: 'Tokyo' } }, 'Inter, sans-serif');
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ element: 'span', codePoints: [0x20bb7], path: 'props.headline', startFrame: 0 });
    expect(g[0]!.fonts).toMatch(/Inter/);
    expect(g[0]!.text).toContain('𠮷野家');
  }, 120_000);

  it('the same text in a font that has the character reports nothing; Latin, kana and kanji the system draws are never missing', async () => {
    const g = await render({ template: 'html-title', props: { headline: '𠮷野家 opens', kicker: 'Tokyo', subline: 'の日本語 한국어 שלום مرحبا' } }, '"Noto Sans JP", Inter, sans-serif', jp);
    expect(g).toEqual([]);
  }, 120_000);

  it('agent html: only text on screen counts, each element is reported once with every missing character, after uppercase', async () => {
    const html =
      '<p id="a" style="font:24px Inter;margin:20px">\u{20BB7} and \u{20000}</p>' +
      '<p style="font:24px Inter;margin:20px;opacity:0">\u{2A6D6} hidden</p>' +
      '<p style="font:24px Inter;position:absolute;left:-900px">\u{2A6D5} off the frame</p>' +
      '<p class="late x y" style="font:24px Inter;margin:20px;opacity:0;animation:in 0.1s 0.5s forwards">\u{2B740} later</p>' +
      '<p style="font:24px Inter;margin:20px">\u200d\u0301\ufe0f plain \t text</p>' +
      '<style>@keyframes in{to{opacity:1}}</style>';
    const g = await render({ html, props: {} }, 'Inter, sans-serif');
    expect(g.map((x) => [x.element, x.codePoints, x.path])).toEqual([
      ['p#a', [0x20000, 0x20bb7], 'html'],
      ['p.late.x', [0x2b740], 'html'],
    ]);
    const late = g[1]!;
    expect(late.startFrame).toBeGreaterThanOrEqual(14);
    expect(late.endFrame).toBe(30);
  }, 120_000);

  it('without textCheck nothing is sampled', async () => {
    const s = { id: 'off', engine: 'html', durationFrames: 6, props: {}, html: '<p>\u{20BB7}</p>' } as RenderScene;
    const res = await renderHtmlScene({ scene: s, output, theme, out: join(dir, 'off.mp4'), ffmpeg: tools.ffmpeg });
    expect(res.text).toBeUndefined();
  }, 60_000);
});
