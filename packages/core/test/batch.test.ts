import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveTools, run } from '@renderweld/media-pipeline';
import { PluginRegistry, RenderWeldService, createMemoryRepositories, runWithRequest, type ApiError, type JobRecord } from '../src/index';
import { fakeEngine, tempDir } from './helpers';

/**
 * render_batch (#308): one render of a template per row, in the service with the fake html engine (FFmpeg colour
 * sources, no browser), one render at a time.
 *
 * BAT-1 inline rows: one job per row (priority batch, batchRow), the scenes every row shares rendered once and
 *       reused by the scene clip cache (rows that differ in one scene render only that scene), batch.completed
 *       once with the counts, get_batch pages the rows, get_batch_outputs gives signed links.
 * BAT-2 a stored CSV: columns name the variables, an empty cell takes the default; an unknown column or a value
 *       that does not fit is refused with its path and nothing is queued.
 * BAT-3 limits: more rows than render.batch.maxRows refused before anything is queued; a row refused while
 *       queueing cancels the rows already queued and leaves no batch.
 * BAT-4 cancel_batch: the rows still queued or running are cancelled; the batch ends cancelled (batch.completed once).
 * BAT-5 a URL source: imported through the asset store's URL import (refused for a loopback address by default;
 *       read like a stored data file where a test server may be fetched).
 */
const { dir, cleanup } = tempDir('renderweld-batch-');
afterAll(cleanup);

const engineOpts: { cacheable: boolean; delayPerFrameMs?: number } = { cacheable: true };
const html = fakeEngine('html', engineOpts);
let svc: RenderWeldService;
let red: string;
const events: Array<{ type: string; data: Record<string, any> }> = [];

const template = (projectId: string, logo: string) => ({
  schemaVersion: '0.2',
  projectId,
  title: 'Offer for {{name}}',
  output: { width: 160, height: 288, fps: 30, format: 'mp4' },
  variables: {
    name: { type: 'text', default: 'Ada', maxChars: 40 },
    price: { type: 'number', default: 9 },
    logo: { type: 'asset', default: logo },
  },
  assets: [{ id: 'logo', uri: '{{logo}}', mediaType: 'image', license: { name: 'CC0-1.0', redistributable: true } }],
  scenes: [
    { id: 'intro', engine: 'html', template: 'html-title', durationFrames: 30, props: { headline: 'Welcome' } },
    { id: 'offer', engine: 'html', template: 'html-title', durationFrames: 30, props: { headline: 'Hi {{name}}', kicker: '{{price}} EUR' } },
    { id: 'outro', engine: 'html', template: 'html-title', durationFrames: 30, props: { headline: 'See you', logo: { asset: 'logo' } } },
  ],
});

function refusal(e: unknown) {
  const err = e as ApiError;
  return { code: err.code, status: err.status, message: err.message, details: (err.details ?? {}) as Record<string, any> };
}
const batchEvents = (id: string) => events.filter((e) => e.type === 'batch.completed' && e.data.batch.id === id);
async function eventFor(id: string) {
  for (let i = 0; i < 100 && batchEvents(id).length === 0; i++) await new Promise((r) => setTimeout(r, 50));
  return batchEvents(id);
}
async function jobsOf(batchId: string): Promise<JobRecord[]> {
  return (await svc.repos.jobs.list({ batchId })).sort((a, b) => (a.params.batchRow as number) - (b.params.batchRow as number));
}

beforeAll(async () => {
  svc = await RenderWeldService.create(new PluginRegistry().registerEngine(html), { repositories: createMemoryRepositories(), dataDir: join(dir, 'data'), configSources: { env: { RENDERWELD_LICENCE_MODE: 'off' } } });
  const emit = svc.webhooks.emit.bind(svc.webhooks);
  svc.webhooks.emit = (type, data, opts) => {
    events.push({ type, data: typeof data === 'function' ? {} : (data as Record<string, any>) });
    emit(type, data, opts);
  };
  const file = join(dir, 'red.png');
  await run(resolveTools().ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xff0000:s=64x64', '-frames:v', '1', file], 'fixture');
  red = (await svc.uploadAsset(await readFile(file), { filename: 'red.png' })).asset.id;
  await svc.createProject(template('promo', red));
}, 60_000);
afterAll(async () => {
  await svc.jobs.shutdown(0);
  await svc.stop();
});

describe('BAT render_batch (#308)', () => {
  it('BAT-1 renders every row; scenes the rows share are rendered once; batch.completed once; rows and outputs', async () => {
    html.renders.length = 0;
    const { batch } = await svc.renderBatch('promo', { rows: [{ name: 'Lin' }, { name: 'Grace', price: 12 }, { name: 'Lin' }] });
    expect(batch).toMatchObject({ projectId: 'promo', projectVersion: 1, status: 'running', rows: 3, source: { kind: 'inline' }, options: { priority: 'batch' } });
    const jobs = await jobsOf(batch.id);
    expect(jobs.map((j) => [j.params.batchRow, j.priority, j.params.values])).toEqual([
      [0, 'batch', { name: 'Lin', price: 9, logo: `asset://${red}` }],
      [1, 'batch', { name: 'Grace', price: 12, logo: `asset://${red}` }],
      [2, 'batch', { name: 'Lin', price: 9, logo: `asset://${red}` }],
    ]);
    for (const j of jobs) expect((await svc.waitForJob(j.id, 60)).status).toBe('succeeded');
    // Clip cache (D-161): row 1 differs from row 0 in one scene and renders only that scene; row 2 equals row 0.
    expect(html.renders.map((s) => `${s.id}:${s.props.headline}`)).toEqual(['intro:Welcome', 'offer:Hi Lin', 'outro:See you', 'offer:Hi Grace']);
    const done = await Promise.all(jobs.map((j) => svc.getJob(j.id)));
    expect(done.map((j) => (j.result as { clipCache?: { reused: number; rendered: number } }).clipCache)).toMatchObject([
      { reused: 0, rendered: 3 },
      { reused: 2, rendered: 1 },
      { reused: 3, rendered: 0 },
    ]);
    // batch.completed from the last row's job event (not from a read), once.
    const sent = await eventFor(batch.id);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.data).toMatchObject({ batch: { id: batch.id, status: 'completed', rows: 3, counts: { succeeded: 3, failed: 0, cancelled: 0 }, progress: 1 }, links: { batch: expect.stringContaining(`/v1/batches/${batch.id}`) } });
    const first = await svc.getBatch(batch.id, { limit: 2 });
    expect(first.batch).toMatchObject({ status: 'completed', counts: { succeeded: 3 } });
    expect(first.rows.map((r) => [r.row, r.jobId, r.status])).toEqual([
      [0, jobs[0]!.id, 'succeeded'],
      [1, jobs[1]!.id, 'succeeded'],
    ]);
    expect(first.nextCursor).toBe('2');
    const next = await svc.getBatch(batch.id, { limit: 2, cursor: first.nextCursor });
    expect(next.rows.map((r) => r.row)).toEqual([2]);
    expect(next.nextCursor).toBeNull();
    await expect(svc.getBatch(batch.id, { cursor: '7' })).rejects.toMatchObject({ code: 'bad_request' });
    const outs = await svc.batchOutputs(batch.id);
    expect(outs.outputs).toHaveLength(3);
    for (const o of outs.outputs) expect(o).toMatchObject({ status: 'succeeded', renderId: expect.stringMatching(/^run_/), format: 'mp4', downloadUrl: expect.stringContaining('sig='), downloadUrlExpiresAt: expect.any(String) });
    // Reading it again sends nothing more.
    await svc.getBatch(batch.id);
    expect(batchEvents(batch.id)).toHaveLength(1);
    expect((await svc.listBatches({ projectId: 'promo' })).batches.map((b) => b.id)).toContain(batch.id);
  }, 120_000);

  it('BAT-2 rows from a stored CSV; an unknown column or a bad value is refused at its path, nothing queued', async () => {
    const csv = (await svc.uploadAsset(Buffer.from('name,price\nMo,15\n,7\n'), { filename: 'rows.csv' })).asset.id;
    const { batch } = await svc.renderBatch('promo', { dataAsset: csv });
    expect(batch.source).toEqual({ kind: 'asset', asset: csv });
    const jobs = await jobsOf(batch.id);
    expect(jobs.map((j) => j.params.values)).toEqual([
      { name: 'Mo', price: 15, logo: `asset://${red}` },
      { name: 'Ada', price: 7, logo: `asset://${red}` },
    ]);
    for (const j of jobs) await svc.waitForJob(j.id, 60);

    const before = (await svc.repos.jobs.list()).length;
    const typo = (await svc.uploadAsset(Buffer.from('name,prize\nMo,15\n'), { filename: 'typo.csv' })).asset.id;
    const e1 = refusal(await svc.renderBatch('promo', { dataAsset: typo }).catch((e) => e));
    expect(e1).toMatchObject({ code: 'invalid_manifest', status: 422 });
    expect(e1.details.issues).toEqual([{ path: 'dataAsset.columns.1', message: expect.stringContaining('column "prize" names no variable') }]);
    const bad = (await svc.uploadAsset(Buffer.from('name,price\nMo,15\nJo,cheap\n'), { filename: 'bad.csv' })).asset.id;
    const e2 = refusal(await svc.renderBatch('promo', { dataAsset: bad }).catch((e) => e));
    expect(e2.details.issues).toEqual([expect.objectContaining({ path: 'rows.1.price', message: expect.stringContaining('expected a number') })]);
    const e3 = refusal(await svc.renderBatch('promo', { rows: [{ name: 'x'.repeat(41) }, { nme: 'typo' }] }).catch((e) => e));
    expect(e3.details.issues.map((i: { path: string }) => i.path)).toEqual(['rows.0.name', 'rows.1.nme']);
    expect(refusal(await svc.renderBatch('promo', { rows: [], url: 'https://example.com/x.csv' }).catch((e) => e)).code).toBe('bad_request');
    expect((await svc.repos.jobs.list()).length).toBe(before);
  }, 120_000);

  it('BAT-3 over render.batch.maxRows: refused before anything is queued; a row refused while queueing cancels the queued rows', async () => {
    const before = (await svc.repos.jobs.list()).length;
    const batches = (await svc.listBatches()).batches.length;
    await svc.updateConfig({ 'render.batch.maxRows': 2 });
    try {
      const e = refusal(await svc.renderBatch('promo', { rows: [{}, {}, {}] }).catch((x) => x));
      expect(e).toMatchObject({ code: 'render_limit_exceeded', status: 422, details: { limits: [{ limit: 'render.batch.maxRows', max: 2, actual: 3 }] } });
      expect((await svc.repos.jobs.list()).length).toBe(before);
    } finally {
      await svc.updateConfig({ 'render.batch.maxRows': null });
    }
    // Row 1 names an asset that is not in the store: refused by the render's validation after row 0 was queued.
    engineOpts.delayPerFrameMs = 60;
    try {
      const e = refusal(await svc.renderBatch('promo', { rows: [{ name: 'Slow' }, { logo: 'ast-0000000000000000' }] }).catch((x) => x));
      expect(e).toMatchObject({ status: 422, details: { row: 1 } });
      expect(e.message).toMatch(/^row 1: .*\(the 1 row already queued were cancelled\)$/);
      const queued = (await svc.repos.jobs.list()).filter((j) => j.type === 'render').slice(0, 1);
      expect(queued[0]!.params).toMatchObject({ batchRow: 0, values: { name: 'Slow' } });
      expect((await svc.waitForJob(queued[0]!.id, 60)).status).toBe('cancelled');
      expect((await svc.listBatches()).batches.length).toBe(batches);
      await expect(svc.getBatch(queued[0]!.params.batchId as string)).rejects.toMatchObject({ code: 'not_found' });
    } finally {
      engineOpts.delayPerFrameMs = undefined;
    }
  }, 120_000);

  it('BAT-4 cancel_batch cancels the rows not finished; the batch ends cancelled, batch.completed once', async () => {
    engineOpts.delayPerFrameMs = 60;
    try {
      const { batch } = await svc.renderBatch('promo', { rows: [{ name: 'C1' }, { name: 'C2' }, { name: 'C3' }] });
      const r = await svc.cancelBatch(batch.id);
      expect(r.batch.cancelRequestedAt).toEqual(expect.any(String));
      for (const j of await jobsOf(batch.id)) expect((await svc.waitForJob(j.id, 60)).status).toBe('cancelled');
      const sent = await eventFor(batch.id);
      expect(sent).toHaveLength(1);
      expect(sent[0]!.data.batch).toMatchObject({ status: 'cancelled', counts: { cancelled: 3, succeeded: 0 } });
      expect((await svc.getBatch(batch.id)).batch.status).toBe('cancelled');
      // Cancelling again changes nothing.
      expect((await svc.cancelBatch(batch.id)).batch.status).toBe('cancelled');
      expect(batchEvents(batch.id)).toHaveLength(1);
    } finally {
      engineOpts.delayPerFrameMs = undefined;
    }
  }, 120_000);

  it('BAT-5 a URL source is imported through the URL import: a loopback address is refused; a fetched CSV is read like a stored one', async () => {
    let fetched = 0;
    const http = createServer((_req, res) => {
      fetched++;
      res.writeHead(200, { 'content-type': 'text/csv' }).end('name\nUrl Row\n');
    });
    await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/rows.csv`;
    const local = await RenderWeldService.create(new PluginRegistry().registerEngine(fakeEngine('html')), {
      repositories: createMemoryRepositories(),
      dataDir: join(dir, 'data-url'),
      configSources: { env: { RENDERWELD_LICENCE_MODE: 'off' } },
      allowInsecureFetchForTests: true,
    });
    try {
      const before = (await svc.repos.jobs.list()).length;
      for (const u of [url, `https://127.0.0.1:${(http.address() as AddressInfo).port}/rows.csv`]) {
        expect(refusal(await svc.renderBatch('promo', { url: u }).catch((e) => e))).toMatchObject({ code: 'url_not_allowed', status: 400 });
      }
      expect((await svc.repos.jobs.list()).length).toBe(before);
      await local.createProject(template('promo', (await local.uploadAsset(await readFile(join(dir, 'red.png')), { filename: 'red.png' })).asset.id));
      // A key with render but not write may not store the file (add_asset_from_url needs write): refused before the fetch.
      const asKey = (scopes: string[]) => ({ requestId: 'r', via: 'mcp' as const, auth: { keyId: 'key_b', name: 'b', scopes: scopes as never } });
      const assetsBefore = (await local.listAssets()).assets.length;
      const denied = refusal(await runWithRequest(asKey(['read', 'render']), () => local.renderBatch('promo', { url })).catch((e) => e));
      expect(denied).toMatchObject({ code: 'forbidden', status: 403, details: { scope: 'write' } });
      expect(denied.message).toContain('"write" scope');
      expect(fetched).toBe(0);
      expect((await local.listAssets()).assets.length).toBe(assetsBefore);
      const { batch } = await runWithRequest(asKey(['read', 'write', 'render']), () => local.renderBatch('promo', { url }));
      expect(fetched).toBe(1);
      expect(batch.source).toMatchObject({ kind: 'url', url, asset: expect.stringMatching(/^ast-/) });
      const [job] = await local.repos.jobs.list({ batchId: batch.id });
      expect(job!.params.values).toMatchObject({ name: 'Url Row' });
      await local.waitForJob(job!.id, 60);
    } finally {
      await local.jobs.shutdown(0);
      await local.stop();
      http.close();
    }
  }, 120_000);
});
