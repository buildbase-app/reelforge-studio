import type { SectionDividerProps } from '@renderweld/project-schema';
import { EASE_OUT, LINE, anim, esc, layoutOf, px, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/**
 * "section-divider": a chapter card. The section number is set large in the
 * accent (the card's one accent element), a hairline draws beside it, then
 * the kicker and the title rise in. Wide frames (layout direction `row`) put
 * the number on the left and the text on the right of a vertical hairline;
 * square and tall frames stack them, the hairline across under the number.
 * The number stays on one line and the title shrinks to fit.
 */
export function sectionDivider(props: SectionDividerProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const across = l.direction === 'row';
  const k = timeScale(ctx, 1.1);
  const body =
    `<div class="rfc-sd ${across ? 'rfc-sd-across' : 'rfc-sd-down'}">` +
    `<div class="rfc-sd-num" data-rf-fit data-rf-fit-min="${Math.floor(l.unit * 6)}">${esc(props.number)}</div>` +
    '<div class="rfc-sd-rule"></div>' +
    '<div class="rfc-sd-text">' +
    (props.kicker ? `<div class="rfc-sd-kicker" data-rf-fit>${esc(props.kicker)}</div>` : '') +
    `<h2 class="rfc-sd-title" data-rf-fit data-rf-fit-min="${Math.floor(l.unit * 3)}">${esc(props.title)}</h2>` +
    '</div></div>';
  const u = 'var(--rf-unit)';
  const css =
    `.rfc-sd-host .rfc-body{justify-content:center}` +
    `.rfc-sd{display:grid;max-height:100%;min-height:0}` +
    `.rfc-sd-num{white-space:nowrap;font-size:calc(${u}*${across ? 30 : 26});line-height:1;font-weight:var(--rf-heading-weight);letter-spacing:-.03em;color:var(--rf-accent);font-variant-numeric:tabular-nums lining-nums;animation:${anim('rfc-rise', 0.7 * k, EASE_OUT, 0.05 * k)}}` +
    `.rfc-sd-rule{background:${LINE}}` +
    `.rfc-sd-text{min-width:0;min-height:0;display:flex;flex-direction:column;justify-content:center}` +
    `.rfc-sd-kicker{margin-bottom:calc(${u}*1.6);font-size:calc(${u}*4.6);line-height:1.3;color:var(--rf-muted);animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0.35 * k)}}` +
    `.rfc-sd-title{margin:0;min-height:0;font-size:calc(${u}*${across ? 8.5 : 9});line-height:1.08;font-weight:var(--rf-heading-weight);letter-spacing:-.015em;text-wrap:balance;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0.45 * k)}}` +
    // Across: number | hairline | text, the hairline as tall as the number.
    `.rfc-sd-across{grid-template-columns:auto max(1px,calc(${u}*.2)) minmax(0,${px(110 * l.unit)});column-gap:calc(${u}*6);align-items:center}` +
    `.rfc-sd-across .rfc-sd-rule{align-self:stretch;transform-origin:50% 0;animation:${anim('rfc-draw-y', 0.8 * k, EASE_OUT, 0.15 * k)}}` +
    // Down: number, then the hairline across the safe area, then the text.
    `.rfc-sd-down{grid-template-columns:minmax(0,1fr);row-gap:calc(${u}*4)}` +
    `.rfc-sd-down .rfc-sd-rule{height:max(1px,calc(${u}*.2));transform-origin:0 50%;animation:${anim('rfc-draw-x', 0.8 * k, EASE_OUT, 0.15 * k)}}` +
    `@keyframes rfc-draw-y{from{transform:scaleY(0)}to{transform:none}}@keyframes rfc-draw-x{from{transform:scaleX(0)}to{transform:none}}`;
  return shell('rfc-sd-host', props, ctx, body, css);
}
