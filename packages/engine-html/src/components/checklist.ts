import type { ChecklistProps } from '@renderweld/project-schema';
import { EASE_OUT, LINE, anim, esc, layoutOf, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/**
 * "checklist": an optional heading and 2-6 items, each a hairline box and a
 * line of text. The items rise in together (a short stagger), then a tick
 * draws in each done box in order (an SVG stroke drawn by its dash offset,
 * in the accent) and that item's text turns from muted to the text colour,
 * so the list reads as being worked through. An open item (`done: false`)
 * keeps its empty box and muted text. One column on tall and square frames;
 * wide frames put 4-6 items in two columns, filled top to bottom. The list is
 * one fit-to-box block in em.
 */
export function checklist(props: ChecklistProps, ctx: ComponentContext): ComponentDom {
  const n = props.items.length;
  const two = layoutOf(ctx).direction === 'row' && n >= 4;
  const first = props.title ? 0.4 : 0.05;
  const stagger = 0.08;
  // Ticks start once the rows are in, one every `gap` seconds (at speed 1), fitted to the scene.
  const ticksAt = first + (n - 1) * stagger + 0.35;
  const gap = Math.min(0.55, Math.max(0.25, (ctx.seconds * 0.6 - ticksAt) / n));
  const k = timeScale(ctx, ticksAt + (n - 1) * gap + 0.5);
  let ticked = 0;
  const items = props.items
    .map((it, i) => {
      const rise = `animation:${anim('rfc-rise', 0.5 * k, EASE_OUT, (first + i * stagger) * k)}`;
      if (!it.done) return `<li class="rfc-cl-open" style="${rise}"><span class="rfc-cl-box"></span><span class="rfc-cl-text">${esc(it.text)}</span></li>`;
      // Ticks go in list order, skipping open items, so the done ones tick one after another.
      const at = (ticksAt + ticked++ * gap) * k;
      return (
        `<li style="${rise}">` +
        `<span class="rfc-cl-box"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 12.5l4.2 4.2L18.5 7.5" pathLength="1" style="animation:${anim('rfc-tick', 0.4 * k, EASE_OUT, at)}"/></svg></span>` +
        `<span class="rfc-cl-text" style="animation:${anim('rfc-cl-on', 0.35 * k, EASE_OUT, at + 0.1 * k)}">${esc(it.text)}</span>` +
        '</li>'
      );
    })
    .join('');
  const body =
    '<div class="rfc-cl">' +
    (props.title ? `<h2 class="rfc-cl-title" data-rf-fit>${esc(props.title)}</h2>` : '') +
    `<div class="rfc-cl-fit" data-rf-fit data-rf-fit-tol=".05"><ul class="rfc-cl-list${two ? ' rfc-cl-two' : ''}" style="--rfc-rows:${two ? Math.ceil(n / 2) : n}">${items}</ul></div>` +
    '</div>';
  const u = 'var(--rf-unit)';
  const muted = 'var(--rf-muted)';
  const css =
    `.rfc-cl-host .rfc-body{justify-content:center}` +
    `.rfc-cl{display:flex;flex-direction:column;justify-content:center;max-height:100%;min-height:0}` +
    `.rfc-cl>*{flex-shrink:0}` +
    `.rfc-cl-title{margin:0 0 calc(${u}*5);font-size:calc(${u}*8);line-height:1.08;font-weight:var(--rf-heading-weight);letter-spacing:-.015em;text-wrap:balance;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0)}}` +
    `.rfc-cl-fit{flex-shrink:1;min-height:0;font-size:calc(${u}*${two ? 4.8 : 6.2})}` +
    `.rfc-cl-list{list-style:none;margin:0;padding:0;display:grid;grid-auto-flow:column;grid-template-rows:repeat(var(--rfc-rows),auto);grid-template-columns:minmax(min-content,1fr);row-gap:.8em;column-gap:2.4em}` +
    `.rfc-cl-two{grid-template-columns:repeat(2,minmax(min-content,1fr))}` +
    `.rfc-cl-list li{display:grid;grid-template-columns:1.1em minmax(min-content,1fr);column-gap:.6em;align-items:start}` +
    // The box sits on the first line of its text: the line is 1.25em, the box 1.1em, so .075em down.
    `.rfc-cl-box{position:relative;width:1.1em;height:1.1em;margin-top:.075em;border:max(1px,.07em) solid ${LINE};border-radius:calc(.08em + var(--rf-radius)*.012em)}` +
    `.rfc-cl-box svg{position:absolute;inset:-.12em;width:calc(100% + .24em);height:calc(100% + .24em);overflow:visible}` +
    `.rfc-cl-box path{fill:none;stroke:var(--rf-accent);stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:1}` +
    `.rfc-cl-text{line-height:1.25;font-weight:500;color:var(--rf-text);text-wrap:balance}` +
    `.rfc-cl-open .rfc-cl-text{color:${muted}}` +
    `@keyframes rfc-tick{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}` +
    `@keyframes rfc-cl-on{from{color:${muted}}to{color:var(--rf-text)}}`;
  return shell('rfc-cl-host', props, ctx, body, css);
}
