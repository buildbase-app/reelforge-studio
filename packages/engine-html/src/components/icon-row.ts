import { builtinIconSvg } from '@renderweld/core';
import { ICON_CSS, iconHtml, type IconRowProps } from '@renderweld/project-schema';
import { isTall } from './chart';
import { EASE_OUT, anim, esc, layoutOf, px, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/**
 * "icon-row": an optional heading and 2-6 items, each a built-in icon (#441)
 * and a short label. A short accent rule draws first (the one accent), then
 * the items arrive in order: the icon rises and grows in, its label a beat
 * later. Icons are the sanitised Lucide SVG inline, stroked with currentColor
 * in the text colour, the stroke width following the theme heading weight
 * (ICON_CSS), so the theme decides how they look.
 *
 * Reflow by frame shape: wide frames set the items in one row (three columns
 * for five or six), square frames in a row for two or three and two columns
 * for four or more, icon over label; tall frames list them with each icon
 * beside its label. The items are one fit-to-box block in em, so long labels
 * shrink it as a whole; a word too long for its column widens the column
 * (min-content tracks) and the block shrinks rather than overlapping.
 */
export function iconRow(props: IconRowProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const n = props.items.length;
  const list = l.direction !== 'row' && isTall(l);
  const cols = list ? 1 : l.direction === 'row' ? (n <= 4 ? n : 3) : n <= 3 ? n : 2;
  const size = list ? 5.6 : l.direction === 'row' ? 4.4 : n <= 3 ? 4.2 : 4.8;
  // Item i arrives at first + i * gap (at speed 1), the gap fitted to the scene.
  const first = props.title ? 0.45 : 0.25;
  const gap = Math.min(0.35, Math.max(0.12, (ctx.seconds * 0.4 - first) / n));
  const k = timeScale(ctx, first + (n - 1) * gap + 0.7);
  const items = props.items
    .map((it, i) => {
      const at = (first + i * gap) * k;
      return (
        '<li>' +
        `<span class="rfc-ir-icon" style="animation:${anim('rfc-ir-in', 0.55 * k, EASE_OUT, at)}">${iconHtml(builtinIconSvg(it.icon))}</span>` +
        `<span class="rfc-ir-label" style="animation:${anim('rfc-rise', 0.5 * k, EASE_OUT, at + 0.1 * k)}">${esc(it.label)}</span>` +
        '</li>'
      );
    })
    .join('');
  const body =
    '<div class="rfc-ir">' +
    `<span class="rfc-ir-rule" style="animation:${anim('rfc-ir-grow', 0.6 * k, EASE_OUT, 0)}"></span>` +
    (props.title ? `<h2 class="rfc-ir-title" data-rf-fit>${esc(props.title)}</h2>` : '') +
    `<div class="rfc-ir-fit" data-rf-fit data-rf-fit-tol=".05"><ul class="rfc-ir-list rfc-ir-${list ? 'stack' : 'grid'}" style="--rfc-cols:${cols}">${items}</ul></div>` +
    '</div>';
  const u = 'var(--rf-unit)';
  // On wide frames the row spans the content box up to a measure, so short labels do not wrap early.
  const measure = l.direction === 'row' ? `max-width:${px(160 * l.unit)};` : '';
  const css =
    ICON_CSS +
    `.rfc-ir-host .rfc-body{justify-content:center}` +
    `.rfc-ir{display:flex;flex-direction:column;justify-content:center;width:100%;max-height:100%;min-height:0;${measure}}` +
    `.rfc-ir>*{flex-shrink:0}` +
    `.rfc-ir-rule{display:block;width:calc(${u}*10);height:calc(${u}*.9);margin-bottom:calc(${u}*4);border-radius:calc(${u}*.45);background:var(--rf-accent);transform-origin:0 50%}` +
    `.rfc-ir-title{margin:0 0 calc(${u}*6);font-size:calc(${u}*8);line-height:1.08;font-weight:var(--rf-heading-weight);letter-spacing:-.015em;text-wrap:balance;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0.05 * k)}}` +
    `.rfc-ir-fit{flex-shrink:1;min-height:0;font-size:calc(${u}*${size})}` +
    `.rfc-ir-list{list-style:none;margin:0;padding:0;display:grid}` +
    // Grid: icon over label, one row or two; the columns share the width, a long word widens its own.
    `.rfc-ir-grid{grid-template-columns:repeat(var(--rfc-cols),minmax(min-content,1fr));gap:1.8em 1.6em}` +
    `.rfc-ir-grid li{display:flex;flex-direction:column;align-items:flex-start;gap:.7em}` +
    `.rfc-ir-grid .rfc-ir-icon{width:2.4em;height:2.4em}` +
    // List: the icon beside its label, the icons in one column.
    `.rfc-ir-stack{row-gap:1.1em}` +
    `.rfc-ir-stack li{display:grid;grid-template-columns:1.8em minmax(min-content,1fr);column-gap:.8em;align-items:center}` +
    `.rfc-ir-stack .rfc-ir-icon{width:1.8em;height:1.8em}` +
    `.rfc-ir-icon{display:block;color:var(--rf-text);transform-origin:0 100%}` +
    `.rfc-ir-icon>.rf-icon{width:100%;height:100%}` +
    `.rfc-ir-label{display:block;line-height:1.25;font-weight:500;text-wrap:balance}` +
    `@keyframes rfc-ir-in{from{opacity:0;transform:translateY(.25em) scale(.82)}to{opacity:1;transform:none}}` +
    `@keyframes rfc-ir-grow{from{transform:scaleX(0)}to{transform:none}}`;
  return shell('rfc-ir-host', props, ctx, body, css);
}
