import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkExpectation, frameStats, probe, resolveTools } from '@renderweld/media-pipeline';
import { COMPONENT_TEMPLATES, builtinTheme, type OutputSettings, type RenderScene } from '@renderweld/project-schema';
import { HTML_COMPONENTS, htmlEngine, odometer, renderHtmlScene, type DigitColumn } from '../src/index';

/**
 * The motion component templates (#382) on the html engine: builders (no
 * browser) and real renders of every catalogue example (skipped without a
 * browser, like the other engine tests).
 */

const browser = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(browser && existsSync(browser));
const dir = mkdtempSync(join(tmpdir(), 'renderweld-components-'));
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
const theme = builtinTheme('midnight')!.tokens;
const ctx = { seconds: 4, width: 1080, height: 1920, speed: 1 };

const columns = (cells: Array<string | DigitColumn>) => cells.filter((c): c is DigitColumn => typeof c !== 'string');

describe('builders', () => {
  it('the html engine offers every component template', () => {
    const ids = htmlEngine().templates().map((t) => t.id);
    for (const id of Object.keys(COMPONENT_TEMPLATES)) expect(ids).toContain(id);
    expect(Object.keys(HTML_COMPONENTS).sort()).toEqual(Object.keys(COMPONENT_TEMPLATES).sort());
  });

  it('draw with theme variables only: no colour literal unless a prop overrides it', () => {
    for (const [id, t] of Object.entries(COMPONENT_TEMPLATES)) {
      for (const ex of t.examples) {
        const dom = HTML_COMPONENTS[id]!(ex, ctx);
        expect(dom.html + dom.css, id).not.toMatch(/(?<!&)#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
        expect(dom.css, id).toContain('var(--rf-accent)');
      }
    }
    const dom = HTML_COMPONENTS['quote-card']!({ quote: 'q', author: 'a', accent: '#123456', background: '#000000' }, ctx);
    expect(dom.html).toContain('--rf-accent:#123456;--rf-bg:#000000;background:var(--rf-bg)');
  });

  it('escape every text prop', () => {
    const bad = '<img src=x onerror=alert(1)>';
    const doms = [
      HTML_COMPONENTS['lower-third']!({ name: bad, title: bad }, ctx),
      HTML_COMPONENTS['numbered-steps']!({ title: bad, steps: [{ title: bad, body: bad }, { title: 'b' }] }, ctx),
      HTML_COMPONENTS['big-number']!({ value: 1, prefix: '<b>', suffix: '<i>', label: bad, context: bad }, ctx),
      HTML_COMPONENTS['quote-card']!({ quote: bad, author: bad, source: bad }, ctx),
    ];
    for (const d of doms) {
      expect(d.html).not.toMatch(/<img|<b>|<i>/);
      expect(d.html).toContain('&lt;');
    }
  });

  it('animate only with CSS animations: no script, no network URL, no GSAP', () => {
    for (const [id, t] of Object.entries(COMPONENT_TEMPLATES)) {
      const dom = HTML_COMPONENTS[id]!(t.examples[0], ctx);
      expect(dom.html + dom.css, id).not.toMatch(/<script|https?:|url\(|gsap/i);
      expect(dom.css, id).toMatch(/@keyframes/);
    }
  });

  it('numbered-steps: side by side on wide frames, two columns for 4-5 steps there, one column on tall frames', () => {
    const three = COMPONENT_TEMPLATES['numbered-steps'].examples[0];
    const five = { steps: Array.from({ length: 5 }, (_, i) => ({ title: `Step ${i + 1}` })) };
    const wide = { ...ctx, width: 1920, height: 1080 };
    expect(HTML_COMPONENTS['numbered-steps']!(three, wide).html).toContain('rfc-st-row');
    const two = HTML_COMPONENTS['numbered-steps']!(five, wide).html;
    expect(two).toContain('rfc-st-two');
    expect(two).toContain('<ol start="4">');
    // Lines join 1-2, 2-3 and 4-5: none from the bottom of the first column to the top of the second.
    expect(two.match(/class="rfc-rail"/g)).toHaveLength(3);
    expect(HTML_COMPONENTS['numbered-steps']!(three, ctx).html).toContain('rfc-st-stack');
    expect(HTML_COMPONENTS['numbered-steps']!(five, ctx).html.match(/class="rfc-rail"/g)).toHaveLength(4);
  });

  it('time entrances to the scene: a short scene and a slow theme still settle before the exit', () => {
    // The latest animation delay (seconds) in the markup and styles, ignoring the exit.
    const latest = (d: { html: string; css: string }) =>
      Math.max(...[...(d.html + d.css).matchAll(/(rfc-[a-z-]+) ([\d.]+)s \S+ ([\d.]+)s both/g)].filter((m) => m[1] !== 'rfc-exit').map((m) => Number(m[2]) + Number(m[3])));
    for (const [id, t] of Object.entries(COMPONENT_TEMPLATES)) {
      for (const seconds of [t.minSeconds, 6]) {
        for (const speed of [0.25, 1, 4]) {
          const d = HTML_COMPONENTS[id]!(t.examples[0], { ...ctx, seconds, speed });
          const exitAt = Number(/rfc-exit [\d.]+s \S+ ([\d.]+)s/.exec(d.css)![1]);
          expect(latest(d), `${id} ${seconds}s speed ${speed}`).toBeLessThanOrEqual(exitAt + 1e-6);
        }
      }
    }
  });
});

describe('odometer (big-number)', () => {
  it('one column per digit of the formatted value; grouping and decimal signs stay still', () => {
    const cells = odometer({ value: 48210, from: 0, decimals: 0 });
    expect(cells.filter((c) => typeof c === 'string')).toEqual([',']);
    const cols = columns(cells);
    expect(cols).toHaveLength(5);
    expect(cols.map((c) => c.cells.at(-1)).join('')).toBe('48210');
  });

  it('starts blank where the start value has no digit, and lands on the right digit after at most two turns', () => {
    const cols = columns(odometer({ value: 48210, from: 0, decimals: 0 }));
    expect(cols[0]!.cells[0]).toBe('');
    expect(cols[4]!.cells[0]).toBe('0');
    for (const c of cols) expect(c.cells.length).toBeLessThanOrEqual(2 * 10 + 10);
    // The ones column of 0 -> 48210 would pass 48210 digits; it makes two turns and lands on 0.
    expect(cols[4]!.cells).toHaveLength(21);
    // The ten-thousands column passes 1, 2, 3 on its way to 4.
    expect(cols[0]!.cells).toEqual(['', '1', '2', '3', '4']);
  });

  it('counts down as well as up, and keeps a column still when its digit does not change', () => {
    const cols = columns(odometer({ value: 120, from: 150, decimals: 0 }));
    expect(cols.map((c) => c.cells)).toEqual([['1'], ['5', '4', '3', '2'], ['0', '9', '8', '7', '6', '5', '4', '3', '2', '1', '0', '9', '8', '7', '6', '5', '4', '3', '2', '1', '0', '9', '8', '7', '6', '5', '4', '3', '2', '1', '0'].slice(0, 21)]);
  });

  it('uses the locale digits and grouping (de-DE, hi-IN, ar-EG)', () => {
    const final = (locale: string, value: number, decimals = 1) =>
      odometer({ value, from: 0, decimals, locale })
        .map((c) => (typeof c === 'string' ? c : c.cells.at(-1)))
        .join('');
    expect(final('de-DE', 1234567.5)).toBe('1.234.567,5');
    expect(final('hi-IN', 1234567.5)).toBe('12,34,567.5');
    expect(final('ar-EG', 1234567.5)).toBe('١٬٢٣٤٬٥٦٧٫٥');
    expect(final('en-US', -42, 0)).toBe('-42');
  });
});

describe('browser requirement', () => {
  it.runIf(process.env.RENDERWELD_REQUIRE_BROWSER === '1')('RENDERWELD_REQUIRE_BROWSER=1: a browser must be configured', () => {
    expect(hasBrowser).toBe(true);
  });
});

describe.skipIf(!hasBrowser)('every example renders (needs RENDERWELD_CHROMIUM_PATH)', () => {
  const tools = hasBrowser ? resolveTools() : (null as never);
  const output: OutputSettings = { width: 270, height: 480, fps: 30, format: 'mp4' };

  for (const [id, t] of Object.entries(COMPONENT_TEMPLATES)) {
    t.examples.forEach((example, n) => {
      it(`${id} example ${n + 1}: exact frames, visible from the first frame, moving, no text overflow`, async () => {
        const seconds = Math.max(3, t.minSeconds);
        const frames = seconds * 30;
        const scene: RenderScene = { id: `${id}-${n}`, engine: 'html', template: id, durationFrames: frames, props: example as Record<string, unknown> };
        const out = join(dir, `${scene.id}.mp4`);
        const res = await renderHtmlScene({ scene, output, theme, out, ffmpeg: tools.ffmpeg, textCheck: true });
        expect(res.frames).toBe(frames);
        expect(checkExpectation(await probe(tools.ffprobe, out), { width: 270, height: 480, fps: 30, frames, audio: false })).toEqual([]);
        // Something is on screen early (the first element enters at once), the scene settles, and it moves in between.
        const early = await frameStats(tools.ffmpeg, out, 6);
        const settled = await frameStats(tools.ffmpeg, out, Math.round(frames * 0.75));
        expect(early.yMax - early.yMin, 'early frame shows something').toBeGreaterThan(30);
        expect(settled.yMax - settled.yMin, 'settled frame shows something').toBeGreaterThan(60);
        expect(Math.abs(settled.yAvg - early.yAvg), 'the picture changes as it animates').toBeGreaterThan(0.2);
        // No text cut by the frame or a clipping box, or out of its box, for as long as the text check reports.
        const long = (res.text?.runs ?? []).filter((r) => r.endFrame - r.startFrame >= 30);
        expect(long, JSON.stringify(res.text?.runs)).toEqual([]);
      }, 120_000);
    });
  }
});
