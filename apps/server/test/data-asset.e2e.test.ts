import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveTools, type Tools } from '@renderweld/media-pipeline';
import { startServer, type StartedServer } from '../src/index';
import { createDefaultRegistry } from '../src/registry';
import { tempDir } from '../../../packages/core/test/helpers';
import { readPictures } from '../../../packages/media-pipeline/test/media-fixtures';
import { testDatabase } from './serverProcess';

/**
 * #434 with #437's Done-when, on the real html engine: one CSV uploaded over REST is stored once and renders as a
 * bar chart, a pie chart and a table by asset id (`dataAsset`). Every frame equals the same three charts with the
 * table written inline in `data`, and a render with one number changed differs: the file's numbers are what is drawn.
 */
const browser = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(browser && existsSync(browser));
const { dir, cleanup } = tempDir('renderweld-data-asset-e2e-');
const SIZE = { width: 360, height: 640 };
const CSV = 'Region,Revenue,Units\nNorth,1200,40\nSouth,950,31\nEast,700,22\nWest,450,15\n';
const TABLE = { columns: ['Region', 'Revenue', 'Units'], rows: [['North', 1200, 40], ['South', 950, 31], ['East', 700, 22], ['West', 450, 15]] };

describe('browser requirement', () => {
  it.runIf(process.env.RENDERWELD_REQUIRE_BROWSER === '1')('has a browser when RENDERWELD_REQUIRE_BROWSER=1', () => {
    expect(hasBrowser, 'set RENDERWELD_CHROMIUM_PATH to a Chrome Headless Shell binary').toBe(true);
  });
});

describe.skipIf(!hasBrowser)('DATA-ASSET-E2E one stored CSV as a bar chart, a pie chart and a table (#434, #437)', () => {
  let server: StartedServer;
  let key: string;
  let tools: Tools;
  let dropDb: () => Promise<void> = async () => undefined;
  const rest = (path: string, init: RequestInit = {}) => fetch(`${server.url}${path}`, { ...init, headers: { authorization: `Bearer ${key}`, ...(typeof init.body === 'string' ? { 'content-type': 'application/json' } : {}) } });

  beforeAll(async () => {
    tools = resolveTools();
    const database = await testDatabase(dir);
    dropDb = database.drop;
    // The clip cache is off so each render draws its own pixels.
    server = await startServer({ dataDir: join(dir, 'data'), port: 0, host: '127.0.0.1' }, { registry: createDefaultRegistry({}), env: { ...database.env, RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_RENDER_CLIP_CACHE_ENABLED: 'false', RENDERWELD_CHROMIUM_PATH: browser! }, quiet: true });
    key = (await server.service.keys.create('data', ['read', 'write', 'render'])).key;
  }, 60_000);
  afterAll(async () => {
    await server?.close();
    await dropDb();
    cleanup();
  });

  const scenes = (data: (cols?: string[]) => Record<string, unknown>) => [
    { id: 'bars', engine: 'html', template: 'bar-chart', durationSeconds: 3, props: { title: 'Revenue by region', ...data(), label: 'Region', value: 'Revenue', highlight: 'North', format: { prefix: '$' } } },
    { id: 'pie', engine: 'html', template: 'pie-chart', durationSeconds: 3, props: { title: 'Units by region', ...data(['Region', 'Units']), value: 'Units' } },
    { id: 'rows', engine: 'html', template: 'table', durationSeconds: 3, props: { title: 'Orders by region', ...data() } },
  ];
  const pick = (t: typeof TABLE, cols?: string[]) => (cols ? { columns: cols, rows: t.rows.map((r) => cols.map((c) => r[t.columns.indexOf(c)]!)) } : t);
  async function render(projectId: string, body: Record<string, unknown>): Promise<string> {
    const created = await rest('/v1/projects', { method: 'POST', body: JSON.stringify({ manifest: { schemaVersion: '0.2', projectId, title: projectId, output: { ...SIZE, fps: 30, format: 'mp4' }, ...body } }) });
    expect(created.status, await created.clone().text()).toBe(201);
    return projectId;
  }
  async function finished(projectId: string): Promise<string> {
    const started = await rest(`/v1/projects/${projectId}/renders`, { method: 'POST', body: '{}' });
    expect(started.status, await started.clone().text()).toBe(202);
    const { job } = await started.json();
    const done = await (await rest(`/v1/jobs/${job.id}?wait=240`)).json();
    expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
    const out = await rest(`/v1/renders/${done.result.renderId}/output`);
    const file = join(dir, `${projectId}.mp4`);
    writeFileSync(file, Buffer.from(await out.arrayBuffer()));
    return file;
  }

  it('renders the three charts from the stored CSV, frame for frame as with the table inline', async () => {
    await render('from-asset', { assets: [], scenes: scenes(() => ({ data: TABLE })) });
    const form = new FormData();
    form.set('file', new Blob([CSV], { type: 'text/csv' }), 'sales.csv');
    form.set('projectId', 'from-asset');
    form.set('assetId', 'sales');
    const up = await fetch(`${server.url}/v1/assets`, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: form });
    expect(up.status).toBe(201);
    const { manifest } = await (await rest('/v1/projects/from-asset')).json();
    const patched = await rest('/v1/projects/from-asset', { method: 'PATCH', body: JSON.stringify({ assets: manifest.assets, sources: [{ asset: 'sales', note: 'shop export' }], scenes: scenes((cols) => ({ dataAsset: { asset: 'sales', ...(cols ? { columns: cols } : {}) } })) }) });
    expect(patched.status, await patched.clone().text()).toBe(200);
    const stored = (await (await rest('/v1/projects/from-asset')).json()).manifest;
    expect(stored.scenes.map((s: { props: Record<string, unknown> }) => 'dataAsset' in s.props && !('data' in s.props))).toEqual([true, true, true]);
    const v = await (await rest('/v1/projects/from-asset/validate', { method: 'POST', body: '{}' })).json();
    expect(v.errors).toEqual([]);

    await render('inline', { scenes: scenes((cols) => ({ data: pick(TABLE, cols) })) });
    const changed = { ...TABLE, rows: TABLE.rows.map((r, i) => (i === 1 ? [r[0]!, 1100, r[2]!] : r)) };
    await render('changed', { scenes: scenes((cols) => ({ data: pick(changed, cols) })) });

    const [fromAsset, inline, other] = await Promise.all([finished('from-asset'), finished('inline'), finished('changed')]);
    const a = await readPictures(tools.ffmpeg, fromAsset, SIZE);
    const b = await readPictures(tools.ffmpeg, inline, SIZE);
    const c = await readPictures(tools.ffmpeg, other, SIZE);
    expect(a.length).toBe(270);
    expect(b.length).toBe(270);
    const differing = a.map((p, i) => (p.rgb.equals(b[i]!.rgb) ? -1 : i)).filter((i) => i >= 0);
    expect(differing, 'frames where the dataAsset render differs from the inline one').toEqual([]);
    // The changed number shows: the bar chart's frames differ once the bars are drawn.
    const barsDiffer = a.slice(0, 90).filter((p, i) => !p.rgb.equals(c[i]!.rgb)).length;
    expect(barsDiffer).toBeGreaterThan(30);
    // Each chart drew something: two thirds into each scene the frame has many colours, not a flat background.
    for (const at of [60, 150, 240]) {
      const colours = new Set<number>();
      const rgb = a[at]!.rgb;
      for (let k = 0; k < rgb.length; k += 3) colours.add((rgb[k]! << 16) | (rgb[k + 1]! << 8) | rgb[k + 2]!);
      expect(colours.size, `frame ${at}`).toBeGreaterThan(20);
    }
    if (process.env.DATA_ASSET_FRAMES) writeFileSync(join(process.env.DATA_ASSET_FRAMES, 'from-asset.mp4'), readFileSync(fromAsset));
  }, 600_000);
});
