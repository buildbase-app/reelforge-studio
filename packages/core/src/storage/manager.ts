import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, utimes } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Config } from '../config/schema';
import type { RuntimeConfig } from '../config/runtime';
import type { StorageDriver } from '../plugins';
import type { StorageFactory } from './factory';
import { DEFAULT_WORKSPACE_ID } from '../repositories';
import { framesCacheDir } from '../frames';
import { currentWorkspaceId, runInWorkspace, workspaceKeyPrefix } from '../workspace';
import { ASSETS_PREFIX, PROJECTS_PREFIX, RENDER_MANIFEST, checkKey, checkPrefix, mapLimit, renderPrefix } from './keys';
import { planOrphans } from './orphans';
import { scopeDriver } from './scoped';
import { RenderStore, type StoredRun } from './renders';
import { EMPTY_HOLDS, LegalHolds, holdIndex, type HoldIndex } from './holds';
import { ClipCache, CLIP_CACHE_DEFAULTS } from '../clip-cache';

export type RetentionPolicy = Pick<Config['storage']['retention'], 'renderDays' | 'keepLastRendersPerProject' | 'tempHours' | 'cacheDays'> &
  Partial<Pick<Config['storage']['retention'], 'previewDays' | 'sourceAssetDays' | 'mediaAssetDays'>>;

/** Asset types the two asset retentions cover (#312): source documents and data files, and media. */
const SOURCE_TYPES = new Set(['document', 'data']);

export type RenderDeleteReason = 'older_than_renderDays' | 'older_than_previewDays' | 'older_than_workspace_retention' | 'beyond_keepLastRendersPerProject' | 'deleted_after_download';

export interface CleanupReport {
  dryRun: boolean;
  policy: RetentionPolicy;
  startedAt: string;
  durationMs: number;
  /** Renders deleted (or, in a dry run, that would be). `workspaceId` outside the default workspace (#304). */
  renders: Array<{ workspaceId?: string; projectId: string; renderId: string; createdAt: string; objects: number; bytes: number; reason: RenderDeleteReason; downloadedAt?: string }>;
  /** Renders the policy would delete that a legal hold keeps (#312): on the render itself or on its project. */
  held: Array<{ workspaceId?: string; projectId: string; renderId: string; hold: 'render' | 'project'; reason: RenderDeleteReason }>;
  /** Assets no project uses, older than sourceAssetDays or mediaAssetDays (#312); held assets are never listed. */
  assets: Array<{ workspaceId?: string; assetId: string; mediaType: string; createdAt: string; bytes: number; reason: 'unused_older_than_sourceAssetDays' | 'unused_older_than_mediaAssetDays' }>;
  /** Unfinished uploads (`.tmp-<runId>/`) and incomplete render directories older than tempHours. */
  temp: Array<{ workspaceId?: string; projectId: string; runId: string; createdAt: string; objects: number; bytes: number }>;
  /** Local staging directories of renders for remote storage, older than tempHours. */
  staging: Array<{ path: string; bytes: number }>;
  /** Local copies of remote files unused for cacheDays. */
  cache: { files: number; bytes: number };
  /** Scene clip cache entries removed (#351): unused for render.clipCache.maxAgeDays, over maxBytes, or never finished. */
  clipCache: { entries: number; bytes: number };
  totals: { renders: number; objects: number; bytes: number };
  errors: string[];
}

export interface StorageManagerOptions {
  factory: StorageFactory;
  settings: RuntimeConfig;
  dataDir: string;
  cacheDir: string;
  /** Run ids of renders that are queued or running (never cleaned up). */
  activeRunIds: () => Promise<Set<string>>;
  /**
   * Assets of the caller's workspace that no project, template default or batch uses (#312, asset retention), and
   * how to delete one (its row and file). Unset: assets are never deleted by retention.
   */
  unusedAssets?: () => Promise<Array<{ id: string; mediaType: string; createdAt: string; bytes: number }>>;
  deleteAsset?: (id: string) => Promise<void>;
  /** What the caller's workspace has rows for (#312, the orphan sweep): asset ids with their storage keys, project ids, projects of queued or running jobs. */
  references?: () => Promise<StorageReferences>;
  /** A workspace's own, stricter retention (#487); the instance policy is the ceiling. */
  workspaceRetention?: (workspaceId: string) => Promise<WorkspaceRetention | undefined>;
  /**
   * Workspaces whose files the sweep, cleanup and usage cover (#304); unset: only the caller's. Each one's files
   * are under its own key prefix (workspaceKeyPrefix), which `driver` applies for the workspace of the call.
   */
  workspaces?: () => Promise<string[]>;
  /**
   * The renders the database lists (#201: list_renders reads them, never storage). Each cleanup (not a dry run) clears
   * those whose files are no longer in storage: removed by it, deleted before #201 or outside the server.
   */
  listedRenders?: { list: () => Promise<Array<{ runId: string; projectId: string; finishedAt?: string }>>; forget: (runId: string) => Promise<void> };
  /** Called after every scheduled sweep that removed something (audit log). */
  onSweep?: (report: CleanupReport) => Promise<void>;
  log?: (level: 'info' | 'warn' | 'error', line: string) => void;
  now?: () => number;
}

const DAY = 24 * 3600 * 1000;

async function duFiles(dir: string, olderThan?: number): Promise<Array<{ path: string; bytes: number; mtimeMs: number }>> {
  const out: Array<{ path: string; bytes: number; mtimeMs: number }> = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await duFiles(full, olderThan)));
    else if (e.isFile()) {
      const s = await stat(full).catch(() => null);
      if (s && (olderThan === undefined || s.mtimeMs < olderThan)) out.push({ path: full, bytes: s.size, mtimeMs: s.mtimeMs });
    }
  }
  return out;
}

/**
 * The storage driver in use, local copies of remote files, usage, retention
 * and the scheduled sweep (D-065..D-068).
 */
export class StorageManager {
  readonly renders: RenderStore;
  /** Legal holds of the caller's workspace (#312). */
  readonly holds: LegalHolds;
  /** The scene clip cache (#351), in the caller's workspace (the scoped driver). */
  readonly clipCache: ClipCache;
  /** Local copies of remote objects (engines and FFmpeg need files). */
  readonly cacheRoot: string;
  /** Where renders for remote storage are produced before the commit. */
  readonly stagingRoot: string;
  private current: StorageDriver | null = null;
  private timer: NodeJS.Timeout | null = null;
  private sweepStartedMs: number | null = null;
  private running: Promise<unknown> | null = null;
  private lastSweep: { at: string; deletedObjects: number; freedBytes: number; error?: string } | null = null;

  constructor(private readonly opts: StorageManagerOptions) {
    this.renders = new RenderStore(() => this.driver);
    this.holds = new LegalHolds(() => this.driver);
    this.clipCache = new ClipCache({ driver: () => this.driver, settings: () => opts.settings.config.render.clipCache ?? CLIP_CACHE_DEFAULTS, now: () => this.now() });
    this.cacheRoot = join(opts.cacheDir, 'storage');
    this.stagingRoot = join(opts.cacheDir, 'render-staging');
  }

  /**
   * The driver, seen from the caller's workspace (#304): every key is under that workspace's prefix
   * (`workspaces/<id>/` outside the default workspace), so one workspace cannot name another's objects.
   */
  get driver(): StorageDriver {
    return scopeDriver(this.rootDriver, workspaceKeyPrefix(currentWorkspaceId()));
  }

  /** The driver without a workspace prefix (health, migration between drivers, purging a workspace). */
  get rootDriver(): StorageDriver {
    if (!this.current) throw new Error('storage is not initialised');
    return this.current;
  }

  /**
   * Delete one finished render or preview (delete_render, #312): its objects (manifest first, so it stops being a
   * render at once), the local copies this instance cached of them, and on local storage its empty folder.
   */
  async deleteRender(run: StoredRun): Promise<void> {
    const prefix = renderPrefix(run.projectId, run.runId);
    const dir = this.driver.localPath(prefix + RENDER_MANIFEST);
    await this.renders.deleteRun(run);
    if (dir) await rm(dirname(dir), { recursive: true, force: true }).catch(() => undefined);
    await rm(join(this.cacheRoot, checkPrefix(workspaceKeyPrefix(currentWorkspaceId()) + prefix)), { recursive: true, force: true }).catch(() => undefined);
  }

  /** Delete every object of a workspace (purge, #304). Never the default workspace. Returns how many. */
  async purgeWorkspace(id: string): Promise<number> {
    const prefix = workspaceKeyPrefix(id);
    if (!prefix) throw new Error('the default workspace is never purged');
    const objects = await this.rootDriver.list(prefix);
    await mapLimit(objects, 8, (o) => this.rootDriver.delete(o.key));
    await rm(join(this.cacheRoot, prefix), { recursive: true, force: true }).catch(() => undefined);
    return objects.length;
  }

  private async eachWorkspace<T>(fn: (ws: string) => Promise<T>): Promise<Array<{ ws: string; value: T }>> {
    const ids = (await this.opts.workspaces?.()) ?? [currentWorkspaceId()];
    const out: Array<{ ws: string; value: T }> = [];
    for (const ws of ids) out.push({ ws, value: await runInWorkspace(ws, () => fn(ws)) });
    return out;
  }

  /** True when files live on this machine (renders are renamed into place, no copies needed). */
  get isLocal(): boolean {
    return this.driver.localPath(ASSETS_PREFIX + 'x') !== null;
  }

  private now() {
    return this.opts.now?.() ?? Date.now();
  }

  async init(): Promise<void> {
    this.current = await this.opts.factory(this.opts.settings.config.storage, { dataDir: this.opts.dataDir });
  }

  /** Read every workspace's legal holds, for the labels of renders (#312); at start-up, in the background. */
  async loadHolds(): Promise<void> {
    await this.eachWorkspace(() => this.holds.refresh());
  }

  /** Build the driver again (credentials changed at runtime); operations in flight finish on the old one. */
  async reload(): Promise<void> {
    this.current = await this.opts.factory(this.opts.settings.config.storage, { dataDir: this.opts.dataDir });
  }

  get downloads(): Config['storage']['downloads'] {
    return this.opts.settings.config.storage.downloads;
  }

  /** A signed URL from the bucket, when configured and possible; null means "serve through this server". */
  async bucketUrl(key: string, ttlSeconds: number, opts: { filename?: string; contentType?: string } = {}): Promise<string | null> {
    if (this.downloads === 'proxy') return null;
    try {
      return await this.driver.signedUrl(key, ttlSeconds, opts);
    } catch (e) {
      this.opts.log?.('warn', `storage: the ${this.driver.id} driver could not sign a download URL (${(e as Error).message}); serving through the server`);
      return null;
    }
  }

  /**
   * A local file with the object's bytes: the file itself on local storage,
   * else a cached copy under <cacheDir>/storage (downloaded once, refreshed
   * when the size differs, its mtime marks the last use for cleanup).
   */
  async localFile(key: string, expectedBytes?: number): Promise<string> {
    const direct = this.driver.localPath(key);
    if (direct) return direct;
    const file = join(this.cacheRoot, checkKey(workspaceKeyPrefix(currentWorkspaceId()) + key));
    const s = await stat(file).catch(() => null);
    if (s && (expectedBytes === undefined || s.size === expectedBytes)) {
      const t = new Date(this.now());
      await utimes(file, t, t).catch(() => undefined);
      return file;
    }
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.${randomBytes(4).toString('hex')}.part`;
    try {
      await pipeline(await this.driver.get(key), createWriteStream(tmp));
      await rename(tmp, file);
    } catch (e) {
      await rm(tmp, { force: true });
      throw e;
    }
    return file;
  }

  policy(overrides: Partial<RetentionPolicy> = {}): RetentionPolicy {
    const r = this.opts.settings.config.storage.retention;
    return {
      renderDays: overrides.renderDays ?? r.renderDays,
      keepLastRendersPerProject: overrides.keepLastRendersPerProject ?? r.keepLastRendersPerProject,
      tempHours: overrides.tempHours ?? r.tempHours,
      cacheDays: overrides.cacheDays ?? r.cacheDays,
      previewDays: overrides.previewDays ?? r.previewDays ?? 0,
      sourceAssetDays: overrides.sourceAssetDays ?? r.sourceAssetDays ?? 0,
      mediaAssetDays: overrides.mediaAssetDays ?? r.mediaAssetDays ?? 0,
    };
  }

  /** Bytes of assets and renders of the caller's workspace (storage limits, #304). */
  async workspaceBytes(): Promise<number> {
    return (await this.workspaceUsage()).totalBytes;
  }

  /** Renders and assets of the caller's workspace only, under its own prefix (analytics, storage limits; #304). */
  async workspaceUsage(): Promise<{ totalBytes: number; renders: { count: number; bytes: number }; assets: { objects: number; bytes: number } }> {
    const [runs, assets] = await Promise.all([this.renders.listAllRuns(), this.driver.list(ASSETS_PREFIX)]);
    const sum = (xs: Array<{ bytes: number }>) => xs.reduce((n, x) => n + x.bytes, 0);
    const complete = runs.filter((r) => r.complete);
    return { totalBytes: sum(assets) + sum(runs), renders: { count: complete.length, bytes: sum(complete) }, assets: { objects: assets.length, bytes: sum(assets) } };
  }

  async usage() {
    const per = await this.eachWorkspace(async () => ({ runs: await this.renders.listAllRuns(), assets: await this.driver.list(ASSETS_PREFIX), clips: await this.clipCache.usage() }));
    const runs = per.flatMap((p) => p.value.runs);
    const assets = per.flatMap((p) => p.value.assets);
    const complete = runs.filter((r) => r.complete);
    const temp = runs.filter((r) => !r.complete);
    const cache = await duFiles(this.cacheRoot);
    const staging = await duFiles(this.stagingRoot);
    const sum = (xs: Array<{ bytes: number }>) => xs.reduce((n, x) => n + x.bytes, 0);
    return {
      assets: { objects: assets.length, bytes: sum(assets) },
      renders: { count: complete.length, objects: complete.reduce((n, r) => n + r.objects, 0), bytes: sum(complete) },
      temp: { objects: temp.reduce((n, r) => n + r.objects, 0), bytes: sum(temp) },
      clipCache: { entries: per.reduce((n, p) => n + p.value.clips.entries, 0), bytes: per.reduce((n, p) => n + p.value.clips.bytes, 0) },
      localCache: { files: cache.length, bytes: sum(cache) },
      localStaging: { files: staging.length, bytes: sum(staging) },
      totalBytes: sum(assets) + sum(runs),
      ...(per.length > 1 ? { workspaces: Object.fromEntries(per.map((p) => [p.ws, { bytes: sum(p.value.assets) + sum(p.value.runs) }])) } : {}),
    };
  }

  /** get_storage: the driver, where the bytes go, health, usage, retention and the sweep. */
  async status() {
    const d = this.driver;
    const started = this.now();
    const health = await d.health();
    let usage: Awaited<ReturnType<StorageManager['usage']>> | null = null;
    let usageError: string | undefined;
    try {
      usage = await this.usage();
    } catch (e) {
      usageError = (e as Error).message;
    }
    const cfg = this.opts.settings.config.storage;
    return {
      driver: d.id,
      location: d.describe(),
      downloads: { mode: cfg.downloads, effective: cfg.downloads === 'proxy' || d.id === 'local' ? 'server' : 'bucket' },
      health: { ...health, checkedAt: new Date(started).toISOString(), latencyMs: this.now() - started },
      usage,
      ...(usageError ? { usageError } : {}),
      retention: {
        ...this.policy(),
        sweepIntervalMinutes: cfg.retention.sweepIntervalMinutes,
        nextSweepAt: this.nextSweepAt(),
        workspaces: await this.workspacePolicies(),
      },
      lastSweep: this.lastSweep,
    };
  }

  /** When the scheduled sweep runs next; null when it is off. */
  private nextSweepAt(): string | null {
    const minutes = this.opts.settings.config.storage.retention.sweepIntervalMinutes;
    if (!this.timer || this.sweepStartedMs === null || minutes <= 0) return null;
    const every = minutes * 60_000;
    const runs = Math.floor((this.now() - this.sweepStartedMs) / every) + 1;
    return new Date(this.sweepStartedMs + runs * every).toISOString();
  }

  /**
   * Each workspace with its own retention (#487) and the policy the sweep applies to it: the owner sees every
   * tenant's data policy in one place (get_storage).
   */
  private async workspacePolicies(): Promise<Array<{ workspaceId: string; own: WorkspaceRetention; applied: { maxAgeHours: number | null; keepLast: number | null; deleteAfterDownloadMinutes: number | null } }>> {
    if (!this.opts.workspaces || !this.opts.workspaceRetention) return [];
    const out = [];
    const instance = this.policy();
    for (const workspaceId of await this.opts.workspaces()) {
      const own = await this.opts.workspaceRetention(workspaceId);
      if (!own) continue;
      const p = workspacePolicy(instance, own);
      const hours = p.maxAgeHours ?? (p.renderDays > 0 ? p.renderDays * 24 : null);
      out.push({ workspaceId, own, applied: { maxAgeHours: hours, keepLast: p.keepLastRendersPerProject || null, deleteAfterDownloadMinutes: p.deleteAfterDownloadMinutes ?? null } });
    }
    return out;
  }

  /**
   * Apply the retention policy (D-068). A render is kept when it is among
   * the newest keepLastRendersPerProject of its project or belongs to a queued
   * or running job; otherwise it is deleted when it is older than renderDays,
   * or (renderDays 0, keepLast set) simply because it is beyond the newest N.
   * Also removes unfinished uploads, stale staging directories and unused
   * cached copies. dryRun reports without deleting.
   */
  async cleanup(opts: { dryRun?: boolean; overrides?: Partial<RetentionPolicy> } = {}): Promise<CleanupReport> {
    // One cleanup at a time; a second caller waits for the first.
    while (this.running) await this.running.catch(() => undefined);
    const p = this.doCleanup(opts.dryRun ?? false, this.policy(opts.overrides));
    this.running = p;
    try {
      return await p;
    } finally {
      this.running = null;
    }
  }

  private async doCleanup(dryRun: boolean, policy: RetentionPolicy): Promise<CleanupReport> {
    const startedMs = this.now();
    const report: CleanupReport = {
      dryRun,
      policy,
      startedAt: new Date(startedMs).toISOString(),
      durationMs: 0,
      renders: [],
      held: [],
      assets: [],
      temp: [],
      staging: [],
      cache: { files: 0, bytes: 0 },
      clipCache: { entries: 0, bytes: 0 },
      totals: { renders: 0, objects: 0, bytes: 0 },
      errors: [],
    };
    const tempBefore = startedMs - policy.tempHours * 3600 * 1000;
    const active = new Set<string>();
    // Renders and unfinished uploads, one workspace at a time under its own prefix (#304).
    await this.eachWorkspace(async (ws) => {
      const own = await this.opts.activeRunIds();
      for (const id of own) active.add(id);
      const wsPolicy = workspacePolicy(policy, await this.opts.workspaceRetention?.(ws));
      const tag = ws === DEFAULT_WORKSPACE_ID ? {} : { workspaceId: ws };
      // Legal holds (#312): read once per workspace (and remembered for the labels); a held render or project is never deleted.
      const holds = holdIndex(await this.holds.refresh());
      const runs = await this.renders.listAllRuns();
      const removed = await this.cleanupRenders(report, dryRun, wsPolicy, own, runs, startedMs, tempBefore, tag, holds);
      if (!dryRun) await this.reconcileListed(report, runs, removed, own, startedMs, ws);
      try {
        await this.cleanupAssets(report, dryRun, policy, startedMs, tag, holds);
      } catch (e) {
        report.errors.push(`assets${ws === DEFAULT_WORKSPACE_ID ? '' : ` of workspace ${ws}`}: ${(e as Error).message}`);
      }
      // The workspace's scene clip cache (#351): its age and size limits.
      try {
        const swept = await this.clipCache.sweep({ dryRun });
        report.clipCache.entries += swept.removed.length;
        report.clipCache.bytes += swept.removed.reduce((n, r) => n + r.bytes, 0);
      } catch (e) {
        report.errors.push(`clip cache${ws === DEFAULT_WORKSPACE_ID ? '' : ` of workspace ${ws}`}: ${(e as Error).message}`);
      }
    });
    return this.finishCleanup(report, dryRun, policy, active, startedMs, tempBefore);
  }

  private async cleanupRenders(
    report: CleanupReport,
    dryRun: boolean,
    policy: WorkspacePolicy,
    active: Set<string>,
    runs: StoredRun[],
    startedMs: number,
    tempBefore: number,
    tag: { workspaceId?: string },
    holds: HoldIndex = EMPTY_HOLDS
  ): Promise<Set<string>> {
    const removed = new Set<string>();
    const heldBy = (run: StoredRun) => (holds.renders.has(run.runId) ? 'render' : holds.projects.has(run.projectId) ? 'project' : null);
    const keep = (run: StoredRun, reason: RenderDeleteReason) => {
      const by = heldBy(run);
      if (by) report.held.push({ ...tag, projectId: run.projectId, renderId: run.runId, hold: by, reason });
      return by !== null;
    };
    const remove = async (run: StoredRun) => {
      if (dryRun) return true;
      try {
        // Its objects, its folder on local storage and the local copies of a remote render (#487: a retention policy
        // that deletes a render must not leave its bytes in <cacheDir>/storage until cacheDays).
        await this.deleteRender(run);
        removed.add(`${run.projectId}/${run.runId}`);
        // get_frames' cached stills of this render go with it.
        await rm(framesCacheDir(this.opts.cacheDir, run.runId), { recursive: true, force: true });
        return true;
      } catch (e) {
        report.errors.push(`${run.projectId}/${run.runId}: ${(e as Error).message}`);
        return false;
      }
    };

    const record = (run: StoredRun, reason: RenderDeleteReason) => {
      report.renders.push({ ...tag, projectId: run.projectId, renderId: run.runId, createdAt: run.createdAt, objects: run.objects, bytes: run.bytes, reason, ...(run.downloadedAt ? { downloadedAt: run.downloadedAt } : {}) });
      report.totals.renders++;
      report.totals.objects += run.objects;
      report.totals.bytes += run.bytes;
    };

    // Delivered renders first (#487): the grace after the first download is over, whatever the age or keep-last.
    const gone = new Set<string>();
    if (policy.deleteAfterDownloadMinutes) {
      const graceMs = policy.deleteAfterDownloadMinutes * 60_000;
      for (const run of runs) {
        if (!run.complete || !run.downloadedAt || active.has(run.runId)) continue;
        if (startedMs - Date.parse(run.downloadedAt) < graceMs) continue;
        gone.add(`${run.projectId}/${run.runId}`);
        if (keep(run, 'deleted_after_download')) continue;
        if (await remove(run)) record(run, 'deleted_after_download');
      }
    }

    // Finished renders, newest first per project.
    const byProject = new Map<string, StoredRun[]>();
    for (const r of runs.filter((x) => x.complete && !gone.has(`${x.projectId}/${x.runId}`))) byProject.set(r.projectId, [...(byProject.get(r.projectId) ?? []), r]);
    const { keepLastRendersPerProject: keepLast } = policy;
    const anyAge = maxAge(policy, 'render').ms > 0 || maxAge(policy, 'preview').ms > 0;
    if (anyAge || keepLast > 0) {
      for (const list of byProject.values()) {
        list.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.runId < b.runId ? 1 : -1));
        for (const [i, run] of list.entries()) {
          if (keepLast > 0 && i < keepLast) continue;
          if (active.has(run.runId)) continue;
          const age = startedMs - Date.parse(run.createdAt);
          const limit = maxAge(policy, runKind(run.runId));
          const reason: RenderDeleteReason | null = anyAge ? (limit.ms > 0 && age > limit.ms ? limit.reason : null) : 'beyond_keepLastRendersPerProject';
          if (!reason) continue;
          if (keep(run, reason)) continue;
          if (await remove(run)) record(run, reason);
        }
      }
    }

    // Unfinished uploads and incomplete directories (a crash, a kill, an interrupted migration).
    for (const run of runs.filter((x) => !x.complete)) {
      const runId = run.temp ? run.runId.slice('.tmp-'.length) : run.runId;
      if (active.has(runId) || Date.parse(run.createdAt) >= tempBefore) continue;
      if (await remove(run)) {
        report.temp.push({ ...tag, projectId: run.projectId, runId: run.runId, createdAt: run.createdAt, objects: run.objects, bytes: run.bytes });
        report.totals.objects += run.objects;
        report.totals.bytes += run.bytes;
      }
    }
    return removed;
  }

  /**
   * Clear the database's listing of renders that are not in storage (#201): removed by this cleanup, or missing from
   * its listing. A render committed after the listing was taken belongs to a job that was queued or running when the
   * cleanup started (active) or finished after it started, so only jobs finished before the start are checked.
   */
  private async reconcileListed(report: CleanupReport, runs: StoredRun[], removed: Set<string>, active: Set<string>, startedMs: number, ws: string): Promise<void> {
    const listed = this.opts.listedRenders;
    if (!listed) return;
    try {
      const present = new Set(runs.filter((r) => r.complete).map((r) => `${r.projectId}/${r.runId}`));
      for (const r of await listed.list()) {
        const key = `${r.projectId}/${r.runId}`;
        const gone = removed.has(key) || (!present.has(key) && !active.has(r.runId) && r.finishedAt !== undefined && Date.parse(r.finishedAt) < startedMs);
        if (gone) await listed.forget(r.runId);
      }
    } catch (e) {
      report.errors.push(`listed renders${ws === DEFAULT_WORKSPACE_ID ? '' : ` of workspace ${ws}`}: ${(e as Error).message}`);
    }
  }

  /**
   * Asset retention (#312): assets no project, template default or batch of this workspace uses, older than
   * sourceAssetDays (documents, data files) or mediaAssetDays (images, video, audio, fonts). Held assets stay.
   */
  private async cleanupAssets(report: CleanupReport, dryRun: boolean, policy: RetentionPolicy, startedMs: number, tag: { workspaceId?: string }, holds: HoldIndex): Promise<void> {
    const sourceDays = policy.sourceAssetDays ?? 0;
    const mediaDays = policy.mediaAssetDays ?? 0;
    if (!this.opts.unusedAssets || !(sourceDays > 0 || mediaDays > 0)) return;
    for (const a of await this.opts.unusedAssets()) {
      const source = SOURCE_TYPES.has(a.mediaType);
      const days = source ? sourceDays : mediaDays;
      if (days <= 0 || startedMs - Date.parse(a.createdAt) <= days * DAY || holds.assets.has(a.id)) continue;
      if (!dryRun) {
        try {
          await this.opts.deleteAsset?.(a.id);
        } catch (e) {
          report.errors.push(`asset ${a.id}: ${(e as Error).message}`);
          continue;
        }
      }
      report.assets.push({ ...tag, assetId: a.id, mediaType: a.mediaType, createdAt: a.createdAt, bytes: a.bytes, reason: source ? 'unused_older_than_sourceAssetDays' : 'unused_older_than_mediaAssetDays' });
      report.totals.objects++;
      report.totals.bytes += a.bytes;
    }
  }

  private async finishCleanup(report: CleanupReport, dryRun: boolean, policy: RetentionPolicy, active: Set<string>, startedMs: number, tempBefore: number): Promise<CleanupReport> {
    // Local staging directories <cacheDir>/render-staging/<project>/<runId>.
    for (const pid of await readdir(this.stagingRoot).catch(() => [] as string[])) {
      for (const dir of await readdir(join(this.stagingRoot, pid)).catch(() => [] as string[])) {
        const full = join(this.stagingRoot, pid, dir);
        const runId = dir.replace(/^\.tmp-/, '');
        const s = await stat(full).catch(() => null);
        if (!s || active.has(runId) || s.mtimeMs >= tempBefore) continue;
        const files = await duFiles(full);
        if (files.some((f) => f.mtimeMs >= tempBefore)) continue;
        const bytes = files.reduce((n, f) => n + f.bytes, 0);
        if (!dryRun) await rm(full, { recursive: true, force: true }).catch((e) => report.errors.push(`${full}: ${(e as Error).message}`));
        report.staging.push({ path: relative(this.opts.cacheDir, full).split(sep).join('/'), bytes });
      }
    }

    // Cached copies of remote objects.
    if (policy.cacheDays > 0) {
      for (const f of await duFiles(this.cacheRoot, startedMs - policy.cacheDays * DAY)) {
        if (!dryRun) await rm(f.path, { force: true }).catch(() => undefined);
        report.cache.files++;
        report.cache.bytes += f.bytes;
      }
    }
    report.durationMs = this.now() - startedMs;
    return report;
  }

  /**
   * The orphan sweep (#312): in every workspace, under its own prefix, the asset folders and project files that no
   * row names (planOrphans), older than the grace period. dryRun reports only. Never lists or touches anything but
   * `assets/` and `projects/`, so the clip cache, legal holds, other workspaces and (on local storage) the database
   * and keys in the data directory are out of its reach.
   */
  async sweepOrphans(opts: { dryRun: boolean; graceHours?: number }): Promise<OrphanReport> {
    while (this.running) await this.running.catch(() => undefined);
    const started = this.now();
    const graceHours = opts.graceHours ?? this.opts.settings.config.storage.retention.orphanGraceHours ?? 24;
    const report: OrphanReport = { dryRun: opts.dryRun, graceHours, startedAt: new Date(started).toISOString(), orphans: [], kept: [], missingFiles: [], totals: { groups: 0, objects: 0, bytes: 0 }, errors: [] };
    if (!this.opts.references) throw new Error('the orphan sweep needs the database references');
    const run = this.eachWorkspace(async (ws) => {
      const tag = ws === DEFAULT_WORKSPACE_ID ? {} : { workspaceId: ws };
      const refs = await this.opts.references!();
      const objects = [...(await this.driver.list(ASSETS_PREFIX)), ...(await this.driver.list(PROJECTS_PREFIX))];
      const plan = planOrphans(objects, refs, holdIndex(await this.holds.refresh()), started, graceHours * 3600 * 1000);
      const present = new Set(objects.map((o) => o.key));
      for (const [id, key] of refs.assets) if (!present.has(ASSETS_PREFIX + key)) report.missingFiles.push({ ...tag, assetId: id, key: ASSETS_PREFIX + key });
      for (const k of plan.kept) report.kept.push({ ...tag, ...k });
      for (const g of plan.orphans) {
        if (!opts.dryRun) {
          try {
            // Render manifests first, so a half-deleted render is never listed as complete.
            const order = [...g.keys.filter((k) => k.endsWith(`/${RENDER_MANIFEST}`)), ...g.keys.filter((k) => !k.endsWith(`/${RENDER_MANIFEST}`))];
            for (const k of order) await this.driver.delete(k);
            const dir = this.driver.localPath(g.prefix + 'x');
            if (dir) await rm(dirname(dir), { recursive: true, force: true }).catch(() => undefined);
            await rm(join(this.cacheRoot, checkPrefix(workspaceKeyPrefix(ws) + g.prefix)), { recursive: true, force: true }).catch(() => undefined);
          } catch (e) {
            report.errors.push(`${tag.workspaceId ? `${tag.workspaceId}:` : ''}${g.prefix}: ${(e as Error).message}`);
            continue;
          }
        }
        report.orphans.push({ ...tag, kind: g.kind, id: g.id, prefix: g.prefix, objects: g.objects, bytes: g.bytes, newestAt: g.newestAt });
        report.totals.groups++;
        report.totals.objects += g.objects;
        report.totals.bytes += g.bytes;
      }
    }).then(() => report);
    this.running = run;
    try {
      return await run;
    } finally {
      this.running = null;
    }
  }

  /** Start (or restart, after a settings change) the scheduled sweep. */
  startSweeper(): void {
    this.stopSweeper();
    const minutes = this.opts.settings.config.storage.retention.sweepIntervalMinutes;
    if (minutes <= 0) return;
    this.sweepStartedMs = this.now();
    this.timer = setInterval(() => void this.sweep(), minutes * 60_000);
    this.timer.unref();
  }

  stopSweeper(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One scheduled run (also callable from tests). */
  async sweep(): Promise<CleanupReport | null> {
    try {
      const r = await this.cleanup({ dryRun: false });
      this.lastSweep = { at: r.startedAt, deletedObjects: r.totals.objects, freedBytes: r.totals.bytes + r.cache.bytes };
      if (r.totals.objects || r.staging.length || r.cache.files || r.clipCache.entries) {
        this.opts.log?.('info', `storage sweep: removed ${r.totals.renders} render(s), ${r.assets.length} unused asset(s), ${r.temp.length} unfinished upload(s), ${r.staging.length} staging dir(s), ${r.cache.files} cached file(s), ${r.clipCache.entries} scene clip(s)`);
        await this.opts.onSweep?.(r);
      }
      for (const e of r.errors) this.opts.log?.('warn', `storage sweep: ${e}`);
      return r;
    } catch (e) {
      this.lastSweep = { at: new Date(this.now()).toISOString(), deletedObjects: 0, freedBytes: 0, error: (e as Error).message };
      this.opts.log?.('warn', `storage sweep failed: ${(e as Error).message}`);
      return null;
    }
  }
}

/**
 * The policy the sweep applies in one workspace (#487): the instance's, made stricter by the workspace's own
 * retention. A maximum age keeps the shorter of the two (hours), a keep-last the smaller; the instance's policy is
 * the ceiling, so a workspace can keep less than the instance, never more.
 */
export function workspacePolicy(policy: RetentionPolicy, own: WorkspaceRetention | undefined): WorkspacePolicy {
  if (!own) return policy;
  const instanceHours = policy.renderDays > 0 ? policy.renderDays * 24 : Infinity;
  const hours = own.maxAgeHours && own.maxAgeHours > 0 ? Math.min(own.maxAgeHours, instanceHours) : undefined;
  const keep = own.keepLast && own.keepLast > 0 ? (policy.keepLastRendersPerProject > 0 ? Math.min(own.keepLast, policy.keepLastRendersPerProject) : own.keepLast) : policy.keepLastRendersPerProject;
  const afterDownload = own.deleteAfterDownloadMinutes && own.deleteAfterDownloadMinutes > 0 ? own.deleteAfterDownloadMinutes : undefined;
  return {
    ...policy,
    keepLastRendersPerProject: keep,
    ...(hours !== undefined && hours !== instanceHours ? { maxAgeHours: hours } : {}),
    ...(afterDownload ? { deleteAfterDownloadMinutes: afterDownload } : {}),
  };
}

/** A workspace's own retention (its limits, #487). */
export interface WorkspaceRetention {
  maxAgeHours?: number;
  keepLast?: number;
  deleteAfterDownloadMinutes?: number;
}

/** The policy the sweep applies in one workspace. */
export type WorkspacePolicy = RetentionPolicy & { maxAgeHours?: number; deleteAfterDownloadMinutes?: number };

/**
 * When the sweep may delete one render under a policy (#487), or null when nothing would: the earlier of its
 * maximum age and the end of the grace after its first download. A keep-last can still keep it past its maximum age.
 */
export function renderDeletesAt(policy: WorkspacePolicy, run: { createdAt: string; downloadedAt?: string | null; runId?: string }): { at: string; reason: RenderDeleteReason } | null {
  const options: Array<{ ms: number; reason: RenderDeleteReason }> = [];
  const limit = maxAge(policy, run.runId ? runKind(run.runId) : 'render');
  if (limit.ms > 0) options.push({ ms: Date.parse(run.createdAt) + limit.ms, reason: limit.reason });
  if (policy.deleteAfterDownloadMinutes && run.downloadedAt) options.push({ ms: Date.parse(run.downloadedAt) + policy.deleteAfterDownloadMinutes * 60_000, reason: 'deleted_after_download' });
  if (!options.length) return null;
  const first = options.reduce((a, b) => (b.ms < a.ms ? b : a));
  return { at: new Date(first.ms).toISOString(), reason: first.reason };
}

/** A run id's kind: previews are `prv_...` (#312, storage.retention.previewDays). */
export const runKind = (runId: string): 'render' | 'preview' => (runId.startsWith('prv_') ? 'preview' : 'render');

/**
 * The maximum age of a render or preview under a policy (0: none). Previews use previewDays when it is set, else
 * renderDays; a workspace's own maximum age (#487) is the ceiling for both.
 */
export function maxAge(policy: WorkspacePolicy, kind: 'render' | 'preview'): { ms: number; reason: RenderDeleteReason } {
  const own = kind === 'preview' && (policy.previewDays ?? 0) > 0 ? { ms: policy.previewDays! * DAY, reason: 'older_than_previewDays' as const } : { ms: policy.renderDays * DAY, reason: 'older_than_renderDays' as const };
  if (policy.maxAgeHours) {
    const ws = policy.maxAgeHours * 3600 * 1000;
    if (own.ms === 0 || ws < own.ms) return { ms: ws, reason: 'older_than_workspace_retention' };
  }
  return own;
}

/** What a workspace has rows for (#312, orphan sweep). */
export interface StorageReferences {
  /** Asset id -> its storage key (after `assets/`). */
  assets: ReadonlyMap<string, string>;
  projects: ReadonlySet<string>;
  /** Projects of queued or running jobs (their files may be written right now). */
  activeProjects: ReadonlySet<string>;
}

/** run_orphan_sweep's answer (#312). */
export interface OrphanReport {
  dryRun: boolean;
  graceHours: number;
  startedAt: string;
  /** Deleted (or, in a dry run, that would be). `workspaceId` outside the default workspace. */
  orphans: Array<{ workspaceId?: string; kind: 'asset' | 'project'; id: string; prefix: string; objects: number; bytes: number; newestAt: string }>;
  /** Files with no row that were kept: a legal hold, a queued or running job, or younger than the grace period. */
  kept: Array<{ workspaceId?: string; kind: 'asset' | 'project'; id: string; reason: 'legal_hold' | 'active_job' | 'within_grace' }>;
  /** Asset rows whose file is not in storage (reported only; delete_asset removes the row). */
  missingFiles: Array<{ workspaceId?: string; assetId: string; key: string }>;
  totals: { groups: number; objects: number; bytes: number };
  errors: string[];
}
