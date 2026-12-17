import {
  BRAND_KIT_ID,
  BUILTIN_CATALOG,
  brandKitContent,
  brandKitWarnings,
  type BrandKit,
  type BrandKitContent,
  type BrandKitIssue,
  type BrandKitStatus,
} from '@renderweld/project-schema';
import { assetProjects } from './assets';
import { ApiError, badRequest, invalidManifest, notFound } from './errors';
import { newId } from './fsutil';
import { applyMergePatch, isPlainObject } from './mergePatch';
import { parsePageQuery, readPage } from './paging';
import type { StoredAsset } from './plugins';
import type { BrandKitRecord, BrandKitRepository } from './repositories';

/** A kit in a list page: no content beyond its name. */
export type BrandKitSummary = BrandKitRecord;

export interface BrandKitStoreDeps {
  /** The caller's workspace's stored asset, or a 404 ApiError (other workspaces' ids read as missing). */
  asset(id: string): Promise<StoredAsset>;
  now?: () => Date;
}

const issuesOf = (error: { issues: Array<{ path: PropertyKey[]; message: string }> }, prefix: string[] = []): BrandKitIssue[] =>
  error.issues.map((i) => ({ path: [...prefix, ...i.path.map(String)].join('.') || '(root)', message: i.message }));

/**
 * Brand kits (#296): versioned, per workspace (the repository is bound to the caller's workspace, D-124). Every save
 * is a new version; older versions stay readable, so a project can pin one. Archived kits leave the default list but
 * still resolve for projects that name them.
 */
export class BrandKitStore {
  private readonly now: () => Date;

  constructor(
    private readonly repo: BrandKitRepository,
    private readonly deps: BrandKitStoreDeps
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  async list(q: { limit?: unknown; cursor?: unknown; includeArchived?: unknown } = {}) {
    const includeArchived = q.includeArchived === true || q.includeArchived === 'true';
    const filter = includeArchived ? 'archived' : '';
    const req = parsePageQuery('brand-kits', filter, q);
    const { items, nextCursor } = await readPage('brand-kits', filter, req, (r) => this.repo.page(r, { includeArchived }));
    return { brandKits: items as BrandKitSummary[], nextCursor };
  }

  private async record(id: string): Promise<BrandKitRecord> {
    const r = typeof id === 'string' && BRAND_KIT_ID.test(id) ? await this.repo.get(id) : null;
    if (!r) throw notFound('brand kit', String(id).slice(0, 64));
    return r;
  }

  /** One version of a kit (default: the newest). */
  async get(id: string, version?: unknown): Promise<BrandKit> {
    const r = await this.record(id);
    let v = r.version;
    if (version !== undefined && version !== null && version !== '') {
      const n = typeof version === 'number' ? version : typeof version === 'string' && /^\d{1,9}$/.test(version) ? Number(version) : NaN;
      if (!Number.isInteger(n) || n < 1) throw badRequest('version must be a positive integer');
      v = n;
    }
    const row = await this.repo.getVersion(id, v);
    if (!row) throw notFound('brand kit version', `${id}@${v}`, { latestVersion: r.version });
    return { ...row.content, id, version: v, latestVersion: r.version, status: r.status, createdAt: r.createdAt, updatedAt: r.updatedAt };
  }

  /** Schema, then the files: every asset id a stored file of this workspace, of the right kind, shared by its projects. */
  private async check(input: unknown): Promise<{ content: BrandKitContent; warnings: BrandKitIssue[] }> {
    const r = brandKitContent.safeParse(input);
    if (!r.success) throw invalidManifest(issuesOf(r.error), 'the brand kit is invalid (see details.issues)');
    const content = r.data;
    const issues: BrandKitIssue[] = [];
    const files: Array<{ path: string; asset: string; kind: 'image' | 'font' }> = [];
    if (content.logos?.onLight) files.push({ path: 'logos.onLight.asset', asset: content.logos.onLight.asset, kind: 'image' });
    if (content.logos?.onDark) files.push({ path: 'logos.onDark.asset', asset: content.logos.onDark.asset, kind: 'image' });
    content.fonts?.forEach((f, i) => files.push({ path: `fonts.${i}.asset`, asset: f.asset, kind: 'font' }));
    for (const f of files) {
      const a = await this.deps.asset(f.asset).catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      });
      // Another workspace's asset reads exactly like one that does not exist (D-124).
      if (!a) issues.push({ path: f.path, message: `no stored asset "${f.asset}" in this workspace; upload it with upload_asset (without projectId) first` });
      else if (a.mediaType !== f.kind) issues.push({ path: f.path, message: `asset "${f.asset}" is ${a.mediaType}, expected ${f.kind === 'image' ? 'an image' : 'a font'}` });
      else if (assetProjects(a).length) issues.push({ path: f.path, message: `asset "${f.asset}" belongs to project ${assetProjects(a).map((p) => `"${p}"`).join(', ')}; a brand kit needs a file every project may use: upload it again without projectId` });
    }
    // The end card's props, against its template's schema (the built-in catalogue: end cards are html templates).
    if (content.endCard) {
      const def = BUILTIN_CATALOG.templates[content.endCard.template];
      const p = def?.props.safeParse(content.endCard.props);
      if (p && !p.success) issues.push(...issuesOf(p.error, ['endCard', 'props']));
      else if (p?.success) content.endCard = { ...content.endCard, props: p.data as Record<string, unknown> };
    }
    if (issues.length) throw invalidManifest(issues, 'the brand kit is invalid (see details.issues)');
    return { content, warnings: brandKitWarnings(content) };
  }

  async create(input: unknown): Promise<{ brandKit: BrandKit; warnings: BrandKitIssue[] }> {
    if (isPlainObject(input) && ('id' in input || 'version' in input)) throw badRequest('the server gives brand kits their id and version; leave out id and version');
    const { content, warnings } = await this.check(input);
    const r = await this.repo.create(newId('bk'), content, this.now().toISOString());
    return { brandKit: await this.get(r.id), warnings };
  }

  /**
   * A new version from a JSON merge patch of the newest one (null removes a field; arrays are replaced). With
   * `expectedVersion`, refused with version_conflict when the kit has moved on.
   */
  async update(id: string, patch: unknown, expectedVersion?: number): Promise<{ brandKit: BrandKit; warnings: BrandKitIssue[] }> {
    const r = await this.record(id);
    if (!isPlainObject(patch)) throw badRequest('the body must be a JSON merge patch of the brand kit (an object)');
    for (const k of ['id', 'version', 'latestVersion', 'status', 'createdAt', 'updatedAt']) {
      if (k in patch) throw badRequest(`"${k}" is set by the server; archive_brand_kit and restore_brand_kit change the status`);
    }
    if (expectedVersion !== undefined && expectedVersion !== r.version) throw versionConflict(id, r.version, expectedVersion);
    const current = await this.repo.getVersion(id, r.version);
    const { content, warnings } = await this.check(applyMergePatch(current?.content ?? {}, patch));
    const saved = await this.repo.addVersion(id, r.version, content, this.now().toISOString());
    if (!saved) {
      const now = await this.record(id);
      throw versionConflict(id, now.version, expectedVersion ?? r.version);
    }
    return { brandKit: await this.get(id), warnings };
  }

  async setStatus(id: string, status: BrandKitStatus): Promise<BrandKit> {
    await this.record(id);
    if (!(await this.repo.setStatus(id, status, this.now().toISOString()))) throw notFound('brand kit', id);
    return this.get(id);
  }
}

function versionConflict(id: string, actual: number, expected: number) {
  return new ApiError('version_conflict', 409, `brand kit "${id}" is at version ${actual}, not ${expected}; fetch it again and reapply your change`, { latestVersion: actual });
}
