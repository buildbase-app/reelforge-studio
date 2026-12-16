import { z } from 'zod';
import { fpsValue, hexColor, type FrameRate } from './common';

/**
 * Scene transitions (#119, docs/public/manifest/v0-2.md#transitions): a
 * scene's `transitionIn` says how the picture changes from the scene before
 * it. Optional and backward compatible: a manifest without it, or with
 * `{ "type": "cut" }`, renders exactly as before.
 *
 * Timing (decision in docs/DECISIONS.md, "Scene transitions"): the timeline
 * does not change. The incoming scene starts on its own start frame, as with a
 * cut, and the transition runs over its first `durationFrames` frames; under
 * it the outgoing scene's last frame is held. Total length, scene start
 * frames, captions, sound effects, the voice and the music keep their times.
 */

export const TRANSITION_TYPES = ['cut', 'crossfade', 'fade', 'wipe', 'push', 'slide', 'zoom'] as const;
export type TransitionType = (typeof TRANSITION_TYPES)[number];

/** The direction the movement goes: `left` means the edge or the picture travels to the left. */
export const TRANSITION_DIRECTIONS = ['left', 'right', 'up', 'down'] as const;
export type TransitionDirection = (typeof TRANSITION_DIRECTIONS)[number];

export const TRANSITION_EASINGS = ['linear', 'ease-in', 'ease-out', 'ease-in-out'] as const;
export type TransitionEasing = (typeof TRANSITION_EASINGS)[number];

/** Types that move in a direction. */
export const DIRECTIONAL_TRANSITIONS: readonly TransitionType[] = ['wipe', 'push', 'slide'];
/**
 * Types that cannot keep a transparent background: `fade` paints an opaque
 * colour, `slide` lays the incoming scene over the outgoing one (what shows
 * through its transparent parts would vanish when the transition ends).
 */
export const OPAQUE_TRANSITIONS: readonly TransitionType[] = ['fade', 'slide'];

/** Default length when durationFrames is not given: 0.4 s, at most the shorter neighbour. */
export const DEFAULT_TRANSITION_SECONDS = 0.4;
export const DEFAULT_TRANSITION_EASING: TransitionEasing = 'ease-in-out';
export const DEFAULT_TRANSITION_DIRECTION: TransitionDirection = 'left';

export const TRANSITION_DESCRIPTIONS: Record<TransitionType, string> = {
  cut: 'hard cut (default)',
  crossfade: 'the incoming scene dissolves over the outgoing one',
  fade: 'fade to a colour (black, white, the theme background or #rrggbb) and back in',
  wipe: 'a straight edge travels across the frame and reveals the incoming scene',
  push: 'the incoming scene pushes the outgoing one out of the frame',
  slide: 'the incoming scene slides in over the outgoing one, which stays still',
  zoom: 'the outgoing scene zooms in while it dissolves into the incoming one',
};

export const transitionColor = z.union([z.enum(['black', 'white', 'theme']), hexColor]);

export const transitionIn = z
  .object({
    type: z.enum(TRANSITION_TYPES, { error: `unknown transition; available: ${TRANSITION_TYPES.join(', ')}` }),
    /** Frames the transition takes (default 0.4 s). At most the shorter of the two scenes. */
    durationFrames: z.number().int().positive().max(3600).optional(),
    /** Default ease-in-out. */
    easing: z.enum(TRANSITION_EASINGS, { error: `unknown easing; available: ${TRANSITION_EASINGS.join(', ')}` }).optional(),
    /** wipe, push and slide only; default left. */
    direction: z.enum(TRANSITION_DIRECTIONS, { error: `unknown direction; available: ${TRANSITION_DIRECTIONS.join(', ')}` }).optional(),
    /** fade only: black (default), white, theme (the theme's background colour) or #rrggbb. */
    color: transitionColor.optional(),
  })
  .strict()
  .describe(
    'How the picture changes from the previous scene: cut (default), crossfade, fade (through a colour), wipe, push, slide or zoom. ' +
      'The timeline does not change: the transition runs over the first durationFrames of this scene while the previous scene holds its last frame.'
  );

export type TransitionIn = z.infer<typeof transitionIn>;

/** A transition as the renderer applies it: every default filled in. `color` is "theme" until the theme is known. */
export interface ResolvedTransition {
  type: Exclude<TransitionType, 'cut'>;
  frames: number;
  easing: TransitionEasing;
  direction: TransitionDirection;
  color: string;
}

/**
 * The transition into scene `index` given its own and the previous scene's
 * frames, or null for a cut (and for the first scene). The default length is
 * clamped to the shorter neighbour; an explicit one is used as given
 * (validation rejects one that does not fit).
 */
export function resolveTransition(
  t: TransitionIn | undefined,
  neighbours: { previousFrames: number | null; frames: number },
  fps: FrameRate | number
): ResolvedTransition | null {
  if (!t || t.type === 'cut' || neighbours.previousFrames === null) return null;
  const limit = Math.min(neighbours.previousFrames, neighbours.frames);
  const frames = t.durationFrames ?? Math.max(1, Math.min(limit, Math.round(DEFAULT_TRANSITION_SECONDS * fpsValue(fps))));
  return {
    type: t.type,
    frames,
    easing: t.easing ?? DEFAULT_TRANSITION_EASING,
    direction: t.direction ?? DEFAULT_TRANSITION_DIRECTION,
    color: t.color ?? 'black',
  };
}

/** The colour a fade goes through, as #rrggbb, with the theme's background for "theme". */
export function transitionColorHex(color: string, themeBackground: string): string {
  if (color === 'black') return '#000000';
  if (color === 'white') return '#ffffff';
  if (color === 'theme') return themeBackground;
  return color;
}

/**
 * Validation of one scene's transitionIn (called by the manifest's cross-field
 * check). `alpha`: some output of the project keeps a transparent background.
 */
export function transitionIssues(
  t: TransitionIn,
  o: { index: number; previousFrames: number | null; frames: number; alpha: boolean }
): Array<{ path: string[]; message: string }> {
  const out: Array<{ path: string[]; message: string }> = [];
  const add = (path: string[], message: string) => out.push({ path, message });
  if (t.type === 'cut') {
    for (const k of ['durationFrames', 'easing', 'direction', 'color'] as const) {
      if (t[k] !== undefined) add([k], `a cut has no ${k}`);
    }
    return out;
  }
  if (o.index === 0 || o.previousFrames === null) {
    add(['type'], `the first scene has no scene before it to transition from; only "cut" is allowed here`);
    return out;
  }
  if (t.direction !== undefined && !DIRECTIONAL_TRANSITIONS.includes(t.type)) {
    add(['direction'], `"${t.type}" has no direction; direction applies to ${DIRECTIONAL_TRANSITIONS.join(', ')}`);
  }
  if (t.color !== undefined && t.type !== 'fade') add(['color'], `"${t.type}" has no color; color applies to fade`);
  const limit = Math.min(o.previousFrames, o.frames);
  if (t.durationFrames !== undefined && t.durationFrames > limit) {
    add(
      ['durationFrames'],
      `a transition can be at most as long as the shorter of its two scenes (${limit} frames: the previous scene has ${o.previousFrames}, this one ${o.frames}); this one is ${t.durationFrames}`
    );
  }
  if (o.alpha && OPAQUE_TRANSITIONS.includes(t.type)) {
    add(
      ['type'],
      `"${t.type}" cannot keep a transparent background (${t.type === 'fade' ? 'it paints an opaque colour' : 'it lays the incoming scene over the outgoing one'}), and an output of this project has alpha; use crossfade, wipe, push or zoom`
    );
  }
  return out;
}

/** What get_capabilities says about transitions (#119). */
export function transitionCapabilities() {
  return {
    types: TRANSITION_TYPES.map((id) => ({
      id,
      description: TRANSITION_DESCRIPTIONS[id],
      ...(DIRECTIONAL_TRANSITIONS.includes(id) ? { directions: [...TRANSITION_DIRECTIONS] } : {}),
      ...(id === 'fade' ? { colors: ['black', 'white', 'theme', '#rrggbb'] } : {}),
      alpha: !OPAQUE_TRANSITIONS.includes(id),
    })),
    easings: [...TRANSITION_EASINGS],
    defaults: { durationSeconds: DEFAULT_TRANSITION_SECONDS, easing: DEFAULT_TRANSITION_EASING, direction: DEFAULT_TRANSITION_DIRECTION, color: 'black' },
    timing:
      'scenes[i].transitionIn runs over the first durationFrames of scene i (at most the shorter of the two scenes) while scene i-1 holds its last frame. ' +
      'The timeline keeps its length: scene start frames, captions, sound effects, voice and music do not move.',
  };
}
