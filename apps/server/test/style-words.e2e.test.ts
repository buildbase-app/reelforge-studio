import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PluginRegistry } from '@renderweld/core';
import { COLOR_TEMPERATURE_K, TONES, TONE_NAMES, lensFieldOfView } from '@renderweld/project-schema';
import { BUILT_IN_SKILLS } from '../src/skills/index';
import { startServer, type StartedServer } from '../src/index';
import { fakeEngine, tempDir } from '../../../packages/core/test/helpers';

/**
 * Creative direction as numbers over MCP and REST (#311, D-158): the brief's colorTemperatureK, lensMm and pace are
 * stored and validated by create_project / POST /v1/projects; style words no number backs are validate_project
 * warnings, and errors once validation.styleWords is "fail" (update_config / PATCH /v1/config, at once); the prompts
 * tell agents to write numbers.
 */
const { dir, cleanup } = tempDir('renderweld-style-words-e2e-');
let server: StartedServer;
let owner: string;
let client: Client;

beforeAll(async () => {
  server = await startServer(
    { dataDir: join(dir, 'data'), port: 0, host: '127.0.0.1' },
    { registry: new PluginRegistry().registerEngine(fakeEngine('html')), env: { RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_RATE_LIMIT_PER_MINUTE: '0', RENDERWELD_PRE_AUTH_RATE_LIMIT_PER_MINUTE: '0' }, quiet: true }
  );
  owner = (await server.service.keys.create('owner', ['admin', 'owner'])).key;
  client = new Client({ name: 'style-words-e2e', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${owner}` } } }));
}, 60_000);
afterAll(async () => {
  await client?.close();
  await server?.close();
  cleanup();
});

async function call(name: string, args: Record<string, unknown>) {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content as Array<{ type: string; text: string }>).find((c) => c.type === 'text')!.text;
  return { isError: Boolean(r.isError), data: JSON.parse(text) };
}
const rest = async (path: string, init: { method?: string; body?: unknown } = {}) => {
  const r = await fetch(`${server.url}${path}`, {
    method: init.method ?? 'GET',
    headers: { authorization: `Bearer ${owner}`, ...(init.body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  return { status: r.status, json: (await r.json()) as any };
};
const manifest = (projectId: string, brief: Record<string, unknown>) => ({
  schemaVersion: '0.2',
  projectId,
  title: 'Direction',
  brief,
  output: { width: 320, height: 320, fps: 30, format: 'mp4' },
  scenes: [{ id: 's', engine: 'html', template: 'html-title', durationSeconds: 2, props: { headline: 'Warm and fast' } }],
});

describe('creative direction as numbers over MCP and REST (#311)', () => {
  it('stores the numeric brief fields and refuses bad ones at their path', async () => {
    const brief = { style: 'warm, cinematic', colorTemperatureK: 3200, lensMm: 35, pace: { bpm: 120, shotSeconds: 2 } };
    const created = await call('create_project', { manifest: manifest('numbers', brief) });
    expect(created.isError).toBe(false);
    expect((await call('get_project', { projectId: 'numbers' })).data.manifest.brief).toEqual(brief);
    const bad = await rest('/v1/projects', { method: 'POST', body: manifest('bad-numbers', { colorTemperatureK: 'warm', lensMm: 2 }) });
    expect(bad.status).toBe(422);
    expect(bad.json.error.details.issues.map((i: { path: string }) => i.path).sort()).toEqual(['brief.colorTemperatureK', 'brief.lensMm']);
    const schema = await call('get_project_schema', {});
    expect(JSON.stringify(schema.data)).toContain('colorTemperatureK');
  });

  it('style words are warnings, then errors with validation.styleWords "fail" set over REST, at once', async () => {
    expect((await call('create_project', { manifest: manifest('words', { style: 'snappy and warm' }) })).isError).toBe(false);
    const warn = await call('validate_project', { projectId: 'words' });
    expect(warn.data.ok).toBe(true);
    expect(warn.data.warnings.filter((w: { path: string }) => w.path === 'brief.style')).toHaveLength(2);

    expect((await rest('/v1/config', { method: 'PATCH', body: { 'validation.styleWords': 'fail' } })).status).toBe(200);
    try {
      const strict = await rest('/v1/projects/words/validate', { method: 'POST' });
      expect(strict.status).toBe(200);
      expect(strict.json.ok).toBe(false);
      expect(strict.json.errors).toEqual([
        { path: 'brief.style', message: expect.stringMatching(/"snappy" .*motion\.ease/) },
        { path: 'brief.style', message: expect.stringMatching(/"warm" .*brief\.colorTemperatureK/) },
      ]);
      const render = await call('render_project', { projectId: 'words' });
      expect(render.isError).toBe(true);
      expect(JSON.stringify(render.data)).toMatch(/validation_failed.*brief\.style/);
    } finally {
      expect((await call('update_config', { settings: { 'validation.styleWords': null } })).isError).toBe(false);
    }
    expect((await call('validate_project', { projectId: 'words' })).data.ok).toBe(true);
  });

  it('plan_reel, make_reel, brief_intake and review_reel tell agents to write numbers, not adjectives', async () => {
    const text = async (name: string, args: Record<string, string>) =>
      ((await client.getPrompt({ name, arguments: args })).messages[0]!.content as { text: string }).text;
    for (const t of [await text('plan_reel', { brief: 'a launch' }), await text('make_reel', { topic: 'a launch' }), await text('brief_intake', { request: 'a launch' })]) {
      expect(t).toMatch(/colorTemperatureK/);
      expect(t).toMatch(/lensMm/);
      expect(t).toMatch(/pace/);
    }
    expect(await text('review_reel', { projectId: 'numbers' })).toMatch(/style words.*backed by numbers/i);
  });

  it('brief.tone (#972): one of three tones, backed by numbers; another word is refused with the tones; the prompts say how', async () => {
    expect((await call('create_project', { manifest: manifest('tone', { tone: 'energetic' }) })).isError).toBe(false);
    const warn = await call('validate_project', { projectId: 'tone' });
    expect(warn.data.ok).toBe(true);
    expect(warn.data.warnings).toContainEqual({ path: 'brief.tone', message: expect.stringContaining('set theme motionSpeed 1.5, motion.ease "out-expo"') });
    // Its numbers set: nothing to report.
    expect((await call('update_project', { projectId: 'tone', patch: { brief: { pace: { shotSeconds: 2 } }, theme: { base: 'default', tokens: { motionSpeed: 1.5, motion: { ease: 'out-expo' } } } } })).isError).toBe(false);
    expect((await call('validate_project', { projectId: 'tone' })).data.warnings.filter((w: { path: string }) => w.path === 'brief.tone')).toEqual([]);
    // What every agent of the acceptance run tried: a free-text tone. The error names the tones and their numbers.
    const bad = await call('create_project', { manifest: manifest('bad-tone', { tone: 'calm and trustworthy' }) });
    expect(bad.isError).toBe(true);
    expect(bad.data.error.details.issues).toEqual([{ path: 'brief.tone', message: expect.stringMatching(/^brief\.tone is one of calm, friendly, energetic; .*calm: theme motionSpeed 0\.8/) }]);
    const text = async (name: string, args: Record<string, string>) =>
      ((await client.getPrompt({ name, arguments: args })).messages[0]!.content as { text: string }).text;
    for (const t of [await text('plan_reel', { brief: 'a launch' }), await text('make_reel', { topic: 'a launch' }), await text('brief_intake', { request: 'a launch' })]) {
      expect(t).toContain('energetic: theme motionSpeed 1.5');
    }
    // The opener is chosen by what the brief leads with (guidance, not a rule).
    expect(await text('plan_reel', { brief: 'a launch' })).toContain('a number (big-number), a picture or clip (title-over-media)');
    expect(client.getInstructions()).toContain('the opener too: a number (big-number)');
    expect(client.getInstructions()).toContain('brief.tone (calm, friendly or energetic)');
  });

  it('the skills give the same numbers as the code: kelvin range and lens angles', () => {
    const body = (name: string) => BUILT_IN_SKILLS.find((x) => x.name === name)!.body.replace(/\s+/g, ' ');
    expect(body('video-brief')).toContain(`kelvin, ${COLOR_TEMPERATURE_K.min} to ${COLOR_TEMPERATURE_K.max}`);
    const cam = body('camera-language');
    const across = (mm: number) => Math.round(lensFieldOfView(mm).horizontalDeg);
    expect(cam).toContain(`24 mm sees ${across(24)}° across, 50 mm ${across(50)}°, 85 mm ${across(85)}°`);
    expect(cam).toContain(`35 mm to 50 mm is ${(50 / 35).toFixed(2)}x`);
    // The tone presets in the skill are the code's (#972).
    const brief = body('video-brief');
    for (const t of TONE_NAMES) expect(brief).toContain(`\`${t}\`: ${t === 'calm' ? 'theme ' : ''}\`motionSpeed\` ${TONES[t].motionSpeed}, ${t === 'calm' ? '`motion.ease` ' : ''}"${TONES[t].ease}"`);
  });
});
