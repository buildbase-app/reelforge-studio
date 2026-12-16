import { columnIndex, formatValue, type StatGridProps } from '@renderweld/project-schema';
import { chartFrame, isTall, textEm } from './chart';
import { EASE_OUT, anim, esc, layoutOf, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/**
 * "stat-grid": one tile per row of `data` (value, label, optional
 * comparison), each under a short accent rule that draws as the tile rises
 * in. The grid reflows by frame shape: one row of up to four on wide frames
 * (three columns for five or six), one column for up to three on tall
 * frames, otherwise two columns. Values in the text colour so the rules stay
 * the one accent; numbers print with `format`, text cells as written. The grid
 * is one fit-to-box block in em.
 */
export function statGrid(props: StatGridProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const t = props.data;
  const li = columnIndex(t, props.label);
  const vi = columnIndex(t, props.value, (i) => i !== li);
  const ci = props.context === undefined ? -1 : t.columns.indexOf(props.context);
  const text = (c: unknown) => (c === null || c === undefined ? '' : typeof c === 'number' ? formatValue(c, props.format) : String(c));
  // A value breaks only at its spaces ("-US$1,200 / tonnes"), never after a sign or inside a number.
  const words = (s: string) => s.split(' ').map((w) => `<span>${esc(w)}</span>`).join(' ');
  const n = t.rows.length;
  const size = l.direction === 'row' ? 3.6 : isTall(l) ? 5 : 4.2;
  // Columns by frame shape; fewer when the longest value would not fit its column at the base size, but no more rows than the frame holds.
  const shape = l.direction === 'row' ? (n <= 4 ? n : 3) : isTall(l) && n <= 3 ? 1 : 2;
  const longest = Math.max(...t.rows.map((r) => textEm(text(r[vi]) || '–'))) * 2.3 + 1.8;
  const fewest = Math.ceil(n / (l.direction === 'row' ? 2 : isTall(l) ? 4 : 3));
  const cols = Math.min(shape, Math.max(fewest, Math.floor(l.box.width / (l.unit * size) / longest)));
  const first = props.title ? 0.4 : 0.15;
  const gap = Math.min(0.3, (ctx.seconds * 0.4) / n);
  const k = timeScale(ctx, first + (n - 1) * gap + 0.7);
  const tiles = t.rows
    .map((r, i) => {
      const at = (first + i * gap) * k;
      const ctxText = ci >= 0 ? text(r[ci]) : '';
      return (
        `<div class="rfc-sg-tile" style="animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, at)}">` +
        `<span class="rfc-sg-rule" style="animation:${anim('rfc-grow-x', 0.6 * k, EASE_OUT, at + 0.1 * k)}"></span>` +
        `<div class="rfc-sg-value">${words(text(r[vi]) || '–')}</div>` +
        `<div class="rfc-sg-label">${esc(text(r[li]))}</div>` +
        (ctxText ? `<div class="rfc-sg-context">${esc(ctxText)}</div>` : '') +
        '</div>'
      );
    })
    .join('');
  const plot = `<div class="rfc-sg-fit" data-rf-fit data-rf-fit-tol=".05" data-rf-fit-min="${Math.floor(l.unit * 1.4)}"><div class="rfc-sg-grid" style="--rfc-cols:${cols}">${tiles}</div></div>`;
  const frame = chartFrame('rfc-sg', props.title, props.source, plot, k);
  const u = 'var(--rf-unit)';
  const css =
    frame.css +
    `.rfc-sg-fit{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;font-size:calc(${u}*${size})}` +
    `.rfc-sg-grid{margin:auto 0;display:grid;grid-template-columns:repeat(var(--rfc-cols),minmax(min-content,1fr));gap:2.2em 1.8em}` +
    `.rfc-sg-rule{display:block;width:2.4em;height:.18em;margin-bottom:.9em;border-radius:.09em;background:var(--rf-accent);transform-origin:0 50%}` +
    `.rfc-sg-value{font-size:2.3em;line-height:1.05;font-weight:var(--rf-heading-weight);letter-spacing:-.02em;text-wrap:balance}.rfc-sg-value>span{white-space:nowrap}` +
    `.rfc-sg-label{margin-top:.35em;font-weight:600;line-height:1.25;text-wrap:balance}` +
    `.rfc-sg-context{margin-top:.3em;font-size:.82em;line-height:1.3;color:var(--rf-muted);font-variant-numeric:tabular-nums}` +
    `@keyframes rfc-grow-x{from{transform:scaleX(0)}to{transform:none}}`;
  return shell('rfc-ch-host', props, ctx, frame.body, css);
}
