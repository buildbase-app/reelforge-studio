import type { BrowserContext, CDPSession, Page } from 'playwright-core';

/**
 * Frame capture for the html engine (#311, D-150).
 *
 * A screenshot (Page.captureScreenshot) is taken from whatever the compositor drew last. After the page's animations
 * were moved to a frame's time, that draw was sometimes still the previous frame's picture: under load, two renders of
 * the same scene differed on every animated frame (PSNR about 49 dB), and a render could show a frame a step behind.
 * Chrome Headless Shell started with `--deterministic-mode` draws only when told to: HeadlessExperimental.beginFrame
 * runs style, layout, paint, raster and draw for the state the page is in now and returns that picture. Frames are
 * then a function of the frame number only.
 *
 * Other Chromium builds (a full Chrome or Chromium, new headless) have no HeadlessExperimental domain: the first
 * capture finds that out and every frame falls back to a screenshot, as before (`deterministic: false`).
 */
export interface FrameCapture {
  /** One PNG of the viewport as the page is now. */
  shoot(): Promise<Buffer>;
  /** Whether frames come from beginFrame (repeatable) or from screenshots (the fallback); known after the first shoot. */
  readonly deterministic: boolean | undefined;
}

/** Hides the text caret: it blinks on a wall-clock timer (Playwright's screenshot `caret: 'hide'` does the same). */
const HIDE_CARET = '*,*::before,*::after{caret-color:transparent!important}';

export async function frameCapture(context: BrowserContext, page: Page, o: { width: number; height: number; alpha: boolean }): Promise<FrameCapture> {
  const cdp: CDPSession = await context.newCDPSession(page);
  let deterministic: boolean | undefined;
  let last: Buffer | undefined;
  let caretHidden = false;

  const screenshot = () => page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: o.width, height: o.height }, caret: 'hide', animations: 'allow', omitBackground: o.alpha });

  async function beginFrame(): Promise<Buffer | undefined> {
    const r = (await cdp.send('HeadlessExperimental.beginFrame', { screenshot: { format: 'png' } })) as { hasDamage: boolean; screenshotData?: string };
    // No damage: nothing on screen changed since the last frame, so the last picture is this frame's too.
    return r.screenshotData ? Buffer.from(r.screenshotData, 'base64') : last;
  }

  return {
    get deterministic() {
      return deterministic;
    },
    async shoot() {
      if (deterministic === false) return screenshot();
      if (deterministic === undefined) {
        try {
          if (!caretHidden) {
            await page.evaluate((css) => {
              const s = document.createElement('style');
              s.textContent = css;
              document.head.append(s);
            }, HIDE_CARET);
            caretHidden = true;
          }
          // A transparent page (#302): the default white backdrop off for every frame (Playwright's omitBackground).
          if (o.alpha) await cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
          last = await beginFrame();
          deterministic = true;
        } catch (e) {
          if (!/HeadlessExperimental\.beginFrame.*(wasn't found|not found)|Unknown method/i.test((e as Error).message)) throw e;
          deterministic = false;
          if (o.alpha) await cdp.send('Emulation.setDefaultBackgroundColorOverride', {}).catch(() => undefined);
          return screenshot();
        }
        if (!last) throw new Error('the first frame returned no picture');
        return last;
      }
      last = await beginFrame();
      return last!;
    },
  };
}
