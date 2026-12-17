import type { TitleOverMediaProps } from '@renderweld/project-schema';
import { EASE_OUT, anim, esc, layoutOf, px, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/**
 * "title-over-media": a headline and an optional subline over the scene's
 * picture or clip (`media`, drawn by the shell like every template's
 * background). The text sits at the bottom of the content safe area, left
 * aligned, in a box at most 60 % of the safe area's height that it is fitted
 * to. Behind the text, a scrim of the background colour at `scrim` opacity
 * runs the full width of the frame, from below its bottom edge (the exit lifts
 * the body by 2 units) to 6 units above the text's own top, then fades out over
 * 14 units more. The validator checks the text colour against the scrim over a
 * white or black picture (`readabilityWarnings`). Because the scrim follows the
 * fitted text, a short title dims only the bottom of the picture.
 * A short accent rule draws above the headline: the card's one accent element.
 */
export function titleOverMedia(props: TitleOverMediaProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const across = l.direction === 'row';
  const k = timeScale(ctx, 1.2);
  const boxMax = l.box.height * 0.6;
  const tone = `color-mix(in srgb,var(--rf-bg) ${Math.round(props.scrim * 100)}%,transparent)`;
  const body =
    // The wrapper carries the scrim (::before), so the fitted box measures only its text.
    '<div class="rfc-tm-wrap">' +
    `<div class="rfc-tm" data-rf-fit data-rf-fit-tol=".05" data-rf-fit-min="${Math.floor(l.unit * 2.4)}">` +
    '<div class="rfc-tm-rule"></div>' +
    `<h1 class="rfc-tm-head">${esc(props.headline)}</h1>` +
    (props.subline ? `<p class="rfc-tm-sub">${esc(props.subline)}</p>` : '') +
    '</div></div>';
  const u = 'var(--rf-unit)';
  // From the wrapper (the content safe area's width, at its bottom) out to the frame's edges.
  const left = l.box.x;
  const right = ctx.width - l.box.x - l.box.width;
  const below = ctx.height - l.box.y - l.box.height;
  const css =
    `.rfc-tm-host .rfc-body{justify-content:flex-end}` +
    `.rfc-tm-wrap{position:relative;min-height:0}` +
    `.rfc-tm-wrap::before{content:'';position:absolute;z-index:-1;left:${px(-left)};right:${px(-right)};top:calc(${u}*-20);bottom:calc(${px(-below)} - ${u}*3);` +
    // The scrim is part of the picture from the first frame: fading it in would darken the frame as the text brightens it.
    `background:linear-gradient(to bottom,transparent 0,${tone} calc(${u}*14),${tone} 100%)}` +
    `.rfc-tm{max-height:${px(boxMax)};min-height:0;${across ? `max-width:${px(120 * l.unit)};` : ''}font-size:calc(${u}*${across ? 9 : 9.5})}` +
    `.rfc-tm-rule{width:1.2em;height:max(2px,.07em);margin-bottom:.45em;border-radius:.035em;background:var(--rf-accent);transform-origin:0 50%;animation:${anim('rfc-grow', 0.6 * k, EASE_OUT, 0.1 * k)}}` +
    // The bottom padding holds the descenders of a tight last line, so a short title is not shrunk to fit them.
    `.rfc-tm-head{margin:0;padding-bottom:.1em;font-size:1em;line-height:1.06;font-weight:var(--rf-heading-weight);letter-spacing:-.02em;text-wrap:balance;animation:${anim('rfc-rise', 0.7 * k, EASE_OUT, 0.2 * k)}}` +
    `.rfc-tm-sub{margin:.45em 0 0;font-size:.5em;line-height:1.3;text-wrap:pretty;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0.45 * k)}}` +
    `@keyframes rfc-grow{from{transform:scaleX(0)}to{transform:none}}`;
  return shell('rfc-tm-host', props, ctx, body, css);
}
