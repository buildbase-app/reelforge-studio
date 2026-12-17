/**
 * Screenshots of Settings, brand kits (#296) for docs/proofs/dashboard/: the list and one kit, desktop 1440 px and
 * mobile 390 px, light and dark, device scale factor 2. Everything shown is real: kits created over the API, with
 * an SVG logo uploaded to the asset store (stored sanitised) and one archived kit.
 *
 *   RENDERWELD_CHROMIUM_PATH=... pnpm --filter @renderweld/dashboard screenshots:brand-kits [outDir]
 */
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, type Page } from 'playwright';
import { fakeEngine } from '../../../packages/core/test/helpers';
import { startStudio } from '../test/harness';

const executablePath = process.env.RENDERWELD_CHROMIUM_PATH;
if (!executablePath) throw new Error('set RENDERWELD_CHROMIUM_PATH');
const out = resolve(process.argv[2] ?? join(import.meta.dirname, '..', '..', '..', 'docs', 'proofs', 'dashboard'));
mkdirSync(out, { recursive: true });

const studio = await startStudio([fakeEngine('html')]);
const { call } = studio;
const must = async (r: Promise<{ status: number; json: any }>, what: string) => {
  const x = await r;
  if (x.status >= 300) throw new Error(`${what}: ${x.status} ${JSON.stringify(x.json)}`);
  return x.json;
};
const upload = async (name: string, svg: string) => {
  const form = new FormData();
  form.set('file', new Blob([svg], { type: 'image/svg+xml' }), name);
  form.set('license', JSON.stringify({ name: 'user-provided', redistributable: false }));
  const r = await fetch(`${studio.url}/v1/assets`, { method: 'POST', headers: { authorization: `Bearer ${studio.keys.admin}` }, body: form });
  if (r.status !== 201) throw new Error(`upload ${name}: ${r.status}`);
  return ((await r.json()) as { asset: { id: string } }).asset.id;
};
// A plain wordmark: a pine-tree glyph and the name, one colour each way.
const wordmark = (ink: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 136 40" width="136" height="40"><path d="M14 4 L26 22 H19 L28 34 H0 L9 22 H2 Z" fill="${ink}"/><text x="36" y="29" font-family="Georgia, serif" font-size="24" fill="${ink}">Fernhill</text></svg>`;
const onLight = await upload('fernhill-on-light.svg', wordmark('#1d2a24'));
const onDark = await upload('fernhill-on-dark.svg', wordmark('#f4f1ea'));
const fernhill = await must(
  call('POST', '/v1/brand-kits', {
    name: 'Fernhill Outdoor',
    description: 'Hiking and camping gear. Spring 2027 campaign: calm, practical, outdoors light.',
    theme: { colors: { background: '#f4f1ea', surface: '#ffffff', text: '#1d2a24', mutedText: '#4a5a52', accent: '#2f6b4f', accent2: '#c8553d' }, fontFamily: 'Georgia, serif', headingWeight: 600 },
    logos: { onLight: { asset: onLight, safeSpace: 0.5 }, onDark: { asset: onDark, safeSpace: 0.5 } },
    voice: { provider: 'elevenlabs', voiceId: 'fernhill-narrator', tone: 'calm', notes: 'Second person, plain words, no exclamation marks.' },
    glossary: [{ term: 'Fernhill', spoken: 'fern hill' }, { term: 'TrailDry' }],
    musicMood: 'Warm acoustic guitar, 90 to 100 bpm, no vocals',
    endCard: { template: 'cta-end-card', durationSeconds: 3, props: { headline: 'Gear for the long way round', action: 'fernhill.example', mark: { asset: 'brand-logo' } } },
    watermark: { corner: 'bottom-right', size: 9 },
    rules: { allowedColors: ['#f4f1ea', '#ffffff', '#1d2a24', '#4a5a52', '#2f6b4f', '#c8553d'], minLogoSize: 8, requireEndCard: true, bannedWords: ['cheap', 'best ever'], maxFontFamilies: 2 },
  }),
  'fernhill'
);
await must(call('PATCH', `/v1/brand-kits/${fernhill.brandKit.id}`, { rules: { strict: true } }), 'fernhill v2');
await must(call('POST', '/v1/brand-kits', { name: 'Northline Coffee', theme: { colors: { background: '#17130f', surface: '#231d17', text: '#f3ede4', mutedText: '#c4b8a8', accent: '#d9a441' } }, rules: { minContrast: 7 } }), 'northline');
const old = await must(call('POST', '/v1/brand-kits', { name: 'Fernhill, winter 2026' }), 'old');
await must(call('POST', `/v1/brand-kits/${old.brandKit.id}/archive`), 'archive');

const browser = await chromium.launch({ executablePath });
async function session(viewport: { width: number; height: number }, colorScheme: 'light' | 'dark'): Promise<Page> {
  const context = await browser.newContext({ viewport, colorScheme, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await page.goto(`${studio.url}/dashboard/`);
  await page.getByLabel('API key').fill(studio.keys.admin);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('heading', { level: 1, name: 'Jobs' }).waitFor();
  return page;
}
for (const [name, viewport] of [['desktop', { width: 1440, height: 900 }], ['mobile', { width: 390, height: 844 }]] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    const page = await session(viewport, scheme);
    await page.goto(`${studio.url}/dashboard/#/settings/brand-kits`);
    await page.locator('.panel-table tbody tr').first().waitFor();
    await page.getByLabel('Show archived').check();
    await page.getByText('Fernhill, winter 2026').waitFor();
    await page.screenshot({ path: join(out, `settings-brand-kits-${name}-${scheme}.png`), fullPage: true });
    await page.goto(`${studio.url}/dashboard/#/settings/brand-kits/${fernhill.brandKit.id}`);
    await page.locator('.bk-frame image[href^="blob:"]').waitFor();
    await page.locator('.bk-logo-tile image[href^="blob:"]').nth(1).waitFor();
    await page.screenshot({ path: join(out, `settings-brand-kit-${name}-${scheme}.png`), fullPage: true });
    await page.context().close();
  }
}
await browser.close();
await studio.stop();
console.log(`wrote 8 screenshots to ${out}`);
