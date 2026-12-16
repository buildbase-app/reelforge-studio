import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { checkExpectation, frameStats, probe, resolveTools } from '@renderweld/media-pipeline';
import { builtinIcons } from '@renderweld/core';
import { COMPONENT_TEMPLATES, builtinTheme, type OutputSettings, type RenderScene } from '@renderweld/project-schema';
import { chromium } from 'playwright-core';
import { HTML_COMPONENTS, buildDocument, htmlEngine, niceTicks, odometer, renderHtmlScene, type DigitColumn } from '../src/index';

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
        expect(dom.html + dom.css, id).toContain('var(--rf-accent)');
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
      HTML_COMPONENTS['bar-chart']!({ title: bad, source: bad, data: { columns: [bad, 'v'], rows: [[bad, 1]] }, format: { prefix: '<b>' } }, ctx),
      HTML_COMPONENTS['line-chart']!({ data: { columns: ['x', bad, 'b'], rows: [[bad, 1, 2], ['y', 2, 3]] } }, ctx),
      HTML_COMPONENTS['stat-grid']!({ data: { columns: ['s', 'v'], rows: [[bad, bad], ['b', 2]] }, format: { suffix: '<i>' } }, ctx),
      HTML_COMPONENTS.checklist!({ title: bad, items: [{ text: bad }, { text: bad, done: false }] }, ctx),
      HTML_COMPONENTS.timeline!({ title: bad, steps: [{ label: '<img src=x>', title: bad }, { label: 'b', title: 'b' }] }, ctx),
      HTML_COMPONENTS['section-divider']!({ number: '<b>', kicker: bad, title: bad }, ctx),
      HTML_COMPONENTS.countdown!({ from: 2, caption: bad, label: '<img src=x>' }, ctx),
      HTML_COMPONENTS['before-after']!({ title: bad, before: { label: '<img src=x>', text: bad }, after: { text: bad } }, ctx),
      HTML_COMPONENTS['cta-end-card']!({ headline: bad, action: bad }, ctx),
      HTML_COMPONENTS['icon-row']!({ title: bad, items: [{ icon: 'rocket', label: bad }, { icon: 'timer', label: 'b' }] }, ctx),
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

  it('ease with the theme motion tokens, falling back to their own curves (#946)', () => {
    for (const [id, t] of Object.entries(COMPONENT_TEMPLATES)) {
      const dom = HTML_COMPONENTS[id]!(t.examples[0], ctx);
      expect(dom.css, id).toContain('var(--rf-ease,cubic-bezier(.16,1,.3,1))');
      expect(dom.css, id).toContain('var(--rf-ease-exit,cubic-bezier(.4,0,1,1))');
      // Every curve in an animation goes through a token: no bare cubic-bezier outside var(--rf-ease...).
      const bare = dom.css.replace(/var\(--rf-ease(-exit)?,cubic-bezier\([^)]*\)\)/g, '').match(/cubic-bezier\(/g);
      expect(bare, id).toBeNull();
      expect(t.themeTokens, id).toEqual(expect.arrayContaining(['motion.ease', 'motion.exitEase']));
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

describe('checklist, timeline, section-divider', () => {
  const wide = { ...ctx, width: 1920, height: 1080 };
  const delays = (html: string, name: string) => [...html.matchAll(new RegExp(`${name} [\\d.]+s \\S+ ([\\d.]+)s both`, 'g'))].map((m) => Number(m[1]));

  it('checklist: done items tick in list order, an open item keeps an empty box and muted text', () => {
    const items = [{ text: 'a' }, { text: 'b', done: false }, { text: 'c' }, { text: 'd' }];
    const html = HTML_COMPONENTS.checklist!({ items }, ctx).html;
    expect(html.match(/<svg/g)).toHaveLength(3);
    expect(html.match(/class="rfc-cl-open"/g)).toHaveLength(1);
    const ticks = delays(html, 'rfc-tick');
    expect(ticks).toEqual([...ticks].sort((x, y) => x - y));
    expect(new Set(ticks).size).toBe(3);
    // Two columns only on wide frames with four or more items.
    expect(HTML_COMPONENTS.checklist!({ items }, wide).html).toContain('rfc-cl-two');
    expect(HTML_COMPONENTS.checklist!({ items }, ctx).html).not.toContain('rfc-cl-two');
    expect(HTML_COMPONENTS.checklist!({ items: items.slice(0, 3) }, wide).html).not.toContain('rfc-cl-two');
  });

  it('timeline: the accent line runs up to the current step, which gets the ring; across on wide frames, down on tall', () => {
    const steps = ['a', 'b', 'c', 'd', 'e'].map((x) => ({ label: x, title: x }));
    const html = HTML_COMPONENTS.timeline!({ steps, current: 3 }, ctx).html;
    expect(html.match(/rfc-tl-track/g)).toHaveLength(4);
    expect(html.match(/rfc-tl-fill/g)).toHaveLength(2);
    expect(html.match(/class="rfc-tl-ring"/g)).toHaveLength(1);
    expect(html.match(/class="rfc-tl-past"/g)).toHaveLength(2);
    expect(html.match(/class="rfc-tl-next"/g)).toHaveLength(2);
    expect(html).toContain('rfc-tl-down');
    expect(delays(html, 'rfc-draw-y')).toHaveLength(2);
    // Default: the last step is current, the line runs the whole way.
    const all = HTML_COMPONENTS.timeline!({ steps }, wide).html;
    expect(all).toContain('rfc-tl-across');
    expect(all.match(/rfc-tl-fill/g)).toHaveLength(4);
    expect(all).not.toContain('class="rfc-tl-next"');
  });

  it('section-divider: number beside the text on wide frames, above it on square and tall ones; the number is the accent', () => {
    const p = COMPONENT_TEMPLATES['section-divider'].examples[0];
    expect(HTML_COMPONENTS['section-divider']!(p, wide).html).toContain('rfc-sd-across');
    expect(HTML_COMPONENTS['section-divider']!(p, { ...ctx, width: 1080, height: 1080 }).html).toContain('rfc-sd-down');
    const dom = HTML_COMPONENTS['section-divider']!(p, ctx);
    expect(dom.html).toContain('>02<');
    expect(dom.css.match(/var\(--rf-accent\)/g)).toHaveLength(1);
  });
});

describe('countdown, before-after, cta-end-card', () => {
  const wide = { ...ctx, width: 1920, height: 1080 };

  it('countdown: one cell per value, each shown for one whole second of scene time from its second; the end value stays', () => {
    const html = HTML_COMPONENTS.countdown!({ from: 3, label: 'Go' }, ctx).html;
    const cells = [...html.matchAll(/class="rfc-cd-cell[^"]*" style="animation:rfc-cd-on ([\d.]+)s linear ([\d.]+)s( forwards)?[^"]*">([^<]+)</g)].map((m) => [m[4], m[1], m[2], Boolean(m[3])]);
    expect(cells).toEqual([['3', '1', '0', false], ['2', '1', '1', false], ['1', '1', '2', false], ['Go', '1', '3', true]]);
    // Real seconds whatever the theme speed: the clock does not scale with motionSpeed, only the entrances do.
    expect(HTML_COMPONENTS.countdown!({ from: 3, label: 'Go' }, { ...ctx, speed: 4 }).html).toBe(html);
    expect(HTML_COMPONENTS.countdown!({ from: 2 }, ctx).html).toContain('forwards">0<');
  });

  it('before-after: the before layer is clipped to the divider as it slides in, side by side on wide frames, stacked on tall', () => {
    const p = COMPONENT_TEMPLATES['before-after'].examples[0];
    const across = HTML_COMPONENTS['before-after']!(p, wide);
    expect(across.html).toContain('rfc-ba-across');
    const clip = /rfc-ba-before" style="animation:rfc-ba-clip-x ([\d.]+s \S+ [\d.]+s)/.exec(across.html)![1];
    const slide = /rfc-ba-slide" style="animation:rfc-ba-slide-x ([\d.]+s \S+ [\d.]+s)/.exec(across.html)![1];
    expect(clip).toBe(slide);
    expect(HTML_COMPONENTS['before-after']!(p, ctx).html).toContain('rfc-ba-clip-y');
    // A picture is drawn only when the renderer staged it.
    const withPic = { ...p, before: { ...p.before, media: { asset: 'pic' } } };
    expect(HTML_COMPONENTS['before-after']!(withPic, ctx).html).not.toContain('<img');
    const layer = () => ({ url: 'asset-url', fit: 'cover' as const, dim: 0.45, tag: 'img' as const });
    expect(HTML_COMPONENTS['before-after']!(withPic, { ...ctx, media: { layer } }).html).toMatch(/rfc-ba-before"[^>]*><div class="rf-media"><img class="rf-media-fg" src="asset-url"/);
  });

  it('cta-end-card: the mark is drawn when staged, at its size; the rule is the only accent', () => {
    const p = { headline: 'h', action: 'example.org', mark: { asset: 'brand', size: 20 } };
    expect(HTML_COMPONENTS['cta-end-card']!(p, ctx).html).not.toContain('<img');
    const dom = HTML_COMPONENTS['cta-end-card']!(p, { ...ctx, media: { image: (id) => (id === 'brand' ? 'mark-url' : undefined) } });
    expect(dom.html).toContain('<img class="rfc-cta-mark" src="mark-url" alt="" style="height:calc(var(--rf-unit)*20)">');
    expect(dom.css.match(/var\(--rf-accent\)/g)).toHaveLength(1);
  });
});

describe('icon-row', () => {
  const p = COMPONENT_TEMPLATES['icon-row'].examples[0];
  const mode = (n: number, width: number, height: number) => {
    const items = Array.from({ length: n }, (_, i) => ({ icon: 'rocket', label: `Item ${i}` }));
    const html = HTML_COMPONENTS['icon-row']!({ items }, { ...ctx, width, height }).html;
    return [/rfc-ir-list rfc-ir-(\w+)/.exec(html)![1], /--rfc-cols:(\d)/.exec(html)![1]].join(' ');
  };

  it('reflows by frame shape: one row on wide frames, a grid on square, a list with the icon beside its label on tall', () => {
    expect([2, 4, 5, 6].map((n) => mode(n, 1920, 1080))).toEqual(['grid 2', 'grid 4', 'grid 3', 'grid 3']);
    expect([2, 3, 4, 6].map((n) => mode(n, 1080, 1080))).toEqual(['grid 2', 'grid 3', 'grid 2', 'grid 2']);
    expect([2, 6].map((n) => mode(n, 1080, 1350))).toEqual(['grid 2', 'grid 2']);
    expect([2, 6].map((n) => mode(n, 1080, 1920))).toEqual(['stack 1', 'stack 1']);
  });

  it('draws each built-in icon inline in the text colour; the rule is the only accent; the title is optional', () => {
    const dom = HTML_COMPONENTS['icon-row']!(p, ctx);
    const icons = [...dom.html.matchAll(/<span class="rfc-ir-icon"[^>]*><span class="rf-icon" aria-hidden="true"><svg [^>]*>/g)];
    expect(icons).toHaveLength(p.items.length);
    expect(dom.html).not.toContain('xmlns');
    expect(dom.css).toContain('.rfc-ir-icon{display:block;color:var(--rf-text)');
    expect(dom.css).toContain('stroke:currentColor');
    expect((dom.html + dom.css).match(/var\(--rf-accent\)/g)).toHaveLength(1);
    expect(dom.html).toContain('<h2 class="rfc-ir-title"');
    expect(HTML_COMPONENTS['icon-row']!(COMPONENT_TEMPLATES['icon-row'].examples[1], ctx).html).not.toContain('rfc-ir-title');
    // Every example names icons that exist; an unknown name is refused before render, and throws here.
    for (const ex of COMPONENT_TEMPLATES['icon-row'].examples) for (const r of COMPONENT_TEMPLATES['icon-row'].icons!(ex)) expect(builtinIcons().has(r.name), r.name).toBe(true);
    expect(() => HTML_COMPONENTS['icon-row']!({ items: [{ icon: 'rokcet', label: 'a' }, { icon: 'rocket', label: 'b' }] }, ctx)).toThrow(/rokcet/);
  });

  it('items arrive in order after the rule, and all land before the scene exits', () => {
    const html = HTML_COMPONENTS['icon-row']!({ items: Array.from({ length: 6 }, () => ({ icon: 'rocket', label: 'a' })) }, { ...ctx, seconds: 3 }).html;
    const starts = [...html.matchAll(/rfc-ir-in ([\d.]+)s \S+ ([\d.]+)s/g)].map((m) => ({ length: Number(m[1]), delay: Number(m[2]) }));
    expect(starts).toHaveLength(6);
    for (let i = 1; i < 6; i++) expect(starts[i]!.delay).toBeGreaterThan(starts[i - 1]!.delay);
    expect(starts[5]!.length + starts[5]!.delay).toBeLessThan(3 * 0.8);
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

describe('charts on the shared data input (#437)', () => {
  const wide = { ...ctx, width: 1920, height: 1080 };
  const square = { ...ctx, width: 1080, height: 1080 };
  const data = { columns: ['Day', 'Loaves', 'Note'], rows: [['Mon', 130, 'x'], ['Tue', -65, null], ['Wed', null, 'y'], ['Thu', 65, 'z']] as Array<Array<string | number | null>> };

  it('bar-chart: bars scale from one zero baseline, negatives grow left, highlight keeps the accent, missing values print a dash', () => {
    const html = HTML_COMPONENTS['bar-chart']!({ data, highlight: 'Thu', format: { suffix: '%' } }, ctx).html;
    // Domain -65..130: zero at a third, Mon spans two thirds, Tue a third to the left of zero.
    expect(html).toContain('--rfc-z:33.333%');
    expect(html).toMatch(/rfc-bc-bar" style="left:33.333%;width:66.667%;background:color-mix/);
    expect(html).toMatch(/rfc-bc-bar rfc-bc-neg" style="left:0%;width:33.333%/);
    expect(html).toMatch(/left:33.333%;width:33.333%;background:var\(--rf-accent\)/);
    expect(html.match(/rfc-bc-bar/g)).toHaveLength(3);
    expect(html).toContain('>–<');
    expect(html).toContain('>-65%<');
  });

  it('line-chart: round ticks, a null breaks the line, a legend only for two or more series, the story labelled at its end', () => {
    expect(niceTicks(1200, 4050, 4)).toEqual([1000, 2000, 3000, 4000, 5000]);
    expect(niceTicks(-3, 7, 4)).toEqual([-5, -2.5, 0, 2.5, 5, 7.5]);
    expect(niceTicks(5, 5)).toEqual([2, 4, 6, 8]);
    const one = HTML_COMPONENTS['line-chart']!({ data: { columns: ['x', 'y'], rows: [['a', 1], ['b', null], ['c', 3], ['d', 4]] } }, ctx).html;
    expect(one.match(/<polyline/g)).toHaveLength(2);
    expect(one).not.toContain('rfc-lc-legend');
    expect(one.match(/rfc-lc-end/g)).toHaveLength(1);
    const two = HTML_COMPONENTS['line-chart']!(COMPONENT_TEMPLATES['line-chart'].examples[1], wide).html;
    expect(two).toContain('rfc-lc-legend');
    expect(two.match(/rfc-lc-dot/g)).toHaveLength(2);
    expect(two).toContain('>$61,200<');
    expect(two).toContain('>$70K<');
  });

  it('line-chart: x labels thin out to what fits and always include the last row', () => {
    const rows = Array.from({ length: 24 }, (_, i) => [`Week ${i + 1}`, i * i]);
    const x = (c: typeof ctx) => [...HTML_COMPONENTS['line-chart']!({ data: { columns: ['w', 'v'], rows } }, c).html.matchAll(/<span style="left:[\d.]+%;transform:[^"]+">([^<]+)</g)].map((m) => m[1]);
    const tall = x(ctx);
    expect(tall.length).toBeGreaterThanOrEqual(2);
    expect(tall.length).toBeLessThan(x(wide).length + 1);
    expect(tall.at(-1)).toBe('Week 24');
    expect(x(wide).length).toBeLessThanOrEqual(6);
  });

  it('stat-grid: reflows by frame shape, prints numbers with the format and text as written', () => {
    const stats = (n: number, v = 10.5) => ({ data: { columns: ['s', 'v'], rows: Array.from({ length: n }, (_, i) => [`S${i}`, i * v]) }, format: { decimals: 1, locale: 'de-DE' } });
    const cols = (p: object, c: typeof ctx) => Number(/--rfc-cols:(\d)/.exec(HTML_COMPONENTS['stat-grid']!(p, c).html)![1]);
    expect([cols(stats(4), wide), cols(stats(6), wide), cols(stats(3), ctx), cols(stats(4), ctx), cols(stats(3), square)]).toEqual([4, 3, 1, 2, 2]);
    // Long values take fewer, wider columns, but never more rows than the frame holds.
    expect([cols(stats(4, 1e7), wide), cols(stats(6, 1e7), wide), cols(stats(6, 1e7), ctx)]).toEqual([2, 3, 2]);
    expect(HTML_COMPONENTS['stat-grid']!(stats(3, 1000.5), ctx).html).toContain('>2.001,0<');
    const ex = HTML_COMPONENTS['stat-grid']!(COMPONENT_TEMPLATES['stat-grid'].examples[0], ctx).html;
    expect(ex).toContain('>18,240<');
    expect(ex).toContain('>€27<');
    expect(ex).toContain('>+12% vs last year<');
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

describe.skipIf(!hasBrowser)('theme motion tokens reach the component templates (#946)', () => {
  const tools = hasBrowser ? resolveTools() : (null as never);
  const output: OutputSettings = { width: 270, height: 480, fps: 30, format: 'mp4' };

  it('lower-third: motion.ease changes the entrance; once settled the pictures agree', async () => {
    const t = COMPONENT_TEMPLATES['lower-third']!;
    const scene: RenderScene = { id: 'tok', engine: 'html', template: 'lower-third', durationFrames: 90, props: t.examples[0] as Record<string, unknown> };
    const own = join(dir, 'tok-own.mp4');
    const late = join(dir, 'tok-late.mp4');
    await renderHtmlScene({ scene, output, theme, out: own, ffmpeg: tools.ffmpeg });
    // cubic-bezier(1,0,1,0) stays near the start until the very end of each animation.
    await renderHtmlScene({ scene, output, theme: { ...theme, motion: { ease: [1, 0, 1, 0] } }, out: late, ffmpeg: tools.ffmpeg });
    // Measured at 270 x 480: 0.6 s in, the own ease-out has the bar and name in (luma mean 30.0), the theme curve
    // barely (27.2); by 2 s both have settled (30.2 and 30.2).
    const a = await frameStats(tools.ffmpeg, own, 18);
    const b = await frameStats(tools.ffmpeg, late, 18);
    expect(a.yAvg - b.yAvg, 'the theme curve holds the entrance back').toBeGreaterThan(1.5);
    // Once both have settled the pictures agree.
    const a2 = await frameStats(tools.ffmpeg, own, 60);
    const b2 = await frameStats(tools.ffmpeg, late, 60);
    expect(Math.abs(a2.yAvg - b2.yAvg)).toBeLessThan(0.3);
  }, 120_000);
});

describe.skipIf(!hasBrowser)('golden-frame repeat check: two renders give the same frames (#382, #311, D-153)', () => {
  const tools = hasBrowser ? resolveTools() : (null as never);
  const output: OutputSettings = { width: 270, height: 480, fps: 30, format: 'mp4' };
  /** One md5 per decoded frame (FFmpeg framemd5), so a difference names the frame, not just the file. */
  const frameMd5 = async (file: string) =>
    (await promisify(execFile)(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-i', file, '-map', '0:v', '-f', 'framemd5', '-'], { maxBuffer: 16 << 20 })).stdout
      .split('\n')
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => l.split(',').at(-1)!.trim());

  for (const [id, t] of Object.entries(COMPONENT_TEMPLATES)) {
    it(`${id}: the first example renders to the same decoded frames twice, rendered at once`, async () => {
      const frames = Math.round(t.minSeconds * 30);
      const scene: RenderScene = { id: `repeat-${id}`, engine: 'html', template: id, durationFrames: frames, props: t.examples[0] as Record<string, unknown> };
      const files = [0, 1].map((i) => join(dir, `repeat-${id}-${i}.mp4`));
      await Promise.all(files.map((out) => renderHtmlScene({ scene, output, theme, out, ffmpeg: tools.ffmpeg })));
      const [a, b] = await Promise.all(files.map(frameMd5));
      expect(a, id).toHaveLength(frames);
      const differ = a!.flatMap((h, i) => (h === b![i] ? [] : [i]));
      expect(differ, `${id}: frames that differ between two renders`).toEqual([]);
    }, 180_000);
  }
});

describe.skipIf(!hasBrowser)('countdown: the number changes exactly on whole seconds of scene time (#382)', () => {
  it('seeked to just before and at each whole second, the page shows the value of that second', async () => {
    const output: OutputSettings = { width: 270, height: 480, fps: 30, format: 'mp4' };
    const dom = HTML_COMPONENTS.countdown!({ from: 3, label: 'Go' }, { ...ctx, seconds: 4.5, width: 270, height: 480 });
    const doc = buildDocument({ html: dom.html, css: dom.css, theme, output, durationSeconds: 4.5 });
    const b = await chromium.launch({ executablePath: browser!, headless: true });
    try {
      const page = await b.newPage({ viewport: { width: 270, height: 480 } });
      await page.setContent(doc, { waitUntil: 'load' });
      const shown = async (ms: number) =>
        page.evaluate((ms) => {
          for (const a of document.getAnimations()) {
            a.pause();
            a.currentTime = ms;
          }
          return [...document.querySelectorAll('.rfc-cd-cell')].filter((el) => getComputedStyle(el).visibility === 'visible').map((el) => el.textContent);
        }, ms);
      const at = [0, 999, 1000, 1999, 2000, 2999, 3000, 4400];
      const seen: Array<string | null>[] = [];
      for (const ms of at) seen.push(await shown(ms));
      expect(seen).toEqual([['3'], ['3'], ['2'], ['2'], ['1'], ['1'], ['Go'], ['Go']]);
    } finally {
      await b.close();
    }
  }, 60_000);
});
