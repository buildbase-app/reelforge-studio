/**
 * render_batch (#308) storage on every implementation (memory, SQLite; PostgreSQL / MySQL with TEST_POSTGRES_URL /
 * TEST_MYSQL_URL): batch rows round-trip, page newest first, finish once (a compare-and-set, so batch.completed is
 * sent once), stay in their workspace; render jobs carry their batch (Job.batchId, migration 0016) for one grouped
 * count by status.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryRepositories, type BatchRecord, type JobRecord, type Repositories } from '@renderweld/core';
import { Database, availableTestDatabases, createTestDatabase, prepareDatabase, type TestDatabase } from '../src/index';

const tmp = mkdtempSync(join(tmpdir(), 'reelforge-db-batches-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

type Target = { name: string; kind: 'memory' | 'sqlite' | 'postgresql' | 'mysql' };
const targets: Target[] = [{ name: 'memory', kind: 'memory' }, ...availableTestDatabases().map((k) => ({ name: k, kind: k }))];
const at = (ms: number) => new Date(Date.parse('2026-03-01T00:00:00.000Z') + ms).toISOString();

const batch = (id: string, ms: number, extra: Partial<BatchRecord> = {}): BatchRecord => ({
  id,
  projectId: 'bt-p',
  projectVersion: 2,
  status: 'running',
  rows: 2,
  jobIds: [],
  source: { kind: 'inline' },
  options: { priority: 'batch', note: 'ünïcode ✓' },
  createdAt: at(ms),
  ...extra,
});
const job = (id: string, status: JobRecord['status'], params: Record<string, unknown>, type = 'render'): JobRecord => ({
  id,
  type,
  status,
  projectId: 'bt-p',
  params: { projectId: 'bt-p', version: 2, ...params },
  createdAt: at(0),
  progress: { stage: 'queued', fraction: 0 },
});

describe.each(targets)('render batches: $name', ({ kind }) => {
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

  it('BAT-DB-1 round-trips a batch, records its jobs, pages newest first and per project', async () => {
    const a = batch('bat_a', 0, { apiKeyId: 'key_b' });
    await repos.batches.insert(a);
    expect(await repos.batches.get('bat_a')).toMatchObject({ ...a });
    const jobIds = Array.from({ length: 300 }, (_, i) => `job_${String(i).padStart(20, '0')}`);
    await repos.batches.setJobs('bat_a', jobIds);
    expect((await repos.batches.get('bat_a'))?.jobIds).toEqual(jobIds);
    await repos.batches.insert(batch('bat_b', 10, { projectId: 'bt-q' }));
    await repos.batches.insert(batch('bat_c', 20));
    const first = await repos.batches.page({}, { limit: 2 });
    expect(first.map((b) => b.id)).toEqual(['bat_c', 'bat_b']);
    const next = await repos.batches.page({}, { limit: 2, after: { createdAt: first[1]!.createdAt, id: first[1]!.id } });
    expect(next.map((b) => b.id)).toEqual(['bat_a']);
    expect((await repos.batches.page({ projectId: 'bt-q' }, { limit: 10 })).map((b) => b.id)).toEqual(['bat_b']);
    expect(await repos.batches.get('bat_missing')).toBeNull();
  });

  it('BAT-DB-2 cancel is recorded while running; finish changes the row once, even under concurrency', async () => {
    expect(await repos.batches.requestCancel('bat_c', at(30))).toBe(true);
    expect(await repos.batches.requestCancel('bat_c', at(40))).toBe(true);
    expect((await repos.batches.get('bat_c'))?.cancelRequestedAt).toBe(at(30));
    const results = await Promise.all(Array.from({ length: 6 }, () => repos.batches.finish('bat_c', 'cancelled', at(50))));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await repos.batches.get('bat_c')).toMatchObject({ status: 'cancelled', finishedAt: at(50) });
    expect(await repos.batches.finish('bat_c', 'completed', at(60))).toBe(false);
    expect(await repos.batches.requestCancel('bat_c', at(70))).toBe(false);
    await repos.batches.delete('bat_b');
    expect(await repos.batches.get('bat_b')).toBeNull();
  });

  it('BAT-DB-3 counts a batch\'s render jobs by status; units and other batches do not count', async () => {
    await repos.jobs.insert(job('job_bt1', 'queued', { batchId: 'bat_a', batchRow: 0 }), at(0));
    await repos.jobs.insert(job('job_bt2', 'succeeded', { batchId: 'bat_a', batchRow: 1 }), at(1));
    await repos.jobs.insert(job('job_bt3', 'succeeded', { batchId: 'bat_a', batchRow: 2 }), at(2));
    await repos.jobs.insert(job('job_bt4', 'queued', { batchId: 'bat_a' }, 'render_unit'), at(3));
    await repos.jobs.insert(job('job_bt5', 'queued', { batchId: 'bat_z' }), at(4));
    expect(await repos.jobs.countByBatch('bat_a')).toEqual({ queued: 1, succeeded: 2 });
    const j = (await repos.jobs.get('job_bt1'))!;
    await repos.jobs.update({ ...j, status: 'failed', error: { code: 'x', message: 'x' } });
    expect(await repos.jobs.countByBatch('bat_a')).toEqual({ failed: 1, succeeded: 2 });
    expect((await repos.jobs.list({ batchId: 'bat_a' })).map((x) => x.id).sort()).toEqual(['job_bt1', 'job_bt2', 'job_bt3']);
    expect(await repos.jobs.countByBatch('bat_none')).toEqual({});
  });

  it('BAT-DB-4 batches and their counts stay in their workspace', async () => {
    expect(await other.batches.get('bat_a')).toBeNull();
    expect(await other.batches.page({}, { limit: 10 })).toEqual([]);
    expect(await other.batches.finish('bat_a', 'completed', at(90))).toBe(false);
    expect(await other.batches.requestCancel('bat_a', at(90))).toBe(false);
    await other.batches.setJobs('bat_a', []);
    await other.batches.delete('bat_a');
    expect((await repos.batches.get('bat_a'))?.jobIds).toHaveLength(300);
    expect(await other.jobs.countByBatch('bat_a')).toEqual({});
    await other.batches.insert(batch('bat_a', 0));
    expect((await other.batches.get('bat_a'))?.jobIds).toEqual([]);
  });
});
