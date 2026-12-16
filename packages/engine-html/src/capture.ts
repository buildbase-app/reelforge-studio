import type { BrowserContext, CDPSession, Page } from 'playwright-core';

/**
 * Frame capture for the html engine (#311, D-153).
 *
 * A screenshot (Page.captureScreenshot) is taken from whatever the compositor drew last. After the page's animations
 * were moved to a frame's time, that draw was sometimes still the previous frame's picture: under load, two renders of
 * the same scene differed on every animated frame (PSNR about 49 dB), and a render could show a frame a step behind.
 * Chrome Headless Shell started with `--deterministic-mode` draws only when told to: HeadlessExperimental.beginFrame
 * runs style, layout, paint, raster and draw for the state the page is in now and returns that picture. Frames are
 * then a function of the frame number only.
 *
 * Other Chromium builds (a full Chrome or Chromium, new headless) have no HeadlessExperimental domain: the first
 * capture finds that out and every frame falls back to a screenshot, as before (`deterministic: false`). So does a
 * build whose beginFrame never returns a picture for the first frame.
 */
export interface FrameCapture {
  /** One PNG of the viewport as the page is now. */
  shoot(): Promise<Buffer>;
  /** Whether frames come from beginFrame (repeatable) or from screenshots (the fallback); known after the first shoot. */
  readonly deterministic: boolean | undefined;
  /**
   * The last shoot() repeated the previous picture although the page had changed: beginFrame reported damage but
   * returned no picture on every try (#947). The caller logs it; the frame is otherwise a step behind.
   */
  readonly lastWasStale: boolean;
}

/** How many times one frame is drawn before its picture is given up on. */
export const BEGIN_FRAME_TRIES = 10;

/** Hides the text caret: it blinks on a wall-clock timer (Playwright's screenshot `caret: 'hide'` does the same). */
const HIDE_CARET = '*,*::before,*::after{caret-color:transparent!important}';

export async function frameCapture(context: BrowserContext, page: Page, o: { width: number; height: number; alpha: boolean }): Promise<FrameCapture> {
  const cdp: CDPSession = await context.newCDPSession(page);
  let deterministic: boolean | undefined;
  let last: Buffer | undefined;
  let caretHidden = false;
  let stale = false;

  const screenshot = () => page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: o.width, height: o.height }, caret: 'hide', animations: 'allow', omitBackground: o.alpha });

  /**
   * One frame drawn now. The picture can be missing: without damage (nothing on screen changed since the last frame,
   * so the last picture is this one's too), and, in Chrome Headless Shell 160 on CI, for a page's first frame. It
   * draws again until there is a picture, a few times at most.
   */
  async function beginFrame(): Promise<Buffer | undefined> {
    stale = false;
    for (let attempt = 0; attempt < BEGIN_FRAME_TRIES; attempt++) {
      const r = (await cdp.send('HeadlessExperimental.beginFrame', { screenshot: { format: 'png' } })) as { hasDamage: boolean; screenshotData?: string };
      if (r.screenshotData) return Buffer.from(r.screenshotData, 'base64');
      if (last && !r.hasDamage) return last;
    }
    // Damage on every try and never a picture: the previous picture stands in, and the caller is told (#947).
    stale = last !== undefined;
    return last;
  }

  return {
    get deterministic() {
      return deterministic;
    },
    get lastWasStale() {
      return stale;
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
          deterministic = Boolean(last);
        } catch (e) {
          if (!/HeadlessExperimental\.beginFrame.*(wasn't found|not found)|Unknown method/i.test((e as Error).message)) throw e;
          deterministic = false;
          if (o.alpha) await cdp.send('Emulation.setDefaultBackgroundColorOverride', {}).catch(() => undefined);
          return screenshot();
        }
        // beginFrame draws but never returns a picture: screenshots, as for a Chromium without it.
        if (!last) {
          if (o.alpha) await cdp.send('Emulation.setDefaultBackgroundColorOverride', {}).catch(() => undefined);
          return screenshot();
        }
        return last;
      }
      last = await beginFrame();
      return last!;
    },
  };
}

/** The job-log line for frames that repeat the previous picture (#947). */
export function staleFramesMessage(frames: number[]): string {
  const n = frames.length;
  const list = frames.slice(0, 20).join(', ') + (n > 20 ? ', ...' : '');
  return `html: ${n} frame${n === 1 ? '' : 's'} repeat the previous picture: Chrome reported a change but returned no picture after ${BEGIN_FRAME_TRIES} tries (frame${n === 1 ? '' : 's'} ${list}). Render again if the motion looks uneven there.`;
}
