import type { NumberedStepsProps } from '@renderweld/project-schema';
import { EASE_OUT, anim, esc, layoutOf, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/**
 * "numbered-steps": an optional heading and 2-5 steps revealed in order. Tall
 * and square frames stack the steps with the numbers in one column. Frames
 * from 4:3 wide (layout direction `row`) set 2-3 steps side by side, and 4-5
 * as two stacked columns (1-3 and 4-5), so no step is squeezed into a column a
 * few words wide. An accent line
 * draws from each number to the next as the next step arrives, so the line
 * shows how far the sequence has got. The list is one fit-to-box block: every
 * size inside it is in em, so it shrinks as a whole when the text is long; a
 * word too long for its column widens the column (min-content tracks), so the
 * list overflows and shrinks rather than one word running into the next step.
 */
export function numberedSteps(props: NumberedStepsProps, ctx: ComponentContext): ComponentDom {
  const n = props.steps.length;
  const wide = layoutOf(ctx).direction === 'row';
  // 'row': steps side by side; 'two': two stacked columns, filled top to bottom; 'stack': one column.
  const mode = wide ? (n <= 3 ? 'row' : 'two') : 'stack';
  const perColumn = mode === 'two' ? Math.ceil(n / 2) : n;
  // Step i arrives at first + i * gap (at speed 1), the gap fitted to the scene.
  const first = props.title ? 0.45 : 0.2;
  const gap = Math.min(0.9, Math.max(0.35, (ctx.seconds * 0.55 - first) / n));
  const k = timeScale(ctx, first + (n - 1) * gap + 0.6);
  const t = (i: number) => (first + i * gap) * k;
  const items = props.steps
    .map((s, i) => {
      // The line to the next step, except after the last step of a column.
      const last = i === n - 1 || (i + 1) % perColumn === 0;
      const rail = last ? '' : `<span class="rfc-rail" style="animation:${anim(mode === 'row' ? 'rfc-draw-x' : 'rfc-draw-y', gap * k, EASE_OUT, t(i) + 0.25 * k)}"></span>`;
      return (
        `<li style="animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, t(i))}">` +
        `<span class="rfc-num">${i + 1}</span>` +
        `<div class="rfc-step"><div class="rfc-step-title">${esc(s.title)}</div>` +
        (s.body ? `<div class="rfc-step-body">${esc(s.body)}</div>` : '') +
        `</div>${rail}</li>`
      );
    });
  // Two columns are two lists (steps 1-3 and 4-5), so a long step in one does not push the other down.
  const lists = mode === 'two' ? [items.slice(0, perColumn), items.slice(perColumn)] : [items];
  const body =
    '<div class="rfc-st">' +
    (props.title ? `<h2 class="rfc-st-title" data-rf-fit>${esc(props.title)}</h2>` : '') +
    `<div class="rfc-st-list rfc-st-${mode}" data-rf-fit data-rf-fit-tol=".05" style="--rfc-n:${n}">` +
    lists.map((l, c) => `<ol${c ? ` start="${perColumn + 1}"` : ''}>${l.join('')}</ol>`).join('') +
    '</div>' +
    '</div>';
  const u = 'var(--rf-unit)';
  const css =
    `.rfc-st-host .rfc-body{justify-content:center}` +
    `.rfc-st{display:flex;flex-direction:column;justify-content:center;max-height:100%;min-height:0}` +
    `.rfc-st>*{flex-shrink:0}` +
    `.rfc-st-title{margin:0 0 calc(${u}*5);font-size:calc(${u}*8);line-height:1.08;font-weight:var(--rf-heading-weight);letter-spacing:-.015em;text-wrap:balance;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0)}}` +
    // The list: one column of steps (number column + text), side by side, or two columns on wide frames.
    `.rfc-st-list{flex-shrink:1;min-height:0;font-size:calc(${u}*5.2)}` +
    `.rfc-st-list ol{list-style:none;margin:0;padding:0;display:grid;row-gap:1em;align-content:start}` +
    `.rfc-st-list li{position:relative;display:grid;grid-template-columns:1.6em minmax(min-content,1fr)}` +
    `.rfc-num{font-size:1.1em;line-height:1.15;font-weight:600;color:var(--rf-accent);font-variant-numeric:tabular-nums}` +
    `.rfc-step-title{font-weight:600;line-height:1.2;text-wrap:balance}` +
    `.rfc-step-body{margin-top:.25em;font-size:.72em;line-height:1.38;color:var(--rf-muted);text-wrap:pretty}` +
    `.rfc-rail{position:absolute;left:.3em;top:1.55em;bottom:-.7em;width:.1em;border-radius:.05em;background:var(--rf-accent);transform-origin:50% 0}` +
    `.rfc-st-two{display:grid;grid-template-columns:repeat(2,minmax(min-content,1fr));column-gap:2.4em;font-size:calc(${u}*4.6)}` +
    `.rfc-st-row ol{grid-template-columns:repeat(var(--rfc-n),minmax(min-content,1fr));column-gap:1.6em}` +
    // The number is its own block, so the rail that runs past the step to the next number is not text out of a box (#382).
    `.rfc-st-row li{display:block}.rfc-st-row .rfc-num{display:block}` +
    `.rfc-st-row .rfc-step{margin-top:.55em}` +
    `.rfc-st-row .rfc-rail{left:1.3em;right:-1.2em;top:.62em;bottom:auto;width:auto;height:.1em;transform-origin:0 50%}` +
    `@keyframes rfc-draw-y{from{transform:scaleY(0)}to{transform:none}}@keyframes rfc-draw-x{from{transform:scaleX(0)}to{transform:none}}`;
  return shell('rfc-st-host', props, ctx, body, css);
}
