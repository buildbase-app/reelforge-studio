import type { BrowserContext, Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { BEGIN_FRAME_TRIES, frameCapture, staleFramesMessage } from '../src/capture';

type Reply = { hasDamage: boolean; screenshotData?: string };
const png = (s: string) => Buffer.from(s).toString('base64');

/** A browser context whose CDP session answers beginFrame from a script of replies (no browser needed). */
function stub(replies: Reply[]) {
  const calls: string[] = [];
  const cdp = {
    async send(method: string) {
      calls.push(method);
      if (method !== 'HeadlessExperimental.beginFrame') return {};
      return replies.shift() ?? { hasDamage: false };
    },
  };
  const context = { newCDPSession: async () => cdp } as unknown as BrowserContext;
  const page = { evaluate: async () => undefined, screenshot: async () => Buffer.from('screenshot') } as unknown as Page;
  return { context, page, calls };
}

describe('CAP-947 html frame capture tells the caller when a frame repeats the previous picture', () => {
  it('a picture on the first try is fresh', async () => {
    const s = stub([{ hasDamage: true, screenshotData: png('f0') }, { hasDamage: true, screenshotData: png('f1') }]);
    const cap = await frameCapture(s.context, s.page, { width: 8, height: 8, alpha: false });
    expect((await cap.shoot()).toString()).toBe('f0');
    expect(cap.deterministic).toBe(true);
    expect(cap.lastWasStale).toBe(false);
    expect((await cap.shoot()).toString()).toBe('f1');
    expect(cap.lastWasStale).toBe(false);
  });

  it('no damage reuses the last picture and is not stale (nothing on screen changed)', async () => {
    const s = stub([{ hasDamage: true, screenshotData: png('f0') }, { hasDamage: false }]);
    const cap = await frameCapture(s.context, s.page, { width: 8, height: 8, alpha: false });
    await cap.shoot();
    expect((await cap.shoot()).toString()).toBe('f0');
    expect(cap.lastWasStale).toBe(false);
  });

  it('damage on every try with no picture repeats the previous picture and says so', async () => {
    const s = stub([{ hasDamage: true, screenshotData: png('f0') }, ...Array.from({ length: BEGIN_FRAME_TRIES }, () => ({ hasDamage: true })), { hasDamage: true, screenshotData: png('f2') }]);
    const cap = await frameCapture(s.context, s.page, { width: 8, height: 8, alpha: false });
    await cap.shoot();
    expect((await cap.shoot()).toString()).toBe('f0');
    expect(cap.lastWasStale).toBe(true);
    expect(s.calls.filter((c) => c === 'HeadlessExperimental.beginFrame')).toHaveLength(1 + BEGIN_FRAME_TRIES);
    // The next frame with a picture clears it.
    expect((await cap.shoot()).toString()).toBe('f2');
    expect(cap.lastWasStale).toBe(false);
  });

  it('a picture after a few empty tries is fresh', async () => {
    const s = stub([{ hasDamage: true, screenshotData: png('f0') }, { hasDamage: true }, { hasDamage: true }, { hasDamage: true, screenshotData: png('f1') }]);
    const cap = await frameCapture(s.context, s.page, { width: 8, height: 8, alpha: false });
    await cap.shoot();
    expect((await cap.shoot()).toString()).toBe('f1');
    expect(cap.lastWasStale).toBe(false);
  });

  it('the log line names the count and the frames, capped at 20', () => {
    expect(staleFramesMessage([7])).toMatch(/^html: 1 frame repeat the previous picture: .*after 10 tries \(frame 7\)/);
    const many = staleFramesMessage(Array.from({ length: 25 }, (_, i) => i));
    expect(many).toContain('25 frames');
    expect(many).toContain('frames 0, 1, 2');
    expect(many).toContain('19, ...');
    expect(many).not.toContain('20, 21');
  });
});
