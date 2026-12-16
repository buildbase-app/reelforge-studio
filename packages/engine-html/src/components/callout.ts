import type { CalloutProps } from '@renderweld/project-schema';
import { EASE_OUT, LINE, anim, esc, layoutOf, px, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/**
 * "callout": a screenshot (placed by the template, D-156) with 1-3 numbered
 * points on it. The screenshot is drawn whole, as large as its stage allows:
 * a size container (the row of picture and list on wide frames, the stage
 * above the list on square and tall ones) sets the picture's box to the
 * largest width that fits, at the picture's own aspect,
 * so the callouts, positioned in percent of that box, land on the picture's
 * own pixels at every frame shape. The stage keeps a margin of a ring's
 * radius, so a ring on the picture's edge stays in the safe area.
 *
 * Each point gets an accent ring centred on it (hollow, so the point itself
 * stays visible, with a background-coloured edge that reads on any picture)
 * and its number in a small accent disc set diagonally off the ring towards
 * the middle of the picture, so it stays on the picture and off the point.
 * The labels are a numbered list beside the stage on wide frames (layout
 * direction `row`) and under it on square and tall ones: no label is drawn on
 * the picture. The rings settle in order, each with its list item.
 */
export function callout(props: CalloutProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const across = l.direction === 'row';
  const url = ctx.media?.image?.(props.screenshot.asset);
  const size = url ? ctx.media?.size?.(props.screenshot.asset) : undefined;
  // Without a staged picture (a builder call with no renderer) the box keeps a screen's 16:10.
  const aspect = size && size.width > 0 && size.height > 0 ? size.width / size.height : 16 / 10;
  const n = props.callouts.length;
  const shotAt = props.title ? 0.3 : 0;
  const markAt = (i: number) => shotAt + 0.75 + i * 0.55;
  const k = timeScale(ctx, markAt(n - 1) + 0.7);
  const marks = props.callouts
    .map((c, i) => {
      // The number sits off the ring towards the middle of the picture.
      const side = `${c.x > 50 ? 'right' : 'left'}:100%;${c.y > 50 ? 'bottom' : 'top'}:100%`;
      return (
        `<div class="rfc-co-mark" style="left:${c.x}%;top:${c.y}%">` +
        `<span class="rfc-co-ring" style="animation:${anim('rfc-co-ring', 0.6 * k, EASE_OUT, markAt(i) * k)}"></span>` +
        `<span class="rfc-co-num" style="${side};animation:${anim('rfc-fade', 0.4 * k, EASE_OUT, (markAt(i) + 0.15) * k)}">${i + 1}</span>` +
        '</div>'
      );
    })
    .join('');
  const key =
    `<ol class="rfc-co-key" data-rf-fit data-rf-fit-min="${Math.floor(l.unit * 2.4)}">` +
    props.callouts.map((c, i) => `<li style="animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, (markAt(i) + 0.1) * k)}"><span class="rfc-co-n">${i + 1}</span><span>${esc(c.label)}</span></li>`).join('') +
    '</ol>';
  const body =
    `<div class="rfc-co ${across ? 'rfc-co-across' : 'rfc-co-down'}">` +
    (props.title ? `<h2 class="rfc-co-title" data-rf-fit>${esc(props.title)}</h2>` : '') +
    '<div class="rfc-co-main"><div class="rfc-co-stage">' +
    `<div class="rfc-co-shot" style="--rfc-ar:${Math.round(aspect * 10000) / 10000}">` +
    (url ? `<img src="${esc(url)}" alt="">` : '') +
    marks +
    '</div></div>' +
    key +
    '</div></div>';
  const u = 'var(--rf-unit)';
  const pad = `calc(${u}*3.6)`; // a ring's radius and edge: a ring on the picture's edge stays in the safe area
  const keyWidth = px(Math.min(64, 0.3 * (l.box.width / l.unit)) * l.unit);
  const gap = `calc(${u}*4)`;
  const css =
    `.rfc-co{display:flex;flex-direction:column;height:100%;min-height:0}` +
    // Title and list start where the picture does, inside the stage's margin.
    `.rfc-co-title{flex-shrink:0;margin:0 0 calc(${u}*3);padding-left:${pad};font-size:calc(${u}*${across ? 7 : 6.4});line-height:1.1;font-weight:var(--rf-heading-weight);letter-spacing:-.015em;text-wrap:balance;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0)}}` +
    `.rfc-co-main{flex:1 1 0;min-height:0;display:flex}` +
    `.rfc-co-stage{min-width:0;min-height:0;padding:${pad};display:flex;align-items:center}` +
    `.rfc-co-shot{position:relative;flex:0 0 auto;aspect-ratio:var(--rfc-ar);max-width:100%;border-radius:calc(var(--rf-radius)*${u}*.5);background:var(--rf-surface);box-shadow:0 0 0 max(1px,calc(${u}*.15)) ${LINE};animation:${anim('rfc-co-in', 0.7 * k, EASE_OUT, shotAt * k)}}` +
    `.rfc-co-shot img{position:absolute;inset:0;width:100%;height:100%;display:block;object-fit:fill;border-radius:inherit}` +
    `.rfc-co-mark{position:absolute;width:0;height:0}` +
    // The ring: an accent circle, its inside left clear, edged in the background colour on both sides.
    `.rfc-co-ring{position:absolute;left:calc(${u}*-3.2);top:calc(${u}*-3.2);width:calc(${u}*6.4);height:calc(${u}*6.4);box-sizing:border-box;border-radius:50%;` +
    `border:max(2px,calc(${u}*.55)) solid var(--rf-accent);box-shadow:0 0 0 max(1px,calc(${u}*.25)) var(--rf-bg),inset 0 0 0 max(1px,calc(${u}*.25)) var(--rf-bg)}` +
    `.rfc-co-num{position:absolute;margin:calc(${u}*2.24);width:calc(${u}*4.4);height:calc(${u}*4.4);border-radius:50%;display:flex;align-items:center;justify-content:center;` +
    `background:var(--rf-accent);color:var(--rf-bg);font-size:calc(${u}*2.8);line-height:1;font-weight:600;font-variant-numeric:tabular-nums}` +
    `.rfc-co-key{list-style:none;margin:0;padding:0;min-width:0;min-height:0;max-height:100%;display:flex;flex-direction:column;justify-content:safe center;gap:.7em}` +
    `.rfc-co-key li{display:grid;grid-template-columns:1.5em minmax(min-content,1fr);align-items:baseline;line-height:1.25;text-wrap:pretty}` +
    `.rfc-co-n{color:var(--rf-accent);font-weight:600;font-variant-numeric:tabular-nums}` +
    // Beside: the row (picture, then list) is the size container; the picture is as large as the room the list
    // leaves, and the list sits right after it, centred on it, about a third of the width (more for a long word).
    `.rfc-co-across .rfc-co-main{flex-direction:row;align-items:center;gap:${gap};container-type:size}` +
    `.rfc-co-across .rfc-co-stage{flex:0 1 auto}` +
    `.rfc-co-across .rfc-co-shot{width:min(calc(100cqw - ${keyWidth} - ${gap} - 2 * ${pad}),calc((100cqh - 2 * ${pad}) * var(--rfc-ar)))}` +
    `.rfc-co-across .rfc-co-key{flex:0 0 auto;width:${keyWidth};min-width:min-content;max-width:70%;font-size:calc(${u}*4.4)}` +
    // Under: the stage takes what the list leaves and is the size container; picture and list start at the left.
    `.rfc-co-down .rfc-co-main{flex-direction:column;gap:calc(${u}*2)}` +
    `.rfc-co-down .rfc-co-stage{flex:1 1 0;container-type:size}` +
    `.rfc-co-down .rfc-co-shot{width:min(100cqw,calc(100cqh * var(--rfc-ar)))}` +
    `.rfc-co-down .rfc-co-key{flex:0 1 auto;padding-left:${pad};gap:.45em;font-size:calc(${u}*4)}` +
    `@keyframes rfc-co-in{from{opacity:0;transform:translateY(calc(${u}*1.5))}to{opacity:1;transform:none}}` +
    `@keyframes rfc-co-ring{from{opacity:0;transform:scale(1.7)}to{opacity:1;transform:none}}`;
  return shell('rfc-co-host', props, ctx, body, css);
}
