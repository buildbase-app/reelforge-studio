import { PIE_MAX_SLICES, columnIndex, formatPercent, formatValue, isNumericColumn, percentShares, type PieChartProps } from '@renderweld/project-schema';
import { chartFrame, textEm } from './chart';
import { EASE_OUT, anim, esc, layoutOf, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

interface Slice {
  name: string;
  value: number;
  lead: boolean;
  other: boolean;
}

/**
 * The slices a pie draws from the rows: in data order, or, past
 * PIE_MAX_SLICES rows, the largest PIE_MAX_SLICES - 1 (the lead always among
 * them) in data order and one more slice that sums the rest, last.
 */
export function pieSlices(props: PieChartProps): Slice[] {
  const t = props.data;
  const li = columnIndex(t, props.label);
  const vi = columnIndex(t, props.value, (i) => i !== li && isNumericColumn(t, i));
  const rows = t.rows.map((r) => ({ name: r[li] === null ? '' : String(r[li]), value: typeof r[vi] === 'number' ? r[vi] : 0 }));
  const leadAt = props.highlight === undefined ? 0 : Math.max(0, rows.findIndex((r) => r.name === props.highlight));
  const slices = rows.map((r, i) => ({ ...r, lead: i === leadAt, other: false }));
  if (slices.length <= PIE_MAX_SLICES) return slices;
  const largest = slices.map((s, i) => ({ v: s.value, i })).sort((a, b) => b.v - a.v || a.i - b.i).map((s) => s.i);
  // The lead first, then the largest of the others.
  const keep = new Set([leadAt, ...largest.filter((i) => i !== leadAt)].slice(0, PIE_MAX_SLICES - 1));
  const kept = slices.filter((_, i) => keep.has(i));
  const rest = slices.filter((_, i) => !keep.has(i));
  return [...kept, { name: props.other, value: rest.reduce((a, s) => a + s.value, 0), lead: false, other: true }];
}

/**
 * "pie-chart": parts of a whole, as a pie or a ring (`donut`). Each slice is
 * an SVG circle stroke whose dash draws clockwise from the top, one after
 * another, so the pie fills in data order; hairline cuts in the background
 * colour part the slices. The lead slice is the accent; the others take
 * neutral steps from the text colour towards the background (the summed
 * "other" slice is the quietest), so one slice leads and none competes. The
 * legend (a swatch, the name, the share and/or value) appears with each
 * slice, beside the pie, or under it (in two columns for five or more
 * slices) when the safe area is taller than wide. Shares are computed from the data and
 * add up to 100 (largest remainder). A ring shows the lead share in its hole.
 */
export function pieChart(props: PieChartProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const slices = pieSlices(props);
  const n = slices.length;
  const values = slices.map((s) => s.value);
  // Whole percents, or one decimal when a slice that is not zero would otherwise read 0 %.
  const whole = percentShares(values, 0);
  const decimals = whole.some((p, i) => p === 0 && values[i]! > 0) ? 1 : 0;
  const shares = decimals ? percentShares(values, 1) : whole;
  const total = values.reduce((a, v) => a + v, 0);
  const pct = (i: number) => formatPercent(shares[i]!, decimals, props.format.locale);
  const val = (i: number) => formatValue(values[i]!, props.format);
  const figure = (i: number) => (props.show === 'value' ? val(i) : props.show === 'both' ? `${pct(i)} · ${val(i)}` : pct(i));

  // Neutral steps for the slices that do not lead, from 66 % text to 22 % text over the background.
  const quiet = slices.filter((s) => !s.lead).length;
  let q = 0;
  const colour = slices.map((s) => {
    if (s.lead) return 'var(--rf-accent)';
    const mix = Math.round(66 - (quiet > 1 ? (q++ * 44) / (quiet - 1) : 0));
    return `color-mix(in srgb,var(--rf-text) ${mix}%,var(--rf-bg))`;
  });

  // By the shape of the safe area, not the frame: on 9:16 the area left between the app overlays is about square.
  const across = l.box.width / l.box.height >= 0.9;
  const twoCols = !across && n >= 5;
  const first = props.title ? 0.4 : 0.15;
  const draw = 0.6;
  const gap = Math.min(0.32, (ctx.seconds * 0.35) / n);
  const k = timeScale(ctx, first + (n - 1) * gap + draw + 0.3);
  const at = (i: number) => (first + i * gap) * k;

  // Ring geometry in a 100 x 100 box: a pie is a circle stroke as wide as its diameter.
  const r = props.donut ? 40 : 25;
  const width = props.donut ? 20 : 50;
  const inner = props.donut ? 30 : 0;
  let start = 0;
  const marks = slices
    .map((s, i) => {
      const share = total > 0 ? (s.value / total) * 100 : 0;
      const from = start;
      start += share;
      if (share <= 0) return '';
      const a = ((from * 3.6 - 90) * Math.PI) / 180;
      // The cut at the start of every slice but a lone one: a background-coloured hairline from the hole to the rim.
      const cut =
        n > 1 && share < 100
          ? `<line x1="${(50 + inner * Math.cos(a)).toFixed(2)}" y1="${(50 + inner * Math.sin(a)).toFixed(2)}" x2="${(50 + 50.5 * Math.cos(a)).toFixed(2)}" y2="${(50 + 50.5 * Math.sin(a)).toFixed(2)}" style="animation:${anim('rfc-fade', 0.2 * k, EASE_OUT, at(i))}"/>`
          : '';
      return (
        `<circle cx="50" cy="50" r="${r}" pathLength="100" stroke="${colour[i]}" stroke-width="${width}" stroke-dasharray="${share.toFixed(3)} 100" transform="rotate(${(from * 3.6 - 90).toFixed(2)} 50 50)" style="--rfc-len:${share.toFixed(3)};animation:${anim('rfc-pc-draw', draw * k, EASE_OUT, at(i))}"/>` +
        cut
      );
    })
    .join('');
  const lead = slices.findIndex((s) => s.lead);
  const centreText = props.show === 'value' ? val(lead) : pct(lead);
  const centre = props.donut
    ? `<div class="rfc-pc-centre" style="--rfc-em:${Math.max(3.2, textEm(centreText)).toFixed(2)};animation:${anim('rfc-fade', 0.4 * k, EASE_OUT, at(lead) + draw * 0.7 * k)}">${esc(centreText)}</div>`
    : '';
  const legend = slices
    .map(
      (s, i) =>
        `<li class="${s.lead ? 'rfc-pc-lead' : ''}" style="animation:${anim('rfc-rise', 0.45 * k, EASE_OUT, at(i))}">` +
        `<i style="background:${colour[i]}"></i><span class="rfc-pc-name">${esc(s.name)}</span><span class="rfc-pc-fig">${esc(figure(i))}</span></li>`
    )
    .join('');
  const plot =
    `<div class="rfc-pc-body ${across ? 'rfc-pc-across' : 'rfc-pc-down'}">` +
    `<div class="rfc-pc-pie"><svg viewBox="0 0 100 100" aria-hidden="true">${marks}</svg>${centre}</div>` +
    `<div class="rfc-pc-fit" data-rf-fit data-rf-fit-tol=".05" data-rf-fit-min="${Math.floor(l.unit * 1.4)}"><ul class="rfc-pc-legend${twoCols ? ' rfc-pc-two' : ''}">${legend}</ul></div>` +
    '</div>';
  const frame = chartFrame('rfc-pc', props.title, props.source, plot, k);
  const u = 'var(--rf-unit)';
  const size = l.direction === 'row' ? 4 : 4.2;
  const css =
    frame.css +
    `.rfc-pc-body{flex:1 1 auto;min-height:0;display:flex;gap:calc(${u}*6)}` +
    `.rfc-pc-across{flex-direction:row;align-items:center}` +
    `.rfc-pc-down{flex-direction:column;gap:calc(${u}*4)}` +
    `.rfc-pc-pie{position:relative;container-type:size;min-width:0;min-height:0}` +
    `.rfc-pc-across .rfc-pc-pie{flex:0 0 auto;height:100%;aspect-ratio:1;max-width:48%}` +
    `.rfc-pc-down .rfc-pc-pie{flex:1 1 auto;min-height:calc(${u}*24)}` +
    `.rfc-pc-pie svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}` +
    `.rfc-pc-pie circle{fill:none}` +
    `.rfc-pc-pie line{stroke:var(--rf-bg);stroke-width:.8;stroke-linecap:butt}` +
    // The share in the hole: sized to the ring (container units), smaller for a longer figure.
    `.rfc-pc-centre{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:calc(min(100cqw,100cqh)*.42/var(--rfc-em));font-weight:var(--rf-heading-weight);letter-spacing:-.02em;font-variant-numeric:tabular-nums;white-space:nowrap;line-height:1}` +
    `.rfc-pc-fit{min-height:0;min-width:0;display:flex;flex-direction:column;justify-content:center;font-size:calc(${u}*${size})}` +
    `.rfc-pc-across .rfc-pc-fit{flex:1 1 0;max-height:100%}` +
    `.rfc-pc-down .rfc-pc-fit{flex:0 1 auto;max-height:55%}` +
    `.rfc-pc-legend{list-style:none;margin:0;padding:0;width:fit-content;max-width:100%;display:grid;grid-template-columns:.75em minmax(7em,max-content) auto;row-gap:.55em;column-gap:.6em;font-variant-numeric:tabular-nums}` +
    `.rfc-pc-two{grid-template-columns:repeat(2,.75em minmax(5em,max-content) auto)}.rfc-pc-two li:nth-child(odd) .rfc-pc-fig{padding-right:1.4em}` +
    // Rows share the legend's columns (subgrid), so the figures line up.
    `.rfc-pc-legend li{grid-column:span 3;display:grid;grid-template-columns:subgrid;align-items:start;line-height:1.25}` +
    `.rfc-pc-legend i{width:.75em;height:.75em;border-radius:.14em;align-self:start;margin-top:.25em}` +
    `.rfc-pc-name{text-wrap:balance;overflow-wrap:anywhere}` +
    `.rfc-pc-fig{padding-left:.6em;text-align:right;white-space:nowrap;color:var(--rf-muted)}` +
    `.rfc-pc-lead .rfc-pc-name,.rfc-pc-lead .rfc-pc-fig{font-weight:600;color:var(--rf-text)}` +
    // Hidden until its draw begins: a dash drawn to zero length still leaves a sliver across the stroke.
    `@keyframes rfc-pc-draw{from{stroke-dashoffset:var(--rfc-len);opacity:0}1%{opacity:1}to{stroke-dashoffset:0;opacity:1}}`;
  return shell('rfc-ch-host', props, ctx, frame.body, css);
}
