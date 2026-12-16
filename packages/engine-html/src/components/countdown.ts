import type { CountdownProps } from '@renderweld/project-schema';
import { EASE_OUT, LINE, anim, esc, layoutOf, s3, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/**
 * "countdown": counts down from `from` whole seconds. Each value is its own
 * cell, all stacked in one place and hidden; cell i is shown by a one-second
 * animation that starts at second i of the scene, so the number changes on
 * whole seconds of scene time, exactly, at any fps (no wall clock, no script).
 * At `from` seconds the last cell (0, or `label`) stays. An accent rule under
 * the number runs down linearly over the count. These clock-driven
 * animations are not entrances: they keep real seconds whatever the theme's
 * motionSpeed, and only the caption, number and rule entrances scale with it.
 * Left aligned in the content safe area; the number stays on one line and
 * shrinks to fit (the widest cell sets its size).
 */
export function countdown(props: CountdownProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const n = props.from;
  const k = timeScale(ctx, 0.8);
  /** A clock animation: real seconds from the start of the scene, holding its end only when told to. */
  const clock = (name: string, dur: number, ease: string, at: number, hold: boolean) => `${name} ${s3(dur)} ${ease} ${s3(at)}${hold ? ' forwards' : ''}`;
  const cells = Array.from({ length: n }, (_, i) => `<span class="rfc-cd-cell" style="animation:${clock('rfc-cd-on', 1, 'linear', i, false)}">${n - i}</span>`);
  const end = props.label
    ? `<span class="rfc-cd-cell rfc-cd-label" style="animation:${clock('rfc-cd-on', 1, 'linear', n, true)},${clock('rfc-rise', 0.5, EASE_OUT, n, true)}">${esc(props.label)}</span>`
    : `<span class="rfc-cd-cell" style="animation:${clock('rfc-cd-on', 1, 'linear', n, true)}">0</span>`;
  const body =
    '<div class="rfc-cd">' +
    (props.caption ? `<div class="rfc-cd-caption" data-rf-fit>${esc(props.caption)}</div>` : '') +
    `<div class="rfc-cd-num" data-rf-fit data-rf-fit-min="${Math.floor(l.unit * 6)}">${cells.join('')}${end}</div>` +
    `<div class="rfc-cd-rule"><span class="rfc-cd-run" style="animation:${clock('rfc-cd-run', n, 'linear', 0, true)}"></span></div>` +
    '</div>';
  const u = 'var(--rf-unit)';
  const css =
    `.rfc-cd-host .rfc-body{justify-content:center}` +
    `.rfc-cd{display:flex;flex-direction:column;align-items:flex-start;max-height:100%}` +
    `.rfc-cd>*{flex-shrink:0;max-width:100%}` +
    `.rfc-cd-caption{width:100%;margin-bottom:calc(${u}*2);font-size:calc(${u}*5.2);line-height:1.25;color:var(--rf-muted);text-wrap:balance;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0)}}` +
    // Every cell in one grid cell: the block is as wide as the widest value, so nothing moves when the number changes.
    `.rfc-cd-num{display:grid;width:100%;white-space:nowrap;font-size:calc(${u}*${l.direction === 'row' ? 34 : 30});line-height:1.05;font-weight:var(--rf-heading-weight);letter-spacing:-.03em;font-variant-numeric:tabular-nums lining-nums;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0.1 * k)}}` +
    `.rfc-cd-cell{grid-area:1/1;visibility:hidden}` +
    `.rfc-cd-label{align-self:center;font-size:.42em;line-height:1.1;letter-spacing:-.015em}` +
    `.rfc-cd-rule{position:relative;width:min(100%,calc(${u}*48));height:max(2px,calc(${u}*.8));margin-top:calc(${u}*3);border-radius:calc(${u}*.4);background:${LINE};transform-origin:0 50%;animation:${anim('rfc-grow', 0.6 * k, EASE_OUT, 0.1 * k)}}` +
    `.rfc-cd-run{position:absolute;inset:0;border-radius:inherit;background:var(--rf-accent);transform-origin:0 50%}` +
    `@keyframes rfc-cd-on{from,to{visibility:visible}}` +
    `@keyframes rfc-cd-run{from{transform:none}to{transform:scaleX(0)}}` +
    `@keyframes rfc-grow{from{transform:scaleX(0)}to{transform:none}}`;
  return shell('rfc-cd-host', props, ctx, body, css);
}
