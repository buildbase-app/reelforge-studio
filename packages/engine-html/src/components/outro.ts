import type { OutroProps } from '@renderweld/project-schema';
import { EASE_OUT, anim, esc, layoutOf, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/**
 * "outro": a quiet sign-off, centred in the content safe area. An optional
 * logo (`mark`, placed by the template, D-156), a short accent hairline (the
 * card's one accent element), the name, then an optional handle and a small
 * link line in the muted colour. Each fades up a short way, slower than the
 * other cards' entrances and in turn, and nothing asks for an action: unlike
 * cta-end-card there is no headline and no rule under a link. The name and the
 * handle shrink to fit; every line stays on one line where it can.
 */
export function outro(props: OutroProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const k = timeScale(ctx, 1.6);
  const markUrl = props.mark ? ctx.media?.image?.(props.mark.asset) : undefined;
  const step = (i: number) => anim('rfc-ou-in', 0.9 * k, EASE_OUT, (0.1 + i * 0.22) * k);
  const hasMark = Boolean(props.mark && markUrl);
  // The rule draws in the slot after the logo; its entrance lives in the CSS.
  const ruleAt = (0.1 + (hasMark ? 1 : 0) * 0.22) * k;
  let i = hasMark ? 2 : 1;
  const body =
    '<div class="rfc-ou">' +
    (hasMark && props.mark ? `<img class="rfc-ou-mark" src="${esc(markUrl!)}" alt="" style="height:calc(var(--rf-unit)*${props.mark.size});animation:${step(0)}">` : '') +
    `<div class="rfc-ou-rule"></div>` +
    `<h2 class="rfc-ou-name" data-rf-fit data-rf-fit-min="${Math.floor(l.unit * 3)}" style="animation:${step(i++)}">${esc(props.name)}</h2>` +
    (props.handle ? `<div class="rfc-ou-handle" data-rf-fit data-rf-fit-min="${Math.floor(l.unit * 2.4)}" style="animation:${step(i++)}">${esc(props.handle)}</div>` : '') +
    (props.link ? `<div class="rfc-ou-link" data-rf-fit data-rf-fit-min="${Math.floor(l.unit * 2.2)}" style="animation:${step(i++)}">${esc(props.link)}</div>` : '') +
    '</div>';
  const u = 'var(--rf-unit)';
  const css =
    `.rfc-ou-host .rfc-body{justify-content:center;align-items:center}` +
    `.rfc-ou{display:flex;flex-direction:column;align-items:center;width:100%;max-height:100%;min-height:0;text-align:center}` +
    `.rfc-ou>*{flex-shrink:0;max-width:100%}` +
    `.rfc-ou-mark{display:block;max-width:calc(${u}*50);margin-bottom:calc(${u}*5);object-fit:contain}` +
    `.rfc-ou-rule{width:calc(${u}*8);height:max(1px,calc(${u}*.3));margin-bottom:calc(${u}*4);background:var(--rf-accent);animation:${anim('rfc-ou-grow', 0.9 * k, EASE_OUT, ruleAt)}}` +
    `.rfc-ou-name{flex-shrink:1;min-height:0;width:100%;margin:0;font-size:calc(${u}*${l.direction === 'row' ? 8 : 8.5});line-height:1.1;font-weight:var(--rf-heading-weight);letter-spacing:-.015em;text-wrap:balance}` +
    `.rfc-ou-handle{width:100%;margin-top:calc(${u}*2);white-space:nowrap;font-size:calc(${u}*5);line-height:1.25;color:var(--rf-muted)}` +
    `.rfc-ou-link{width:100%;margin-top:calc(${u}*4);white-space:nowrap;font-size:calc(${u}*3.8);line-height:1.25;color:var(--rf-muted);font-variant-numeric:tabular-nums}` +
    `@keyframes rfc-ou-in{from{opacity:0;transform:translateY(calc(${u}*1.2))}to{opacity:1;transform:none}}` +
    `@keyframes rfc-ou-grow{from{transform:scaleX(0)}to{transform:none}}`;
  return shell('rfc-ou-host', props, ctx, body, css);
}
