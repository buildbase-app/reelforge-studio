/**
 * Paged list_keys and list_renders from the database (#201), on every implementation (memory, SQLite; PostgreSQL /
 * MySQL with TEST_POSTGRES_URL / TEST_MYSQL_URL): keys walk newest first exactly once; a run's stored render lives on
 * its newest job only, survives job writes, is cleared on deletion, merges a patch, pages per project and stays in
 * its workspace.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryRepositories, parsePageQuery, readPage, type JobRecord, type PageAfter, type PageRequest, type Repositories } from '@renderweld/core';
import { Database, MIGRATIONS, availableTestDatabases, createTestDatabase, pgIdent, prepareDatabase, splitStatements, type TestDatabase } from '../src/index';

const tmp = mkdtempSync(join(tmpdir(), 'renderweld-db-list-renders-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const BASE = Date.parse('2026-02-01T00:00:00.000Z');
const at = (ms: number) => new Date(BASE + ms).toISOString();

type Target = { name: string; kind: 'memory' | 'sqlite' | 'postgresql' | 'mysql' };
const targets: Target[] = [{ name: 'memory', kind: 'memory' }, ...availableTestDatabases().map((k) => ({ name: k, kind: k }))];

async function walk<T extends PageAfter>(list: string, filter: string, limit: number, fetch: (r: PageRequest) => Promise<T[]>) {
  const rows: T[] = [];
  let cursor: string | null | undefined;
  let pages = 0;
  do {
    const page = await readPage(list, filter, parsePageQuery(list, filter, { limit, cursor: cursor ?? undefined }), fetch);
    expect(page.items.length).toBeLessThanOrEqual(limit);
    rows.push(...page.items);
    cursor = page.nextCursor;
    pages++;
  } while (cursor && pages < 1000);
  return rows;
}

describe.each(targets)('list_keys and list_renders: $name', ({ kind }) => {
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

  const key = (r: Repositories, id: string, createdAt: string) => r.keys.insert({ id, name: id, prefix: `rf_${id}`, salt: 'aa', hash: 'bb', scopes: ['read'], createdAt });
  const render = (id: string, createdAt: string, projectId: string, runId: string, extra: Partial<JobRecord> = {}): JobRecord => ({
    id,
    type: 'render',
    status: 'running',
    projectId,
    params: { projectId, runId },
    createdAt,
    progress: { stage: 'render', fraction: 0.5 },
    ...extra,
  });
  const facts = (runId: string, n: number) => ({ renderId: runId, kind: 'render', createdAt: at(n), files: ['final.mp4'], captions: { files: [{ file: 'captions.srt' }] }, ü: 'ç' });

  it('LRD-DB-01 keys: a walk returns every key exactly once, newest first by (createdAt, id), only of its workspace', async () => {
    const ids = Array.from({ length: 23 }, (_, i) => ({ id: `key_p${String(i).padStart(2, '0')}`, t: at(i % 7) }));
    for (const k of ids) await key(repos, k.id, k.t);
    await key(other, 'key_elsewhere', at(3));
    const seen = (await walk('keys', '', 5, (r) => repos.keys.page(r))).map((k) => k.id).filter((id) => id.startsWith('key_p'));
    expect(seen).toEqual([...ids].sort((a, b) => b.t.localeCompare(a.t) || b.id.localeCompare(a.id)).map((k) => k.id));
    expect((await walk('keys', '', 200, (r) => repos.keys.page(r))).some((k) => k.id === 'key_elsewhere')).toBe(false);
    expect((await other.keys.page({ limit: 10 })).map((k) => k.id)).toEqual(['key_elsewhere']);
  });

  it('LRD-DB-02 a stored render pages per project, newest job first, and survives the job\'s own writes', async () => {
    for (let i = 0; i < 9; i++) {
      const j = render(`job_lr${i}`, at(100 + (i % 4)), i % 3 === 0 ? 'lr-b' : 'lr-a', `run_lr${i}`);
      await repos.jobs.insert(j, j.createdAt);
      await repos.jobs.setRunRender(`run_lr${i}`, facts(`run_lr${i}`, i));
      // The job finishes after its render was stored (the order of a real render): transition and update keep it.
      await repos.jobs.transition({ ...j, status: 'succeeded', finishedAt: at(200 + i), result: { renderId: `run_lr${i}` } }, at(200 + i));
      await repos.jobs.update({ ...j, status: 'succeeded', finishedAt: at(200 + i), result: { renderId: `run_lr${i}`, again: true } });
    }
    // A job of the project without a render is not listed.
    await repos.jobs.insert(render('job_lrnone', at(150), 'lr-a', 'run_lrnone'), at(150));
    const rows = await walk('renders', 'lr-a', 2, (r) => repos.jobs.renderPage('lr-a', r));
    const expected = [1, 2, 4, 5, 7, 8].map((i) => ({ id: `job_lr${i}`, t: at(100 + (i % 4)) })).sort((a, b) => b.t.localeCompare(a.t) || b.id.localeCompare(a.id));
    expect(rows.map((r) => r.id)).toEqual(expected.map((e) => e.id));
    const one = rows.find((r) => r.id === 'job_lr4')!;
    expect(one).toEqual({ id: 'job_lr4', createdAt: at(100), runId: 'run_lr4', projectId: 'lr-a', render: facts('run_lr4', 4) });
    expect((await repos.jobs.renderPage('lr-b', { limit: 10 })).map((r) => r.runId)).toEqual(['run_lr3', 'run_lr6', 'run_lr0']);
    expect(await other.jobs.renderPage('lr-a', { limit: 10 })).toEqual([]);
    const stored = await repos.jobs.storedRenders();
    expect(stored.find((s) => s.runId === 'run_lr4')).toEqual({ runId: 'run_lr4', projectId: 'lr-a', finishedAt: at(204) });
  });

  it('LRD-DB-03 a retried run is listed once, on its newest job; null clears it; a patch merges', async () => {
    const first = render('job_rt1', at(300), 'rt-a', 'run_rt');
    await repos.jobs.insert(first, first.createdAt);
    await repos.jobs.setRunRender('run_rt', facts('run_rt', 1));
    await repos.jobs.transition({ ...first, status: 'failed', finishedAt: at(301), error: { code: 'qa_failed', message: 'kept' } }, at(301));
    const retry = render('job_rt2', at(302), 'rt-a', 'run_rt', { retryOf: 'job_rt1' });
    await repos.jobs.insert(retry, retry.createdAt);
    expect((await repos.jobs.renderPage('rt-a', { limit: 10 })).map((r) => r.id)).toEqual(['job_rt1']);
    await repos.jobs.setRunRender('run_rt', facts('run_rt', 2));
    expect(await repos.jobs.renderPage('rt-a', { limit: 10 })).toEqual([{ id: 'job_rt2', createdAt: at(302), runId: 'run_rt', projectId: 'rt-a', render: facts('run_rt', 2) }]);
    await repos.jobs.patchRunRender('run_rt', { downloadedAt: at(400) });
    expect((await repos.jobs.renderPage('rt-a', { limit: 10 }))[0]!.render).toEqual({ ...facts('run_rt', 2), downloadedAt: at(400) });
    // Another workspace cannot touch it.
    await other.jobs.setRunRender('run_rt', null);
    await other.jobs.patchRunRender('run_rt', { downloadedAt: at(1) });
    expect((await repos.jobs.renderPage('rt-a', { limit: 10 }))[0]!.render.downloadedAt).toBe(at(400));
    await repos.jobs.setRunRender('run_rt', null);
    expect(await repos.jobs.renderPage('rt-a', { limit: 10 })).toEqual([]);
    expect((await repos.jobs.storedRenders()).some((s) => s.runId === 'run_rt')).toBe(false);
    // Unknown runs and patches without a stored render are no-ops.
    await repos.jobs.setRunRender('run_nosuch', facts('run_nosuch', 1));
    await repos.jobs.patchRunRender('run_rt', { downloadedAt: at(500) });
    expect(await repos.jobs.renderPage('rt-a', { limit: 10 })).toEqual([]);
  });

  it.skipIf(kind === 'memory')('LRD-DB-05 migration 0017 lists the renders of succeeded render and preview jobs written before it', async () => {
    const done = (id: string, type: string, status: JobRecord['status'], runId: string | undefined, result?: Record<string, unknown>): JobRecord => ({
      ...render(id, at(600), 'bf-a', runId ?? ''),
      type,
      status,
      params: runId ? { projectId: 'bf-a', runId } : { projectId: 'bf-a' },
      ...(result ? { result } : {}),
    });
    await repos.jobs.insert(done('job_bf_ok', 'render', 'succeeded', 'run_bfok', facts('run_bfok', 1)), at(600));
    await repos.jobs.insert(done('job_bf_prv', 'preview', 'succeeded', 'prv_bfok', facts('prv_bfok', 2)), at(601));
    await repos.jobs.insert(done('job_bf_failed', 'render', 'failed', 'run_bffail'), at(602));
    await repos.jobs.insert(done('job_bf_unit', 'render_unit', 'succeeded', 'run_bfok', { part: 1 }), at(603));
    expect(await repos.jobs.renderPage('bf-a', { limit: 10 })).toEqual([]);
    // The backfill statement exactly as migration 0017 ships it, run as the migrator runs it.
    const backfill = splitStatements(MIGRATIONS[kind]!.find((m) => m.id === '0017_list_keys_renders')!.sql).filter((x) => /^UPDATE\b/i.test(x));
    expect(backfill).toHaveLength(1);
    await db!.prisma.$transaction(async (tx) => {
      const raw = tx as unknown as { $executeRawUnsafe(q: string): Promise<number> };
      if (kind === 'postgresql') await raw.$executeRawUnsafe(`SET LOCAL search_path TO ${pgIdent(db!.schema!)}`);
      await raw.$executeRawUnsafe(backfill[0]!);
    });
    expect((await repos.jobs.renderPage('bf-a', { limit: 10 })).map((r) => [r.id, r.runId, r.render])).toEqual([
      ['job_bf_prv', 'prv_bfok', facts('prv_bfok', 2)],
      ['job_bf_ok', 'run_bfok', facts('run_bfok', 1)],
    ]);
  });

  it('LRD-DB-04 hostile positions are parameters: nothing extra, nothing broken', async () => {
    for (const id of ["x' OR '1'='1", 'run_lr1; DROP TABLE "Job"', '%', '_']) {
      await repos.jobs.setRunRender(id, null);
      expect(await repos.jobs.renderPage(id, { limit: 5 })).toEqual([]);
    }
    expect((await repos.jobs.renderPage('lr-a', { limit: 50, after: { createdAt: at(101), id: "job_lr5' OR '1'='1" } })).every((r) => r.createdAt <= at(101))).toBe(true);
    expect((await repos.jobs.renderPage('lr-a', { limit: 50 })).length).toBe(6);
  });
});
