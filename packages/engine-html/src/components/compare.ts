import type { CompareProps } from '@renderweld/project-schema';
import { EASE_OUT, LINE, anim, esc, layoutOf, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/**
 * "compare": two columns under the agent's labels, with 1-5 pairs of points.
 * Each label sits over a short rule: the side that leads (`emphasis`) has the
 * accent rule and its points in the text colour, the other a hairline rule and
 * muted points; with `none` both lead. The labels and rules come first, then
 * the pairs in order, the left point a beat before the right. While the
 * content safe area is at least 3:4 (wide, square, 4:5, and 9:16 with app
 * overlays, whose safe area is about square) the columns sit side by side and
 * each pair shares a grid row (a long point never pushes its partner out of
 * line), parted by a vertical hairline; in a tall safe area (9:16 without
 * overlays) the left block stacks over the right. The
 * whole comparison is one fit-to-box block in em.
 */
export function compare(props: CompareProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  // By the shape of the safe area: on 9:16 with app overlays it is about square, so the pairs keep their rows; a truly tall area stacks.
  const across = l.box.width / l.box.height >= 0.75;
  const n = props.rows.length;
  const first = props.title ? 0.4 : 0.1;
  const pointsAt = first + 0.4;
  const beat = 0.22;
  const gap = Math.min(0.5, (ctx.seconds * 0.4) / n);
  const k = timeScale(ctx, pointsAt + (across ? (n - 1) * gap + beat : (2 * n - 1) * gap * 0.6) + 0.5);
  // Across, pair i lands at one time (left, then right a beat later); stacked, the left block reads first, then the right.
  const at = (side: 0 | 1, i: number) => (across ? pointsAt + i * gap + side * beat : pointsAt + (side * n + i) * gap * 0.6) * k;
  const leads = (side: 0 | 1) => props.emphasis === 'none' || props.emphasis === (side ? 'right' : 'left');
  const label = (side: 0 | 1) =>
    `<div class="rfc-cp-label rfc-cp-s${side}" style="animation:${anim('rfc-rise', 0.5 * k, EASE_OUT, first * k)}">` +
    `<span class="rfc-cp-rule" style="background:${leads(side) ? 'var(--rf-accent)' : LINE};animation:${anim('rfc-grow-x', 0.5 * k, EASE_OUT, (first + 0.1) * k)}"></span>` +
    `${esc(side ? props.right : props.left)}</div>`;
  const point = (side: 0 | 1, i: number) => {
    const text = side ? props.rows[i]!.right : props.rows[i]!.left;
    return `<div class="rfc-cp-point rfc-cp-s${side}${leads(side) ? '' : ' rfc-cp-quiet'}" style="animation:${anim('rfc-rise', 0.5 * k, EASE_OUT, at(side, i))}">${esc(text)}</div>`;
  };
  const sides = [0, 1] as const;
  const cells = across
    ? sides.map(label).join('') + props.rows.map((_, i) => point(0, i) + point(1, i)).join('')
    : sides.map((s) => `<div class="rfc-cp-block">${label(s)}${props.rows.map((_, i) => point(s, i)).join('')}</div>`).join('');
  const body =
    '<div class="rfc-cp">' +
    (props.title ? `<h2 class="rfc-cp-title" data-rf-fit>${esc(props.title)}</h2>` : '') +
    `<div class="rfc-cp-fit" data-rf-fit data-rf-fit-tol=".05"><div class="${across ? 'rfc-cp-across' : 'rfc-cp-down'}">${cells}</div></div>` +
    '</div>';
  const u = 'var(--rf-unit)';
  const css =
    `.rfc-cp-host .rfc-body{justify-content:center}` +
    `.rfc-cp{display:flex;flex-direction:column;justify-content:center;max-height:100%;min-height:0}` +
    `.rfc-cp>*{flex-shrink:0}` +
    `.rfc-cp-title{margin:0 0 calc(${u}*5);font-size:calc(${u}*7);line-height:1.1;font-weight:var(--rf-heading-weight);letter-spacing:-.015em;text-wrap:balance;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0)}}` +
    `.rfc-cp-fit{flex-shrink:1;min-height:0;font-size:calc(${u}*${across ? 4.4 : 4.6})}` +
    `.rfc-cp-across{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:0}` +
    `.rfc-cp-across>.rfc-cp-s0{padding-right:1.6em}` +
    `.rfc-cp-across>.rfc-cp-s1{padding-left:1.6em;border-left:max(1px,.05em) solid ${LINE}}` +
    `.rfc-cp-down{display:flex;flex-direction:column;gap:2em}` +
    `.rfc-cp-label{padding-bottom:.8em;font-size:1.3em;line-height:1.15;font-weight:var(--rf-heading-weight);letter-spacing:-.01em;text-wrap:balance;overflow-wrap:break-word}` +
    `.rfc-cp-rule{display:block;width:2em;height:max(2px,.14em);margin-bottom:.6em;border-radius:.07em;transform-origin:0 50%}` +
    `.rfc-cp-point{padding:.55em 0;line-height:1.25;font-weight:500;text-wrap:pretty;overflow-wrap:break-word;border-top:max(1px,.05em) solid ${LINE}}` +
    `.rfc-cp-quiet{color:var(--rf-muted);font-weight:400}` +
    `@keyframes rfc-grow-x{from{transform:scaleX(0)}to{transform:none}}`;
  return shell('rfc-cp-host', props, ctx, body, css);
}
