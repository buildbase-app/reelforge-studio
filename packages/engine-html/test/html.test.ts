import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { PipelineError, checkExpectation, frameStats, probe, resolveTools } from '@renderweld/media-pipeline';
import { builtinTheme, type OutputSettings, type RenderScene } from '@renderweld/project-schema';
import { CSP, buildDocument, chromiumSandbox, escapeHtml, htmlEngine, htmlSceneTimeoutMs, htmlTitle, renderHtmlScene } from '../src/index';

const browser = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(browser && existsSync(browser));
const requireBrowser = process.env.RENDERWELD_REQUIRE_BROWSER === '1';
const dir = mkdtempSync(join(tmpdir(), 'reelforge-html-'));
// Chrome can still be flushing its profile when the suite ends; retry ENOTEMPTY/EBUSY.
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
const output: OutputSettings = { width: 360, height: 640, fps: 30, format: 'mp4' };
const theme = builtinTheme('midnight')!.tokens;

describe('document builder', () => {
  it('wraps agent html in a CSP shell with theme variables', () => {
    const doc = buildDocument({ html: '<h1>Hi</h1>', css: 'h1{color:var(--rf-accent)}', theme, output, durationSeconds: 2 });
    expect(doc).toContain(CSP);
    expect(doc).toContain("script-src 'none'");
    expect(doc).toContain(`--rf-accent:${theme.colors.accent}`);
    expect(doc).toContain('--rf-width:360px');
  });
  it('refuses css that would break out of its style element', () => {
    expect(() => buildDocument({ html: '', css: '</style><script>x</script>', theme, output, durationSeconds: 1 })).toThrow(/<\/style/);
  });
  it('escapes template text', () => {
    expect(escapeHtml('<b>"x"&\'')).toBe('&lt;b&gt;&quot;x&quot;&amp;&#39;');
    expect(htmlTitle({ headline: '<script>alert(1)</script>' }, 2).html).not.toContain('<script>');
  });
  it('keeps the Chromium sandbox on unless root or explicitly disabled', () => {
    expect(chromiumSandbox({ RENDERWELD_CHROMIUM_NO_SANDBOX: '1' })).toBe(false);
    if (process.getuid?.() !== 0) expect(chromiumSandbox({})).toBe(true);
  });
  it('reports itself as a plugin with the html-title template', () => {
    const e = htmlEngine();
    expect(e.id).toBe('html');
    expect(e.acceptsSource).toBe(true);
    expect(e.templates().map((t) => t.id)).toEqual(['html-title', 'html-layout', 'lower-third', 'numbered-steps', 'big-number', 'quote-card', 'bar-chart', 'line-chart', 'stat-grid', 'checklist', 'timeline', 'section-divider', 'countdown', 'before-after', 'cta-end-card', 'icon-row', 'feature-card', 'callout', 'logo-reveal', 'title-over-media', 'ticker', 'outro', 'pie-chart', 'table', 'compare', 'device-frame', 'chat', 'poll']);
  });
});

describe('scene timeout', () => {
  it('is whole milliseconds at every size, so AbortSignal.timeout accepts it (4096x1716 failed every render)', () => {
    const cap = 900_000;
    for (const [frames, w, h] of [[72, 4096, 1716], [3, 2560, 1440], [30, 2560, 1080], [45, 1080, 1920], [30, 3840, 2160], [7, 1366, 768]] as const) {
      const ms = htmlSceneTimeoutMs(frames, w, h, undefined, cap);
      expect(Number.isInteger(ms), `${w}x${h}`).toBe(true);
      expect(() => AbortSignal.timeout(ms)).not.toThrow();
      // Never shorter than the time the formula gives.
      expect(ms).toBeGreaterThanOrEqual(30_000 + frames * 1000 * Math.max(1, (w * h) / (1920 * 1080)) - 1e-6);
    }
    expect(htmlSceneTimeoutMs(10_000, 3840, 2160, undefined, cap)).toBe(cap);
    expect(htmlSceneTimeoutMs(10, 1920, 1080, 12_345.6, cap)).toBe(12_346);
  });
});

describe('security: document shell (SEC-01)', () => {
  it('SECT-40 markup that sets its own page policy is refused; the CSP stays the first element of <head>', async () => {
    const { parse } = await import('parse5');
    for (const html of ['<meta http-equiv="refresh" content="0;url=http://127.0.0.1/">', '<META HTTP-EQUIV="Content-Security-Policy" content="default-src *">', '<base href="http://127.0.0.1/">', '<template><meta http-equiv="refresh" content="0"></template>']) {
      expect(() => buildDocument({ html, css: '', theme, output, durationSeconds: 1 }), html).toThrow(/http-equiv|<base>/);
    }
    const doc = buildDocument({ html: '<!-- </head><head> --></div></body></html><html><head><title>x</title></head><p>y</p>', css: '', theme, output, durationSeconds: 1 });
    const head = (parse(doc).childNodes.find((n: any) => n.tagName === 'html') as any).childNodes.find((n: any) => n.tagName === 'head');
    const els = head.childNodes.filter((n: any) => n.tagName);
    expect(els[0].attrs).toEqual([{ name: 'charset', value: 'utf-8' }]);
    expect(els[1].attrs.find((a: any) => a.name === 'content').value).toBe(CSP);
  });
});

describe('browser requirement', () => {
  it.runIf(requireBrowser)('RENDERWELD_REQUIRE_BROWSER=1: a browser must be configured', () => {
    expect(hasBrowser).toBe(true);
  });
});

describe.skipIf(!hasBrowser)('renderHtmlScene (needs RENDERWELD_CHROMIUM_PATH)', () => {
  const tools = hasBrowser ? resolveTools() : (null as never);

  it('renders the built-in html-title template: exact frames, non-empty first frame', async () => {
    const scene: RenderScene = { id: 'title', engine: 'html', template: 'html-title', durationFrames: 45, props: { headline: 'HTML scenes work', subline: 'Seeked per frame', kicker: 'NEW' } };
    const out = join(dir, 'title.mp4');
    let last = 0;
    const res = await renderHtmlScene({ scene, output, theme, out, ffmpeg: tools.ffmpeg, onProgress: (d) => (last = d) });
    expect(res.frames).toBe(45);
    expect(last).toBe(45);
    const info = await probe(tools.ffprobe, out);
    expect(checkExpectation(info, { width: 360, height: 640, fps: 30, frames: 45, audio: false })).toEqual([]);
    const first = await frameStats(tools.ffmpeg, out, 0);
    expect(first.yMax - first.yMin).toBeGreaterThan(40);
  }, 120_000);

  it('renders a size whose pixels are not a whole multiple of 1080p (2560x1440)', async () => {
    const scene: RenderScene = { id: 'qhd', engine: 'html', template: 'html-title', durationFrames: 3, props: { headline: 'QHD' } };
    const out = join(dir, 'qhd.mp4');
    const res = await renderHtmlScene({ scene, output: { ...output, width: 2560, height: 1440 }, theme, out, ffmpeg: tools.ffmpeg });
    expect(res.frames).toBe(3);
    expect(checkExpectation(await probe(tools.ffprobe, out), { width: 2560, height: 1440, fps: 30, frames: 3, audio: false })).toEqual([]);
  }, 120_000);

  it('html-title eases its entrances with the theme motion.ease (#311); without it, its own curves', async () => {
    const scene: RenderScene = { id: 'ease', engine: 'html', template: 'html-title', durationFrames: 12, props: { headline: 'Motion' } };
    const own = join(dir, 'ease-own.mp4');
    const late = join(dir, 'ease-late.mp4');
    await renderHtmlScene({ scene, output, theme, out: own, ffmpeg: tools.ffmpeg });
    // cubic-bezier(1,0,1,0) stays near the start until the very end of each animation.
    await renderHtmlScene({ scene, output, theme: { ...theme, motion: { ease: [1, 0, 1, 0] } }, out: late, ffmpeg: tools.ffmpeg });
    // 0.3 s in: the template's out-expo curve shows the headline almost fully; the theme curve barely starts it.
    const a = await frameStats(tools.ffmpeg, own, 9);
    const b = await frameStats(tools.ffmpeg, late, 9);
    expect(a.yMax).toBeGreaterThan(200);
    expect(a.yMax - b.yMax).toBeGreaterThan(50);
  }, 120_000);

  it('a theme spring pops the html-title accent bar and the layout inset past their size, then settles (D-155)', async () => {
    // Pixels of one colour in frame n (within 60 of it, summed over R, G and B).
    const pixels = (file: string, n: number, rgb: readonly number[]) => {
      const buf = execFileSync(tools.ffmpeg, ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${n})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 24 });
      let c = 0;
      for (let i = 0; i < buf.length; i += 3) if (Math.abs(buf[i]! - rgb[0]!) + Math.abs(buf[i + 1]! - rgb[1]!) + Math.abs(buf[i + 2]! - rgb[2]!) < 60) c++;
      return c;
    };
    const sprung = { ...theme, motion: { spring: { dampingRatio: 0.4, frequency: 1.5 } } };
    const title: RenderScene = { id: 'spring', engine: 'html', template: 'html-title', durationFrames: 90, props: { headline: 'Spring' } };
    const pip = { id: 'spring-pip', engine: 'html', template: 'html-layout', durationFrames: 60, props: { layout: { type: 'pip', width: 60 }, panes: [{ color: '#2a6f97' }, { color: '#e9c46a' }] }, assets: [] } as RenderScene;
    const files: Record<string, string> = {};
    for (const [name, scene, t] of [['title-own', title, theme], ['title-spring', title, sprung], ['pip-own', pip, theme], ['pip-spring', pip, sprung]] as const) {
      files[name] = join(dir, `${name}.mp4`);
      await renderHtmlScene({ scene, output, theme: t, out: files[name]!, ffmpeg: tools.ffmpeg });
    }
    // The accent bar (midnight #7c9cff), measured at 360 x 640: the theme's own curve grows to 651 pixels and stays;
    // the spring (25 % overshoot at ζ 0.4) reaches about 790 at frame 20, dips below at frame 30 and settles at 651.
    const accent = [0x7c, 0x9c, 0xff];
    const bar = (name: string, n: number) => pixels(files[name]!, n, accent);
    const settled = bar('title-own', 75);
    for (const n of [10, 20, 30, 50]) expect(bar('title-own', n)).toBeLessThanOrEqual(settled + 2);
    expect(bar('title-spring', 20)).toBeGreaterThan(settled * 1.15);
    expect(bar('title-spring', 30)).toBeLessThan(settled);
    expect(Math.abs(bar('title-spring', 75) - settled)).toBeLessThanOrEqual(3);
    // The inset (scale 0.94 to 1, so at most 1.5 % larger): 53,925 pixels settled; with the spring 55,237 at frame 18.
    const inset = (name: string, n: number) => pixels(files[name]!, n, [0xe9, 0xc4, 0x6a]);
    const full = inset('pip-own', 59);
    for (const n of [10, 16, 18, 24]) expect(inset('pip-own', n)).toBeLessThanOrEqual(full + 2);
    expect(inset('pip-spring', 18)).toBeGreaterThan(full * 1.02);
    expect(Math.abs(inset('pip-spring', 59) - full)).toBeLessThanOrEqual(3);
  }, 240_000);

  it('html-layout: the theme motion.ease replaces the entrance curves (#946); settled frames agree', async () => {
    const tools = resolveTools();
    const props = { layout: { type: 'split' }, panes: [{ label: 'Before', headline: 'Slow builds', body: 'Twenty minutes' }, { label: 'After', headline: 'Fast builds', body: 'Two minutes' }], lowerThird: { name: 'Sam Lee', title: 'Engineer' } };
    const layoutScene = { id: 'layout-ease', engine: 'html', template: 'html-layout', durationFrames: 60, props, assets: [] } as RenderScene;
    const own = join(dir, 'layout-ease-own.mp4');
    const late = join(dir, 'layout-ease-late.mp4');
    await renderHtmlScene({ scene: layoutScene, output: output, theme: theme, out: own, ffmpeg: tools.ffmpeg });
    await renderHtmlScene({ scene: layoutScene, output: output, theme: { ...theme, motion: { ease: [1, 0, 1, 0] } }, out: late, ffmpeg: tools.ffmpeg });
    // Measured at 360 x 640 (html and Motion Canvas agree within 0.05): frame 8, the cards are nearly in with the
    // layout's own curves (luma mean 43.9, peak 201) and barely started with the theme curve (42.0, 45); frame 24, both 45.0.
    const a = await frameStats(tools.ffmpeg, own, 8);
    const b = await frameStats(tools.ffmpeg, late, 8);
    expect(a.yAvg - b.yAvg).toBeGreaterThan(1);
    expect(a.yMax - b.yMax).toBeGreaterThan(100);
    const a2 = await frameStats(tools.ffmpeg, own, 24);
    const b2 = await frameStats(tools.ffmpeg, late, 24);
    expect(Math.abs(a2.yAvg - b2.yAvg)).toBeLessThan(0.2);
  }, 120_000);

  it('seeks CSS animations deterministically (frame N shows the animation at N/fps)', async () => {
    // A white box whose opacity goes 0 -> 1 linearly over 1 s on a black page.
    const scene: RenderScene = {
      id: 'fade',
      engine: 'html',
      durationFrames: 31,
      props: {},
      html: '<div id="b"></div>',
      css: 'body{background:#000}#b{position:absolute;inset:0;background:#fff;animation:f 1s linear both}@keyframes f{from{opacity:0}to{opacity:1}}',
    };
    const out = join(dir, 'fade.mp4');
    await renderHtmlScene({ scene, output, theme, out, ffmpeg: tools.ffmpeg });
    const a = await frameStats(tools.ffmpeg, out, 0);
    const mid = await frameStats(tools.ffmpeg, out, 15);
    const b = await frameStats(tools.ffmpeg, out, 30);
    expect(a.yAvg).toBeLessThan(25);
    expect(mid.yAvg).toBeGreaterThan(90);
    expect(mid.yAvg).toBeLessThan(170);
    expect(b.yAvg).toBeGreaterThan(220);
  }, 120_000);

  it('renders the same scene to the same bytes, run after run, also several at once (#311, D-153)', async () => {
    // Screenshots used to show whatever the compositor drew last: under load a frame was sometimes still the one
    // before, so renders of one scene differed (PSNR about 49 dB). Frames come from HeadlessExperimental.beginFrame.
    const scene: RenderScene = { id: 'same', engine: 'html', template: 'html-title', durationFrames: 40, props: { headline: 'The same bytes', subline: 'every time', kicker: 'HTML' } };
    const files = [0, 1, 2, 3].map((i) => join(dir, `same-${i}.mp4`));
    const logs: string[] = [];
    await Promise.all(files.map((out) => renderHtmlScene({ scene, output, theme, out, ffmpeg: tools.ffmpeg, log: (m) => logs.push(m) })));
    // Chrome Headless Shell draws with beginFrame; any other build falls back to screenshots and says so.
    if (/headless[-_]shell/.test(browser!)) expect(logs.filter((m) => m.includes('frames are screenshots'))).toEqual([]);
    const hashes = files.map((f) => createHash('sha256').update(readFileSync(f)).digest('hex'));
    expect(new Set(hashes).size).toBe(1);
  }, 180_000);

  it('blocks all network access and page scripts', async () => {
    let hits = 0;
    const server = createServer((_req, res) => {
      hits++;
      res.writeHead(200, { 'content-type': 'image/png' }).end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    try {
      const scene: RenderScene = {
        id: 'net',
        engine: 'html',
        durationFrames: 3,
        props: {},
        html: `<img src="http://127.0.0.1:${port}/x.png"><div id="s" style="width:100px;height:100px;background:#fff"></div><script>document.getElementById('s').style.background='#f00'; fetch('http://127.0.0.1:${port}/js')</script><iframe src="http://127.0.0.1:${port}/frame"></iframe>`,
        css: `@import url(http://127.0.0.1:${port}/a.css); body{background:url(http://127.0.0.1:${port}/bg.png)}`,
      };
      const res = await renderHtmlScene({ scene, output, theme, out: join(dir, 'net.mp4'), ffmpeg: tools.ffmpeg });
      expect(res.frames).toBe(3);
      expect(hits).toBe(0);
      // The inline script would have turned the white square red: it must not run.
      expect((await frameStats(tools.ffmpeg, join(dir, 'net.mp4'), 0)).yMax).toBeGreaterThan(200);
    } finally {
      server.close();
    }
  }, 120_000);

  it('times out and cancels cleanly', async () => {
    const scene: RenderScene = { id: 'slow', engine: 'html', template: 'html-title', durationFrames: 300, props: { headline: 'Slow' } };
    const err = await renderHtmlScene({ scene, output, theme, out: join(dir, 'slow.mp4'), ffmpeg: tools.ffmpeg, timeoutMs: 1500 }).catch((e) => e);
    expect(err).toBeInstanceOf(PipelineError);
    expect(err.message).toMatch(/timed out/);
    const controller = new AbortController();
    const cancelled = await renderHtmlScene({
      scene,
      output,
      theme,
      out: join(dir, 'cancel.mp4'),
      ffmpeg: tools.ffmpeg,
      signal: controller.signal,
      onProgress: (d) => d === 5 && controller.abort(),
    }).catch((e) => e);
    expect(cancelled).toBeInstanceOf(PipelineError);
    expect(cancelled.message).toMatch(/cancelled/);
  }, 120_000);
});
