import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUILTIN_THEMES, timeline } from '@renderweld/project-schema';
import { PluginRegistry, RenderWeldService, clipKey, createMemoryRepositories, type ClipKeyInput } from '../src/index';
import { fakeEngine, tempDir } from './helpers';

/**
 * #434 with D-152: a chart reads its table from a stored data file by asset id (`dataAsset`). Checked at the exact
 * prop path, read only from the project's own asset, resolved into `data` before a render (the engine never sees the
 * reference), parsed once per content, and part of the clip cache key through the numbers themselves.
 *
 * DA-8 with the clip cache on (#351): a render, the same render again (reused), the stored CSV replaced under the
 *      same manifest id (the chart renders again, the inline chart is reused), and a change to a row outside the
 *      chart's `rows` window (reused: the key follows the numbers the chart draws).
 */
const { dir, cleanup } = tempDir('renderweld-data-asset-');
afterAll(cleanup);

const CSV = 'Region,Revenue,Units,Note\nNorth,1200,40,best\nSouth,950,31,\nEast,700,22,new\nWest,450,15,\n';
const html = fakeEngine('html');
let svc: RenderWeldService;

const scene = (id: string, template: string, props: Record<string, unknown>) => ({ id, engine: 'html', template, durationSeconds: 4, props });
const manifest = (projectId: string, scenes: unknown[], assets: unknown[] = []) => ({
  schemaVersion: '0.2',
  projectId,
  title: 'Data',
  output: { width: 360, height: 640, fps: 30, format: 'mp4' },
  assets,
  scenes,
});

beforeAll(async () => {
  svc = await RenderWeldService.create(new PluginRegistry().registerEngine(html), { repositories: createMemoryRepositories(), dataDir: join(dir, 'data'), configSources: { env: { RENDERWELD_LICENCE_MODE: 'off' } } });
});

async function project(id: string, scenes: unknown[], csv = CSV) {
  await svc.createProject(manifest(id, [scene('placeholder', 'bar-chart', { data: { columns: ['a', 'b'], rows: [['x', 1]] } })]));
  const up = await svc.uploadAsset(Buffer.from(csv), { filename: 'sales.csv', projectId: id, assetId: 'sales' });
  const { manifest: m } = await svc.getProject(id);
  await svc.updateProject(id, { scenes, sources: [{ asset: 'sales', note: 'export from the shop' }], assets: m.assets });
  return up.asset;
}

describe('DATA-ASSET charts read a stored data file (#434)', () => {
  it('DA-1 one stored CSV feeds a bar chart, a pie chart and a table; the engine gets the table in data', async () => {
    await project('one-csv', [
      scene('bars', 'bar-chart', { title: 'Revenue by region', dataAsset: { asset: 'sales' }, label: 'Region', value: 'Revenue', highlight: 'North' }),
      scene('pie', 'pie-chart', { dataAsset: { asset: 'sales', columns: ['Region', 'Units'] }, value: 'Units' }),
      scene('rows', 'table', { dataAsset: { asset: 'sales', columns: ['Region', 'Revenue', 'Units'], rename: { Revenue: 'Revenue ($)' }, rows: { from: 1, count: 3 } } }),
    ]);
    const report = await svc.validateProject('one-csv');
    expect(report.errors).toEqual([]);
    const { job } = await svc.renderProject('one-csv');
    const done = await svc.waitForJob(job.id, 60);
    expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
    const drawn = Object.fromEntries(html.renders.map((r) => [r.id, r.props]));
    expect(drawn.bars).toMatchObject({ data: { columns: ['Region', 'Revenue', 'Units', 'Note'], rows: [['North', 1200, 40, 'best'], ['South', 950, 31, null], ['East', 700, 22, 'new'], ['West', 450, 15, null]] }, label: 'Region', value: 'Revenue' });
    expect(drawn.pie).toMatchObject({ data: { columns: ['Region', 'Units'], rows: [['North', 40], ['South', 31], ['East', 22], ['West', 15]] } });
    expect(drawn.rows).toMatchObject({ data: { columns: ['Region', 'Revenue ($)', 'Units'], rows: [['North', 1200, 40], ['South', 950, 31], ['East', 700, 22]] } });
    for (const p of Object.values(drawn)) expect(p).not.toHaveProperty('dataAsset');
    // The stored render manifest keeps the numbers it was drawn from; the project keeps the reference.
    const stored = (await svc.getRenderManifest(done.result!.renderId as string)) as { project: { scenes: Array<{ props: Record<string, unknown> }> } };
    expect(stored.project.scenes[0]!.props).toMatchObject({ data: { columns: ['Region', 'Revenue', 'Units', 'Note'] } });
    expect(stored.project.scenes[0]!.props).not.toHaveProperty('dataAsset');
    expect((await svc.getProject('one-csv')).manifest.scenes[0]!.props).toHaveProperty('dataAsset');
  }, 120_000);

  it('DA-2 problems are reported at the exact prop path', async () => {
    await project('bad-map', [
      scene('a', 'bar-chart', { dataAsset: { asset: 'sales' }, value: 'Profit' }),
      scene('b', 'bar-chart', { dataAsset: { asset: 'sales' }, value: 'Note' }),
      scene('c', 'line-chart', { dataAsset: { asset: 'sales', columns: ['Region', 'Margin'] } }),
      scene('d', 'table', { dataAsset: { asset: 'sales', rename: { Cost: 'x' } } }),
      scene('e', 'stat-grid', { dataAsset: { asset: 'sales', rows: { from: 9 } } }),
    ]);
    const errors = (await svc.validateProject('bad-map')).errors.map((e) => `${e.path}: ${e.message}`);
    expect(errors).toContainEqual(expect.stringMatching(/^scenes\.0\.props\.value: `value`: no column "Profit" in data\.columns/));
    expect(errors).toContainEqual(expect.stringMatching(/^scenes\.1\.props\.value: `value`: column "Note" must hold numbers/));
    expect(errors).toContainEqual(expect.stringMatching(/^scenes\.2\.props\.dataAsset\.columns\.1: data asset "sales": no column "Margin" in the file \(its columns: "Region", "Revenue", "Units", "Note"\)/));
    expect(errors).toContainEqual(expect.stringMatching(/^scenes\.3\.props\.dataAsset\.rename\.Cost: data asset "sales": "Cost" is not one of the columns read/));
    expect(errors).toContainEqual(expect.stringMatching(/^scenes\.4\.props\.dataAsset\.rows\.from: data asset "sales": the file has 4 rows; row 9 does not exist/));
    // A render of a version with such a problem is refused with the same paths.
    await expect(svc.renderProject('bad-map')).rejects.toMatchObject({ status: 422 });
  });

  it('DA-3 the table is checked with the chart\'s own rules: rows, cell length, mapping, with the row of the file', async () => {
    const long = 'Name,Value\n' + Array.from({ length: 12 }, (_, i) => `n${i},${i}`).join('\n') + '\n';
    await project('too-many', [scene('a', 'bar-chart', { dataAsset: { asset: 'sales' } })], long);
    expect((await svc.validateProject('too-many')).errors).toContainEqual({ path: 'scenes.0.props.dataAsset', message: 'the table read from data asset "sales": a bar chart reads up to 10 bars' });
    const wide = `Name,Value\nok,1\n${'x'.repeat(61)},2\n`;
    await project('long-cell', [scene('a', 'bar-chart', { dataAsset: { asset: 'sales' } })], wide);
    const errors = (await svc.validateProject('long-cell')).errors;
    expect(errors).toContainEqual({ path: 'scenes.0.props.dataAsset', message: expect.stringMatching(/^the table read from data asset "sales" \(row 2 of the file, column "Name"\): /) });
  });

  it('DA-4 the schema: data or dataAsset, exactly one; dataAsset names a data asset of the manifest', async () => {
    await svc.createProject(manifest('schema-da', [scene('placeholder', 'bar-chart', { data: { columns: ['a', 'b'], rows: [['x', 1]] } })]));
    const doc = await svc.uploadAsset(Buffer.from('# notes\n'), { filename: 'n.md', projectId: 'schema-da', assetId: 'notes' });
    expect(doc.asset.mediaType).toBe('document');
    const { manifest: m } = await svc.getProject('schema-da');
    const issues = async (props: Record<string, unknown>) => {
      const r = await svc.validateManifest({ ...m, scenes: [scene('a', 'bar-chart', props)] }, 'schema-da');
      return r.errors.map((e) => `${e.path}: ${e.message}`);
    };
    expect(await issues({})).toContainEqual('scenes.0.props.data: give `data` (the table) or `dataAsset` (a stored CSV, TSV or JSON file)');
    expect(await issues({ data: { columns: ['a', 'b'], rows: [['x', 1]] }, dataAsset: { asset: 'notes' } })).toContainEqual('scenes.0.props.dataAsset: give `data` or `dataAsset`, not both');
    expect(await issues({ dataAsset: { asset: 'notes' } })).toContainEqual('scenes.0.props.dataAsset.asset: asset "notes" is document; expected data');
    expect(await issues({ dataAsset: { asset: 'nope' } })).toContainEqual(expect.stringMatching(/^scenes\.0\.props\.dataAsset\.asset: unknown asset id "nope"/));
    expect(await issues({ dataAsset: { asset: 'notes', rows: { count: 30 } } })).toContainEqual(expect.stringMatching(/^scenes\.0\.props\.dataAsset\.rows\.count: /));
  });

  it('DA-5 another project\'s data file is not read', async () => {
    const theirs = await project('owner-reel', [scene('a', 'bar-chart', { dataAsset: { asset: 'sales' } })]);
    await svc.createProject(manifest('thief-reel', [scene('a', 'bar-chart', { dataAsset: { asset: 'sales' } })], [{ id: 'sales', uri: `asset://${theirs.id}`, mediaType: 'data' }]));
    const errors = (await svc.validateProject('thief-reel')).errors.map((e) => `${e.path}: ${e.message}`);
    expect(errors).toContainEqual(expect.stringMatching(/^scenes\.0\.props\.dataAsset\.asset: .*another project/));
    const resolved = await svc.resolveDataAssets((await svc.getProject('thief-reel')).manifest, 'thief-reel');
    expect(resolved.project.scenes[0]!.props).not.toHaveProperty('data');
  });

  it('DA-6 a data file is parsed once per content: the cached table serves after the file is gone', async () => {
    const a = await project('cached', [scene('a', 'bar-chart', { dataAsset: { asset: 'sales' }, value: 'Units' })], 'K,Units\nx,1\ny,2\n');
    const { manifest: m } = await svc.getProject('cached');
    expect((await svc.resolveDataAssets(m, 'cached')).issues).toEqual([]);
    rmSync(await svc.assets.file(a.id));
    const again = await svc.resolveDataAssets(m, 'cached');
    expect(again.issues).toEqual([]);
    expect(again.project.scenes[0]!.props.data).toEqual({ columns: ['K', 'Units'], rows: [['x', 1], ['y', 2]] });
  });

  it('DA-7 the clip cache key changes with the data file\'s numbers, for the same manifest id', async () => {
    const v1 = await project('clip-v1', [scene('a', 'bar-chart', { dataAsset: { asset: 'sales' } })], 'K,V\nx,1\ny,2\n');
    const v2 = await project('clip-v2', [scene('a', 'bar-chart', { dataAsset: { asset: 'sales' } })], 'K,V\nx,1\ny,3\n');
    expect(v1.id).not.toBe(v2.id);
    const key = async (pid: string) => {
      const { project: p } = await svc.resolveDataAssets((await svc.getProject(pid)).manifest, pid);
      const base: ClipKeyInput = {
        workspaceId: 'default',
        scene: timeline(p)[0]!,
        output: p.output,
        theme: BUILTIN_THEMES[0]!.tokens,
        engine: { id: 'html', identity: 'test' },
        assets: [],
        environment: { server: '1', code: 'c', ffmpeg: 'f', ffprobe: 'p', encoder: {}, formats: {}, fonts: 'x', arch: 'x64' },
      };
      return clipKey(base);
    };
    expect(await key('clip-v1')).not.toBe(await key('clip-v2'));
    // Without resolution the two scenes are identical: the key would not see the edit.
    const raw = (pid: string) => svc.getProject(pid).then(({ manifest: p }) => JSON.stringify(timeline(p)[0]!.props));
    expect(await raw('clip-v1')).toBe(await raw('clip-v2'));
  });
});

describe('DATA-ASSET with the scene clip cache (#434, #351)', () => {
  const cached = fakeEngine('html', { cacheable: true });
  let cs: RenderWeldService;
  beforeAll(async () => {
    cs = await RenderWeldService.create(new PluginRegistry().registerEngine(cached), {
      repositories: createMemoryRepositories(),
      dataDir: join(dir, 'cached'),
      configSources: { env: { RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_RENDER_CLIP_CACHE_ENABLED: 'true' } },
      maintenance: false,
      storage: { sweep: false },
      webhooks: { worker: false },
    });
  });
  afterAll(async () => {
    await cs.jobs.shutdown(0);
    await cs.stop();
  });

  type Summary = { clipCache?: { scenes: Array<{ sceneId: string; status: string; reason?: string }> } };
  async function render(pid: string) {
    const before = cached.renders.length;
    const job = await cs.startRender(pid, {});
    const done = await cs.jobs.waitFor(job.id, 120_000);
    expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
    const scenes = (done.result as unknown as Summary).clipCache?.scenes ?? [];
    return { drawn: cached.renders.slice(before).map((r) => r.id), status: Object.fromEntries(scenes.map((x) => [x.sceneId, x.status])) };
  }
  const upload = (csv: string) => cs.uploadAsset(Buffer.from(csv), { filename: 'sales.csv', projectId: 'cached', assetId: 'sales' });

  it('DA-8 replacing the stored CSV re-renders the chart that reads it, and only that chart', async () => {
    await cs.createProject(manifest('cached', [scene('placeholder', 'bar-chart', { data: { columns: ['a', 'b'], rows: [['x', 1]] } })]));
    await upload(CSV);
    const { manifest: m } = await cs.getProject('cached');
    await cs.updateProject('cached', {
      assets: m.assets,
      scenes: [
        scene('bars', 'bar-chart', { dataAsset: { asset: 'sales', rows: { from: 1, count: 3 } }, label: 'Region', value: 'Revenue' }),
        scene('inline', 'bar-chart', { data: { columns: ['K', 'V'], rows: [['x', 1], ['y', 2]] } }),
      ],
    });
    expect((await render('cached')).drawn.sort()).toEqual(['bars', 'inline']);
    expect(await render('cached')).toEqual({ drawn: [], status: { bars: 'reused', inline: 'reused' } });

    // A new number in the file, same manifest id and same scene props: the chart is drawn again with it.
    await upload(CSV.replace('South,950', 'South,990'));
    const edited = await render('cached');
    expect(edited.drawn).toEqual(['bars']);
    expect(edited.status).toEqual({ bars: 'rendered', inline: 'reused' });
    expect(cached.renders.at(-1)!.props).toMatchObject({ data: { rows: [['North', 1200, 40, 'best'], ['South', 990, 31, null], ['East', 700, 22, 'new']] } });

    // A row the chart does not read (row 4, the window is rows 1-3): nothing it draws changed, the clip is reused.
    await upload(CSV.replace('South,950', 'South,990').replace('West,450', 'West,460'));
    expect(await render('cached')).toEqual({ drawn: [], status: { bars: 'reused', inline: 'reused' } });
  }, 180_000);
});
