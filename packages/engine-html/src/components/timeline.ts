import type { TimelineProps } from '@renderweld/project-schema';
import { EASE_OUT, LINE, anim, esc, layoutOf, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/**
 * "timeline": an optional heading and 2-6 steps (a label such as a date, and
 * a title) on a line. A hairline track joins the dots; the steps rise in one
 * after another, and an accent line draws through them from the first dot to
 * the current one (`current`, default the last), each segment arriving as
 * the next step appears, so the line is the progress. Steps up to the current
 * one have accent dots; the current dot gets a ring as the line reaches it;
 * steps after it have hollow dots and muted text. Wide frames (layout
 * direction `row`) run the line across with the label and title under each
 * dot; square and tall frames run it down the left with the text beside the
 * dots. One fit-to-box block in em.
 */
export function timeline(props: TimelineProps, ctx: ComponentContext): ComponentDom {
  const n = props.steps.length;
  const cur = (props.current ?? n) - 1;
  const across = layoutOf(ctx).direction === 'row';
  const first = props.title ? 0.45 : 0.05;
  const gap = Math.min(0.8, Math.max(0.3, (ctx.seconds * 0.55 - first) / n));
  const k = timeScale(ctx, first + (n - 1) * gap + 0.6);
  const t = (i: number) => (first + i * gap) * k;
  const items = props.steps
    .map((s, i) => {
      const state = i < cur ? 'rfc-tl-past' : i === cur ? 'rfc-tl-now' : 'rfc-tl-next';
      // The segment to the next dot: a hairline track, and over it, up to the current step, the accent line.
      const seg =
        i === n - 1
          ? ''
          : `<span class="rfc-tl-seg"><span class="rfc-tl-track" style="animation:${anim('rfc-fade', 0.4 * k, EASE_OUT, t(i))}"></span>` +
            (i < cur ? `<span class="rfc-tl-fill" style="animation:${anim(across ? 'rfc-draw-x' : 'rfc-draw-y', gap * k, EASE_OUT, t(i) + 0.15 * k)}"></span>` : '') +
            '</span>';
      // The current dot's ring closes in as the line arrives.
      const ring = i === cur ? `<span class="rfc-tl-ring" style="animation:${anim('rfc-tl-ring', 0.5 * k, EASE_OUT, t(i) + 0.1 * k)}"></span>` : '';
      return (
        `<li class="${state}">${seg}` +
        `<span class="rfc-tl-dot" style="animation:${anim('rfc-tl-pop', 0.4 * k, EASE_OUT, t(i))}">${ring}</span>` +
        `<div class="rfc-tl-text" style="animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, t(i))}">` +
        `<div class="rfc-tl-label">${esc(s.label)}</div><div class="rfc-tl-name">${esc(s.title)}</div></div>` +
        '</li>'
      );
    })
    .join('');
  const body =
    '<div class="rfc-tl">' +
    (props.title ? `<h2 class="rfc-tl-title" data-rf-fit>${esc(props.title)}</h2>` : '') +
    `<div class="rfc-tl-fit" data-rf-fit data-rf-fit-tol=".05"><ol class="rfc-tl-list ${across ? 'rfc-tl-across' : 'rfc-tl-down'}" style="--rfc-n:${n}">${items}</ol></div>` +
    '</div>';
  const u = 'var(--rf-unit)';
  // Dot centre: .35em from the left of the step (across) or from the top of the label line (down).
  const css =
    `.rfc-tl-host .rfc-body{justify-content:center}` +
    `.rfc-tl{display:flex;flex-direction:column;justify-content:center;max-height:100%;min-height:0}` +
    `.rfc-tl>*{flex-shrink:0}` +
    `.rfc-tl-title{margin:0 0 calc(${u}*6);font-size:calc(${u}*8);line-height:1.08;font-weight:var(--rf-heading-weight);letter-spacing:-.015em;text-wrap:balance;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0)}}` +
    `.rfc-tl-fit{flex-shrink:1;min-height:0;font-size:calc(${u}*${across ? 4.6 : 5.6})}` +
    `.rfc-tl-list{list-style:none;margin:0;padding:0;display:grid}` +
    `.rfc-tl-list li{position:relative}` +
    `.rfc-tl-dot{position:absolute;width:.7em;height:.7em;border-radius:50%;background:var(--rf-accent)}` +
    `.rfc-tl-next .rfc-tl-dot{background:var(--rf-bg);border:max(1px,.08em) solid ${LINE}}` +
    `.rfc-tl-ring{position:absolute;inset:-.32em;border-radius:50%;border:max(1px,.08em) solid var(--rf-accent)}` +
    `.rfc-tl-seg{position:absolute}` +
    `.rfc-tl-track,.rfc-tl-fill{position:absolute;inset:0;border-radius:.05em}` +
    `.rfc-tl-track{background:${LINE}}` +
    `.rfc-tl-fill{background:var(--rf-accent)}` +
    `.rfc-tl-label{font-size:.78em;line-height:1.25;color:var(--rf-muted);font-variant-numeric:tabular-nums}` +
    `.rfc-tl-name{margin-top:.2em;line-height:1.22;font-weight:500;text-wrap:balance}` +
    `.rfc-tl-now .rfc-tl-name{font-weight:600}` +
    `.rfc-tl-next .rfc-tl-name{color:var(--rf-muted)}` +
    // Across: one column per step, the dot row between label and title; the segment runs from this dot to the next.
    `.rfc-tl-across{grid-template-columns:repeat(var(--rfc-n),minmax(min-content,1fr));column-gap:1.6em}` +
    `.rfc-tl-across li{padding-top:1.9em}` +
    `.rfc-tl-across .rfc-tl-dot{left:0;top:0}` +
    `.rfc-tl-across .rfc-tl-seg{left:.35em;top:.3em;height:.1em;width:calc(100% + 1.6em)}` +
    `.rfc-tl-across .rfc-tl-fill{transform-origin:0 50%}` +
    `.rfc-tl-across .rfc-tl-label{margin-bottom:.1em}` +
    // Down: one row per step, the dot beside the label; the segment runs down to the next dot.
    `.rfc-tl-down{row-gap:1.3em}` +
    `.rfc-tl-down li{padding-left:1.7em}` +
    `.rfc-tl-down .rfc-tl-dot{left:0;top:.14em}` +
    `.rfc-tl-down .rfc-tl-seg{left:.3em;top:.49em;width:.1em;height:calc(100% + 1.3em)}` +
    `.rfc-tl-down .rfc-tl-fill{transform-origin:50% 0}` +
    `@keyframes rfc-tl-pop{from{opacity:0;transform:scale(.4)}to{opacity:1;transform:none}}` +
    `@keyframes rfc-tl-ring{from{opacity:0;transform:scale(1.6)}to{opacity:1;transform:none}}` +
    `@keyframes rfc-draw-y{from{transform:scaleY(0)}to{transform:none}}@keyframes rfc-draw-x{from{transform:scaleX(0)}to{transform:none}}`;
  return shell('rfc-tl-host', props, ctx, body, css);
}
