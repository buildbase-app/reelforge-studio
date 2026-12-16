/**
 * Scene transitions through the render pipeline (#119) with fake engines that paint each scene in its own colour:
 * the transition is made at assembly for any engine, the timeline keeps its length, captions keep their times (the
 * sidecar is byte for byte the same as without transitions and the burned caption appears on the cue's first frame),
 * the music runs on, and the render manifest records what was applied. Fan-out is in fanout.service.test.ts (FAN-19).
 */
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { avDurations, probe, resolveTools } from '@renderweld/media-pipeline';
import { formatSrt, type CaptionCue } from '@renderweld/project-schema';
import { PluginRegistry, RenderWeldService, createMemoryRepositories } from '../src/index';
import { fakeEngine, makeTone, tempDir } from './helpers';

const { dir, cleanup } = tempDir('renderweld-transitions-');
const tools = resolveTools();
const pexec = promisify(execFile);
let svc: RenderWeldService;

const cues: CaptionCue[] = [
  // Starts on scene b's first frame (frame 30), where its crossfade starts.
  { start: 1, end: 2, text: 'Hello' },
  { start: 2.6, end: 3.6, text: 'Again' },
];

function manifest(projectId: string, transitions: boolean) {
  const html = (id: string, color: string, frames: number) => ({ id, engine: 'html', html: `<p>${id}</p>`, durationFrames: frames, props: { background: color } });
  const scenes: any[] = [html('a', '#ff0000', 30), html('b', '#0000ff', 45), html('c', '#00ff00', 45)];
  if (transitions) {
    scenes[1].transitionIn = { type: 'crossfade', durationFrames: 15, easing: 'linear' };
    scenes[2].transitionIn = { type: 'wipe', direction: 'left', durationFrames: 10, easing: 'linear' };
  }
  return {
    schemaVersion: '0.2',
    projectId,
    title: 'transitions',
    output: { width: 320, height: 576, fps: 30, format: 'mp4' },
    assets: [{ id: 'tone', uri: 'project://tone.mp3', mediaType: 'audio', license: { name: 'CC0-1.0', redistributable: true } }],
    audio: { voice: null, music: { asset: 'tone', volume: 0.8, fadeInSeconds: 0, fadeOutSeconds: 0 }, sfx: [] },
    captions: { enabled: true, mode: 'both', language: 'en', cues },
    scenes,
  };
}

/** Mean RGB of frame n inside a crop (fractions of the frame). */
async function rgb(file: string, n: number, crop: [number, number, number, number] = [0, 0, 1, 0.5]): Promise<[number, number, number]> {
  const [x, y, w, h] = crop;
  const vf = `select=eq(n\\,${n}),crop=iw*${w}:ih*${h}:iw*${x}:ih*${y},scale=1:1:flags=area,format=rgb24`;
  const { stdout } = await pexec(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-i', file, '-vf', vf, '-frames:v', '1', '-f', 'rawvideo', '-'], { encoding: 'buffer' });
  return [stdout[0]!, stdout[1]!, stdout[2]!];
}

beforeAll(async () => {
  const registry = new PluginRegistry().registerEngine(fakeEngine('html', { sceneColor: true }));
  svc = await RenderWeldService.create(registry, {
    repositories: createMemoryRepositories(),
    dataDir: join(dir, 'data'),
    configSources: { env: { RENDERWELD_LICENCE_MODE: 'off' } },
  });
  for (const [id, t] of [['with', true], ['without', false]] as const) {
    await svc.createProject(manifest(id, t));
    mkdirSync(join(dir, 'data', 'projects', id, 'assets'), { recursive: true });
    await makeTone(join(dir, 'data', 'projects', id, 'assets', 'tone.mp3'), 4);
  }
}, 60_000);
afterAll(async () => {
  await svc.stop();
  if (!process.env.KEEP) cleanup();
});

async function render(projectId: string) {
  const done = await svc.jobs.waitFor((await svc.startRender(projectId)).id, 120_000);
  expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
  const renderId = done.result!.renderId as string;
  return { renderId, file: (await svc.renderFile(renderId)).path, manifest: (await svc.getRenderManifest(renderId)) as any };
}

describe('scene transitions in a render (#119)', () => {
  it('blends at the joins, keeps every frame count, caption time and the A/V length of the cut render', async () => {
    const cut = await render('without');
    const tr = await render('with');
    const a = await probe(tools.ffprobe, cut.file);
    const b = await probe(tools.ffprobe, tr.file);
    // Same frames, rate and duration: the timeline did not change.
    expect(b.frames).toBe(120);
    expect({ frames: b.frames, frameRate: b.frameRate, durationSeconds: b.durationSeconds, hasAudio: b.hasAudio }).toEqual({ frames: a.frames, frameRate: a.frameRate, durationSeconds: a.durationSeconds, hasAudio: a.hasAudio });
    const d = await avDurations(tools.ffprobe, tr.file);
    expect(Math.abs(d.video - 4)).toBeLessThan(0.001);
    expect(Math.abs(d.audio! - 4)).toBeLessThan(0.05);
    // Scenes keep their start frames; the manifest records the transitions as applied.
    expect(tr.manifest.scenes.map((s: any) => [s.sceneId, s.startFrame, s.frames])).toEqual([['a', 0, 30], ['b', 30, 45], ['c', 75, 45]]);
    expect(tr.manifest.transitions).toEqual([
      { sceneId: 'b', type: 'crossfade', frames: 15, easing: 'linear', direction: 'left', color: '#000000' },
      { sceneId: 'c', type: 'wipe', frames: 10, easing: 'linear', direction: 'left', color: '#000000' },
    ]);
    expect(cut.manifest.transitions).toBeUndefined();

    // Picture (upper half, away from the captions): red until frame 29, then 15 frames of red->blue, then blue.
    const red = await rgb(tr.file, 29);
    expect(red[0]).toBeGreaterThan(200);
    expect(red[2]).toBeLessThan(30);
    const mid = await rgb(tr.file, 37); // frame 7 of 15: t = 8/16
    expect(mid[0]).toBeGreaterThan(100);
    expect(mid[0]).toBeLessThan(155);
    expect(mid[2]).toBeGreaterThan(100);
    expect(mid[2]).toBeLessThan(155);
    const blue = await rgb(tr.file, 45);
    expect(blue[2]).toBeGreaterThan(200);
    expect(blue[0]).toBeLessThan(30);
    // The cut render changes colour in one frame at the same place.
    expect((await rgb(cut.file, 30))[2]).toBeGreaterThan(200);
    // The wipe into c: frame 5 of 10 (t = 6/11), green on the right, blue on the left.
    const right = await rgb(tr.file, 80, [0.9, 0, 0.1, 0.5]);
    const left = await rgb(tr.file, 80, [0, 0, 0.1, 0.5]);
    expect(right[1]).toBeGreaterThan(200);
    expect(left[2]).toBeGreaterThan(200);

    // Captions: the same sidecar, and the burned caption appears on the cue's first frame in both renders.
    const srt = (id: string) => readFileSync(join(dir, 'data', 'projects', id, 'renders', id === 'with' ? tr.renderId : cut.renderId, 'captions.srt'), 'utf8');
    expect(srt('with')).toBe(srt('without'));
    expect(srt('with')).toBe(formatSrt(cues, 32));
    // The caption box (dark, white text) sits in the middle of the bottom band at this size: compare it with the
    // picture above it on the frame before each cue and on the cue's first frame.
    const box: [number, number, number, number] = [0.46, 0.775, 0.08, 0.025];
    const above: [number, number, number, number] = [0.46, 0.7, 0.08, 0.025];
    const covered = async (file: string, n: number) => {
      const [p, q] = [await rgb(file, n, box), await rgb(file, n, above)];
      return Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]);
    };
    for (const file of [tr.file, cut.file]) {
      expect(await covered(file, 29)).toBeLessThan(40);
      expect(await covered(file, 30)).toBeGreaterThan(120);
      // The second cue (2.6 s = frame 78) likewise, inside the wipe into c.
      expect(await covered(file, 77)).toBeLessThan(40);
      expect(await covered(file, 78)).toBeGreaterThan(120);
    }
  }, 180_000);
});
