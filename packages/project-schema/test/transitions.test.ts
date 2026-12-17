import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { migrate, parseProject, projectJsonSchema, timeline, toRenderScene, totalFrames, transitionCapabilities, transitionColorHex, TRANSITION_TYPES } from '../src/index';

/** Scene transitions in the manifest (#119): optional, backward compatible, validated against the neighbours. */

const sampleV01 = JSON.parse(readFileSync(new URL('../../../examples/sample-reel.json', import.meta.url), 'utf8')) as Record<string, unknown>;

/** The sample: scene 0 is 90 frames, scene 1 is 120 frames, at 30 fps. */
function sample(): any {
  const r = migrate(sampleV01);
  if (!r.ok) throw new Error('sample must migrate');
  return structuredClone(r.manifest) as any;
}

function issuesOf(input: unknown) {
  const r = parseProject(input);
  if (r.ok) throw new Error('expected validation to fail');
  return r.issues;
}

describe('transitionIn (#119)', () => {
  it('holdEnd (#382): the last scene and a scene that a transition follows keep their content to the last frame; a scene cut to the next does not', () => {
    const m = sample();
    const r = parseProject(m);
    if (!r.ok) throw new Error('sample must parse');
    expect(timeline(r.project).map((s) => toRenderScene(s).holdEnd)).toEqual([undefined, true]);
    for (const [type, first] of [['cut', undefined], ['crossfade', true], ['fade', true]] as const) {
      m.scenes[1].transitionIn = { type };
      const t = parseProject(m);
      if (!t.ok) throw new Error(type);
      expect(timeline(t.project).map((s) => toRenderScene(s).holdEnd), type).toEqual([first, true]);
    }
  });

  it('a manifest without transitions, or with cuts, is unchanged: same timeline, no transition', () => {
    const m = sample();
    const before = parseProject(m);
    m.scenes[1].transitionIn = { type: 'cut' };
    const after = parseProject(m);
    expect(before.ok && after.ok).toBe(true);
    if (!before.ok || !after.ok) return;
    expect(timeline(after.project).map((s) => [s.startFrame, s.endFrame, s.transition])).toEqual(timeline(before.project).map((s) => [s.startFrame, s.endFrame, undefined]));
  });

  it('every type validates, fills its defaults, and keeps the timeline and total length', () => {
    for (const type of TRANSITION_TYPES.filter((t) => t !== 'cut')) {
      const m = sample();
      m.scenes[1].transitionIn = { type };
      const r = parseProject(m);
      expect(r.ok, type).toBe(true);
      if (!r.ok) continue;
      const tl = timeline(r.project);
      expect(tl[1]!.startFrame).toBe(90);
      expect(totalFrames(r.project)).toBe(210);
      // 0.4 s at 30 fps, ease-in-out, left, black.
      expect(tl[1]!.transition).toEqual({ type, frames: 12, easing: 'ease-in-out', direction: 'left', color: 'black' });
      expect(tl[0]!.transition).toBeUndefined();
    }
  });

  it('the default length is clamped to the shorter neighbour; an explicit one longer than a neighbour is an error', () => {
    const m = sample();
    m.output.fps = 60; // the default is 24 frames
    m.scenes[0].durationFrames = 20;
    m.scenes[0].template = undefined;
    m.scenes[0].engine = 'html';
    m.scenes[0].html = '<p>short</p>';
    m.scenes[0].props = {};
    m.scenes[1].transitionIn = { type: 'crossfade' };
    const r = parseProject(m);
    expect(r.ok).toBe(true);
    if (r.ok) expect(timeline(r.project)[1]!.transition!.frames).toBe(20);
    m.scenes[1].transitionIn = { type: 'crossfade', durationFrames: 21 };
    const issue = issuesOf(m).find((i) => i.path === 'scenes.1.transitionIn.durationFrames');
    expect(issue?.message).toMatch(/at most as long as the shorter of its two scenes \(20 frames/);
    m.scenes[1].transitionIn = { type: 'crossfade', durationFrames: 20 };
    expect(parseProject(m).ok).toBe(true);
  });

  it('rejects impossible combinations with a reason each', () => {
    const m = sample();
    m.scenes[0].transitionIn = { type: 'crossfade' };
    expect(issuesOf(m).some((i) => i.path === 'scenes.0.transitionIn.type' && i.message.includes('first scene'))).toBe(true);
    const cases: Array<[unknown, string, RegExp]> = [
      [{ type: 'crossfade', direction: 'left' }, 'direction', /has no direction/],
      [{ type: 'wipe', color: 'black' }, 'color', /has no color/],
      [{ type: 'cut', durationFrames: 10 }, 'durationFrames', /a cut has no durationFrames/],
      [{ type: 'push', direction: 'diagonal' }, 'direction', /left, right, up, down/],
      [{ type: 'fade', easing: 'bounce' }, 'easing', /linear, ease-in, ease-out, ease-in-out/],
      [{ type: 'fade', color: 'teal' }, 'color', /./],
      [{ type: 'fade', durationFrames: 0 }, 'durationFrames', /./],
      [{ type: 'fade', speed: 2 }, '', /speed/],
    ];
    for (const [t, field, msg] of cases) {
      const n = sample();
      n.scenes[1].transitionIn = t;
      const issues = issuesOf(n);
      const path = field ? `scenes.1.transitionIn.${field}` : 'scenes.1.transitionIn';
      expect(issues.some((i) => i.path === path && msg.test(i.message)), JSON.stringify([t, issues])).toBe(true);
    }
  });

  it('fade and slide are refused when an output keeps alpha; the others are allowed', () => {
    for (const [type, ok] of [['fade', false], ['slide', false], ['crossfade', true], ['wipe', true], ['push', true], ['zoom', true]] as const) {
      const m = sample();
      m.output = { ...m.output, format: 'mov', alpha: true };
      m.scenes = m.scenes.map((s: any) => ({ ...s, engine: 'html', template: undefined, html: '<p>x</p>', props: {} }));
      m.scenes[1].transitionIn = { type };
      const r = parseProject(m);
      expect(r.ok, `${type}: ${JSON.stringify(r.ok ? [] : r.issues)}`).toBe(ok);
      if (!r.ok) expect(r.issues.some((i) => i.path === 'scenes.1.transitionIn.type' && /transparent background/.test(i.message))).toBe(true);
    }
    // Through a variant too.
    const v = sample();
    v.variants = [{ id: 'cutout', width: 1080, height: 1080, format: 'webm', alpha: true }];
    v.scenes = v.scenes.map((s: any) => ({ ...s, engine: 'html', template: undefined, html: '<p>x</p>', props: {} }));
    v.scenes[1].transitionIn = { type: 'fade' };
    expect(issuesOf(v).some((i) => /transparent background/.test(i.message))).toBe(true);
  });

  it('colours, capabilities and the JSON Schema', () => {
    expect(transitionColorHex('black', '#123456')).toBe('#000000');
    expect(transitionColorHex('theme', '#123456')).toBe('#123456');
    expect(transitionColorHex('#ff8800', '#123456')).toBe('#ff8800');
    const caps = transitionCapabilities();
    expect(caps.types.map((t) => t.id)).toEqual([...TRANSITION_TYPES]);
    expect(caps.types.find((t) => t.id === 'push')!.directions).toEqual(['left', 'right', 'up', 'down']);
    expect(caps.types.find((t) => t.id === 'fade')!.alpha).toBe(false);
    expect(caps.easings).toEqual(['linear', 'ease-in', 'ease-out', 'ease-in-out']);
    const schema = JSON.stringify(projectJsonSchema());
    for (const t of TRANSITION_TYPES) expect(schema).toContain(`"${t}"`);
    expect(schema).toContain('ease-in-out');
  });
});
