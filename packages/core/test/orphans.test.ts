/**
 * The orphan sweep's plan (#312, docs/providers/storage.md STO-40): on random sets of objects, rows, holds and jobs,
 * a file named by a row, under a legal hold, of a project with a queued or running job, younger than the grace
 * period, or outside `assets/` and `projects/` is never planned for deletion; everything else with no row is.
 */
import { describe, expect, it } from 'vitest';
import { planOrphans, type HoldIndex, type StorageObject } from '../src/index';

/** mulberry32: a small seeded PRNG, so a failure names a seed that reproduces it. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NOW = Date.parse('2026-06-01T00:00:00Z');
const HOUR = 3600_000;

function scenario(seed: number) {
  const r = prng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const chance = (p: number) => r() < p;
  const graceMs = (1 + Math.floor(r() * 48)) * HOUR;
  const at = () => new Date(NOW - Math.floor(r() * 96) * HOUR - Math.floor(r() * HOUR)).toISOString();
  const assetIds = Array.from({ length: 1 + Math.floor(r() * 12) }, (_, i) => `ast-${seed}-${i}`);
  const projectIds = Array.from({ length: 1 + Math.floor(r() * 8) }, (_, i) => `prj_${seed}_${i}`);
  const runIds = Array.from({ length: 1 + Math.floor(r() * 10) }, (_, i) => `${chance(0.3) ? 'prv' : 'run'}_${seed}_${i}`);
  const objects: StorageObject[] = [];
  const add = (key: string) => objects.push({ key, bytes: 1 + Math.floor(r() * 1000), modifiedAt: at() });
  for (const a of assetIds) for (let n = 0; n < 1 + Math.floor(r() * 3); n++) add(`assets/${a}/${n === 0 ? 'file.png' : `extra-${n}.bin`}`);
  for (const p of projectIds) {
    for (let n = 0; n < Math.floor(r() * 4); n++) {
      const run = pick(runIds);
      add(`projects/${p}/renders/${chance(0.2) ? `.tmp-${run}` : run}/${pick(['final.mp4', 'poster.png', 'render-manifest.json', 'downloaded.json'])}`);
    }
    if (chance(0.2)) add(`projects/${p}/notes/x.json`);
  }
  // Keys the sweep must never plan, whatever rows exist.
  for (let n = 0; n < 4; n++) add(pick(['clip-cache/ab/cd.mp4', 'legal-holds/assets/ast-x.json', 'workspaces/w1/assets/ast-y/file.png', 'downloaded.json', 'assets/loose-file', 'projects/loose-file']));
  const assets = new Map<string, string>();
  for (const a of assetIds) if (chance(0.5)) assets.set(a, `${a}/file.png`);
  // A row whose file is in another asset's folder (an imported or migrated row) protects that folder.
  if (chance(0.3)) assets.set(`ast-row-${seed}`, `${pick(assetIds)}/file.png`);
  const projects = new Set(projectIds.filter(() => chance(0.5)));
  const activeProjects = new Set(projectIds.filter(() => chance(0.15)));
  const holds: HoldIndex = {
    assets: new Set(assetIds.filter(() => chance(0.15))),
    projects: new Set(projectIds.filter(() => chance(0.15))),
    renders: new Set(runIds.filter(() => chance(0.15))),
  };
  return { objects, refs: { assets, projects, activeProjects }, holds, graceMs };
}

describe('planOrphans (#312)', () => {
  it('STO-40 on 500 random sets never plans a referenced, held, active, recent or out-of-scope file, and plans every other unreferenced group', () => {
    let planned = 0;
    let kept = 0;
    for (let seed = 1; seed <= 500; seed++) {
      const { objects, refs, holds, graceMs } = scenario(seed);
      const plan = planOrphans(objects, refs, holds, NOW, graceMs);
      const doomed = new Set(plan.orphans.flatMap((g) => g.keys));
      const folders = new Set([...refs.assets.values()].map((k) => k.split('/')[0]));
      for (const o of objects) {
        const m = /^(assets|projects)\/([^/]+)\/./.exec(o.key);
        const ctx = `seed ${seed}: ${o.key}`;
        if (!m) {
          expect(doomed.has(o.key), ctx).toBe(false);
          continue;
        }
        const [, kind, id] = m as unknown as [string, string, string];
        const group = objects.filter((x) => x.key.startsWith(`${kind}/${id}/`));
        const newest = Math.max(...group.map((x) => Date.parse(x.modifiedAt)));
        const runs = group.map((x) => /^projects\/[^/]+\/renders\/(?:\.tmp-)?([^/]+)\//.exec(x.key)?.[1]).filter(Boolean) as string[];
        const referenced = kind === 'assets' ? refs.assets.has(id) || folders.has(id) : refs.projects.has(id);
        const held = kind === 'assets' ? holds.assets.has(id) : holds.projects.has(id) || runs.some((x) => holds.renders.has(x));
        const active = kind === 'projects' && refs.activeProjects.has(id);
        const recent = newest >= NOW - graceMs;
        const protectedFile = referenced || held || active || recent;
        expect(doomed.has(o.key), `${ctx} referenced=${referenced} held=${held} active=${active} recent=${recent}`).toBe(!protectedFile);
      }
      // Each group is either planned, kept with a reason, or referenced: never both planned and kept.
      for (const k of plan.kept) expect(plan.orphans.some((g) => g.kind === k.kind && g.id === k.id), `seed ${seed}`).toBe(false);
      planned += plan.orphans.length;
      kept += plan.kept.length;
    }
    // The random sets exercise both outcomes (a generator that kept everything would prove nothing).
    expect(planned).toBeGreaterThan(200);
    expect(kept).toBeGreaterThan(200);
  });

  it('STO-41 names why an unreferenced group is kept: a legal hold first, then an active job, then the grace period', () => {
    const old = new Date(NOW - 48 * HOUR).toISOString();
    const fresh = new Date(NOW - HOUR / 2).toISOString();
    const objects: StorageObject[] = [
      { key: 'assets/ast-held/file.png', bytes: 1, modifiedAt: old },
      { key: 'projects/p-run-held/renders/.tmp-run_h/final.mp4', bytes: 1, modifiedAt: old },
      { key: 'projects/p-active/renders/run_a/final.mp4', bytes: 1, modifiedAt: old },
      { key: 'projects/p-fresh/renders/run_f/final.mp4', bytes: 1, modifiedAt: old },
      { key: 'projects/p-fresh/renders/run_f/render-manifest.json', bytes: 1, modifiedAt: fresh },
      { key: 'projects/p-bad-date/renders/run_b/final.mp4', bytes: 1, modifiedAt: 'not a date' },
      { key: 'projects/p-gone/renders/run_g/final.mp4', bytes: 7, modifiedAt: old },
    ];
    const plan = planOrphans(objects, { assets: new Map(), projects: new Set(), activeProjects: new Set(['p-active']) }, { assets: new Set(['ast-held']), projects: new Set(), renders: new Set(['run_h']) }, NOW, 24 * HOUR);
    expect(plan.kept).toEqual(
      expect.arrayContaining([
        { kind: 'asset', id: 'ast-held', reason: 'legal_hold' },
        { kind: 'project', id: 'p-run-held', reason: 'legal_hold' },
        { kind: 'project', id: 'p-active', reason: 'active_job' },
        { kind: 'project', id: 'p-fresh', reason: 'within_grace' },
        // An unparsable time is never "old enough".
        { kind: 'project', id: 'p-bad-date', reason: 'within_grace' },
      ])
    );
    expect(plan.orphans.map((g) => [g.prefix, g.objects, g.bytes])).toEqual([['projects/p-gone/', 1, 7]]);
  });
});
