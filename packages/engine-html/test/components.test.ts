import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { checkExpectation, frameStats, probe, resolveTools } from '@renderweld/media-pipeline';
import { builtinIcons } from '@renderweld/core';
import { COMPONENT_TEMPLATES, FIT_TEXT_SCRIPT, TEMPLATES, blendHex, builtinTheme, dataTable, dataTableFromCsv, chatProps, frameLayout, parseProject, pieChartProps, type OutputSettings, type RenderScene } from '@renderweld/project-schema';
import { chromium } from 'playwright-core';
import { HTML_COMPONENTS, buildDocument, chatTimes, deviceShape, htmlEngine, niceTicks, odometer, pieSlices, readSeconds, renderHtmlScene, sceneSource, type DigitColumn } from '../src/index';
import { EXAMPLE_CSV, EXAMPLE_IMAGES, writeExampleImages } from '../../media-pipeline/test/media-fixtures';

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
/** The images the picture templates' examples name (`screenshot`, `logo`), as project assets. */
const exampleAssets = writeExampleImages(join(dir, 'example-images'));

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
      HTML_COMPONENTS['feature-card']!({ kicker: bad, title: bad, points: [bad] }, ctx),
      HTML_COMPONENTS.callout!({ title: bad, screenshot: { asset: 'pic' }, callouts: [{ x: 1, y: 1, label: bad }] }, ctx),
      HTML_COMPONENTS['logo-reveal']!({ mark: { asset: 'pic' }, tagline: bad }, ctx),
      HTML_COMPONENTS['title-over-media']!({ headline: bad, subline: bad, media: { asset: 'pic' } }, ctx),
      HTML_COMPONENTS.ticker!({ label: '<img src=x>', items: [bad, bad] }, ctx),
      HTML_COMPONENTS.outro!({ name: bad, handle: bad, link: bad }, ctx),
      HTML_COMPONENTS['pie-chart']!({ title: bad, source: bad, data: { columns: [bad, 'v'], rows: [[bad, 1], ['b', 2]] }, show: 'both', format: { prefix: '<b>' } }, ctx),
      HTML_COMPONENTS.table!({ title: bad, source: bad, data: { columns: ['k', 'v'], rows: [['<img src=x>', 1], ['<i>', 2]] }, formats: { v: { suffix: '<b>' } } }, ctx),
      HTML_COMPONENTS.compare!({ title: bad, left: bad, right: '<img src=x>', rows: [{ left: bad, right: bad }] }, ctx),
      HTML_COMPONENTS['device-frame']!({ device: 'browser', screen: { asset: 'pic' }, title: bad, caption: bad, address: '<img src=x>' }, ctx),
      HTML_COMPONENTS.chat!({ messages: [{ side: 'left', text: bad }, { side: 'right', text: '<img src=x>' }], names: { left: '<i>', right: '<b>' } }, ctx),
      HTML_COMPONENTS.poll!({ question: bad, options: [{ label: '<img src=x>', votes: 1 }, { label: bad, votes: 2 }], note: bad }, ctx),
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

  it('hold the end (#382): the last scene, or one a transition follows, keeps its content instead of leaving; the entrances do not change', () => {
    for (const [id, t] of Object.entries(COMPONENT_TEMPLATES)) {
      const leaves = HTML_COMPONENTS[id]!(t.examples[0], ctx);
      const holds = HTML_COMPONENTS[id]!(t.examples[0], { ...ctx, holdEnd: true });
      expect(leaves.css, id).toContain('rfc-exit ');
      expect(holds.css, id).not.toMatch(/animation:rfc-exit /);
      expect(holds.html, id).toBe(leaves.html);
      expect(holds.css.replace(/;animation:rfc-exit [^}]*/, ''), id).toBe(leaves.css.replace(/;animation:rfc-exit [^}]*/, ''));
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

describe('feature-card, callout, logo-reveal', () => {
  const wide = { ...ctx, width: 1920, height: 1080 };
  const staged = (sizes: Record<string, [number, number]>) => ({
    image: (id: string) => (sizes[id] ? `${id}-url` : undefined),
    size: (id: string) => (sizes[id] ? { width: sizes[id]![0], height: sizes[id]![1] } : undefined),
  });
  const accents = (d: { html: string; css: string }) => (d.html + d.css).match(/var\(--rf-accent\)/g)?.length ?? 0;

  it('feature-card: the picture only when staged, beside the text on wide frames and above it on tall ones; points in order; the rule is the only accent', () => {
    const p = { title: 't', points: ['a', 'b', 'c'], image: { asset: 'pic', fit: 'contain', focus: { x: 20, y: 80 } } };
    expect(HTML_COMPONENTS['feature-card']!(p, ctx).html).toContain('rfc-fc-solo');
    expect(HTML_COMPONENTS['feature-card']!(p, ctx).html).not.toContain('<img');
    const media = staged({ pic: [800, 600] });
    expect(HTML_COMPONENTS['feature-card']!(p, { ...wide, media }).html).toContain('rfc-fc-across');
    const down = HTML_COMPONENTS['feature-card']!(p, { ...ctx, media });
    expect(down.html).toContain('rfc-fc-down');
    expect(down.html).toMatch(/<img src="pic-url" alt="" style="object-fit:contain;object-position:20% 80%;/);
    const points = [...down.html.matchAll(/<li style="animation:rfc-rise [\d.]+s \S+ ([\d.]+)s both">/g)].map((m) => Number(m[1]));
    expect(points).toHaveLength(3);
    expect(points).toEqual([...points].sort((x, y) => x - y));
    expect(accents(down)).toBe(1);
  });

  it('callout: the box takes the aspect of the picture, rings sit at the points, numbers lean towards the middle, labels only in the list', () => {
    const p = { screenshot: { asset: 'shot' }, callouts: [{ x: 9, y: 30, label: 'Sidebar' }, { x: 82, y: 80, label: 'Save' }] };
    const d = HTML_COMPONENTS.callout!(p, { ...wide, media: staged({ shot: [1200, 2400] }) });
    expect(d.html).toContain('--rfc-ar:0.5"');
    expect(d.html).toContain('<img src="shot-url" alt="">');
    expect(d.html).toContain('rfc-co-across');
    expect(d.html).toMatch(/rfc-co-mark" style="left:9%;top:30%"><span class="rfc-co-ring"[^>]*><\/span><span class="rfc-co-num" style="left:100%;top:100%;/);
    expect(d.html).toMatch(/rfc-co-mark" style="left:82%;top:80%"><span class="rfc-co-ring"[^>]*><\/span><span class="rfc-co-num" style="right:100%;bottom:100%;/);
    // The picture holds rings and numbers only; the labels are list items after it.
    const shot = d.html.slice(d.html.indexOf('rfc-co-shot'), d.html.indexOf('rfc-co-key'));
    expect(shot).not.toMatch(/Sidebar|Save/);
    expect(d.html.slice(d.html.indexOf('rfc-co-key'))).toMatch(/Sidebar[\s\S]*Save/);
    // Without the staged picture: a 16:10 box and no image; stacked on tall frames.
    const bare = HTML_COMPONENTS.callout!(p, ctx).html;
    expect(bare).toContain('--rfc-ar:1.6"');
    expect(bare).not.toContain('<img');
    expect(bare).toContain('rfc-co-down');
    // Ring i and list item i arrive together, in order.
    const rings = [...d.html.matchAll(/rfc-co-ring [\d.]+s \S+ ([\d.]+)s both/g)].map((m) => Number(m[1]));
    expect(rings[1]).toBeGreaterThan(rings[0]!);
  });

  it('the renderer passes a staged picture URL and pixel size to the builder (callout, logo-reveal)', () => {
    const item = (id: string, width: number, height: number) => [id, { key: id, id, mediaType: 'image', contentType: 'image/png', name: `${id}.png`, file: '', width, height }] as const;
    const staged = { items: new Map([item('shot', 1200, 600), item('mark', 300, 100)]) } as unknown as Parameters<typeof sceneSource>[2];
    const opts = { output: { width: 1920, height: 1080, fps: 30, format: 'mp4' } as OutputSettings, speed: 1 };
    const co = sceneSource({ id: 'c', engine: 'html', template: 'callout', durationFrames: 120, props: { screenshot: { asset: 'shot' }, callouts: [{ x: 50, y: 50, label: 'a' }] } }, 4, staged, 'base/', opts);
    expect(co.html).toContain('--rfc-ar:2"');
    expect(co.html).toContain('<img src="base/shot.png" alt="">');
    const lr = sceneSource({ id: 'l', engine: 'html', template: 'logo-reveal', durationFrames: 120, props: { mark: { asset: 'mark', size: 20 } } }, 4, staged, 'base/', opts);
    expect(lr.html).toContain('aspect-ratio:3;width:min(100%,648px)');
  });

  it('logo-reveal: the box keeps the aspect of the logo, narrows to the safe area, and moves only by mask and scale', () => {
    const wideLogo = HTML_COMPONENTS['logo-reveal']!({ mark: { asset: 'logo', size: 30 } }, { ...wide, media: staged({ logo: [400, 100] }) });
    expect(wideLogo.html).toContain('aspect-ratio:4;width:min(100%,1296px)');
    const big = HTML_COMPONENTS['logo-reveal']!({ mark: { asset: 'logo', size: 60 }, tagline: 't' }, { ...wide, media: staged({ logo: [100, 100] }) });
    expect(big.html).toContain('aspect-ratio:1;width:min(100%,648px)');
    expect(wideLogo.css).not.toMatch(/rotate|blur|shadow|infinite/);
    expect(accents(wideLogo)).toBe(1);
    expect(HTML_COMPONENTS['logo-reveal']!({ mark: { asset: 'logo' } }, ctx).html).not.toContain('<img');
  });
});

describe('title-over-media, ticker, outro', () => {
  const wide = { ...ctx, width: 1920, height: 1080 };
  const square = { ...ctx, width: 1080, height: 1080 };
  const accents = (d: { html: string; css: string }) => (d.html + d.css).match(/var\(--rf-accent\)/g)?.length ?? 0;

  it('title-over-media: the scrim spans the frame from below its bottom to just above the fitted text, which is at most 60 % of the safe area', () => {
    const d = HTML_COMPONENTS['title-over-media']!({ headline: 'A title', subline: 'A line', media: { asset: 'pic' }, scrim: 0.8 }, wide);
    const l = frameLayout(1920, 1080);
    const tone = 'color-mix(in srgb,var(--rf-bg) 80%,transparent)';
    // The wrapper spans the safe area's width at its bottom: the scrim reaches out to the frame's edges and 3 units under it.
    expect(d.css).toContain(`.rfc-tm-wrap::before{content:'';position:absolute;z-index:-1;left:-${l.box.x}px;right:-${1920 - l.box.x - l.box.width}px;top:calc(var(--rf-unit)*-20);bottom:calc(-${1080 - l.box.y - l.box.height}px - var(--rf-unit)*3);`);
    expect(d.css).toContain(`background:linear-gradient(to bottom,transparent 0,${tone} calc(var(--rf-unit)*14),${tone} 100%)`);
    expect(d.css).toContain(`.rfc-tm{max-height:${Math.round(l.box.height * 0.6 * 100) / 100}px`);
    // The fitted box holds only the text; the scrim is on its wrapper. The rule is the only accent.
    expect(d.html).toMatch(/^<div class="rfc rfc-tm-host"[^>]*><div class="rfc-body"><div class="rfc-tm-wrap"><div class="rfc-tm" data-rf-fit/);
    expect(accents(d)).toBe(1);
    expect(HTML_COMPONENTS['title-over-media']!({ headline: 'A title', media: { asset: 'pic' } }, ctx).html).not.toContain('rfc-tm-sub');
  });

  it('ticker: a clock over the whole scene (not scaled by the theme speed), speed x seconds in frame units, enough copies to cover the band and the distance', () => {
    const p = { label: 'Today', items: ['One', 'Two', 'Three'], speed: 216 };
    const run = (c: typeof ctx) => /animation:rfc-tk-run ([\d.]+)s linear 0s 1 both">/.exec(HTML_COMPONENTS.ticker!(p, c).html);
    const d = HTML_COMPONENTS.ticker!(p, { ...wide, seconds: 5 });
    expect(run({ ...wide, seconds: 5 })?.[1]).toBe('5');
    // 216 px/s at a 1080 px shorter side is 20 units a second: 100 units in 5 s.
    expect(d.css).toContain('translateX(calc(var(--rf-unit)*-100))');
    // The theme speed changes the entrances only, never the line.
    const line = (c: typeof ctx) => HTML_COMPONENTS.ticker!(p, c).html.match(/<div class="rfc-tk-line"[\s\S]*?<\/div>/)![0];
    expect(line({ ...wide, seconds: 5, speed: 4 })).toBe(line({ ...wide, seconds: 5 }));
    expect(HTML_COMPONENTS.ticker!(p, { ...wide, seconds: 5, speed: 4 }).css).toContain('translateX(calc(var(--rf-unit)*-100))');
    // The copies, at the narrowest character, cover the band width plus the distance.
    const l = frameLayout(1920, 1080);
    const copies = (d.html.match(/rfc-tk-item/g)?.length ?? 0) / 3;
    const copyPx = ['One', 'Two', 'Three'].reduce((s, t) => s + (t.length * 0.15 + 2.2) * 4.4 * l.unit, 0);
    expect(copies * copyPx).toBeGreaterThanOrEqual(l.box.width + 100 * l.unit);
    expect(d.html).toContain('data-layout-allow-overflow');
    // The band grows with the frame shape, and sits where `position` says.
    expect(d.html).toContain('rfc-tk-wide');
    expect(HTML_COMPONENTS.ticker!(p, square).html).toContain('rfc-tk-square');
    expect(HTML_COMPONENTS.ticker!(p, ctx).html).toContain('rfc-tk-tall');
    expect(HTML_COMPONENTS.ticker!({ ...p, position: 'top' }, ctx).css).toContain('.rfc-tk-host .rfc-body{justify-content:flex-start}');
    expect(accents(d)).toBe(1);
    expect(HTML_COMPONENTS.ticker!({ items: ['a', 'b'] }, ctx).html).not.toContain('rfc-tk-label');
  });

  it('outro: logo, rule, name, handle and link in that order, each in turn; no action and one accent', () => {
    const media = { image: (id: string) => (id === 'logo' ? 'logo-url' : undefined) };
    const d = HTML_COMPONENTS.outro!({ name: 'N', handle: 'H', link: 'L', mark: { asset: 'logo', size: 10 } }, { ...ctx, media });
    const order = ['rfc-ou-mark', 'rfc-ou-rule', 'rfc-ou-name', 'rfc-ou-handle', 'rfc-ou-link'].map((c) => d.html.indexOf(c));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(d.html).toContain('src="logo-url"');
    const delays = [...d.html.matchAll(/rfc-ou-in [\d.]+s \S+ ([\d.]+)s both/g)].map((m) => Number(m[1]));
    expect(delays).toHaveLength(4);
    expect(delays).toEqual([...delays].sort((a, b) => a - b));
    expect(new Set(delays).size).toBe(4);
    expect(accents(d)).toBe(1);
    // A link is a line of text, never a button or an underline.
    expect(d.css).not.toMatch(/text-decoration|border-bottom/);
    expect(HTML_COMPONENTS.outro!({ name: 'N', mark: { asset: 'logo' } }, ctx).html).not.toContain('<img');
  });
});

describe('pie-chart, table, compare (#437)', () => {
  const wide = { ...ctx, width: 1920, height: 1080 };
  const portrait = { ...ctx, width: 1080, height: 1350 };
  const accents = (d: { html: string; css: string }) => (d.html + d.css).match(/var\(--rf-accent\)/g)?.length ?? 0;
  const delays = (html: string, name: string) => [...html.matchAll(new RegExp(`${name} [\\d.]+s \\S+ ([\\d.]+)s both`, 'g'))].map((m) => Number(m[1]));
  const rows = (n: number) => Array.from({ length: n }, (_, i) => [`R${i + 1}`, [5, 40, 30, 22, 12, 9, 3, 2, 1, 1][i]!]);

  it('pie-chart: slices in data order, drawn one after another clockwise from the top; shares from the data add up to 100', () => {
    const d = HTML_COMPONENTS['pie-chart']!({ data: { columns: ['k', 'v'], rows: [['a', 1], ['b', 1], ['c', 1]] } }, wide);
    // Thirds: 33.333 % each, rotated to start at -90 deg, -90 + 120, -90 + 240.
    expect([...d.html.matchAll(/stroke-dasharray="([\d.]+) 100" transform="rotate\(([-\d.]+) 50 50\)"/g)].map((m) => [m[1], m[2]])).toEqual([['33.333', '-90.00'], ['33.333', '30.00'], ['33.333', '150.00']]);
    const draws = delays(d.html, 'rfc-pc-draw');
    expect(draws).toHaveLength(3);
    expect(draws).toEqual([...draws].sort((a, b) => a - b));
    expect(new Set(draws).size).toBe(3);
    // Largest remainder: 34 % for the first third, 33 % for the others.
    expect([...d.html.matchAll(/rfc-pc-fig">([^<]+)</g)].map((m) => m[1])).toEqual(['34%', '33%', '33%']);
    // One slice leads in the accent (its mark and its key); the others take neutral steps.
    expect(accents(d)).toBe(2);
    expect(d.html.match(/class="rfc-pc-lead"/g)).toHaveLength(1);
    expect(d.html).toContain('color-mix(in srgb,var(--rf-text) 66%,var(--rf-bg))');
    expect(d.html).toContain('color-mix(in srgb,var(--rf-text) 22%,var(--rf-bg))');
    // A tiny slice gets one decimal instead of reading 0 %; locale percent signs.
    const tiny = HTML_COMPONENTS['pie-chart']!({ data: { columns: ['k', 'v'], rows: [['a', 999], ['b', 1]] }, format: { locale: 'de-DE' } }, wide).html;
    expect([...tiny.matchAll(/rfc-pc-fig">([^<]+)</g)].map((m) => m[1])).toEqual(['99,9\u00a0%', '0,1\u00a0%']);
  });

  it('pie-chart: past 7 rows the 6 largest stay (the lead among them) and the rest are summed into one last "other" slice', () => {
    const p = { data: { columns: ['k', 'v'], rows: rows(10) }, highlight: 'R9', other: 'The rest' };
    const slices = pieSlices(pieChartProps.parse(p));
    expect(slices.map((s) => s.name)).toEqual(['R2', 'R3', 'R4', 'R5', 'R6', 'R9', 'The rest']);
    expect(slices.at(-1)).toMatchObject({ value: 5 + 3 + 2 + 1, other: true });
    expect(slices.find((s) => s.lead)?.name).toBe('R9');
    expect(pieSlices(pieChartProps.parse({ data: { columns: ['k', 'v'], rows: rows(7) } })).map((s) => s.name)).toEqual(['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7']);
  });

  it('pie-chart: a ring shows the lead share in its hole; the legend sits beside the pie, or under it in a tall safe area', () => {
    const p = { data: { columns: ['k', 'v'], rows: rows(5) }, donut: true, show: 'value' as const, format: { suffix: ' h' } };
    const d = HTML_COMPONENTS['pie-chart']!(p, wide);
    expect(d.html).toMatch(/r="40"[^>]*stroke-width="20"/);
    expect(d.html).toMatch(/rfc-pc-centre"[^>]*>5 h</);
    expect(HTML_COMPONENTS['pie-chart']!({ ...p, donut: false }, wide).html).not.toContain('rfc-pc-centre');
    expect(d.html).toContain('rfc-pc-across');
    // 9:16 with app overlays leaves an about square safe area: still beside. 4:5 and 9:16 without overlays stack.
    expect(HTML_COMPONENTS['pie-chart']!(p, ctx).html).toContain('rfc-pc-across');
    expect(HTML_COMPONENTS['pie-chart']!(p, portrait).html).toContain('rfc-pc-down');
    expect(HTML_COMPONENTS['pie-chart']!(p, { ...ctx, platform: 'web' }).html).toContain('rfc-pc-legend rfc-pc-two');
  });

  it('table: number columns right-aligned with their format, text as written, a dash for a missing value; rows in order after the rule', () => {
    const t = COMPONENT_TEMPLATES.table.examples[0];
    const d = HTML_COMPONENTS.table!(t, wide);
    const cells = [...d.html.matchAll(/class="rfc-tb-c([^"]*)"[^>]*>([^<]*)</g)].map((m) => [m[2], m[1]!.includes('rfc-tb-num')]);
    expect(cells.slice(0, 4)).toEqual([['North', false], ['1,240', true], ['$48,200', true], ['12.5%', true]]);
    expect(cells.at(-1)).toEqual(['–', true]);
    expect(d.html).toMatch(/class="rfc-tb-h rfc-tb-num[^"]*"[^>]*>Orders</);
    const rise = delays(d.html, 'rfc-rise');
    const firstOfRow = rise.filter((_, i) => i % 4 === 0);
    expect(firstOfRow).toEqual([...firstOfRow].sort((a, b) => a - b));
    expect(new Set(firstOfRow).size).toBe(4);
    expect(Math.min(...rise)).toBeGreaterThan(delays(d.html, 'rfc-grow-x')[0]!);
    // The highlighted row is the only one on the band; the header rule is the only accent.
    expect(d.html.match(/rfc-tb-lead/g)).toHaveLength(4);
    expect(accents(d)).toBe(1);
    // `show` picks and orders the columns.
    const picked = HTML_COMPONENTS.table!({ ...t, show: ['Revenue', 'Region'], highlight: undefined }, wide).html;
    expect([...picked.matchAll(/rfc-tb-h[^>]*>([^<]+)</g)].map((m) => m[1])).toEqual(['Revenue', 'Region']);
  });

  it('table: the type narrows only as far as the widest row needs, never below what the schema allows', () => {
    const font = (p: object, c: typeof ctx) => Number(/\.rfc-tb-fit\{[^}]*font-size:([\d.]+)px/.exec(HTML_COMPONENTS.table!(p, c).css)![1]);
    const small = { data: { columns: ['a', 'b'], rows: [['x', 1]] } };
    expect(font(small, wide)).toBeCloseTo(frameLayout(1920, 1080).unit * 4.6, 1);
    // At the 44-character limit on 9:16 the type is still more than 2.4 units.
    const limit = { data: { columns: ['Neighbourhood', 'b', 'c', 'd', 'e'], rows: [['Harbour and old town', 31500, 40200, 12.5, 1]] }, formats: { d: { decimals: 1, suffix: '%' } } };
    expect(font(limit, ctx)).toBeGreaterThan(frameLayout(1080, 1920).unit * 2.4);
  });

  it('compare: pairs share rows side by side and stack in a tall safe area; the leading side has the accent rule and full-colour points', () => {
    const p = { left: 'Myth', right: 'Fact', rows: [{ left: 'a', right: 'b' }, { left: 'c', right: 'd' }] };
    const d = HTML_COMPONENTS.compare!(p, wide);
    expect(d.html).toContain('rfc-cp-across');
    // Across: labels first, then a, b, c, d (each pair on its row, left before right).
    expect([...d.html.matchAll(/rfc-cp-point[^>]*>([^<]+)</g)].map((m) => m[1])).toEqual(['a', 'b', 'c', 'd']);
    const at = delays(d.html, 'rfc-rise');
    expect(at.slice(2)).toEqual([...at.slice(2)].sort((x, y) => x - y));
    expect(Math.min(...at.slice(2))).toBeGreaterThan(at[0]!);
    expect(HTML_COMPONENTS.compare!(p, ctx).html).toContain('rfc-cp-across');
    const down = HTML_COMPONENTS.compare!(p, { ...ctx, platform: 'web' }).html;
    expect(down).toContain('rfc-cp-down');
    expect([...down.matchAll(/rfc-cp-point[^>]*>([^<]+)</g)].map((m) => m[1])).toEqual(['a', 'c', 'b', 'd']);
    // Emphasis right (the default): one accent rule, the left points muted; none: both rules.
    expect(accents(d)).toBe(1);
    expect(d.html.match(/rfc-cp-s0 rfc-cp-quiet/g)).toHaveLength(2);
    expect(accents(HTML_COMPONENTS.compare!({ ...p, emphasis: 'none' }, wide))).toBe(2);
    expect(HTML_COMPONENTS.compare!({ ...p, emphasis: 'none' }, wide).html).not.toContain('rfc-cp-quiet');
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
        const res = await renderHtmlScene({ scene, output, theme, out, ffmpeg: tools.ffmpeg, tools, assets: exampleAssets, textCheck: true });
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

describe.skipIf(!hasBrowser)('the scene that ends the video holds its content to the last frame (#382)', () => {
  const tools = hasBrowser ? resolveTools() : (null as never);
  const output: OutputSettings = { width: 270, height: 480, fps: 30, format: 'mp4' };
  it('cta-end-card: the last frame is the settled card with holdEnd, the empty background without', async () => {
    const t = COMPONENT_TEMPLATES['cta-end-card'];
    const frames = 90;
    const stats = async (holdEnd: boolean) => {
      const scene: RenderScene = { id: `hold-${holdEnd}`, engine: 'html', template: 'cta-end-card', durationFrames: frames, props: t.examples[0] as Record<string, unknown>, ...(holdEnd ? { holdEnd } : {}) };
      const out = join(dir, `${scene.id}.mp4`);
      await renderHtmlScene({ scene, output, theme, out, ffmpeg: tools.ffmpeg, tools, assets: exampleAssets });
      return { settled: await frameStats(tools.ffmpeg, out, 60), last: await frameStats(tools.ffmpeg, out, frames - 1) };
    };
    const held = await stats(true);
    const left = await stats(false);
    expect(held.last.yMax - held.last.yMin, 'the held card is still there').toBeGreaterThan(60);
    expect(Math.abs(held.last.yAvg - held.settled.yAvg)).toBeLessThan(0.5);
    expect(left.last.yMax - left.last.yMin, 'without holdEnd the card has left').toBeLessThan(30);
  }, 120_000);
});

describe.skipIf(!hasBrowser)('every example on a wide frame: no text out of its box (#382; the examples above are tall)', () => {
  const tools = hasBrowser ? resolveTools() : (null as never);
  const output: OutputSettings = { width: 480, height: 270, fps: 30, format: 'mp4' };
  // Wide frames lay several templates out side by side (numbered-steps in a row, whose rail runs to the next number):
  // a decoration past a step must not read as its text running out of its box, which sends agents to shorten good text.
  for (const [id, t] of Object.entries(COMPONENT_TEMPLATES)) {
    it(`${id}: every example at 480x270`, async () => {
      const frames = Math.max(3, t.minSeconds) * 30;
      for (const [n, example] of t.examples.entries()) {
        const scene: RenderScene = { id: `wide-${id}-${n}`, engine: 'html', template: id, durationFrames: frames, props: example as Record<string, unknown> };
        const res = await renderHtmlScene({ scene, output, theme, out: join(dir, `${scene.id}.mp4`), ffmpeg: tools.ffmpeg, tools, assets: exampleAssets, textCheck: true });
        const long = res.text!.runs.filter((r) => r.endFrame - r.startFrame >= 30);
        expect(long, `${id} example ${n + 1}: ${JSON.stringify(long)}`).toEqual([]);
      }
    }, 120_000);
  }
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
      await Promise.all(files.map((out) => renderHtmlScene({ scene, output, theme, out, ffmpeg: tools.ffmpeg, tools, assets: exampleAssets })));
      const [a, b] = await Promise.all(files.map(frameMd5));
      expect(a, id).toHaveLength(frames);
      const differ = a!.flatMap((h, i) => (h === b![i] ? [] : [i]));
      expect(differ, `${id}: frames that differ between two renders`).toEqual([]);
    }, 180_000);
  }
});

describe.skipIf(!hasBrowser)('one CSV file renders as a bar chart, a pie chart and a table without changing the data (#437)', () => {
  const tools = hasBrowser ? resolveTools() : (null as never);
  const output: OutputSettings = { width: 270, height: 480, fps: 30, format: 'mp4' };
  // Parsed once and frozen: every template gets the very same object, and none may change it.
  const freeze = <T>(o: T): T => (Object.values(o as object).forEach((v) => typeof v === 'object' && v !== null && freeze(v)), Object.freeze(o));
  const data = freeze(dataTable.parse(dataTableFromCsv(readFileSync(EXAMPLE_CSV, 'utf8'))));
  const before = JSON.stringify(data);

  it('the CSV file is the data table: the header names the columns, numbers stay numbers, a quoted comma stays in its cell', () => {
    expect(data.columns).toEqual(['Region', 'Orders', 'Revenue']);
    expect(data.rows[0]).toEqual(['Harbour, old town', 1240, 48200]);
    expect(data.rows).toHaveLength(5);
  });

  for (const template of ['bar-chart', 'pie-chart', 'table'] as const) {
    it(`${template}: validates as a scene and renders from { data } alone, the columns picked by the default mapping`, async () => {
      const props = { data, source: 'Example data' };
      const def = TEMPLATES[template];
      const r = parseProject({ schemaVersion: '0.2', projectId: 'csv', title: 'CSV', output: { width: 1080, height: 1920, fps: 30, format: 'mp4' }, scenes: [{ id: 's', engine: 'html', template, durationFrames: def.minSeconds * 30, props }] });
      expect(r.ok ? [] : r.issues).toEqual([]);
      const frames = 90;
      const scene: RenderScene = { id: `csv-${template}`, engine: 'html', template, durationFrames: frames, props };
      const out = join(dir, `csv-${template}.mp4`);
      const res = await renderHtmlScene({ scene, output, theme, out, ffmpeg: tools.ffmpeg, tools, textCheck: true });
      expect(res.frames).toBe(frames);
      const settled = await frameStats(tools.ffmpeg, out, 70);
      expect(settled.yMax - settled.yMin, 'settled frame shows the chart').toBeGreaterThan(60);
      expect((res.text?.runs ?? []).filter((x) => x.endFrame - x.startFrame >= 30)).toEqual([]);
      // Every region of the file reached the scene.
      const html = HTML_COMPONENTS[template]!(props, ctx).html;
      for (const row of data.rows) expect(html).toContain(`>${row[0]}<`);
      expect(JSON.stringify(data)).toBe(before);
    }, 120_000);
  }
});

describe.skipIf(!hasBrowser)('callout: rings on the own points of the picture, numbers on the picture and off the points (#382)', () => {
  it('at wide, square and tall frames, for a screen-shaped and a phone-shaped screenshot', async () => {
    const callouts = [{ x: 0, y: 0, label: 'Top left corner' }, { x: 100, y: 100, label: 'Bottom right corner' }, { x: 35, y: 60, label: 'A point inside' }];
    const pictures: Array<[string, number, number]> = [['shot', 1600, 1000], ['phone', 600, 1300]];
    const b = await chromium.launch({ executablePath: browser!, headless: true });
    try {
      for (const [width, height] of [[1920, 1080], [1080, 1080], [1080, 1920]] as const) {
        for (const [id, w, h] of pictures) {
          const svg = id === 'shot' ? EXAMPLE_IMAGES.screenshot! : `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#888"/></svg>`;
          const media = { image: () => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`, size: () => ({ width: w, height: h }) };
          const c = { ...ctx, width, height, media };
          const dom = HTML_COMPONENTS.callout!({ title: 'Where things are', screenshot: { asset: id }, callouts }, c);
          const output: OutputSettings = { width, height, fps: 30, format: 'mp4' };
          const doc = buildDocument({ html: dom.html, css: dom.css, theme, output, durationSeconds: ctx.seconds });
          const page = await b.newPage({ viewport: { width, height } });
          await page.setContent(doc, { waitUntil: 'load' });
          const got = await page.evaluate(() => {
            for (const a of document.getAnimations()) {
              a.pause();
              a.currentTime = 3000;
            }
            const box = (el: Element) => {
              const r = el.getBoundingClientRect();
              return { l: r.left, t: r.top, r: r.right, b: r.bottom };
            };
            return { shot: box(document.querySelector('.rfc-co-shot')!), rings: [...document.querySelectorAll('.rfc-co-ring')].map(box), nums: [...document.querySelectorAll('.rfc-co-num')].map(box) };
          });
          await page.close();
          const where = `${id} at ${width}x${height}`;
          const s = got.shot;
          expect((s.r - s.l) / (s.b - s.t), `${where}: the box has the aspect of the picture`).toBeCloseTo(w / h, 2);
          callouts.forEach((p, i) => {
            const px = s.l + ((s.r - s.l) * p.x) / 100;
            const py = s.t + ((s.b - s.t) * p.y) / 100;
            const ring = got.rings[i]!;
            expect(Math.abs((ring.l + ring.r) / 2 - px), `${where}: ring ${i + 1} centred on its point`).toBeLessThan(1);
            expect(Math.abs((ring.t + ring.b) / 2 - py), `${where}: ring ${i + 1} centred on its point`).toBeLessThan(1);
            const n = got.nums[i]!;
            expect(n.l >= s.l - 0.5 && n.r <= s.r + 0.5 && n.t >= s.t - 0.5 && n.b <= s.b + 0.5, `${where}: number ${i + 1} on the picture`).toBe(true);
            // The number disc (a circle in its box) keeps clear of the ring around the point.
            const d = Math.hypot((n.l + n.r) / 2 - px, (n.t + n.b) / 2 - py) - (n.r - n.l) / 2;
            expect(d, `${where}: number ${i + 1} off its ring`).toBeGreaterThan((ring.r - ring.l) / 2);
          });
          // The picture and its rings stay inside the content safe area.
          const sa = frameLayout(width, height).box;
          for (const r of [s, ...got.rings]) {
            expect(r.l, where).toBeGreaterThanOrEqual(sa.x - 1);
            expect(r.t, where).toBeGreaterThanOrEqual(sa.y - 1);
            expect(r.r, where).toBeLessThanOrEqual(sa.x + sa.width + 1);
            expect(r.b, where).toBeLessThanOrEqual(sa.y + sa.height + 1);
          }
        }
      }
    } finally {
      await b.close();
    }
  }, 90_000);
});

describe.skipIf(!hasBrowser)('ticker: seeked, the line is at speed x time, repeats without a gap and never runs out (#382)', () => {
  it('at wide and tall frames, with the narrowest items, at the top speed over the longest scene', async () => {
    const b = await chromium.launch({ executablePath: browser!, headless: true });
    try {
      for (const [width, height] of [[1920, 1080], [1080, 1920]] as const) {
        for (const p of [{ label: 'Today', items: ['Doors open at 9:30', 'Lunch in the yard'], speed: 120 }, { items: ['il', 'i.l', 'ii'], speed: 600 }]) {
          const seconds = 30;
          const dom = HTML_COMPONENTS.ticker!(p, { ...ctx, seconds, width, height });
          const output: OutputSettings = { width, height, fps: 30, format: 'mp4' };
          const doc = buildDocument({ html: dom.html, css: dom.css, theme, output, durationSeconds: seconds });
          const page = await b.newPage({ viewport: { width, height } });
          await page.setContent(doc, { waitUntil: 'load' });
          const at = (ms: number) =>
            page.evaluate((ms) => {
              for (const a of document.getAnimations()) {
                a.pause();
                a.currentTime = ms;
              }
              const line = document.querySelector('.rfc-tk-line')!;
              const view = document.querySelector('.rfc-tk-view')!.getBoundingClientRect();
              const items = [...line.querySelectorAll('.rfc-tk-item')].map((el) => el.getBoundingClientRect().left);
              return { x: new DOMMatrix(getComputedStyle(line).transform).m41, right: line.getBoundingClientRect().right, viewRight: view.right, items };
            }, ms);
          const unit = frameLayout(width, height).unit;
          const where = `${p.items[0]} at ${width}x${height}`;
          for (const ms of [0, 1000, 7500, 29_000, 29_990]) {
            const got = await at(ms);
            expect(got.x, `${where} at ${ms} ms`).toBeCloseTo(-((p.speed * ms) / 1000 / 10.8) * unit, 0);
            // The line still covers the band at every moment, to the last frame.
            expect(got.right, `${where} at ${ms} ms`).toBeGreaterThan(got.viewRight);
          }
          // Item i and item i + n are always one copy apart: the line repeats without a gap.
          const { items } = await at(0);
          const n = p.items.length;
          const period = items[n]! - items[0]!;
          for (let i = 0; i + n < items.length; i++) expect(items[i + n]! - items[i]!, `${where}: item ${i}`).toBeCloseTo(period, 1);
          await page.close();
        }
      }
    } finally {
      await b.close();
    }
  }, 90_000);
});

describe.skipIf(!hasBrowser)('title-over-media: the scrim keeps the text on the background colour over a white picture (#382)', () => {
  it('at wide and tall frames the pixel behind the text is the blend the validator checks; the top of the picture stays clear', async () => {
    const white = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"><rect width="16" height="9" fill="#ffffff"/></svg>').toString('base64')}`;
    const b = await chromium.launch({ executablePath: browser!, headless: true });
    try {
      for (const [width, height] of [[1920, 1080], [1080, 1920]] as const) {
        const media = { bg: { url: white, fit: 'cover' as const, dim: 0, tag: 'img' as const } };
        const dom = HTML_COMPONENTS['title-over-media']!({ headline: 'Spring planting, by the gate', media: { asset: 'white' }, scrim: 0.75 }, { ...ctx, width, height, media });
        const output: OutputSettings = { width, height, fps: 30, format: 'mp4' };
        const doc = buildDocument({ html: dom.html, css: dom.css, theme, output, durationSeconds: ctx.seconds });
        const page = await b.newPage({ viewport: { width, height } });
        await page.setContent(doc, { waitUntil: 'load' });
        // A one-line title with descenders keeps its full size: only text that does not fit shrinks.
        await page.evaluate(FIT_TEXT_SCRIPT);
        const size = await page.evaluate(() => getComputedStyle(document.querySelector('.rfc-tm')!).fontSize);
        expect(size, `${width}x${height}`).toBe(`${Math.round(frameLayout(width, height).unit * (width > height ? 9 : 9.5) * 1000) / 1000}px`);
        await page.evaluate(() => {
          for (const a of document.getAnimations()) {
            a.pause();
            a.currentTime = 2000;
          }
          for (const el of document.querySelectorAll<HTMLElement>('.rfc-tm')) el.style.visibility = 'hidden';
        });
        const head = await page.evaluate(() => {
          const r = document.querySelector('.rfc-tm')!.getBoundingClientRect();
          return { l: r.left, t: r.top, r: r.right, b: r.bottom };
        });
        const shot = await page.screenshot({ type: 'png' });
        await page.close();
        const pixel = await (async () => {
          const p2 = await b.newPage({ viewport: { width: 4, height: 4 } });
          const read = await p2.evaluate(async ({ data, pts }) => {
            const img = new Image();
            img.src = `data:image/png;base64,${data}`;
            await img.decode();
            const c = document.createElement('canvas');
            c.width = img.width;
            c.height = img.height;
            const g = c.getContext('2d')!;
            g.drawImage(img, 0, 0);
            return pts.map(([x, y]) => [...g.getImageData(x!, y!, 1, 1).data.slice(0, 3)]);
          }, { data: shot.toString('base64'), pts: [[Math.round((head.l + head.r) / 2), Math.round((head.t + head.b) / 2)], [Math.round(width / 2), 4]] });
          await p2.close();
          return read;
        })();
        const hex = (rgb: number[]) => '#' + rgb.map((c) => c.toString(16).padStart(2, '0')).join('');
        const want = blendHex(theme.colors.background, '#ffffff', 0.75)!;
        const near = (got: number[], w: string) => got.every((c, i) => Math.abs(c - parseInt(w.slice(1 + i * 2, 3 + i * 2), 16)) <= 2);
        expect(near(pixel[0]!, want), `behind the text at ${width}x${height}: ${hex(pixel[0]!)} vs ${want}`).toBe(true);
        expect(near(pixel[1]!, '#ffffff'), `top of the picture at ${width}x${height}: ${hex(pixel[1]!)}`).toBe(true);
      }
    } finally {
      await b.close();
    }
  }, 60_000);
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

describe('device-frame, chat and poll (#437)', () => {
  const wide = { ...ctx, width: 1920, height: 1080 };
  const accents = (d: { html: string; css: string }) => (d.html + d.css).match(/var\(--rf-accent\)/g)?.length ?? 0;
  const delays = (html: string, name: string) => [...html.matchAll(new RegExp(`${name} [\\d.]+s \\S+ ([\\d.]+)s both`, 'g'))].map((m) => Number(m[1]));
  const sorted = (a: number[]) => a.every((v, i) => i === 0 || v > a[i - 1]!);

  it('device-frame: generic shapes at their own aspect; text beside or above, whichever leaves the device larger', () => {
    const phone = deviceShape('phone', false);
    // The screen is 9:19.5 inside an even bezel.
    expect((phone.w - 2 * phone.bezel) / (phone.h - 2 * phone.bezel)).toBeCloseTo(9 / 19.5, 5);
    expect(deviceShape('phone', true)).toMatchObject({ w: phone.h, h: phone.w });
    const tablet = deviceShape('tablet', false);
    expect((tablet.w - 2 * tablet.bezel) / (tablet.h - 2 * tablet.bezel)).toBeCloseTo(3 / 4, 5);
    const laptop = deviceShape('laptop', false);
    expect((laptop.w / 1.12 - 2 * laptop.bezel) / (laptop.h - laptop.base! - 2 * laptop.bezel)).toBeCloseTo(1.6, 5);
    const browser = deviceShape('browser', false);
    expect(browser.w / (browser.h - browser.bar!)).toBeCloseTo(1.6, 5);
    const text = { title: 'Plan the week from your phone', caption: 'A short line under it' };
    expect(HTML_COMPONENTS['device-frame']!({ device: 'phone', screen: { asset: 'p' }, ...text }, wide).html).toContain('rfc-df-beside');
    expect(HTML_COMPONENTS['device-frame']!({ device: 'browser', screen: { asset: 'p' }, ...text }, wide).html).toContain('rfc-df-above');
    // A tall safe area (9:16 without app overlays) puts the text above; the about square one of 9:16 with overlays keeps it beside.
    expect(HTML_COMPONENTS['device-frame']!({ device: 'phone', screen: { asset: 'p' }, ...text }, { ...ctx, platform: 'none' }).html).toContain('rfc-df-above');
    expect(HTML_COMPONENTS['device-frame']!({ device: 'phone', screen: { asset: 'p' }, ...text }, ctx).html).toContain('rfc-df-beside');
    // The accent rule comes with the text only; no brand detail is drawn.
    expect(accents(HTML_COMPONENTS['device-frame']!({ device: 'phone', screen: { asset: 'p' }, ...text }, wide))).toBe(1);
    expect(accents(HTML_COMPONENTS['device-frame']!({ device: 'phone', screen: { asset: 'p' } }, wide))).toBe(0);
  });

  it('device-frame: the screen picture, never dimmed, with a linear camera move until the exit; a clip is swapped per frame', () => {
    const layer = (m: { asset: string; fit: 'cover' | 'contain' | 'blur-fill'; dim: number }) => ({ url: `base/${m.asset}`, fit: m.fit, dim: m.dim, tag: 'img' as const, ...(m.asset === 'clip' ? { videoKey: 'clip' } : {}) });
    const c = { ...wide, seconds: 6, media: { layer } };
    const still = HTML_COMPONENTS['device-frame']!({ device: 'tablet', screen: { asset: 'pic', fit: 'contain' } }, c);
    expect(still.html).toContain('src="base/pic"');
    expect(still.html).toContain('object-fit:contain');
    expect(still.html).not.toContain('rf-dim');
    expect(still.css).not.toContain('rfc-df-move');
    const zoom = HTML_COMPONENTS['device-frame']!({ device: 'phone', screen: { asset: 'clip', focus: { x: 80, y: 20 }, motion: 'zoom-in' } }, c);
    expect(zoom.html).toContain('data-rf-video="clip"');
    // The shared form (#436): the preset from the first frame until the exit (5.51 s), linear, one keyframe per frame (30 fps).
    const anim = /animation:(rf-move-[a-z0-9]+) 5\.51s linear 0s both/.exec(zoom.html);
    expect(anim).not.toBeNull();
    expect(zoom.css).toContain(`@keyframes ${anim![1]}{0.00000%{object-position:80% 20%;transform-origin:80% 20%;transform:scale(1)}`);
    expect(zoom.css).toContain('100.00000%{object-position:80% 20%;transform-origin:80% 20%;transform:scale(1.15)}}');
    // A pan travels the picture's whole margin at 1.15: the view moves left, so the picture slides right.
    const pan = HTML_COMPONENTS['device-frame']!({ device: 'laptop', screen: { asset: 'pic', motion: 'pan-left' } }, { ...c, speed: 2 });
    expect(pan.css).toContain('0.00000%{object-position:100% 50%;transform-origin:100% 50%;transform:scale(1.15)}');
    expect(pan.css).toContain('100.00000%{object-position:0% 50%;transform-origin:0% 50%;transform:scale(1.15)}}');
    // The theme speed shortens the entrance, not the camera move.
    expect(pan.html).toMatch(/rf-move-[a-z0-9]+ 5\.51s linear/);
    // The full form, eased by the theme's motion.ease.
    const full = HTML_COMPONENTS['device-frame']!(
      { device: 'tablet', screen: { asset: 'pic', motion: { from: { focusX: 0, focusY: 0, scale: 1 }, to: { focusX: 100, focusY: 100, scale: 2 }, easing: 'theme', startSeconds: 1, endSeconds: 2 } } },
      { ...c, ease: 'ease-in' }
    );
    expect(full.html).toMatch(/rf-move-[a-z0-9]+ 1s linear 1s both/);
    // ease-in at half way is well under half the move.
    const half = /50\.00000%\{object-position:([\d.]+)%/.exec(full.css);
    expect(Number(half![1])).toBeLessThan(40);
  });

  it('chat: messages one by one, each held for a reading time from its length; typing dots only before left messages', () => {
    const p = chatProps.parse({
      messages: [
        { side: 'left', text: 'Short one.' },
        { side: 'right', text: 'A much longer reply that takes a while to read through.' },
        { side: 'right', text: 'And more.' },
        { side: 'left', text: 'Fine.' },
      ],
      names: { left: 'Sam', right: 'Ana' },
      typing: true,
    });
    const { at, end } = chatTimes(p);
    expect(sorted(at)).toBe(true);
    // The longer the message, the longer the hold before the next one; a typing pause of 0.8 s before each left message.
    expect(at[2]! - at[1]!).toBeCloseTo(readSeconds(p.messages[1]!.text), 5);
    expect(readSeconds(p.messages[1]!.text)).toBeGreaterThan(readSeconds(p.messages[0]!.text));
    expect(at[0]).toBeCloseTo(0.95, 5);
    expect(at[3]! - at[2]!).toBeCloseTo(readSeconds('And more.') + 0.8, 5);
    expect(end).toBeCloseTo(at[3]! + readSeconds('Fine.'), 5);
    const d = HTML_COMPONENTS.chat!(p, { ...ctx, seconds: 30 });
    expect(delays(d.html, 'rfc-ct-typing')).toHaveLength(2);
    // A name over the first message of each turn only: Sam, Ana, Sam.
    expect([...d.html.matchAll(/rfc-ct-name"[^>]*>([^<]+)</g)].map((m) => m[1])).toEqual(['Sam', 'Ana', 'Sam']);
    expect(accents(d)).toBe(1);
    expect(HTML_COMPONENTS.chat!({ ...p, typing: false }, ctx).html).not.toContain('rfc-ct-typing');
    // A scene shorter than the reading time compresses the chat, so the last message is read before the exit.
    const short = HTML_COMPONENTS.chat!(p, { ...ctx, seconds: 5 });
    const shown = [...short.html.matchAll(/rfc-ct-bubble" style="animation-delay:([\d.]+)s/g)].map((m) => Number(m[1]));
    expect(shown).toHaveLength(4);
    expect(sorted(shown)).toBe(true);
    // The exit starts at 4.51 s; the timeline is scaled so the last message's reading time ends there.
    expect(Math.max(...shown)).toBeCloseTo(4.51 - readSeconds('Fine.') * (4.51 / end), 2);
  });

  it('poll: shares add up to 100, the bars grow together after the answers, and the winner is the one accent (none on a tie)', () => {
    const p = { question: 'Which day?', options: [{ label: 'Sat', votes: 1 }, { label: 'Sun', votes: 2 }, { label: 'Mon', votes: 2 }, { label: 'Tue', votes: 2 }] };
    const tie = HTML_COMPONENTS.poll!(p, wide);
    expect([...tie.html.matchAll(/rfc-pl-pct"[^>]*>([^<]+)</g)].map((m) => m[1])).toEqual(['14%', '29%', '29%', '28%']);
    expect([...tie.html.matchAll(/rfc-pl-bar" style="width:(\d+)%/g)].map((m) => Number(m[1]))).toEqual([14, 29, 29, 28]);
    expect(tie.html).not.toContain('rfc-pl-win');
    const win = HTML_COMPONENTS.poll!({ ...p, options: [...p.options, { label: 'Wed', votes: 5 }], locale: 'de-DE' }, wide);
    expect(win.html.match(/class="rfc-pl-win"/g)).toHaveLength(1);
    expect(win.html).toContain('>42\u00a0%<');
    expect(accents(win)).toBe(1);
    expect(HTML_COMPONENTS.poll!({ ...p, options: [...p.options, { label: 'Wed', votes: 5 }], winner: false }, wide).html).not.toContain('rfc-pl-win');
    const rise = delays(win.html, 'rfc-rise').slice(1);
    const grow = delays(win.html, 'rfc-pl-grow');
    expect(sorted(rise)).toBe(true);
    expect(new Set(grow).size).toBe(1);
    expect(grow[0]).toBeGreaterThan(Math.max(...rise));
  });
});
