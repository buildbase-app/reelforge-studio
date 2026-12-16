import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { levelEnvelope, measureEbur128, parseSilences, probe, resolveTools, run, windowLevelDb } from '@renderweld/media-pipeline';
import { parseProject, resolveSfxDucking, SFX_DUCKING_DEFAULTS } from '@renderweld/project-schema';
import { AUDIO_DEFAULTS, PluginRegistry, RenderWeldService, createMemoryRepositories, resolveAudioPlan, sfxMaskingIssues, verifyAudio, type AudioManifest } from '../src/index';
import { fakeEngine, tempDir } from './helpers';

// Renders through the service with the fake engines and synthetic audio (#301, #298): loudness after the final AAC
// encode, ducking, toggles, muted output, A/V sync, and the QA rule.
const { dir, cleanup } = tempDir('reelforge-audio-');
afterAll(cleanup);
const sample = JSON.parse(readFileSync(new URL('../../../examples/sample-reel.json', import.meta.url), 'utf8'));
const tools = resolveTools();
let svc: RenderWeldService;

async function wav(name: string, source: string, filter = 'anull') {
  const file = join(dir, name);
  await run(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', source, '-af', `${filter},pan=stereo|c0=c0|c1=c0,aformat=sample_rates=48000`, file], 'fixture');
  return readFileSync(file);
}

beforeAll(async () => {
  const registry = new PluginRegistry().registerEngine(fakeEngine('remotion')).registerEngine(fakeEngine('motion-canvas'));
  svc = await RenderWeldService.create(registry, { repositories: createMemoryRepositories(), dataDir: join(dir, 'data'), configSources: { env: { RENDERWELD_LICENCE_MODE: 'off' } } });
  await svc.createProject({ ...sample, projectId: 'mix' });
  const lic = { name: 'CC0-1.0', redistributable: true };
  // Loud on purpose, like today's renders: tones near full scale, a voice of band-limited noise bursts, a hit.
  await svc.uploadAsset(await wav('music.wav', 'aevalsrc=0.5*sin(2*PI*220*t)+0.3*sin(2*PI*330*t):s=48000:d=8'), { filename: 'music.wav', projectId: 'mix', assetId: 'music', license: lic });
  await svc.uploadAsset(await wav('voice.wav', 'anoisesrc=d=5:c=pink:a=0.9', "highpass=f=1500,highpass=f=1500,lowpass=f=6000,volume='if(between(t,1,2.5)+between(t,3.5,4.8),1.6,0)':eval=frame"), { filename: 'voice.wav', projectId: 'mix', assetId: 'voice', license: lic });
  await svc.uploadAsset(await wav('hit.wav', 'aevalsrc=0.8*cos(2*PI*200*t):s=48000:d=0.3'), { filename: 'hit.wav', projectId: 'mix', assetId: 'hit', license: lic });
  await svc.setAudio('mix', { music: { asset: 'music', volume: 1, ducking: true }, voice: { asset: 'voice', startFrame: 15 }, sfx: [{ asset: 'hit', atFrame: 90 }] });
}, 120_000);

/** The sample reel, parsed. */
function parseOrThrow() {
  const r = parseProject(sample);
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.project;
}

async function render(opts: { audio?: unknown } = {}) {
  const job = await svc.startRender('mix', opts);
  const done = await svc.jobs.waitFor(job.id, 240_000);
  expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
  const id = done.result!.renderId as string;
  return { id, file: (await svc.renderFile(id)).path, manifest: (await svc.getRenderManifest(id)) as { audio: AudioManifest; checks: Record<string, string> } };
}

describe('render audio', () => {
  it('AUD-10 normalises the default render to social (-14 LUFS, <= -2 dBTP) measured after the final AAC encode, ducks the music under the voice, and records it', async () => {
    const { id, file, manifest } = await render();
    const a = manifest.audio;
    expect(a.track).toBe('mixed');
    expect(a.loudness.preset).toBe('social');
    expect(a.loudness.input!.integrated!).toBeGreaterThan(-12); // the mix as it was rendered before #301
    // Measured independently on the delivered file, and as recorded.
    const got = await measureEbur128(tools.ffmpeg, file);
    expect(Math.abs(got.integrated! + 14)).toBeLessThanOrEqual(1);
    expect(got.truePeak!).toBeLessThanOrEqual(-2);
    expect(a.loudness.measured).toEqual(got);
    expect(a.ducking!.windows.length).toBe(2);
    expect(a.ducking!.windows[0]![0]).toBeCloseTo(1.5, 1); // voice starts at frame 15 (0.5 s), speech 1 s into it
    expect(a.ducking!.depthDb).toBe(18);
    expect(a.qa).toMatchObject({ ok: true, mode: 'warn' });
    expect(a.avSync!.audioStart).toBe(0);
    expect(Math.abs(a.avSync!.audioDuration! - a.avSync!.videoDuration)).toBeLessThanOrEqual(1 / 30);
    expect(manifest.checks).toMatchObject({ avSync: 'pass', loudness: 'pass' });
    const summary = await svc.getRender(id);
    expect(summary.audio).toMatchObject({ track: 'mixed', preset: 'social', target: { integrated: -14, truePeak: -2 }, qa: { ok: true } });
  }, 240_000);

  it('AUD-11 a render can ask for another preset (broadcast-ebu: -23 LUFS, <= -1 dBTP)', async () => {
    const { file, manifest } = await render({ audio: { loudness: 'broadcast-ebu' } });
    const got = await measureEbur128(tools.ffmpeg, file);
    expect(Math.abs(got.integrated! + 23)).toBeLessThanOrEqual(1);
    expect(got.truePeak!).toBeLessThanOrEqual(-1);
    expect(manifest.audio.loudness.preset).toBe('broadcast-ebu');
  }, 240_000);

  it('AUD-12 toggles leave buses out for one render; the manifest keeps them', async () => {
    const { manifest } = await render({ audio: { music: false, sfx: false } });
    expect(manifest.audio.music).toBeNull();
    expect(manifest.audio.sfx).toEqual([]);
    expect(manifest.audio.voice).toMatchObject({ asset: 'voice' });
    expect(manifest.audio.ducking).toBeNull();
    expect(manifest.audio.toggles).toEqual({ mute: false, voice: true, music: false, sfx: false });
    expect((await svc.getProject('mix')).manifest.audio.music).not.toBeNull();
  }, 240_000);

  it('AUD-13 mute: a valid silent AAC track by default, no audio stream with render.audio.mutedTrack = none', async () => {
    const silent = await render({ audio: { mute: true } });
    expect(silent.manifest.audio.track).toBe('silent');
    const info = await probe(tools.ffprobe, silent.file);
    expect(info.audioCodec).toBe('aac');
    expect((await measureEbur128(tools.ffmpeg, silent.file)).integrated).toBeNull();
    expect(silent.manifest.checks.loudness).toBe('skipped');
    await svc.updateConfig({ 'render.audio.mutedTrack': 'none' });
    try {
      const none = await render({ audio: { mute: true } });
      expect(none.manifest.audio.track).toBe('none');
      expect((await probe(tools.ffprobe, none.file)).hasAudio).toBe(false);
      expect(none.manifest.checks.avSync).toBe('skipped');
    } finally {
      await svc.updateConfig({ 'render.audio.mutedTrack': null });
    }
  }, 240_000);

  it('AUD-18 music bed plus loud short SFX, no voice (#449): social within 1 LU of -14 LUFS, true peak <= -2 dBTP, peak-limited and recorded', async () => {
    await svc.createProject({ ...sample, projectId: 'sfx-mix' });
    const lic = { name: 'CC0-1.0', redistributable: true };
    // A soft pad (about -31 dBFS) and a 6 ms 2 kHz click near full scale: the click sets the true peak.
    await svc.uploadAsset(await wav('pad.wav', 'aevalsrc=0.03*sin(2*PI*220*t)+0.02*sin(2*PI*277*t)+0.02*sin(2*PI*330*t):s=48000:d=8'), { filename: 'pad.wav', projectId: 'sfx-mix', assetId: 'pad', license: lic });
    await svc.uploadAsset(await wav('click.wav', 'aevalsrc=0.95*sin(2*PI*2000*t):s=48000:d=0.006'), { filename: 'click.wav', projectId: 'sfx-mix', assetId: 'click', license: lic });
    await svc.setAudio('sfx-mix', { music: { asset: 'pad', volume: 1 }, sfx: [15, 50, 85, 120, 155, 190].map((atFrame) => ({ asset: 'click', atFrame })) });
    const job = await svc.startRender('sfx-mix');
    const done = await svc.jobs.waitFor(job.id, 240_000);
    expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
    const id = done.result!.renderId as string;
    const file = (await svc.renderFile(id)).path;
    const a = ((await svc.getRenderManifest(id)) as { audio: AudioManifest }).audio;
    const got = await measureEbur128(tools.ffmpeg, file);
    expect(Math.abs(got.integrated! + 14), `${got.integrated} LUFS`).toBeLessThanOrEqual(1);
    expect(got.truePeak!, `${got.truePeak} dBTP`).toBeLessThanOrEqual(-2);
    expect(a.loudness.normalisation).toBe('limited');
    expect(a.loudness.limiter).toMatchObject({ ceilingDb: -2.8, passes: expect.any(Number) });
    expect(a.qa).toMatchObject({ ok: true, issues: [] });
    expect((await svc.getRender(id)).audio).toMatchObject({ normalisation: 'limited', checks: { loudness: 'pass', avSync: 'pass' } });
  }, 240_000);

  it('AUD-19 a peak-limited mix that still misses says why and what to change', async () => {
    const { file } = await render();
    const m: AudioManifest = {
      music: null, voice: null, sfx: [], track: 'mixed', toggles: { mute: false, voice: true, music: true, sfx: true }, gainDb: { voice: 0, music: 0, sfx: 0 }, ducking: null,
      loudness: { preset: 'broadcast-ebu', target: { integrated: -23, truePeak: -1, lra: 20, tolerance: 1, truePeakCeiling: -1 }, input: null, normalisation: 'limited', gainDb: 9.5 },
    };
    const r = await verifyAudio(tools, file, 30, m, 'warn');
    expect(r.manifest.qa!.issues.find((i) => i.rule === 'loudness.integrated')!.message).toMatch(/peak-limited .*9\.5 dB of gain.*audio\.gainDb\.sfx/);
  }, 240_000);

  it('AUD-20 a sound effect masked by the music bed is a warning with the cue, its time and a volume that clears it; a loud one passes (#459)', async () => {
    await svc.createProject({ ...sample, projectId: 'masked' });
    const lic = { name: 'CC0-1.0', redistributable: true };
    // The #459 reel in small: a loud tonal bed (about -9.6 dBFS at 0.8), a whoosh (band-passed noise swell, about -19 dBFS)
    // at half volume, so about 16 dB under the bed, and a hit at full volume well over it.
    await svc.uploadAsset(await wav('bed.wav', 'aevalsrc=0.5*sin(2*PI*220*t)+0.3*sin(2*PI*330*t):s=48000:d=8'), { filename: 'bed.wav', projectId: 'masked', assetId: 'bed', license: lic });
    await svc.uploadAsset(await wav('whoosh.wav', 'anoisesrc=d=0.6:c=white:a=0.6', "bandpass=f=1500:t=h:w=3000,volume='sin(PI*t/0.6)':eval=frame"), { filename: 'whoosh.wav', projectId: 'masked', assetId: 'whoosh', license: lic });
    await svc.uploadAsset(await wav('hit2.wav', 'aevalsrc=0.8*cos(2*PI*200*t):s=48000:d=0.3'), { filename: 'hit2.wav', projectId: 'masked', assetId: 'hit2', license: lic });
    await svc.setAudio('masked', { music: { asset: 'bed', volume: 0.8 }, sfx: [{ asset: 'whoosh', atFrame: 60, volume: 0.5 }, { asset: 'hit2', atFrame: 120, volume: 2 }] });
    const renderMasked = async () => {
      const job = await svc.startRender('masked');
      const done = await svc.jobs.waitFor(job.id, 240_000);
      expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
      const id = done.result!.renderId as string;
      return { id, manifest: (await svc.getRenderManifest(id)) as { audio: AudioManifest; checks: Record<string, string> } };
    };

    const { id, manifest } = await renderMasked();
    const a = manifest.audio;
    expect(a.sfxAudibility!.thresholdDb).toBe(3);
    const [whoosh, hit] = a.sfxAudibility!.cues;
    expect(whoosh).toMatchObject({ cue: 0, asset: 'whoosh', atSeconds: 2, windowSeconds: 0.5 });
    expect(whoosh!.marginDb!, JSON.stringify(whoosh)).toBeLessThan(-10);
    expect(whoosh!.marginDb!, JSON.stringify(whoosh)).toBeGreaterThan(-20);
    expect(hit).toMatchObject({ cue: 1, asset: 'hit2', atSeconds: 4, windowSeconds: 0.3 });
    expect(hit!.marginDb!, JSON.stringify(hit)).toBeGreaterThan(3);
    const masked = a.qa!.issues.filter((i) => i.rule === 'sfx.masked');
    expect(masked).toHaveLength(1);
    expect(masked[0]).toMatchObject({ severity: 'warn', cue: 0, asset: 'whoosh', atSeconds: 2, marginDb: whoosh!.marginDb, suggestedVolume: 2 });
    expect(masked[0]!.message).toMatch(/sound effect 0 \("whoosh" at 2 s\) is [\d.]+ dB under the music and voice under it .*raise its volume to 2 \(now 0\.5\) and lower the music by about \d+ dB/);
    // A warning, not a failure, and it does not count against loudness.
    expect(a.qa!.ok).toBe(false);
    expect(manifest.checks).toMatchObject({ sfx: 'warn', loudness: 'pass', avSync: 'pass' });
    expect((await svc.getRender(id)).audio).toMatchObject({ checks: { sfx: 'warn', loudness: 'pass' }, qa: { issues: [expect.objectContaining({ rule: 'sfx.masked', cue: 0 })] } });

    // render.audio.sfxMaskingDb is a runtime setting: lowered far enough, the same reel passes.
    await svc.updateConfig({ 'render.audio.sfxMaskingDb': -20 });
    try {
      const again = await renderMasked();
      expect(again.manifest.audio.sfxAudibility!.thresholdDb).toBe(-20);
      expect(again.manifest.audio.qa!.issues.filter((i) => i.rule === 'sfx.masked')).toEqual([]);
      expect(again.manifest.checks.sfx).toBe('pass');
    } finally {
      await svc.updateConfig({ 'render.audio.sfxMaskingDb': null });
    }
  }, 480_000);

  it('AUD-21 sound effects with nothing under them are not measured (checks.sfx skipped)', async () => {
    const { manifest } = await render({ audio: { music: false, voice: false } });
    expect(manifest.audio.sfxAudibility).toBeUndefined();
    expect(manifest.checks.sfx).toBe('skipped');
  }, 240_000);

  it('AUD-25 ducking the music under a masked whoosh (the depth the warning suggests) makes the level change at the cue, clears the warning, and still meets social with the limiter', async () => {
    await svc.createProject({ ...sample, projectId: 'ducked' });
    const lic = { name: 'CC0-1.0', redistributable: true };
    // AUD-20's bed and whoosh, the whoosh at full volume: about 10 dB under the bed.
    await svc.uploadAsset(await wav('dbed.wav', 'aevalsrc=0.5*sin(2*PI*220*t)+0.3*sin(2*PI*330*t):s=48000:d=8'), { filename: 'dbed.wav', projectId: 'ducked', assetId: 'dbed', license: lic });
    await svc.uploadAsset(await wav('dwhoosh.wav', 'anoisesrc=d=0.6:c=white:a=0.6', "bandpass=f=1500:t=h:w=3000,volume='sin(PI*t/0.6)':eval=frame"), { filename: 'dwhoosh.wav', projectId: 'ducked', assetId: 'dwhoosh', license: lic });
    await svc.setAudio('ducked', { music: { asset: 'dbed', volume: 0.8 }, sfx: [{ asset: 'dwhoosh', atFrame: 60, volume: 1 }] });
    const renderDucked = async () => {
      const job = await svc.startRender('ducked');
      const done = await svc.jobs.waitFor(job.id, 240_000);
      expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
      const id = done.result!.renderId as string;
      return { id, file: (await svc.renderFile(id)).path, manifest: (await svc.getRenderManifest(id)) as { audio: AudioManifest; checks: Record<string, string> } };
    };
    // The level of the delivered file (FFmpeg astats on the AAC track) over the cue's first 0.5 s against the 0.5 s before
    // the attack: what an earshot-style listener measures at the cut.
    const changeAtCue = async (file: string) => {
      const env = await levelEnvelope(tools.ffmpeg, file);
      return windowLevelDb(env, 2.0, 0.5)! - windowLevelDb(env, 1.4, 0.5)!;
    };

    const plain = await renderDucked();
    expect(plain.manifest.audio.sfxDucking).toBeNull();
    const before = plain.manifest.audio.sfxAudibility!.cues[0]!;
    expect(before.marginDb!).toBeLessThan(-6);
    const warning = plain.manifest.audio.qa!.issues.find((i) => i.rule === 'sfx.masked')!;
    expect(warning).toMatchObject({ severity: 'warn', cue: 0, suggestedDuckingDb: Math.ceil(3 + 3 - before.marginDb!) });
    expect(warning.message).toMatch(/or duck the music under sound effects \(audio\.music\.sfxDucking: \{ "depthDb": \d+ \}\)/);
    // Without ducking, nothing changes at the cut (#459: RMS within half a dB).
    expect(Math.abs(await changeAtCue(plain.file))).toBeLessThan(1);

    const depthDb = warning.suggestedDuckingDb!;
    await svc.setAudio('ducked', { music: { sfxDucking: { depthDb } } });
    const ducked = await renderDucked();
    const a = ducked.manifest.audio;
    expect(a.sfxDucking).toEqual({ depthDb, attackMs: 40, releaseMs: 300, windows: [[2, 2.6]] });
    // The bed under the cue goes down by exactly the depth (the ramp ends at the cue), so the margin grows by it.
    const after = a.sfxAudibility!.cues[0]!;
    expect(Math.abs(after.marginDb! - before.marginDb! - depthDb), JSON.stringify({ before, after })).toBeLessThan(0.5);
    expect(after.marginDb!).toBeGreaterThanOrEqual(3);
    expect(a.qa!.issues.filter((i) => i.rule === 'sfx.masked')).toEqual([]);
    expect(ducked.manifest.checks).toMatchObject({ sfx: 'pass', loudness: 'pass', avSync: 'pass' });
    // In the delivered file the cut is now an event: the level moves by at least 6 dB.
    expect(Math.abs(await changeAtCue(ducked.file))).toBeGreaterThan(6);
    // Loudness is set after the mix: still social, the true peak under the ceiling (#458 limiter).
    const got = await measureEbur128(tools.ffmpeg, ducked.file);
    expect(Math.abs(got.integrated! + 14), `${got.integrated} LUFS`).toBeLessThanOrEqual(1);
    expect(got.truePeak!, `${got.truePeak} dBTP`).toBeLessThanOrEqual(-2);
    expect((await svc.getRender(ducked.id)).audio).toMatchObject({ checks: { sfx: 'pass', loudness: 'pass' } });
  }, 480_000);

  it('AUD-26 render.audio.sfxDuckingDb ducks music that leaves sfxDucking unset, sfxDucking: false opts out, and render.audio.sfxMaskingQa: fail fails a masked render', async () => {
    // The whoosh at half volume: about 16 dB under the bed, too far for 6 dB of ducking.
    await svc.setAudio('ducked', { music: { sfxDucking: null }, sfx: [{ asset: 'dwhoosh', atFrame: 60, volume: 0.5 }] });
    await svc.updateConfig({ 'render.audio.sfxDuckingDb': 6, 'render.audio.sfxMaskingQa': 'fail' });
    try {
      const job = await svc.startRender('ducked');
      const done = await svc.jobs.waitFor(job.id, 240_000);
      expect(done.status).toBe('failed');
      // The server's depth was applied: the message asks to duck deeper than the 6 dB in use.
      expect((done.error as { message: string }).message).toMatch(/sound effect 0 \("dwhoosh" at 2 s\) is [\d.]+ dB under .*audio\.music\.sfxDucking\.depthDb about \d+, now 6\)$/);

      await svc.updateConfig({ 'render.audio.sfxMaskingQa': null });
      await svc.setAudio('ducked', { music: { sfxDucking: false } });
      const again = await svc.jobs.waitFor((await svc.startRender('ducked')).id, 240_000);
      expect(again.status, JSON.stringify(again.error)).toBe('succeeded');
      const m = (await svc.getRenderManifest(again.result!.renderId as string)) as { audio: AudioManifest; checks: Record<string, string> };
      expect(m.audio.sfxDucking).toBeNull();
      expect(m.checks.sfx).toBe('warn');
    } finally {
      await svc.updateConfig({ 'render.audio.sfxDuckingDb': null, 'render.audio.sfxMaskingQa': null });
    }
  }, 480_000);

  it('AUD-28 validate_project reports a masked sound effect before the render, with the message the render gives; fail mode makes it an error; the suggested ducking clears it', async () => {
    await svc.createProject({ ...sample, projectId: 'precheck' });
    const lic = { name: 'CC0-1.0', redistributable: true };
    await svc.uploadAsset(await wav('pbed.wav', 'aevalsrc=0.5*sin(2*PI*220*t)+0.3*sin(2*PI*330*t):s=48000:d=8'), { filename: 'pbed.wav', projectId: 'precheck', assetId: 'pbed', license: lic });
    await svc.uploadAsset(await wav('pwhoosh.wav', 'anoisesrc=d=0.6:c=white:a=0.6', "bandpass=f=1500:t=h:w=3000,volume='sin(PI*t/0.6)':eval=frame"), { filename: 'pwhoosh.wav', projectId: 'precheck', assetId: 'pwhoosh', license: lic });
    await svc.setAudio('precheck', { music: { asset: 'pbed', volume: 0.8 }, sfx: [{ asset: 'pwhoosh', atFrame: 60, volume: 1 }] });

    const before = await svc.validateProject('precheck');
    expect(before.ok).toBe(true);
    const warning = before.warnings.find((w) => w.path === 'audio.sfx.0')!;
    expect(warning.message).toMatch(/^sound effect 0 \("pwhoosh" at 2 s\) is [\d.]+ dB under the music .*audio\.music\.sfxDucking: \{ "depthDb": (\d+) \}\)$/);
    // The same measurement as the render: the render's issue has the same text.
    const job = await svc.startRender('precheck');
    const done = await svc.jobs.waitFor(job.id, 240_000);
    expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
    const rendered = ((await svc.getRenderManifest(done.result!.renderId as string)) as { audio: AudioManifest }).audio.qa!.issues.find((i) => i.rule === 'sfx.masked')!;
    expect(rendered.message).toBe(warning.message);

    await svc.updateConfig({ 'render.audio.sfxMaskingQa': 'fail' });
    try {
      const strict = await svc.validateProject('precheck');
      expect(strict.ok).toBe(false);
      expect(strict.errors).toEqual([{ path: 'audio.sfx.0', message: warning.message }]);
    } finally {
      await svc.updateConfig({ 'render.audio.sfxMaskingQa': null });
    }
    await svc.setAudio('precheck', { music: { sfxDucking: { depthDb: rendered.suggestedDuckingDb! } } });
    const after = await svc.validateProject('precheck');
    expect(after.warnings.filter((w) => w.path.startsWith('audio.sfx'))).toEqual([]);
    // Nothing to measure (no sound effects): no audio.sfx entries, and no FFmpeg run.
    await svc.setAudio('precheck', { sfx: [] });
    expect((await svc.validateProject('precheck')).warnings.filter((w) => w.path.startsWith('audio.sfx'))).toEqual([]);
  }, 480_000);

  it('AUD-14 refuses an invalid audio option before queueing', async () => {
    await expect(svc.startRender('mix', { audio: { loudness: 'loud' } })).rejects.toMatchObject({ status: 400 });
    await expect(svc.startRender('mix', { audio: { music: 'yes' } })).rejects.toMatchObject({ status: 400 });
  });
});

describe('audio plan and QA rule', () => {
  it('a render option beats the manifest, which beats the server default', async () => {
    const v02 = (await svc.getProject('mix')).manifest;
    const r = parseProject({ ...v02, audio: { ...v02.audio, loudness: 'podcast', mute: false, enabled: { music: false } } });
    if (!r.ok) throw new Error(JSON.stringify(r.issues));
    expect(resolveAudioPlan(r.project)).toMatchObject({ loudness: 'podcast', music: false, voice: true, mute: false });
    expect(resolveAudioPlan(r.project, { loudness: 'off', music: true, mute: true })).toMatchObject({ loudness: 'off', music: true, mute: true });
    const bare = parseProject({ ...v02, audio: {} });
    if (!bare.ok) throw new Error('sample');
    expect(resolveAudioPlan(bare.project, {}, { ...AUDIO_DEFAULTS, loudness: 'broadcast-atsc' }).loudness).toBe('broadcast-atsc');
  });

  it('AUD-22 the sfx.masked message: a volume within reach, or the music to lower when 2 is not enough', () => {
    const m = (marginDb: number, volume: number): Pick<AudioManifest, 'sfx' | 'sfxAudibility'> => ({
      sfx: [{ asset: 'pop', atFrame: 45, volume }],
      sfxAudibility: { thresholdDb: 3, cues: [{ cue: 0, asset: 'pop', atSeconds: 1.5, windowSeconds: 0.2, cueDb: -20, bedDb: -20 - marginDb, marginDb }] },
    });
    // 1 dB over a 3 dB threshold: 5 dB more brings it 3 dB past it (0.5 * 10^(5/20) = 0.89).
    const near = sfxMaskingIssues(m(1, 0.5));
    expect(near).toEqual([expect.objectContaining({ rule: 'sfx.masked', severity: 'warn', cue: 0, marginDb: 1, suggestedVolume: 0.89 })]);
    expect(near[0]!.message).toMatch(/is only 1 dB over the music and voice under it \(first 0\.2 s; wanted at least 3 dB over\).*raise its volume to about 0\.89 \(now 0\.5\)/);
    // 14 dB under: 20 dB is wanted (to 6 dB over); 0.5 -> 2 gives 12 dB, the music has to give the other 8.
    const far = sfxMaskingIssues(m(-14, 0.5));
    expect(far[0]).toMatchObject({ suggestedVolume: 2 });
    expect(far[0]!.message).toMatch(/is 14 dB under .*raise its volume to 2 \(now 0\.5\) and lower the music by about 8 dB .*audio\.gainDb\.sfx/);
    // At or over the threshold, or nothing under it: no warning.
    expect(sfxMaskingIssues(m(3, 1))).toEqual([]);
    expect(sfxMaskingIssues({ sfx: [], sfxAudibility: { thresholdDb: 3, cues: [{ cue: 0, asset: 'x', atSeconds: 0, windowSeconds: 0.1, cueDb: -10, bedDb: null, marginDb: null }] } })).toEqual([]);
    expect(sfxMaskingIssues({ sfx: [] })).toEqual([]);
  });

  it('AUD-27 sfx.masked: the ducking depth that clears it, failures in fail mode; how sfxDucking resolves', () => {
    const m = (marginDb: number, extra: Partial<AudioManifest> = {}) => ({
      sfx: [{ asset: 'pop', atFrame: 45, volume: 1 }],
      sfxAudibility: { thresholdDb: 3, cues: [{ cue: 0, asset: 'pop', atSeconds: 1.5, windowSeconds: 0.2, cueDb: -20, bedDb: -20 - marginDb, marginDb }] },
      music: { asset: 'bed', volume: 0.8 },
      ...extra,
    });
    // 4 dB under: 10 dB more puts it 3 dB past a 3 dB threshold; ducking by 10 dB does that.
    const off = sfxMaskingIssues(m(-4));
    expect(off[0]).toMatchObject({ severity: 'warn', suggestedDuckingDb: 10 });
    expect(off[0]!.message).toMatch(/; or duck the music under sound effects \(audio\.music\.sfxDucking: \{ "depthDb": 10 \}\)$/);
    // Already ducked by 6 dB: deepen it to 16. In fail mode the same issue is a failure.
    const on = sfxMaskingIssues(m(-4, { sfxDucking: { depthDb: 6, attackMs: 40, releaseMs: 300, windows: [[1.5, 1.7]] } }), 'fail');
    expect(on[0]).toMatchObject({ severity: 'fail', suggestedDuckingDb: 16 });
    expect(on[0]!.message).toMatch(/duck the music deeper under sound effects \(audio\.music\.sfxDucking\.depthDb about 16, now 6\)$/);
    // No music (only a voice under it), or more than 24 dB wanted: no ducking advice.
    expect(sfxMaskingIssues(m(-4, { music: null }))[0]).not.toHaveProperty('suggestedDuckingDb');
    expect(sfxMaskingIssues(m(-20))[0]).not.toHaveProperty('suggestedDuckingDb');
    // Unset: the server depth (0 = off); true: the defaults; an object: tuned; false or depth 0: off.
    expect(resolveSfxDucking(undefined)).toBeNull();
    expect(resolveSfxDucking(undefined, 6)).toEqual({ depthDb: 6, attackMs: 40, releaseMs: 300 });
    expect(resolveSfxDucking(true, 6)).toEqual(SFX_DUCKING_DEFAULTS);
    expect(resolveSfxDucking({ depthDb: 12, releaseMs: 500 })).toEqual({ depthDb: 12, attackMs: 40, releaseMs: 500 });
    expect(resolveSfxDucking(false, 6)).toBeNull();
    expect(resolveSfxDucking({ depthDb: 0 }, 6)).toBeNull();
    expect(resolveAudioPlan(parseOrThrow(), {}, { ...AUDIO_DEFAULTS, sfxDuckingDb: 6, sfxMaskingQa: 'fail' })).toMatchObject({ sfxDuckingDb: 6, sfxQa: 'fail' });
    expect(resolveAudioPlan(parseOrThrow())).toMatchObject({ sfxDuckingDb: 0, sfxQa: 'warn' });
  });

  it('AUD-15 off-target loudness is a warning in warn mode and a failure in fail mode; the LRA guideline only warns', async () => {
    // A -14 LUFS render checked against the EBU target: 9 LU off.
    const { file } = await render();
    const manifest = (): AudioManifest => ({
      music: null, voice: null, sfx: [], track: 'mixed', toggles: { mute: false, voice: true, music: true, sfx: true }, gainDb: { voice: 0, music: 0, sfx: 0 }, ducking: null,
      loudness: { preset: 'broadcast-ebu', target: { integrated: -23, truePeak: -1, lra: 0.5, tolerance: 1, truePeakCeiling: -1 }, input: null, normalisation: 'linear' },
    });
    const warn = await verifyAudio(tools, file, 30, manifest(), 'warn');
    expect(warn.failures).toEqual([]);
    expect(warn.manifest.qa!.ok).toBe(false);
    expect(warn.manifest.qa!.issues.map((i) => i.rule)).toContain('loudness.integrated');
    const fail = await verifyAudio(tools, file, 30, manifest(), 'fail');
    expect(fail.failures.join(' ')).toMatch(/integrated loudness is -1[345]\.\d+ LUFS, target -23/);
    expect(fail.manifest.qa!.issues.find((i) => i.rule === 'loudness.lra')?.severity ?? 'warn').toBe('warn');
    expect(fail.syncProblems).toEqual([]);
  }, 240_000);

  it('AUD-30 a silent stretch of 2 s or more in the delivered file is an audio.silence warning, never a failure; sound effects alone are not checked', async () => {
    // A tone, 3 s of digital silence, the tone again: 7 s of AAC.
    const file = join(dir, 'gap.m4a');
    await run(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'aevalsrc=0.5*sin(2*PI*440*t)*(lt(t\\,2)+gte(t\\,5)):s=48000:d=7', '-c:a', 'aac', file], 'fixture');
    const manifest = (music: boolean): AudioManifest => ({
      music: music ? { asset: 'bed', volume: 1 } : null, voice: null, sfx: [], track: 'mixed', toggles: { mute: false, voice: true, music: true, sfx: true }, gainDb: { voice: 0, music: 0, sfx: 0 }, ducking: null,
      loudness: { preset: 'off', target: null, input: null, normalisation: 'none' },
    });
    const r = await verifyAudio(tools, file, 30, manifest(true), 'fail', undefined, { sync: false, durationSeconds: 7 });
    expect(r.failures).toEqual([]);
    expect(r.manifest.silence).toMatchObject({ thresholdDb: -60, minSeconds: 2 });
    const [gap, ...more] = r.manifest.silence!.stretches;
    expect(more).toEqual([]);
    expect(gap!.startSeconds).toBeCloseTo(2, 1);
    expect(gap!.endSeconds).toBeCloseTo(5, 1);
    const issue = r.manifest.qa!.issues.find((i) => i.rule === 'audio.silence')!;
    expect(issue).toMatchObject({ severity: 'warn', startSeconds: gap!.startSeconds, endSeconds: gap!.endSeconds });
    expect(issue.message).toMatch(/^the audio is silent \(under -60 dB\) for [\d.]+ s, from 2\.\d\d s to [45]\.\d\d s: a gap that long sounds like a dropout/);
    // No music and no voice: the gaps between sound effects are the design, so nothing is measured.
    expect((await verifyAudio(tools, file, 30, manifest(false), 'warn', undefined, { sync: false, durationSeconds: 7 })).manifest.silence).toBeUndefined();
    // silencedetect's log, including a stretch that runs to the end (no silence_end) and one under 2 s.
    expect(parseSilences('silence_start: 1.5\nsilence_end: 2.9 | silence_duration: 1.4\nsilence_start: 6.2\n', 9)).toEqual([{ startSeconds: 6.2, endSeconds: 9, durationSeconds: 2.8 }]);
  }, 120_000);
});
