import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PluginRegistry, RenderWeldService, createMemoryRepositories } from '../src/index';
import { fakeEngine, tempDir } from './helpers';

/**
 * Style words no number backs (#311, D-158): warnings by default, errors with validation.styleWords "fail" or the
 * project's brief.strictStyle; a custom theme's motion tokens back the motion words; projects are stored either way.
 */
const { dir, cleanup } = tempDir('renderweld-style-words-');
let svc: RenderWeldService;
beforeAll(async () => {
  const registry = new PluginRegistry().registerEngine(fakeEngine('html'));
  svc = await RenderWeldService.create(registry, { repositories: createMemoryRepositories(), dataDir: join(dir, 'data'), configSources: { env: { RENDERWELD_LICENCE_MODE: 'off' } } });
});
afterAll(() => cleanup());

const manifest = (projectId: string, brief: Record<string, unknown>, theme: unknown = 'default') => ({
  schemaVersion: '0.2',
  projectId,
  title: 'Style words',
  brief,
  theme,
  output: { width: 320, height: 320, fps: 30, format: 'mp4' },
  scenes: [{ id: 's', engine: 'html', template: 'html-title', durationSeconds: 2, props: { headline: 'A warm, snappy title' } }],
});
const styleMessages = (list: Array<{ path: string; message: string }>) => list.filter((x) => x.path === 'brief.style').map((x) => x.message);

describe('style words (service)', () => {
  it('STY-01 warn by default: the project validates, each unbacked word is a warning with the field to set', async () => {
    const r = await svc.validateManifest(manifest('warn', { style: 'warm and snappy, cinematic' }));
    expect(r.ok).toBe(true);
    expect(styleMessages(r.warnings)).toEqual([
      expect.stringMatching(/^style word "warm" is not backed by a number: set brief\.colorTemperatureK/),
      expect.stringMatching(/^style word "snappy" .*motion\.ease/),
      expect.stringMatching(/^style word "cinematic" .*brief\.lensMm/),
    ]);
    expect(styleMessages(r.errors)).toEqual([]);
  });

  it('STY-02 validation.styleWords "fail" refuses them at once (runtime), stores the project anyway, and refuses its render', async () => {
    await svc.createProject(manifest('strict', { style: 'warm' }));
    await svc.updateConfig({ 'validation.styleWords': 'fail' });
    try {
      const r = await svc.validateProject('strict');
      expect(r.ok).toBe(false);
      expect(r.errors).toEqual([{ path: 'brief.style', message: expect.stringMatching(/"warm" .*colorTemperatureK.*\(strict style words: validation\.styleWords "fail"\)$/) }]);
      expect(styleMessages(r.warnings)).toEqual([]);
      // Stored projects stay editable: the fix goes through update_project, and a backed word passes.
      await expect(svc.renderProject('strict')).rejects.toMatchObject({ code: 'validation_failed', details: { errors: [{ path: 'brief.style' }] } });
      await svc.updateProject('strict', { brief: { colorTemperatureK: 3200 } });
      expect((await svc.validateProject('strict')).ok).toBe(true);
      // Copy is never checked, in strict mode either.
      expect((await svc.validateManifest(manifest('copy', { goal: 'warm, epic, fast' }))).ok).toBe(true);
    } finally {
      await svc.updateConfig({ 'validation.styleWords': null });
    }
    expect((await svc.validateManifest(manifest('strict2', { style: 'warm' }))).ok).toBe(true);
  });

  it('STY-03 brief.strictStyle turns strict mode on for one project', async () => {
    const r = await svc.validateManifest(manifest('own', { style: 'fast', strictStyle: true }));
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual([{ path: 'brief.style', message: expect.stringMatching(/"fast" .*brief\.pace\.bpm.*\(strict style words: brief\.strictStyle\)$/) }]);
  });

  it('STY-04 motion words are backed by the resolved theme\'s motion tokens: inline, built-in or custom', async () => {
    const strict = { style: 'snappy', strictStyle: true };
    expect((await svc.validateManifest(manifest('t1', strict, 'default'))).ok).toBe(false);
    expect((await svc.validateManifest(manifest('t2', strict, 'midnight'))).ok).toBe(true); // motionSpeed 0.9
    expect((await svc.validateManifest(manifest('t3', strict, { base: 'default', tokens: { motion: { ease: [0.16, 1, 0.3, 1] } } }))).ok).toBe(true);
    await svc.createTheme({ id: 'springy', name: 'Springy', tokens: { colors: { background: '#000000', surface: '#111111', text: '#ffffff', mutedText: '#cccccc', accent: '#ff0000', accent2: '#00ff00' }, fontFamily: 'Inter', motion: { spring: { dampingRatio: 0.6, frequency: 2 } } } });
    expect((await svc.validateManifest(manifest('t4', strict, 'springy'))).ok).toBe(true);
  });
});
