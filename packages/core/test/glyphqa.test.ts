import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hasLibass, libassMissingGlyphs, resolveTools } from '@renderweld/media-pipeline';
import { codePointLabel, glyphTextPath, glyphTracker, type RenderScene } from '@renderweld/project-schema';
import { PluginRegistry, RenderWeldService, captionMissingGlyphs, createMemoryRepositories, glyphQa, videoQaIssues, type EnginePlugin, type VideoQaManifest } from '../src/index';
import { fakeEngine, tempDir } from './helpers';

/**
 * Missing glyphs (#303, `text.missing_glyph`): what the DOM engines find while they render (tested with the real
 * engines in packages/engine-html/test/glyphs.test.ts and packages/engine-hyperframes/test/glyphs.test.ts), what libass
 * reports for burned captions, placed on the video's timeline and reported under render.qa.video.
 */
const { dir, cleanup } = tempDir('renderweld-glyphqa-');
afterAll(cleanup);
const sample = JSON.parse(readFileSync(new URL('../../../examples/sample-reel.json', import.meta.url), 'utf8'));
const tools = resolveTools();
const YOSHI = 0x20bb7; // 𠮷: CJK Extension B, in no font of the test machine; the Noto Sans JP subset fixture has it

describe('glyph findings', () => {
  it('GQA-01 an element is reported once with every character any sample found; its prop path is the prop that holds them', () => {
    expect(codePointLabel(YOSHI)).toBe('U+20BB7');
    expect(codePointLabel(0x41)).toBe('U+0041');
    const scene = { props: { kicker: 'Tokyo', items: [{ title: 'Open' }, { title: '𠮷野家 \u{20000}' }] } };
    expect(glyphTextPath(scene, [YOSHI, 0x20000])).toBe('props.items[1].title');
    expect(glyphTextPath(scene, [YOSHI, 0x2a6d6])).toBe('props.items[1].title'); // holds one of them
    expect(glyphTextPath(scene, [0x2a6d6])).toBeUndefined();
    expect(glyphTextPath({ html: '<p>𠮷</p>', props: { headline: '𠮷' } }, [YOSHI])).toBe('html');
    const t = glyphTracker({ frames: 30, step: 7 });
    t.add(0, []);
    t.add(7, [{ key: 1, element: 'h1', text: '𠮷野家', fonts: 'Inter', codePoints: [YOSHI] }]);
    t.add(14, [{ key: 1, element: 'h1', text: '𠮷野家', fonts: 'Inter', codePoints: [0x20000, YOSHI] }]);
    t.add(28, [{ key: 2, element: 'p', text: 'x', fonts: 'Inter', codePoints: [0x2a6d6] }]);
    expect(t.finish(scene)).toEqual([
      { element: 'h1', text: '𠮷野家', fonts: 'Inter', codePoints: [YOSHI, 0x20000].sort((a, b) => a - b), path: 'props.items[1].title', startFrame: 7, endFrame: 21 },
      { element: 'p', text: 'x', fonts: 'Inter', codePoints: [0x2a6d6], startFrame: 28, endFrame: 30 },
    ]);
  });

  it("GQA-02 libass's warnings name the characters no font has; the burned cues that hold them are found", () => {
    // As FFmpeg 6.1.1 with libass 0.17.1 prints them at -v warning (the info line "selecting one more font" is not one).
    const stderr = [
      '[Parsed_ass_0 @ 0x5629] fontselect: failed to find any fallback with glyph 0x20BB7 for font: (Inter, 700, 0)',
      '[Parsed_ass_0 @ 0x5629] Glyph 0x91CE not found, selecting one more font for (Inter, 700, 0)',
      '[Parsed_ass_0 @ 0x5629] fontselect: failed to find any fallback with glyph 0x20BB7 for font: (Inter, 700, 0)',
      '[Parsed_ass_0 @ 0x5629] Glyph 0x2A6D6 not found in font for (Noto Sans JP, 400, 0)',
      '[libx264 @ 0x56] some other warning',
    ].join('\n');
    const found = libassMissingGlyphs(stderr);
    expect(found).toEqual([
      { codePoint: YOSHI, font: 'Inter, 700, 0' },
      { codePoint: 0x2a6d6, font: 'Noto Sans JP, 400, 0' },
    ]);
    const cues = [
      { start: 0, end: 1, text: 'Hello' },
      { start: 1.5, end: 3, text: '𠮷野家 opens' },
    ];
    const lines = (c: { text: string }) => [c.text];
    expect(captionMissingGlyphs({ language: 'ja', primary: true, source: 'cues', cues }, lines, found, [0, 2])).toEqual([
      { language: 'ja', path: 'captions.cues.2', text: '𠮷野家 opens', codePoints: [YOSHI], font: 'Inter, 700, 0; Noto Sans JP, 400, 0', startSeconds: 1.5, endSeconds: 3 },
    ]);
    expect(captionMissingGlyphs({ language: 'ja', primary: false, source: 'cues', cues }, lines, found)[0]!.path).toBe('captions.tracks.ja.cues.1');
    expect(captionMissingGlyphs({ language: null, primary: true, source: 'voice', cues }, lines, found)[0]!.path).toBe('captions cue 2, built from voice');
    expect(captionMissingGlyphs({ language: null, primary: true, source: 'cues', cues }, lines, [])).toEqual([]);
  });

  it('GQA-03 findings go on the timeline and become text.missing_glyph issues, a warning or an error by render.qa.video', () => {
    const clip = (sceneId: string, startFrame: number, glyphs?: unknown[]) => ({ sceneId, startFrame, text: { samples: 4, step: 7, runs: [], ...(glyphs ? { glyphs } : {}) } as never });
    const g = { element: 'h1', text: '𠮷野家', fonts: 'Inter, sans-serif', codePoints: [YOSHI], path: 'props.headline', startFrame: 0, endFrame: 30 };
    const q = glyphQa([clip('a', 0, []), clip('b', 30, [g]), { sceneId: 'c', startFrame: 60 }], 30, { burned: true, missingGlyphs: [{ path: 'captions.cues.0', text: '𠮷', codePoints: [YOSHI], font: 'Inter, 700, 0', startSeconds: 0.5, endSeconds: 1.5 }] });
    expect(q).toMatchObject({ checkedScenes: ['a', 'b'], notCheckedScenes: ['c'], captionsChecked: true });
    expect(q.findings).toEqual([
      { sceneId: null, path: 'captions.cues.0', element: null, text: '𠮷', codePoints: ['U+20BB7'], fonts: 'Inter, 700, 0', startSeconds: 0.5, endSeconds: 1.5 },
      { sceneId: 'b', path: 'props.headline', element: 'h1', text: '𠮷野家', codePoints: ['U+20BB7'], fonts: 'Inter, sans-serif', startSeconds: 1, endSeconds: 2 },
    ]);
    const scenes = [
      { sceneId: 'a', start: 0, end: 1 },
      { sceneId: 'b', start: 1, end: 2 },
    ];
    const [cap, scene] = videoQaIssues({ freezes: [], blacks: [], glyphs: q.findings }, scenes, 'warning');
    expect(scene).toMatchObject({ rule: 'text.missing_glyph', severity: 'warning', scenes: ['b'], startSeconds: 1, endSeconds: 2 });
    expect(scene!.message).toContain('(U+20BB7 𠮷)');
    expect(scene!.message).toContain('scene "b", props.headline, element h1; fonts: Inter, sans-serif');
    expect(scene!.message).toContain("Add a font that has them to the project's assets");
    expect(cap).toMatchObject({ rule: 'text.missing_glyph', scenes: ['a', 'b'] }); // 0.5 s to 1.5 s
    expect(cap!.message).toContain('burned caption captions.cues.0');
    expect(cap!.message).toContain('captions.style.fontFamily');
    expect(videoQaIssues({ freezes: [], blacks: [], glyphs: q.findings }, scenes, 'error')[0]!.severity).toBe('error');
  });
});

describe('renders', () => {
  let svc: RenderWeldService;
  /** A fake DOM engine: when asked for the text check, scene "tofu" reports a headline with U+20BB7. */
  const sampling = (e: EnginePlugin): EnginePlugin => ({
    ...e,
    render: async (scene: RenderScene, ctx) => {
      const res = await e.render(scene, ctx);
      if (!ctx.textCheck) return res;
      const glyphs = scene.id === 'tofu' ? [{ element: 'h1', text: '𠮷野家', fonts: 'Inter, sans-serif', codePoints: [YOSHI], path: 'props.headline', startFrame: 0, endFrame: scene.durationFrames }] : [];
      return { ...res, text: { samples: 4, step: 7, runs: [], glyphs } };
    },
  });
  const scene = (id: string) => ({ id, engine: 'remotion', template: 'kinetic-title', durationFrames: 45, props: { headline: id === 'tofu' ? '𠮷野家' : id } });
  const render = async (projectId: string) => {
    const done = await svc.jobs.waitFor((await svc.startRender(projectId)).id, 120_000);
    return { done, manifest: done.status === 'succeeded' ? ((await svc.getRenderManifest(done.result!.renderId as string)) as { checks: Record<string, string>; videoQa?: VideoQaManifest; captions?: any }) : undefined };
  };

  beforeAll(async () => {
    const registry = new PluginRegistry().registerEngine(sampling(fakeEngine('remotion'))).registerEngine(fakeEngine('motion-canvas'));
    svc = await RenderWeldService.create(registry, { repositories: createMemoryRepositories(), dataDir: join(dir, 'data'), configSources: { env: { RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_RENDER_QA_SEEK_FRAMES: '0', RENDERWELD_RENDER_QA_FREEZE_SECONDS: '3600', RENDERWELD_RENDER_QA_LOW_MOTION_SECONDS: '0' } } });
    const project = (projectId: string, scenes: unknown[]) => ({ schemaVersion: '0.1', projectId, title: projectId, output: { width: 320, height: 568, fps: 30, format: 'mp4' }, audio: { musicTrack: null, voiceTrack: null }, assets: [], scenes });
    await svc.createProject(project('clean', [scene('hook'), scene('body')]));
    await svc.createProject(project('tofu', [scene('hook'), scene('tofu')]));
    for (const id of ['clean', 'tofu']) await svc.setTheme(id, { base: 'default', tokens: { colors: { background: '#f2f0ea' } } });
  }, 60_000);
  afterAll(async () => {
    await svc.jobs.shutdown(0);
    await svc.stop();
  });

  it('GQA-04 a scene with tofu is a warning by default, with its scene and prop path; render.qa.video fail fails the render on it', async () => {
    const clean = await render('clean');
    expect(clean.done.status, JSON.stringify(clean.done.error)).toBe('succeeded');
    expect(clean.manifest!.checks.glyphs).toBe('pass');
    expect(clean.manifest!.videoQa!.glyphs).toEqual({ checkedScenes: ['hook', 'body'], notCheckedScenes: [], captionsChecked: false, findings: [] });
    const tofu = await render('tofu');
    expect(tofu.manifest!.checks.glyphs).toBe('warn');
    expect(tofu.manifest!.videoQa!.glyphs!.findings).toEqual([{ sceneId: 'tofu', path: 'props.headline', element: 'h1', text: '𠮷野家', codePoints: ['U+20BB7'], fonts: 'Inter, sans-serif', startSeconds: 1.5, endSeconds: 3 }]);
    expect(tofu.manifest!.videoQa!.issues.find((i) => i.rule === 'text.missing_glyph')).toMatchObject({ severity: 'warning', scenes: ['tofu'] });
    await svc.updateConfig({ 'render.qa.video': 'fail' });
    const failed = await render('tofu');
    expect(failed.done.status).toBe('failed');
    expect(JSON.stringify(failed.done.error)).toContain('has characters no font can draw (U+20BB7');
    await svc.updateConfig({ 'render.qa.video': 'off' });
    expect((await render('tofu')).manifest!.checks.glyphs).toBe('skipped');
    await svc.updateConfig({ 'render.qa.video': null });
  }, 180_000);

  it.skipIf(!hasLibass(tools.ffmpeg))('GQA-05 burned captions: libass tofu is reported per cue; a caption font libass can draw the characters from reports nothing', async () => {
    const cues = [
      { start: 0.5, end: 2, text: 'Hello' },
      { start: 2.5, end: 4, text: '𠮷野家の字幕' },
    ];
    const withFont = async (projectId: string, file?: string) => {
      await svc.createProject({ ...sample, projectId, output: { ...sample.output, width: 360, height: 640 } });
      await svc.updateProject(projectId, { captions: { mode: 'burned', language: 'ja', cues } });
      if (file) {
        await svc.uploadAsset(readFileSync(new URL(`./fixtures/fonts/${file}`, import.meta.url)), { filename: file, projectId, assetId: 'jp', license: { name: 'OFL-1.1', redistributable: true } });
        await svc.updateProject(projectId, { theme: { base: 'default', tokens: { captionStyle: { fontFamily: '"Noto Sans JP", Inter' } } } });
      }
      const r = await render(projectId);
      expect(r.done.status, JSON.stringify(r.done.error)).toBe('succeeded');
      return r.manifest!;
    };
    const inter = await withFont('cap-inter');
    expect(inter.captions.missingGlyphs).toEqual([{ language: 'ja', path: 'captions.cues.1', text: '𠮷野家の字幕', codePoints: [YOSHI], font: expect.stringMatching(/^Inter, \d+, 0$/), startSeconds: 2.5, endSeconds: 4 }]);
    expect(inter.checks.glyphs).toBe('warn');
    expect(inter.videoQa!.glyphs).toMatchObject({ captionsChecked: true, findings: [{ sceneId: null, path: 'captions.cues.1', codePoints: ['U+20BB7'] }] });
    // libass 0.17.1 reads a font's first Microsoft Unicode character map, BMP-only in most fonts (this one too): it
    // finds no U+20BB7 in it and draws a box, although the browser draws the character from the same file.
    const bmp = await withFont('cap-jp', 'noto-sans-jp-subset.woff2');
    expect(bmp.captions.style).toMatchObject({ fontName: 'Noto Sans JP', fontSource: 'project' });
    expect(bmp.captions.missingGlyphs).toMatchObject([{ path: 'captions.cues.1', codePoints: [YOSHI], font: expect.stringMatching(/^Noto Sans JP, /) }]);
    const full = await withFont('cap-jp-ucs4', 'noto-sans-jp-subset-ucs4.woff2');
    expect(full.captions.style).toMatchObject({ fontName: 'Noto Sans JP', fontSource: 'project' });
    expect(full.captions.missingGlyphs).toEqual([]);
    expect(full.checks.glyphs).toBe('pass');
  }, 180_000);
});
