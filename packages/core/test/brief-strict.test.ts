import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PluginRegistry, RenderWeldService, createMemoryRepositories, runWithRequest } from '../src/index';
import { fakeEngine, tempDir } from './helpers';

/**
 * The brief policy (#297): validation.briefStrict "warn" (default) adds one validate_project warning naming the open
 * required brief_check questions and renders as before; "fail" or the project's brief.strict make them errors and
 * render_project refuses with brief_incomplete (previews run); "off" checks nothing. brief_check records answers in
 * brief.answered, and an answered question is not asked again.
 */
const { dir, cleanup } = tempDir('renderweld-brief-strict-');
let svc: RenderWeldService;
beforeAll(async () => {
  const registry = new PluginRegistry().registerEngine(fakeEngine('html'));
  svc = await RenderWeldService.create(registry, { repositories: createMemoryRepositories(), dataDir: join(dir, 'data'), configSources: { env: { RENDERWELD_LICENCE_MODE: 'off' } } });
});
afterAll(() => cleanup());

/** A landscape (16:9) video with no brief: nothing says why it is 16:9, so the size is asked about too. */
const manifest = (projectId: string, brief: Record<string, unknown> = {}) => ({
  schemaVersion: '0.2',
  projectId,
  title: 'Brief',
  brief,
  output: { width: 640, height: 360, fps: 30, format: 'mp4' },
  scenes: [{ id: 's', engine: 'html', template: 'html-title', durationSeconds: 2, props: { headline: 'Hello' } }],
});
const FULL = { goal: 'Book a demo', audience: 'ops leads', platform: 'youtube', targetSeconds: 2 };
const briefIssues = (list: Array<{ path: string; message: string }>) => list.filter((x) => x.message.includes('brief_check'));

describe('brief policy (service)', () => {
  it('BST-01 warn by default: one warning at brief naming the open required questions; it renders', async () => {
    await svc.createProject(manifest('warn'));
    const r = await svc.validateProject('warn');
    expect(r.ok).toBe(true);
    expect(briefIssues(r.warnings)).toEqual([{ path: 'brief', message: expect.stringMatching(/^the brief leaves 5 required questions open \(platform, size, goal, audience, length\): call brief_check/) }]);
    expect(briefIssues(r.errors)).toEqual([]);
    await expect(svc.renderProject('warn')).resolves.toMatchObject({ job: { type: 'render' } });
    // A complete brief has no warning.
    expect(briefIssues((await svc.validateManifest(manifest('full', FULL))).warnings)).toEqual([]);
  });

  it('BST-02 validation.briefStrict "fail": errors at each field, render refused with brief_incomplete, previews run; "off" checks nothing', async () => {
    await svc.createProject(manifest('strict'));
    await svc.updateConfig({ 'validation.briefStrict': 'fail' });
    try {
      const r = await svc.validateProject('strict');
      expect(r.ok).toBe(false);
      expect(briefIssues(r.errors).map((e) => e.path)).toEqual(['brief.platform', 'output', 'brief.goal', 'brief.audience', 'brief.targetSeconds']);
      expect(briefIssues(r.errors)[0]!.message).toMatch(/^brief incomplete: .*\(brief_check question "platform"; strict brief: validation\.briefStrict "fail"\)$/);
      const refusal = await svc.renderProject('strict').catch((e) => e);
      expect(refusal).toMatchObject({ code: 'brief_incomplete', status: 422, details: { setting: 'validation.briefStrict' } });
      expect(refusal.details.questions.map((q: { id: string }) => q.id)).toEqual(['platform', 'size', 'goal', 'audience', 'length']);
      expect(refusal.details.questions[1]).toMatchObject({ field: 'output', default: '640x360', options: expect.arrayContaining([{ value: '1920x1080', label: expect.any(String) }]) });
      await expect(svc.preview('strict')).resolves.toMatchObject({ type: 'preview' });
      // Answering closes the questions; the size answer writes output, the length answer the target.
      const answered = await svc.briefCheck({ projectId: 'strict' }, { answers: { platform: 'youtube', goal: 'Book a demo', audience: 'ops leads', length: '2' } });
      expect(answered).toMatchObject({ complete: true, required: [], recorded: ['platform', 'goal', 'audience', 'length'], strict: true });
      await expect(svc.renderProject('strict')).resolves.toMatchObject({ job: { type: 'render' } });
      await svc.updateConfig({ 'validation.briefStrict': 'off' });
      const off = await svc.validateManifest(manifest('off'));
      expect(briefIssues([...off.errors, ...off.warnings])).toEqual([]);
    } finally {
      await svc.updateConfig({ 'validation.briefStrict': null });
    }
  });

  it('BST-03 brief.strict turns strict mode on for one project', async () => {
    await svc.createProject(manifest('own', { strict: true, goal: 'Book a demo', audience: 'ops leads', targetSeconds: 2 }));
    await expect(svc.renderProject('own')).rejects.toMatchObject({ code: 'brief_incomplete', details: { setting: 'brief.strict', questions: [{ id: 'platform' }, { id: 'size' }] } });
    expect(briefIssues((await svc.validateProject('own')).errors)[0]!.message).toMatch(/strict brief: brief\.strict\)$/);
    // A conflict is a required question as well: youtube with a vertical frame.
    await svc.updateProject('own', { brief: { platform: 'youtube' }, output: { width: 360, height: 640 } });
    await expect(svc.renderProject('own')).rejects.toMatchObject({ code: 'brief_incomplete', details: { questions: [{ id: 'size-platform', field: 'output' }] } });
    await svc.briefCheck({ projectId: 'own' }, { answers: { 'size-platform': 'keep' } });
    await expect(svc.renderProject('own')).resolves.toMatchObject({ job: { type: 'render' } });
  });

  it('BST-04 brief_check records answers as a new version, never asks them again, and needs write to record', async () => {
    await svc.createProject(manifest('answers'));
    const before = await svc.briefCheck({ projectId: 'answers' });
    expect(before).toMatchObject({ projectId: 'answers', version: 1, complete: false, strict: false });
    expect(before.questions[0]).toMatchObject({ id: 'platform', rank: 1, default: 'youtube' });
    const after = await svc.briefCheck({ projectId: 'answers' }, { answers: { size: '1080x1350', captions: 'burned', voice: 'none' }, expectedVersion: 1 });
    expect(after).toMatchObject({ version: 2 });
    expect(after.questions.map((q) => q.id)).not.toContain('voice');
    const p = await svc.getProject('answers');
    expect(p.manifest.output).toMatchObject({ width: 1080, height: 1350 });
    expect(p.manifest.captions.mode).toBe('burned');
    expect(p.manifest.brief?.answered).toEqual({ size: '1080x1350', captions: 'burned', voice: 'none' });
    await expect(svc.briefCheck({ projectId: 'answers' }, { answers: { voice: 'none' }, expectedVersion: 1 })).rejects.toMatchObject({ code: 'version_conflict' });
    await expect(svc.briefCheck({ projectId: 'answers' }, { answers: { nope: 'x' } })).rejects.toMatchObject({ code: 'invalid_manifest', details: { issues: [{ path: 'answers.nope' }] } });
    // A read-only key reads the questions but cannot record answers.
    const readOnly = { requestId: 'r', via: 'rest' as const, auth: { keyId: 'k', name: 'reader', scopes: ['read' as const] } };
    await expect(runWithRequest(readOnly, () => svc.briefCheck({ projectId: 'answers' }))).resolves.toMatchObject({ version: 2 });
    await expect(runWithRequest(readOnly, () => svc.briefCheck({ projectId: 'answers' }, { answers: { music: 'none' } }))).rejects.toMatchObject({ code: 'forbidden', status: 403 });
    expect((await svc.getProject('answers')).meta.version).toBe(2);
    await expect(svc.briefCheck({ projectId: 'missing' })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('BST-05 a draft not saved yet: checked and answered without storing anything', async () => {
    const r = await svc.briefCheck({ manifest: { brief: { platform: 'linkedin' } } }, { answers: { size: '1080x1080', length: '20' } });
    expect(r).toMatchObject({ recorded: ['size', 'length'], manifest: { brief: { platform: 'linkedin', targetSeconds: 20, answered: { size: '1080x1080', length: '20' } }, output: { width: 1080, height: 1080 } } });
    expect(r.questions.map((q) => q.id)).not.toContain('size');
    await expect(svc.briefCheck({ manifest: { brief: { audiance: 'typo' } } })).rejects.toMatchObject({ code: 'invalid_manifest' });
    await expect(svc.briefCheck({ manifest: 'x' })).rejects.toMatchObject({ code: 'bad_request' });
  });
});
