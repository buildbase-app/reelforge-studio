import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveTools, type Tools } from '@renderweld/media-pipeline';
import { builtinTheme, type OutputSettings, type RenderScene, type ThemeTokens } from '@renderweld/project-schema';
import { buildComposition, renderHyperframesScene } from '../src/index';
import { inkRatio, readPicture } from '../../media-pipeline/test/media-fixtures';

/**
 * #441: hyperframes-title takes a built-in icon by name, drawn inline like the
 * html engine draws it: the sanitised Lucide SVG, stroked with currentColor in
 * the accent, its stroke width following the theme heading weight.
 */

const browser = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(browser && existsSync(browser));
const dir = mkdtempSync(join(tmpdir(), 'renderweld-hf-icons-'));
afterAll(() => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch {
    // best effort
  }
});
const output: OutputSettings = { width: 320, height: 320, fps: 30, format: 'mp4' };
const base = builtinTheme('default')!.tokens;
const theme = (headingWeight = 800): ThemeTokens => ({ ...base, headingWeight, colors: { ...base.colors, background: '#000000' } });
const GREEN = [32, 192, 64] as const;
const scene = (props: Record<string, unknown>): RenderScene => ({ id: 'icon', engine: 'hyperframes', template: 'hyperframes-title', durationFrames: 45, props: { headline: 'Ship it', accent: '#20c040', ...props } });

describe('hyperframes-title icon prop (#441): markup', () => {
  it('inlines the sanitised Lucide SVG above the headline; without an icon the composition is unchanged', () => {
    const doc = buildComposition(scene({ icon: 'rocket' }), output, theme());
    expect(doc).toMatch(/<span id="hf-icon" class="rf-icon" aria-hidden="true"><svg xmlns="http:\/\/www.w3.org\/2000\/svg"[^>]* stroke="currentColor"/);
    expect(doc).toContain('stroke-width:calc(var(--rf-heading-weight,800) / 400)');
    expect(doc).toMatch(/#hf-icon\{[^}]*color:var\(--rf-accent\)/);
    expect(doc.indexOf('id="hf-icon"')).toBeLessThan(doc.indexOf('id="hf-head"'));
    expect(buildComposition(scene({}), output, theme())).not.toContain('rf-icon');
  });
});

describe.skipIf(!hasBrowser)('hyperframes-title icon prop (#441): rendered', () => {
  let tools: Tools;
  beforeAll(() => {
    tools = resolveTools();
  });
  const ink = async (name: string, props: Record<string, unknown>, weight?: number) => {
    const out = join(dir, `${name}.mp4`);
    await renderHyperframesScene({ scene: scene(props), output, theme: theme(weight), out, workDir: join(dir, `w-${name}`), cacheDir: join(dir, 'cache'), tools, assets: new Map() });
    return inkRatio(await readPicture(tools.ffmpeg, out, 30, output), GREEN, undefined, 50);
  };

  it('draws the icon in the accent colour, and its stroke follows the theme heading weight', async () => {
    const none = await ink('none', {});
    const icon = await ink('square', { icon: 'square' });
    const light = await ink('light', { icon: 'square' }, 400);
    expect(icon - none, `ink ${none} -> ${icon} (${light} at weight 400)`).toBeGreaterThan(0.0015);
    expect(light - none).toBeLessThan((icon - none) * 0.75);
    expect(light - none).toBeGreaterThan(0.0004);
  }, 300_000);
});
