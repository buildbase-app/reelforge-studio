import type { LogoRevealProps } from '@renderweld/project-schema';
import { EASE_OUT, anim, esc, layoutOf, px, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/**
 * "logo-reveal": a brand logo (`mark`, placed by the template, D-156) centred
 * in the content safe area. A mask opens from the logo's vertical middle line
 * outwards while the logo settles from 106 % to its size; then a short accent
 * rule (the card's one accent element) draws out from the centre under it,
 * and the optional tagline rises in. Nothing spins, glows or loops.
 *
 * The logo's box is `size` units tall at the picture's own aspect, narrowed to the safe area's
 * width when the logo is wide (its height then follows), so the rule sits
 * right under the drawn logo. Without the picture's size the box
 * is `size` units tall and the picture is contained in it.
 */
export function logoReveal(props: LogoRevealProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const k = timeScale(ctx, 1.5);
  const url = ctx.media?.image?.(props.mark.asset);
  const size = url ? ctx.media?.size?.(props.mark.asset) : undefined;
  const aspect = size && size.width > 0 && size.height > 0 ? Math.round((size.width / size.height) * 10000) / 10000 : undefined;
  const u = 'var(--rf-unit)';
  // `size` is at most 60 units: with the rule and two lines of tagline (26 units) it fits the 90-unit-tall safe area.
  const tall = props.mark.size * l.unit;
  const box = aspect ? `aspect-ratio:${aspect};width:min(100%,${px(tall * aspect)})` : `width:100%;height:${px(tall)}`;
  const body =
    '<div class="rfc-lr">' +
    `<div class="rfc-lr-mark" style="${box}">` +
    (url ? `<img src="${esc(url)}" alt="" style="animation:${anim('rfc-lr-settle', 1.4 * k, EASE_OUT, 0)}">` : '') +
    '</div>' +
    `<div class="rfc-lr-rule" style="animation:${anim('rfc-lr-grow', 0.6 * k, EASE_OUT, 0.55 * k)}"></div>` +
    (props.tagline ? `<div class="rfc-lr-tag" data-rf-fit data-rf-fit-min="${Math.floor(l.unit * 2.4)}" style="animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0.75 * k)}">${esc(props.tagline)}</div>` : '') +
    '</div>';
  const css =
    `.rfc-lr-host .rfc-body{justify-content:center;align-items:center}` +
    `.rfc-lr{display:flex;flex-direction:column;align-items:center;width:100%;max-height:100%;min-height:0;text-align:center}` +
    `.rfc-lr>*{flex-shrink:0;max-width:100%}` +
    `.rfc-lr-mark{position:relative;min-height:0;animation:${anim('rfc-lr-open', 0.9 * k, EASE_OUT, 0)}}` +
    `.rfc-lr-mark img{position:absolute;inset:0;width:100%;height:100%;display:block;object-fit:contain}` +
    `.rfc-lr-rule{width:calc(${u}*12);height:max(2px,calc(${u}*.6));margin-top:calc(${u}*6);border-radius:calc(${u}*.3);background:var(--rf-accent)}` +
    `.rfc-lr-tag{flex-shrink:1;min-height:0;width:100%;margin-top:calc(${u}*4);font-size:calc(${u}*${l.direction === 'row' ? 5.6 : 6});line-height:1.25;color:var(--rf-muted);text-wrap:balance}` +
    `@keyframes rfc-lr-open{from{clip-path:inset(0 50% 0 50%)}to{clip-path:inset(0 0 0 0)}}` +
    `@keyframes rfc-lr-settle{from{transform:scale(1.06)}to{transform:none}}` +
    `@keyframes rfc-lr-grow{from{transform:scaleX(0)}to{transform:none}}`;
  return shell('rfc-lr-host', props, ctx, body, css);
}
