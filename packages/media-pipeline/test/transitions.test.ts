import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { formatSpec, type OutputFormat } from '@renderweld/project-schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  assemble,
  avDurations,
  encodersOf,
  formatPlan,
  probe,
  resolveTools,
  run,
  transitionProgress,
  type ClipTransition,
  type Tools,
} from '../src/index';

/**
 * Scene transitions at assembly (#119). Every test here fails without the
 * change: assemble() ignored `transitionIn` and joined the clips with a cut.
 * Run with FFMPEG_PATH / FFPROBE_PATH pointing at FFmpeg 5.1 (the release
 * image's Debian build) to check the filters on that version.
 */

const pexec = promisify(execFile);
let dir: string;
let tools: Tools;

const W = 160;
const H = 96;

/** A solid-colour clip (exact colours survive yuv420p closely enough for ±6 levels). */
async function solid(name: string, color: string, frames: number, fps: number | string = 30) {
  const file = join(dir, name);
  await run(tools.ffmpeg, ['-hide_banner', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=${W}x${H}:r=${fps}`, '-frames:v', String(frames), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file], 'fixture');
  return file;
}

/** Mean RGB of frame `n` inside the crop `x,y,w,h` (fractions of the frame). */
async function rgb(file: string, n: number, crop: [number, number, number, number] = [0, 0, 1, 1]): Promise<[number, number, number]> {
  const [x, y, w, h] = crop;
  const vf = `select=eq(n\\,${n}),crop=iw*${w}:ih*${h}:iw*${x}:ih*${y},scale=1:1:flags=area,format=rgb24`;
  const { stdout } = await pexec(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-i', file, '-vf', vf, '-frames:v', '1', '-f', 'rawvideo', '-'], { encoding: 'buffer', maxBuffer: 1 << 20 });
  return [stdout[0]!, stdout[1]!, stdout[2]!];
}

const t = (o: Partial<ClipTransition> & Pick<ClipTransition, 'type'>): ClipTransition => ({ frames: 10, easing: 'linear', direction: 'left', color: '#000000', ...o });

async function twoClips(transitionIn: ClipTransition, o: { fps?: number | string; frames?: [number, number] } = {}) {
  const [fa, fb] = o.frames ?? [30, 30];
  const a = await solid(`a-${fa}.mp4`, 'red', fa, o.fps ?? 30);
  const b = await solid(`b-${fb}.mp4`, 'blue', fb, o.fps ?? 30);
  const out = join(dir, `out-${transitionIn.type}-${transitionIn.direction}-${transitionIn.easing}-${Math.random().toString(36).slice(2, 8)}.mp4`);
  const res = await assemble({
    ffmpeg: tools.ffmpeg,
    ffprobe: tools.ffprobe,
    clips: [
      { sceneId: 'a', file: a, frames: fa },
      { sceneId: 'b', file: b, frames: fb, transitionIn },
    ],
    out,
    width: W,
    height: H,
    fps: o.fps ?? 30,
    noAudio: true,
  });
  return { out, res };
}

/** Share of blue (0 = all red, 1 = all blue) in a mean colour of a red/blue mix. */
const blueShare = (c: [number, number, number]) => c[2] / (c[0] + c[2]);

beforeAll(() => {
  tools = resolveTools();
  dir = mkdtempSync(join(tmpdir(), 'renderweld-transitions-'));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('transitions at assembly (#119)', () => {
  it('crossfade: same frame count as a cut, outside frames untouched, transition frames blend both scenes', async () => {
    const { out, res } = await twoClips(t({ type: 'crossfade' }));
    expect(res.totalFrames).toBe(60);
    const info = await probe(tools.ffprobe, out);
    expect(info.frames).toBe(60);
    expect(info.durationSeconds).toBeCloseTo(2, 3);
    // Before the incoming scene's first frame: the outgoing scene alone.
    expect(blueShare(await rgb(out, 29))).toBeLessThan(0.03);
    // Transition frames 30..39: frame k mixes (k+1)/11 of the incoming scene (linear).
    for (const k of [0, 4, 5, 9]) {
      const share = blueShare(await rgb(out, 30 + k));
      expect(share).toBeGreaterThan((k + 1) / 11 - 0.04);
      expect(share).toBeLessThan((k + 1) / 11 + 0.04);
    }
    // After the transition: the incoming scene alone.
    expect(blueShare(await rgb(out, 40))).toBeGreaterThan(0.97);
  }, 60_000);

  it('easing changes the mix per frame as the formula says', async () => {
    const { out } = await twoClips(t({ type: 'crossfade', easing: 'ease-in' }));
    for (const k of [2, 7]) {
      const share = blueShare(await rgb(out, 30 + k));
      expect(share).toBeCloseTo(transitionProgress('ease-in', k, 10), 1);
    }
    // ease-in is well below linear early on.
    expect(blueShare(await rgb(out, 32))).toBeLessThan(3 / 11 - 0.1);
  }, 60_000);

  it('fade goes through the colour half way and keeps the frame count', async () => {
    const { out, res } = await twoClips(t({ type: 'fade', frames: 11, color: '#00ff00' }));
    expect((await probe(tools.ffprobe, out)).frames).toBe(res.totalFrames);
    // Frame 5 of 11 is at t = 0.5: all colour.
    const mid = await rgb(out, 35);
    expect(mid[1]).toBeGreaterThan(240);
    expect(mid[0] + mid[2]).toBeLessThan(20);
    // Early frames: outgoing scene towards green, no blue; late frames: incoming scene, no red.
    const early = await rgb(out, 31);
    expect(early[0]).toBeGreaterThan(100);
    expect(early[2]).toBeLessThan(10);
    const late = await rgb(out, 39);
    expect(late[2]).toBeGreaterThan(100);
    expect(late[0]).toBeLessThan(10);
  }, 60_000);

  // For solid scenes, wipe, push and slide all show the incoming scene on the side it comes from, over a share of
  // the frame equal to the progress: check the leading and trailing strips and the share over the whole frame.
  const strips: Record<string, { lead: [number, number, number, number]; trail: [number, number, number, number] }> = {
    left: { lead: [0.9, 0, 0.1, 1], trail: [0, 0, 0.1, 1] },
    right: { lead: [0, 0, 0.1, 1], trail: [0.9, 0, 0.1, 1] },
    up: { lead: [0, 0.9, 1, 0.1], trail: [0, 0, 1, 0.1] },
    down: { lead: [0, 0, 1, 0.1], trail: [0, 0.9, 1, 0.1] },
  };
  for (const type of ['wipe', 'push', 'slide'] as const) {
    for (const direction of ['left', 'right', 'up', 'down'] as const) {
      it(`${type} ${direction}: the incoming scene enters from the right side and covers the progress share`, async () => {
        const { out, res } = await twoClips(t({ type, direction }));
        expect((await probe(tools.ffprobe, out)).frames).toBe(res.totalFrames);
        // Frame 5 of 10: t = 6/11.
        expect(blueShare(await rgb(out, 35, strips[direction]!.lead))).toBeGreaterThan(0.95);
        expect(blueShare(await rgb(out, 35, strips[direction]!.trail))).toBeLessThan(0.05);
        expect(blueShare(await rgb(out, 35))).toBeCloseTo(6 / 11, 1);
        expect(blueShare(await rgb(out, 29))).toBeLessThan(0.03);
        expect(blueShare(await rgb(out, 40))).toBeGreaterThan(0.97);
      }, 60_000);
    }
  }

  it('zoom: starts on the outgoing scene, ends on the incoming one, more of it every frame', async () => {
    const { out } = await twoClips(t({ type: 'zoom' }));
    const shares = [];
    for (let k = 0; k < 10; k++) shares.push(blueShare(await rgb(out, 30 + k)));
    expect(shares[0]).toBeLessThan(0.1);
    expect(shares[9]).toBeGreaterThan(0.9);
    for (let k = 1; k < 10; k++) expect(shares[k]!).toBeGreaterThanOrEqual(shares[k - 1]! - 0.02);
  }, 60_000);

  it('a transition as long as a whole scene, and a 1-frame one (a 50 % mix)', async () => {
    const whole = await twoClips(t({ type: 'crossfade', frames: 15 }), { frames: [20, 15] });
    expect((await probe(tools.ffprobe, whole.out)).frames).toBe(35);
    expect(blueShare(await rgb(whole.out, 34))).toBeGreaterThan(0.85);
    const one = await twoClips(t({ type: 'crossfade', frames: 1 }));
    expect((await probe(tools.ffprobe, one.out)).frames).toBe(60);
    expect(blueShare(await rgb(one.out, 30))).toBeCloseTo(0.5, 1);
    expect(blueShare(await rgb(one.out, 31))).toBeGreaterThan(0.97);
  }, 90_000);

  it('NTSC 29.97: exact frame count and duration with transitions', async () => {
    const { out } = await twoClips(t({ type: 'push', frames: 12 }), { fps: '30000/1001' });
    const info = await probe(tools.ffprobe, out);
    expect(info.frames).toBe(60);
    expect(info.frameRate).toBe('30000/1001');
    expect(info.durationSeconds).toBeCloseTo((60 * 1001) / 30000, 3);
    // Frame 5 of 12 (t = 6/13, eased): the push is under way.
    expect(blueShare(await rgb(out, 35))).toBeCloseTo(transitionProgress('linear', 5, 12), 1);
  }, 60_000);

  it('three scenes with two transitions back to back, and a transition longer than a scene is refused', async () => {
    const a = await solid('a3.mp4', 'red', 20);
    const b = await solid('b3.mp4', 'blue', 12);
    const c = await solid('c3.mp4', 'lime', 20);
    const out = join(dir, 'three.mp4');
    const res = await assemble({
      ffmpeg: tools.ffmpeg,
      ffprobe: tools.ffprobe,
      clips: [
        { sceneId: 'a', file: a, frames: 20 },
        { sceneId: 'b', file: b, frames: 12, transitionIn: t({ type: 'crossfade', frames: 12 }) },
        { sceneId: 'c', file: c, frames: 20, transitionIn: t({ type: 'wipe', frames: 12 }) },
      ],
      out,
      width: W,
      height: H,
      fps: 30,
      noAudio: true,
    });
    expect(res.totalFrames).toBe(52);
    expect((await probe(tools.ffprobe, out)).frames).toBe(52);
    // Scene b is all transition: its last frame (31) is mostly b; c's wipe starts from b's held last frame.
    expect(blueShare(await rgb(out, 31))).toBeGreaterThan(0.85);
    const cStart = await rgb(out, 32, [0, 0, 0.05, 1]);
    expect(cStart[2]).toBeGreaterThan(200);
    await expect(
      assemble({
        ffmpeg: tools.ffmpeg,
        ffprobe: tools.ffprobe,
        clips: [
          { sceneId: 'a', file: a, frames: 20 },
          { sceneId: 'b', file: b, frames: 12, transitionIn: t({ type: 'crossfade', frames: 13 }) },
        ],
        out: join(dir, 'refused.mp4'),
        width: W,
        height: H,
        fps: 30,
        noAudio: true,
      })
    ).rejects.toThrow(/longer than a neighbouring clip/);
  }, 90_000);

  it('audio stays continuous across the join (a 440 Hz tone has no gap or click)', async () => {
    const tone = join(dir, 'tone.wav');
    await run(tools.ffmpeg, ['-hide_banner', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2', '-ac', '2', tone], 'fixture');
    const a = await solid('a-audio.mp4', 'red', 30);
    const b = await solid('b-audio.mp4', 'blue', 30);
    const out = join(dir, 'audio.mp4');
    await assemble({
      ffmpeg: tools.ffmpeg,
      ffprobe: tools.ffprobe,
      clips: [
        { sceneId: 'a', file: a, frames: 30 },
        { sceneId: 'b', file: b, frames: 30, transitionIn: t({ type: 'crossfade', frames: 12 }) },
      ],
      out,
      width: W,
      height: H,
      fps: 30,
      audioFile: tone,
    });
    // The picture has the crossfade (frame 5 of 12: t = 6/13)...
    expect(blueShare(await rgb(out, 35))).toBeCloseTo(6 / 13, 1);
    // ...and the audio is as long as the video, with no gap or click where the scenes meet.
    const d = await avDurations(tools.ffprobe, out);
    expect(Math.abs(d.video - 2)).toBeLessThan(0.001);
    expect(Math.abs(d.audio! - 2)).toBeLessThan(0.03);
    // Decode 0.8 s to 1.6 s (the join is at 1.0 s, the transition until 1.4 s): every 10 ms window keeps the tone's
    // level, and no sample jumps further than a 440 Hz sine can between two samples.
    const { stdout } = await pexec(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-ss', '0.8', '-t', '0.8', '-i', out, '-ac', '1', '-f', 's16le', '-acodec', 'pcm_s16le', '-'], { encoding: 'buffer', maxBuffer: 1 << 22 });
    const samples = new Int16Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.length / 2));
    let peak = 0;
    for (const s of samples) peak = Math.max(peak, Math.abs(s));
    const maxStep = 2 * Math.PI * (440 / 48000) * peak * 1.15;
    let worstStep = 0;
    for (let i = 1; i < samples.length; i++) worstStep = Math.max(worstStep, Math.abs(samples[i]! - samples[i - 1]!));
    expect(worstStep).toBeLessThan(maxStep);
    for (let w = 0; w + 480 <= samples.length; w += 480) {
      let sum = 0;
      for (let i = w; i < w + 480; i++) sum += samples[i]! ** 2;
      expect(Math.sqrt(sum / 480)).toBeGreaterThan(peak * 0.6);
    }
  }, 60_000);

  // Every video output format (#302) assembles through the same graph with its own encoder.
  const formats: Array<{ format: OutputFormat; codec?: string; alpha?: boolean }> = [
    { format: 'mov' },
    { format: 'mov', alpha: true },
    { format: 'webm' },
    { format: 'webm', alpha: true },
    { format: 'gif' },
    { format: 'png-sequence', alpha: true },
  ];
  for (const f of formats) {
    it(`${f.format}${f.alpha ? ' with alpha' : ''}: exact frame count and a blended frame mid-transition`, async (ctx) => {
      const plan = formatPlan(formatSpec({ format: f.format, ...(f.alpha ? { alpha: true } : {}) }) as never);
      const missing = plan.encoders.filter((g) => !g.some((e) => encoders.has(e)));
      if (missing.length) ctx.skip(); // this FFmpeg lacks the encoder; the release image has them (formats.test.ts)
      const a = await solid('fa.mp4', 'red', 20);
      const b = await solid('fb.mp4', 'blue', 20);
      const out = join(dir, `fmt-${f.format}-${f.alpha ? 'a' : 'o'}-${plan.master!.file}`);
      const res = await assemble({
        ffmpeg: tools.ffmpeg,
        ffprobe: tools.ffprobe,
        clips: [
          { sceneId: 'a', file: a, frames: 20 },
          { sceneId: 'b', file: b, frames: 20, transitionIn: t({ type: f.alpha ? 'push' : 'crossfade', frames: 9 }) },
        ],
        out,
        width: W,
        height: H,
        fps: 30,
        noAudio: true,
        encoding: plan.master!,
      });
      expect(res.totalFrames).toBe(40);
      const info = await probe(tools.ffprobe, out);
      expect(info.frames).toBe(40);
      // Frame 4 of 9: t = 0.5.
      expect(blueShare(await rgb(out, 24))).toBeCloseTo(0.5, 1);
      expect(blueShare(await rgb(out, 19))).toBeLessThan(0.03);
      expect(blueShare(await rgb(out, 29))).toBeGreaterThan(0.97);
    }, 90_000);
  }
});

let encoders: Set<string>;
beforeAll(async () => {
  encoders = await encodersOf(resolveTools().ffmpeg);
});
