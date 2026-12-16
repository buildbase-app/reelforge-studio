import type { FrameLayout } from '@renderweld/project-schema';
import { EASE_OUT, anim, esc } from './shared';

/**
 * Shared parts of the chart templates (#382, data input from #437): the
 * frame (title on top, the plot filling the rest of the safe area, the source
 * small underneath) and round axis ticks. Charts follow the theme: marks in
 * the accent, a muted tone for marks that are not the story, gridlines a step
 * off the background, and text always in the text tokens.
 */

/** A mark that is not the story: the muted tone, pulled towards the background. */
export const QUIET = 'color-mix(in srgb,var(--rf-muted) 55%,var(--rf-bg))';
/** Gridlines and baselines: a hairline step off the background. */
export const GRID = 'color-mix(in srgb,var(--rf-text) 16%,var(--rf-bg))';

/** About `count` round tick values spanning [lo, hi] (1, 2, 2.5 or 5 times a power of ten). */
export function niceTicks(lo: number, hi: number, count = 4): number[] {
  if (hi === lo) {
    const pad = Math.abs(hi) || 1;
    lo -= pad / 2;
    hi += pad / 2;
  }
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const start = Math.floor(lo / step) * step;
  const ticks: number[] = [];
  for (let v = start; v < hi + step * 0.999; v += step) ticks.push(Math.round(v / step) * step || 0);
  return ticks;
}

/** The chart frame: title, plot (flex 1), source; `cls` names the template. */
export function chartFrame(cls: string, title: string | undefined, source: string | undefined, plot: string, k: number): { body: string; css: string } {
  const u = 'var(--rf-unit)';
  return {
    body:
      `<div class="rfc-ch ${cls}">` +
      (title ? `<h2 class="rfc-ch-title" data-rf-fit>${esc(title)}</h2>` : '') +
      plot +
      (source ? `<div class="rfc-ch-source" data-rf-fit>${esc(source)}</div>` : '') +
      '</div>',
    css:
      `.rfc-ch{display:flex;flex-direction:column;height:100%;min-height:0}` +
      `.rfc-ch>*{flex-shrink:0;max-width:100%}` +
      `.rfc-ch-title{margin:0 0 calc(${u}*4);font-size:calc(${u}*7);line-height:1.1;font-weight:var(--rf-heading-weight);letter-spacing:-.015em;text-wrap:balance;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0)}}` +
      `.rfc-ch-source{margin-top:calc(${u}*2.5);font-size:calc(${u}*3);line-height:1.3;color:var(--rf-muted);animation:${anim('rfc-fade', 0.5 * k, EASE_OUT, 0.3 * k)}}`,
  };
}

/** Rough width of `s` in em at the chart's type (tabular digits are 0.6 em); used to reserve room for labels. */
export const textEm = (s: string) => [...s].length * 0.62 + 0.4;

/** Layout share helpers. */
export const isTall = (l: FrameLayout) => l.aspect < 0.7;
