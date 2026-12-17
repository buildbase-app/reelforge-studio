import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, readdirSync, readFileSync, statSync } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { encoderSettings, formatSettings, h264Changes, h264Settings, intermediateH264, toolVersion, type Tools } from '@renderweld/media-pipeline';
import { toRenderScene, type OutputSettings, type ThemeTokens, type TimelineScene } from '@renderweld/project-schema';
import { BUNDLED_FONTS } from './fonts';
import { canonicalJson } from './idempotency';
import type { Logger, ResolvedAsset, StorageDriver } from './plugins';
import type { SceneClip } from './render';
import { streamToBuffer } from './storage/keys';
import { packageVersion } from './versions';

/**
 * The scene clip cache (#351, D-161): a scene clip an engine rendered, kept in the configured storage under a hash
 * of everything that decides its pixels, so a later render of the same scene copies it instead of rendering it.
 *
 * The key covers every argument an engine's render() gets, by value: the scene as the engine sees it
 * (toRenderScene, after the manifest's defaults), the output settings, the resolved theme (motion tokens included),
 * the platform, the frame range, alpha, the text check and preview flags, and the bytes (SHA-256) of every asset
 * the scene or theme names and of every font asset (fonts are picked by family name, not id). Then what the engine
 * reads from its machine: its own cacheIdentity() (version, browser, engine settings), the studio's code (a hash of
 * the packages that draw and encode, or of the release image's bundle), the server version, FFmpeg and ffprobe,
 * the x264 and format settings, the bundled and installed fonts and the CPU architecture. And the workspace.
 *
 * What the key leaves out is what never reaches the engine: the scene's position (startFrame), its transition
 * (made at assembly over the clips, D-149), audio (mixed once per render over the whole timeline) and captions
 * (burned after assembly). The one neighbour fact that does change a scene's pixels, `holdEnd` (D-159: the last
 * scene and a scene followed by a transition keep their content to the end), is a RenderScene field and so in the
 * key. The join, mix, captions and checks run for every render as before.
 *
 * Storage: `clip-cache/<key>.mp4|mov` and `clip-cache/<key>.json` (the entry, written last; its modification time
 * is the last use) through the workspace-scoped driver, so each workspace has its own cache under its own prefix.
 * An entry is reused only when its JSON names the same key and workspace and the clip's bytes hash to the SHA-256
 * it recorded; anything else is deleted and the scene renders.
 */

export const CLIP_CACHE_PREFIX = 'clip-cache/';
/** Bumped when the key's inputs or the entry format change: every older entry then misses. */
export const CLIP_KEY_VERSION = 1;

export interface ClipCacheSettings {
  enabled: boolean;
  /** Per workspace; 0: no size limit. */
  maxBytes: number;
  /** Since the last use; 0: no age limit. */
  maxAgeDays: number;
}

export const CLIP_CACHE_DEFAULTS: Readonly<ClipCacheSettings> = Object.freeze({ enabled: true, maxBytes: 2_147_483_648, maxAgeDays: 7 });

/** What a scene's clip depends on outside the scene itself: one per render, the same for every scene. */
export interface ClipEnvironment {
  server: string;
  code: string;
  ffmpeg: string;
  ffprobe: string;
  encoder: Record<string, unknown>;
  formats: Record<string, unknown>;
  fonts: string;
  arch: string;
}

/** Everything the key is made of (exported for the tests that prove each input changes it). */
export interface ClipKeyInput {
  workspaceId: string;
  scene: TimelineScene;
  output: OutputSettings;
  theme: ThemeTokens;
  platform?: string;
  frameRange?: readonly [number, number];
  alpha?: boolean;
  textCheck?: boolean;
  preview?: boolean;
  engine: { id: string; identity: string };
  assets: Array<{ id: string; mediaType: string; sha256: string }>;
  environment: ClipEnvironment;
}

const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');

/** The scene's clip key: SHA-256 (hex) of the canonical JSON of its inputs. */
export function clipKey(input: ClipKeyInput): string {
  const { scene, frameRange, alpha, textCheck, preview, ...rest } = input;
  return sha256(
    canonicalJson({
      v: CLIP_KEY_VERSION,
      ...rest,
      scene: toRenderScene(scene),
      frameRange: frameRange ? [frameRange[0], frameRange[1]] : null,
      alpha: alpha === true,
      textCheck: textCheck === true,
      preview: preview === true,
      assets: [...input.assets].sort((a, b) => (a.id < b.id ? -1 : 1)),
    })
  );
}

/**
 * The project assets a scene can draw: every asset whose id is a word of a string (or object key) in the scene or
 * the theme (`media.asset`, `logo.asset`, `asset:<id>` in html and css), and every font asset. Generous on purpose:
 * an extra asset only costs a miss, a missing one would reuse a stale clip.
 */
export function sceneAssetIds(scene: TimelineScene, theme: ThemeTokens, assets: ReadonlyMap<string, ResolvedAsset>): string[] {
  const words = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === 'string') for (const w of v.split(/[^a-z0-9-]+/)) words.add(w);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) (walk(k), walk(x));
  };
  walk(toRenderScene(scene));
  walk(theme);
  return [...assets.values()].filter((a) => a.mediaType === 'font' || words.has(a.id)).map((a) => a.id).sort();
}

const fileHashes = new Map<string, { sig: string; sha256: string }>();

/** SHA-256 of a file, remembered while its size, inode and change times stay the same. */
export async function fileSha256(file: string): Promise<string> {
  const s = await stat(file);
  const sig = `${s.size}:${s.ino}:${s.mtimeMs}:${s.ctimeMs}`;
  const known = fileHashes.get(file);
  if (known?.sig === sig) return known.sha256;
  const h = createHash('sha256');
  await pipeline(createReadStream(file), new Transform({ transform: (c, _e, cb) => (h.update(c as Buffer), cb()) }));
  const value = h.digest('hex');
  fileHashes.set(file, { sig, sha256: value });
  return value;
}

/** The content hashes of the scene's assets (sceneAssetIds): the store's recorded SHA-256, else the file's bytes. */
export async function sceneAssetHashes(scene: TimelineScene, theme: ThemeTokens, assets: ReadonlyMap<string, ResolvedAsset>): Promise<ClipKeyInput['assets']> {
  const out: ClipKeyInput['assets'] = [];
  for (const id of sceneAssetIds(scene, theme, assets)) {
    const a = assets.get(id)!;
    out.push({ id, mediaType: a.mediaType, sha256: a.sha256 ?? (await fileSha256(a.file)) });
  }
  return out;
}

const codeHashes = new Map<string, string>();
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/**
 * A hash of the code that draws and encodes clips: every file under `src`, `scenes` and `compositions` of the core,
 * schema, media pipeline and engine packages, and the release image's compiled server (`apps/server/dist/*.js`;
 * the image has no sources, D-145). Computed once per process. In development a code change misses every scene
 * instead of reusing clips the old code drew.
 */
export function studioCodeFingerprint(root = REPO_ROOT): string {
  const known = codeHashes.get(root);
  if (known) return known;
  const h = createHash('sha256');
  const add = (dir: string, rel: string, recurse: boolean) => {
    let names: string[];
    try {
      names = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const full = join(dir, name);
      const s = statSync(full, { throwIfNoEntry: false });
      if (!s) continue;
      if (s.isDirectory()) {
        if (recurse) add(full, `${rel}/${name}`, true);
      } else if (s.isFile() && (recurse || name.endsWith('.js'))) {
        h.update(`${rel}/${name}\0`).update(sha256(readFileSync(full))).update('\0');
      }
    }
  };
  const packages = (() => {
    try {
      return readdirSync(join(root, 'packages')).filter((p) => p === 'core' || p === 'project-schema' || p === 'media-pipeline' || p.startsWith('engine-')).sort();
    } catch {
      return [];
    }
  })();
  for (const p of packages) for (const sub of ['src', 'scenes', 'compositions']) add(join(root, 'packages', p, sub), `packages/${p}/${sub}`, true);
  add(join(root, 'apps', 'server', 'dist'), 'apps/server/dist', false);
  const value = h.digest('hex');
  codeHashes.set(root, value);
  return value;
}

let fontsHash: string | undefined;

/** The bundled font packages' installed versions and the fonts installed on this machine (fontconfig's list). */
function fontsFingerprint(): string {
  if (fontsHash) return fontsHash;
  const bundled = BUNDLED_FONTS.map((f) => `${f.pkg}@${packageVersion(f.pkg, import.meta.url)}`).join(',');
  const r = spawnSync('fc-list', ['--format', '%{file}|%{family}|%{style}\\n'], { encoding: 'utf8', timeout: 10_000 });
  const system = r.status === 0 ? (r.stdout ?? '').split('\n').filter(Boolean).sort().join('\n') : 'no fontconfig';
  fontsHash = sha256(`${bundled}\n${system}`);
  return fontsHash;
}

/** The parts of the key that are the same for every scene of a render (read when the render starts). */
export function clipEnvironment(tools: Tools, serverVersion: string): ClipEnvironment {
  return {
    server: serverVersion,
    code: studioCodeFingerprint(),
    ffmpeg: toolVersion(tools.ffmpeg),
    ffprobe: toolVersion(tools.ffprobe),
    // An engine's clip is encoded with the intermediate H.264 settings (#312): only a CRF under 18 changes them, so
    // with the defaults the key is the same as before render.encode.* existed.
    encoder: { ...encoderSettings(), ...h264Changes(intermediateH264(h264Settings())) },
    formats: { ...formatSettings() },
    fonts: fontsFingerprint(),
    arch: process.arch,
  };
}

/** What the cache keeps about a clip, next to it (`clip-cache/<key>.json`). */
export interface ClipCacheEntry {
  kind: 'renderweld-clip-cache';
  v: number;
  key: string;
  workspaceId: string;
  /** The clip's object key and its bytes. */
  file: string;
  bytes: number;
  sha256: string;
  /** The clip as the render manifest records it (no file, position or timing), with its template holds (#972). */
  clip: Pick<SceneClip, 'sceneId' | 'frames' | 'engine' | 'template' | 'engineVersion' | 'browserVersion' | 'frameRange' | 'text' | 'holds'>;
  /** The render that made it, and how long its engine took. */
  source: { runId: string; projectId: string; renderMillis: number; createdAt: string };
}

export interface ClipCacheSweep {
  entries: number;
  bytes: number;
  removed: Array<{ key: string; bytes: number; reason: 'older_than_maxAgeDays' | 'over_maxBytes' | 'incomplete' | 'purged' }>;
}

const entryKey = (key: string) => `${CLIP_CACHE_PREFIX}${key}.json`;
const KEY = /^[0-9a-f]{64}$/;
const DAY = 24 * 3600 * 1000;

/**
 * The cache over one storage driver (the caller's workspace view: StorageManager.driver). Reads and writes never
 * fail a render: an error is logged and the scene renders (or is simply not kept).
 */
export class ClipCache {
  constructor(
    private readonly opts: {
      driver: () => StorageDriver;
      settings: () => ClipCacheSettings;
      now?: () => number;
    }
  ) {}

  get settings(): ClipCacheSettings {
    return this.opts.settings();
  }

  private get driver() {
    return this.opts.driver();
  }

  private now() {
    return this.opts.now?.() ?? Date.now();
  }

  /**
   * The entry for `key`, its clip written to `out`, after checking that the entry names this key and workspace and
   * that the bytes hash to its SHA-256. null on a miss; 'rejected' when an entry was there but failed a check (it
   * is deleted).
   */
  async get(key: string, workspaceId: string, out: string, log: Logger): Promise<ClipCacheEntry | 'rejected' | null> {
    if (!KEY.test(key)) throw new Error(`not a clip key: ${key}`);
    const d = this.driver;
    let entry: ClipCacheEntry;
    try {
      if (!(await d.stat(entryKey(key)))) return null;
      entry = JSON.parse((await streamToBuffer(await d.get(entryKey(key)))).toString('utf8')) as ClipCacheEntry;
    } catch (e) {
      log(`clip cache: entry ${key.slice(0, 12)} could not be read (${(e as Error).message}); rendering`);
      await this.remove(key).catch(() => undefined);
      return 'rejected';
    }
    const problem =
      entry?.kind !== 'renderweld-clip-cache' || entry.v !== CLIP_KEY_VERSION
        ? 'another entry format'
        : entry.key !== key
          ? 'names another key'
          : entry.workspaceId !== workspaceId
            ? 'belongs to another workspace'
            : entry.file !== `${CLIP_CACHE_PREFIX}${key}.mp4` && entry.file !== `${CLIP_CACHE_PREFIX}${key}.mov`
              ? 'names another file'
              : null;
    if (!problem) {
      try {
        const h = createHash('sha256');
        let bytes = 0;
        await pipeline(
          await d.get(entry.file),
          new Transform({ transform: (c: Buffer, _e, cb) => (h.update(c), (bytes += c.length), cb(null, c)) }),
          createWriteStream(out)
        );
        const digest = h.digest('hex');
        if (bytes === entry.bytes && digest === entry.sha256) {
          // The entry's modification time is its last use (least recently used goes first).
          await d.put(entryKey(key), Buffer.from(JSON.stringify(entry, null, 2)), { contentType: 'application/json' }).catch(() => undefined);
          return entry;
        }
        log(`clip cache: entry ${key.slice(0, 12)} failed its check (${bytes} bytes, sha256 ${digest.slice(0, 12)}; expected ${entry.bytes} bytes, ${entry.sha256.slice(0, 12)}); deleted, rendering`);
      } catch (e) {
        log(`clip cache: the clip of entry ${key.slice(0, 12)} could not be read (${(e as Error).message}); rendering`);
      }
    } else {
      log(`clip cache: entry ${key.slice(0, 12)} ${problem}; deleted, rendering`);
    }
    await rm(out, { force: true });
    await this.remove(key).catch(() => undefined);
    return 'rejected';
  }

  /** Keep a clip: the file, then its entry (last: an entry means a complete clip), then fit the workspace's limit. */
  async put(key: string, workspaceId: string, file: string, info: { clip: ClipCacheEntry['clip']; runId: string; projectId: string; renderMillis: number }, log: Logger): Promise<boolean> {
    if (!KEY.test(key)) throw new Error(`not a clip key: ${key}`);
    const { maxBytes } = this.settings;
    const bytes = (await stat(file)).size;
    if (maxBytes > 0 && bytes > maxBytes) {
      log(`clip cache: the clip of scene "${info.clip.sceneId}" (${bytes} bytes) is larger than render.clipCache.maxBytes (${maxBytes}); not kept`);
      return false;
    }
    const ext = file.endsWith('.mov') ? 'mov' : 'mp4';
    const entry: ClipCacheEntry = {
      kind: 'renderweld-clip-cache',
      v: CLIP_KEY_VERSION,
      key,
      workspaceId,
      file: `${CLIP_CACHE_PREFIX}${key}.${ext}`,
      bytes,
      sha256: await fileSha256(file),
      clip: info.clip,
      source: { runId: info.runId, projectId: info.projectId, renderMillis: info.renderMillis, createdAt: new Date(this.now()).toISOString() },
    };
    await this.driver.putFile(entry.file, file, { contentType: ext === 'mov' ? 'video/quicktime' : 'video/mp4' });
    await this.driver.put(entryKey(key), Buffer.from(JSON.stringify(entry, null, 2)), { contentType: 'application/json' });
    if (maxBytes > 0) await this.sweep({ maxBytes, maxAgeDays: 0, keep: key }).catch((e: Error) => log(`clip cache: could not fit render.clipCache.maxBytes: ${e.message}`));
    return true;
  }

  private async remove(key: string): Promise<void> {
    // The entry first: without it the clip is never used.
    await this.driver.delete(entryKey(key));
    for (const ext of ['mp4', 'mov']) await this.driver.delete(`${CLIP_CACHE_PREFIX}${key}.${ext}`);
  }

  /** The caller's workspace cache, one row per key: its bytes and its last use. */
  private async entries(): Promise<Array<{ key: string; bytes: number; lastUsedMs: number; complete: boolean; objects: string[] }>> {
    const by = new Map<string, { key: string; bytes: number; lastUsedMs: number; complete: boolean; objects: string[] }>();
    for (const o of await this.driver.list(CLIP_CACHE_PREFIX)) {
      const m = /^clip-cache\/([0-9a-f]{64})\.(json|mp4|mov)$/.exec(o.key);
      const key = m?.[1] ?? o.key;
      const e = by.get(key) ?? { key, bytes: 0, lastUsedMs: 0, complete: false, objects: [] };
      e.bytes += o.bytes;
      e.objects.push(o.key);
      const t = Date.parse(o.modifiedAt);
      if (m?.[2] === 'json') {
        e.complete = true;
        e.lastUsedMs = t;
      } else if (!e.complete) e.lastUsedMs = Math.max(e.lastUsedMs, t);
      by.set(key, e);
    }
    return [...by.values()];
  }

  /** Entries and bytes of the caller's workspace cache. */
  async usage(): Promise<{ entries: number; bytes: number }> {
    const list = await this.entries();
    return { entries: list.filter((e) => e.complete).length, bytes: list.reduce((n, e) => n + e.bytes, 0) };
  }

  /**
   * Fit the caller's workspace cache to the limits: entries unused for maxAgeDays, objects without an entry older
   * than an hour (an upload that never finished), then the least recently used until the bytes fit maxBytes.
   * `keep` is never removed for size (the clip just stored). Returns what is left and what went.
   */
  async sweep(opts: { maxBytes?: number; maxAgeDays?: number; dryRun?: boolean; keep?: string; all?: boolean } = {}): Promise<ClipCacheSweep> {
    const maxBytes = opts.maxBytes ?? this.settings.maxBytes;
    const maxAgeDays = opts.maxAgeDays ?? this.settings.maxAgeDays;
    const now = this.now();
    const list = (await this.entries()).sort((a, b) => a.lastUsedMs - b.lastUsedMs);
    const removed: ClipCacheSweep['removed'] = [];
    const drop = async (e: (typeof list)[number], reason: ClipCacheSweep['removed'][number]['reason']) => {
      if (!opts.dryRun) {
        const json = e.objects.filter((k) => k.endsWith('.json'));
        for (const k of [...json, ...e.objects.filter((x) => !x.endsWith('.json'))]) await this.driver.delete(k);
      }
      removed.push({ key: e.key, bytes: e.bytes, reason });
    };
    const left: typeof list = [];
    for (const e of list) {
      if (opts.all) await drop(e, 'purged');
      else if (!e.complete && now - e.lastUsedMs > 3600_000) await drop(e, 'incomplete');
      else if (e.complete && maxAgeDays > 0 && now - e.lastUsedMs > maxAgeDays * DAY) await drop(e, 'older_than_maxAgeDays');
      else left.push(e);
    }
    let total = left.reduce((n, e) => n + e.bytes, 0);
    const kept: typeof list = [];
    for (const e of left) {
      if (maxBytes > 0 && total > maxBytes && e.key !== opts.keep && e.complete) {
        await drop(e, 'over_maxBytes');
        total -= e.bytes;
      } else kept.push(e);
    }
    return { entries: kept.filter((e) => e.complete).length, bytes: total, removed };
  }
}
