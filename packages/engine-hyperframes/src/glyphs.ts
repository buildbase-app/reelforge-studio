import { realpath } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';
import { DETERMINISTIC_CHROMIUM_ARGS, chromiumSandbox, renderChildEnv } from '@renderweld/core';
import { FONT_LOAD_TIMEOUT_MS, glyphSampleScript, glyphTracker, type GlyphSample, type MissingGlyphs, type OutputSettings, type RenderScene } from '@renderweld/project-schema';
import { chromium, type Browser } from 'playwright-core';

/** The origin the composition is opened from here: answered from the composition folder by request interception only. */
const ORIGIN = 'http://rf-composition.invalid';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

/**
 * Missing glyphs (#303) in a HyperFrames scene. HyperFrames' own audit has no glyph check, so the rendered composition
 * is opened once more in the same browser, with its fonts, every request answered from the composition folder and
 * nothing else, and every text node of the page is checked (glyphSampleScript(true)): the page is not at a frame, so
 * text that only shows later counts too. Findings span the whole scene. A check that cannot run is logged and the scene
 * gets no glyph result; it never fails the render.
 */
export async function hyperframesGlyphCheck(o: { scene: RenderScene; output: OutputSettings; project: string; browser: string; timeoutMs: number; log?: (line: string) => void }): Promise<MissingGlyphs[] | undefined> {
  let browser: Browser | undefined;
  const timer = setTimeout(() => void browser?.close(), o.timeoutMs);
  try {
    const root = await realpath(o.project);
    browser = await chromium.launch({
      executablePath: o.browser,
      headless: true,
      chromiumSandbox: chromiumSandbox(),
      env: renderChildEnv(),
      args: ['--disable-dev-shm-usage', '--hide-scrollbars', '--mute-audio', ...DETERMINISTIC_CHROMIUM_ARGS, '--disable-quic'],
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
    const context = await browser.newContext({ viewport: { width: o.output.width, height: o.output.height }, deviceScaleFactor: 1, offline: true, serviceWorkers: 'block', acceptDownloads: false });
    await context.route('**/*', async (route) => {
      const url = route.request().url();
      if (url.startsWith('data:') || url.startsWith('blob:') || url === 'about:blank') return route.continue();
      if (url.startsWith(`${ORIGIN}/`) && route.request().method() === 'GET') {
        const rel = decodeURIComponent(new URL(url).pathname).replace(/^\/+/, '');
        const file = await realpath(join(root, rel)).catch(() => '');
        if (file.startsWith(root + sep)) return route.fulfill({ status: 200, path: file, headers: { 'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream' } });
      }
      return route.abort('blockedbyclient');
    });
    const page = await context.newPage();
    page.on('popup', (p) => void p.close());
    await page.goto(`${ORIGIN}/index.html`, { waitUntil: 'load', timeout: 20_000 });
    await page.evaluate(async (limit) => {
      void document.body.offsetHeight;
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, limit))]);
    }, FONT_LOAD_TIMEOUT_MS);
    const found = (await page.evaluate(glyphSampleScript(true))) as GlyphSample[];
    const tracker = glyphTracker({ frames: o.scene.durationFrames, step: o.scene.durationFrames });
    tracker.add(0, found);
    return tracker.finish(o.scene);
  } catch (e) {
    o.log?.(`hyperframes: the missing-glyph check did not run (${(e as Error).message.split('\n')[0]!.slice(0, 200)}); scene "${o.scene.id}" is not checked for missing glyphs`);
    return undefined;
  } finally {
    clearTimeout(timer);
    await browser?.close().catch(() => undefined);
  }
}
