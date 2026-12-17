/**
 * Contact images of the MCP Apps views (#354) for docs/proofs/mcp-apps/: a real studio with the real html engine
 * (needs RENDERWELD_CHROMIUM_PATH), real renders, each view in the test host (the official SDK's AppBridge, a
 * sandboxed iframe). Per view one image: a 720 px chat column in light next to a 390 px phone in dark.
 *
 *   RENDERWELD_CHROMIUM_PATH=... pnpm --filter @renderweld/dashboard screenshots:mcp-apps [outDir]
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { htmlEngine } from '@renderweld/engine-html';
import { chromium, type Frame } from 'playwright';
import { htmlReel, startStudio } from '../test/harness';
import { mcpClient, openHost } from '../test/mcp-host';

const executablePath = process.env.RENDERWELD_CHROMIUM_PATH;
if (!executablePath) throw new Error('set RENDERWELD_CHROMIUM_PATH');
const out = resolve(process.argv[2] ?? join(import.meta.dirname, '..', '..', '..', 'docs', 'proofs', 'mcp-apps'));
mkdirSync(out, { recursive: true });
const shots = mkdtempSync(join(tmpdir(), 'mcp-apps-shots-'));

const studio = await startStudio([htmlEngine()], { dashboard: false });
const size = { width: 540, height: 960, fps: 30, format: 'mp4' };
const reel = { ...htmlReel('spring-launch', 'Spring launch teaser', 3), output: size, variants: [{ id: 'vertical', width: 540, height: 960 }, { id: 'square', width: 540, height: 540 }] };
await studio.call('POST', '/v1/projects', reel);
await studio.call('POST', '/v1/projects', { ...htmlReel('lobby-loop', 'Lobby screen loop', 12), output: size });
let renderId = '';
for (const j of (await studio.call('POST', '/v1/projects/spring-launch/renders', {})).json.jobs) {
  const done = await studio.waitFor(j.id);
  if (done.status !== 'succeeded') throw new Error(JSON.stringify(done.error));
  if (j.params.variant === 'vertical') renderId = done.result.renderId;
}
const client = await mcpClient(studio.url, studio.keys.admin);
const browser = await chromium.launch({ executablePath });

type Ready = (f: Frame) => Promise<unknown>;
const views: Array<[string, string, Record<string, unknown>, Ready]> = [
  ['player', 'get_render_output', { renderId, includePoster: false }, async (f) => {
    await f.waitForFunction(() => [...document.querySelectorAll('video')].every((v) => v.readyState >= 2));
    await f.getByRole('slider', { name: 'Frame' }).focus();
    for (let i = 0; i < 40; i++) await f.getByRole('slider', { name: 'Frame' }).press('ArrowRight');
    await f.waitForTimeout(400);
  }],
  ['storyboard', 'plan_render', { projectId: 'spring-launch' }, (f) => f.waitForFunction(() => document.querySelectorAll('canvas.thumb').length === 2)],
  ['qa-report', 'validate_project', { projectId: 'spring-launch' }, (f) => f.getByText('Decodes from start to end').waitFor()],
  ['render-progress', 'render_project', { projectId: 'lobby-loop' }, (f) => f.waitForFunction(() => [...document.querySelectorAll('progress')].some((p) => p.value > 0.25), undefined, { timeout: 60_000 })],
];

for (const [view, tool, args, ready] of views) {
  const parts: string[] = [];
  for (const [scheme, width] of [['light', 720], ['dark', 390]] as const) {
    const { context, page, mount } = await openHost(browser, client, { colorScheme: scheme, width });
    const { frame, result } = await mount(view, tool, args);
    await ready(frame);
    await page.waitForTimeout(300);
    const file = join(shots, `${view}-${scheme}.png`);
    await page.locator('iframe').screenshot({ path: file });
    parts.push(file);
    // A render the progress view started is cancelled once photographed.
    const job = view === 'render-progress' ? JSON.parse((result.content[0] as { text: string }).text).job : null;
    if (job) await studio.call('POST', `/v1/jobs/${job.id}/cancel`);
    await context.close();
  }
  // Side by side on the page background, top-aligned, as one JPEG.
  const dims = parts.map((p) => {
    const b = readFileSync(p);
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  });
  const height = Math.max(...dims.map((d) => d.h));
  execFileSync('ffmpeg', [
    '-hide_banner', '-v', 'error', '-y', '-i', parts[0]!, '-i', parts[1]!,
    '-filter_complex', `[0]pad=w=iw+48:h=${height}:x=0:y=0:color=0xd9d8d3[a];[1]pad=w=iw:h=${height}:x=0:y=0:color=0xd9d8d3[b];[a][b]hstack=inputs=2,scale=iw/2:-2:flags=lanczos`,
    '-frames:v', '1', '-q:v', '3', join(out, `${view}.jpg`),
  ]);
  console.log(`${view}.jpg`);
}
await browser.close();
await client.close();
await studio.stop();
rmSync(shots, { recursive: true, force: true });
