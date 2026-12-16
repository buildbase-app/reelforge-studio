import { columnIndex, formatValue, isNumericColumn, type LineChartProps } from '@renderweld/project-schema';
import { GRID, QUIET, chartFrame, niceTicks, textEm } from './chart';
import { EASE_OUT, anim, esc, layoutOf, px, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

const pct = (n: number) => `${Math.round(n * 1000) / 1000}%`;
/** Series colours in order: the story in the accent, then the text colour, then the quiet tone. */
const SERIES = ['var(--rf-accent)', 'var(--rf-text)', QUIET];

/**
 * "line-chart": 1-3 lines over the x column, drawn left to right by a wipe
 * (the pen reveals the lines; nothing moves), on hairline gridlines at round
 * values. The first series is the story: accent colour, its last value
 * labelled at the end. With two or more series a legend names them (key line
 * beside the name, text in the text colour). Missing values (null) break the
 * line. X labels thin out to what fits the width; y labels are compact
 * (12K) when the values are large.
 */
export function lineChart(props: LineChartProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const t = props.data;
  const xi = columnIndex(t, props.x);
  const names = props.series ?? t.columns.filter((_, i) => i !== xi && isNumericColumn(t, i)).slice(0, 3);
  const series = names.map((name) => ({ name, values: t.rows.map((r) => r[t.columns.indexOf(name)]).map((c) => (typeof c === 'number' ? c : null)) }));
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const ticks = niceTicks(Math.min(...all), Math.max(...all), 4);
  const lo = ticks[0]!;
  const hi = ticks[ticks.length - 1]!;
  const n = t.rows.length;
  const xOf = (i: number) => (i / (n - 1)) * 100;
  const yOf = (v: number) => ((v - lo) / (hi - lo)) * 100;
  const compact = Math.max(Math.abs(lo), Math.abs(hi)) >= 10000;
  const tickText = (v: number) => formatValue(v, { ...props.format, decimals: compact ? 0 : Math.min(props.format.decimals, 1) }, compact);

  const draw = 1.4;
  const start = props.title ? 0.4 : 0.15;
  const k = timeScale(ctx, start + draw + 0.6);
  const lines = series
    .map((s, si) => {
      const segs: string[][] = [[]];
      s.values.forEach((v, i) => (v === null ? segs.push([]) : segs[segs.length - 1]!.push(`${(xOf(i) * 10).toFixed(1)},${(1000 - yOf(v) * 10).toFixed(1)}`)));
      return segs
        .filter((g) => g.length)
        // A lone point (nulls on both sides) is a zero-length line: its round caps draw a dot.
        .map((g) => `<polyline points="${(g.length === 1 ? [g[0], g[0]] : g).join(' ')}" stroke="${SERIES[si]}"/>`)
        .join('');
    })
    .reverse()
    .join('');
  // Room beside the plot: the y labels on the left; on the right the story's end label when it is short,
  // else it sits above its dot (below, when the dot is in the top half) and only the dot needs room.
  const yRoom = Math.max(...ticks.map((v) => textEm(tickText(v)))) + 0.6;
  const endEm = textEm(formatValue(series[0]!.values.filter((v): v is number => v !== null).pop()!, props.format));
  const beside = endEm <= 7;
  const endRoom = beside ? endEm + 0.9 : 0.6;
  // End dot on every series; the story's last value is labelled at its dot.
  const ends = series
    .map((s, si) => {
      const i = s.values.map((v, j) => (v === null ? -1 : j)).filter((j) => j >= 0).pop()!;
      const v = s.values[i]!;
      const pos = `left:${pct(xOf(i))};bottom:${pct(yOf(v))}`;
      return `<span class="rfc-lc-dot" style="${pos};background:${SERIES[si]}"></span>` + (si === 0 ? `<span class="rfc-lc-end" style="${pos}${beside ? '' : `;margin:0;transform:translate(calc(.4em - 100%),${yOf(v) < 50 ? '-.7em' : 'calc(100% + .7em)'})`}">${esc(formatValue(v, props.format))}</span>` : '');
    })
    .join('');
  const grid = ticks.map((v) => `<span class="rfc-lc-grid" style="bottom:${pct(yOf(v))}"><span>${esc(tickText(v))}</span></span>`).join('');
  // X labels: evenly stepped so as many fit side by side as the width allows (2-6), centred on their points; the last row always.
  const xText = t.rows.map((r) => (r[xi] === null ? '' : String(r[xi])));
  const xEm = Math.max(...xText.map(textEm));
  // The type shrinks (before the fit-to-box pass) until the plot is wide enough for the first and last x labels
  // side by side and, when the end label sits above its dot, for that label beside the y labels.
  const widthEm = yRoom + endRoom + Math.max(8, 2 * xEm + 1, beside ? 0 : endEm + 1);
  const fontPx = Math.min(l.unit * (l.direction === 'row' ? 3.4 : 3.8), l.box.width / widthEm);
  const room = l.box.width / fontPx - yRoom - endRoom;
  // Adjacent centres a label and a gap apart; the outer labels may shift inwards by up to half a label.
  const need = xEm * 1.5 + 1;
  const per = Math.max(room, 1) / (n - 1);
  const step = Math.max(Math.ceil(need / per), Math.ceil((n - 1) / 5));
  const picks = Array.from({ length: Math.floor((n - 1) / step) + 1 }, (_, j) => j * step);
  if (picks[picks.length - 1] !== n - 1) {
    if (picks.length > 1 && (n - 1 - picks[picks.length - 1]!) * per < need) picks.pop();
    picks.push(n - 1);
  }
  // Centred on their points, but the outer ones never reach past the room kept beside the plot.
  const xs = picks
    .map((i) => {
      const shift = i === 0 ? `max(-50%,-${yRoom}em)` : i === n - 1 ? `min(-50%,calc(${endRoom}em - 100%))` : '-50%';
      return `<span style="left:${pct(xOf(i))};transform:translateX(${shift})">${esc(xText[i]!)}</span>`;
    })
    .join('');
  const legend =
    series.length > 1 ? `<div class="rfc-lc-legend">${series.map((s, si) => `<span><i style="background:${SERIES[si]}"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
  const plot =
    `<div class="rfc-lc-fit" data-rf-fit data-rf-fit-tol=".05" data-rf-fit-min="${Math.floor(l.unit * 1.4)}">` +
    legend +
    `<div class="rfc-lc-plot" style="margin-left:${yRoom}em;margin-right:${endRoom}em">` +
    grid +
    `<div class="rfc-lc-ink"><svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">${lines}</svg></div>` +
    ends +
    `<div class="rfc-lc-x">${xs}</div>` +
    '</div></div>';
  const frame = chartFrame('rfc-lc', props.title, props.source, plot, k);
  const u = 'var(--rf-unit)';
  const after = anim('rfc-fade', 0.4 * k, EASE_OUT, (start + draw - 0.1) * k);
  const css =
    frame.css +
    `.rfc-lc-fit{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;font-size:${px(fontPx)};font-variant-numeric:tabular-nums}` +
    `.rfc-lc-legend{display:flex;flex-wrap:wrap;gap:.4em 1.4em;margin-bottom:1.2em;animation:${anim('rfc-fade', 0.4 * k, EASE_OUT, start * k)}}` +
    `.rfc-lc-legend i{display:inline-block;width:1.2em;height:.18em;margin-right:.45em;vertical-align:middle;border-radius:.09em}` +
    `.rfc-lc-plot{position:relative;flex:1 1 auto;min-height:7em;min-width:8em;margin-top:.6em;margin-bottom:2.2em}` +
    `.rfc-lc-grid{position:absolute;left:0;right:0;height:max(1px,.06em);background:${GRID};animation:${anim('rfc-fade', 0.4 * k, EASE_OUT, start * k * 0.5)}}` +
    `.rfc-lc-grid span{position:absolute;right:calc(100% + .6em);top:0;transform:translateY(-50%);font-weight:400;color:var(--rf-muted);white-space:nowrap;line-height:1}` +
    `.rfc-lc-ink{position:absolute;inset:0;clip-path:inset(-10% -10% -10% -10%);animation:${anim('rfc-wipe', draw * k, EASE_OUT, start * k)}}` +
    `.rfc-lc-ink svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}` +
    `.rfc-lc-ink polyline{fill:none;stroke-width:${px(Math.max(2, l.unit * 0.55))};stroke-linejoin:round;stroke-linecap:round;vector-effect:non-scaling-stroke}` +
    `.rfc-lc-dot{position:absolute;width:.55em;height:.55em;margin:0 0 -.275em -.275em;border-radius:50%;box-shadow:0 0 0 .14em var(--rf-bg);animation:${after}}` +
    `.rfc-lc-end{position:absolute;margin-left:.7em;transform:translateY(50%);font-weight:600;white-space:nowrap;line-height:1;animation:${after}}` +
    `.rfc-lc-x{position:absolute;left:0;right:0;top:calc(100% + .7em);color:var(--rf-muted);line-height:1;animation:${anim('rfc-fade', 0.4 * k, EASE_OUT, start * k * 0.5)}}` +
    `.rfc-lc-x span{position:absolute;top:0;white-space:nowrap}` +
    `@keyframes rfc-wipe{from{clip-path:inset(-10% 110% -10% -10%)}to{clip-path:inset(-10% -10% -10% -10%)}}`;
  return shell('rfc-ch-host', props, ctx, frame.body, css);
}
