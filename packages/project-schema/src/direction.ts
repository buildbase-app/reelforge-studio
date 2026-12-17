import { z } from 'zod';
import { fpsLabel, fpsValue, type FrameRate } from './common';
import { beatAt, beatFrame } from './motion';

/**
 * Creative direction as numbers (#311, D-158): the brief's colour temperature, lens and pace, and the small list of
 * style words that must be backed by one of those numbers (or by the theme's motion tokens). Words such as "warm" or
 * "snappy" mean something different to every model and every person; a number means the same to all of them.
 *
 * What the renderer does with each number (stated, not implied):
 * - `colorTemperatureK` and `lensMm` are direction for the agent and for media made outside the renderer (generated
 *   or shot footage and stills, and the prompts for them). No engine has a lens, and no grade is applied: a grade
 *   over the whole frame would shift the theme's exact brand colours and the caption colours the checks measured.
 * - `pace.bpm` (with `beatOffsetFrames`) and `pace.shotSeconds` are checked: validate_project warns at a cut that is
 *   off the beat grid and when the scenes' average length is far from `shotSeconds`.
 * - Motion (easing, damping ratio, speed) is the theme's: `motion.ease`, `motion.exitEase`, `motion.spring`,
 *   `motionSpeed` (D-154), which the templates render.
 */

/** Colour temperature in kelvin: 1000 (candle-orange) to 12000 (blue shade); 6500 is neutral daylight (D65). */
export const COLOR_TEMPERATURE_K = { min: 1000, max: 12000, neutral: 6500 } as const;
/** Focal length in mm on a full-frame (36 x 24 mm) sensor, the "35 mm equivalent" photographers and generators use. */
export const LENS_MM = { min: 8, max: 800, sensorWidthMm: 36, sensorHeightMm: 24 } as const;
/** Pace limits: beats per minute of the cut, and the average shot (scene) length in seconds. */
export const PACE_LIMITS = { bpm: { min: 40, max: 240 }, shotSeconds: { min: 0.2, max: 60 } } as const;
/** A cut further than this from the nearest beat (in frames) is off the beat grid. */
export const BEAT_TOLERANCE_FRAMES = 1;
/** The scenes' average length may differ this much (fraction) from brief.pace.shotSeconds before it is reported. */
export const SHOT_SECONDS_TOLERANCE = 0.25;

/**
 * Tone as numbers (#972): `brief.tone` names one of three tones, and each stands for the numbers an agent sets for
 * it. Studio starting points, not measured rules: the motion numbers move the built-in templates (motionSpeed scales
 * every entrance, motion.ease is their curve, motion.spring the pop of accents and insets, D-154, D-155) and the pace
 * number is checked against the scenes (D-158). `validate_project` names a tone whose numbers are not set, and a theme
 * speed that runs against it.
 */
export const TONES = {
  calm: { motionSpeed: 0.8, ease: 'out-cubic', spring: { dampingRatio: 1, frequency: 1.2 }, shotSeconds: 5, transition: 'crossfades of 0.4-0.6 s' },
  friendly: { motionSpeed: 1.1, ease: 'out-quint', spring: { dampingRatio: 0.5, frequency: 2 }, shotSeconds: 3.5, transition: 'short crossfades or slides of 0.3 s' },
  energetic: { motionSpeed: 1.5, ease: 'out-expo', spring: { dampingRatio: 0.6, frequency: 3 }, shotSeconds: 2, transition: 'cuts, or pushes of 0.2 s' },
} as const satisfies Record<string, { motionSpeed: number; ease: string; spring: { dampingRatio: number; frequency: number }; shotSeconds: number; transition: string }>;
export type Tone = keyof typeof TONES;
export const TONE_NAMES = Object.keys(TONES) as [Tone, ...Tone[]];

/** One tone's numbers as the agent writes them. */
export function toneNumbers(tone: Tone): string {
  const t = TONES[tone];
  return `theme motionSpeed ${t.motionSpeed}, motion.ease "${t.ease}", motion.spring { dampingRatio: ${t.spring.dampingRatio}, frequency: ${t.spring.frequency} } and brief.pace.shotSeconds ${t.shotSeconds} (${t.transition})`;
}

/** The tone vocabulary with the numbers of each, for descriptions and prompts. */
export const TONE_GUIDE = TONE_NAMES.map((t) => `${t}: ${toneNumbers(t)}`).join('; ');

/** The numeric direction fields of the manifest's `brief`. */
export const briefDirectionShape = {
  tone: z
    .enum(TONE_NAMES, { error: () => `brief.tone is one of ${TONE_NAMES.join(', ')}; each stands for numbers you set: ${TONE_GUIDE}. Other words describing the look go in brief.style` })
    .optional()
    .describe(`The tone, one of ${TONE_NAMES.join(', ')}. It stands for numbers you set, as a starting point: ${TONE_GUIDE}. validate_project warns while they are not set (refuses in strict mode).`),
  colorTemperatureK: z
    .number()
    .int()
    .min(COLOR_TEMPERATURE_K.min)
    .max(COLOR_TEMPERATURE_K.max)
    .optional()
    .describe('Colour temperature of the look, in kelvin (1000-12000): 3200 tungsten-warm, 5600 daylight, 6500 neutral, 7500+ cool. Direction for generated or shot media and their prompts; the renderer applies no grade.'),
  lensMm: z
    .number()
    .min(LENS_MM.min)
    .max(LENS_MM.max)
    .optional()
    .describe('Focal length in mm, full-frame equivalent (8-800): 24 wide, 35, 50 natural, 85 close portrait, 200 telephoto. Direction for generated or shot media and camera moves; no engine has a lens.'),
  pace: z
    .object({
      bpm: z.number().min(PACE_LIMITS.bpm.min).max(PACE_LIMITS.bpm.max).optional().describe('Beats per minute the cuts follow; validate_project warns at a scene start off the beat grid (fps x 60 / bpm frames a beat).'),
      beatOffsetFrames: z.number().int().min(0).max(100_000).optional().describe('Frame of beat 0 (the first downbeat of the music); default 0.'),
      shotSeconds: z
        .number()
        .min(PACE_LIMITS.shotSeconds.min)
        .max(PACE_LIMITS.shotSeconds.max)
        .optional()
        .describe('Average scene length in seconds; validate_project warns when the scenes average more than 25 % away from it.'),
    })
    .strict()
    .optional()
    .describe('Pace as numbers: the beat the cuts follow and the average shot length. Speed of the animations is the theme\'s motionSpeed.'),
  strictStyle: z
    .boolean()
    .optional()
    .describe('true: style words in brief.style that no number backs are errors for this project (the server-wide switch is validation.styleWords).'),
};

/** Field of view of a full-frame focal length, in degrees: horizontal, vertical and diagonal. */
export function lensFieldOfView(mm: number): { horizontalDeg: number; verticalDeg: number; diagonalDeg: number } {
  if (!(mm > 0)) throw new RangeError('focal length must be > 0');
  const deg = (size: number) => (2 * Math.atan(size / (2 * mm)) * 180) / Math.PI;
  return { horizontalDeg: deg(LENS_MM.sensorWidthMm), verticalDeg: deg(LENS_MM.sensorHeightMm), diagonalDeg: deg(Math.hypot(LENS_MM.sensorWidthMm, LENS_MM.sensorHeightMm)) };
}

/** What a style word stands for, the numbers that can back it, and the hint an agent gets. */
export type StyleFamily = 'colour' | 'lens' | 'motion' | 'pace';
export const STYLE_FAMILIES: Readonly<Record<StyleFamily, { fields: readonly string[]; hint: string }>> = {
  colour: { fields: ['brief.colorTemperatureK'], hint: 'brief.colorTemperatureK in kelvin (3200 warm, 5600 daylight, 7500 cool)' },
  lens: { fields: ['brief.lensMm'], hint: 'brief.lensMm, the full-frame focal length in mm (24 wide, 50 natural, 85 close)' },
  motion: {
    fields: ['theme motion.ease', 'theme motion.exitEase', 'theme motion.spring', 'theme motionSpeed'],
    hint: 'the theme\'s motion tokens: motion.ease (cubic-bezier [x1, y1, x2, y2] or a preset), motion.spring { dampingRatio, frequency } or motionSpeed',
  },
  pace: { fields: ['brief.pace.bpm', 'brief.pace.shotSeconds'], hint: 'brief.pace.bpm (the beat the cuts follow) or brief.pace.shotSeconds (average scene length)' },
};

/**
 * The style words checked, each with the families of numbers that can back it. Kept short on purpose: words that
 * only ever describe the look or the pace. A word counts as resolved when the project sets a number of at least one
 * of its families.
 */
export const STYLE_WORDS: Readonly<Record<string, readonly StyleFamily[]>> = {
  warm: ['colour'],
  cool: ['colour'],
  cold: ['colour'],
  golden: ['colour'],
  cinematic: ['lens', 'colour'],
  epic: ['lens', 'pace'],
  intimate: ['lens'],
  snappy: ['motion'],
  smooth: ['motion'],
  bouncy: ['motion'],
  punchy: ['motion', 'pace'],
  fast: ['pace'],
  slow: ['pace'],
  energetic: ['pace'],
  dynamic: ['pace'],
  calm: ['pace'],
  upbeat: ['pace'],
};

/**
 * The manifest fields whose words are checked. Only style and direction fields: titles, captions, narration and
 * other copy are free text and never checked.
 */
export const STYLE_WORD_FIELDS = ['brief.style'] as const;

export interface DirectionBrief {
  style?: string | undefined;
  tone?: Tone | undefined;
  colorTemperatureK?: number | undefined;
  lensMm?: number | undefined;
  pace?: { bpm?: number | undefined; beatOffsetFrames?: number | undefined; shotSeconds?: number | undefined } | undefined;
}

/** Does a theme set motion as numbers: an easing or spring token, or a speed other than 1? */
export function themeSetsMotion(tokens: { motionSpeed?: number; motion?: { ease?: unknown; exitEase?: unknown; spring?: unknown } } | undefined): boolean {
  if (!tokens) return false;
  const m = tokens.motion;
  return Boolean(m && (m.ease !== undefined || m.exitEase !== undefined || m.spring !== undefined)) || (tokens.motionSpeed !== undefined && tokens.motionSpeed !== 1);
}

/**
 * Style words in brief.style that no number backs, one issue per word (first use), at path `brief.style`.
 * `themeMotion`: whether the project's resolved theme sets motion as numbers (themeSetsMotion).
 */
export function styleWordIssues(brief: DirectionBrief | undefined, opts: { themeMotion: boolean }): Array<{ path: string; word: string; message: string }> {
  if (!brief?.style) return [];
  const set: Record<StyleFamily, boolean> = {
    colour: brief.colorTemperatureK !== undefined,
    lens: brief.lensMm !== undefined,
    motion: opts.themeMotion,
    pace: brief.pace?.bpm !== undefined || brief.pace?.shotSeconds !== undefined,
  };
  const seen = new Set<string>();
  const out: Array<{ path: string; word: string; message: string }> = [];
  for (const [word] of brief.style.toLowerCase().matchAll(/[a-z]+/g)) {
    const families = Object.hasOwn(STYLE_WORDS, word!) ? STYLE_WORDS[word!]! : undefined;
    if (!families || seen.has(word!) || families.some((f) => set[f])) continue;
    seen.add(word!);
    out.push({
      path: 'brief.style',
      word: word!,
      message: `style word "${word}" is not backed by a number: set ${families.map((f) => STYLE_FAMILIES[f].hint).join(', or ')}`,
    });
  }
  return out;
}

/**
 * A tone (#972) whose numbers are not set, or whose theme speed runs against it, at path `brief.tone`: one issue
 * naming what is missing (the motion numbers, the pace number) with the tone's preset. `motionSpeed` is the
 * resolved theme's; `themeMotion` whether the theme sets motion as numbers (themeSetsMotion).
 */
export function toneIssues(brief: DirectionBrief | undefined, opts: { themeMotion: boolean; motionSpeed: number }): Array<{ path: string; message: string }> {
  const tone = brief?.tone;
  if (!tone) return [];
  const t = TONES[tone];
  const missing = [
    ...(opts.themeMotion ? [] : ['the theme\'s motion numbers']),
    ...(brief.pace?.shotSeconds !== undefined || brief.pace?.bpm !== undefined ? [] : ['brief.pace']),
  ];
  const out: Array<{ path: string; message: string }> = [];
  if (missing.length) out.push({ path: 'brief.tone', message: `tone "${tone}" is not backed by ${missing.join(' or ')}: set ${toneNumbers(tone)}, or numbers of your own` });
  const against = t.motionSpeed > 1 ? opts.motionSpeed < 1 : t.motionSpeed < 1 ? opts.motionSpeed > 1 : false;
  if (against) out.push({ path: 'brief.tone', message: `tone "${tone}" but the theme's motionSpeed is ${opts.motionSpeed}, which makes motion ${opts.motionSpeed < 1 ? 'slower' : 'faster'} than the templates' own: the ${tone} preset is ${t.motionSpeed}` });
  return out;
}

/**
 * Warnings for the pace numbers: cuts off the beat grid of brief.pace.bpm, and an average scene length far from
 * brief.pace.shotSeconds. `scenes` are the timeline's scenes (start frame and length in frames).
 */
export function paceWarnings(
  brief: DirectionBrief | undefined,
  fps: FrameRate | number,
  scenes: ReadonlyArray<{ id: string; startFrame: number; durationFrames: number }>
): Array<{ path: string; message: string }> {
  const pace = brief?.pace;
  if (!pace || !scenes.length) return [];
  const out: Array<{ path: string; message: string }> = [];
  const rate = fpsValue(fps);
  if (pace.shotSeconds !== undefined) {
    const total = scenes.reduce((n, s) => n + s.durationFrames, 0) / rate;
    const average = total / scenes.length;
    if (Math.abs(average - pace.shotSeconds) > Math.max(pace.shotSeconds * SHOT_SECONDS_TOLERANCE, 1 / rate)) {
      out.push({
        path: 'brief.pace.shotSeconds',
        message: `the scenes average ${average.toFixed(2)}s (${scenes.length} over ${total.toFixed(1)}s) but brief.pace.shotSeconds is ${pace.shotSeconds}s: ${average > pace.shotSeconds ? 'split or shorten scenes' : 'merge or lengthen scenes'}, or change the number`,
      });
    }
  }
  if (pace.bpm !== undefined) {
    const grid = { bpm: pace.bpm, fps: rate, offsetFrames: pace.beatOffsetFrames ?? 0 };
    const every = (rate * 60) / pace.bpm;
    scenes.forEach((s, i) => {
      if (i === 0) return;
      const nearest = beatFrame(Math.round(beatAt(s.startFrame, grid)), grid);
      const off = Math.abs(s.startFrame - nearest);
      if (off <= BEAT_TOLERANCE_FRAMES) return;
      out.push({
        path: `scenes.${i}`,
        message: `scene "${s.id}" starts at frame ${s.startFrame}, ${off.toFixed(1)} frames off the beat (brief.pace: ${pace.bpm} BPM at ${fpsLabel(fps)} fps, a beat every ${Number(every.toFixed(3))} frames from frame ${grid.offsetFrames}); the nearest beat is frame ${Math.round(nearest)}`,
      });
    });
  }
  return out;
}
