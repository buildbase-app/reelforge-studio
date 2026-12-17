import type { StorageDriver } from '../plugins';
import { currentWorkspaceId } from '../workspace';
import { checkKey, mapLimit, streamToBuffer } from './keys';

/**
 * Legal holds (#312): a project, render or asset under hold is never deleted, by retention, the orphan sweep, the
 * delete endpoints or a workspace purge, until an admin clears the hold. Each hold is one small object,
 * `legal-holds/<type>s/<id>.json`, through the workspace-scoped driver: it lives beside the data it protects, so a
 * storage migration moves it with that data and each workspace sees only its own (D-171).
 */
export const LEGAL_HOLDS_PREFIX = 'legal-holds/';
export const HOLD_TARGETS = ['project', 'render', 'asset'] as const;
export type HoldTarget = (typeof HOLD_TARGETS)[number];

export interface LegalHold {
  targetType: HoldTarget;
  targetId: string;
  reason: string;
  setAt: string;
  /** Who set it (an API key id, or `cli`). */
  setBy?: string;
}

/** The ids under hold, by type, read from the object names alone (no reads). */
export interface HoldIndex {
  projects: ReadonlySet<string>;
  renders: ReadonlySet<string>;
  assets: ReadonlySet<string>;
}

export const EMPTY_HOLDS: HoldIndex = { projects: new Set(), renders: new Set(), assets: new Set() };

/** The ids under hold, by type. */
export function holdIndex(holds: readonly LegalHold[]): HoldIndex {
  const out = { projects: new Set<string>(), renders: new Set<string>(), assets: new Set<string>() };
  for (const h of holds) out[`${h.targetType}s`].add(h.targetId);
  return out;
}

/** Ids the studio makes: projects, render and preview runs, assets (no dots, slashes or spaces). */
const TARGET_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export const holdKey = (type: HoldTarget, id: string) => {
  if (!TARGET_ID.test(id)) throw new Error(`invalid ${type} id "${id}"`);
  return checkKey(`${LEGAL_HOLDS_PREFIX}${type}s/${id}.json`);
};

const KEY = /^legal-holds\/(project|render|asset)s\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\.json$/;

export class LegalHolds {
  /** The last holds read per workspace, by `<type>/<id>`: labels only (see known()). */
  private readonly seen = new Map<string, Map<string, LegalHold>>();

  constructor(private readonly driver: () => StorageDriver) {}

  /**
   * The caller's workspace's holds as last read by this process (at start-up, at each storage sweep, after its own
   * set and clear), with no storage call; undefined before the first read. Only for labels (`retention.legalHold`
   * of get_render_output and list_renders, which read no storage, #201): every deletion reads the holds afresh.
   */
  known(): ReadonlyMap<string, LegalHold> | undefined {
    return this.seen.get(currentWorkspaceId());
  }

  /** Read the caller's workspace's holds (list()) and remember them for known(). */
  async refresh(): Promise<LegalHold[]> {
    const holds = await this.list();
    this.seen.set(currentWorkspaceId(), new Map(holds.map((h) => [`${h.targetType}/${h.targetId}`, h] as const)));
    return holds;
  }

  /** Every hold of the caller's workspace, by type then id. */
  async list(): Promise<LegalHold[]> {
    const keys = (await this.driver().list(LEGAL_HOLDS_PREFIX)).map((o) => o.key).filter((k) => KEY.test(k)).sort();
    const holds = await mapLimit(keys, 8, async (k) => {
      const [, type, id] = KEY.exec(k)! as unknown as [string, HoldTarget, string];
      return (await this.read(type, id)) ?? null;
    });
    return holds.filter((h): h is LegalHold => h !== null);
  }

  async index(): Promise<HoldIndex> {
    const out = { projects: new Set<string>(), renders: new Set<string>(), assets: new Set<string>() };
    for (const o of await this.driver().list(LEGAL_HOLDS_PREFIX)) {
      const m = KEY.exec(o.key);
      if (m) out[`${m[1] as HoldTarget}s`].add(m[2]!);
    }
    return out;
  }

  async get(type: HoldTarget, id: string): Promise<LegalHold | null> {
    if (!TARGET_ID.test(id)) return null;
    return this.read(type, id);
  }

  private async read(type: HoldTarget, id: string): Promise<LegalHold | null> {
    const key = holdKey(type, id);
    if (!(await this.driver().stat(key))) return null;
    try {
      const j = JSON.parse((await streamToBuffer(await this.driver().get(key))).toString('utf8')) as Partial<LegalHold>;
      return { targetType: type, targetId: id, reason: String(j.reason ?? ''), setAt: String(j.setAt ?? ''), ...(j.setBy ? { setBy: String(j.setBy) } : {}) };
    } catch {
      // An unreadable hold still holds: its name is the record.
      return { targetType: type, targetId: id, reason: '(unreadable hold record)', setAt: '' };
    }
  }

  async set(hold: LegalHold): Promise<void> {
    const body = { targetType: hold.targetType, targetId: hold.targetId, reason: hold.reason, setAt: hold.setAt, ...(hold.setBy ? { setBy: hold.setBy } : {}) };
    await this.driver().put(holdKey(hold.targetType, hold.targetId), Buffer.from(JSON.stringify(body) + '\n'), { contentType: 'application/json' });
    await this.refresh().catch(() => this.seen.delete(currentWorkspaceId()));
  }

  async clear(type: HoldTarget, id: string): Promise<void> {
    await this.driver().delete(holdKey(type, id));
    await this.refresh().catch(() => this.seen.delete(currentWorkspaceId()));
  }
}
