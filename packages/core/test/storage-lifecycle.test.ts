/**
 * Storage lifecycle through the service (#312, docs/providers/storage.md STO-42..STO-46): legal holds block every
 * deletion with a 409 and are audited, retention per type (previews, unused assets by kind) skips held data, and
 * the orphan sweep is a dry run by default, keeps referenced, held and recent files, and is audited when it deletes.
 * Runs on the in-memory "remote" driver with a movable clock.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PluginRegistry, RenderWeldService, createMemoryRepositories, maxAge, renderDeletesAt, type StorageDriver } from '../src/index';
import { fakeEngine, makeTone, memoryStorage, tempDir } from './helpers';

const { dir, cleanup } = tempDir('reelforge-storage-lifecycle-');
afterAll(cleanup);
// Distinct files: the asset store keeps one asset per content.
beforeAll(async () => {
  for (const n of [1, 2, 3]) await makeTone(join(dir, `tone${n}.mp3`), n);
});
const sample = JSON.parse(readFileSync(new URL('../../../examples/sample-reel.json', import.meta.url), 'utf8'));
const DAY = 86_400_000;
const admin = { actorType: 'api_key' as const, actorId: 'key_admin' };

async function service(name: string, env: Record<string, string> = {}) {
  const d = memoryStorage();
  const clock = { ms: Date.now() };
  const svc = await RenderWeldService.create(new PluginRegistry().registerEngine(fakeEngine('remotion')).registerEngine(fakeEngine('motion-canvas')), {
    repositories: createMemoryRepositories(),
    dataDir: join(dir, name),
    configSources: { env: { RENDERWELD_LICENCE_MODE: 'off', ...env } },
    storage: { factory: async () => d as unknown as StorageDriver, sweep: false },
    now: () => clock.ms,
  });
  return { svc, d, clock };
}

const actions = async (svc: RenderWeldService) => (await svc.repos.audit.list({ limit: 200 })).map((a) => ({ action: a.action, targetType: a.targetType, targetId: a.targetId, actorId: a.actorId, data: a.data }));

describe('legal holds (#312)', () => {
  it('STO-42 a hold on a render, its project or an asset blocks delete_render, delete_project, delete_asset and retention with 409 legal_hold, until cleared; set and clear are audited', async () => {
    const { svc, d, clock } = await service('holds');
    await svc.createProject({ ...sample, projectId: 'held' });
    const job = await svc.jobs.waitFor((await svc.startRender('held')).id, 120_000);
    expect(job.status).toBe('succeeded');
    const run = job.result!.renderId as string;
    const tone = (n: number) => readFileSync(join(dir, `tone${n}.mp3`));
    const loose = (await svc.uploadAsset(tone(1), { filename: 'loose.mp3', license: { name: 'CC0-1.0', redistributable: true } })).asset;

    // Input checks: type, id, reason, and the target must exist in this workspace.
    await expect(svc.setLegalHold({ targetType: 'job', targetId: run, reason: 'x' }, admin)).rejects.toMatchObject({ code: 'bad_request' });
    await expect(svc.setLegalHold({ targetType: 'render', targetId: '../etc', reason: 'x' }, admin)).rejects.toMatchObject({ code: 'bad_request' });
    await expect(svc.setLegalHold({ targetType: 'render', targetId: run, reason: '  ' }, admin)).rejects.toMatchObject({ code: 'bad_request' });
    await expect(svc.setLegalHold({ targetType: 'render', targetId: run, reason: 'x'.repeat(501) }, admin)).rejects.toMatchObject({ code: 'bad_request' });
    await expect(svc.setLegalHold({ targetType: 'render', targetId: 'run_doesnotexist', reason: 'x' }, admin)).rejects.toMatchObject({ code: 'not_found' });
    await expect(svc.setLegalHold({ targetType: 'project', targetId: 'nope', reason: 'x' }, admin)).rejects.toMatchObject({ code: 'not_found' });
    await expect(svc.setLegalHold({ targetType: 'asset', targetId: 'ast-0000000000000000', reason: 'x' }, admin)).rejects.toMatchObject({ code: 'not_found' });
    await expect(svc.clearLegalHold({ targetType: 'render', targetId: run }, admin)).rejects.toMatchObject({ code: 'not_found' });
    expect((await svc.listLegalHolds()).holds).toEqual([]);

    // A render hold: delete_render 409, get_render_output shows it, retention keeps it.
    const set = await svc.setLegalHold({ targetType: 'render', targetId: run, reason: 'Case 42' }, admin);
    expect(set).toMatchObject({ replaced: false, hold: { targetType: 'render', targetId: run, reason: 'Case 42', setBy: 'key_admin' } });
    expect(d.objects.has(`legal-holds/renders/${run}.json`)).toBe(true);
    await expect(svc.deleteRender(run)).rejects.toMatchObject({ code: 'legal_hold', status: 409, details: { targetType: 'render', targetId: run, reason: 'Case 42' } });
    expect((await svc.getRender(run)).retention).toMatchObject({ deletesAt: null, legalHold: { on: 'render', reason: 'Case 42' } });
    clock.ms += 3 * DAY;
    const kept = await svc.runStorageCleanup({ renderDays: 1 }, admin);
    expect(kept.renders).toEqual([]);
    expect(kept.held).toEqual([{ projectId: 'held', renderId: run, hold: 'render', reason: 'older_than_renderDays' }]);
    expect(await svc.storage.renders.exists('held', run)).toBe(true);

    // A project hold keeps the project and all its renders.
    await svc.setLegalHold({ targetType: 'project', targetId: 'held', reason: 'Case 43' }, admin);
    await svc.clearLegalHold({ targetType: 'render', targetId: run }, admin);
    await expect(svc.deleteRender(run)).rejects.toMatchObject({ code: 'legal_hold', details: { targetType: 'project', targetId: 'held' } });
    await expect(svc.deleteProject('held')).rejects.toMatchObject({ code: 'legal_hold', status: 409 });
    expect((await svc.getRender(run)).retention.legalHold).toMatchObject({ on: 'project', reason: 'Case 43' });
    expect((await svc.runStorageCleanup({ dryRun: true, renderDays: 1 })).held).toEqual([{ projectId: 'held', renderId: run, hold: 'project', reason: 'older_than_renderDays' }]);
    // A render hold alone also blocks deleting its project (which would delete the render).
    await svc.setLegalHold({ targetType: 'render', targetId: run, reason: 'Case 44' }, admin);
    await svc.clearLegalHold({ targetType: 'project', targetId: 'held' }, admin);
    await expect(svc.deleteProject('held')).rejects.toMatchObject({ code: 'legal_hold', details: { targetType: 'render', targetId: run } });

    // An asset hold: delete_asset 409.
    await svc.setLegalHold({ targetType: 'asset', targetId: loose.id, reason: 'Case 45' }, admin);
    await expect(svc.deleteAsset(loose.id)).rejects.toMatchObject({ code: 'legal_hold', details: { targetType: 'asset', targetId: loose.id } });
    // Setting it again replaces the reason.
    expect(await svc.setLegalHold({ targetType: 'asset', targetId: loose.id, reason: 'Case 46' }, admin)).toMatchObject({ replaced: true, hold: { reason: 'Case 46' } });
    expect((await svc.listLegalHolds()).holds.map((h) => `${h.targetType}/${h.targetId}:${h.reason}`)).toEqual([`asset/${loose.id}:Case 46`, `render/${run}:Case 44`]);

    // Cleared: everything can go again.
    await svc.clearLegalHold({ targetType: 'render', targetId: run }, admin);
    await svc.clearLegalHold({ targetType: 'asset', targetId: loose.id }, admin);
    const gone = await svc.runStorageCleanup({ renderDays: 1 }, admin);
    expect(gone.renders.map((r) => r.renderId)).toEqual([run]);
    expect(gone.held).toEqual([]);
    expect(await svc.deleteAsset(loose.id)).toMatchObject({ deleted: loose.id });

    const audit = await actions(svc);
    const holds = audit.filter((a) => a.action.startsWith('legal_hold.')).reverse();
    expect(holds.map((a) => `${a.action} ${a.targetType}/${a.targetId === run ? 'RUN' : a.targetId === loose.id ? 'AST' : a.targetId}`)).toEqual([
      'legal_hold.set render/RUN',
      'legal_hold.set project/held',
      'legal_hold.clear render/RUN',
      'legal_hold.set render/RUN',
      'legal_hold.clear project/held',
      'legal_hold.set asset/AST',
      'legal_hold.set asset/AST',
      'legal_hold.clear render/RUN',
      'legal_hold.clear asset/AST',
    ]);
    expect(holds.every((a) => a.actorId === 'key_admin')).toBe(true);
    expect(holds[6]!.data).toMatchObject({ reason: 'Case 46', previousReason: 'Case 45' });
    // The retention run that met a hold says so in its audit entry.
    expect(audit.filter((a) => a.action === 'storage.cleanup').map((a) => (a.data as { held?: number }).held)).toEqual([undefined, 1]);
  }, 180_000);
});

describe('retention per type (#312)', () => {
  it('STO-43 previewDays deletes previews before renders; a held preview stays', async () => {
    const { svc, d, clock } = await service('previews', { RENDERWELD_STORAGE_RETENTION_PREVIEW_DAYS: '2', RENDERWELD_STORAGE_RETENTION_RENDER_DAYS: '10' });
    for (const r of ['prv_old', 'prv_held', 'run_old']) {
      await d.put(`projects/p/renders/${r}/final.mp4`, Buffer.from(r));
      await d.put(`projects/p/renders/${r}/render-manifest.json`, Buffer.from('{}'));
    }
    await svc.storage.holds.set({ targetType: 'render', targetId: 'prv_held', reason: 'kept', setAt: new Date().toISOString() });
    clock.ms += 3 * DAY;
    const r = await svc.runStorageCleanup({ dryRun: true });
    expect(r.renders.map((x) => [x.renderId, x.reason])).toEqual([['prv_old', 'older_than_previewDays']]);
    expect(r.held).toEqual([{ projectId: 'p', renderId: 'prv_held', hold: 'render', reason: 'older_than_previewDays' }]);
    // Unset (0), previews follow renderDays; a workspace's own maximum age stays the ceiling for both.
    const policy = { renderDays: 10, keepLastRendersPerProject: 0, tempHours: 24, cacheDays: 7 };
    expect(maxAge({ ...policy, previewDays: 0 }, 'preview')).toEqual({ ms: 10 * DAY, reason: 'older_than_renderDays' });
    expect(maxAge({ ...policy, previewDays: 2 }, 'preview')).toEqual({ ms: 2 * DAY, reason: 'older_than_previewDays' });
    expect(maxAge({ ...policy, previewDays: 2, maxAgeHours: 24 }, 'preview')).toEqual({ ms: DAY, reason: 'older_than_workspace_retention' });
    expect(maxAge({ ...policy, previewDays: 2, maxAgeHours: 72 }, 'render')).toEqual({ ms: 3 * DAY, reason: 'older_than_workspace_retention' });
    expect(renderDeletesAt({ ...policy, previewDays: 2 }, { createdAt: '2026-01-01T00:00:00.000Z', runId: 'prv_x' })).toEqual({ at: '2026-01-03T00:00:00.000Z', reason: 'older_than_previewDays' });
    expect(renderDeletesAt({ ...policy, previewDays: 2 }, { createdAt: '2026-01-01T00:00:00.000Z', runId: 'run_x' })).toEqual({ at: '2026-01-11T00:00:00.000Z', reason: 'older_than_renderDays' });
  });

  it('STO-44 sourceAssetDays and mediaAssetDays delete unused assets by kind; assets a project or batch uses and held assets stay', async () => {
    const { svc, d, clock } = await service('assets', { RENDERWELD_STORAGE_RETENTION_SOURCE_ASSET_DAYS: '5', RENDERWELD_STORAGE_RETENTION_MEDIA_ASSET_DAYS: '2' });
    const tone = (n: number) => readFileSync(join(dir, `tone${n}.mp3`));
    const lic = { license: { name: 'CC0-1.0', redistributable: true } };
    await svc.createProject({ ...sample, projectId: 'uses' });
    const used = (await svc.uploadAsset(tone(1), { filename: 'used.mp3', projectId: 'uses', assetId: 'music', ...lic })).asset;
    const media = (await svc.uploadAsset(tone(2), { filename: 'loose.mp3', ...lic })).asset;
    const held = (await svc.uploadAsset(tone(3), { filename: 'held.mp3', ...lic })).asset;
    const data = (await svc.uploadAsset(Buffer.from('name,score\nAda,3\n'), { filename: 'rows.csv', contentType: 'text/csv', ...lic })).asset;
    expect(data.mediaType).toBe('data');
    // A render batch read its rows from this one: it is in use.
    const rows = (await svc.uploadAsset(Buffer.from('name,score\nBob,4\n'), { filename: 'batch.csv', contentType: 'text/csv', ...lic })).asset;
    await svc.repos.batches.insert({ id: 'bat_rows', projectId: 'uses', projectVersion: 1, status: 'completed', rows: 1, jobIds: [], source: { kind: 'asset', asset: rows.id }, options: {}, createdAt: new Date().toISOString(), finishedAt: new Date().toISOString() });
    await svc.setLegalHold({ targetType: 'asset', targetId: held.id, reason: 'kept' }, admin);
    clock.ms += 3 * DAY;
    // Media is past 2 days; the data file is not yet past 5.
    const first = await svc.runStorageCleanup({ dryRun: true });
    expect(first.assets.map((a) => [a.assetId, a.reason])).toEqual([[media.id, 'unused_older_than_mediaAssetDays']]);
    clock.ms += 3 * DAY;
    const real = await svc.runStorageCleanup({}, admin);
    expect(real.assets.map((a) => a.assetId).sort()).toEqual([media.id, data.id].sort());
    expect(real.assets.find((a) => a.assetId === data.id)?.reason).toBe('unused_older_than_sourceAssetDays');
    const left = (await svc.repos.assets.list()).map((a) => a.id).sort();
    expect(left).toEqual([used.id, held.id, rows.id].sort());
    expect([...d.objects.keys()].filter((k) => k.startsWith('assets/')).map((k) => k.split('/')[1]).sort()).toEqual([used.id, held.id, rows.id].sort());
    const audit = (await actions(svc)).find((a) => a.action === 'storage.cleanup');
    expect((audit?.data as { assets?: string[] }).assets?.sort()).toEqual([media.id, data.id].sort());
  }, 120_000);
});

describe('orphan sweep (#312)', () => {
  it('STO-45 dry run by default; deletes only unreferenced, unheld files older than the grace period; audited; reports rows with missing files', async () => {
    const { svc, d, clock } = await service('orphans');
    const tone = (n: number) => readFileSync(join(dir, `tone${n}.mp3`));
    const lic = { license: { name: 'CC0-1.0', redistributable: true } };
    await svc.createProject({ ...sample, projectId: 'live' });
    const kept = (await svc.uploadAsset(tone(1), { filename: 'kept.mp3', ...lic })).asset;
    const missing = (await svc.uploadAsset(tone(2), { filename: 'missing.mp3', ...lic })).asset;
    const missingKey = [...d.objects.keys()].find((k) => k.startsWith(`assets/${missing.id}/`))!;
    d.objects.delete(missingKey);
    const files = {
      live: 'projects/live/renders/run_live/final.mp4',
      goneRender: 'projects/gone/renders/run_gone/final.mp4',
      goneManifest: 'projects/gone/renders/run_gone/render-manifest.json',
      goneTemp: 'projects/gone/renders/.tmp-run_t/units/00.mp4',
      goneAsset: 'assets/ast-1111111111111111/file.png',
      heldProjectRun: 'projects/heldgone/renders/run_hg/final.mp4',
      heldAsset: 'assets/ast-2222222222222222/file.png',
      clip: 'clip-cache/ab/abcdef.mp4',
      otherWorkspace: 'workspaces/w1/assets/ast-3333333333333333/file.png',
    };
    for (const k of Object.values(files)) await d.put(k, Buffer.from(k));
    // Holds on targets whose rows are gone (the files were held before their rows were removed).
    await svc.storage.holds.set({ targetType: 'render', targetId: 'run_hg', reason: 'kept', setAt: new Date().toISOString() });
    await svc.storage.holds.set({ targetType: 'asset', targetId: 'ast-2222222222222222', reason: 'kept', setAt: new Date().toISOString() });
    const before = [...d.objects.keys()].sort();

    // Everything is newer than the grace period (24 h by default).
    const fresh = await svc.runOrphanSweep({});
    expect(fresh).toMatchObject({ dryRun: true, graceHours: 24, orphans: [] });
    expect(fresh.kept.map((k) => `${k.kind}/${k.id}:${k.reason}`).sort()).toEqual(['asset/ast-1111111111111111:within_grace', 'asset/ast-2222222222222222:legal_hold', 'project/gone:within_grace', 'project/heldgone:legal_hold']);
    expect(fresh.missingFiles).toEqual([{ assetId: missing.id, key: missingKey }]);

    clock.ms += 25 * 3600_000;
    const dry = await svc.runOrphanSweep({ dryRun: true });
    expect(dry.orphans.map((o) => [o.prefix, o.objects])).toEqual([
      ['assets/ast-1111111111111111/', 1],
      ['projects/gone/', 3],
    ]);
    expect([...d.objects.keys()].sort()).toEqual(before);
    expect((await actions(svc)).some((a) => a.action === 'storage.orphan_sweep')).toBe(false);
    // A longer grace for this run keeps them.
    expect((await svc.runOrphanSweep({ graceHours: 48 })).orphans).toEqual([]);

    const real = await svc.runOrphanSweep({ dryRun: false }, admin);
    expect(real.orphans.map((o) => o.prefix)).toEqual(dry.orphans.map((o) => o.prefix));
    expect(real.totals).toMatchObject({ groups: 2, objects: 4 });
    const after = [...d.objects.keys()].sort();
    expect(after).toEqual(before.filter((k) => ![files.goneRender, files.goneManifest, files.goneTemp, files.goneAsset].includes(k)));
    for (const k of [files.live, files.heldProjectRun, files.heldAsset, files.clip, files.otherWorkspace]) expect(after).toContain(k);
    expect(after.some((k) => k.startsWith(`assets/${kept.id}/`))).toBe(true);
    expect(after.filter((k) => k.startsWith('legal-holds/'))).toHaveLength(2);
    const audit = (await actions(svc)).find((a) => a.action === 'storage.orphan_sweep');
    expect(audit).toMatchObject({ actorId: 'key_admin', targetType: 'storage', data: { graceHours: 24, orphans: ['assets/ast-1111111111111111/', 'projects/gone/'] } });

    await expect(svc.runOrphanSweep({ dryRun: 'no' })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(svc.runOrphanSweep({ graceHours: 0 })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(svc.runOrphanSweep({ graceHours: 1.5 })).rejects.toMatchObject({ code: 'bad_request' });
  }, 120_000);

  it('STO-46 the files of a project with a queued or running job are never swept, even with no project row', async () => {
    const { svc, d, clock } = await service('orphans-active');
    await d.put('projects/busy/renders/.tmp-run_busy/units/00.mp4', Buffer.from('x'));
    await d.put('projects/idle/renders/run_idle/final.mp4', Buffer.from('x'));
    clock.ms += 25 * 3600_000;
    // A job row as a worker holds it while the project row has gone (deleted mid-render).
    await svc.repos.jobs.insert({ id: 'job_busy', type: 'render', status: 'running', projectId: 'busy', params: { runId: 'run_busy' }, createdAt: new Date(clock.ms).toISOString(), progress: { stage: 'render', fraction: 0.5 } }, new Date(clock.ms).toISOString());
    const r = await svc.runOrphanSweep({ dryRun: true });
    expect(r.kept).toContainEqual({ kind: 'project', id: 'busy', reason: 'active_job' });
    expect(r.orphans.map((o) => o.id)).toEqual(['idle']);
  });
});
