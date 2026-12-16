/**
 * Motion primitives (#311): springs, easings, interpolation, stagger and the
 * beat grid, shared by every engine and built-in template.
 *
 * Every function is closed form and a pure function of its inputs (no state,
 * no simulation steps, no clock), so frame N gives the same value whatever
 * order frames are rendered in, on one worker or split across chunks.
 *
 * Like layout.ts this module has no dependencies (no zod, no Node APIs): the
 * Remotion compositions and Motion Canvas scenes import it as
 * `@renderweld/project-schema/motion`, and the engines hash it into their
 * bundle cache key.
 */

export type Easing = (t: number) => number;
/** CSS `cubic-bezier(x1, y1, x2, y2)` control points. */
export type Bezier = readonly [number, number, number, number];

/** A CSS `cubic-bezier(x1, y1, x2, y2)` timing function (for engines that animate without CSS). */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): Easing {
  const a = (p1: number, p2: number) => 1 - 3 * p2 + 3 * p1;
  const b = (p1: number, p2: number) => 3 * p2 - 6 * p1;
  const c = (p1: number) => 3 * p1;
  const at = (t: number, p1: number, p2: number) => ((a(p1, p2) * t + b(p1, p2)) * t + c(p1)) * t;
  const slope = (t: number, p1: number, p2: number) => 3 * a(p1, p2) * t * t + 2 * b(p1, p2) * t + c(p1);
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    // Newton steps, then bisection if the slope is too flat.
    let t = x;
    for (let i = 0; i < 8; i++) {
      const d = at(t, x1, x2) - x;
      if (Math.abs(d) < 1e-7) return at(t, y1, y2);
      const s = slope(t, x1, x2);
      if (Math.abs(s) < 1e-6) break;
      t -= d / s;
    }
    let lo = 0;
    let hi = 1;
    t = x;
    for (let i = 0; i < 40; i++) {
      const v = at(t, x1, x2);
      if (Math.abs(v - x) < 1e-7) break;
      if (v < x) lo = t;
      else hi = t;
      t = (lo + hi) / 2;
    }
    return at(t, y1, y2);
  };
}

const pow = (n: number) => ({
  in: (t: number) => t ** n,
  out: (t: number) => 1 - (1 - t) ** n,
  inOut: (t: number) => (t < 0.5 ? 2 ** (n - 1) * t ** n : 1 - (-2 * t + 2) ** n / 2),
});
const BACK = 1.70158;

/**
 * The standard easing curves, closed form (t from 0 to 1). `back` overshoots
 * past the end (or below the start) by about 10 %; the rest stay inside 0..1.
 */
export const easing = {
  linear: (t: number) => t,
  quad: pow(2),
  cubic: pow(3),
  quart: pow(4),
  quint: pow(5),
  sine: { in: (t: number) => 1 - Math.cos((t * Math.PI) / 2), out: (t: number) => Math.sin((t * Math.PI) / 2), inOut: (t: number) => -(Math.cos(Math.PI * t) - 1) / 2 },
  expo: {
    in: (t: number) => (t <= 0 ? 0 : 2 ** (10 * t - 10)),
    out: (t: number) => (t >= 1 ? 1 : 1 - 2 ** (-10 * t)),
    inOut: (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? 2 ** (20 * t - 10) / 2 : (2 - 2 ** (-20 * t + 10)) / 2),
  },
  circ: { in: (t: number) => 1 - Math.sqrt(1 - t * t), out: (t: number) => Math.sqrt(1 - (t - 1) ** 2), inOut: (t: number) => (t < 0.5 ? (1 - Math.sqrt(1 - 4 * t * t)) / 2 : (Math.sqrt(1 - (-2 * t + 2) ** 2) + 1) / 2) },
  back: { in: (t: number) => (BACK + 1) * t ** 3 - BACK * t * t, out: (t: number) => 1 + (BACK + 1) * (t - 1) ** 3 + BACK * (t - 1) ** 2 },
  cubicBezier,
} as const;

/**
 * Named easings a theme can choose (`motion.ease`), as cubic-bezier control
 * points so the same curve works in CSS and in code: the CSS keywords, and
 * the usual cubic-bezier fits of the out-cubic, out-quint, out-expo and
 * in-out-cubic curves.
 */
export const EASE_PRESETS = {
  linear: [0, 0, 1, 1],
  ease: [0.25, 0.1, 0.25, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
  'in-cubic': [0.32, 0, 0.67, 0],
  'out-cubic': [0.33, 1, 0.68, 1],
  'out-quint': [0.22, 1, 0.36, 1],
  'out-expo': [0.16, 1, 0.3, 1],
  'in-out-cubic': [0.65, 0, 0.35, 1],
} as const satisfies Record<string, Bezier>;
export type EasePreset = keyof typeof EASE_PRESETS;
export const EASE_PRESET_NAMES = Object.keys(EASE_PRESETS) as [EasePreset, ...EasePreset[]];

/** A theme easing token: a preset name or cubic-bezier control points. */
export type EaseToken = EasePreset | Bezier;

export function easeBezier(token: EaseToken): Bezier {
  return typeof token === 'string' ? EASE_PRESETS[token] : token;
}
export function easeFunction(token: EaseToken): Easing {
  const [x1, y1, x2, y2] = easeBezier(token);
  return cubicBezier(x1, y1, x2, y2);
}
export function easeCss(token: EaseToken): string {
  return `cubic-bezier(${easeBezier(token).join(',')})`;
}

/** Spring by physical constants, as in Remotion and Framer Motion (mass defaults to 1). */
export interface SpringPhysics {
  stiffness: number;
  damping: number;
  mass?: number;
}
/** Spring by damping ratio ζ (1 critical, < 1 bouncy, > 1 slower without overshoot) and undamped natural frequency in Hz. */
export interface SpringRatio {
  dampingRatio: number;
  frequency: number;
}
export type SpringConfig = (SpringPhysics | SpringRatio) & { /** Start velocity in units of the full move per second (default 0). */ velocity?: number };

/** Natural angular frequency ω0 (rad/s) and damping ratio ζ of a spring. */
export function springParams(c: SpringConfig): { omega: number; zeta: number } {
  if ('dampingRatio' in c) {
    if (!(c.frequency > 0) || !(c.dampingRatio > 0)) throw new RangeError('spring frequency and dampingRatio must be > 0');
    return { omega: 2 * Math.PI * c.frequency, zeta: c.dampingRatio };
  }
  const m = c.mass ?? 1;
  if (!(c.stiffness > 0) || !(m > 0) || !(c.damping > 0)) throw new RangeError('spring stiffness, damping and mass must be > 0');
  return { omega: Math.sqrt(c.stiffness / m), zeta: c.damping / (2 * Math.sqrt(c.stiffness * m)) };
}

/** The (ζ, frequency) form of a spring given by stiffness, damping and mass, and back. */
export function springRatio(c: SpringPhysics): SpringRatio {
  const { omega, zeta } = springParams(c);
  return { dampingRatio: zeta, frequency: omega / (2 * Math.PI) };
}
export function springPhysics(c: SpringRatio, mass = 1): Required<SpringPhysics> {
  const omega = 2 * Math.PI * c.frequency;
  const stiffness = mass * omega * omega;
  return { stiffness, damping: 2 * c.dampingRatio * Math.sqrt(stiffness * mass), mass };
}

/**
 * Position of a spring released at rest at 0 (or with `velocity`) towards 1,
 * `seconds` after release; 0 before it. The exact solution of
 * m·x'' + c·x' + k·(x − 1) = 0 for under-, critically and over-damped springs.
 */
export function springAt(seconds: number, config: SpringConfig): number {
  if (seconds <= 0) return 0;
  const { omega: w, zeta: z } = springParams(config);
  const v = config.velocity ?? 0;
  const t = seconds;
  let y: number; // displacement from the target, y(0) = -1, y'(0) = v
  if (Math.abs(z - 1) < 1e-9) {
    y = Math.exp(-w * t) * (-1 + (v - w) * t);
  } else if (z < 1) {
    const wd = w * Math.sqrt(1 - z * z);
    y = Math.exp(-z * w * t) * (-Math.cos(wd * t) + ((v - z * w) / wd) * Math.sin(wd * t));
  } else {
    const s = w * Math.sqrt(z * z - 1);
    const r1 = -z * w + s;
    const r2 = -z * w - s;
    const c1 = (v + r2) / (r1 - r2);
    y = c1 * Math.exp(r1 * t) + (-1 - c1) * Math.exp(r2 * t);
  }
  return 1 + y;
}

/** A spring by frame: `from` until `frame` reaches `delay`, then towards `to`. */
export function spring(o: { frame: number; fps: number; config: SpringConfig; from?: number; to?: number; delay?: number }): number {
  const from = o.from ?? 0;
  const to = o.to ?? 1;
  return from + (to - from) * springAt((o.frame - (o.delay ?? 0)) / o.fps, o.config);
}

/** Velocity of `springAt` (full moves per second), `seconds` after release; 0 before it. */
export function springVelocity(seconds: number, config: SpringConfig): number {
  if (seconds <= 0) return 0;
  const { omega: w, zeta: z } = springParams(config);
  const v = config.velocity ?? 0;
  const t = seconds;
  if (Math.abs(z - 1) < 1e-9) return Math.exp(-w * t) * (v + (w * w - w * v) * t);
  if (z < 1) {
    const wd = w * Math.sqrt(1 - z * z);
    const b = (v - z * w) / wd;
    return Math.exp(-z * w * t) * ((z * w + b * wd) * Math.cos(wd * t) + (wd - z * w * b) * Math.sin(wd * t));
  }
  const s = w * Math.sqrt(z * z - 1);
  const r1 = -z * w + s;
  const r2 = -z * w - s;
  const c1 = (v + r2) / (r1 - r2);
  return c1 * r1 * Math.exp(r1 * t) + (-1 - c1) * r2 * Math.exp(r2 * t);
}

/**
 * Seconds after which the spring stays within `epsilon` of 1 for good (the
 * last time it is farther, found on the exact curve). An upper bound on its
 * envelope gives the search range; the curve is scanned back from there.
 */
export function springSettle(config: SpringConfig, epsilon = 5e-4): number {
  const { omega: w, zeta: z } = springParams(config);
  const v = config.velocity ?? 0;
  let k: number; // |x(s) - 1| <= k e^(-rate s) for every s
  let rate: number;
  if (Math.abs(z - 1) < 1e-9) {
    // (1 + a s) e^(-w s) <= (1 + 2a / (e w)) e^(-w s / 2)
    k = 1 + (2 * Math.abs(v - w)) / (Math.E * w);
    rate = w / 2;
  } else if (z < 1) {
    const wd = w * Math.sqrt(1 - z * z);
    k = Math.hypot(1, (v - z * w) / wd);
    rate = z * w;
  } else {
    const s = w * Math.sqrt(z * z - 1);
    const c1 = (v + (-z * w - s)) / (2 * s);
    k = Math.abs(c1) + Math.abs(1 + c1);
    rate = z * w - s;
  }
  const end = Math.max(0, Math.log(k / epsilon) / rate);
  const off = (t: number) => Math.abs(springAt(t, config) - 1) > epsilon;
  const n = 20000;
  for (let i = n; i > 0; i--) {
    const t = (end * i) / n;
    if (!off(t)) continue;
    let lo = t;
    let hi = (end * (i + 1)) / n;
    for (let j = 0; j < 40; j++) {
      const mid = (lo + hi) / 2;
      if (off(mid)) lo = mid;
      else hi = mid;
    }
    return hi;
  }
  return end / n;
}

/** Options of `springCss`. */
export interface SpringCssOptions {
  /** Largest distance of the CSS curve from the exact spring, in full moves (default 0.001). */
  tolerance?: number;
  /** The animation ends when the spring stays within this of 1 (default 0.0005, below `tolerance`). */
  epsilon?: number;
}

/**
 * A spring as a CSS easing for DOM engines, which have no spring timing
 * function: a `linear(...)` easing through points of the exact spring, and
 * the animation `duration` (seconds, whole milliseconds) after which the
 * spring stays within `epsilon` of 1. The curve ends at exactly 1. Between
 * its points it is never more than `tolerance` from `springAt` (points are
 * placed greedily, each segment checked at 32 points inside it with a 20 %
 * margin; the tests check the bound at 20,000 points).
 */
export function springCss(config: SpringConfig, o: SpringCssOptions = {}): { easing: string; duration: number } {
  const tol = o.tolerance ?? 1e-3;
  const duration = Math.ceil(springSettle(config, o.epsilon ?? tol / 2) * 1000) / 1000;
  const r5 = (n: number) => Math.round(n * 1e5) / 1e5;
  const at = (u: number) => (u >= 1 ? 1 : springAt(u * duration, config));
  const fits = (u0: number, y0: number, u1: number, y1: number) => {
    for (let i = 1; i < 32; i++) {
      const u = u0 + ((u1 - u0) * i) / 32;
      if (Math.abs(y0 + ((y1 - y0) * i) / 32 - at(u)) > tol * 0.8) return false;
    }
    return true;
  };
  const stops: string[] = ['0'];
  let u0 = 0;
  let y0 = 0;
  while (u0 < 1) {
    // The longest segment that fits: double, then bisect (positions on a 1e-6 grid, as written).
    const next = (h: number) => Math.min(1, Math.round((u0 + h) * 1e6) / 1e6);
    let good = next(1e-6);
    let h = 1e-3;
    while (next(h) > good && fits(u0, y0, next(h), r5(at(next(h))))) {
      good = next(h);
      h *= 2;
    }
    let bad = next(h);
    while (bad > good && bad - good > 1e-6) {
      const mid = Math.round(((good + bad) / 2) * 1e6) / 1e6;
      if (mid <= good || mid >= bad) break;
      if (fits(u0, y0, mid, r5(at(mid)))) good = mid;
      else bad = mid;
    }
    if (bad > good && fits(u0, y0, bad, r5(at(bad)))) good = bad;
    u0 = good;
    y0 = r5(at(good));
    stops.push(u0 >= 1 ? '1' : `${y0} ${Math.round(u0 * 1e8) / 1e6}%`);
  }
  return { easing: `linear(${stops.join(',')})`, duration };
}

/**
 * Squash and stretch: the scale of a shape moving at `velocity` (its own
 * sizes per second, along `axis`; the sign is ignored), stretched along the
 * motion and thinned across it so its area stays the same (scaleX × scaleY
 * = 1). The stretch is `gain` × speed, at most `max` (default 0.1 per size/s,
 * at most 0.3: a 30 % longer shape). `squash: true` flattens instead, for the
 * frames where it hits something. For playful and cartoon brands; not for
 * interface elements, text or logos.
 */
export function squashStretch(velocity: number, o: { gain?: number; max?: number; axis?: 'x' | 'y'; squash?: boolean } = {}): { scaleX: number; scaleY: number } {
  const amount = Math.min(o.max ?? 0.3, (o.gain ?? 0.1) * Math.abs(velocity));
  const along = o.squash ? 1 / (1 + amount) : 1 + amount;
  return (o.axis ?? 'y') === 'y' ? { scaleX: 1 / along, scaleY: along } : { scaleX: along, scaleY: 1 / along };
}

/** What `interpolate` does outside the input range: hold the end value (clamp), continue the line (extend), or return the input (identity). */
export type Extrapolate = 'clamp' | 'extend' | 'identity';
export interface InterpolateOptions {
  easing?: Easing;
  /** Default "clamp". */
  extrapolateLeft?: Extrapolate;
  /** Default "clamp". */
  extrapolateRight?: Extrapolate;
}

/**
 * Map `input` from `inputRange` (strictly increasing, 2 or more points) to
 * `outputRange`, segment by segment, with `easing` inside each segment.
 * Clamps at both ends unless told otherwise.
 */
export function interpolate(input: number, inputRange: readonly number[], outputRange: readonly number[], opts: InterpolateOptions = {}): number {
  const n = inputRange.length;
  if (n < 2 || n !== outputRange.length) throw new RangeError('interpolate needs input and output ranges of the same length, at least 2');
  for (let i = 1; i < n; i++) if (!(inputRange[i]! > inputRange[i - 1]!)) throw new RangeError('interpolate input range must be strictly increasing');
  let i = 1;
  while (i < n - 1 && input > inputRange[i]!) i++;
  const x0 = inputRange[i - 1]!;
  const x1 = inputRange[i]!;
  const y0 = outputRange[i - 1]!;
  const y1 = outputRange[i]!;
  const side = input < inputRange[0]! ? (opts.extrapolateLeft ?? 'clamp') : input > inputRange[n - 1]! ? (opts.extrapolateRight ?? 'clamp') : null;
  if (side === 'identity') return input;
  let t = (input - x0) / (x1 - x0);
  if (side === 'clamp') t = Math.min(1, Math.max(0, t));
  else if (!side && opts.easing) t = opts.easing(t);
  return y0 + (y1 - y0) * t;
}

/**
 * Delay of item `index` of `count` in a staggered sequence: `each` per step
 * away from `from` ("start", "end", "center" or an index). With `ease`, the
 * delays are spread along that curve over the same total time.
 */
export function stagger(index: number, count: number, o: { each: number; from?: 'start' | 'end' | 'center' | number; ease?: Easing }): number {
  const origin = o.from === 'end' ? count - 1 : o.from === 'center' ? (count - 1) / 2 : typeof o.from === 'number' ? o.from : 0;
  const max = Math.max(origin, count - 1 - origin);
  const d = Math.abs(index - origin);
  if (!o.ease || max === 0) return d * o.each;
  return o.ease(d / max) * max * o.each;
}

/** A tempo grid: beats per minute, frame rate, and the frame of beat 0 (default 0). */
export interface BeatGrid {
  bpm: number;
  fps: number;
  offsetFrames?: number;
}

/** Frame of beat `n`: offset + n × fps × 60 / BPM (fractional; round it for a cut). */
export function beatFrame(n: number, g: BeatGrid): number {
  if (!(g.bpm > 0) || !(g.fps > 0)) throw new RangeError('beat grid bpm and fps must be > 0');
  return (g.offsetFrames ?? 0) + (n * g.fps * 60) / g.bpm;
}

/** Beat position at `frame`: 2.5 is half way from beat 2 to beat 3. Floor it for the beat index; its fraction drives a pulse. */
export function beatAt(frame: number, g: BeatGrid): number {
  if (!(g.bpm > 0) || !(g.fps > 0)) throw new RangeError('beat grid bpm and fps must be > 0');
  return ((frame - (g.offsetFrames ?? 0)) * g.bpm) / (g.fps * 60);
}

/** The whole frame nearest to a beat that is nearest to `frame` (snap a cut to the music). */
export function snapToBeat(frame: number, g: BeatGrid): number {
  return Math.round(beatFrame(Math.round(beatAt(frame, g)), g));
}

/** Theme motion tokens (themes.ts `motion`): the easing of entrances and moves, of exits, and the spring. */
export interface MotionTokens {
  ease?: EaseToken;
  exitEase?: EaseToken;
  spring?: SpringRatio;
}

/**
 * CSS custom properties for the motion tokens that are set; empty when none
 * are: --rf-ease, --rf-ease-exit, and for a spring --rf-spring (springCss's
 * `linear()` easing) with --rf-spring-duration (its settle time).
 */
export function motionCssVars(m: MotionTokens | undefined): string {
  const spring = m?.spring ? springCss(m.spring) : null;
  return (
    (m?.ease ? `--rf-ease:${easeCss(m.ease)};` : '') +
    (m?.exitEase ? `--rf-ease-exit:${easeCss(m.exitEase)};` : '') +
    (spring ? `--rf-spring:${spring.easing};--rf-spring-duration:${spring.duration}s;` : '')
  );
}
