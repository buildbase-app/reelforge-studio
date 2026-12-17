import type { StorageObject } from '../plugins';
import type { HoldIndex } from './holds';
import { ASSETS_PREFIX, PROJECTS_PREFIX } from './keys';

/**
 * The orphan sweep's plan for one workspace (#312): which listed objects belong to no database row. Pure, so the
 * rules can be checked on random sets (test/orphans.test.ts). Only `assets/<id>/...` and `projects/<id>/...` keys
 * are ever candidates (the caller lists nothing else); everything else in the listing is kept.
 *
 * A group (one asset folder, one project's files) is an orphan when:
 * - assets: no asset row has that id and no row's storage key is in the folder;
 * - projects: no project row has that id, no queued or running job is for it;
 * - no legal hold names it (the asset; the project, or any render in it);
 * - its newest object is older than the grace period (an upload or render being written is never an orphan).
 */
export interface OrphanGroup {
  kind: 'asset' | 'project';
  /** The asset or project id. */
  id: string;
  /** The key prefix of the group (`assets/<id>/`, `projects/<id>/`). */
  prefix: string;
  keys: string[];
  objects: number;
  bytes: number;
  newestAt: string;
}

export interface OrphanPlan {
  orphans: OrphanGroup[];
  /** Groups with no row that were kept, and why. */
  kept: Array<{ kind: 'asset' | 'project'; id: string; reason: 'legal_hold' | 'active_job' | 'within_grace' }>;
}

export interface OrphanRefs {
  /** Asset id -> storage key after `assets/`. */
  assets: ReadonlyMap<string, string>;
  projects: ReadonlySet<string>;
  activeProjects: ReadonlySet<string>;
}

const GROUP = /^(assets|projects)\/([^/]+)\/./;

export function planOrphans(objects: readonly StorageObject[], refs: OrphanRefs, holds: HoldIndex, nowMs: number, graceMs: number): OrphanPlan {
  const assetFolders = new Set([...refs.assets.values()].map((k) => k.split('/')[0]!));
  const groups = new Map<string, OrphanGroup>();
  for (const o of objects) {
    const m = GROUP.exec(o.key);
    if (!m) continue;
    const kind = m[1] === 'assets' ? 'asset' : 'project';
    const id = m[2]!;
    const prefix = `${kind === 'asset' ? ASSETS_PREFIX : PROJECTS_PREFIX}${id}/`;
    let g = groups.get(prefix);
    if (!g) groups.set(prefix, (g = { kind, id, prefix, keys: [], objects: 0, bytes: 0, newestAt: o.modifiedAt }));
    g.keys.push(o.key);
    g.objects++;
    g.bytes += o.bytes;
    if (o.modifiedAt > g.newestAt) g.newestAt = o.modifiedAt;
  }
  const plan: OrphanPlan = { orphans: [], kept: [] };
  for (const g of groups.values()) {
    if (g.kind === 'asset' ? refs.assets.has(g.id) || assetFolders.has(g.id) : refs.projects.has(g.id)) continue;
    const runs = g.kind === 'project' ? g.keys.map((k) => /^projects\/[^/]+\/renders\/(?:\.tmp-)?([^/]+)\//.exec(k)?.[1]).filter((x): x is string => Boolean(x)) : [];
    const held = g.kind === 'asset' ? holds.assets.has(g.id) : holds.projects.has(g.id) || runs.some((r) => holds.renders.has(r));
    const newest = Date.parse(g.newestAt);
    if (held) plan.kept.push({ kind: g.kind, id: g.id, reason: 'legal_hold' });
    else if (g.kind === 'project' && refs.activeProjects.has(g.id)) plan.kept.push({ kind: g.kind, id: g.id, reason: 'active_job' });
    else if (!(newest < nowMs - graceMs)) plan.kept.push({ kind: g.kind, id: g.id, reason: 'within_grace' });
    else plan.orphans.push(g);
  }
  plan.orphans.sort((a, b) => (a.prefix < b.prefix ? -1 : 1));
  return plan;
}
