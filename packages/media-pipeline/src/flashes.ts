/**
 * Photosensitive flash analysis (WCAG 2.2 SC 2.3.1, three flashes or below threshold; ITU-R BT.1702-3 and Ofcom
 * use the same numbers for SDR), modelled on EA IRIS (github.com/electronicarts/IRIS), on a coarse grid of each
 * frame. A frame is given as GRID x GRID cells of 8-bit sRGB (an area-averaged downscale), so each cell is 1/64 of
 * the picture.
 *
 * - Relative luminance per cell: L = 0.2126 R + 0.7152 G + 0.0722 B on linearised sRGB (WCAG 2.2 definition).
 * - A transition is a change of at least 0.1 in L, the darker side below 0.80, and opposite to the cell's previous
 *   transition (a flash is a pair of opposing transitions).
 * - Saturated red: WCAG 2.2's working definition (Understanding SC 2.3.1). A red transition goes to or from a state
 *   with R / (R + G + B) >= 0.8 (linear R, G, B) and moves more than 0.2 in the CIE 1976 UCS chromaticity diagram
 *   (u'v' from XYZ of the linear sRGB values, the formulas on that page). It replaced WCAG 2.0's change of more than
 *   20 in (R - G - B) x 320, which counted brightness changes within one red and is no longer used. A cell darker
 *   than FLASH_RULES.blackBelow relative luminance is black: neutral (the D65 white point) and never saturated red,
 *   so encoding noise near black (a cell of 1, 0, 0 is "pure red") is not read as red flashing.
 * - Area: a frame counts as a flash transition only when the cells that make the same transition on it cover at
 *   least a quarter of the picture (the 25 % of a 10-degree field rule, taken on the whole frame as analysers do for
 *   video). Small flashing elements pass.
 * - A failure is more than 6 transitions (more than three flashes) in any one-second window.
 * - Sustained flashing (EA IRIS's "extended failure"): at least 4 transitions (two flashes) in every one-second
 *   window for 5 seconds or more, reported as `extended`. Stretches already over three a second are reported once,
 *   as the failure above.
 */
export const FLASH_GRID = 8;

/** The thresholds above, fixed by the standard (sources and dates: docs/QA.md#picture). */
export const FLASH_RULES = {
  /** Smallest change in relative luminance that is a transition. */
  minLuminanceChange: 0.1,
  /** The darker side of a transition must be below this relative luminance. */
  darkerBelow: 0.8,
  /** A cell is saturated red when R / (R + G + B) is at least this. */
  redRatio: 0.8,
  /** A red transition moves more than this in the CIE 1976 UCS (u', v') chromaticity diagram. */
  redChromaChange: 0.2,
  /** A cell under this relative luminance is black for the red test: neutral, never saturated red (Studio default). */
  blackBelow: 0.005,
  /** Share of the picture the cells making the same transition must cover. */
  minArea: 0.25,
  /** Most transitions allowed in any one second (three flashes; a flash is two). */
  maxTransitionsPerSecond: 6,
  /** Sustained flashing: at least this many transitions in every one-second window (two flashes a second)... */
  extendedMinTransitionsPerSecond: 4,
  /** ...for at least this many seconds (EA IRIS's extended failure). */
  extendedSeconds: 5,
} as const;

const CELLS = FLASH_GRID * FLASH_GRID;
const AREA_CELLS = Math.ceil(CELLS * FLASH_RULES.minArea);

export interface FlashWindow {
  startSeconds: number;
  endSeconds: number;
  /** The most transitions found in one second inside this stretch (a flash is two). */
  transitionsPerSecond: number;
  kind: 'general' | 'red';
  /** Sustained flashing at two to three a second for FLASH_RULES.extendedSeconds or more (not over three a second). */
  extended?: true;
}

const linear = (c8: number) => {
  const c = c8 / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** Per-cell transition detector: alternating changes of at least `step`, the darker side under `darkMax`. */
class Cell {
  private lo = Infinity;
  private hi = -Infinity;
  private last: 0 | 1 | -1 = 0;
  constructor(
    private readonly step: number,
    private readonly darkMax: number
  ) {}
  /** 1 for a rising transition completed at this value, -1 for a falling one, 0 for none. */
  push(v: number): 1 | -1 | 0 {
    this.lo = Math.min(this.lo, v);
    this.hi = Math.max(this.hi, v);
    if (this.last !== 1 && v - this.lo >= this.step && this.lo < this.darkMax) {
      this.last = 1;
      this.lo = this.hi = v;
      return 1;
    }
    if (this.last !== -1 && this.hi - v >= this.step && v < this.darkMax) {
      this.last = -1;
      this.lo = this.hi = v;
      return -1;
    }
    return 0;
  }
}

/** One cell's state for the red test: its u'v' chromaticity and whether it is saturated red. */
export interface Chroma {
  u: number;
  v: number;
  red: boolean;
}

const chromaDistance = (a: Chroma, b: Chroma) => Math.hypot(a.u - b.u, a.v - b.v);

/** CIE 1976 UCS (u', v') of linear sRGB, by the formulas of WCAG 2.2's Understanding SC 2.3.1. */
function uv(r: number, g: number, b: number): { u: number; v: number } {
  const x = 0.4124564 * r + 0.3575761 * g + 0.1804375 * b;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = 0.0193339 * r + 0.119192 * g + 0.9503041 * b;
  const d = x + 15 * y + 3 * z;
  return { u: (4 * x) / d, v: (9 * y) / d };
}

/** Black and every grey: the D65 white point. */
const NEUTRAL: Chroma = { ...uv(1, 1, 1), red: false };

/** A cell's state for the red test, from linear sRGB; a cell under FLASH_RULES.blackBelow is neutral. */
export function chromaticity(r: number, g: number, b: number): Chroma {
  if (0.2126 * r + 0.7152 * g + 0.0722 * b < FLASH_RULES.blackBelow) return NEUTRAL;
  return { ...uv(r, g, b), red: r / (r + g + b) >= FLASH_RULES.redRatio };
}

/**
 * Per-cell red transition detector. A transition is a move of more than FLASH_RULES.redChromaChange in u'v' from the
 * last extreme, to or from saturated red: 1 into red, -1 out of it. While the cell keeps moving away from the state
 * before the last transition, the extreme follows it (a fade counts once, at its far end).
 */
class RedCell {
  private before: Chroma | null = null;
  private peak: Chroma | null = null;
  push(s: Chroma): 1 | -1 | 0 {
    if (!this.peak) {
      this.peak = s;
      return 0;
    }
    if (this.before && chromaDistance(s, this.before) > chromaDistance(this.peak, this.before)) {
      this.peak = s;
      return 0;
    }
    if ((s.red || this.peak.red) && chromaDistance(s, this.peak) > FLASH_RULES.redChromaChange) {
      this.before = this.peak;
      this.peak = s;
      return s.red ? 1 : -1;
    }
    return 0;
  }
}

/** Frame indices at which a quarter or more of the picture made the same transition (`cells[c].push` per frame). */
function frameTransitions<T>(series: T[][], frames: number, detector: () => { push(v: T): 1 | -1 | 0 }): number[] {
  const cells = series.map(() => detector());
  const out: number[] = [];
  for (let f = 0; f < frames; f++) {
    let up = 0;
    let down = 0;
    for (let c = 0; c < series.length; c++) {
      const t = cells[c]!.push(series[c]![f]!);
      if (t === 1) up++;
      else if (t === -1) down++;
    }
    if (up >= AREA_CELLS || down >= AREA_CELLS) out.push(f);
  }
  return out;
}

/** Stretches where some one-second window holds more than `max` transitions, merged. */
function windows(transitions: number[], fps: number, max: number, kind: FlashWindow['kind']): FlashWindow[] {
  const span = Math.round(fps); // frames in one second
  const out: FlashWindow[] = [];
  let j = 0;
  for (let i = 0; i < transitions.length; i++) {
    while (transitions[i]! - transitions[j]! >= span) j++;
    const count = i - j + 1;
    if (count <= max) continue;
    const start = transitions[j]! / fps;
    const end = (transitions[i]! + 1) / fps;
    const prev = out.at(-1);
    if (prev && start <= prev.endSeconds) {
      prev.endSeconds = Math.max(prev.endSeconds, end);
      prev.transitionsPerSecond = Math.max(prev.transitionsPerSecond, count);
    } else out.push({ startSeconds: start, endSeconds: end, transitionsPerSecond: count, kind });
  }
  return out.map((w) => ({ ...w, startSeconds: Math.round(w.startSeconds * 1000) / 1000, endSeconds: Math.round(w.endSeconds * 1000) / 1000 }));
}

/**
 * Stretches of at least `seconds` in which every one-second window holds at least `min` transitions (EA IRIS's
 * extended failure). `failed` are the stretches already reported as over the limit: an overlapping one is not
 * reported again.
 */
function sustained(transitions: number[], fps: number, min: number, seconds: number, kind: FlashWindow['kind'], failed: FlashWindow[]): FlashWindow[] {
  if (transitions.length < min) return [];
  const span = Math.round(fps);
  const last = transitions.at(-1)!;
  const out: FlashWindow[] = [];
  let i = 0;
  let j = 0;
  let runStart = -1;
  let runMax = 0;
  const close = (end: number) => {
    // The run's windows cover from one second before its first frame to its last frame.
    const from = Math.max(0, runStart - span + 1);
    if (end - from + 1 >= seconds * fps) {
      const w: FlashWindow = { startSeconds: Math.round((from / fps) * 1000) / 1000, endSeconds: Math.round(((end + 1) / fps) * 1000) / 1000, transitionsPerSecond: runMax, kind, extended: true };
      if (!failed.some((f) => f.kind === kind && f.startSeconds < w.endSeconds && w.startSeconds < f.endSeconds)) out.push(w);
    }
    runStart = -1;
    runMax = 0;
  };
  for (let f = 0; f <= last; f++) {
    while (i < transitions.length && transitions[i]! <= f) i++;
    while (j < i && transitions[j]! <= f - span) j++;
    const count = i - j;
    if (count >= min) {
      if (runStart < 0) runStart = f;
      runMax = Math.max(runMax, count);
    } else if (runStart >= 0) close(f - 1);
  }
  if (runStart >= 0) close(last);
  return out;
}

/**
 * The stretches that break the general-flash or red-flash threshold, from raw rgb24 frames of FLASH_GRID x
 * FLASH_GRID cells each (as `scale=8:8:flags=area,format=rgb24` writes them).
 */
export function analyseFlashes(grid: Uint8Array, fps: number): FlashWindow[] {
  const frameBytes = CELLS * 3;
  const frames = Math.floor(grid.length / frameBytes);
  if (frames < 2) return [];
  const lum = Array.from({ length: CELLS }, () => new Array<number>(frames));
  const chroma = Array.from({ length: CELLS }, () => new Array<Chroma>(frames));
  for (let f = 0; f < frames; f++) {
    for (let c = 0; c < CELLS; c++) {
      const o = f * frameBytes + c * 3;
      const r = linear(grid[o]!);
      const g = linear(grid[o + 1]!);
      const b = linear(grid[o + 2]!);
      lum[c]![f] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      chroma[c]![f] = chromaticity(r, g, b);
    }
  }
  const general = frameTransitions(lum, frames, () => new Cell(FLASH_RULES.minLuminanceChange, FLASH_RULES.darkerBelow));
  const reds = frameTransitions(chroma, frames, () => new RedCell());
  const failed = [...windows(general, fps, FLASH_RULES.maxTransitionsPerSecond, 'general'), ...windows(reds, fps, FLASH_RULES.maxTransitionsPerSecond, 'red')];
  const { extendedMinTransitionsPerSecond: min, extendedSeconds: seconds } = FLASH_RULES;
  return [...failed, ...sustained(general, fps, min, seconds, 'general', failed), ...sustained(reds, fps, min, seconds, 'red', failed)].sort((a, b) => a.startSeconds - b.startSeconds);
}
