import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveTools, run } from '@renderweld/media-pipeline';
import { PluginRegistry, RenderWeldService, createMemoryRepositories, type ApiError } from '../src/index';
import { fakeEngine, makeTone, tempDir } from './helpers';

/**
 * Templates (#308): a project with variables is stored as the template, rendered resolved with the values of the
 * call (defaults for the rest), and every problem is reported at the template's path, naming the variable.
 */
const { dir, cleanup } = tempDir('renderweld-templates-');
afterAll(cleanup);

const html = fakeEngine('html');
let svc: RenderWeldService;
let red: string;
let blue: string;
let tone: string;

async function png(colour: string): Promise<Buffer> {
  const file = join(dir, `${colour.slice(1)}.png`);
  await run(resolveTools().ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${colour.replace('#', '0x')}:s=64x64`, '-frames:v', '1', file], 'fixture');
  return readFile(file);
}

const template = (projectId: string, logo: string) => ({
  schemaVersion: '0.2',
  projectId,
  title: 'Offer for {{name}}',
  output: { width: 360, height: 640, fps: 30, format: 'mp4' },
  variables: {
    name: { type: 'text', default: 'Ada', required: true, maxChars: 40 },
    logo: { type: 'asset', default: logo },
    pro: { type: 'boolean', default: false },
    steps: { type: 'list', default: [{ step: 'Sign up' }], items: { step: { type: 'text', maxChars: 40 } }, maxItems: 4 },
  },
  assets: [{ id: 'logo', uri: '{{logo}}', mediaType: 'image', license: { name: 'CC0-1.0', redistributable: true } }],
  scenes: [
    { id: 'hello', engine: 'html', template: 'html-title', durationSeconds: 2, props: { headline: 'Hello {{name}}', logo: { asset: 'logo' } } },
    { id: 'pro', if: 'pro', engine: 'html', template: 'html-title', durationSeconds: 2, props: { headline: 'Pro plan' } },
    { id: 'step', repeat: 'steps', engine: 'html', template: 'html-title', durationSeconds: 2, props: { kicker: 'Step {{index}}', headline: '{{item.step}}' } },
  ],
});

function refusal(e: unknown) {
  const err = e as ApiError;
  return { code: err.code, status: err.status, issues: (err.details as { issues?: Array<{ path: string; message: string; variable?: string }> })?.issues ?? [] };
}

beforeAll(async () => {
  svc = await RenderWeldService.create(new PluginRegistry().registerEngine(html), { repositories: createMemoryRepositories(), dataDir: join(dir, 'data'), configSources: { env: { RENDERWELD_LICENCE_MODE: 'off' } } });
  red = (await svc.uploadAsset(await png('#ff0000'), { filename: 'red.png' })).asset.id;
  blue = (await svc.uploadAsset(await png('#0000ff'), { filename: 'blue.png' })).asset.id;
  const wav = join(dir, 'tone.wav');
  await makeTone(wav, 1);
  tone = (await svc.uploadAsset(await readFile(wav), { filename: 'tone.wav' })).asset.id;
  await svc.createProject(template('offer', red));
});

describe('TPL templates with variables (#308)', () => {
  it('TPL-1 stores the template, lists it with its defaults and renders the defaults', async () => {
    const { manifest } = await svc.getProject('offer');
    expect(manifest.title).toBe('Offer for {{name}}');
    const listed = (await svc.listProjects()).projects.find((p) => p.id === 'offer')!;
    expect(listed).toMatchObject({ title: 'Offer for Ada', scenes: 2, durationSeconds: 4 });
    expect(RenderWeldService.sceneTiming(manifest).map((t) => t.id)).toEqual(['hello', 'step-1']);
    html.renders.length = 0;
    const { job } = await svc.renderProject('offer');
    const done = await svc.waitForJob(job.id, 60);
    expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
    expect(html.renders.map((r) => r.props.headline)).toEqual(['Hello Ada', 'Sign up']);
    expect(job.params).not.toHaveProperty('values');
  }, 120_000);

  it('TPL-2 renders with values: text, an asset, a condition and a repeated scene', async () => {
    html.renders.length = 0;
    const values = { name: 'Grace', logo: blue, pro: true, steps: [{ step: 'Pick a plan' }, { step: 'Pay' }] };
    const { job } = await svc.renderProject('offer', { values });
    expect(job.params.values).toEqual({ ...values, logo: `asset://${blue}` });
    const done = await svc.waitForJob(job.id, 60);
    expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
    expect(html.renders.map((r) => [r.id, r.props.headline, r.props.kicker])).toEqual([
      ['hello', 'Hello Grace', undefined],
      ['pro', 'Pro plan', undefined],
      ['step-1', 'Pick a plan', 'Step 1'],
      ['step-2', 'Pay', 'Step 2'],
    ]);
    const stored = (await svc.getRenderManifest(done.result!.renderId as string)) as { project: { title: string; variables?: unknown; assets: Array<{ uri: string }> } };
    expect(stored.project.title).toBe('Offer for Grace');
    expect(stored.project.variables).toBeUndefined();
    expect(stored.project.assets[0]!.uri).toBe(`asset://${blue}`);
  }, 120_000);

  it('TPL-3 resolve_project returns the resolved manifest and refuses bad values at values.<name>', async () => {
    const r = await svc.resolveProject('offer', { values: { name: 'Lin', steps: [] } });
    expect(r.valid).toBe(true);
    expect(r.manifest.scenes.map((s) => s.id)).toEqual(['hello']);
    expect(r.values).toMatchObject({ name: 'Lin', logo: `asset://${red}`, pro: false, steps: [] });
    const bad = await svc.resolveProject('offer', { values: { name: 'x'.repeat(41), colour: '#fff' } }).catch(refusal);
    expect(bad).toMatchObject({ code: 'invalid_manifest', status: 422 });
    expect((bad as ReturnType<typeof refusal>).issues.map((i) => i.path).sort()).toEqual(['values.colour', 'values.name']);
    // A required variable, with values given.
    const missing = await svc.renderProject('offer', { values: { pro: true } }).catch(refusal);
    expect(missing).toMatchObject({ code: 'invalid_manifest', issues: [{ path: 'values.name', variable: 'name' }] });
  });

  it('TPL-4 an asset value must be a stored file of the entry\'s media type, reported at the template path', async () => {
    const r = await svc.resolveProject('offer', { values: { name: 'A', logo: tone } });
    expect(r.valid).toBe(false);
    expect(r.errors).toContainEqual(expect.objectContaining({ path: 'assets.0.uri', variable: 'logo' }));
    const missing = await svc.validateProject('offer', { values: { name: 'A', logo: 'ast-00000000000000ff' } });
    expect(missing.errors).toContainEqual(expect.objectContaining({ path: 'assets.0.uri', variable: 'logo' }));
    const refused = await svc.renderProject('offer', { values: { name: 'A', logo: tone } }).catch(refusal);
    expect(refused).toMatchObject({ code: 'validation_failed' });
  });

  it('TPL-5 a value the template schema refuses is reported at the placeholder (html-title headline: 80 characters)', async () => {
    await svc.updateProject('offer', { variables: { name: { type: 'text', default: 'Ada', required: true, maxChars: 200 } } });
    const e = await svc.renderProject('offer', { values: { name: 'n'.repeat(100) } }).catch(refusal);
    expect(e).toMatchObject({ code: 'invalid_manifest', issues: [expect.objectContaining({ path: 'scenes.0.props.headline', variable: 'name' })] });
  });

  it('TPL-6 a project without variables takes no values; a template\'s default asset cannot be deleted', async () => {
    await svc.createProject({ ...template('plain', red), variables: undefined, title: 'Plain', assets: [], scenes: [{ id: 'a', engine: 'html', template: 'html-title', durationSeconds: 2, props: { headline: 'Hi' } }] });
    expect(await svc.renderProject('plain', { values: { name: 'x' } }).catch(refusal)).toMatchObject({ code: 'invalid_manifest', issues: [{ path: 'values' }] });
    expect(await svc.deleteAsset(red).catch(refusal)).toMatchObject({ code: 'asset_in_use' });
  });
});
