import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { fakeEngine } from '../../../packages/core/test/helpers';
import { startStudio } from './harness';

/**
 * Settings, brand kits (#296) in a real browser against a real studio: the list (archived on request) and one kit
 * (end frame in its colours, palette, rules, logo, version select). A kit name full of markup shows as text and
 * runs nothing; kit colours reach the page only as SVG fills; a read key sees kits with no edit hint; axe-core 0
 * violations in light, dark and at 360 px; no CSP violation, no request to another origin.
 */
const executablePath = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(executablePath && existsSync(executablePath));
const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cf00000301010018dd8db00000000049454e44ae426082',
  'hex'
);
const EVIL = '<img src=x onerror="window.__pwned=1">Acme <b>bold</b>';

describe.runIf(hasBrowser)('dashboard: brand kits', () => {
  let studio: Awaited<ReturnType<typeof startStudio>>;
  let browser: Browser;
  let acme = '';
  let evil = '';

  beforeAll(async () => {
    studio = await startStudio([fakeEngine('html')]);
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(PNG)], { type: 'image/png' }), 'acme-light.png');
    form.set('license', JSON.stringify({ name: 'user-provided', redistributable: false }));
    const up = await fetch(`${studio.url}/v1/assets`, { method: 'POST', headers: { authorization: `Bearer ${studio.keys.admin}` }, body: form });
    const logo = ((await up.json()) as { asset: { id: string } }).asset.id;
    const kit = await studio.call('POST', '/v1/brand-kits', {
      name: 'Acme',
      description: 'Acme outdoor gear, spring campaign',
      theme: { colors: { background: '#f4f1ea', surface: '#ffffff', text: '#1d2a24', mutedText: '#4a5a52', accent: '#2f6b4f', accent2: '#c8553d' }, fontFamily: 'Georgia, serif' },
      logos: { onLight: { asset: logo, safeSpace: 0.5 } },
      voice: { provider: 'elevenlabs', voiceId: 'v-acme', tone: 'calm', notes: 'Plain words.' },
      glossary: [{ term: 'Acme', spoken: 'ack-mee' }],
      musicMood: 'Acoustic, 90 bpm',
      watermark: { corner: 'bottom-right', size: 9 },
      rules: { bannedWords: ['cheap'], requireEndCard: true, minLogoSize: 8, allowedColors: ['#f4f1ea', '#ffffff', '#1d2a24', '#4a5a52', '#2f6b4f', '#c8553d'] },
    });
    expect(kit.status, JSON.stringify(kit.json)).toBe(201);
    acme = kit.json.brandKit.id;
    expect((await studio.call('PATCH', `/v1/brand-kits/${acme}`, { rules: { bannedWords: ['cheap', 'best ever'] } })).status).toBe(200);
    const bad = await studio.call('POST', '/v1/brand-kits', { name: EVIL, description: '<script>window.__pwned=2</script>' });
    expect(bad.status).toBe(201);
    evil = bad.json.brandKit.id;
    const old = await studio.call('POST', '/v1/brand-kits', { name: 'Old campaign' });
    expect((await studio.call('POST', `/v1/brand-kits/${old.json.brandKit.id}/archive`)).status).toBe(200);
    browser = await chromium.launch({ executablePath });
  }, 180_000);

  afterAll(async () => {
    await browser?.close();
    await studio?.stop();
  });

  async function open(colorScheme: 'light' | 'dark' = 'light', viewport = { width: 1280, height: 900 }) {
    const context = await browser.newContext({ colorScheme, viewport });
    await context.addInitScript(() => {
      const w = window as unknown as { __csp: string[] };
      w.__csp = [];
      document.addEventListener('securitypolicyviolation', (e) => w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    const page = await context.newPage();
    const requests: string[] = [];
    page.on('request', (r) => requests.push(r.url()));
    return { context, page, requests };
  }
  async function signIn(page: Page, key: string) {
    await page.goto(`${studio.url}/dashboard`);
    await page.getByLabel('API key').fill(key);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('heading', { level: 1, name: 'Jobs' }).waitFor();
  }
  async function axe(page: Page) {
    await page.evaluate(axeSource);
    return page.evaluate(async () => {
      const r = await (window as unknown as { axe: { run(ctx: Document, o: object): Promise<{ violations: Array<{ id: string; nodes: Array<{ target: unknown }> }> }> } }).axe.run(document, { resultTypes: ['violations'] });
      return r.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }));
    });
  }
  async function checkClean(page: Page, context: BrowserContext, requests: string[]) {
    expect(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).toEqual([]);
    expect(requests.filter((u) => !u.startsWith(studio.url) && !u.startsWith('blob:') && !u.startsWith('data:'))).toEqual([]);
    for (const u of requests) expect(u).not.toContain('rf_');
  }
  const go = async (page: Page, hash: string, h1: string | RegExp) => {
    await page.goto(`${studio.url}/dashboard/#/${hash}`);
    await page.getByRole('heading', { level: 1, name: h1 }).waitFor();
  };

  it('lists the kits, archived on request, and shows one kit: end frame, palette, rules, logo and older versions', async () => {
    const { context, page, requests } = await open('light');
    await signIn(page, studio.keys.admin);
    await go(page, 'settings/brand-kits', 'Settings');
    await page.getByRole('link', { name: 'Brand kits' }).and(page.locator('[aria-current="page"]')).waitFor();
    const table = page.getByRole('region', { name: 'Brand kits' });
    await table.getByRole('link', { name: 'Acme', exact: true }).waitFor();
    expect(await table.locator('tbody tr').count()).toBe(2);
    expect(await table.getByText('Old campaign').count()).toBe(0);
    await page.getByLabel('Show archived').check();
    await table.getByText('Old campaign').waitFor();
    await table.getByText('Archived').waitFor();
    expect(await table.locator('tbody tr').count()).toBe(3);
    expect(await axe(page), 'brand kits').toEqual([]);

    await table.getByRole('link', { name: 'Acme', exact: true }).click();
    await page.getByRole('heading', { level: 1, name: 'Acme' }).waitFor();
    await page.getByText('Version 2 of 2').waitFor();
    // The end frame draws with the kit's colours, as SVG fills; its logo loads through the API.
    const frame = page.getByRole('img', { name: /Acme in its own colours: text on background 13\.\d to 1/ });
    await frame.waitFor();
    expect(await frame.locator('rect').first().getAttribute('fill')).toBe('#f4f1ea');
    await expect.poll(() => frame.locator('image').getAttribute('href')).toMatch(/^blob:/);
    const palette = page.getByRole('region', { name: 'Palette' }).or(page.locator('section[aria-labelledby="bk-pal-h"]'));
    for (const hex of ['#f4f1ea', '#2f6b4f', '#c8553d']) await palette.getByText(hex, { exact: true }).first().waitFor();
    const rules = page.locator('section[aria-labelledby="bk-rules-h"]');
    await rules.getByText('cheap, best ever').waitFor();
    await rules.getByText('Warnings', { exact: true }).waitFor();
    await page.getByRole('img', { name: 'For light backgrounds logo' }).waitFor();
    await page.getByText(`"brandKit": { "id": "${acme}" }`).waitFor();
    expect(await axe(page), 'brand kit').toEqual([]);
    // Version 1 from the select: the old banned words.
    await page.getByLabel('Version').selectOption('1');
    await page.getByText('Version 1 of 2').waitFor();
    await rules.getByText('cheap', { exact: true }).waitFor();
    expect(await page.evaluate(() => document.querySelectorAll('[style]').length)).toBe(0);
    await checkClean(page, context, requests);
    await context.close();
  }, 120_000);

  it('a kit name and description full of markup show as text and run nothing', async () => {
    const { context, page, requests } = await open('dark');
    await signIn(page, studio.keys.read);
    await go(page, `settings/brand-kits/${evil}`, EVIL);
    await page.getByText('<script>window.__pwned=2</script>').waitFor();
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    expect(await page.locator('main img, main b, main script').count()).toBe(0);
    // A kit with no colours falls back to the default theme, said so in the palette.
    expect(await page.getByText('From the project').count()).toBe(6);
    await page.getByText('Changing a kit needs the admin scope.').waitFor();
    expect(await axe(page), 'brand kit, dark, read key').toEqual([]);
    await go(page, 'settings/brand-kits', 'Settings');
    await page.getByRole('region', { name: 'Brand kits' }).getByRole('link', { name: EVIL }).waitFor();
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    expect(await axe(page), 'brand kits, dark, read key').toEqual([]);
    await checkClean(page, context, requests);
    await context.close();
  }, 90_000);

  it('another kit id answers with the error, and at 360 px the pages fit without sideways scrolling', async () => {
    const { context, page } = await open('light', { width: 360, height: 740 });
    await signIn(page, studio.keys.admin);
    await page.goto(`${studio.url}/dashboard/#/settings/brand-kits/bk_doesnotexist1`);
    await page.getByRole('alert').getByText(/Could not load the brand kit/).waitFor();
    for (const [hash, ready] of [
      ['settings/brand-kits', '.panel-table tbody tr'],
      [`settings/brand-kits/${acme}`, '.bk-frame'],
    ] as const) {
      await go(page, hash, /Settings|Acme/);
      await page.locator(ready).first().waitFor();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), hash).toBe(true);
      expect(await axe(page), `${hash}, 360 px`).toEqual([]);
    }
    await context.close();
  }, 90_000);
});
