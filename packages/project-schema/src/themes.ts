import { z } from 'zod';
import { hexColor } from './common';
import { EASE_PRESET_NAMES } from './motion';

/**
 * Brand themes: named sets of design tokens that templates read. A project
 * names a theme (`"theme": "midnight"`) or brings inline tokens on top of a
 * base theme. Scene props such as `accent` still override a theme per scene.
 */

/**
 * A CSS font-family list. Restricted characters so a token can be placed into
 * CSS, SVG or canvas code without escaping problems.
 */
export const fontFamily = z
  .string()
  .min(1)
  .max(200)
  .regex(
    /^[A-Za-z0-9 ,"'\-_.]+$/,
    'must be a CSS font-family list using letters, digits, spaces, commas, quotes, dashes and dots'
  );

export const themeColors = z
  .object({
    background: hexColor,
    surface: hexColor,
    text: hexColor,
    mutedText: hexColor,
    accent: hexColor,
    accent2: hexColor,
  })
  .strict();

/**
 * A caption colour that can be switched off: null or "none". "none" exists
 * because a JSON merge patch (update_project) cannot set a key to null (null
 * deletes the key, so the default comes back); both mean the same.
 */
export const captionColorOrNone = z.union([hexColor, z.literal('none')]).nullable();

/** "none" -> null, so renderers only see a colour or null. */
export function captionColor<T extends string | null | undefined>(c: T): T | null {
  return c === 'none' ? null : c;
}

/** Caption entry animations (#397): how each cue (and each highlighted word's box) appears. */
export const CAPTION_ENTRIES = ['none', 'pop', 'fade', 'slide-up'] as const;
export type CaptionEntry = (typeof CAPTION_ENTRIES)[number];

/**
 * A rectangle captions are laid out in (#397), in fractions of the output
 * width and height, so the same region works at any size (copy a layout
 * pane's rectangle to put captions inside it). It is clamped to the caption
 * safe area at render time; `position` then aligns the captions inside it.
 */
const captionRegionFields = z
  .object({
    x: z.number().min(0).max(0.95),
    y: z.number().min(0).max(0.95),
    width: z.number().min(0.05).max(1),
    height: z.number().min(0.05).max(1),
  })
  .strict();
export const captionRegion = captionRegionFields
  .refine((r) => r.x + r.width <= 1 + 1e-9, { message: 'x + width must be at most 1 (the region must lie inside the frame)', path: ['width'] })
  .refine((r) => r.y + r.height <= 1 + 1e-9, { message: 'y + height must be at most 1 (the region must lie inside the frame)', path: ['height'] });
export type CaptionRegion = z.infer<typeof captionRegion>;

/** Padding inside a caption box, in em (font sizes): one number for every side, or x (left and right) and y (top and bottom). */
export const captionBoxPadding = z.union([z.number().min(0).max(1), z.object({ x: z.number().min(0).max(1).optional(), y: z.number().min(0).max(1).optional() }).strict()]);

export const captionStyle = z
  .object({
    /** Inside the safe area: bottom (default), top or centre (docs/CAPTIONS.md#style). */
    position: z.enum(['top', 'center', 'bottom']).default('bottom'),
    /** Font size as a fraction of the shorter side of the video (min(width, height)). */
    fontScale: z.number().min(0.02).max(0.12).default(0.05),
    color: hexColor.default('#ffffff'),
    /** Box behind each line; null or "none" for no box (text with an outline instead). */
    background: captionColorOrNone.default('#000000'),
    /** Opacity of the box, 0..1. Default 0.8. */
    backgroundOpacity: z.number().min(0).max(1).optional(),
    /** Caption font. Default: the theme's fontFamily (its first family is used). */
    fontFamily: fontFamily.optional(),
    /** Default 700. */
    weight: z.number().int().min(100).max(900).optional(),
    /** Outline colour when there is no box. Default: #000000; null or "none" for none. */
    outline: captionColorOrNone.optional(),
    /** Colour of the word being spoken (word highlight) and of emphasised words: the text colour ("color" style) or the box fill ("box" style). Default: the theme's accent. */
    highlightColor: hexColor.optional(),
    /** Corner radius of the box behind each line, in em; 0 (default) is square, about 0.5 or more is a pill (clamped to half the box height). Needs a background. */
    boxRadius: z.number().min(0).max(2).optional(),
    /** Padding inside the box, in em: a number for every side, or { x, y }. Default 0.22 on every side. */
    boxPadding: captionBoxPadding.optional(),
    /** How the spoken word and emphasised words stand out: "color" (default) recolours the text; "box" draws a box in highlightColor behind the word. */
    highlightStyle: z.enum(['color', 'box']).optional(),
    /** Text colour of a word on its highlight box ("box" style). Default: the caption colour. */
    highlightTextColor: hexColor.optional(),
    /** Burned text in capitals ("uppercase"); sidecars keep the original text. Default "none". */
    textTransform: z.enum(['none', 'uppercase']).optional(),
    /** How each cue appears: none (default), pop (scales up), fade, slide-up. A highlight box appears the same way for each word. */
    entry: z.enum(CAPTION_ENTRIES).optional(),
    /** Length of the entry animation in milliseconds. Default 120. */
    entryMs: z.number().int().min(0).max(1000).optional(),
    /** Most words per cue when cues are built from word timings or scene text (1 = one word at a time). Manual cues are kept as written. */
    maxWordsPerCue: z.number().int().min(1).max(12).optional(),
    /** Shortest time a built cue stays on screen, in seconds (default 0.833, the Netflix minimum); the minimum-duration quality rule uses it too. Lower it for fast 1-3 word cues. */
    minCueSeconds: z.number().min(0.1).max(7).optional(),
    /** A rectangle (fractions of the output width and height) to lay captions out in, e.g. inside a layout pane; clamped to the safe area. */
    region: captionRegion.optional(),
  })
  .strict();
export type CaptionStyle = z.infer<typeof captionStyle>;

/** A JSON merge patch of a caption style (update_captions `style`): null removes a field, so the theme's value applies again; `region` merges field by field. */
export type CaptionStylePatch = { [K in keyof CaptionStyle]?: (K extends 'region' ? Partial<CaptionRegion> : CaptionStyle[K]) | null };

const innerType = (t: z.ZodType): z.ZodType => (t instanceof z.ZodOptional || t instanceof z.ZodDefault ? innerType(t.unwrap() as z.ZodType) : t);

/**
 * Caption style fields without defaults, for `captions.style` and theme
 * token patches: only the fields given are set, so the rest comes from the
 * theme. (`captionStyle.partial()` would fill position, colour, background
 * and fontScale with their defaults in Zod 4, overriding the theme.)
 */
export const captionStyleOverride = z
  .object(Object.fromEntries(Object.entries(captionStyle.shape).map(([k, f]) => [k, innerType(f as z.ZodType).optional()])))
  .strict() as unknown as z.ZodType<Partial<CaptionStyle>>;

export const captionStylePatch = z
  .object(Object.fromEntries(Object.entries(captionStyle.shape).map(([k, f]) => [k, (k === 'region' ? captionRegionFields.partial() : innerType(f as z.ZodType)).nullable().optional()])))
  .strict() as unknown as z.ZodType<CaptionStylePatch>;

/**
 * Motion tokens (#311): numbers a template's animation reads, so one theme
 * moves the same way in every engine. All optional; a template keeps its own
 * curve for a token that is not set, so older themes render as before.
 * Speed stays in `motionSpeed`.
 */
export const easeToken = z.union([
  z.enum(EASE_PRESET_NAMES),
  z.tuple([z.number().min(0).max(1), z.number().min(-1).max(2), z.number().min(0).max(1), z.number().min(-1).max(2)]),
]);
export const themeMotion = z
  .object({
    /** Easing of entrances and moves: a preset ("out-expo", "ease-out", ...) or cubic-bezier [x1, y1, x2, y2] (x in 0..1). */
    ease: easeToken.optional(),
    /** Easing of exits. */
    exitEase: easeToken.optional(),
    /** Spring of templates that spring: damping ratio (1 critical, below 1 overshoots) and natural frequency in Hz. */
    spring: z.object({ dampingRatio: z.number().min(0.1).max(4), frequency: z.number().min(0.1).max(10) }).strict().optional(),
  })
  .strict();
export type ThemeMotion = z.infer<typeof themeMotion>;

export const themeTokens = z
  .object({
    colors: themeColors,
    fontFamily,
    headingWeight: z.number().int().min(100).max(900).default(800),
    /** Corner radius scale, 0 (square) .. 2 (very round). */
    radius: z.number().min(0).max(2).default(1),
    /** Spacing scale, 0.5 (tight) .. 2 (airy). */
    spacing: z.number().min(0.5).max(2).default(1),
    /** Animation speed multiplier: 2 = twice as fast. Templates that list `motionSpeed` honour it. */
    motionSpeed: z.number().min(0.25).max(4).default(1),
    captionStyle: captionStyle.default({ position: 'bottom', fontScale: 0.05, color: '#ffffff', background: '#000000' }),
    /** Easing and spring tokens; templates that list `motion.*` read them. */
    motion: themeMotion.optional(),
  })
  .strict();

export type ThemeTokens = z.infer<typeof themeTokens>;
export type ThemeTokensInput = z.input<typeof themeTokens>;

/** Partial tokens used for inline project overrides and theme updates. */
export const themeTokensPatch = z
  .object({
    colors: themeColors.partial().optional(),
    fontFamily: fontFamily.optional(),
    headingWeight: z.number().int().min(100).max(900).optional(),
    radius: z.number().min(0).max(2).optional(),
    spacing: z.number().min(0.5).max(2).optional(),
    motionSpeed: z.number().min(0.25).max(4).optional(),
    captionStyle: captionStyleOverride.optional(),
    /** Merged field by field over the base theme's motion tokens. */
    motion: themeMotion.optional(),
  })
  .strict();

export type ThemeTokensPatch = z.infer<typeof themeTokensPatch>;

export const themeId = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9-]{0,62}$/,
    'must be lowercase letters, digits and dashes, starting with a letter or digit (max 63)'
  );

export const theme = z
  .object({
    id: themeId,
    name: z.string().min(1).max(80),
    description: z.string().max(500).optional(),
    tokens: themeTokens,
  })
  .strict();

export type Theme = z.infer<typeof theme>;
export type ThemeInput = z.input<typeof theme>;

const SYSTEM_SANS = 'Inter, "Helvetica Neue", Arial, sans-serif';

export const BUILTIN_THEMES: readonly Theme[] = [
  theme.parse({
    id: 'default',
    name: 'Default',
    description: 'Near-black background, pink accent, white text. The look of the sample reel.',
    tokens: {
      colors: {
        background: '#0b0b14',
        surface: '#1a1a2b',
        text: '#ffffff',
        mutedText: '#c9c9d6',
        accent: '#ff3d71',
        accent2: '#00d1b2',
      },
      fontFamily: SYSTEM_SANS,
    },
  }),
  theme.parse({
    id: 'midnight',
    name: 'Midnight',
    description: 'Deep navy background, periwinkle accent, teal secondary accent.',
    tokens: {
      colors: {
        background: '#070b24',
        surface: '#141b45',
        text: '#f4f6ff',
        mutedText: '#aab3e0',
        accent: '#7c9cff',
        accent2: '#2ee6c5',
      },
      fontFamily: '"Avenir Next", "Segoe UI", Roboto, Arial, sans-serif',
      headingWeight: 700,
      motionSpeed: 0.9,
    },
  }),
];

export function builtinTheme(id: string): Theme | undefined {
  return BUILTIN_THEMES.find((t) => t.id === id);
}

/** Apply a partial token patch on top of full tokens. */
export function mergeTokens(base: ThemeTokens, patch: ThemeTokensPatch | undefined): ThemeTokens {
  if (!patch) return base;
  return themeTokens.parse({
    ...base,
    ...stripUndefined(patch),
    colors: { ...base.colors, ...stripUndefined(patch.colors ?? {}) },
    captionStyle: { ...base.captionStyle, ...stripUndefined(patch.captionStyle ?? {}) },
    ...(base.motion || patch.motion ? { motion: { ...base.motion, ...stripUndefined(patch.motion ?? {}) } } : {}),
  });
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
