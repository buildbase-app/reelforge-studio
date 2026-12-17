import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { chromium, type Browser, type Frame } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakeEngine } from '../../../packages/core/test/helpers';
import { htmlReel, startStudio } from './harness';
import { cspViolations, mcpClient, openHost, type Records } from './mcp-host';

/**
 * The MCP Apps views (#354) in Chromium, inside a fake host built on the official SDK's AppBridge: each view in a
 * sandboxed iframe with the host's CSP, driven like a person would (play, scrub, step, jump to a scene, approve,
 * request changes, cancel). Tool calls go through the host to a real studio with the key the test holds; nothing
 * the view is sent contains a key, and a read key's approve is refused by the server. axe-core finds nothing.
 */
const executablePath = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(executablePath && existsSync(executablePath));
const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

it.runIf(process.env.RENDERWELD_REQUIRE_BROWSER === '1')('RENDERWELD_REQUIRE_BROWSER=1: a browser must be configured', () => expect(hasBrowser).toBe(true));

describe.runIf(hasBrowser)('MCP Apps views in a host', () => {
  let studio: Awaited<ReturnType<typeof startStudio>>;
  let browser: Browser;
  let admin: Client;
  let reader: Client;
  let renderId = '';
  const secrets: string[] = [];

  beforeAll(async () => {
    studio = await startStudio([fakeEngine('html'), fakeEngine('hyperframes', { delayPerFrameMs: 300 })], { dashboard: false });
    const { call, waitFor } = studio;
    const reel = { ...htmlReel('launch-teaser', 'Launch teaser'), output: { width: 360, height: 640, fps: 30, format: 'mp4' }, variants: [{ id: 'vertical', width: 360, height: 640 }, { id: 'square', width: 360, height: 360 }] };
    expect((await call('POST', '/v1/projects', reel)).status).toBe(201);
    expect((await call('POST', '/v1/projects', { ...htmlReel('lobby-loop', 'Lobby loop', 8, 'hyperframes'), output: { width: 360, height: 640, fps: 30, format: 'mp4' } })).status).toBe(201);
    for (const j of (await call('POST', '/v1/projects/launch-teaser/renders', {})).json.jobs) {
      const done = await waitFor(j.id);
      expect(done.status).toBe('succeeded');
      if (j.params.variant === 'vertical') renderId = done.result.renderId;
    }
    admin = await mcpClient(studio.url, studio.keys.admin);
    reader = await mcpClient(studio.url, studio.keys.read);
    secrets.push(...Object.values(studio.keys), 'test-secret-key-0123456789-abcdefghij');
    browser = await chromium.launch({ executablePath });
  }, 180_000);

  afterAll(async () => {
    await browser?.close();
    await admin?.close();
    await reader?.close();
    await studio?.stop();
  });

  async function axe(frame: Frame) {
    await frame.evaluate(axeSource);
    return frame.evaluate(async () => {
      const r = await (window as any).axe.run(document, { resultTypes: ['violations'] });
      return r.violations.map((v: any) => ({ id: v.id, impact: v.impact, targets: v.nodes.map((n: any) => n.target) }));
    });
  }

  /** Nothing the view got (its HTML, every message) holds a key, a bearer token or the server secret; only studio media links. */
  function clean(records: Records) {
    const seen = JSON.stringify([records.html, records.toView]);
    for (const s of secrets) expect(seen).not.toContain(s);
    expect(seen).not.toMatch(/bearer/i);
    const foreign = records.requests.filter((u) => !u.startsWith('about:') && !u.startsWith('data:') && !u.startsWith(studio.url));
    expect(foreign).toEqual([]);
    for (const u of records.requests.filter((x) => x.startsWith(studio.url))) expect(u, 'only signed render files').toMatch(/\/v1\/renders\/[\w-]+\/output\?.*expires=\d+&sig=/);
  }

  it('VIEW-01 player: poster, play, frame scrubber, step, scene jump, the variants side by side, request changes and approve', async () => {
    const { page, context, records, mount } = await openHost(browser, admin);
    const { frame } = await mount('player', 'get_render_output', { renderId, includePoster: false });
    await frame.getByRole('heading', { level: 1, name: 'Render of launch-teaser' }).waitFor();
    // Both variants, on one set of controls.
    await frame.waitForFunction(() => document.querySelectorAll('video').length === 2 && [...document.querySelectorAll('video')].every((v) => v.readyState >= 1 && v.poster.includes('file=poster.png')));
    expect(await frame.locator('figcaption').allTextContents()).toEqual(['vertical · 360 × 640', 'square · 360 × 360']);
    await frame.getByRole('button', { name: 'Play' }).click();
    await frame.waitForFunction(() => document.querySelector('video')!.currentTime > 0.2);
    await frame.getByRole('button', { name: 'Pause' }).click();
    const scrub = frame.getByRole('slider', { name: 'Frame' });
    await scrub.focus();
    await page.keyboard.press('End');
    await frame.getByText('frame 120 of 120 · cta').waitFor();
    await page.keyboard.press('ArrowLeft');
    await frame.getByText('0:03.28 · frame 119 of 120 · cta').waitFor();
    await frame.getByRole('button', { name: 'Next frame' }).click();
    await frame.getByText('frame 120 of 120').waitFor();
    // Every variant shows the same frame: the middle of frame 119 (0-based), at 30 fps.
    const times = await frame.evaluate(() => [...document.querySelectorAll('video')].map((v) => v.currentTime));
    for (const t of times) expect(t).toBeCloseTo(119.5 / 30, 3);
    await frame.getByRole('navigation', { name: 'Scenes' }).getByRole('button', { name: /^hook/ }).click();
    await frame.getByText('0:00.00 · frame 1 of 120 · hook').waitFor();
    await scrub.press('ArrowRight');
    await scrub.press('ArrowRight');
    await frame.getByRole('heading', { level: 2, name: 'Quality checks' }).waitFor();
    await frame.getByText('Decodes from start to end').waitFor();
    expect(await axe(frame)).toEqual([]);

    // The note opens on request only.
    expect(await frame.getByLabel('What should change').isVisible()).toBe(false);
    await frame.getByRole('button', { name: 'Request changes' }).click();
    await frame.getByLabel('What should change').fill('Make the headline larger');
    await frame.getByRole('button', { name: 'Send to the agent' }).click();
    await frame.getByText('Sent to the agent.').waitFor();
    expect(records.messages.at(-1)!.content[0]!.text).toBe(`Please change render ${renderId} of project launch-teaser at 0:00.02 (frame 3, scene "hook"): Make the headline larger`);
    await frame.getByRole('button', { name: 'Approve' }).click();
    await frame.getByText('Approved. The agent has the go-ahead.').waitFor();
    expect(records.messages.at(-1)!.content[0]!.text).toBe(`I approve render ${renderId} of project launch-teaser for delivery.`);
    expect(records.contexts).toHaveLength(1);
    expect(await cspViolations(frame)).toEqual([]);
    clean(records);
    await context.close();
  }, 60_000);

  it('VIEW-02 storyboard: scenes with timings and thumbnails; approve calls approve_render_plan and hands the agent the token; a read key is refused by the server', async () => {
    for (const [client, key] of [[admin, 'admin'], [reader, 'read']] as const) {
      const { context, records, mount } = await openHost(browser, client, { colorScheme: 'dark', width: 390 });
      const { frame, result } = await mount('storyboard', 'plan_render', { projectId: 'launch-teaser' });
      await frame.getByRole('heading', { level: 1, name: 'Launch teaser' }).waitFor();
      await frame.getByText('0:00.00 – 0:02.00 · 2.00 s · 60 frames').waitFor();
      await frame.getByRole('img', { name: /^Scene hook, frame \d+$/ }).waitFor();
      await frame.getByRole('img', { name: /^Scene cta, frame \d+$/ }).waitFor();
      expect(await axe(frame)).toEqual([]);
      await frame.getByRole('button', { name: 'Approve this plan' }).click();
      const planId = JSON.parse((result.content[0] as { text: string }).text).planId;
      if (key === 'admin') {
        await frame.getByText('Approved. The agent has the go-ahead.').waitFor();
        expect(records.calls.map((c) => [c.name, c.isError])).toEqual([['approve_render_plan', false]]);
        expect(records.messages.at(-1)!.content[0]!.text).toMatch(new RegExp(`^I approve this render plan: plan ${planId} of project launch-teaser .*approvalToken: "rap\\.[0-9a-f]{24}\\.\\d+\\.[\\w-]+"`));
      } else {
        await frame.getByText('Not approved: this API key lacks the "approve" scope needed by approve_render_plan').waitFor();
        // The view asked; the server checked the key's scope and said no. Nothing reached the chat.
        expect(records.calls).toEqual([{ name: 'approve_render_plan', arguments: { projectId: 'launch-teaser', planId }, isError: true }]);
        expect(records.messages).toEqual([]);
      }
      expect(await cspViolations(frame)).toEqual([]);
      clean(records);
      await context.close();
    }
  }, 60_000);

  it('VIEW-03 render progress: per scene, cancel with a confirmation; a finished render shows its player', async () => {
    const { context, records, mount } = await openHost(browser, admin);
    const { frame } = await mount('render-progress', 'render_project', { projectId: 'lobby-loop' });
    await frame.getByRole('heading', { level: 1, name: 'Render of lobby-loop' }).waitFor();
    await frame.getByRole('progressbar', { name: /^hook \d+ %$/ }).waitFor();
    await frame.getByRole('progressbar', { name: /^cta 0 %$/ }).waitFor();
    await frame.getByText('running', { exact: false }).first().waitFor();
    expect(await axe(frame)).toEqual([]);
    await frame.getByRole('button', { name: 'Cancel render' }).click();
    await frame.getByRole('button', { name: 'Keep rendering' }).waitFor();
    await frame.getByRole('button', { name: 'Cancel now' }).click();
    await frame.getByText('Cancelled').waitFor();
    expect(records.calls.filter((c) => c.name === 'cancel_job')).toHaveLength(1);
    await context.close();

    const two = await openHost(browser, admin, { width: 390 });
    const done = await two.mount('render-progress', 'preview_scene', { projectId: 'launch-teaser', sceneId: 'cta' });
    await done.frame.getByRole('heading', { level: 1, name: 'Preview of launch-teaser' }).waitFor();
    await done.frame.getByText('Succeeded').waitFor({ timeout: 60_000 });
    await done.frame.waitForFunction(() => document.querySelector('video')?.readyState! >= 1);
    // One scene previewed: one row; the preview's approve plans and approves the final render.
    expect(await done.frame.getByRole('progressbar').count()).toBe(1);
    await done.frame.getByRole('button', { name: 'Approve and plan the render' }).click();
    await done.frame.getByText('Approved. The agent has the go-ahead.').waitFor();
    expect(two.records.calls.map((c) => c.name)).toEqual(expect.arrayContaining(['get_project', 'get_job', 'get_render_output', 'plan_render', 'approve_render_plan']));
    expect(await axe(done.frame)).toEqual([]);
    expect(await cspViolations(done.frame)).toEqual([]);
    clean(records);
    clean(two.records);
    await two.context.close();
  }, 120_000);

  it('VIEW-04 QA report: what blocks the render, by scene, and the newest render\'s checks', async () => {
    const { context, records, mount } = await openHost(browser, admin, { colorScheme: 'dark' });
    const { frame } = await mount('qa-report', 'validate_project', { projectId: 'launch-teaser' });
    await frame.getByRole('heading', { level: 1, name: 'QA report: Launch teaser' }).waitFor();
    await frame.getByText('Ready to render').waitFor();
    await frame.getByRole('heading', { level: 2, name: /^Newest (render|preview): / }).waitFor();
    await frame.getByText('Decodes from start to end').waitFor();
    expect(await axe(frame)).toEqual([]);
    expect(await cspViolations(frame)).toEqual([]);
    clean(records);
    await context.close();
  }, 60_000);
});
