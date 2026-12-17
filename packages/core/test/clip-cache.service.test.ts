/**
 * Incremental re-render through the scene clip cache (#351, D-161), in the service with the fake engine (FFmpeg
 * colour sources, no browser): one worker, in-process queue, local storage.
 *
 * CC-1 a 5-scene project rendered, scene 3 edited, rendered again: only scene 3 reaches the engine; the other four
 *      are reused (with the run that rendered them, in the manifest, get_render_output and the job's result); the
 *      file is byte for byte the file a cold render (cache: false) of the same version makes, and the four
 *      unchanged scenes' frames are the first render's (decoded framemd5).
 * CC-2 the theme, the output size, the fps and an asset's bytes each invalidate exactly the scenes they reach.
 * CC-3 a clip changed in storage is refused (its hash), the scene renders again and the video is still right.
 * CC-4 render.clipCache.enabled false at runtime: nothing is read or kept; purge_clip_cache and the storage
 *      cleanup cover the cache.
 * CC-5 previews reuse their own clips (the preview flag and scale are in the key, never a render's clips).
 * CC-6 remote storage (an in-memory bucket driver): the clips go through the driver, and the incremental render
 *      is byte for byte the cold one.
 * CC-7 a scene that becomes the last one, or gets a transition after it, holds its end (D-159) and renders again;
 *      its own incoming transition does not change its clip.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveTools, run } from '@renderweld/media-pipeline';
import { PluginRegistry, RenderWeldService, createMemoryRepositories, streamToBuffer, type JobRecord, type StorageDriver } from '../src/index';
import { fakeEngine, memoryStorage, tempDir } from './helpers';

const { dir, cleanup } = tempDir('renderweld-clipcache-svc-');
const tools = resolveTools();
const engine = fakeEngine('remotion', { sceneColor: true, cacheable: true });
let svc: RenderWeldService;
const dataDir = join(dir, 'data');

beforeAll(async () => {
  svc = await RenderWeldService.create(new PluginRegistry().registerEngine(engine), {
    repositories: createMemoryRepositories(),
    dataDir,
    configSources: { env: { RENDERWELD_LICENCE_MODE: 'off' } },
    maintenance: false,
    storage: { sweep: false },
    webhooks: { worker: false },
  });
}, 60_000);
afterAll(async () => {
  await svc.jobs.shutdown(0);
  await svc.stop();
  cleanup();
});

const COLOURS = ['#112233', '#224466', '#336699', '#4488aa', '#55aacc'];
const scene = (i: number) => ({
  id: `s${i + 1}`,
  engine: 'remotion',
  template: 'kinetic-title',
  durationFrames: 45,
  props: { headline: `Scene ${i + 1}`, background: COLOURS[i], ...(i === 4 ? { media: { asset: 'hero', fit: 'cover' } } : {}) },
  ...(i === 2 ? { transitionIn: { type: 'crossfade', durationFrames: 4 } } : {}),
});

async function image(file: string, colour: string) {
  await run(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${colour.replace('#', '0x')}:s=64x64`, '-frames:v', '1', file], 'fixture');
}

async function create(projectId: string) {
  await svc.createProject({
    schemaVersion: '0.2',
    projectId,
    title: projectId,
    output: { width: 160, height: 288, fps: 30, format: 'mp4' },
    assets: [{ id: 'hero', uri: 'project://hero.png', mediaType: 'image', license: { name: 'CC0-1.0', redistributable: true } }],
    audio: { voice: null, music: null, sfx: [] },
    scenes: COLOURS.map((_, i) => scene(i)),
  });
  mkdirSync(join(dataDir, 'projects', projectId, 'assets'), { recursive: true });
  await image(join(dataDir, 'projects', projectId, 'assets', 'hero.png'), '#ff0000');
}

type Summary = { renderId: string; clipCache?: { reused: number; rendered: number; scenes: Array<{ sceneId: string; status: string; reason?: string; sourceRunId?: string }> } };

async function render(projectId: string, opts: { cache?: boolean } = {}) {
  const before = engine.renders.length;
  const job = await svc.startRender(projectId, opts.cache === false ? { cache: false } : {});
  const done: JobRecord = await svc.jobs.waitFor(job.id, 120_000);
  expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
  const summary = done.result as unknown as Summary;
  return { done, summary, rendered: engine.renders.slice(before).map((s) => s.id), file: (await svc.renderFile(summary.renderId)).path };
}

const sha256 = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');
async function framemd5(file: string): Promise<string[]> {
  const out = await run(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-i', file, '-map', '0:v', '-f', 'framemd5', '-'], 'framemd5');
  return out.stdout.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').at(-1)!.trim());
}
const statuses = (s: Summary) => Object.fromEntries((s.clipCache?.scenes ?? []).map((x) => [x.sceneId, x.status === 'reused' ? 'reused' : `rendered:${x.reason}`]));

describe('incremental re-render (#351)', () => {
  it('CC-1 editing scene 3 re-renders only scene 3, and the video equals a cold render byte for byte', async () => {
    await create('inc');
    const first = await render('inc');
    expect(first.rendered).toEqual(['s1', 's2', 's3', 's4', 's5']);
    expect(statuses(first.summary)).toEqual({ s1: 'rendered:miss', s2: 'rendered:miss', s3: 'rendered:miss', s4: 'rendered:miss', s5: 'rendered:miss' });

    await svc.updateScene('inc', 's3', { props: { headline: 'Scene three, edited', background: '#aa2200' } });
    const second = await render('inc');
    expect(second.rendered).toEqual(['s3']);
    expect(second.summary.clipCache).toMatchObject({ reused: 4, rendered: 1 });
    for (const s of second.summary.clipCache!.scenes.filter((x) => x.sceneId !== 's3')) expect(s).toMatchObject({ status: 'reused', sourceRunId: first.summary.renderId });
    const manifest = JSON.parse(readFileSync(join(dataDir, 'projects', 'inc', 'renders', second.summary.renderId, 'render-manifest.json'), 'utf8')) as { scenes: Array<{ sceneId: string; cache: { status: string; key: string } }> };
    expect(manifest.scenes.map((s) => s.cache.status)).toEqual(['reused', 'reused', 'rendered', 'reused', 'reused']);
    expect(manifest.scenes[0]!.cache.key).toMatch(/^[0-9a-f]{64}$/);

    const cold = await render('inc', { cache: false });
    expect(cold.rendered).toEqual(['s1', 's2', 's3', 's4', 's5']);
    expect(statuses(cold.summary).s1).toBe('rendered:bypassed');
    // The same file as a cold render of the same version (D-153: a scene's clip is a function of its inputs).
    expect(sha256(second.file)).toBe(sha256(cold.file));
    // Frame for frame: the unchanged scenes are the first render's frames; scene 3 (frames 90-134) is new.
    const [a, b, c] = await Promise.all([framemd5(first.file), framemd5(second.file), framemd5(cold.file)]);
    expect(b).toEqual(c);
    expect(b).toHaveLength(225);
    for (let f = 0; f < 225; f++) {
      if (f >= 90 && f < 135) expect(b[f], `frame ${f}`).not.toBe(a[f]);
      else expect(b[f], `frame ${f}`).toBe(a[f]);
    }
  }, 180_000);

  it('CC-7 holdEnd: the scene that becomes last, or is followed by a transition, renders again', async () => {
    await create('hold');
    await render('hold');
    // Without scene 5, scene 4 ends the video: it holds its end now (other pixels), the rest are reused.
    await svc.removeScene('hold', 's5');
    const last = await render('hold');
    expect(last.rendered).toEqual(['s4']);
    expect(statuses(last.summary)).toEqual({ s1: 'reused', s2: 'reused', s3: 'reused', s4: 'rendered:miss' });
    // A crossfade into scene 4: scene 3 now hands over to a transition and holds its end; scene 4's own incoming
    // transition is made at assembly, so its clip is reused.
    await svc.updateScene('hold', 's4', { transitionIn: { type: 'crossfade', durationFrames: 4 } });
    expect((await render('hold')).rendered).toEqual(['s3']);
  }, 180_000);

  it('CC-2 the theme, output size, fps and asset bytes invalidate the scenes they reach', async () => {
    await create('inv');
    await render('inv');
    expect((await render('inv')).rendered).toEqual([]);
    await svc.setTheme('inv', { base: 'default', tokens: { colors: { accent: '#00ff00' } } });
    expect((await render('inv')).rendered).toEqual(['s1', 's2', 's3', 's4', 's5']);
    await svc.updateProject('inv', { output: { width: 176 } });
    expect((await render('inv')).rendered).toEqual(['s1', 's2', 's3', 's4', 's5']);
    await svc.updateProject('inv', { output: { fps: 25 } });
    expect((await render('inv')).rendered).toEqual(['s1', 's2', 's3', 's4', 's5']);
    // The asset's bytes change under the same id and path: only scene 5, which shows it, renders again.
    await new Promise((r) => setTimeout(r, 20));
    await image(join(dataDir, 'projects', 'inv', 'assets', 'hero.png'), '#0000ff');
    const after = await render('inv');
    expect(after.rendered).toEqual(['s5']);
    expect(statuses(after.summary)).toMatchObject({ s4: 'reused', s5: 'rendered:miss' });
  }, 180_000);

  it('CC-3 a clip changed in storage is refused by its hash; the scene renders again and the video is right', async () => {
    await create('tamper');
    const first = await render('tamper');
    // The scenes equal 'inc''s first version, so this render already reused that project's clips (same workspace).
    const m = JSON.parse(readFileSync(join(dataDir, 'projects', 'tamper', 'renders', first.summary.renderId, 'render-manifest.json'), 'utf8')) as { scenes: Array<{ sceneId: string; cache: { key: string } }> };
    const keyOf = (id: string) => m.scenes.find((x) => x.sceneId === id)!.cache.key;
    const clipOf = (id: string) => (JSON.parse(readFileSync(join(dataDir, 'clip-cache', `${keyOf(id)}.json`), 'utf8')) as { file: string }).file;
    // Replace scene 2's clip with scene 4's (a valid clip, the wrong pictures).
    writeFileSync(join(dataDir, clipOf('s2')), readFileSync(join(dataDir, clipOf('s4'))));
    const again = await render('tamper');
    expect(again.rendered).toEqual(['s2']);
    expect(statuses(again.summary)).toMatchObject({ s1: 'reused', s2: 'rendered:rejected', s3: 'reused' });
    const cold = await render('tamper', { cache: false });
    expect(sha256(again.file)).toBe(sha256(cold.file));
  }, 180_000);

  it('CC-4 render.clipCache.enabled false: nothing read or kept; purge and the storage cleanup cover the cache', async () => {
    await create('off');
    await svc.updateConfig({ render: { clipCache: { enabled: false } } });
    try {
      const a = await render('off');
      const b = await render('off');
      expect(b.rendered).toEqual(['s1', 's2', 's3', 's4', 's5']);
      expect(statuses(a.summary).s1).toBe('rendered:off');
      expect((await svc.getClipCache()).settings.enabled).toBe(false);
    } finally {
      await svc.updateConfig({ render: { clipCache: { enabled: true } } });
    }
    const usage = await svc.getClipCache();
    expect(usage.entries).toBeGreaterThan(0);
    expect((await svc.getStorage()).usage?.clipCache).toEqual({ entries: usage.entries, bytes: usage.bytes });
    // The storage cleanup applies the cache's limits: under a 1-byte cap no clip fits (a dry run only counts).
    await svc.updateConfig({ render: { clipCache: { maxBytes: 1 } } });
    try {
      const dry = await svc.runStorageCleanup({ dryRun: true });
      expect(dry.clipCache.entries).toBe(usage.entries);
      expect((await svc.getClipCache()).entries).toBe(usage.entries);
    } finally {
      await svc.updateConfig({ render: { clipCache: { maxBytes: 2_147_483_648 } } });
    }
    expect(await svc.purgeClipCache({ dryRun: true })).toEqual({ dryRun: true, removed: { entries: usage.entries, bytes: usage.bytes } });
    expect(await svc.purgeClipCache()).toEqual({ dryRun: false, removed: { entries: usage.entries, bytes: usage.bytes } });
    expect(await svc.getClipCache()).toMatchObject({ entries: 0, bytes: 0 });
    expect((await render('off')).rendered).toEqual(['s1', 's2', 's3', 's4', 's5']);
  }, 180_000);

  it('CC-5 previews reuse their own clips, never a render\'s', async () => {
    await create('prev');
    await render('prev');
    const before = engine.renders.length;
    const p1 = await svc.jobs.waitFor((await svc.preview('prev', { sceneId: 's2' })).id, 60_000);
    expect(p1.status).toBe('succeeded');
    expect(engine.renders.length - before).toBe(1);
    const p2 = await svc.jobs.waitFor((await svc.preview('prev', { sceneId: 's2' })).id, 60_000);
    expect(p2.status).toBe('succeeded');
    expect(engine.renders.length - before).toBe(1);
    expect((p2.result as unknown as Summary).clipCache).toMatchObject({ reused: 1, rendered: 0 });
  }, 120_000);

  it('CC-6 remote storage: clips go through the driver; the incremental render equals the cold one', async () => {
    const bucket = memoryStorage();
    const remoteEngine = fakeEngine('remotion', { sceneColor: true, cacheable: true });
    const remote = await RenderWeldService.create(new PluginRegistry().registerEngine(remoteEngine), {
      repositories: createMemoryRepositories(),
      dataDir: join(dir, 'remote'),
      configSources: { env: { RENDERWELD_LICENCE_MODE: 'off' } },
      maintenance: false,
      storage: { factory: async () => bucket as unknown as StorageDriver, sweep: false },
      webhooks: { worker: false },
    });
    try {
      const m = { schemaVersion: '0.2', projectId: 'remote', title: 'remote', output: { width: 160, height: 288, fps: 30, format: 'mp4' }, assets: [], audio: { voice: null, music: null, sfx: [] }, scenes: COLOURS.slice(0, 4).map((_, i) => scene(i)) };
      await remote.createProject(m);
      const go = async (opts: { cache?: false } = {}) => {
        const n = remoteEngine.renders.length;
        const done = await remote.jobs.waitFor((await remote.startRender('remote', opts)).id, 120_000);
        expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
        const id = (done.result as unknown as Summary).renderId;
        return { rendered: remoteEngine.renders.slice(n).map((x) => x.id), bytes: await streamToBuffer(await bucket.get(`projects/remote/renders/${id}/final.mp4`)) };
      };
      await go();
      expect([...bucket.objects.keys()].filter((k) => k.startsWith('clip-cache/') && k.endsWith('.json'))).toHaveLength(4);
      await remote.updateScene('remote', 's2', { props: { headline: 'Two, edited', background: '#00aa00' } });
      const inc = await go();
      expect(inc.rendered).toEqual(['s2']);
      const cold = await go({ cache: false });
      expect(cold.rendered).toEqual(['s1', 's2', 's3', 's4']);
      expect(createHash('sha256').update(inc.bytes).digest('hex')).toBe(createHash('sha256').update(cold.bytes).digest('hex'));
    } finally {
      await remote.jobs.shutdown(0);
      await remote.stop();
    }
  }, 120_000);
});
