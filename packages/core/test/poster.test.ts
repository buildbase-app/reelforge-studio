import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { frameStats, probe, resolveTools } from '@renderweld/media-pipeline';
import { PluginRegistry, RenderWeldService, createMemoryRepositories, posterTime } from '../src/index';
import { fakeEngine, tempDir } from './helpers';

/**
 * The poster stored with every render and preview (#312, render.poster.*). The fake `remotion` engine draws an
 * entrance (luma 120, one step brighter a frame for 30 frames) and then a settled card (luma 180), and reports the
 * card as its hold from 1 s, as the built-in templates do (#972). The fake `motion-canvas` engine reports no hold.
 */
const { dir, cleanup } = tempDir('renderweld-poster-');
const tools = resolveTools();
let svc: RenderWeldService;
afterAll(async () => {
  await svc?.jobs.shutdown(0);
  await svc?.stop();
  cleanup();
});

beforeAll(async () => {
  const registry = new PluginRegistry()
    .registerEngine(fakeEngine('remotion', { entranceFrames: 30, holds: [{ start: 1, end: 2 }] }))
    .registerEngine(fakeEngine('motion-canvas', { entranceFrames: 30 }));
  svc = await RenderWeldService.create(registry, { repositories: createMemoryRepositories(), dataDir: join(dir, 'data'), configSources: { env: { RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_RENDER_QA_SEEK_FRAMES: '0', RENDERWELD_RENDER_QA_VIDEO: 'off' } } });
  const project = (projectId: string, engine: string, template: string, format = 'mp4') => ({
    schemaVersion: '0.1',
    projectId,
    title: projectId,
    output: { width: 320, height: 568, fps: 30, format },
    audio: { musicTrack: null, voiceTrack: null },
    assets: [],
    scenes: [
      { id: 'hook', engine, template, durationFrames: 60, props: engine === 'remotion' ? { headline: 'One' } : { title: 'One', points: ['a'] } },
      { id: 'body', engine, template, durationFrames: 60, props: engine === 'remotion' ? { headline: 'Two' } : { title: 'Two', points: ['b'] } },
    ],
  });
  await svc.createProject(project('held', 'remotion', 'kinetic-title') as never);
  await svc.createProject(project('plain', 'motion-canvas', 'animated-explainer') as never);
  await svc.createProject(project('gif', 'remotion', 'kinetic-title', 'gif') as never);
}, 60_000);

async function render(projectId: string) {
  const done = await svc.jobs.waitFor((await svc.startRender(projectId)).id, 120_000);
  expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
  const renderId = done.result!.renderId as string;
  const summary = await svc.getRender(renderId);
  const file = (await svc.renderFile(renderId, summary.poster!.file)).path;
  return { summary, manifest: (await svc.getRenderManifest(renderId)) as { poster?: Record<string, unknown>; output: Record<string, unknown> }, file, luma: (await frameStats(tools.ffmpeg, file, 0)).yAvg };
}

describe('render.poster.*', () => {
  it('PST-01 by default the poster is the first frame of the first scene\'s hold, not the entrance, with a signed link', async () => {
    const r = await render('held');
    // Frame 0 is the start of the entrance (luma 120); the hold is the settled card (luma 180).
    expect(r.manifest.poster).toMatchObject({ file: 'poster.png', select: 'auto', reason: 'first_scene_hold', atSeconds: 1, frame: 30, width: 320, height: 568 });
    expect(r.manifest.output).toMatchObject({ poster: 'poster.png', posterFrame: 30 });
    expect(r.luma).toBeGreaterThan(170);
    expect(r.summary.poster).toMatchObject({ file: 'poster.png', reason: 'first_scene_hold', frame: 30, downloadVia: 'server' });
    expect(r.summary.posterUrl).toBe(`${r.summary.outputUrl}?file=poster.png`);
    // The signed link opens the poster of this render, and nothing else.
    const q = new URL(r.summary.poster!.downloadUrl, 'http://x').searchParams;
    expect(q.get('file')).toBe('poster.png');
    expect(svc.verifySignedDownload(r.summary.renderId, 'poster.png', Number(q.get('expires')), q.get('sig')!)).toBe(true);
    expect(svc.verifySignedDownload(r.summary.renderId, 'final.mp4', Number(q.get('expires')), q.get('sig')!)).toBe(false);
    // The encode settings are recorded with the render (D-153): the defaults here.
    expect(r.manifest.output.encode).toMatchObject({ threads: 2, lookahead: 20, crf: 18, preset: 'medium', profile: 'high', level: 'auto', maxBitrateKbps: 0, audioKbps: 192 });
  }, 120_000);

  it('PST-02 without a reported hold: the middle of the first scene', async () => {
    const r = await render('plain');
    expect(r.manifest.poster).toMatchObject({ reason: 'first_scene_middle', frame: 30 });
    expect(r.luma).toBeGreaterThan(170);
  }, 120_000);

  it('PST-03 first, middle, at N seconds, width and JPEG; invalid values refused', async () => {
    await expect(svc.updateConfig({ 'render.poster.width': 10 })).rejects.toThrow();
    await expect(svc.updateConfig({ 'render.poster.select': 'best' })).rejects.toThrow();
    await svc.updateConfig({ 'render.poster.select': 'first' });
    const first = await render('held');
    expect(first.manifest.poster).toMatchObject({ reason: 'first_frame', frame: 0 });
    expect(first.luma).toBeLessThan(130);

    await svc.updateConfig({ 'render.poster.select': 'at', 'render.poster.atSeconds': 0.5, 'render.poster.width': 160, 'render.poster.format': 'jpg' });
    const at = await render('held');
    expect(at.manifest.poster).toMatchObject({ file: 'poster.jpg', reason: 'at_seconds', atSeconds: 0.5, frame: 15, width: 160, height: 284 });
    expect(at.summary.files).toContain('poster.jpg');
    expect(at.summary.files).not.toContain('poster.png');
    expect(at.summary.posterUrl).toBe(`${at.summary.outputUrl}?file=poster.jpg`);
    expect((await svc.renderFile(at.summary.renderId, 'poster.jpg')).contentType).toBe('image/jpeg');
    expect((await probe(tools.ffprobe, at.file)).videoCodec).toBe('mjpeg');
    await expect(svc.renderFile(at.summary.renderId, 'poster.png')).rejects.toThrow();

    // Past the end: the last frame.
    await svc.updateConfig({ 'render.poster.atSeconds': 99, 'render.poster.format': null, 'render.poster.width': null });
    expect((await render('held')).manifest.poster).toMatchObject({ reason: 'at_seconds', frame: 119 });
    await svc.updateConfig({ 'render.poster.select': 'middle', 'render.poster.atSeconds': null });
    expect((await render('held')).manifest.poster).toMatchObject({ reason: 'middle_frame', frame: 60 });
    await svc.updateConfig({ 'render.poster.select': null });
  }, 360_000);

  it('PST-04 a GIF\'s poster is the same time on the GIF\'s own frames', async () => {
    const r = await render('gif');
    // 15 fps GIF (render.formats.gifFps): 1 s is its frame 15.
    expect(r.manifest.poster).toMatchObject({ reason: 'first_scene_hold', atSeconds: 1, frame: 15 });
    expect(r.luma).toBeGreaterThan(165);
  }, 120_000);

  it('PST-05 posterTime: clamps, and the hold of the first scene only', () => {
    const clips = [
      { sceneId: 'a', startFrame: 0, frames: 30 },
      { sceneId: 'b', startFrame: 30, frames: 30, holds: [{ start: 0.2, end: 0.8 }] },
    ];
    expect(posterTime({ select: 'auto', atSeconds: 0 }, clips, 30, 60)).toEqual({ seconds: 15 / 30, reason: 'first_scene_middle' });
    expect(posterTime({ select: 'at', atSeconds: -1 }, clips, 30, 60).seconds).toBe(0);
    expect(posterTime({ select: 'at', atSeconds: 10 }, clips, 30, 60).seconds).toBe(59 / 30);
    expect(posterTime({ select: 'auto', atSeconds: 0 }, [], 30, 0)).toEqual({ seconds: 0, reason: 'first_frame' });
  });
});

describe('storage.signedUrlTtlSeconds', () => {
  it('PST-06 sets how long download links work, at runtime, within bounds', async () => {
    const r1 = await svc.getRender((await svc.listRenders('held')).renders[0]!.renderId);
    const left = (iso: string) => (Date.parse(iso) - Date.now()) / 1000;
    expect(left(r1.downloadUrlExpiresAt)).toBeGreaterThan(3500);
    await expect(svc.updateConfig({ 'storage.signedUrlTtlSeconds': 30 })).rejects.toThrow();
    await expect(svc.updateConfig({ 'storage.signedUrlTtlSeconds': 8 * 24 * 3600 })).rejects.toThrow();
    await svc.updateConfig({ 'storage.signedUrlTtlSeconds': 120 });
    const r2 = await svc.getRender(r1.renderId);
    expect(left(r2.downloadUrlExpiresAt)).toBeLessThanOrEqual(121);
    expect(left(r2.downloadUrlExpiresAt)).toBeGreaterThan(100);
    expect(left(r2.poster!.downloadUrlExpiresAt)).toBeLessThanOrEqual(121);
    expect(svc.linkTtlSeconds()).toBe(120);
    await svc.updateConfig({ 'storage.signedUrlTtlSeconds': null });
    expect(svc.linkTtlSeconds()).toBe(3600);
  }, 60_000);
});

describe('render.encode.* in a fan-out join (#312)', () => {
  it('PST-07 units encoded with other render.encode settings are not joined by stream copy', async () => {
    const { joinMismatch } = await import('../src/render-fanout');
    const stream = { codec: 'h264', profile: 'High', pixelFormat: 'yuv420p', width: 320, height: 568, sampleAspectRatio: '1:1', frameRate: '30/1', timeBase: '1/15360', otherStreams: 0 };
    const unit = (index: number, encode?: Record<string, unknown>) => ({ index, stream, ffmpeg: 'ffmpeg 6.1', ...(encode ? { encode } : {}) }) as never;
    expect(joinMismatch([unit(0, {}), unit(1)])).toBeNull();
    expect(joinMismatch([unit(0, { level: '4.1' }), unit(1, { level: '4.1' })])).toBeNull();
    expect(joinMismatch([unit(0, {}), unit(1, { maxBitrateKbps: 4000 })])).toMatch(/unit 2 was encoded with other render.encode settings/);
  });
});
