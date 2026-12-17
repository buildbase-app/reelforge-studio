import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  MOTION_PRESET_SCALE,
  MOTION_WARNING_PREFIX,
  deviceFrameProps,
  fitMedia,
  layoutSceneProps,
  mediaRef,
  motionAt,
  motionCss,
  motionPreset,
  motionRect,
  motionStyle,
  motionWarnings,
  parseProject,
  resolveMotion,
  type ResolvedMotion,
} from '../src/index';

/** #436: pan and zoom over media, one closed-form function for every engine. */

const move = (o: Partial<ResolvedMotion> = {}): ResolvedMotion => ({
  from: { focusX: 0, focusY: 50, scale: 1 },
  to: { focusX: 100, focusY: 50, scale: 1.2 },
  easing: 'linear',
  startSeconds: 1,
  endSeconds: 3,
  ...o,
});

describe('MOTION-FN the move at time t', () => {
  it('holds `from` before the start and `to` after the end; linear in between; eased curves end exactly', () => {
    const m = move();
    expect(motionAt(m, 0)).toEqual(m.from);
    expect(motionAt(m, 1)).toEqual(m.from);
    expect(motionAt(m, 3)).toEqual(m.to);
    expect(motionAt(m, 99)).toEqual(m.to);
    const mid = motionAt(m, 2);
    expect(mid.focusX).toBeCloseTo(50, 9);
    expect(mid.scale).toBeCloseTo(1.1, 9);
    const eased = { ...m, easing: 'ease-in-out' as const };
    // Symmetric curve: half way at the middle, slower than linear near the ends.
    expect(motionAt(eased, 2).focusX).toBeCloseTo(50, 4);
    expect(motionAt(eased, 1.2).focusX).toBeLessThan(motionAt(m, 1.2).focusX);
    expect(motionAt(eased, 3)).toEqual(m.to);
    // Zero span: a cut at the start time.
    expect(motionAt({ ...m, endSeconds: 1 }, 0.99)).toEqual(m.from);
    expect(motionAt({ ...m, endSeconds: 1 }, 1)).toEqual(m.to);
  });

  it('is a pure function of the time: any order of frames, as in fan-out chunks, gives the same states', () => {
    const m = move({ easing: [0.3, -0.4, 0.6, 1.4] });
    const forward = Array.from({ length: 90 }, (_, k) => motionAt(m, k / 30));
    const shuffled = [...forward.keys()].reverse().map((k) => [k, motionAt(m, k / 30)] as const);
    for (const [k, f] of shuffled) expect(f).toEqual(forward[k]);
  });

  it('presets are values: zooms about the focus, pans edge to edge at 1.15', () => {
    expect(MOTION_PRESET_SCALE).toBe(1.15);
    expect(motionPreset('zoom-in', { x: 75, y: 45 })).toEqual({ from: { focusX: 75, focusY: 45, scale: 1 }, to: { focusX: 75, focusY: 45, scale: 1.15 } });
    expect(motionPreset('zoom-out')).toEqual({ from: { focusX: 50, focusY: 50, scale: 1.15 }, to: { focusX: 50, focusY: 50, scale: 1 } });
    expect(motionPreset('pan-left', { x: 10, y: 30 })).toEqual({ from: { focusX: 100, focusY: 30, scale: 1.15 }, to: { focusX: 0, focusY: 30, scale: 1.15 } });
    expect(motionPreset('pan-right')).toEqual({ from: { focusX: 0, focusY: 50, scale: 1.15 }, to: { focusX: 100, focusY: 50, scale: 1.15 } });
    expect(motionPreset('pan-up')).toEqual({ from: { focusX: 50, focusY: 100, scale: 1.15 }, to: { focusX: 50, focusY: 0, scale: 1.15 } });
    expect(motionPreset('pan-down')).toEqual({ from: { focusX: 50, focusY: 0, scale: 1.15 }, to: { focusX: 50, focusY: 100, scale: 1.15 } });
  });

  it('resolves defaults: easing, theme easing, times; none is no move', () => {
    expect(resolveMotion(undefined, { defaultEnd: 4 })).toBeUndefined();
    expect(resolveMotion('none', { defaultEnd: 4 })).toBeUndefined();
    expect(resolveMotion('zoom-in', { defaultEnd: 4.9 })).toMatchObject({ easing: 'ease-in-out', startSeconds: 0, endSeconds: 4.9 });
    expect(resolveMotion('zoom-in', { defaultEnd: 4.9, defaultEasing: 'linear' })?.easing).toBe('linear');
    const full = { from: { focusX: 0, focusY: 0, scale: 1 }, to: { focusX: 0, focusY: 0, scale: 1.1 } };
    expect(resolveMotion({ ...full, easing: 'theme' }, { defaultEnd: 4, themeEase: 'out-expo' })?.easing).toBe('out-expo');
    expect(resolveMotion({ ...full, easing: 'theme' }, { defaultEnd: 4 })?.easing).toBe('ease-in-out');
    expect(resolveMotion({ ...full, startSeconds: 1 }, { defaultEnd: 4 })).toMatchObject({ startSeconds: 1, endSeconds: 4 });
    // A start after the default end holds `from`, then cuts: never a negative span.
    expect(resolveMotion({ ...full, startSeconds: 6 }, { defaultEnd: 4 })).toMatchObject({ startSeconds: 6, endSeconds: 6 });
  });
});

describe('MOTION-RECT where the picture lands', () => {
  const box = { x: 10, y: 20, width: 360, height: 640 };
  it('at scale 1 it is the fit at that focus; the focus point stays on the same box point at any scale', () => {
    for (const fit of ['cover', 'contain'] as const) {
      expect(motionRect(box, 1600, 1000, fit, { focusX: 30, focusY: 70, scale: 1 })).toEqual(fitMedia(box, 1600, 1000, fit, { x: 30, y: 70 }).fg);
    }
    const f = { focusX: 30, focusY: 70, scale: 1.6 };
    const r = motionRect(box, 1600, 1000, 'cover', f);
    expect(r.x + 0.3 * r.width).toBeCloseTo(box.x + 0.3 * box.width, 9);
    expect(r.y + 0.7 * r.height).toBeCloseTo(box.y + 0.7 * box.height, 9);
    expect(r.width / fitMedia(box, 1600, 1000, 'cover', { x: 30, y: 70 }).fg.width).toBeCloseTo(1.6, 9);
  });

  it('cover at scale 1 or more always fills the box, at any focus and picture shape; under 1 it never does', () => {
    for (const [w, h] of [[1600, 1000], [1000, 1600], [500, 500], [4000, 300]] as const) {
      for (const fx of [0, 13, 50, 100]) {
        for (const fy of [0, 77, 100]) {
          const r = motionRect(box, w, h, 'cover', { focusX: fx, focusY: fy, scale: 1.07 });
          expect(r.x).toBeLessThanOrEqual(box.x + 1e-9);
          expect(r.y).toBeLessThanOrEqual(box.y + 1e-9);
          expect(r.x + r.width).toBeGreaterThanOrEqual(box.x + box.width - 1e-9);
          expect(r.y + r.height).toBeGreaterThanOrEqual(box.y + box.height - 1e-9);
          const small = motionRect(box, w, h, 'cover', { focusX: fx, focusY: fy, scale: 0.98 });
          expect(small.width < box.width - 1e-9 || small.height < box.height - 1e-9).toBe(true);
        }
      }
    }
  });

  it('the CSS form is object-position and a scale about the same point (what DOM engines draw)', () => {
    expect(motionStyle({ focusX: 25, focusY: 60.123456789, scale: 1.15 })).toBe('object-position:25% 60.123457%;transform-origin:25% 60.123457%;transform:scale(1.15)');
  });
});

describe('MOTION-CSS the move as a CSS animation sampled at every frame', () => {
  it('one keyframe per frame of the move, each the state of motionAt at that frame', () => {
    const m = move({ easing: 'ease-in-out' });
    const { keyframes, animation } = motionCss('rf-move-t', m, 30);
    expect(animation).toBe('rf-move-t 2s linear 1s both');
    const frames = [...keyframes.matchAll(/([\d.]+)%\{([^}]*)\}/g)];
    expect(frames).toHaveLength(61);
    for (const k of [0, 7, 30, 59, 60]) {
      expect(Number(frames[k]![1])).toBeCloseTo((k / 60) * 100, 4);
      expect(frames[k]![2]).toBe(motionStyle(motionAt(m, 1 + k / 30)));
    }
  });

  it('a span that is not a whole number of frames ends on `to`; a long move is capped at 1800 keyframes', () => {
    const m = move({ endSeconds: 1.51 });
    const frames = [...motionCss('a', m, 30).keyframes.matchAll(/([\d.]+)%\{([^}]*)\}/g)];
    expect(frames.at(-1)![1]).toBe('100.00000');
    expect(frames.at(-1)![2]).toBe(motionStyle(m.to));
    expect([...motionCss('b', move({ endSeconds: 121 }), 60).keyframes.matchAll(/%\{/g)].length).toBeLessThanOrEqual(1802);
  });
});

describe('MOTION-SCHEMA strict props', () => {
  const full = { from: { focusX: 0, focusY: 50, scale: 1 }, to: { focusX: 100, focusY: 50, scale: 1.1 } };
  it('media, layout panes and the device screen take a preset or the full form', () => {
    expect(mediaRef.parse({ asset: 'a', motion: 'zoom-in' }).motion).toBe('zoom-in');
    expect(mediaRef.parse({ asset: 'a', motion: full }).motion).toEqual({ ...full, easing: 'ease-in-out' });
    expect(mediaRef.parse({ asset: 'a', motion: { ...full, easing: [0.4, 0, 0.2, 1], startSeconds: 0.5, endSeconds: 2 } }).motion).toMatchObject({ startSeconds: 0.5 });
    const pane = layoutSceneProps.parse({ layout: { type: 'full' }, panes: [{ media: { asset: 'a', motion: 'pan-left' } }] });
    expect(pane.panes[0]!.media!.motion).toBe('pan-left');
    expect(deviceFrameProps.parse({ device: 'phone', screen: { asset: 'a' } }).screen.motion).toBe('none');
    expect(deviceFrameProps.parse({ device: 'phone', screen: { asset: 'a', motion: { ...full, easing: 'theme' } } }).screen.motion).toMatchObject({ easing: 'theme' });
  });

  it('refuses scale out of bounds, focus out of 0-100, unknown keys and preset names, an end before the start', () => {
    const bad = (motion: unknown) => mediaRef.safeParse({ asset: 'a', motion }).success;
    expect(bad({ ...full, to: { ...full.to, scale: 4.5 } })).toBe(false);
    expect(bad({ ...full, to: { ...full.to, scale: 0.4 } })).toBe(false);
    expect(bad({ ...full, to: { ...full.to, focusX: 101 } })).toBe(false);
    expect(bad({ ...full, to: { ...full.to, x: 1 } })).toBe(false);
    expect(bad({ ...full, speed: 2 })).toBe(false);
    expect(bad('zoom')).toBe(false);
    expect(bad({ ...full, easing: 'bouncy' })).toBe(false);
    const r = mediaRef.safeParse({ asset: 'a', motion: { ...full, startSeconds: 2, endSeconds: 2 } });
    expect(r.success).toBe(false);
    expect(r.error!.issues.some((i) => i.message === 'endSeconds must be after startSeconds')).toBe(true);
  });
});

describe('MOTION-CHECK validation warnings with paths', () => {
  const parsed = parseProject(JSON.parse(readFileSync(new URL('../../../examples/sample-reel.json', import.meta.url), 'utf8')));
  if (!parsed.ok) throw new Error('sample is invalid');
  const sample = parsed.project;
  const project = (media: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    ...sample,
    output: { ...sample.output, width: 1080, height: 1920, fps: 30 },
    assets: [{ id: 'photo', uri: 'project://photo.png', mediaType: 'image', license: { name: 'user-provided', redistributable: false } }],
    scenes: [{ id: 's', engine: 'html', template: 'html-title', durationSeconds: 5, props: { headline: 'Hi', media: { asset: 'photo', ...media } } }],
    ...extra,
  });
  const motionOf = (input: unknown, sizes: Record<string, { width: number; height: number }> = {}) => {
    const r = parseProject(input);
    if (!r.ok) throw new Error(JSON.stringify(r.issues));
    return motionWarnings(r.project, (a) => sizes[a]);
  };
  const path = 'scenes.0.props.media.motion';

  it('cover under scale 1 shows the edge at any picture shape (no pixel size needed); 1 or more does not', () => {
    const w = motionOf(project({ motion: { from: { focusX: 50, focusY: 50, scale: 1.1 }, to: { focusX: 50, focusY: 50, scale: 0.95 } } }));
    expect(w).toEqual([expect.objectContaining({ path, message: expect.stringMatching(/^pan and zoom: the picture's edge comes into view at [\d.]+ s \(scale 0\.99\d\)/) })]);
    expect(motionOf(project({ motion: 'zoom-out' }))).toEqual([]);
    expect(motionOf(project({ motion: 'pan-left' }))).toEqual([]);
    // The warning is in parseProject's warnings too (validate_project, create_project).
    const r = parseProject(project({ motion: { from: { focusX: 50, focusY: 50, scale: 0.9 }, to: { focusX: 50, focusY: 50, scale: 1 } } }));
    expect(r.ok && r.warnings.filter((x) => x.message.startsWith(MOTION_WARNING_PREFIX)).map((x) => x.path)).toEqual([path]);
  });

  it('contain: only with the pixel size, and only when the picture filled the frame at the fit (same shape)', () => {
    const shrink = { fit: 'contain', motion: { from: { focusX: 50, focusY: 50, scale: 1 }, to: { focusX: 50, focusY: 50, scale: 0.9 } } };
    expect(motionOf(project(shrink))).toEqual([]);
    expect(motionOf(project(shrink), { photo: { width: 1600, height: 1000 } })).toEqual([]);
    expect(motionOf(project(shrink), { photo: { width: 1080, height: 1920 } })).toEqual([expect.objectContaining({ path })]);
  });

  it('faster than the craft limits: 20 % scale per 5 s (always), crossing the frame in under 7 s (with the pixel size, per variant)', () => {
    const zoom = motionOf(project({ motion: { from: { focusX: 50, focusY: 50, scale: 1 }, to: { focusX: 50, focusY: 50, scale: 1.5 } } }));
    expect(zoom.map((w) => w.message)).toEqual([expect.stringMatching(/scale changes 50 % in 4\.97 s; keep it to 20 % or less per 5 s \(skill camera-language, rule 8\)/)]);
    // pan-left over a 16:10 picture: on a 9:16 frame it sweeps 3.2 frame widths in 5 s; on a 16:9 variant only the 15 % margin.
    const variants = { variants: [{ id: 'wide', width: 1920, height: 1080 }] };
    const pan = motionOf(project({ motion: 'pan-left' }, variants), { photo: { width: 1600, height: 1000 } });
    expect(pan).toEqual([expect.objectContaining({ path, message: expect.stringMatching(/^pan and zoom: at its fastest the picture would cross the frame in [\d.]+ s; keep it to 7 s or more/) })]);
    expect(motionOf(project({ motion: 'pan-left' }, variants))).toEqual([]);
  });

  it('layout panes are checked in their own box; a start after the last frame is reported', () => {
    const input = project({});
    (input.scenes as unknown[])[0] = {
      id: 'l',
      engine: 'html',
      template: 'html-layout',
      durationSeconds: 5,
      props: { layout: { type: 'split' }, panes: [{ media: { asset: 'photo' } }, { media: { asset: 'photo', motion: { from: { focusX: 0, focusY: 50, scale: 1 }, to: { focusX: 100, focusY: 50, scale: 0.9 }, startSeconds: 6 } } }] },
    };
    const w = motionOf(input).map((x) => [x.path, x.message.replace(MOTION_WARNING_PREFIX, '').split(' ').slice(0, 3).join(' ')]);
    expect(w).toEqual([
      ['scenes.0.props.panes.1.media.motion', 'starts at 6'],
    ]);
  });
});
