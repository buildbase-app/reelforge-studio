import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PluginRegistry } from '@renderweld/core';
import { resolveTools, run } from '@renderweld/media-pipeline';
import { startServer, type StartedServer } from '../src/index';
import { fakeEngine, tempDir } from '../../../packages/core/test/helpers';

/**
 * Render toggles over REST and MCP (#298, #301): a voice with a script and no audio is refused (voice_not_generated)
 * on render_project and the whole-project preview, and renders when the voice is muted or off; the per-render ducking
 * depth and bus gains are accepted with bounds and recorded in the render manifest; captions { mode, language }.
 */
const { dir, cleanup } = tempDir('renderweld-toggles-e2e-');
const tools = resolveTools();
let server: StartedServer;
let key: string;
let client: Client;

beforeAll(async () => {
  server = await startServer(
    { dataDir: join(dir, 'data'), port: 0, host: '127.0.0.1' },
    { registry: new PluginRegistry().registerEngine(fakeEngine('html')), env: { RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_RATE_LIMIT_PER_MINUTE: '0', RENDERWELD_PRE_AUTH_RATE_LIMIT_PER_MINUTE: '0' }, quiet: true }
  );
  key = (await server.service.keys.create('agent', ['read', 'write', 'render'])).key;
  client = new Client({ name: 'toggles-e2e', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
}, 60_000);
afterAll(async () => {
  await client?.close();
  await server?.close();
  cleanup();
});

async function call(name: string, args: Record<string, unknown>) {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content as Array<{ type: string; text: string }>).find((c) => c.type === 'text')!.text;
  // Arguments the tool's schema refuses come back as an MCP error text, not JSON.
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    data = { text };
  }
  return { isError: Boolean(r.isError), data };
}
const rest = async (path: string, init: { method?: string; body?: unknown } = {}) => {
  const r = await fetch(`${server.url}${path}`, {
    method: init.method ?? 'POST',
    headers: { authorization: `Bearer ${key}`, ...(init.body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  return { status: r.status, json: (await r.json().catch(() => null)) as any };
};
async function finished(jobId: string) {
  for (;;) {
    const j = await rest(`/v1/jobs/${jobId}?wait=45`, { method: 'GET' });
    if (j.json.status === 'succeeded' || j.json.status === 'failed') {
      expect(j.json.status, JSON.stringify(j.json.error)).toBe('succeeded');
      return j.json.result.renderId as string;
    }
  }
}
const manifest = (projectId: string, extra: Record<string, unknown> = {}) => ({
  schemaVersion: '0.2',
  projectId,
  title: 'Toggles',
  output: { width: 320, height: 320, fps: 30, format: 'mp4' },
  scenes: [
    { id: 'a', engine: 'html', template: 'html-title', durationSeconds: 2, props: { headline: 'One' } },
    { id: 'b', engine: 'html', template: 'html-title', durationSeconds: 2, props: { headline: 'Two' } },
  ],
  ...extra,
});
async function wav(name: string, source: string) {
  const file = join(dir, name);
  await run(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', source, '-af', 'pan=stereo|c0=c0|c1=c0,aformat=sample_rates=48000', file], 'fixture');
  return readFileSync(file);
}

describe('voice with a script and no audio over REST and MCP (#301)', () => {
  it('TGE-1 render_project and a whole-project preview are refused with voice_not_generated; muted or voice off renders', async () => {
    expect((await rest('/v1/projects', { body: manifest('unvoiced', { audio: { voice: { provider: 'elevenlabs', text: 'Hello there.' } } }) })).status).toBe(201);
    const viaRest = await rest('/v1/projects/unvoiced/renders', { body: {} });
    expect(viaRest.status).toBe(422);
    expect(viaRest.json.error).toMatchObject({ code: 'voice_not_generated', details: { path: 'audio.voice.asset' } });
    expect(viaRest.json.error.message).toMatch(/generate_voice/);
    const viaMcp = await call('render_project', { projectId: 'unvoiced' });
    expect(viaMcp.isError).toBe(true);
    expect(viaMcp.data.error).toMatchObject({ code: 'voice_not_generated' });
    expect((await rest('/v1/projects/unvoiced/preview', { body: {} })).json.error.code).toBe('voice_not_generated');
    expect((await call('preview_scene', { projectId: 'unvoiced' })).data.error.code).toBe('voice_not_generated');
    // Nothing plays the voice: these render.
    const muted = await rest('/v1/projects/unvoiced/renders', { body: { audio: { mute: true } } });
    expect(muted.status, JSON.stringify(muted.json)).toBe(202);
    await finished(muted.json.job.id);
    const voiceOff = await call('render_project', { projectId: 'unvoiced', audio: { voice: false } });
    expect(voiceOff.isError, JSON.stringify(voiceOff.data)).toBe(false);
    await finished(voiceOff.data.job.id);
    const scene = await call('preview_scene', { projectId: 'unvoiced', sceneId: 'a' });
    expect(scene.isError, JSON.stringify(scene.data)).toBe(false);
  }, 240_000);
});

describe('per-render ducking, gains and caption language over REST and MCP (#298)', () => {
  beforeAll(async () => {
    expect((await rest('/v1/projects', { body: manifest('mixed', { captions: { language: 'en', cues: [{ start: 0.2, end: 1.8, text: 'Hello.' }], tracks: { de: { cues: [{ start: 0.2, end: 1.8, text: 'Hallo.' }] } } } }) })).status).toBe(201);
    const lic = { name: 'CC0-1.0', redistributable: true };
    await server.service.uploadAsset(await wav('m.wav', 'aevalsrc=0.2*sin(2*PI*220*t):s=48000:d=5'), { filename: 'm.wav', projectId: 'mixed', assetId: 'music', license: lic });
    await server.service.uploadAsset(await wav('v.wav', "aevalsrc='0.3*sin(2*PI*2000*t)*between(t,1,2)':s=48000:d=3"), { filename: 'v.wav', projectId: 'mixed', assetId: 'voice', license: lic });
    expect((await rest('/v1/projects/mixed/audio', { method: 'PATCH', body: { music: { asset: 'music', ducking: true }, voice: { asset: 'voice' } } })).status).toBe(200);
  }, 60_000);

  it('TGE-2 ducking and gainDb are accepted with bounds and recorded in the render manifest, the same over REST and MCP', async () => {
    const audio = { ducking: { depthDb: 9 }, gainDb: { music: -4, voice: 2 } };
    const viaRest = await rest('/v1/projects/mixed/renders', { body: { audio } });
    expect(viaRest.status, JSON.stringify(viaRest.json)).toBe(202);
    const viaMcp = await call('render_project', { projectId: 'mixed', audio });
    expect(viaMcp.isError, JSON.stringify(viaMcp.data)).toBe(false);
    for (const jobId of [viaRest.json.job.id, viaMcp.data.job.id]) {
      const m = (await server.service.getRenderManifest(await finished(jobId))) as any;
      expect(m.audio.overrides).toEqual(audio);
      expect(m.audio.gainDb).toEqual({ voice: 2, music: -4, sfx: 0 });
      expect(m.audio.ducking).toMatchObject({ depthDb: 9, attackMs: 120 });
    }
    const tooDeep = await rest('/v1/projects/mixed/renders', { body: { audio: { ducking: { depthDb: 50 } } } });
    expect(tooDeep.status).toBe(400);
    expect(tooDeep.json.error.message).toMatch(/ducking/);
    const tooLoud = await call('render_project', { projectId: 'mixed', audio: { gainDb: { music: 20 } } });
    expect(tooLoud.isError).toBe(true);
    expect(JSON.stringify(tooLoud.data)).toMatch(/gainDb/);
  }, 240_000);

  it('TGE-3 captions { mode, language } over REST and MCP: that language only', async () => {
    const viaRest = await rest('/v1/projects/mixed/renders', { body: { captions: { mode: 'sidecar', language: 'de' } } });
    expect(viaRest.status, JSON.stringify(viaRest.json)).toBe(202);
    const viaMcp = await call('render_project', { projectId: 'mixed', captions: { mode: 'sidecar', language: 'de' } });
    expect(viaMcp.isError, JSON.stringify(viaMcp.data)).toBe(false);
    for (const jobId of [viaRest.json.job.id, viaMcp.data.job.id]) {
      const r = await server.service.getRender(await finished(jobId));
      expect(r.captions!.files.map((f) => f.file)).toEqual(['captions.de.srt', 'captions.de.vtt', 'captions.de.ass']);
    }
    const unknown = await call('render_project', { projectId: 'mixed', captions: { language: 'fr' } });
    expect(unknown.data.error).toMatchObject({ code: 'bad_request', details: { languages: ['en', 'de'] } });
  }, 240_000);
});
