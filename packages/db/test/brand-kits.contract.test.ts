/**
 * Brand kits (#296) on every implementation (memory, SQLite; PostgreSQL / MySQL with TEST_POSTGRES_URL /
 * TEST_MYSQL_URL): one row per version, the newest version bumped atomically (exactly one of two racing saves wins),
 * keyset pages with and without archived kits, content round-tripped byte for byte, workspaces apart, and a purged
 * workspace takes its kits and versions with it.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BrandKitContent } from '@renderweld/project-schema';
import { createMemoryRepositories, parsePageQuery, readPage, type Repositories } from '@renderweld/core';
import { Database, availableTestDatabases, createTestDatabase, prepareDatabase, type TestDatabase } from '../src/index';

const tmp = mkdtempSync(join(tmpdir(), 'renderweld-db-brand-kits-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const BASE = Date.parse('2026-03-01T00:00:00.000Z');
const at = (ms: number) => new Date(BASE + ms).toISOString();
/** Keys in an order a jsonb column would change, unicode and markup as text. */
const content = (name: string): BrandKitContent => ({
  name,
  description: 'Zürich <b>bold</b> "quoted" ✓',
  theme: { colors: { background: '#101418', accent: '#e4572e' }, fontFamily: 'Acme Sans, Inter, sans-serif' },
  rules: { strict: true, bannedWords: ['cheap', 'free!'], allowedColors: ['#101418', '#e4572e'] },
  voice: { voiceId: 'v-1', tone: 'calm' },
});

type Target = { name: string; kind: 'memory' | 'sqlite' | 'postgresql' | 'mysql' };
const targets: Target[] = [{ name: 'memory', kind: 'memory' }, ...availableTestDatabases().map((k) => ({ name: k, kind: k }))];

describe.each(targets)('brand kits: $name', ({ kind }) => {
  let repos: Repositories;
  let other: Repositories;
  let db: Database | undefined;
  let testDb: TestDatabase | undefined;

  beforeAll(async () => {
    if (kind === 'memory') {
      repos = createMemoryRepositories();
      other = createMemoryRepositories('ws-other');
      return;
    }
    testDb = await createTestDatabase(kind, tmp);
    db = (await prepareDatabase({ url: testDb.url, dataDir: join(tmp, 'no-legacy-data') })).db;
    await db.ensureWorkspace('ws-other', 'Other');
    repos = db.repositories();
    other = db.repositories('ws-other');
  }, 60_000);
  afterAll(async () => {
    await db?.close();
    await testDb?.drop();
  });

  it('BK-01 create, versions, read back byte for byte; ids are unique per workspace', async () => {
    const r = await repos.brandKits.create('bk_contract01', content('Acme'), at(0));
    expect(r).toEqual({ id: 'bk_contract01', version: 1, name: 'Acme', status: 'active', createdAt: at(0), updatedAt: at(0) });
    await expect(repos.brandKits.create('bk_contract01', content('Again'), at(1))).rejects.toMatchObject({ code: 'conflict' });
    const v2 = await repos.brandKits.addVersion('bk_contract01', 1, content('Acme 2'), at(5));
    expect(v2).toEqual({ id: 'bk_contract01', version: 2, name: 'Acme 2', status: 'active', createdAt: at(0), updatedAt: at(5) });
    expect(await repos.brandKits.getVersion('bk_contract01', 1)).toEqual({ id: 'bk_contract01', version: 1, content: content('Acme'), createdAt: at(0) });
    const back = await repos.brandKits.getVersion('bk_contract01', 2);
    expect(JSON.stringify(back!.content)).toBe(JSON.stringify(content('Acme 2')));
    expect(await repos.brandKits.getVersion('bk_contract01', 3)).toBeNull();
    // A stale version saves nothing.
    expect(await repos.brandKits.addVersion('bk_contract01', 1, content('Stale'), at(6))).toBeNull();
    expect(await repos.brandKits.addVersion('bk_missing', 1, content('None'), at(6))).toBeNull();
    expect((await repos.brandKits.get('bk_contract01'))!.version).toBe(2);
    // The same id in another workspace is another kit.
    expect((await other.brandKits.create('bk_contract01', content('Theirs'), at(2))).name).toBe('Theirs');
    expect((await repos.brandKits.get('bk_contract01'))!.name).toBe('Acme 2');
  });

  it('BK-02 two saves from the same version: exactly one wins', async () => {
    await repos.brandKits.create('bk_race01', content('Race'), at(10));
    const results = await Promise.all([repos.brandKits.addVersion('bk_race01', 1, content('A'), at(11)), repos.brandKits.addVersion('bk_race01', 1, content('B'), at(11))]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const winner = results.find(Boolean)!;
    expect(winner.version).toBe(2);
    expect((await repos.brandKits.getVersion('bk_race01', 2))!.content.name).toBe(winner.name);
  });

  it('BK-03 archive and restore; pages newest first, archived only when asked, workspaces apart', async () => {
    for (let i = 0; i < 7; i++) await repos.brandKits.create(`bk_page0${i}`, content(`P${i}`), at(100 + (i % 3)));
    expect(await repos.brandKits.setStatus('bk_page03', 'archived', at(200))).toMatchObject({ status: 'archived', updatedAt: at(200) });
    expect(await repos.brandKits.setStatus('bk_nothere', 'archived', at(200))).toBeNull();
    const walk = async (includeArchived: boolean) => {
      const ids: string[] = [];
      let cursor: string | null = null;
      do {
        const req = parsePageQuery('brand-kits', includeArchived ? 'archived' : '', { limit: 2, cursor: cursor ?? undefined });
        const page = await readPage('brand-kits', includeArchived ? 'archived' : '', req, (q) => repos.brandKits.page(q, { includeArchived }));
        ids.push(...page.items.map((k) => k.id));
        cursor = page.nextCursor;
      } while (cursor);
      return ids.filter((id) => id.startsWith('bk_page'));
    };
    const expected = Array.from({ length: 7 }, (_, i) => ({ id: `bk_page0${i}`, t: at(100 + (i % 3)) }))
      .sort((a, b) => b.t.localeCompare(a.t) || b.id.localeCompare(a.id))
      .map((k) => k.id);
    expect(await walk(true)).toEqual(expected);
    expect(await walk(false)).toEqual(expected.filter((id) => id !== 'bk_page03'));
    expect((await repos.brandKits.setStatus('bk_page03', 'active', at(201)))!.status).toBe('active');
    expect((await other.brandKits.page({ limit: 50 })).map((k) => k.id)).toEqual(['bk_contract01']);
  });

  it.skipIf(kind === 'memory')('BK-04 a purged workspace takes its kits and versions with it (cascade)', async () => {
    await db!.ensureWorkspace('ws-gone', 'Gone');
    const gone = db!.repositories('ws-gone');
    await gone.brandKits.create('bk_gone01', content('Gone'), at(300));
    await gone.brandKits.addVersion('bk_gone01', 1, content('Gone 2'), at(301));
    expect(await repos.workspaces.purge('ws-gone')).toBe(true);
    expect(await gone.brandKits.get('bk_gone01')).toBeNull();
    expect(await gone.brandKits.getVersion('bk_gone01', 2)).toBeNull();
    expect(await repos.brandKits.get('bk_contract01')).not.toBeNull();
  });
});
