import { describe, expect, it } from 'vitest';
import {
  BUILTIN_THEMES,
  TEMPLATES,
  cubicBezier as layoutCubicBezier,
  domThemeCss,
  mergeTokens,
  themeTokens,
  themeTokensPatch,
} from '../src/index';
import {
  beatAt,
  beatFrame,
  cubicBezier,
  easeCss,
  easeFunction,
  easing,
  interpolate,
  motionCssVars,
  snapToBeat,
  spring,
  springAt,
  springParams,
  springCss,
  springPhysics,
  springRatio,
  springSettle,
  springVelocity,
  squashStretch,
  stagger,
  type SpringConfig,
} from '../src/motion';

const grid = (n: number, f: (t: number) => number) => Array.from({ length: n + 1 }, (_, i) => f(i / n));

/** The CSS `linear()` easing function (stops with one position each, as springCss writes them), as a function of progress. */
function linearCss(css: string): (u: number) => number {
  const stops = css.slice('linear('.length, -1).split(',').map((p, i, all) => {
    const [y, at] = p.split(' ');
    return [at ? Number.parseFloat(at) / 100 : i === 0 ? 0 : i === all.length - 1 ? 1 : Number.NaN, Number(y)] as const;
  });
  return (u) => {
    for (let i = 1; i < stops.length; i++) {
      const [u0, y0] = stops[i - 1]!;
      const [u1, y1] = stops[i]!;
      if (u <= u1) return y0 + ((y1 - y0) * (u - u0)) / (u1 - u0);
    }
    return stops.at(-1)![1];
  };
}

describe('motion primitives (#311)', () => {
  it('easings: end points and known values', () => {
    const curves = [easing.linear, easing.quad.in, easing.cubic.out, easing.quart.inOut, easing.quint.out, easing.sine.inOut, easing.expo.out, easing.expo.inOut, easing.circ.in, easing.circ.inOut, easing.back.in, easing.back.out];
    for (const e of curves) {
      expect(e(0)).toBeCloseTo(0, 12);
      expect(e(1)).toBeCloseTo(1, 12);
    }
    expect(easing.cubic.out(0.5)).toBe(0.875);
    expect(easing.quad.inOut(0.25)).toBe(0.125);
    expect(easing.cubic.inOut(0.75)).toBe(0.9375);
    expect(easing.sine.inOut(0.5)).toBeCloseTo(0.5, 12);
    expect(easing.expo.out(0.1)).toBeCloseTo(0.5, 12);
    expect(easing.circ.out(0.5)).toBeCloseTo(Math.sqrt(0.75), 12);
    // back overshoots by about 10 %.
    expect(Math.max(...grid(1000, easing.back.out))).toBeCloseTo(1.0998, 3);
    expect(Math.min(...grid(1000, easing.back.in))).toBeCloseTo(-0.0998, 3);
  });

  it('cubic-bezier is the CSS timing function, also from presets and tokens', () => {
    expect(cubicBezier(0.25, 0.1, 0.25, 1)(0.5)).toBeCloseTo(0.8024, 3);
    expect(easeFunction('ease-out')(0.5)).toBeCloseTo(0.6847, 3);
    expect(easeFunction([0, 0, 1, 1])(0.3)).toBeCloseTo(0.3, 6);
    expect(easeCss('out-expo')).toBe('cubic-bezier(0.16,1,0.3,1)');
    expect(easeCss([0.2, 0.8, 0.2, 1])).toBe('cubic-bezier(0.2,0.8,0.2,1)');
    // layout.ts uses the same function, so the layout templates keep their timing.
    expect(layoutCubicBezier).toBe(cubicBezier);
  });

  it('a critically damped spring follows 1 - e^(-wt)(1 + wt)', () => {
    const c: SpringConfig = { dampingRatio: 1, frequency: 1 / (2 * Math.PI) }; // w = 1 rad/s
    expect(springAt(0, c)).toBe(0);
    expect(springAt(-1, c)).toBe(0);
    expect(springAt(1, c)).toBeCloseTo(1 - 2 / Math.E, 12);
    expect(springAt(3, c)).toBeCloseTo(1 - 4 * Math.exp(-3), 12);
    // Next to zeta = 1 the under- and over-damped branches meet it.
    expect(springAt(1, { dampingRatio: 1 - 1e-6, frequency: c.frequency })).toBeCloseTo(1 - 2 / Math.E, 5);
    expect(springAt(1, { dampingRatio: 1 + 1e-6, frequency: c.frequency })).toBeCloseTo(1 - 2 / Math.E, 5);
  });

  it('an underdamped spring overshoots by e^(-pi zeta / sqrt(1 - zeta^2)) at t = pi / wd', () => {
    for (const zeta of [0.1, 0.3, 0.7]) {
      const c = { dampingRatio: zeta, frequency: 2 };
      const wd = 2 * Math.PI * 2 * Math.sqrt(1 - zeta * zeta);
      expect(springAt(Math.PI / wd, c) - 1).toBeCloseTo(Math.exp((-Math.PI * zeta) / Math.sqrt(1 - zeta * zeta)), 10);
      expect(springAt(Math.PI / wd, c)).toBeGreaterThan(springAt(Math.PI / wd - 0.01, c));
      expect(springAt(Math.PI / wd, c)).toBeGreaterThan(springAt(Math.PI / wd + 0.01, c));
    }
  });

  it('an overdamped spring never overshoots and is slower than a critical one', () => {
    const over = { dampingRatio: 2, frequency: 1 };
    const crit = { dampingRatio: 1, frequency: 1 };
    const xs = grid(400, (t) => springAt(t * 4, over));
    for (let i = 1; i < xs.length; i++) expect(xs[i]!).toBeGreaterThanOrEqual(xs[i - 1]!);
    expect(Math.max(...xs)).toBeLessThan(1);
    expect(springAt(0.5, over)).toBeLessThan(springAt(0.5, crit));
  });

  it('every regime solves m x" + c x\' + k (x - 1) = 0 with x(0) = 0 and x\'(0) = velocity', () => {
    const h = 1e-4;
    for (const cfg of [
      { stiffness: 100, damping: 10, mass: 1 },
      { stiffness: 170, damping: 26, mass: 1 },
      { stiffness: 50, damping: 40, mass: 2 },
      { stiffness: 200, damping: 5, mass: 0.5, velocity: 3 },
    ]) {
      const { stiffness: k, damping: c, mass: m } = cfg;
      for (const t of [0.05, 0.3, 1.1]) {
        const x = springAt(t, cfg);
        const v = (springAt(t + h, cfg) - springAt(t - h, cfg)) / (2 * h);
        const a = (springAt(t + h, cfg) - 2 * x + springAt(t - h, cfg)) / (h * h);
        expect(Math.abs(m * a + c * v + k * (x - 1))).toBeLessThan(1e-3 * k);
      }
      expect(springAt(h, cfg) / h).toBeCloseTo(cfg.velocity ?? 0, 1);
    }
  });

  it('the (stiffness, damping, mass) and (zeta, frequency) forms are the same spring', () => {
    const phys = { stiffness: 100, damping: 10, mass: 1 };
    const ratio = springRatio(phys);
    expect(ratio.dampingRatio).toBeCloseTo(0.5, 12);
    expect(ratio.frequency).toBeCloseTo(10 / (2 * Math.PI), 12);
    expect(springPhysics(ratio).stiffness).toBeCloseTo(100, 9);
    expect(springPhysics(ratio).damping).toBeCloseTo(10, 9);
    for (const t of [0.1, 0.4, 2]) expect(springAt(t, ratio)).toBeCloseTo(springAt(t, phys), 12);
    expect(springParams({ stiffness: 200, damping: 200 }).zeta).toBeCloseTo(200 / (2 * Math.sqrt(200)), 12);
    expect(() => springAt(1, { stiffness: 0, damping: 1 })).toThrow(RangeError);
  });

  it('spring by frame is springAt(frame / fps), from `from` to `to`, after `delay`', () => {
    const config = { dampingRatio: 0.6, frequency: 1.5 };
    expect(spring({ frame: 30, fps: 30, config })).toBe(springAt(1, config));
    expect(spring({ frame: 40, fps: 30, config, delay: 10, from: 100, to: 200 })).toBeCloseTo(100 + 100 * springAt(1, config), 9);
    expect(spring({ frame: 5, fps: 30, config, delay: 10, from: 100, to: 200 })).toBe(100);
  });

  it('interpolate clamps by default, extends or passes the input through when asked, and eases per segment', () => {
    expect(interpolate(5, [0, 10], [0, 100])).toBe(50);
    expect(interpolate(-5, [0, 10], [0, 100])).toBe(0);
    expect(interpolate(15, [0, 10], [0, 100])).toBe(100);
    expect(interpolate(15, [0, 10], [0, 100], { extrapolateRight: 'extend' })).toBe(150);
    expect(interpolate(-5, [0, 10], [0, 100], { extrapolateLeft: 'extend' })).toBe(-50);
    expect(interpolate(-5, [0, 10], [0, 100], { extrapolateLeft: 'identity' })).toBe(-5);
    expect(interpolate(15, [0, 10, 20], [0, 100, 0])).toBe(50);
    expect(interpolate(5, [0, 10, 20], [0, 100, 0], { easing: easing.quad.in })).toBe(25);
    expect(interpolate(15, [0, 10, 20], [0, 100, 0], { easing: easing.quad.in })).toBe(75);
    expect(() => interpolate(1, [0, 0], [0, 1])).toThrow(RangeError);
    expect(() => interpolate(1, [0, 1], [0])).toThrow(RangeError);
  });

  it('stagger delays items from the start, the end, the centre or an index, linearly or along a curve', () => {
    const delays = (from: Parameters<typeof stagger>[2]['from'], ease?: (t: number) => number) => [0, 1, 2, 3, 4].map((i) => stagger(i, 5, { each: 2, from, ...(ease ? { ease } : {}) }));
    expect(delays('start')).toEqual([0, 2, 4, 6, 8]);
    expect(delays('end')).toEqual([8, 6, 4, 2, 0]);
    expect(delays('center')).toEqual([4, 2, 0, 2, 4]);
    expect(delays(1)).toEqual([2, 0, 2, 4, 6]);
    expect(delays('start', easing.quad.in)).toEqual([0, 0.5, 2, 4.5, 8]);
    expect(stagger(0, 1, { each: 3, from: 'center' })).toBe(0);
  });

  it('beat grid: the frame of beat n is n x fps x 60 / BPM', () => {
    expect(beatFrame(1, { bpm: 120, fps: 30 })).toBe(15);
    expect(beatFrame(4, { bpm: 120, fps: 30 })).toBe(60);
    expect(beatFrame(1, { bpm: 128, fps: 30 })).toBe(14.0625);
    expect(beatFrame(10, { bpm: 100, fps: 30000 / 1001 })).toBeCloseTo(179.82018, 4);
    expect(beatFrame(2, { bpm: 120, fps: 24, offsetFrames: 6 })).toBe(30);
    expect(beatAt(22.5, { bpm: 120, fps: 30 })).toBe(1.5);
    expect(beatAt(30, { bpm: 120, fps: 24, offsetFrames: 6 })).toBe(2);
    expect(snapToBeat(20, { bpm: 120, fps: 30 })).toBe(15);
    expect(snapToBeat(23, { bpm: 120, fps: 30 })).toBe(30);
    expect(snapToBeat(100, { bpm: 128, fps: 30 })).toBe(98); // beat 7 = 98.4375
    expect(() => beatFrame(1, { bpm: 0, fps: 30 })).toThrow(RangeError);
  });
});

describe('springs for DOM engines and squash and stretch (#311, D-155)', () => {
  const springs: SpringConfig[] = [0.1, 0.25, 0.4, 0.5, 0.7, 0.9, 0.999, 1, 1.5, 4].flatMap((dampingRatio) => [0.1, 1.5, 10].map((frequency) => ({ dampingRatio, frequency })));

  it('springCss: a linear() easing within 0.001 of the exact spring, ending at exactly 1 once it has settled', () => {
    for (const c of [...springs, { stiffness: 170, damping: 26 }, { dampingRatio: 0.5, frequency: 2, velocity: 6 }]) {
      const { easing: css, duration } = springCss(c);
      expect(css, JSON.stringify(c)).toMatch(/^linear\(0,(-?[\d.]+ [\d.]+%,)+1\)$/);
      expect(Math.round(duration * 1000)).toBe(duration * 1000);
      // The animation ends when the spring has stayed within 0.0005 of 1 (the default epsilon).
      expect(duration).toBeGreaterThanOrEqual(springSettle(c));
      for (let t = duration; t < duration * 3; t += duration / 97) expect(Math.abs(springAt(t, c) - 1), JSON.stringify(c)).toBeLessThanOrEqual(5e-4);
      const curve = linearCss(css);
      let worst = 0;
      for (let i = 0; i <= 20000; i++) worst = Math.max(worst, Math.abs(curve(i / 20000) - springAt((i / 20000) * duration, c)));
      expect(worst, JSON.stringify(c)).toBeLessThanOrEqual(1e-3);
      expect(curve(0)).toBe(0);
      expect(curve(1)).toBe(1);
    }
    // A tighter tolerance takes more points; every theme spring stays short enough to inline (ζ 0.1: 185 points, 3 kB).
    const loose = springCss({ dampingRatio: 0.5, frequency: 2 });
    const tight = springCss({ dampingRatio: 0.5, frequency: 2 }, { tolerance: 1e-4 });
    expect(tight.easing.split(',').length).toBeGreaterThan(loose.easing.split(',').length * 2);
    for (const c of springs) expect(springCss(c).easing.length).toBeLessThan(4000);
    // Overshoot of an underdamped spring is e^(-πζ/√(1-ζ²)), and the CSS curve shows it.
    const peak = Math.max(...grid(4000, linearCss(springCss({ dampingRatio: 0.5, frequency: 2 }).easing)));
    expect(peak - 1).toBeCloseTo(Math.exp((-Math.PI * 0.5) / Math.sqrt(0.75)), 2);
  });

  it('settle time falls as damping rises to about 0.8, then grows (overdamped springs creep)', () => {
    const at = (z: number) => springSettle({ dampingRatio: z, frequency: 1 });
    const bouncy = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8].map(at);
    const slow = [0.9, 1, 1.2, 1.5, 2, 3, 4].map(at);
    for (let i = 1; i < bouncy.length; i++) expect(bouncy[i]).toBeLessThan(bouncy[i - 1]!);
    for (let i = 1; i < slow.length; i++) expect(slow[i]).toBeGreaterThan(slow[i - 1]!);
    // Twice the frequency settles in half the time; a looser epsilon settles sooner.
    expect(springSettle({ dampingRatio: 0.5, frequency: 2 })).toBeCloseTo(at(0.5) / 2, 3);
    expect(springSettle({ dampingRatio: 0.5, frequency: 1 }, 0.01)).toBeLessThan(at(0.5));
    // Critically damped from rest: 1 - e^(-wt)(1 + wt) = 1 - epsilon.
    const t = springSettle({ dampingRatio: 1, frequency: 1 }, 1e-3);
    expect(Math.exp(-2 * Math.PI * t) * (1 + 2 * Math.PI * t)).toBeCloseTo(1e-3, 6);
  });

  it('springVelocity is the derivative of springAt', () => {
    for (const c of [...springs, { dampingRatio: 0.3, frequency: 1, velocity: -4 }, { dampingRatio: 1, frequency: 2, velocity: 3 }, { dampingRatio: 2, frequency: 1, velocity: 1 }] as SpringConfig[]) {
      expect(springVelocity(0, c)).toBe(0);
      const { omega } = springParams(c);
      for (const t of [0.01, 0.1, 0.4, 1.3].map((k) => k * (2 * Math.PI / omega))) {
        const h = 1e-6 / omega;
        expect(springVelocity(t, c), JSON.stringify(c)).toBeCloseTo((springAt(t + h, c) - springAt(t - h, c)) / (2 * h), 3);
      }
    }
  });

  it('squashStretch keeps the area, stretches along the motion by speed and clamps', () => {
    expect(squashStretch(0)).toEqual({ scaleX: 1, scaleY: 1 });
    for (const v of [0.5, 1, 2, -2, 10, 100]) {
      for (const o of [{}, { axis: 'x' as const }, { squash: true }, { gain: 0.3, max: 0.5 }]) {
        const s = squashStretch(v, o);
        expect(s.scaleX * s.scaleY).toBeCloseTo(1, 12);
      }
    }
    expect(squashStretch(2).scaleY).toBeCloseTo(1.2, 12); // gain 0.1 per size/s along y
    expect(squashStretch(-2)).toEqual(squashStretch(2));
    expect(squashStretch(2, { axis: 'x' }).scaleX).toBeCloseTo(1.2, 12);
    expect(squashStretch(2, { squash: true }).scaleY).toBeCloseTo(1 / 1.2, 12);
    expect(squashStretch(50).scaleY).toBeCloseTo(1.3, 12); // clamped at max 0.3
    expect(squashStretch(50, { max: 0.1 }).scaleY).toBeCloseTo(1.1, 12);
    expect(squashStretch(1).scaleY).toBeLessThan(squashStretch(2).scaleY);
  });
});

describe('theme motion tokens (#311)', () => {
  const base = BUILTIN_THEMES[0]!.tokens;

  it('are optional: built-in and older themes have none and their page CSS is unchanged', () => {
    for (const t of BUILTIN_THEMES) expect(t.tokens.motion).toBeUndefined();
    expect(themeTokens.parse({ colors: base.colors, fontFamily: base.fontFamily })).not.toHaveProperty('motion');
    expect(motionCssVars(undefined)).toBe('');
    expect(domThemeCss(base, { width: 1080, height: 1920 }, 3)).not.toContain('--rf-ease');
  });

  it('validate presets, cubic-bezier points and springs', () => {
    const ok = themeTokens.safeParse({ ...base, motion: { ease: 'out-expo', exitEase: [0.42, 0, 1, 1], spring: { dampingRatio: 0.7, frequency: 2 } } });
    expect(ok.success).toBe(true);
    for (const motion of [{ ease: 'bouncy' }, { ease: [1.2, 0, 1, 1] }, { ease: [0, 0, 1] }, { spring: { dampingRatio: 0, frequency: 2 } }, { spring: { stiffness: 100, damping: 10 } }, { speed: 2 }]) {
      expect(themeTokens.safeParse({ ...base, motion }).success, JSON.stringify(motion)).toBe(false);
      expect(themeTokensPatch.safeParse({ motion }).success, JSON.stringify(motion)).toBe(false);
    }
  });

  it('a patch merges field by field over the base theme', () => {
    const withEase = mergeTokens(base, { motion: { ease: 'out-quint' } });
    expect(withEase.motion).toEqual({ ease: 'out-quint' });
    const both = mergeTokens(withEase, { motion: { spring: { dampingRatio: 1, frequency: 1.5 } } });
    expect(both.motion).toEqual({ ease: 'out-quint', spring: { dampingRatio: 1, frequency: 1.5 } });
    expect(mergeTokens(base, { motionSpeed: 2 })).not.toHaveProperty('motion');
  });

  it('reach DOM scenes as --rf-ease and --rf-ease-exit', () => {
    const css = domThemeCss({ ...base, motion: { ease: 'out-expo', exitEase: [0.42, 0, 1, 1] } }, { width: 1080, height: 1920 }, 3);
    expect(css).toContain('--rf-ease:cubic-bezier(0.16,1,0.3,1);');
    expect(css).toContain('--rf-ease-exit:cubic-bezier(0.42,0,1,1);');
    expect(css).not.toContain('--rf-spring');
  });

  it('a spring reaches DOM scenes as --rf-spring (a linear() easing) and --rf-spring-duration (D-155)', () => {
    const spring = { dampingRatio: 0.5, frequency: 2 };
    const { easing: css, duration } = springCss(spring);
    expect(motionCssVars({ spring })).toBe(`--rf-spring:${css};--rf-spring-duration:${duration}s;`);
    expect(motionCssVars({ ease: 'out-expo', spring })).toBe(`--rf-ease:cubic-bezier(0.16,1,0.3,1);--rf-spring:${css};--rf-spring-duration:${duration}s;`);
    expect(domThemeCss({ ...base, motion: { spring } }, { width: 1080, height: 1920 }, 3)).toContain(`--rf-spring:${css};--rf-spring-duration:${duration}s;`);
  });

  it('the animating templates list the motion tokens they read', () => {
    expect(TEMPLATES['kinetic-title'].themeTokens).toEqual(expect.arrayContaining(['motion.ease', 'motion.exitEase', 'motion.spring']));
    expect(TEMPLATES['html-title'].themeTokens).toEqual(expect.arrayContaining(['motion.ease', 'motion.exitEase', 'motion.spring', 'motionSpeed']));
    expect(TEMPLATES['hyperframes-title'].themeTokens).toEqual(expect.arrayContaining(['motion.ease', 'motion.exitEase', 'motion.spring']));
    for (const id of ['html-layout', 'hyperframes-layout', 'remotion-layout', 'motion-canvas-layout'] as const) expect(TEMPLATES[id].themeTokens, id).toContain('motion.spring');
    expect(TEMPLATES['animated-explainer'].themeTokens).toEqual(expect.arrayContaining(['motion.ease']));
  });
});
