import type { FeatureCardProps } from '@renderweld/project-schema';
import { EASE_OUT, LINE, anim, esc, layoutOf, px, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/**
 * "feature-card": one product feature. An optional kicker (muted), the title,
 * a short accent rule (the card's one accent element) and 1-3 points, each on
 * a hairline, revealed in order. With a picture (`image`, placed by the card,
 * D-156) the picture takes the larger share: beside the text on wide frames
 * (layout direction `row`), above it on square and tall ones, in a box of its
 * own aspect (kept between 3:4 and 2:1, so `cover` crops only an extreme
 * shape and `contain` letterboxes it on the surface tone); it opens with a
 * wipe from the bottom while it settles from a slightly larger scale. Without
 * one the text sits alone, left aligned and vertically centred, its measure
 * capped on wide frames. The text block shrinks to fit.
 */
export function featureCard(props: FeatureCardProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const across = l.direction === 'row';
  const url = props.image ? ctx.media?.image?.(props.image.asset) : undefined;
  const pic = Boolean(props.image && url);
  // The picture's box takes its aspect (4:3 when unknown), kept between 3:4 and 2:1 so neither side of the card starves.
  const size = url && props.image ? ctx.media?.size?.(props.image.asset) : undefined;
  const aspect = Math.min(2, Math.max(0.75, size && size.width > 0 && size.height > 0 ? size.width / size.height : 4 / 3));
  const n = props.points.length;
  // The text follows the picture when there is one.
  const t0 = pic ? 0.25 : 0;
  const pointAt = (i: number) => t0 + 0.6 + i * 0.18;
  const k = timeScale(ctx, pointAt(n - 1) + 0.6);
  const picture =
    pic && props.image
      ? `<div class="rfc-fc-pic" style="aspect-ratio:${Math.round(aspect * 10000) / 10000};animation:${anim('rfc-fc-wipe', 0.9 * k, EASE_OUT, 0)}">` +
        `<img src="${esc(url!)}" alt="" style="object-fit:${props.image.fit};object-position:${props.image.focus?.x ?? 50}% ${props.image.focus?.y ?? 50}%;animation:${anim('rfc-fc-settle', 1.3 * k, EASE_OUT, 0)}">` +
        '</div>'
      : '';
  const text =
    `<div class="rfc-fc-text" data-rf-fit data-rf-fit-tol=".05" data-rf-fit-min="${Math.floor(l.unit * 2.4)}">` +
    (props.kicker ? `<div class="rfc-fc-kicker">${esc(props.kicker)}</div>` : '') +
    `<h2 class="rfc-fc-title">${esc(props.title)}</h2>` +
    `<div class="rfc-fc-rule"></div>` +
    '<ul>' +
    props.points.map((p, i) => `<li style="animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, pointAt(i) * k)}">${esc(p)}</li>`).join('') +
    '</ul></div>';
  const mode = pic ? (across ? 'rfc-fc-across' : 'rfc-fc-down') : 'rfc-fc-solo';
  const body = `<div class="rfc-fc ${mode}">${picture}${text}</div>`;
  const u = 'var(--rf-unit)';
  const radius = `calc(var(--rf-radius)*${u}*.8)`;
  const css =
    `.rfc-fc-host .rfc-body{justify-content:center}` +
    `.rfc-fc{display:flex;min-height:0;max-height:100%}` +
    `.rfc-fc-text{display:flex;flex-direction:column;justify-content:safe center;min-width:0;min-height:0;font-size:calc(${u}*${across ? 4.8 : 5})}` +
    `.rfc-fc-kicker{margin-bottom:.5em;font-size:.9em;line-height:1.3;color:var(--rf-muted);animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, (t0 + 0.05) * k)}}` +
    `.rfc-fc-title{margin:0;font-size:1.75em;line-height:1.08;font-weight:var(--rf-heading-weight);letter-spacing:-.015em;text-wrap:balance;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, (t0 + 0.15) * k)}}` +
    `.rfc-fc-rule{flex-shrink:0;width:3em;height:max(2px,.16em);margin:.8em 0 .4em;border-radius:.08em;background:var(--rf-accent);transform-origin:0 50%;animation:${anim('rfc-grow', 0.6 * k, EASE_OUT, (t0 + 0.4) * k)}}` +
    `.rfc-fc-text ul{list-style:none;margin:0;padding:0}` +
    `.rfc-fc-text li{padding:.5em 0;border-bottom:max(1px,calc(${u}*.15)) solid ${LINE};line-height:1.3;text-wrap:pretty}` +
    `.rfc-fc-text li:last-child{border-bottom:0}` +
    `.rfc-fc-pic{position:relative;overflow:hidden;border-radius:${radius};background:var(--rf-surface)}` +
    `.rfc-fc-pic img{position:absolute;inset:0;width:100%;height:100%;display:block}` +
    // Alone: the text block at a readable measure.
    `.rfc-fc-solo .rfc-fc-text{${across ? `max-width:${px(120 * l.unit)};` : ''}font-size:calc(${u}*${across ? 5.4 : 5.6})}` +
    // Beside: the picture 55 % wide (less if it would be taller than the safe area), the text beside it, centred.
    `.rfc-fc-across{flex-direction:row;align-items:center;gap:calc(${u}*7);height:100%}` +
    `.rfc-fc-across .rfc-fc-pic{flex:0 1 55%;max-height:100%}` +
    `.rfc-fc-across .rfc-fc-text{flex:1 1 0;align-self:stretch}` +
    // Above: the picture at most 36 % of the safe area's height (full width if it is wide enough), left aligned with the text.
    `.rfc-fc-down{flex-direction:column;align-items:flex-start;gap:calc(${u}*5)}` +
    `.rfc-fc-down .rfc-fc-pic{flex:0 0 auto;width:min(100%,${px(l.box.height * 0.36 * aspect)})}` +
    `.rfc-fc-down .rfc-fc-text{flex:0 1 auto;align-self:stretch;justify-content:flex-start}` +
    `@keyframes rfc-fc-wipe{from{clip-path:inset(100% 0 0 0)}to{clip-path:inset(0 0 0 0)}}` +
    `@keyframes rfc-fc-settle{from{transform:scale(1.06)}to{transform:none}}` +
    `@keyframes rfc-grow{from{transform:scaleX(0)}to{transform:none}}`;
  return shell('rfc-fc-host', props, ctx, body, css);
}
