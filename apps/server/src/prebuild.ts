/**
 * Pre-build the engines' browser bundles next to their packages
 * (packages/engine-motion-canvas/.prebuilt, packages/engine-remotion/.prebuilt).
 *
 *   pnpm prebuild:engines                           both, locally (Remotion from the workspace or RENDERWELD_REMOTION_HOME)
 *   tsx apps/server/src/prebuild.ts motion-canvas   the official image build (Dockerfile): it ships no Remotion (#783)
 *   node /app/apps/server/dist/prebuild.js remotion the customer's Remotion add-on image (deployment/remotion/Dockerfile)
 *   node /app/apps/server/dist/prebuild.js --check-remotion
 *                                                   report whether the engine finds the pre-built Remotion
 *                                                   bundle and which Remotion it loads (scripts/image/check-remotion-addon.sh)
 *
 * At render time each engine uses its pre-built bundle when the bundle's source
 * hash matches the sources, so a production container never runs Webpack or
 * Vite and needs no writable bundle directory (read-only root filesystem). If
 * the sources change, the engine builds into the cache directory as before.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ENGINES = ['motion-canvas', 'remotion'] as const;

// The release image has no TypeScript sources (D-145), so the add-on check asks this bundle.
if (process.argv[2] === '--check-remotion') {
  const m = await import('@renderweld/engine-remotion');
  const dir = await m.bundleCompositions(join(tmpdir(), 'rw-cache'));
  console.log(dir === m.PREBUILT_REMOTION_DIR ? `prebuilt ${dir}` : `rebuilt ${dir}`);
  console.log(`version ${m.remotionVersion()}`);
  process.exit(0);
}

const asked = process.argv.slice(2);
const bad = asked.filter((a) => !(ENGINES as readonly string[]).includes(a));
if (bad.length) {
  console.error(`[prebuild] unknown engine ${bad.join(', ')}; expected ${ENGINES.join(' or ')}`);
  process.exit(2);
}
const engines = asked.length ? asked : [...ENGINES];

const scratch = mkdtempSync(join(tmpdir(), 'reelforge-prebuild-'));
try {
  const started = Date.now();
  if (engines.includes('motion-canvas')) {
    const { prebuildMotionCanvas } = await import('@renderweld/engine-motion-canvas');
    console.log(`[prebuild] motion-canvas: ${await prebuildMotionCanvas(join(scratch, 'vite'))}`);
  }
  if (engines.includes('remotion')) {
    const { prebuildCompositions } = await import('@renderweld/engine-remotion');
    console.log(`[prebuild] remotion: ${await prebuildCompositions()}`);
  }
  console.log(`[prebuild] done in ${((Date.now() - started) / 1000).toFixed(1)} s`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
