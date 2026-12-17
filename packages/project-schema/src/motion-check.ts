import { fpsValue, framesToSeconds } from './common';
import { clearOfLowerThird, frameLayout, layoutPanes, lowerThirdBox, type Rect } from './layout';
import { layoutSceneProps, toLayoutSpec } from './layouts';
import { motionAt, motionRect, resolveMotion, type FitMode, type MotionInput, type ResolvedMotion } from './media';
import { sceneFrames, type Project } from './project';
import type { ValidationWarning } from './index';

/**
 * Checks of the pan and zoom moves (#436) before a render (validate_project warnings, each with the path of the
 * move): the picture's edge coming into view, and moves faster than the craft limits of the camera-language skill.
 * Pixel sizes are known only where the files are (`validate_project` on a stored project, `sizeOf`); without them
 * the checks that need them are left out, and the edge check assumes the worst case (it is exact for `cover`).
 */

/** Every message starts with this, so a check with pixel sizes can replace the one without. */
export const MOTION_WARNING_PREFIX = 'pan and zoom: ';

/** The craft limits (skill camera-language): rule 8, at most 20 % scale change per 5 s; rule 6, at least 7 s to cross the frame. */
export const MOTION_LIMITS = { scaleChange: 0.2, perSeconds: 5, crossSeconds: 7 } as const;

/** Most points a move is sampled at for the checks (one per frame below this). */
const MAX_SAMPLES = 600;

interface MotionItem {
  /** Path of the item's `motion`. */
  path: (string | number)[];
  asset: string;
  fit: FitMode;
  focus?: { x: number; y: number } | undefined;
  motion: MotionInput;
  /** The box the picture fills, when it is known here (the frame, a layout pane, a device screen's shape). */
  box?: (width: number, height: number, platform?: string) => Rect | undefined;
}

/** A device screen's width / height (components.ts device-frame shapes), centred in the frame for its aspect only. */
const SCREEN_ASPECT: Record<string, number> = { phone: 9 / 19.5, tablet: 3 / 4, laptop: 16 / 10, browser: 16 / 10 };

function itemsOf(props: unknown): MotionItem[] {
  const out: MotionItem[] = [];
  const p = (props ?? {}) as Record<string, unknown>;
  const visit = (v: unknown, path: (string | number)[], box?: MotionItem['box']) => {
    const o = v as { asset?: unknown; motion?: unknown; fit?: unknown; focus?: { x: number; y: number } } | undefined;
    if (!o || typeof o !== 'object' || typeof o.asset !== 'string' || o.motion === undefined) return;
    out.push({ path: [...path, 'motion'], asset: o.asset, fit: (o.fit as FitMode | undefined) ?? 'cover', focus: o.focus, motion: o.motion as MotionInput, ...(box ? { box } : {}) });
  };
  visit(p.media, ['media'], (w, h) => ({ x: 0, y: 0, width: w, height: h }));
  for (const side of ['before', 'after'] as const) visit((p[side] as { media?: unknown } | undefined)?.media, [side, 'media']);
  if (p.screen && typeof p.device === 'string') {
    const a = SCREEN_ASPECT[p.device];
    const turned = a !== undefined && p.landscape === true && a < 1 ? 1 / a : a;
    visit(p.screen, ['screen'], turned === undefined ? undefined : () => ({ x: 0, y: 0, width: 1000 * turned, height: 1000 }));
  }
  if (Array.isArray(p.panes) && p.layout) {
    const parsed = layoutSceneProps.safeParse(props);
    p.panes.forEach((pane: { media?: unknown }, i: number) =>
      visit(pane?.media, ['panes', i, 'media'], (w, h, platform) => {
        if (!parsed.success) return undefined;
        const l = frameLayout(w, h, platform);
        const panes = layoutPanes(l, toLayoutSpec(parsed.data.layout), parsed.data.panes.length);
        const lt = parsed.data.lowerThird;
        return (lt ? clearOfLowerThird(panes, lowerThirdBox(l, lt.align)) : panes).panes.find((x) => x.index === i);
      })
    );
  }
  return out;
}

/** Sample times of a move inside the scene (up to its last frame): every frame, or MAX_SAMPLES evenly spaced. */
function samples(m: ResolvedMotion, fps: number, last: number): number[] {
  const a = Math.max(0, Math.min(m.startSeconds, last));
  const span = Math.max(0, Math.min(m.endSeconds, last) - a);
  const n = Math.max(1, Math.min(MAX_SAMPLES, Math.ceil(span * fps)));
  return Array.from({ length: n + 1 }, (_, k) => a + (span * k) / n);
}

const pct = (v: number) => `${Math.round(v * 1000) / 10} %`;
const covers = (r: Rect, b: Rect) => r.x <= b.x + 0.5 && r.y <= b.y + 0.5 && r.x + r.width >= b.x + b.width - 0.5 && r.y + r.height >= b.y + b.height - 0.5;

/**
 * The warnings of every pan and zoom in the project, for the main output and each variant. `sizeOf` gives an
 * asset's pixel size where it is known.
 */
export function motionWarnings(p: Project, sizeOf: (asset: string) => { width: number; height: number } | undefined = () => undefined): ValidationWarning[] {
  const warnings: ValidationWarning[] = [];
  const seen = new Set<string>();
  const add = (path: string, message: string) => {
    if (seen.has(path + message)) return;
    seen.add(path + message);
    warnings.push({ path, message: MOTION_WARNING_PREFIX + message });
  };
  const fps = fpsValue(p.output.fps);
  const outputs = [
    { label: '', width: p.output.width, height: p.output.height, platform: p.brief?.platform },
    ...(p.variants ?? []).map((v) => ({ label: ` (variant "${v.id}")`, width: v.width, height: v.height, platform: v.platform ?? p.brief?.platform })),
  ];
  p.scenes.forEach((s, i) => {
    if (!s.template) return;
    const seconds = framesToSeconds(sceneFrames(s, p.output.fps), p.output.fps);
    const last = seconds - 1 / fps;
    for (const item of itemsOf(s.props)) {
      const path = ['scenes', i, 'props', ...item.path].join('.');
      // Template defaults do not change what is checked (the device frame's preset ends a little before the exit).
      const m = resolveMotion(item.motion, { focus: item.focus, defaultEnd: last });
      if (!m) continue;
      if (m.startSeconds > last) add(path, `starts at ${m.startSeconds} s, after the scene's last frame (${last.toFixed(2)} s): the picture holds \`from\` throughout`);
      const span = m.endSeconds - m.startSeconds;
      const s0 = Math.min(m.from.scale, m.to.scale);
      const s1 = Math.max(m.from.scale, m.to.scale);
      if (span > 0 && s1 / s0 - 1 > (MOTION_LIMITS.scaleChange * span) / MOTION_LIMITS.perSeconds + 1e-9) {
        add(path, `the scale changes ${pct(s1 / s0 - 1)} in ${span.toFixed(2)} s; keep it to ${pct(MOTION_LIMITS.scaleChange)} or less per ${MOTION_LIMITS.perSeconds} s (skill camera-language, rule 8): a longer move or a smaller change`);
      }
      const times = samples(m, fps, last);
      const size = sizeOf(item.asset);
      for (const o of outputs) {
        const box = item.box?.(o.width, o.height, o.platform);
        // The edge: cover shows it at any scale under 1 whatever the picture's shape; contain and blur-fill only
        // when the picture filled the box at the fit (same shape), which needs its size.
        const filledAtFit = item.fit === 'cover' || (size && box ? covers(motionRect(box, size.width, size.height, 'contain', { focusX: 50, focusY: 50, scale: 1 }), box) : false);
        if (filledAtFit) {
          const t = times.find((t) => {
            const f = motionAt(m, t);
            return item.fit === 'cover' || !size || !box ? f.scale < 1 - 1e-9 : !covers(motionRect(box, size.width, size.height, item.fit, f), box);
          });
          if (t !== undefined) add(path, `the picture's edge comes into view at ${t.toFixed(2)} s (scale ${motionAt(m, t).scale.toFixed(3)})${o.label}: with fit "${item.fit}" keep the scale at 1 or more`);
        }
        // Pan speed at the box's centre: how long the picture there takes to cross the box at the move's fastest point.
        if (size && box && times.length > 1) {
          let cross = Infinity;
          for (let k = 1; k < times.length; k++) {
            const a = motionRect(box, size.width, size.height, item.fit, motionAt(m, times[k - 1]!));
            const b = motionRect(box, size.width, size.height, item.fit, motionAt(m, times[k]!));
            const u = (box.x + box.width / 2 - a.x) / a.width;
            const v = (box.y + box.height / 2 - a.y) / a.height;
            const dt = times[k]! - times[k - 1]!;
            const vx = Math.abs(b.x + u * b.width - (a.x + u * a.width)) / dt;
            const vy = Math.abs(b.y + v * b.height - (a.y + v * a.height)) / dt;
            cross = Math.min(cross, vx > 0 ? box.width / vx : Infinity, vy > 0 ? box.height / vy : Infinity);
          }
          if (cross < MOTION_LIMITS.crossSeconds) {
            add(path, `at its fastest the picture would cross the frame in ${cross.toFixed(1)} s${o.label}; keep it to ${MOTION_LIMITS.crossSeconds} s or more (skill camera-language, rule 6): a longer move, a smaller focus range, or a smaller scale`);
          }
        }
      }
    }
  });
  return warnings;
}
