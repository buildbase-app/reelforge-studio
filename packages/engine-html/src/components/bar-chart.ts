import { columnIndex, formatValue, isNumericColumn, type BarChartProps } from '@renderweld/project-schema';
import { GRID, QUIET, chartFrame, isTall, textEm } from './chart';
import { EASE_OUT, anim, esc, layoutOf, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

const pct = (n: number) => `${Math.round(n * 1000) / 1000}%`;

/**
 * "bar-chart": horizontal bars, one per row of `data`, from a shared zero
 * baseline (a hairline), so long names stay readable at every aspect. Bars
 * grow in order with the value at the tip in the text colour; room for the
 * longest value is reserved beside the scale, so no label is clipped. With
 * `highlight`, that bar keeps the accent and the others go quiet. The rows are
 * one fit-to-box block in em, so a tall table shrinks as a whole.
 */
export function barChart(props: BarChartProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const t = props.data;
  const li = columnIndex(t, props.label);
  const vi = columnIndex(t, props.value, (i) => i !== li && isNumericColumn(t, i));
  const rows = t.rows.map((r) => ({ name: r[li] === null ? '' : String(r[li]), v: typeof r[vi] === 'number' ? r[vi] : null }));
  const vals = rows.flatMap((r) => (r.v === null ? [] : [r.v]));
  const lo = Math.min(0, ...vals);
  const hi = Math.max(0, ...vals);
  const range = hi - lo || 1;
  const pos = (v: number) => ((v - lo) / range) * 100;
  const label = (v: number | null) => (v === null ? '–' : formatValue(v, props.format));
  const reserve = (neg: boolean) => Math.max(0, ...rows.filter((r) => r.v !== null && r.v < 0 === neg).map((r) => textEm(label(r.v)) + 0.45));

  const n = rows.length;
  const first = props.title ? 0.4 : 0.15;
  const gap = Math.min(0.22, (ctx.seconds * 0.35) / n);
  const k = timeScale(ctx, first + (n - 1) * gap + 0.9);
  const at = (i: number) => (first + i * gap) * k;
  const items = rows
    .map((r, i) => {
      const quiet = props.highlight !== undefined && r.name !== props.highlight;
      const v = r.v;
      const bar =
        v === null
          ? ''
          : `<span class="rfc-bc-bar${v < 0 ? ' rfc-bc-neg' : ''}" style="left:${pct(pos(Math.min(v, 0)))};width:${pct((Math.abs(v) / range) * 100)};background:${quiet ? QUIET : 'var(--rf-accent)'};animation:${anim('rfc-grow-x', 0.7 * k, EASE_OUT, at(i))}"></span>`;
      const side = v !== null && v < 0 ? `right:calc(${pct(100 - pos(v))} + .35em)` : `left:calc(${pct(pos(Math.max(v ?? 0, 0)))} + .35em)`;
      return (
        `<span class="rfc-bc-name${quiet ? '' : ' rfc-bc-on'}" style="animation:${anim('rfc-fade', 0.4 * k, EASE_OUT, at(i))}">${esc(r.name)}</span>` +
        `<span class="rfc-bc-track">${bar}<span class="rfc-bc-val" style="${side};animation:${anim('rfc-fade', 0.4 * k, EASE_OUT, at(i) + 0.45 * k)}">${esc(label(v))}</span></span>`
      );
    })
    .join('');
  const plot =
    `<div class="rfc-bc-fit" data-rf-fit data-rf-fit-tol=".05" data-rf-fit-min="${Math.floor(l.unit * 1.4)}"><div class="rfc-bc-rows" style="--rfc-z:${pct(pos(0))};--rfc-l:${reserve(true)}em;--rfc-r:${reserve(false)}em">` +
    items +
    '</div></div>';
  const frame = chartFrame('rfc-bc', props.title, props.source, plot, k);
  const u = 'var(--rf-unit)';
  const css =
    frame.css +
    `.rfc-bc-fit{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;font-size:calc(${u}*${l.direction === 'row' ? 3.8 : isTall(l) ? 5 : 4.4})}` +
    `.rfc-bc-rows{margin:auto 0;display:grid;grid-template-columns:fit-content(38%) minmax(min-content,1fr);column-gap:.8em;align-items:center}` +
    `.rfc-bc-name{padding:.25em 0;line-height:1.2;text-align:right;text-wrap:balance;overflow-wrap:anywhere}` +
    `.rfc-bc-on{font-weight:600}` +
    `.rfc-bc-track{position:relative;align-self:stretch;min-height:1.9em;min-width:8em;margin:0 var(--rfc-r) 0 var(--rfc-l);font-variant-numeric:tabular-nums}` +
    `.rfc-bc-track::before{content:'';position:absolute;top:0;bottom:0;left:var(--rfc-z);width:max(1px,.06em);background:${GRID}}` +
    `.rfc-bc-bar{position:absolute;top:50%;height:1em;margin-top:-.5em;border-radius:0 .16em .16em 0;transform-origin:0 50%}` +
    `.rfc-bc-neg{border-radius:.16em 0 0 .16em;transform-origin:100% 50%}` +
    `.rfc-bc-val{position:absolute;top:50%;transform:translateY(-50%);white-space:nowrap;line-height:1}` +
    `@keyframes rfc-grow-x{from{transform:scaleX(0)}to{transform:none}}`;
  return shell('rfc-ch-host', props, ctx, frame.body, css);
}
