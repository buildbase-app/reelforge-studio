import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveTools } from '@renderweld/media-pipeline';
import { MOTION_WARNING_PREFIX } from '@renderweld/project-schema';
import { PluginRegistry, RenderWeldService, createMemoryRepositories } from '../src/index';
import { makeQuadImage } from '../../media-pipeline/test/media-fixtures';
import { fakeEngine, tempDir } from './helpers';

/**
 * #436: validate_project checks a stored project's pan and zoom moves again with each picture's pixel size (ffprobe
 * on the asset file): the pan speed limit, which needs it, at the output and at each variant.
 */

const { dir, cleanup } = tempDir('reelforge-motion-');
afterAll(cleanup);
const sample = JSON.parse(readFileSync(new URL('../../../examples/sample-reel.json', import.meta.url), 'utf8'));
let svc: RenderWeldService;

beforeAll(async () => {
  const registry = new PluginRegistry().registerEngine(fakeEngine('remotion')).registerEngine(fakeEngine('motion-canvas'));
  svc = await RenderWeldService.create(registry, { repositories: createMemoryRepositories(), dataDir: join(dir, 'data'), configSources: { env: { RENDERWELD_LICENCE_MODE: 'off' } } });
  await svc.createProject({ ...sample, projectId: 'pz' });
  const png = await makeQuadImage(resolveTools().ffmpeg, join(dir, 'wide.png'), 1600, 1000);
  await svc.uploadAsset(readFileSync(png), { filename: 'wide.png', projectId: 'pz', assetId: 'wide', license: { name: 'CC0-1.0', redistributable: true } });
}, 60_000);

const motionOf = (w: Array<{ path: string; message: string }>) => w.filter((x) => x.message.startsWith(MOTION_WARNING_PREFIX));

describe('MOTION-VALIDATE validate_project with pixel sizes (#436)', () => {
  it('a pan over a wide picture on a 9:16 frame is too fast; the check without sizes cannot tell; a slower full form passes', async () => {
    const { manifest } = await svc.getProject('pz');
    const scene = (motion: unknown) => ({ id: 'bg', engine: 'remotion', template: 'kinetic-title', durationSeconds: 5, props: { headline: 'Pan', media: { asset: 'wide', motion } } });
    await svc.updateProject('pz', { ...manifest, output: { ...manifest.output, width: 1080, height: 1920 }, scenes: [scene('pan-left')], variants: [{ id: 'wide', width: 1920, height: 1080 }] });
    const sized = motionOf((await svc.validateProject('pz')).warnings);
    expect(sized).toEqual([
      { path: 'scenes.0.props.media.motion', message: expect.stringMatching(/^pan and zoom: at its fastest the picture would cross the frame in [\d.]+ s; keep it to 7 s or more/) },
    ]);
    // validate_manifest has no files to measure: the speed check needs the size, so it is not there.
    const { manifest: stored } = await svc.getProject('pz');
    expect(motionOf((await svc.validateManifest(stored, 'pz')).warnings)).toEqual([]);
    // A short pan from the middle at the fit, eased, crosses slowly enough at every output.
    await svc.updateProject('pz', { scenes: [scene({ from: { focusX: 52, focusY: 50, scale: 1 }, to: { focusX: 48, focusY: 50, scale: 1 } })] });
    expect(motionOf((await svc.validateProject('pz')).warnings)).toEqual([]);
  });
});
