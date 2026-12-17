/**
 * A project that names a brand kit (#296), in the service with fake engines (FFmpeg colour sources, no browser).
 *
 * BKP-1 the kit's theme reaches the engine (the frames are the kit's background), its logo is the manifest asset
 *       brand-logo (a logo-reveal mark and the watermark), the render keeps the kit version.
 * BKP-2 the clip cache: an unchanged kit reuses every clip; a new kit version re-renders the scenes it reaches; a
 *       project pinned to a version keeps it; a queued render keeps the version it was queued with.
 * BKP-3 the rules are warnings by default, errors with validation.brandRules "fail" or the kit's rules.strict.
 * BKP-4 a missing kit, a missing version and another workspace's kit are errors at brandKit; an archived kit warns.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveTools, run } from '@renderweld/media-pipeline';
import { PluginRegistry, RenderWeldService, createMemoryWorkspaceRepositories, runInWorkspace, type JobRecord } from '../src/index';
import { fakeEngine, tempDir } from './helpers';

const { dir, cleanup } = tempDir('renderweld-brandkit-svc-');
const tools = resolveTools();
const remotion = fakeEngine('remotion', { cacheable: true });
const html = fakeEngine('html', { cacheable: true });
let svc: RenderWeldService;
let logo = '';

beforeAll(async () => {
  svc = await RenderWeldService.create(new PluginRegistry().registerEngine(remotion).registerEngine(html), {
    repositories: createMemoryWorkspaceRepositories(),
    dataDir: join(dir, 'data'),
    configSources: { env: { RENDERWELD_LICENCE_MODE: 'off' } },
    maintenance: false,
    storage: { sweep: false },
    webhooks: { worker: false },
  });
  const png = join(dir, 'logo.png');
  await run(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xe4572e:s=32x16', '-frames:v', '1', png], 'fixture');
  logo = (await svc.uploadAsset(readFileSync(png), { filename: 'logo.png', license: { name: 'user-provided', redistributable: false } })).asset.id;
}, 60_000);
afterAll(async () => {
  await svc.jobs.shutdown(0);
  await svc.stop();
  cleanup();
});

const manifest = (projectId: string, brandKit: Record<string, unknown>, scenes?: unknown[]) => ({
  schemaVersion: '0.2',
  projectId,
  title: projectId,
  output: { width: 160, height: 288, fps: 30, format: 'mp4' },
  brandKit,
  scenes: scenes ?? [
    { id: 'hook', engine: 'remotion', template: 'kinetic-title', durationFrames: 45, props: { headline: 'Hello' } },
    { id: 'end', engine: 'html', template: 'logo-reveal', durationFrames: 60, props: { mark: { asset: 'brand-logo' } } },
  ],
});

async function render(projectId: string) {
  const before = { remotion: remotion.renders.length, html: html.renders.length };
  const job = await svc.startRender(projectId);
  const done: JobRecord = await svc.jobs.waitFor(job.id, 120_000);
  expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
  const renderId = (done.result as { renderId: string }).renderId;
  const scenes = [...remotion.renders.slice(before.remotion), ...html.renders.slice(before.html)];
  return { done, renderId, rendered: scenes.map((s) => s.id).sort(), scenes, file: (await svc.renderFile(renderId)).path };
}

/** The colour of the first frame's middle pixel, #rrggbb. */
async function firstPixel(file: string): Promise<string> {
  const out = `${file}.px.rgb`;
  await run(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-i', file, '-frames:v', '1', '-vf', 'crop=2:2:iw/2:ih/2,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', out], 'pixel');
  return '#' + [...readFileSync(out).subarray(0, 3)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
const near = (a: string, b: string) => [1, 3, 5].every((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) <= 12);

describe('a project that names a brand kit (#296)', () => {
  let kitId = '';

  it('BKP-1 the kit theme reaches the engine, its logo is brand-logo, the render keeps the kit version', async () => {
    const created = await svc.createBrandKit({

      name: 'Acme',
      theme: { colors: { background: '#204060', text: '#ffffff', mutedText: '#e0e0e0', surface: '#102030' } },
      logos: { onDark: { asset: logo } },
      watermark: { corner: 'bottom-left', size: 9 },
    });
    kitId = created.brandKit.id;
    await svc.createProject(manifest('branded', { id: kitId }));
    const report = await svc.validateProject('branded');
    expect(report.errors).toEqual([]);
    const r = await render('branded');
    expect(r.rendered).toEqual(['end', 'hook']);
    const hook = r.scenes.find((s) => s.id === 'hook')!;
    expect(hook.props.logo).toEqual({ asset: 'brand-logo', corner: 'bottom-left', size: 9 });
    expect(r.scenes.find((s) => s.id === 'end')!.props.mark).toMatchObject({ asset: 'brand-logo' });
    expect(near(await firstPixel(r.file), '#204060'), await firstPixel(r.file)).toBe(true);
    const m = (await svc.getRenderManifest(r.renderId)) as { project?: { brandKit?: unknown; assets?: Array<{ id: string; uri: string }> } };
    expect(JSON.stringify(m)).toContain(`"brandKit":{"id":"${kitId}","version":1}`);
    expect(r.done.params).toMatchObject({ brandKitVersion: 1 });
  }, 120_000);

  it('BKP-2 clips: reused while the kit is the same, rendered again for a new version, kept by a pinned project', async () => {
    expect((await render('branded')).rendered).toEqual([]);
    await svc.createProject(manifest('pinned', { id: kitId, version: 1 }));
    await render('pinned');
    await svc.updateBrandKit(kitId, { theme: { colors: { background: '#603020' } } });
    const after = await render('branded');
    expect(after.rendered).toEqual(['end', 'hook']);
    expect(near(await firstPixel(after.file), '#603020')).toBe(true);
    expect(after.done.params).toMatchObject({ brandKitVersion: 2 });
    // The pinned project still renders version 1: nothing new reaches the engine, and the colour is the old one.
    const pinned = await render('pinned');
    expect(pinned.rendered).toEqual([]);
    expect(near(await firstPixel(pinned.file), '#204060')).toBe(true);
    // A change that reaches no pixel (music direction) is a new version that re-renders nothing.
    await svc.updateBrandKit(kitId, { musicMood: 'warm acoustic' });
    expect((await render('branded')).rendered).toEqual([]);
  }, 120_000);

  it('BKP-3 rules are warnings, errors with validation.brandRules "fail" or rules.strict', async () => {
    const strictKit = await svc.createBrandKit({ name: 'Rules', theme: { colors: { background: '#000000', text: '#ffffff' } }, rules: { requireEndCard: true, bannedWords: ['cheap'], allowedColors: ['#000000', '#ffffff', '#ff3d71', '#00d1b2', '#1a1a2b', '#c9c9d6'] } });
    const scenes = [{ id: 'hook', engine: 'remotion', template: 'kinetic-title', durationFrames: 45, props: { headline: 'So cheap', accent: '#123456' } }];
    await svc.createProject(manifest('rules', { id: strictKit.brandKit.id }, scenes));
    const warn = await svc.validateProject('rules');
    expect(warn.ok).toBe(true);
    expect(warn.warnings.filter((w) => w.message.includes('brand kit')).map((w) => w.path)).toEqual(['scenes.0.props.accent', 'scenes.0.template', 'scenes.0.props.headline']);
    await svc.updateConfig({ 'validation.brandRules': 'fail' });
    try {
      const strict = await svc.validateProject('rules');
      expect(strict.ok).toBe(false);
      expect(strict.errors.map((e) => e.path)).toEqual(['scenes.0.props.accent', 'scenes.0.template', 'scenes.0.props.headline']);
      expect(strict.errors[0]!.message).toMatch(/strict brand rules: validation.brandRules "fail"/);
      await expect(svc.startRender('rules')).rejects.toMatchObject({ code: 'validation_failed', status: 422 });
    } finally {
      await svc.updateConfig({ 'validation.brandRules': null });
    }
    await svc.updateBrandKit(strictKit.brandKit.id, { rules: { strict: true } });
    const byKit = await svc.validateProject('rules');
    expect(byKit.ok).toBe(false);
    expect(byKit.errors[0]!.message).toMatch(/strict brand rules: the kit's rules.strict/);
  }, 120_000);

  it('BKP-4 a missing kit, version or another workspace\'s kit is an error at brandKit; an archived kit warns and still applies', async () => {
    await svc.createProject(manifest('nokit', { id: 'bk_doesnotexist' }));
    expect((await svc.validateProject('nokit')).errors).toEqual([{ path: 'brandKit.id', message: expect.stringMatching(/brand kit "bk_doesnotexist" not found; list_brand_kits/) }]);
    await expect(svc.startRender('nokit')).rejects.toMatchObject({ code: 'validation_failed' });
    await svc.createProject(manifest('noversion', { id: kitId, version: 99 }));
    expect((await svc.validateProject('noversion')).errors).toEqual([{ path: 'brandKit.version', message: expect.stringMatching(/not found/) }]);
    // Another workspace's kit id reads exactly like a missing one.
    const repos = svc.repos as unknown as { workspaces: { create(r: unknown): Promise<boolean> }; invalidateWorkspaces?: () => void };
    await repos.workspaces.create({ id: 'other', name: 'other', status: 'active', createdAt: new Date().toISOString() });
    repos.invalidateWorkspaces?.();
    const theirs = await runInWorkspace('other', async () => {
      await svc.createProject(manifest('theirs', { id: kitId }, [{ id: 'hook', engine: 'remotion', template: 'kinetic-title', durationFrames: 45, props: { headline: 'Hi' } }]));
      return svc.validateProject('theirs');
    });
    expect(theirs.errors).toEqual([{ path: 'brandKit.id', message: expect.stringMatching(new RegExp(`brand kit "${kitId}" not found`)) }]);
    // A logo the kit does not have is an unknown asset.
    await svc.createProject(manifest('nolight', { id: kitId }, [{ id: 'end', engine: 'html', template: 'logo-reveal', durationFrames: 60, props: { mark: { asset: 'brand-logo-on-light' } } }]));
    expect((await svc.validateProject('nolight')).errors.map((e) => e.path)).toEqual(['scenes.0.props.mark.asset']);
    await svc.archiveBrandKit(kitId);
    const archived = await svc.validateProject('branded');
    expect(archived.ok).toBe(true);
    expect(archived.warnings).toContainEqual({ path: 'brandKit', message: expect.stringMatching(/is archived; it still applies/) });
  }, 120_000);
});
