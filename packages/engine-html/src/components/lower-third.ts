import type { LowerThirdProps } from '@renderweld/project-schema';
import { EASE_OUT, anim, esc, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/**
 * "lower-third": a surface plate in a bottom corner of the content safe area
 * (the sizes of the layout templates' lower third, `lowerThirdBox`: name 6
 * units, title 4.2, padding 2.4, bar 1, at most 110 units wide). The accent
 * bar draws up, the plate wipes open from it, the name and title rise in.
 * The name stays on one line and shrinks to fit the plate; the title wraps.
 */
export function lowerThird(props: LowerThirdProps, ctx: ComponentContext): ComponentDom {
  const k = timeScale(ctx, 0.95);
  const right = props.align === 'right';
  const body =
    `<div class="rfc-lt${right ? ' rfc-lt-right' : ''}">` +
    '<div class="rfc-lt-bar"></div>' +
    '<div class="rfc-lt-text" data-rf-fit data-rf-fit-tol="0">' +
    `<div class="rfc-lt-name">${esc(props.name)}</div>` +
    (props.title ? `<div class="rfc-lt-title">${esc(props.title)}</div>` : '') +
    '</div></div>';
  const u = 'var(--rf-unit)';
  const css =
    `.rfc-lt-host .rfc-body{justify-content:flex-end;align-items:flex-start}` +
    `.rfc-lt-host.rfc-right .rfc-body{align-items:flex-end}` +
    `.rfc-lt{display:flex;align-items:stretch;max-width:min(100%,calc(${u}*110));background:var(--rf-surface);overflow:hidden;border-radius:calc(var(--rf-radius)*${u}*.8);` +
    `animation:${anim('rfc-lt-open', 0.55 * k, EASE_OUT, 0.15 * k)}}` +
    `.rfc-lt-right{flex-direction:row-reverse;text-align:right;animation-name:rfc-lt-open-r}` +
    `.rfc-lt-bar{flex:0 0 auto;width:${u};background:var(--rf-accent);transform-origin:50% 100%;animation:${anim('rfc-lt-bar', 0.4 * k, EASE_OUT, 0)}}` +
    // Margins, not padding: the fit script reads the block's scroll width, and padding would hide a name that overflows into it.
    `.rfc-lt-text{flex:0 1 auto;min-width:0;margin:calc(${u}*2.4) calc(${u}*3.2);font-size:calc(${u}*6)}` +
    `.rfc-lt-name{white-space:nowrap;line-height:1.12;font-weight:var(--rf-heading-weight);letter-spacing:-.01em;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0.3 * k)}}` +
    `.rfc-lt-title{margin-top:.12em;font-size:.7em;line-height:1.3;color:var(--rf-muted);text-wrap:pretty;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0.42 * k)}}` +
    `@keyframes rfc-lt-bar{from{transform:scaleY(0)}to{transform:none}}` +
    `@keyframes rfc-lt-open{from{clip-path:inset(0 calc(100% - ${u}) 0 0 round calc(var(--rf-radius)*${u}*.8))}to{clip-path:inset(0 0 0 0 round calc(var(--rf-radius)*${u}*.8))}}` +
    `@keyframes rfc-lt-open-r{from{clip-path:inset(0 0 0 calc(100% - ${u}) round calc(var(--rf-radius)*${u}*.8))}to{clip-path:inset(0 0 0 0 round calc(var(--rf-radius)*${u}*.8))}}`;
  return shell(`rfc-lt-host${right ? ' rfc-right' : ''}`, props, ctx, body, css);
}
