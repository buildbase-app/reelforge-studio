import type { SceneHold } from '@renderweld/core';

/**
 * Holds by design (#972): where a built-in template is at rest. Every animation of an html scene is a CSS animation
 * the renderer seeks (D-151), so the page itself says when something moves: each animation is active from its delay
 * to its end time. The stretches of the scene that no animation covers are stills the template means: its settled
 * card between the entrance and the exit (or the scene's end when it holds its end). Only stretches after the first
 * movement count (a still before it is not one the template holds); a page that never moves reports none.
 */

/** In the page: each animation's active interval in milliseconds of scene time, [delay, end time]; an endless one ends at Infinity (sent as -1). */
export const ANIMATION_SPANS_SCRIPT = `(() => document.getAnimations().map((a) => {
  const e = a.effect;
  if (!e) return null;
  const t = e.getComputedTiming();
  const start = Number(e.getTiming().delay) || 0;
  const end = Number(t.endTime);
  return [start, Number.isFinite(end) ? end : -1];
}).filter(Boolean))()`;

/** Shorter stills are not reported: a beat between two staggered entrances is not a hold. */
export const MIN_HOLD_SECONDS = 0.25;

/**
 * The holds of a scene `seconds` long from its animations' active intervals ([startMs, endMs]; endMs -1: never ends),
 * in seconds from the scene's start, rounded to milliseconds.
 */
export function holdsFromAnimations(spans: ReadonlyArray<readonly [number, number]>, seconds: number, minSeconds = MIN_HOLD_SECONDS): SceneHold[] {
  const total = seconds * 1000;
  const active = spans
    .map(([a, b]): [number, number] => [Math.max(0, a), b < 0 ? total : Math.min(total, b)])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  if (!active.length) return [];
  const holds: SceneHold[] = [];
  let reach = active[0]![1];
  const push = (from: number, to: number) => {
    if (to - from >= minSeconds * 1000 - 1e-6) holds.push({ start: Math.round(from) / 1000, end: Math.round(to) / 1000 });
  };
  for (const [a, b] of active.slice(1)) {
    if (a > reach) push(reach, a);
    reach = Math.max(reach, b);
  }
  if (reach < total) push(reach, total);
  return holds;
}
