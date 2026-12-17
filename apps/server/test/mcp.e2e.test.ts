import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertDecodable, checkExpectation, frameStats, probe, resolveTools } from '@renderweld/media-pipeline';
import { tempDir } from '../../../packages/core/test/helpers';
import { startMockLicenceServer, type MockLicenceServer } from '../../../e2e/mock-licence/server.mjs';
import { cliCreateKey, startServerProcess, testDatabase, type ServerProcess } from './serverProcess';

/**
 * The whole agent journey over MCP only, against a real server process
 * (`tsx apps/server/src/main.ts`) with keys made by the CLI and the official
 * MCP SDK client over Streamable HTTP with Bearer auth. Real engines render a
 * 1080x1920 MP4 that is downloaded and checked with ffprobe.
 *
 * Needs a Chromium (RENDERWELD_CHROMIUM_PATH). Skips without one, unless
 * RENDERWELD_REQUIRE_BROWSER=1 (CI), which turns a missing browser into a failure.
 */
const browser = process.env.RENDERWELD_CHROMIUM_PATH;
const hasBrowser = Boolean(browser && existsSync(browser));
const requireBrowser = process.env.RENDERWELD_REQUIRE_BROWSER === '1';

describe('browser requirement', () => {
  it.runIf(requireBrowser)('RENDERWELD_REQUIRE_BROWSER=1: a browser must be configured', () => {
    expect(hasBrowser, `RENDERWELD_CHROMIUM_PATH=${browser ?? '(unset)'} does not point at a browser`).toBe(true);
  });
});

describe.skipIf(!hasBrowser)('agent journey over MCP against a real server process (needs RENDERWELD_CHROMIUM_PATH)', () => {
  const { dir, cleanup } = tempDir('reelforge-mcp-e2e-');
  const dataDir = join(dir, 'data');
  const sample = JSON.parse(readFileSync(new URL('../../../examples/sample-reel.json', import.meta.url), 'utf8'));
  let server: ServerProcess;
  let key: string;
  let readOnlyKey: string;
  let database: Awaited<ReturnType<typeof testDatabase>>;
  // Licence: the mode the sold image uses (required), against the mock licence server.
  let licenceServer: MockLicenceServer;
  const LICENCE_KEY = 'E2EAA-BCDEF-GHJKL-MNPQR-STUVW';

  beforeAll(async () => {
    licenceServer = await startMockLicenceServer({ orgId: 'e2eorg0000-mocklice', keys: [{ key: LICENCE_KEY, activationLimit: 1 }] });
    database = await testDatabase(dir);
    key = cliCreateKey(dataDir, 'agent', 'read,write,render', database.env);
    readOnlyKey = cliCreateKey(dataDir, 'viewer', 'read', database.env);
    server = await startServerProcess({
      ...database.env,
      RENDERWELD_DATA_DIR: dataDir,
      RENDERWELD_CACHE_DIR: resolve(__dirname, '../../../.render-cache'),
      RENDERWELD_CHROMIUM_PATH: browser!,
      RENDERWELD_LICENCE_MODE: 'required',
      RENDERWELD_LICENCE_KEY: LICENCE_KEY,
      RENDERWELD_LICENCE_SERVER_URL: licenceServer.url,
      RENDERWELD_LICENCE_ORG_ID: 'e2eorg0000-mocklice',
    });
  }, 120_000);
  afterAll(async () => {
    await server?.stop();
    await licenceServer?.close();
    await database?.drop();
    cleanup();
  });

  async function connect(k: string) {
    const client = new Client({ name: 'reelforge-e2e-agent', version: '0.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${k}` } } }));
    return client;
  }
  async function call(client: Client, name: string, args: Record<string, unknown>) {
    const r = await client.callTool({ name, arguments: args });
    const content = r.content as any[];
    return { isError: Boolean(r.isError), data: JSON.parse(content.find((c) => c.type === 'text').text), content };
  }
  async function ok(client: Client, name: string, args: Record<string, unknown>) {
    const r = await call(client, name, args);
    if (r.isError) throw new Error(`${name} failed: ${JSON.stringify(r.data)}`);
    return r;
  }

  it('licence from RENDERWELD_LICENCE_KEY is activated on start (mode required); get_licence shows it masked', async () => {
    const agent = await connect(key);
    const r = await ok(agent, 'get_licence', {});
    expect(r.data).toMatchObject({ mode: 'required', key: 'E2EAA-*****-*****-*****-*****', keySource: 'env (RENDERWELD_LICENCE_KEY)' });
    // The start-up check runs in the background; render_project would wait for it, get_licence does not.
    if (r.data.status === 'checking') await new Promise((ok) => setTimeout(ok, 2000));
    expect((await ok(agent, 'get_licence', {})).data).toMatchObject({ status: 'valid', renderAllowed: true });
    expect(licenceServer.activations(LICENCE_KEY)).toEqual([r.data.instanceId]);
    expect(server.output()).toMatch(/licence: valid/);
    expect(server.output()).not.toContain('BCDEF-GHJKL');
    await agent.close();
  });

  it('refuses a missing or wrong key with 401', async () => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    expect((await fetch(`${server.url}/mcp`, { method: 'POST', headers, body })).status).toBe(401);
    expect((await fetch(`${server.url}/mcp`, { method: 'POST', headers: { ...headers, authorization: 'Bearer rf_not_a_real_key_000000000000' }, body })).status).toBe(401);
    const client = new Client({ name: 'no-key', version: '0' });
    await expect(client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`)))).rejects.toThrow();
  });

  it('refuses tools that need a scope the key lacks (forbidden, the 403 of MCP)', async () => {
    const viewer = await connect(readOnlyKey);
    expect((await ok(viewer, 'list_themes', {})).data.themes.length).toBeGreaterThanOrEqual(2);
    const r = await call(viewer, 'create_project', { manifest: sample });
    expect(r.isError).toBe(true);
    expect(r.data.error.code).toBe('forbidden');
    expect(r.data.error.message).toMatch(/"write" scope/);
    const render = await call(viewer, 'render_project', { projectId: 'sample-reel' });
    expect(render.data.error.code).toBe('forbidden');
    await viewer.close();
  });

  it('returns a structured validation error for a bad manifest', async () => {
    const agent = await connect(key);
    const bad = {
      schemaVersion: '0.2',
      projectId: 'bad-one',
      title: 'Bad',
      output: { width: 1080, height: 1920, fps: 30, format: 'mp4' },
      scenes: [
        { id: 'hook', engine: 'remotion', template: 'kinetic-title', durationFrames: 900, props: { headline: '' } },
        { id: 'two', engine: 'after-effects', template: 'x', durationSeconds: 2 },
      ],
    };
    const r = await call(agent, 'create_project', { manifest: bad });
    expect(r.isError).toBe(true);
    expect(r.data.error.code).toBe('invalid_manifest');
    const paths = r.data.error.details.issues.map((i: any) => i.path);
    expect(paths).toEqual(expect.arrayContaining(['scenes.0.durationFrames', 'scenes.0.props.headline', 'scenes.1.engine']));
    const shape = await call(agent, 'create_project', { manifest: { ...sample, projectId: 'bad-two', output: { ...sample.output, fps: 29 } } });
    expect(shape.data.error.details.issues.some((i: any) => i.path.startsWith('output.fps'))).toBe(true);
    await agent.close();
  });

  it('does the whole journey: discover, create, edit with per-scene timing, theme, validate, render, download a checked MP4', async () => {
    const agent = await connect(key);
    const { tools } = await agent.listTools();
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(['get_capabilities', 'create_project', 'add_scene', 'render_project', 'get_render_output']));

    const caps = (await ok(agent, 'get_capabilities', {})).data;
    const engines = caps.engines.map((e: any) => e.id);
    expect(engines).toEqual(['remotion', 'motion-canvas', 'html', 'hyperframes']);
    for (const e of caps.engines) expect(e.available, `${e.id}: ${e.reason}`).toBe(true);
    const themes = (await ok(agent, 'list_themes', {})).data.themes.map((t: any) => t.id);
    expect(themes).toEqual(expect.arrayContaining(['default', 'midnight']));
    const templates = (await ok(agent, 'list_templates', {})).data.templates.map((t: any) => t.id);
    expect(templates).toEqual(['kinetic-title', 'remotion-layout', 'animated-explainer', 'motion-canvas-layout', 'html-title', 'html-layout', 'lower-third', 'numbered-steps', 'big-number', 'quote-card', 'bar-chart', 'line-chart', 'stat-grid', 'checklist', 'timeline', 'section-divider', 'countdown', 'before-after', 'cta-end-card', 'icon-row', 'feature-card', 'callout', 'logo-reveal', 'title-over-media', 'ticker', 'outro', 'pie-chart', 'table', 'compare', 'device-frame', 'chat', 'poll', 'hyperframes-layout', 'hyperframes-title']);

    expect((await ok(agent, 'create_project', { manifest: sample })).data.migratedFrom).toBe('0.1');
    await ok(agent, 'set_theme', { projectId: 'sample-reel', theme: 'midnight' });
    await ok(agent, 'add_scene', {
      projectId: 'sample-reel',
      scene: { id: 'outro', engine: 'remotion', template: 'kinetic-title', props: { headline: 'Render it yourself' }, durationSeconds: 2.5 },
    });
    await ok(agent, 'add_scene', {
      projectId: 'sample-reel',
      scene: {
        id: 'agent-html',
        engine: 'html',
        durationSeconds: 1,
        html: '<div class="pill">Agent-written HTML</div>',
        css: '#rf-root{display:flex;align-items:center;justify-content:center}.pill{font-size:80px;font-weight:800;color:var(--rf-text);background:var(--rf-accent);padding:40px 60px;border-radius:999px;animation:pop .5s ease-out both}@keyframes pop{from{transform:scale(.6)}to{transform:none}}',
      },
    });
    await ok(agent, 'add_scene', { projectId: 'sample-reel', scene: { id: 'card', engine: 'html', template: 'html-title', durationFrames: 45, props: { headline: 'Four engines, one timeline', kicker: 'HTML' } } });
    await ok(agent, 'add_scene', { projectId: 'sample-reel', scene: { id: 'hf', engine: 'hyperframes', template: 'hyperframes-title', durationSeconds: 1.5, props: { headline: 'HyperFrames, rendered locally' } } });
    // A layout scene (#287): picture-in-picture of an uploaded image and video, with a lower third.
    const media = (name: string, args: string[]) => {
      const f = join(dir, name);
      execFileSync('ffmpeg', ['-hide_banner', '-v', 'error', '-y', ...args, f]);
      return readFileSync(f).toString('base64');
    };
    const licence = { name: 'CC0-1.0', redistributable: true };
    await ok(agent, 'upload_asset', { projectId: 'sample-reel', assetId: 'still', filename: 'still.png', license: licence, dataBase64: media('still.png', ['-f', 'lavfi', '-i', 'color=c=#3a6ea5:s=320x240', '-frames:v', '1']) });
    await ok(agent, 'upload_asset', {
      projectId: 'sample-reel',
      assetId: 'clip',
      filename: 'clip.mp4',
      license: licence,
      dataBase64: media('clip.mp4', ['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=1', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p']),
    });
    await ok(agent, 'add_scene', {
      projectId: 'sample-reel',
      scene: {
        id: 'pip',
        engine: 'hyperframes',
        template: 'hyperframes-layout',
        durationSeconds: 1,
        props: { layout: { type: 'pip', corner: 'top-right' }, panes: [{ media: { asset: 'clip', fit: 'blur-fill' } }, { media: { asset: 'still', fit: 'cover' } }], lowerThird: { name: 'Layouts', title: 'Picture-in-picture over MCP' } },
      },
    });
    // Per-scene timing edits: seconds on one scene, frames on another, and a reorder.
    await ok(agent, 'update_scene', { projectId: 'sample-reel', sceneId: 'outro', patch: { durationSeconds: 2, props: { subline: 'Self-hosted' } } });
    await ok(agent, 'update_scene', { projectId: 'sample-reel', sceneId: 'hook', patch: { durationFrames: 75 } });
    const reordered = (await ok(agent, 'reorder_scenes', { projectId: 'sample-reel', order: ['hook', 'how-it-works', 'agent-html', 'card', 'hf', 'pip', 'outro'] })).data;
    expect(reordered.timing.map((t: any) => [t.id, t.startFrame, t.durationFrames])).toEqual([
      ['hook', 0, 75],
      ['how-it-works', 75, 120],
      ['agent-html', 195, 30],
      ['card', 225, 45],
      ['hf', 270, 45],
      ['pip', 315, 30],
      ['outro', 345, 60],
    ]);
    const report = (await ok(agent, 'validate_project', { projectId: 'sample-reel' })).data;
    expect(report.ok, JSON.stringify(report.errors)).toBe(true);
    expect(report.summary.totalFrames).toBe(405);

    const { job } = (await ok(agent, 'render_project', { projectId: 'sample-reel' })).data;
    let status = job;
    for (let i = 0; i < 400 && !['succeeded', 'failed', 'cancelled'].includes(status.status); i++) {
      await new Promise((r) => setTimeout(r, 1000));
      status = (await ok(agent, 'get_job', { jobId: job.id })).data;
    }
    if (status.status !== 'succeeded') {
      const logs = (await ok(agent, 'get_job_logs', { jobId: job.id, tail: 40 })).data.lines.join('\n');
      throw new Error(`render ${status.status}: ${JSON.stringify(status.error)}\n${logs}`);
    }

    const out = await ok(agent, 'get_render_output', { jobId: job.id });
    expect(out.data.checks).toEqual({ metadata: 'pass', decode: 'pass', duration: 'pass', avSync: 'pass', loudness: 'skipped', sfx: 'skipped', freeze: 'pass', black: 'warn', flash: 'pass', motion: 'pass', loop: 'skipped', seek: 'pass', text: 'pass', glyphs: 'pass' });
    // The text overflow check (#386) on real engines: the html scenes sampled while rendering, the HyperFrames scenes by
    // its layout audit (the layout scene with its staged picture and video); Remotion and Motion Canvas are not sampled.
    expect(out.data.videoQa.text).toEqual({ minSeconds: 1, samplesPerSecond: 4, sampledScenes: ['agent-html', 'card', 'hf', 'pip'], notSampledScenes: ['hook', 'how-it-works', 'outro'], runs: [], shortRuns: 0 });
    // Missing glyphs (#303) are checked in the same scenes; the sample's Latin text draws in its fonts.
    expect(out.data.videoQa.glyphs).toEqual({ checkedScenes: ['agent-html', 'card', 'hf', 'pip'], notCheckedScenes: ['hook', 'how-it-works', 'outro'], captionsChecked: false, findings: [] });
    // The picture checks (#294) on real engines: the Motion Canvas explainer shows one to two seconds of its empty
    // dark background before its title appears (1.80 s in CI, 1.07 s on a slower machine), which always reads as a
    // gap. The Remotion kinetic-title outro shows about half a second before its headline springs in: 0.53 s in CI,
    // just under the 0.5 s threshold elsewhere, so it is reported on some machines and not others. Nothing freezes
    // or flashes. (The thresholds themselves are tested exactly in packages/core/test/videoqa.test.ts.)
    const qa = JSON.stringify(out.data.videoQa);
    const found = out.data.videoQa.issues.map((i: any) => [i.rule, i.severity, i.scenes]);
    expect(found[0], qa).toEqual(['video.black', 'warning', ['how-it-works']]);
    expect(found.slice(1), qa).toEqual(found.length > 1 ? [['video.black', 'warning', ['outro']]] : []);
    for (const black of out.data.videoQa.issues) {
      expect(black.durationSeconds, qa).toBeGreaterThanOrEqual(0.5);
      expect(black.message).toContain('nothing on screen that long reads as a gap');
    }
    expect(out.content.some((c) => c.type === 'image' && c.mimeType === 'image/png')).toBe(true);
    // The contact sheet stored with the render (#379), from the real engines: first to last frame, one image on request.
    expect(out.data.contactSheet).toMatchObject({ file: 'contact-sheet.jpg', mode: 'auto' });
    expect([out.data.contactSheet.tiles[0].frame, out.data.contactSheet.tiles.at(-1).frame]).toEqual([0, 404]);
    const withSheet = await ok(agent, 'get_render_output', { jobId: job.id, includePoster: false, includeContactSheet: true });
    expect(withSheet.content.filter((c) => c.type === 'image').map((c: any) => c.mimeType)).toEqual(['image/jpeg']);
    expect(out.data.versions.engines).toMatchObject({ remotion: '4.0.545', 'motion-canvas': '3.17.2', hyperframes: 'hyperframes 0.9.77' });

    // Download with the same key from the URL the tool returned and check it independently.
    const res = await fetch(new URL(out.data.outputUrl, server.url), { headers: { Authorization: `Bearer ${key}` } });
    expect(res.status).toBe(200);
    const file = join(dir, 'final.mp4');
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    const tools2 = resolveTools();
    const info = await probe(tools2.ffprobe, file);
    expect(checkExpectation(info, { width: 1080, height: 1920, fps: 30, frames: 405, audio: true })).toEqual([]);
    expect(info.videoCodec).toBe('h264');
    expect(info.audioCodec).toBe('aac');
    expect(info.durationSeconds).toBeCloseTo(13.5, 1);
    await assertDecodable(tools2.ffmpeg, file);
    const first = await frameStats(tools2.ffmpeg, file, 0);
    expect(first.yMax - first.yMin).toBeGreaterThan(40); // non-empty thumbnail frame
    await agent.close();
  }, 600_000);
});
