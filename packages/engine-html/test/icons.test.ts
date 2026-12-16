import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveTools, type Tools } from '@renderweld/media-pipeline';
import { builtinTheme, type OutputSettings, type RenderScene, type ThemeTokens } from '@renderweld/project-schema';
import { renderHtmlScene, sceneSource } from '../src/index';
import { inkRatio, readPicture } from '../../media-pipeline/test/media-fixtures';

/**
 * #441: a template takes a built-in icon by name. The html engine draws the
 * sanitised Lucide SVG inline, so its stroke is the theme's colour
 * (currentColor under the accent) and its width follows the heading weight.
 */

const browser = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(browser && existsSync(browser));
const dir = mkdtempSync(join(tmpdir(), 'renderweld-html-icons-'));
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
const output: OutputSettings = { width: 320, height: 320, fps: 30, format: 'mp4' };
const base = builtinTheme('default')!.tokens;
const theme = (headingWeight = 800): ThemeTokens => ({ ...base, headingWeight, colors: { ...base.colors, background: '#000000' } });
const GREEN = [32, 192, 64] as const;
const scene = (props: Record<string, unknown>): RenderScene => ({ id: 'icon', engine: 'html', template: 'html-title', durationFrames: 45, props: { headline: 'Ship it', accent: '#20c040', ...props } });

describe('html-title icon prop (#441): markup', () => {
  it('inlines the sanitised Lucide SVG, stroked with currentColor, inside an accent-coloured box', () => {
    const { html, css } = sceneSource(scene({ icon: 'rocket' }), 1.5);
    expect(html).toMatch(/<span class="rf-icon rf-t-icon" aria-hidden="true"><svg xmlns="http:\/\/www.w3.org\/2000\/svg"[^>]* stroke="currentColor"/);
    expect(html).toContain('<path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5">');
    expect(html).not.toMatch(/<!--|<\?xml/);
    expect(css).toContain('.rf-t-icon{width:calc(var(--rf-unit)*11);height:calc(var(--rf-unit)*11);color:var(--rf-accent)');
    expect(css).toContain('stroke-width:calc(var(--rf-heading-weight,800) / 400)');
  });

  it('an older Lucide name draws the same icon; without an icon the scene is unchanged', () => {
    expect(sceneSource(scene({ icon: 'alert-circle' }), 1.5).html).toBe(sceneSource(scene({ icon: 'circle-alert' }), 1.5).html);
    const plain = sceneSource(scene({}), 1.5);
    expect(plain.html).not.toContain('rf-icon');
    expect(plain.css).not.toContain('rf-icon');
  });
});

describe.skipIf(!hasBrowser)('html-title icon prop (#441): rendered', () => {
  let tools: Tools;
  beforeAll(() => {
    tools = resolveTools();
  });
  const ink = async (name: string, props: Record<string, unknown>, weight?: number) => {
    const out = join(dir, `${name}.mp4`);
    await renderHtmlScene({ scene: scene(props), output, theme: theme(weight), out, ffmpeg: tools.ffmpeg, tools, workDir: join(dir, `w-${name}`) });
    return inkRatio(await readPicture(tools.ffmpeg, out, 30, output), GREEN, undefined, 50);
  };

  it('draws the icon in the accent colour, and its stroke follows the theme heading weight', async () => {
    const none = await ink('none', {});
    const icon = await ink('square', { icon: 'square' });
    const light = await ink('light', { icon: 'square' }, 400);
    // The accent bar alone, then the bar plus a stroked square in the same green (a 35 px box, a 3 px stroke).
    expect(icon - none, `ink ${none} -> ${icon} (${light} at weight 400)`).toBeGreaterThan(0.0015);
    // Weight 400 halves the stroke width (1 instead of Lucide's 2): visibly less ink.
    expect(light - none).toBeLessThan((icon - none) * 0.75);
    expect(light - none).toBeGreaterThan(0.0004);
  }, 180_000);
});
