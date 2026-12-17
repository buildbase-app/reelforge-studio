/**
 * The scene clip cache (#351, D-161), its key and its store, without a render.
 *
 * CCK-1 the key is stable: the same inputs give the same key whatever the order of object keys, and a fixed input
 *       gives a recorded value (a change to how keys are made must bump CLIP_KEY_VERSION, never pass silently).
 * CCK-2 every input that reaches the engine changes the key; the scene's place in the timeline and its transition
 *       (made at assembly over the clips, D-149) do not.
 * CCK-3 the assets in the key: the ones the scene or theme names, and every font; their bytes, not their ids.
 * CCK-4 the engine context guard: every field an engine's render() gets is either in the key or listed as not
 *       deciding pixels, so a new context field cannot slip past the key.
 * CCS-1..5 the store: round trip, a tampered clip or entry is refused and deleted, another workspace's entry is
 *       refused (and unreachable through the workspace's driver), least recently used eviction, age and purge.
 */
import { writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BUILTIN_THEMES, timeline, type Project, type ThemeTokens } from '@renderweld/project-schema';
import { CLIP_KEY_VERSION, ClipCache, clipKey, fileSha256, sceneAssetHashes, sceneAssetIds, workspaceKeyPrefix, type ClipCacheEntry, type ClipKeyInput, type ResolvedAsset } from '../src/index';
import { scopeDriver } from '../src/storage/scoped';
import { memoryStorage, tempDir } from './helpers';

const { dir, cleanup } = tempDir('renderweld-clipcache-');
afterAll(cleanup);

const theme: ThemeTokens = BUILTIN_THEMES[0]!.tokens;
const project = {
  output: { width: 360, height: 640, fps: 30, format: 'mp4' },
  scenes: [
    { id: 'a', engine: 'html', template: 'html-title', durationSeconds: 1, props: { headline: 'One' } },
    { id: 'b', engine: 'html', template: 'html-title', durationSeconds: 2, props: { headline: 'Two', media: { asset: 'hero', fit: 'cover' } }, transitionIn: { type: 'crossfade', durationFrames: 6 } },
  ],
} as unknown as Project;
const [sceneA, sceneB] = timeline(project);

const base: ClipKeyInput = {
  workspaceId: 'default',
  scene: sceneB!,
  output: project.output,
  theme,
  platform: 'tiktok',
  engine: { id: 'html', identity: 'renderweld-html/0.1.0; Chrome 1' },
  assets: [{ id: 'hero', mediaType: 'image', sha256: 'a'.repeat(64) }],
  environment: { server: '1.0.0', code: 'c'.repeat(64), ffmpeg: 'ffmpeg version 6.1.1', ffprobe: 'ffprobe version 6.1.1', encoder: { threads: 2, lookahead: 20 }, formats: { aacKbps: 192 }, fonts: 'f'.repeat(64), arch: 'x64' },
};

describe('scene clip key (#351)', () => {
  it('CCK-1 the same inputs give the same key; a fixed input gives the recorded key', () => {
    const k = clipKey(base);
    expect(k).toMatch(/^[0-9a-f]{64}$/);
    const reordered = JSON.parse(JSON.stringify({ ...base, theme: Object.fromEntries(Object.entries(theme).reverse()) })) as ClipKeyInput;
    expect(clipKey({ ...reordered, scene: sceneB! })).toBe(k);
    expect(clipKey({ ...base, assets: [...base.assets].reverse() })).toBe(k);
    expect(CLIP_KEY_VERSION).toBe(1);
    expect(k).toBe('a95196b5eb27af9ef07859868c057fe5dcb924b2fca13c26f043a76088299de3');
  });

  it('CCK-2 every input that reaches the engine changes the key; the position and transition do not', () => {
    const k = clipKey(base);
    const s = sceneB!;
    const variants: Record<string, ClipKeyInput> = {
      'scene text': { ...base, scene: { ...s, props: { ...s.props, headline: 'Changed' } } },
      'scene id': { ...base, scene: { ...s, id: 'c' } },
      'scene template': { ...base, scene: { ...s, template: 'html-layout' } },
      'scene engine': { ...base, scene: { ...s, engine: 'hyperframes' } },
      'scene frames': { ...base, scene: { ...s, durationFrames: s.durationFrames + 1 } },
      'scene html': { ...base, scene: { ...s, html: '<p>x</p>' } },
      'scene css': { ...base, scene: { ...s, css: 'p{}' } },
      'scene assets list': { ...base, scene: { ...s, assets: ['hero'] } },
      // Pan and zoom on the scene's media (D-160): a prop, so in the key with the rest of the scene.
      'media motion': { ...base, scene: { ...s, props: { ...s.props, media: { asset: 'hero', fit: 'cover', motion: 'zoom-in' } } } },
      'media motion end state': { ...base, scene: { ...s, props: { ...s.props, media: { asset: 'hero', fit: 'cover', motion: { from: { focusX: 50, focusY: 50, scale: 1 }, to: { focusX: 50, focusY: 50, scale: 1.2 } } } } } },
      'media motion easing': { ...base, scene: { ...s, props: { ...s.props, media: { asset: 'hero', fit: 'cover', motion: { from: { focusX: 50, focusY: 50, scale: 1 }, to: { focusX: 50, focusY: 50, scale: 1.2 }, easing: 'linear' } } } } },
      // Scene b is last, so it holds its end (D-159); followed by a cut it would animate out: other pixels.
      'scene no longer holds its end': { ...base, scene: { ...s, holdEnd: undefined } },
      'output width': { ...base, output: { ...base.output, width: 362 } },
      'output height': { ...base, output: { ...base.output, height: 642 } },
      'output fps': { ...base, output: { ...base.output, fps: 25 } },
      'output format': { ...base, output: { ...base.output, format: 'webm' } as ClipKeyInput['output'] },
      'theme colour': { ...base, theme: { ...theme, colors: { ...theme.colors, background: '#000001' } } },
      'theme font': { ...base, theme: { ...theme, fontFamily: 'Georgia, serif' } },
      'theme motion': { ...base, theme: { ...theme, motionSpeed: 1.5 } as ThemeTokens },
      platform: { ...base, platform: 'youtube' },
      'no platform': { ...base, platform: undefined },
      'frame range': { ...base, frameRange: [0, 29] },
      'other frame range': { ...base, frameRange: [30, 59] },
      alpha: { ...base, alpha: true },
      'text check': { ...base, textCheck: true },
      preview: { ...base, preview: true },
      'engine identity (version, browser)': { ...base, engine: { ...base.engine, identity: 'renderweld-html/0.1.0; Chrome 2' } },
      'asset bytes': { ...base, assets: [{ id: 'hero', mediaType: 'image', sha256: 'b'.repeat(64) }] },
      'another asset': { ...base, assets: [...base.assets, { id: 'logo', mediaType: 'image', sha256: 'd'.repeat(64) }] },
      'studio version': { ...base, environment: { ...base.environment, server: '1.0.1' } },
      'studio code': { ...base, environment: { ...base.environment, code: 'e'.repeat(64) } },
      ffmpeg: { ...base, environment: { ...base.environment, ffmpeg: 'ffmpeg version 5.1.9' } },
      ffprobe: { ...base, environment: { ...base.environment, ffprobe: 'ffprobe version 5.1.9' } },
      'encoder lookahead': { ...base, environment: { ...base.environment, encoder: { threads: 2, lookahead: 40 } } },
      'encoder threads': { ...base, environment: { ...base.environment, encoder: { threads: 4, lookahead: 20 } } },
      'format settings': { ...base, environment: { ...base.environment, formats: { aacKbps: 128 } } },
      fonts: { ...base, environment: { ...base.environment, fonts: '0'.repeat(64) } },
      'cpu architecture': { ...base, environment: { ...base.environment, arch: 'arm64' } },
      workspace: { ...base, workspaceId: 'acme' },
    };
    const keys = new Map<string, string>();
    for (const [what, input] of Object.entries(variants)) {
      const v = clipKey(input);
      expect(v, what).not.toBe(k);
      keys.set(v, what);
    }
    expect(keys.size, 'every change gives its own key').toBe(Object.keys(variants).length);
    // Where the scene sits and how it is entered never reach the engine.
    expect(clipKey({ ...base, scene: { ...s, startFrame: 999, endFrame: 999 + s.durationFrames } })).toBe(k);
    const { transition: _t, transitionIn: _ti, ...cut } = s as typeof s & { transitionIn?: unknown };
    expect(clipKey({ ...base, scene: cut as typeof s })).toBe(k);
  });

  it('CCK-3 the key holds the bytes of the assets the scene or theme names and of every font', async () => {
    const files = Object.fromEntries(['hero.png', 'logo.png', 'song.mp3', 'brand.woff2', 'other.png'].map((f) => [f, join(dir, f)]));
    for (const [name, file] of Object.entries(files)) writeFileSync(file, `bytes of ${name}`);
    const assets = new Map<string, ResolvedAsset>([
      ['hero', { id: 'hero', file: files['hero.png']!, mediaType: 'image' }],
      ['logo', { id: 'logo', file: files['logo.png']!, mediaType: 'image', sha256: '9'.repeat(64) }],
      ['song', { id: 'song', file: files['song.mp3']!, mediaType: 'audio' }],
      ['brand', { id: 'brand', file: files['brand.woff2']!, mediaType: 'font' }],
      ['other', { id: 'other', file: files['other.png']!, mediaType: 'image' }],
    ]);
    // Scene b names "hero" in its media prop; html naming asset:logo; a font is always in.
    expect(sceneAssetIds(sceneB!, theme, assets)).toEqual(['brand', 'hero']);
    expect(sceneAssetIds({ ...sceneA!, engine: 'html', template: undefined, html: '<img src="asset:logo">' }, theme, assets)).toEqual(['brand', 'logo']);
    expect(sceneAssetIds(sceneA!, theme, assets)).toEqual(['brand']);
    const hashes = await sceneAssetHashes(sceneB!, theme, assets);
    expect(hashes.find((h) => h.id === 'hero')?.sha256).toBe(await fileSha256(files['hero.png']!));
    // The store's recorded hash is used as it is; a project file is hashed again when its bytes change.
    expect((await sceneAssetHashes({ ...sceneA!, props: { logo: { asset: 'logo' } } }, theme, assets)).find((h) => h.id === 'logo')?.sha256).toBe('9'.repeat(64));
    await new Promise((r) => setTimeout(r, 20));
    writeFileSync(files['hero.png']!, 'new bytes of hero.png');
    const after = await sceneAssetHashes(sceneB!, theme, assets);
    expect(after.find((h) => h.id === 'hero')?.sha256).not.toBe(hashes.find((h) => h.id === 'hero')?.sha256);
  });

  it('CCK-4 every engine context field is in the key or listed as not deciding pixels', async () => {
    // Fields of EngineRenderContext (plugins.ts). In the key: output, theme, platform, frameRange, alpha, textCheck,
    // preview, assets (by content). Not deciding pixels: where to write, scratch and bundle directories, the tool
    // paths (their versions are in the key), cancellation, progress and the log.
    const inKey = ['output', 'theme', 'platform', 'frameRange', 'alpha', 'textCheck', 'preview', 'assets'];
    const notPixels = ['out', 'workDir', 'cacheDir', 'tools', 'signal', 'progress', 'log'];
    const src = await readFile(new URL('../src/plugins.ts', import.meta.url), 'utf8');
    const body = /export interface EngineRenderContext \{([\s\S]*?)\n\}/.exec(src)![1]!;
    const fields = [...body.matchAll(/^ {2}(\w+)\??(?:\(|:)/gm)].map((m) => m[1]);
    expect(fields.sort()).toEqual([...inKey, ...notPixels].sort());
    // Every field of the scene an engine gets (RenderScene, via toRenderScene) has its own mutation in CCK-2.
    const mutated = ['id', 'engine', 'template', 'html', 'css', 'durationFrames', 'props', 'assets', 'holdEnd'];
    const schema = await readFile(new URL('../../project-schema/src/project.ts', import.meta.url), 'utf8');
    const sceneBody = /export interface RenderScene \{([\s\S]*?)\n\}/.exec(schema)![1]!;
    expect([...sceneBody.matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]).sort()).toEqual(mutated.sort());
    expect(sceneB!.holdEnd, 'the last scene holds its end').toBe(true);
    expect(sceneA!.holdEnd, 'a scene before a transition holds its end').toBe(true);
  });
});

describe('scene clip store (#351)', () => {
  const clipFile = join(dir, 'clip.mp4');
  writeFileSync(clipFile, Buffer.from('a scene clip, as an engine wrote it'));
  const info = { clip: { sceneId: 's', frames: 30, engine: 'html', template: 'html-title', engineVersion: 'x' }, runId: 'run_1', projectId: 'p', renderMillis: 1234 };
  const settings = { enabled: true, maxBytes: 0, maxAgeDays: 7 };
  const log = (lines: string[]) => (l: string) => lines.push(l);
  const k = (c: string) => c.repeat(64);

  it('CCS-1 a clip kept is read back with its entry, byte for byte', async () => {
    const mem = memoryStorage();
    const cache = new ClipCache({ driver: () => mem, settings: () => settings });
    expect(await cache.get(k('1'), 'default', join(dir, 'miss.mp4'), () => undefined)).toBeNull();
    expect(await cache.put(k('1'), 'default', clipFile, info, () => undefined)).toBe(true);
    const out = join(dir, 'hit.mp4');
    const hit = await cache.get(k('1'), 'default', out, () => undefined);
    expect(hit && hit !== 'rejected' ? hit.source : null).toMatchObject({ runId: 'run_1', projectId: 'p', renderMillis: 1234 });
    expect(await readFile(out)).toEqual(await readFile(clipFile));
    expect(await cache.usage()).toEqual({ entries: 1, bytes: expect.any(Number) });
  });

  it('CCS-6 a clip keeps its template holds (#972), so a reused clip does not report its settled card as a freeze', async () => {
    const mem = memoryStorage();
    const cache = new ClipCache({ driver: () => mem, settings: () => settings });
    const clip: ClipCacheEntry['clip'] = { ...info.clip, holds: [{ start: 1.2, end: 5 }] };
    await cache.put(k('6'), 'default', clipFile, { ...info, clip }, () => undefined);
    const hit = await cache.get(k('6'), 'default', join(dir, 'hit6.mp4'), () => undefined);
    expect(hit && hit !== 'rejected' ? hit.clip.holds : null).toEqual([{ start: 1.2, end: 5 }]);
  });

  it('CCS-2 a clip whose bytes changed, or an entry naming another key, is refused and deleted', async () => {
    const mem = memoryStorage();
    const cache = new ClipCache({ driver: () => mem, settings: () => settings });
    await cache.put(k('2'), 'default', clipFile, info, () => undefined);
    const stored = mem.objects.get(`clip-cache/${k('2')}.mp4`)!;
    stored.data = Buffer.from('a scene clip, as an attacker wrote it');
    const lines: string[] = [];
    expect(await cache.get(k('2'), 'default', join(dir, 'x.mp4'), log(lines))).toBe('rejected');
    expect(lines.join('\n')).toMatch(/failed its check/);
    expect([...mem.objects.keys()].filter((x) => x.includes(k('2')))).toEqual([]);
    // An entry copied under another key (a clip of another scene) is refused too.
    await cache.put(k('3'), 'default', clipFile, info, () => undefined);
    mem.objects.set(`clip-cache/${k('4')}.json`, mem.objects.get(`clip-cache/${k('3')}.json`)!);
    mem.objects.set(`clip-cache/${k('4')}.mp4`, mem.objects.get(`clip-cache/${k('3')}.mp4`)!);
    expect(await cache.get(k('4'), 'default', join(dir, 'y.mp4'), log(lines))).toBe('rejected');
    expect(lines.at(-1)).toMatch(/names another key/);
  });

  it('CCS-3 workspaces: each sees only its own prefix, and an entry made for another workspace is refused', async () => {
    const root = memoryStorage();
    const forWs = (ws: string) => new ClipCache({ driver: () => scopeDriver(root, workspaceKeyPrefix(ws)), settings: () => settings });
    await forWs('acme').put(k('5'), 'acme', clipFile, info, () => undefined);
    expect([...root.objects.keys()].every((x) => x.startsWith('workspaces/acme/clip-cache/'))).toBe(true);
    // The other workspace's driver cannot see it, even with the same key.
    expect(await forWs('globex').get(k('5'), 'globex', join(dir, 'g.mp4'), () => undefined)).toBeNull();
    expect(await forWs('globex').usage()).toEqual({ entries: 0, bytes: 0 });
    // Poisoning by copying acme's objects into globex's prefix: refused (the entry names another workspace).
    for (const ext of ['json', 'mp4']) root.objects.set(`workspaces/globex/clip-cache/${k('5')}.${ext}`, root.objects.get(`workspaces/acme/clip-cache/${k('5')}.${ext}`)!);
    const lines: string[] = [];
    expect(await forWs('globex').get(k('5'), 'globex', join(dir, 'g.mp4'), log(lines))).toBe('rejected');
    expect(lines.at(-1)).toMatch(/another workspace/);
    expect(await forWs('acme').get(k('5'), 'acme', join(dir, 'a.mp4'), () => undefined)).not.toBe('rejected');
  });

  it('CCS-4 over maxBytes the least recently used clips go; a clip larger than the limit is not kept', async () => {
    const mem = memoryStorage();
    const limit = { ...settings, maxBytes: 0 };
    let now = Date.parse('2026-12-01T00:00:00Z');
    const cache = new ClipCache({ driver: () => mem, settings: () => limit, now: () => now });
    for (const c of ['6', '7', '8']) {
      await cache.put(k(c), 'default', clipFile, info, () => undefined);
      mem.age(`clip-cache/${k(c)}.json`, new Date((now += 60_000)).toISOString());
    }
    // 6 is used again: 7 is now the least recently used.
    await cache.get(k('6'), 'default', join(dir, 'u.mp4'), () => undefined);
    mem.age(`clip-cache/${k('6')}.json`, new Date((now += 60_000)).toISOString());
    const one = (await cache.usage()).bytes / 3;
    limit.maxBytes = Math.ceil(one * 2);
    const r = await cache.sweep();
    expect(r.removed.map((x) => [x.key, x.reason])).toEqual([[k('7'), 'over_maxBytes']]);
    expect(r.entries).toBe(2);
    limit.maxBytes = 10;
    const lines: string[] = [];
    expect(await cache.put(k('9'), 'default', clipFile, info, log(lines))).toBe(false);
    expect(lines.join()).toMatch(/larger than render\.clipCache\.maxBytes/);
  });

  it('CCS-5 the sweep removes clips unused for maxAgeDays and uploads that never finished; purge removes all', async () => {
    const mem = memoryStorage();
    const now = Date.parse('2026-12-17T00:00:00Z');
    const cache = new ClipCache({ driver: () => mem, settings: () => settings, now: () => now });
    for (const c of ['a', 'b']) await cache.put(k(c), 'default', clipFile, info, () => undefined);
    mem.age(`clip-cache/${k('a')}.json`, '2026-12-01T00:00:00Z');
    mem.age(`clip-cache/${k('b')}.json`, '2026-12-16T00:00:00Z');
    // A clip whose entry was never written, two hours old.
    await mem.put(`clip-cache/${k('c')}.mp4`, Buffer.from('half'));
    mem.age(`clip-cache/${k('c')}.mp4`, '2026-12-16T22:00:00Z');
    const dry = await cache.sweep({ dryRun: true });
    expect(dry.removed.map((x) => x.reason).sort()).toEqual(['incomplete', 'older_than_maxAgeDays']);
    expect(mem.objects.size).toBe(5);
    await cache.sweep();
    expect([...mem.objects.keys()].sort()).toEqual([`clip-cache/${k('b')}.json`, `clip-cache/${k('b')}.mp4`]);
    expect((await cache.sweep({ all: true })).removed).toEqual([{ key: k('b'), bytes: expect.any(Number), reason: 'purged' }]);
    expect(mem.objects.size).toBe(0);
  });
});
