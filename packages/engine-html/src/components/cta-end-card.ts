import type { CtaEndCardProps } from '@renderweld/project-schema';
import { EASE_OUT, anim, esc, layoutOf, px, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/**
 * "cta-end-card": the closing card. An optional logo (`mark`, an image asset
 * drawn in the card, left aligned, `size` units tall), the headline, and the
 * action line (a URL, a handle or a place, printed as written) with an accent
 * rule that draws under it: the card's one accent element. Left aligned and
 * vertically centred in the content safe area; on wide frames the headline's
 * line length is capped. The headline and the action shrink to fit; the
 * action stays on one line.
 */
export function ctaEndCard(props: CtaEndCardProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const k = timeScale(ctx, 1.3);
  const markUrl = props.mark ? ctx.media?.image?.(props.mark.asset) : undefined;
  const body =
    '<div class="rfc-cta">' +
    (props.mark && markUrl ? `<img class="rfc-cta-mark" src="${esc(markUrl)}" alt="" style="height:calc(var(--rf-unit)*${props.mark.size})">` : '') +
    `<h2 class="rfc-cta-head" data-rf-fit data-rf-fit-min="${Math.floor(l.unit * 3)}">${esc(props.headline)}</h2>` +
    `<div class="rfc-cta-action" data-rf-fit data-rf-fit-min="${Math.floor(l.unit * 2)}"><span>${esc(props.action)}</span></div>` +
    '<div class="rfc-cta-rule"></div>' +
    '</div>';
  const u = 'var(--rf-unit)';
  const measure = l.direction === 'row' ? `max-width:${px(130 * l.unit)};` : '';
  const css =
    `.rfc-cta-host .rfc-body{justify-content:center}` +
    `.rfc-cta{display:flex;flex-direction:column;align-items:flex-start;max-height:100%;min-height:0;${measure}}` +
    `.rfc-cta>*{flex-shrink:0;max-width:100%}` +
    `.rfc-cta-mark{display:block;max-width:calc(${u}*60);margin-bottom:calc(${u}*6);object-fit:contain;object-position:left center;animation:${anim('rfc-fade', 0.5 * k, EASE_OUT, 0)}}` +
    `.rfc-cta-head{flex-shrink:1;min-height:0;width:100%;margin:0;font-size:calc(${u}*${l.direction === 'row' ? 11 : 10});line-height:1.08;font-weight:var(--rf-heading-weight);letter-spacing:-.02em;text-wrap:balance;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0.1 * k)}}` +
    `.rfc-cta-action{width:100%;margin-top:calc(${u}*6);white-space:nowrap;font-size:calc(${u}*6);line-height:1.2;font-weight:500;font-variant-numeric:tabular-nums;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0.4 * k)}}` +
    `.rfc-cta-rule{width:calc(${u}*14);height:calc(${u}*.8);margin-top:calc(${u}*2.4);border-radius:calc(${u}*.4);background:var(--rf-accent);transform-origin:0 50%;animation:${anim('rfc-grow', 0.7 * k, EASE_OUT, 0.6 * k)}}` +
    `@keyframes rfc-grow{from{transform:scaleX(0)}to{transform:none}}`;
  return shell('rfc-cta-host', props, ctx, body, css);
}
