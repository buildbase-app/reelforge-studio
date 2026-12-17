import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { levelEnvelope, resolveTools, run, windowLevelDb } from '@renderweld/media-pipeline';
import { overrideDucking } from '@renderweld/project-schema';
import { PluginRegistry, RenderWeldService, createMemoryRepositories, resolveAudioPlan, type AudioManifest } from '../src/index';
import { fakeEngine, tempDir } from './helpers';

// Render toggles of #298 and the voice rule of #301, through the service with the fake engines and synthetic audio:
// a voice with a script and no audio is refused unless nothing plays it; per-render ducking depth and bus gains change
// the measured mix and are recorded; one caption language per render.
const { dir, cleanup } = tempDir('renderweld-toggles-');
afterAll(cleanup);
const sample = JSON.parse(readFileSync(new URL('../../../examples/sample-reel.json', import.meta.url), 'utf8'));
const tools = resolveTools();
const lic = { name: 'CC0-1.0', redistributable: true };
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
  // Music: tones at 220 and 330 Hz. Voice: pink noise above 1.5 kHz in two bursts (1-2.5 s and 3.5-4.8 s of the file).
  // The two never share a band, so a low-pass of the delivered file is the music and a high-pass is the voice.
  await svc.uploadAsset(await wav('music.wav', 'aevalsrc=0.25*sin(2*PI*220*t)+0.15*sin(2*PI*330*t):s=48000:d=8'), { filename: 'music.wav', projectId: 'mix', assetId: 'music', license: lic });
  await svc.uploadAsset(await wav('voice.wav', 'anoisesrc=d=5:c=pink:a=0.5', "highpass=f=1500,highpass=f=1500,lowpass=f=6000,volume='if(between(t,1,2.5)+between(t,3.5,4.8),1,0)':eval=frame"), { filename: 'voice.wav', projectId: 'mix', assetId: 'voice', license: lic });
  await svc.setAudio('mix', { music: { asset: 'music', volume: 1, ducking: true }, voice: { asset: 'voice', startFrame: 15 } });
}, 120_000);

async function render(id: string, opts: Record<string, unknown> = {}) {
  const job = await svc.startRender(id, opts);
  const done = await svc.jobs.waitFor(job.id, 240_000);
  expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
  const renderId = done.result!.renderId as string;
  return { renderId, file: (await svc.renderFile(renderId)).path, manifest: (await svc.getRenderManifest(renderId)) as { audio: AudioManifest; captions?: any } };
}

/** The level (dB RMS) of one band of the delivered file over a window: low = the music, high = the voice. */
async function bandLevel(file: string, band: 'low' | 'high', start: number, seconds: number) {
  const out = join(dir, `band-${band}-${Math.random().toString(36).slice(2)}.wav`);
  const af = band === 'low' ? 'lowpass=f=400,lowpass=f=400,lowpass=f=400' : 'highpass=f=1500,highpass=f=1500,highpass=f=1500';
  await run(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-i', file, '-map', '0:a:0', '-af', af, out], 'band');
  return windowLevelDb(await levelEnvelope(tools.ffmpeg, out), start, seconds)!;
}
// Output seconds: the voice starts at 0.5 s, so speech is 1.5-3.0 s and 4.0-5.3 s; 0.6-1.1 s is music alone.
const QUIET = [0.6, 0.5] as const;
const SPEECH = [2.0, 0.6] as const;

describe('voice with a script and no audio (#301)', () => {
  beforeAll(async () => {
    await svc.createProject({ ...sample, projectId: 'unvoiced' });
    await svc.setAudio('unvoiced', { voice: { provider: 'elevenlabs', text: 'Made on your own machine.' } });
  });

  it('TOG-1 refuses the render and the whole-project preview with voice_not_generated and how to fix it; validation keeps the warning', async () => {
    const err = await svc.startRender('unvoiced').catch((e) => e);
    expect(err).toMatchObject({ code: 'voice_not_generated', status: 422, details: { path: 'audio.voice.asset' } });
    expect(err.message).toMatch(/generate_voice/);
    expect(err.message).toMatch(/voice: false/);
    await expect(svc.renderProject('unvoiced')).rejects.toMatchObject({ code: 'voice_not_generated' });
    await expect(svc.preview('unvoiced')).rejects.toMatchObject({ code: 'voice_not_generated' });
    const report = await svc.validateProject('unvoiced');
    expect(report.warnings.some((w) => w.path === 'audio.voice.asset')).toBe(true);
  });

  it('TOG-2 renders when nothing plays the voice: muted, voice off for the render or in the manifest, a one-scene preview', async () => {
    for (const audio of [{ mute: true }, { voice: false }]) {
      const done = await svc.jobs.waitFor((await svc.startRender('unvoiced', { audio })).id, 240_000);
      expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
    }
    const scene = (await svc.getProject('unvoiced')).manifest.scenes[0]!.id;
    expect((await svc.jobs.waitFor((await svc.preview('unvoiced', { sceneId: scene })).id, 240_000)).status).toBe('succeeded');
    await svc.setAudio('unvoiced', { enabled: { voice: false } });
    try {
      expect((await svc.jobs.waitFor((await svc.startRender('unvoiced')).id, 240_000)).status).toBe('succeeded');
    } finally {
      await svc.setAudio('unvoiced', { enabled: null });
    }
  }, 480_000);
});

describe('per-render ducking and gains (#298, #301)', () => {
  it('TOG-3 the render\'s ducking depth sets how far the measured music drops under the voice, and is recorded', async () => {
    const drop = async (file: string) => (await bandLevel(file, 'low', ...SPEECH)) - (await bandLevel(file, 'low', ...QUIET));
    const deep = await render('mix', { audio: { loudness: 'off' } });
    expect(deep.manifest.audio.ducking!.depthDb).toBe(18);
    expect(deep.manifest.audio.overrides).toBeUndefined();
    const shallow = await render('mix', { audio: { loudness: 'off', ducking: { depthDb: 6 } } });
    expect(shallow.manifest.audio.ducking).toMatchObject({ depthDb: 6, attackMs: 120, releaseMs: 400 });
    expect(shallow.manifest.audio.overrides).toEqual({ ducking: { depthDb: 6 } });
    const off = await render('mix', { audio: { loudness: 'off', ducking: false } });
    expect(off.manifest.audio.ducking).toBeNull();
    const [d, s, o] = [await drop(deep.file), await drop(shallow.file), await drop(off.file)];
    expect(Math.abs(d + 18), `deep ${d}`).toBeLessThan(1.5);
    expect(Math.abs(s + 6), `shallow ${s}`).toBeLessThan(1.5);
    expect(Math.abs(o), `off ${o}`).toBeLessThan(1);
  }, 480_000);

  it('TOG-4 the render\'s music and voice gains change the measured buses by their dB, and are recorded', async () => {
    const base = await render('mix', { audio: { loudness: 'off', ducking: false } });
    const quieter = await render('mix', { audio: { loudness: 'off', ducking: false, gainDb: { music: -12, voice: -6 } } });
    expect(base.manifest.audio.gainDb).toEqual({ voice: 0, music: 0, sfx: 0 });
    expect(quieter.manifest.audio.gainDb).toEqual({ voice: -6, music: -12, sfx: 0 });
    expect(quieter.manifest.audio.overrides).toEqual({ ducking: false, gainDb: { music: -12, voice: -6 } });
    const music = (await bandLevel(quieter.file, 'low', ...QUIET)) - (await bandLevel(base.file, 'low', ...QUIET));
    const voice = (await bandLevel(quieter.file, 'high', ...SPEECH)) - (await bandLevel(base.file, 'high', ...SPEECH));
    expect(Math.abs(music + 12), `music ${music}`).toBeLessThan(1);
    expect(Math.abs(voice + 6), `voice ${voice}`).toBeLessThan(1);
  }, 480_000);

  it('TOG-5 refuses out-of-range values before queueing; the render option is laid over the manifest\'s ducking', async () => {
    for (const audio of [{ ducking: { depthDb: 41 } }, { gainDb: { music: 13 } }, { gainDb: { music: -61 } }, { gainDb: { bass: 1 } }, { ducking: 'deep' }]) {
      await expect(svc.startRender('mix', { audio })).rejects.toMatchObject({ code: 'bad_request' });
    }
    expect(overrideDucking({ depthDb: 10, releaseMs: 900 }, { depthDb: 4 })).toEqual({ depthDb: 4, releaseMs: 900 });
    expect(overrideDucking(false, true)).toBe(true);
    expect(overrideDucking({ depthDb: 10 }, true)).toEqual({ depthDb: 10 });
    expect(overrideDucking(true, false)).toBe(false);
    expect(overrideDucking(true, undefined)).toBe(true);
    const p = (await svc.getProject('mix')).manifest;
    expect(resolveAudioPlan(p, { gainDb: { music: -3 } })).toMatchObject({ gainDb: { music: -3 } });
    expect(resolveAudioPlan(p, {})).not.toHaveProperty('gainDb');
  });
});

describe('caption language per render (#298)', () => {
  beforeAll(async () => {
    await svc.createProject({ ...sample, projectId: 'langs' });
    await svc.updateProject('langs', {
      captions: { language: 'en', cues: [{ start: 0.5, end: 2.5, text: 'Made on your own machine.' }], tracks: { es: { cues: [{ start: 0.5, end: 2.5, text: 'Hecho en tu propia máquina.' }] } } },
    });
  });

  it('TOG-6 { mode, language } burns that language and writes only its sidecars', async () => {
    const all = await render('langs', { captions: 'sidecar' });
    expect(all.manifest.captions.tracks.map((t: any) => t.language)).toEqual(['en', 'es']);
    const es = await render('langs', { captions: { mode: 'both', language: 'es' } });
    expect(es.manifest.captions).toMatchObject({ mode: 'both', burned: true, burnLanguage: 'es' });
    expect(es.manifest.captions.tracks.map((t: any) => [t.language, t.burned])).toEqual([['es', true]]);
    const files = (await svc.getRender(es.renderId)).captions!.files.map((f) => f.file);
    expect(files).toEqual(['captions.es.srt', 'captions.es.vtt', 'captions.es.ass']);
    const en = await render('langs', { captions: { mode: 'sidecar', language: 'EN' } });
    expect((await svc.getRender(en.renderId)).captions!.files.map((f) => f.file)).toEqual(['captions.srt', 'captions.vtt', 'captions.ass']);
  }, 480_000);

  it('TOG-7 a language the project does not have, or a malformed one, is refused before queueing', async () => {
    await expect(svc.startRender('langs', { captions: { mode: 'burned', language: 'fr' } })).rejects.toMatchObject({ code: 'bad_request', details: { languages: ['en', 'es'] } });
    await expect(svc.startRender('langs', { captions: { language: 'en_US' } })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(svc.startRender('langs', { captions: { mode: 'loud' } })).rejects.toMatchObject({ code: 'bad_request' });
  });
});
