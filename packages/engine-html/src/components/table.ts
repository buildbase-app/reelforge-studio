import { tableCell, tableColumns, type TableProps } from '@renderweld/project-schema';
import { chartFrame, textEm } from './chart';
import { EASE_OUT, LINE, anim, esc, layoutOf, px, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/**
 * "table": a header row and up to 8 rows of `data` in up to 5 columns, as one
 * grid. Number columns (and their headers) are right-aligned in tabular
 * figures with the column's format; text columns are left-aligned. Headers are
 * muted and wrap at spaces; body cells never wrap (the schema refuses a table
 * too wide to stay readable, so nothing here shrinks it past that). An accent
 * rule draws under the header, then the rows rise in order, parted by
 * hairlines; `highlight` puts one row on a surface band. The type is the
 * template's size, narrowed only as far as the widest row needs to fit the
 * safe area.
 */
export function table(props: TableProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const t = props.data;
  const cols = tableColumns(props);
  const head = cols.map((c) => t.columns[c.index]!);
  const body = t.rows.map((r) => cols.map((c) => tableCell(r[c.index], c.format)));
  // Room per column in em: its longest cell or the longest word of its header, plus the gap before it.
  const gapEm = 1.6;
  const pad = 0.5;
  const colEm = cols.map((_, j) => Math.max(...head[j]!.split(' ').map(textEm), ...body.map((r) => textEm(r[j]!))));
  const widthEm = colEm.reduce((a, w) => a + w, 0) + gapEm * (cols.length - 1) + pad * 2;
  // As large as the template's size allows, narrowed for the widest row and for the height left under the title.
  const base = l.unit * (l.direction === 'row' ? 4.6 : 5);
  const titleLines = props.title ? Math.ceil((textEm(props.title) * 7 * l.unit * 0.92) / l.box.width) : 0;
  const room = l.box.height - (props.title ? (titleLines * 7.7 + 4) * l.unit : 0) - (props.source ? 6 * l.unit : 0);
  const heightEm = (body.length + 1) * 2 + 0.6;
  const fontPx = Math.min(base, l.box.width / widthEm, room / heightEm);

  const n = body.length;
  const first = props.title ? 0.4 : 0.15;
  const rowsAt = first + 0.35;
  const gap = Math.min(0.2, (ctx.seconds * 0.35) / n);
  const k = timeScale(ctx, rowsAt + (n - 1) * gap + 0.5);
  const align = (j: number) => (cols[j]!.numeric ? ' rfc-tb-num' : '') + (j === 0 ? ' rfc-tb-first' : '') + (j === cols.length - 1 ? ' rfc-tb-last' : '');
  const lead = props.highlight === undefined ? -1 : body.findIndex((r) => r[0] === props.highlight);
  const headCells = head.map((h, j) => `<div class="rfc-tb-h${align(j)}" style="animation:${anim('rfc-fade', 0.4 * k, EASE_OUT, first * k)}">${esc(h)}</div>`).join('');
  const rows = body
    .map((r, i) => {
      const style = `animation:${anim('rfc-rise', 0.45 * k, EASE_OUT, (rowsAt + i * gap) * k)}`;
      return r.map((c, j) => `<div class="rfc-tb-c${align(j)}${i === lead ? ' rfc-tb-lead' : ''}" style="${style}">${esc(c)}</div>`).join('');
    })
    .join('');
  const plot =
    `<div class="rfc-tb-fit" data-rf-fit data-rf-fit-tol=".05" data-rf-fit-min="${Math.floor(l.unit * 2.4)}">` +
    `<div class="rfc-tb-grid" style="--rfc-cols:${cols.length};min-width:min(100%,${Math.max(24, widthEm * 1.25).toFixed(1)}em)">` +
    headCells +
    `<span class="rfc-tb-rule" style="animation:${anim('rfc-grow-x', 0.6 * k, EASE_OUT, (first + 0.1) * k)}"></span>` +
    rows +
    '</div></div>';
  const frame = chartFrame('rfc-tb', props.title, props.source, plot, k);
  const css =
    frame.css +
    `.rfc-tb-fit{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;font-size:${px(fontPx)}}` +
    `.rfc-tb-grid{margin:auto 0;width:fit-content;max-width:100%;display:grid;grid-template-columns:minmax(max-content,1fr) repeat(calc(var(--rfc-cols) - 1),max-content);font-variant-numeric:tabular-nums}` +
    `.rfc-tb-grid>div{padding:.4em 0 .4em ${gapEm}em}.rfc-tb-grid>.rfc-tb-h{padding-bottom:.6em}` +
    `.rfc-tb-grid>.rfc-tb-first{padding-left:${pad}em}.rfc-tb-grid>.rfc-tb-last{padding-right:${pad}em}` +
    `.rfc-tb-h{align-self:end;font-size:.82em;line-height:1.25;font-weight:500;color:var(--rf-muted);text-wrap:balance}` +
    `.rfc-tb-rule{grid-column:1/-1;height:max(2px,.12em);background:var(--rf-accent);transform-origin:0 50%}` +
    `.rfc-tb-c{line-height:1.2;white-space:nowrap;border-bottom:max(1px,.05em) solid ${LINE}}` +
    `.rfc-tb-num{text-align:right}` +
    `.rfc-tb-lead{background:var(--rf-surface);font-weight:600}` +
    `@keyframes rfc-grow-x{from{transform:scaleX(0)}to{transform:none}}`;
  return shell('rfc-ch-host', props, ctx, frame.body, css);
}
