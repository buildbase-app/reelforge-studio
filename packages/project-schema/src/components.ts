import { z } from 'zod';
import { builtinMediaRefs, mediaMotion, mediaRef, templateMediaProps, type PropAssetRef } from './assetRefs';
import { hexColor, slugId } from './common';
import { iconName, type PropIconRef } from './icons';
import { checkMapping, columnIndex, dataAssetRef, dataTable, formatValue, isNumericColumn, numberFormatProps } from './data-input';
import { numberLocale } from './number-format';
import type { TemplateDefinition, ThemeTokenName } from './templates';

/**
 * The motion component library (#382): small, single-purpose templates (a
 * lower third, numbered steps, a big number, a quote card, ...) with strict
 * props, catalogue metadata (#381: title, jobs, tags, examples, and per-field
 * `role` and `maxChars` guidance in the JSON Schema), theme tokens only, and
 * layout in units inside the content safe area, so each one reflows at every
 * output size. The html engine draws them (packages/engine-html/src/components);
 * every animation is a CSS animation the renderer seeks to frame / fps.
 */

/** What a template is for (#381). An agent filters the catalogue by these. */
export const TEMPLATE_JOBS = ['hook', 'title', 'list', 'explain', 'compare', 'quote', 'data', 'demo', 'lower-third', 'transition', 'end-card'] as const;
export type TemplateJob = (typeof TEMPLATE_JOBS)[number];

/** Per-field catalogue metadata (#381), emitted into the props JSON Schema. `maxChars` is guidance; the hard limit is `maxLength`. */
type FieldRole = 'content' | 'style' | 'timing' | 'layout';
const field = (role: FieldRole, description: string, extra: { maxChars?: number; example?: unknown } = {}) => ({ role, description, ...extra });

/** Scene-level colour overrides every built-in template has (the theme decides otherwise). */
const colourOverrides = {
  accent: hexColor.optional().meta(field('style', 'Overrides the theme accent colour for this scene')),
  background: hexColor.optional().meta(field('style', 'Overrides the theme background colour for this scene')),
};

export const lowerThirdProps = z
  .object({
    name: z.string().min(1).max(48).meta(field('content', 'The person or place named, on one line', { maxChars: 28, example: 'Amara Okafor' })),
    title: z.string().max(80).optional().meta(field('content', 'Role, organisation or location under the name; wraps to two lines at most', { maxChars: 48, example: 'Head of climate research' })),
    align: z.enum(['left', 'right']).default('left').meta(field('layout', 'Which bottom corner of the safe area the plate sits in')),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict();

export const numberedStepsProps = z
  .object({
    title: z.string().max(60).optional().meta(field('content', 'Heading above the steps', { maxChars: 40, example: 'Ship a release in three steps' })),
    steps: z
      .array(
        z
          .object({
            title: z.string().min(1).max(48).meta(field('content', 'What to do, as a short imperative', { maxChars: 28, example: 'Tag the commit' })),
            body: z.string().max(100).optional().meta(field('content', 'One line of detail', { maxChars: 64 })),
          })
          .strict()
      )
      .min(2)
      .max(5)
      .meta(field('content', '2-5 steps, numbered 1 to n and revealed in order')),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict();

/**
 * big-number shows one number (#972): its prefix and suffix are a sign or a unit, never digits. Agents put ranges
 * ("25" with the suffix "-30 s") and times in two units ("3" with "min 40 s") into it; the counter then rolls the first
 * number under text that already holds the rest. The message names where such a value belongs.
 */
const NO_DIGITS = /^[^0-9]*$/;
const affixMessage = (which: string) =>
  `the ${which} holds no digits: big-number counts to one number. A range ("25-30 s"), a second number or a time in two units ("3 min 40 s") is text: count it in one unit (value 220, suffix " s"), put the rest in label or context, or use a template for text or several facts (stat-grid, checklist, numbered-steps, feature-card, html-title)`;

export const bigNumberProps = z
  .object({
    value: z.number().finite().min(-1e12).max(1e12).meta(field('content', 'The number the counter lands on', { example: 48210 })),
    from: z.number().finite().min(-1e12).max(1e12).default(0).meta(field('content', 'Where the counter starts (default 0)')),
    decimals: z.number().int().min(0).max(3).default(0).meta(field('content', 'Fraction digits shown')),
    prefix: z.string().max(4).regex(NO_DIGITS, affixMessage('prefix')).optional().meta(field('content', 'Before the number, e.g. a currency sign; no digits', { example: '$' })),
    suffix: z.string().max(8).regex(NO_DIGITS, affixMessage('suffix')).optional().meta(field('content', 'After the number, e.g. % or a unit; no digits (not a range or a second number)', { example: '%' })),
    label: z.string().min(1).max(80).meta(field('content', 'What the number counts', { maxChars: 48, example: 'Orders shipped in October' })),
    context: z.string().max(80).optional().meta(field('content', 'A comparison that gives the number meaning', { maxChars: 40, example: '+12% vs September' })),
    locale: numberLocale.optional().meta(field('style', 'BCP 47 tag for digit grouping and digits (default en-US)', { example: 'de-DE' })),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict();

export const quoteCardProps = z
  .object({
    quote: z.string().min(1).max(240).meta(field('content', 'The quotation, without quotation marks (the card draws them)', { maxChars: 160 })),
    author: z.string().min(1).max(60).meta(field('content', 'Who said it', { maxChars: 32, example: 'Grace Hopper' })),
    source: z.string().max(80).optional().meta(field('content', 'Role, publication or year', { maxChars: 48 })),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict();

/** The chart templates share `data` (#437) and `format`; each names the columns it reads. */
const chartData = {
  title: z.string().max(80).optional().meta(field('content', 'What the chart shows, as a sentence', { maxChars: 48, example: 'Revenue doubled after the spring launch' })),
  data: dataTable.meta(field('content', 'The table: `columns` (names) and `rows` (one cell per column). The same table can feed every chart template')),
  format: numberFormatProps.default({ decimals: 0 }).meta(field('style', 'How values print: `decimals`, `prefix`, `suffix`, `locale`')),
  source: z.string().max(80).optional().meta(field('content', 'Where the numbers come from, printed small under the chart', { maxChars: 48 })),
};
const col = (description: string) => z.string().min(1).max(40).optional().meta(field('content', description));

export const barChartProps = z
  .object({
    ...chartData,
    label: col('Column of bar names (default: the first column)'),
    value: col('Column of bar values (default: the first number column after the label)'),
    highlight: z.string().max(60).optional().meta(field('content', 'The bar to pick out in the accent colour (its label); the others go muted')),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict()
  .superRefine((p, ctx) => {
    if (p.data.rows.length > 10) ctx.addIssue({ code: 'custom', path: ['data', 'rows'], message: 'a bar chart reads up to 10 bars' });
    const l = columnIndex(p.data, p.label);
    checkMapping(p.data, [{ prop: 'label', index: l, name: p.label }, { prop: 'value', index: columnIndex(p.data, p.value, (i) => i !== l && isNumericColumn(p.data, i)), name: p.value, numeric: true }], ctx);
  });

export const lineChartProps = z
  .object({
    ...chartData,
    x: col('Column along the horizontal axis, in order (default: the first column)'),
    series: z.array(z.string().min(1).max(40)).min(1).max(3).optional().meta(field('content', '1-3 number columns drawn as lines (default: every number column, up to 3). The first is the story: accent colour, end value labelled')),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict()
  .superRefine((p, ctx) => {
    if (p.data.rows.length < 2) ctx.addIssue({ code: 'custom', path: ['data', 'rows'], message: 'a line needs at least 2 rows' });
    const x = columnIndex(p.data, p.x);
    const names = p.series ?? p.data.columns.filter((_, i) => i !== x && isNumericColumn(p.data, i)).slice(0, 3);
    checkMapping(p.data, [{ prop: 'x', index: x, name: p.x }, ...(names.length ? names : [undefined]).map((n) => ({ prop: 'series', index: n === undefined ? -1 : p.data.columns.indexOf(n), name: n, numeric: true }))], ctx);
  });

export const statGridProps = z
  .object({
    ...chartData,
    label: col('Column of stat names (default: the first column)'),
    value: col('Column of values (default: the second column); numbers print with `format`, text prints as written'),
    context: col('Optional column of comparisons shown under each value, e.g. "+12% vs 2025"'),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict()
  .superRefine((p, ctx) => {
    const n = p.data.rows.length;
    if (n < 2 || n > 6) ctx.addIssue({ code: 'custom', path: ['data', 'rows'], message: 'a stat grid shows 2-6 stats (one per row)' });
    const l = columnIndex(p.data, p.label);
    const refs = [{ prop: 'label', index: l, name: p.label }, { prop: 'value', index: columnIndex(p.data, p.value, (i) => i !== l), name: p.value }];
    if (p.context !== undefined) refs.push({ prop: 'context', index: p.data.columns.indexOf(p.context), name: p.context });
    checkMapping(p.data, refs, ctx);
  });

/** A pie draws at most this many slices; more rows keep the largest and sum the rest into one "other" slice. */
export const PIE_MAX_SLICES = 7;

export const pieChartProps = z
  .object({
    ...chartData,
    label: col('Column of slice names (default: the first column)'),
    value: col('Column of slice values, each zero or more (default: the first number column after the label)'),
    donut: z.boolean().default(false).meta(field('style', 'A ring instead of a full pie, with the lead slice\'s share in the middle')),
    show: z.enum(['percent', 'value', 'both']).default('percent').meta(field('content', 'What the legend prints beside each name: the share (percent of the total, computed from the data, adding up to 100), the value with `format`, or both')),
    highlight: z.string().max(60).optional().meta(field('content', 'The lead slice, in the accent colour (its label; default the first row); the others take neutral steps')),
    other: z.string().min(1).max(24).default('Other').meta(field('content', `Name of the slice that sums the smallest rows when there are more than ${PIE_MAX_SLICES}`, { maxChars: 16 })),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict()
  .superRefine((p, ctx) => {
    if (p.data.rows.length < 2) ctx.addIssue({ code: 'custom', path: ['data', 'rows'], message: 'a pie needs at least 2 rows (slices)' });
    const l = columnIndex(p.data, p.label);
    const v = columnIndex(p.data, p.value, (i) => i !== l && isNumericColumn(p.data, i));
    checkMapping(p.data, [{ prop: 'label', index: l, name: p.label }, { prop: 'value', index: v, name: p.value, numeric: true }], ctx);
    if (l < 0 || v < 0 || !isNumericColumn(p.data, v)) return;
    p.data.rows.forEach((r, i) => {
      const c = r[v];
      if (typeof c !== 'number' || c < 0) ctx.addIssue({ code: 'custom', path: ['data', 'rows', i, v], message: `row ${i + 1}: a slice needs a value of zero or more (got ${c === null ? 'none' : c})` });
    });
    if (p.data.rows.every((r) => r[v] === 0)) ctx.addIssue({ code: 'custom', path: ['data', 'rows'], message: 'every value is zero: a pie needs a total above zero' });
    if (p.highlight !== undefined && !p.data.rows.some((r) => (r[l] === null ? '' : String(r[l])) === p.highlight)) ctx.addIssue({ code: 'custom', path: ['highlight'], message: `no row labelled "${p.highlight}" in column "${p.data.columns[l]}"` });
  });

/** A table shows at most this many rows and columns, and the longest cells of its columns add up to at most TABLE_MAX_CHARS characters, so it stays readable on a 9:16 frame. */
export const TABLE_MAX_ROWS = 8;
export const TABLE_MAX_COLUMNS = 5;
export const TABLE_MAX_CHARS = 44;

export const tableProps = z
  .object({
    ...chartData,
    // Shorter than a chart's title: with 8 rows and a source, a longer one leaves too little height on 9:16.
    title: z.string().max(60).optional().meta(field('content', 'What the table shows, as a sentence', { maxChars: 40, example: 'Orders by region, first quarter' })),
    show: z.array(z.string().min(1).max(40)).min(2).max(TABLE_MAX_COLUMNS).optional().meta(field('content', `The columns to show, in order (2-${TABLE_MAX_COLUMNS}; default: every column, when there are ${TABLE_MAX_COLUMNS} or fewer)`)),
    formats: z.record(z.string().min(1).max(40), numberFormatProps).optional().meta(field('style', 'A number format for one column by its name, in place of `format`, e.g. { "Revenue": { "prefix": "$" } }')),
    highlight: z.string().max(60).optional().meta(field('content', 'The row to mark (the text of its first shown cell): it sits on a surface band')),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict()
  .superRefine((p, ctx) => {
    const t = p.data;
    if (t.rows.length > TABLE_MAX_ROWS) ctx.addIssue({ code: 'custom', path: ['data', 'rows'], message: `a table shows up to ${TABLE_MAX_ROWS} rows; this data has ${t.rows.length}: split it over two scenes, or show it as a chart` });
    if (p.show === undefined && t.columns.length > TABLE_MAX_COLUMNS) ctx.addIssue({ code: 'custom', path: ['show'], message: `the data has ${t.columns.length} columns; a table shows up to ${TABLE_MAX_COLUMNS}: name them in \`show\`` });
    (p.show ?? []).forEach((name, i) => {
      if (!t.columns.includes(name)) ctx.addIssue({ code: 'custom', path: ['show', i], message: `\`show\`: no column "${name}" in data.columns` });
    });
    for (const name of Object.keys(p.formats ?? {})) if (!t.columns.includes(name)) ctx.addIssue({ code: 'custom', path: ['formats', name], message: `\`formats\`: no column "${name}" in data.columns` });
    const cols = tableColumns(p);
    if (!cols.length) return;
    // Width: each column is as wide as its longest cell or the longest word of its header (headers wrap at spaces).
    const widths = cols.map((c) => ({ name: t.columns[c.index]!, chars: Math.max(...t.columns[c.index]!.split(' ').map((w) => [...w].length), ...t.rows.map((r) => [...tableCell(r[c.index], c.format)].length)) }));
    const total = widths.reduce((a, w) => a + w.chars, 0);
    if (total > TABLE_MAX_CHARS) {
      const list = widths.map((w) => `${w.name} ${w.chars}`).join(', ');
      ctx.addIssue({ code: 'custom', path: ['data'], message: `the table is ${total} characters wide (the longest cell of each shown column: ${list}); up to ${TABLE_MAX_CHARS} stay readable on a 9:16 frame: shorten the longest cells or show fewer columns` });
    }
    if (p.highlight !== undefined && !t.rows.some((r) => tableCell(r[cols[0]!.index], cols[0]!.format) === p.highlight)) ctx.addIssue({ code: 'custom', path: ['highlight'], message: `no row whose first shown cell is "${p.highlight}"` });
  });

/** The shown columns of a table: index in `data`, number format, and whether they hold numbers (right-aligned). */
export function tableColumns(p: { data: z.infer<typeof dataTable>; show?: string[] | undefined; format: z.infer<typeof numberFormatProps>; formats?: Record<string, z.infer<typeof numberFormatProps>> | undefined }): Array<{ index: number; numeric: boolean; format: z.infer<typeof numberFormatProps> }> {
  const names = p.show ?? p.data.columns.slice(0, TABLE_MAX_COLUMNS);
  return names.flatMap((n) => {
    const index = p.data.columns.indexOf(n);
    return index < 0 ? [] : [{ index, numeric: isNumericColumn(p.data, index), format: p.formats?.[n] ?? p.format }];
  });
}

/** A table cell as printed: a number with its column's format, text as written, a dash for a missing value. */
export const tableCell = (c: string | number | null | undefined, f: z.infer<typeof numberFormatProps>) => (c === null || c === undefined ? '–' : typeof c === 'number' ? formatValue(c, f) : c);

/**
 * A chart template's props as a manifest writes them (#434): the table inline in `data`, or `dataAsset` naming a
 * stored CSV, TSV or JSON file of the manifest's assets; exactly one of the two. With `data`, every check of the
 * chart runs here; with `dataAsset`, the server reads the file, puts its table in `data` and runs them then
 * (validate_project, and every render before the scene is drawn). Engines get the resolved props (`data`).
 */
export function withDataAsset(resolved: z.ZodObject): z.ZodType {
  const shape = resolved.shape as Record<string, z.ZodType>;
  return z
    .object({
      ...shape,
      data: dataTable.optional().meta(field('content', 'The table: `columns` (names) and `rows` (one cell per column). The same table can feed every chart template. Give `data` or `dataAsset`')),
      dataAsset: dataAssetRef.optional().meta(field('content', 'A stored data file (CSV, TSV or JSON in the manifest\'s assets) to read the table from instead of `data`: `asset`, and optional `columns` (pick and order), `rename` and `rows` { from, count }. The mapping props name its columns')),
    })
    .strict()
    .superRefine((p, ctx) => {
      if ((p.data === undefined) === (p.dataAsset === undefined)) {
        ctx.addIssue({ code: 'custom', path: [p.data === undefined ? 'data' : 'dataAsset'], message: p.data === undefined ? 'give `data` (the table) or `dataAsset` (a stored CSV, TSV or JSON file)' : 'give `data` or `dataAsset`, not both' });
        return;
      }
      if (p.dataAsset !== undefined) return;
      const r = resolved.safeParse(p);
      if (!r.success) for (const issue of r.error.issues) ctx.addIssue({ code: 'custom', path: issue.path as Array<string | number>, message: issue.message });
    });
}

/** Asset references of a chart's props: the media props, and the data file of `dataAsset`. */
export function chartAssetRefs(props: unknown): PropAssetRef[] {
  const p = (props ?? {}) as { dataAsset?: { asset?: unknown } };
  const refs = builtinMediaRefs(props);
  if (p.dataAsset && typeof p.dataAsset.asset === 'string') refs.push({ path: ['dataAsset', 'asset'], asset: p.dataAsset.asset, mediaTypes: ['data'] });
  return refs;
}

export const compareProps = z
  .object({
    title: z.string().max(60).optional().meta(field('content', 'Heading above the comparison', { maxChars: 40, example: 'Renting or buying a bike for the summer' })),
    left: z.string().min(1).max(32).meta(field('content', 'Label of the left column (the top block on tall frames), e.g. Myth, Question, Pros, This plan', { maxChars: 20, example: 'Renting' })),
    right: z.string().min(1).max(32).meta(field('content', 'Label of the right column (the lower block on tall frames), e.g. Fact, Answer, Cons, That plan', { maxChars: 20, example: 'Buying' })),
    rows: z
      .array(
        z
          .object({
            left: z.string().min(1).max(72).meta(field('content', 'The left point of this pair', { maxChars: 48, example: 'Pay by the week' })),
            right: z.string().min(1).max(72).meta(field('content', 'The right point of this pair', { maxChars: 48, example: 'Pay once, up front' })),
          })
          .strict()
      )
      .min(1)
      .max(5)
      .meta(field('content', '1-5 pairs of points, revealed in order; on wide frames each pair shares a row')),
    emphasis: z.enum(['right', 'left', 'none']).default('right').meta(field('style', 'The side that leads: its rule is the accent and its points are in the text colour, the other side is muted (for myth and fact, lead with the fact). none: both sides alike')),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict();

/** The generic devices of a device frame (#437): plain shapes, no brand outline, notch, button layout or logo. */
export const DEVICE_KINDS = ['phone', 'tablet', 'laptop', 'browser'] as const;

export const deviceFrameProps = z
  .object({
    device: z.enum(DEVICE_KINDS).meta(field('layout', 'The generic frame drawn around the screen: phone (9:19.5), tablet (3:4), laptop (16:10, with a base) or browser (a window with an address bar, 16:10)')),
    landscape: z.boolean().default(false).meta(field('layout', 'Phone and tablet only: turn the device on its side')),
    screen: mediaRef
      .omit({ dim: true })
      .extend({
        fit: z.enum(['cover', 'contain']).default('cover').describe('cover: fill the screen and crop; contain: show the whole picture inside the screen'),
        motion: mediaMotion
          .default('none')
          .describe(
            "A slow pan and zoom over the screen (#436's shared form): a preset runs linear from the first frame until the exit (zoom-in, zoom-out; a pan travels the picture at 1.15 from one edge to the other: pan-left moves the view to the left, so the picture slides right), or { from, to, easing, startSeconds, endSeconds }; none keeps it still"
          ),
      })
      .meta(field('content', "What is on the screen: the id of an image or video in the manifest's assets, its fit, focus, in-point and motion; never dimmed")),
    title: z.string().max(60).optional().meta(field('content', 'Heading beside the device (above it when that leaves the device larger)', { maxChars: 40, example: 'Plan the week from your phone' })),
    caption: z.string().max(120).optional().meta(field('content', 'One or two lines under the heading', { maxChars: 72 })),
    address: z.string().max(48).optional().meta(field('content', 'Browser only: the text in the address bar, printed as written and muted', { maxChars: 32, example: 'example.org/planner' })),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict()
  .superRefine((p, ctx) => {
    if (p.landscape && (p.device === 'laptop' || p.device === 'browser')) ctx.addIssue({ code: 'custom', path: ['landscape'], message: `a ${p.device} is always landscape: \`landscape\` is for a phone or a tablet` });
    if (p.address !== undefined && p.device !== 'browser') ctx.addIssue({ code: 'custom', path: ['address'], message: 'only a browser window has an address bar' });
  });

/** Asset references of a device frame: the screen's image or video, then the scene's own media and logo. */
function deviceFrameMediaRefs(props: unknown): PropAssetRef[] {
  const s = ((props ?? {}) as { screen?: { asset?: unknown; start?: unknown } }).screen;
  const own: PropAssetRef[] = typeof s?.asset === 'string' ? [{ path: ['screen', 'asset'], asset: s.asset, mediaTypes: ['image', 'video'], ...(typeof s.start === 'number' ? { start: s.start } : {}) }] : [];
  return [...own, ...builtinMediaRefs(props)];
}

/** A chat longer than this many characters does not stay readable on a 9:16 frame. */
export const CHAT_MAX_CHARS = 420;

export const chatProps = z
  .object({
    messages: z
      .array(
        z
          .object({
            side: z.enum(['left', 'right']).meta(field('content', 'Who sends it: right is the person the story follows, left the other person')),
            text: z.string().min(1).max(140).meta(field('content', 'The message, as written', { maxChars: 90, example: 'Is the workshop still on for Saturday?' })),
          })
          .strict()
      )
      .min(2)
      .max(8)
      .meta(field('content', `2-8 messages, revealed one by one, each held long enough to read; ${CHAT_MAX_CHARS} characters in all at most`)),
    names: z
      .object({
        left: z.string().min(1).max(24).optional().meta(field('content', 'Name over the left messages', { maxChars: 16, example: 'Sam' })),
        right: z.string().min(1).max(24).optional().meta(field('content', 'Name over the right messages', { maxChars: 16, example: 'Ana' })),
      })
      .strict()
      .optional()
      .meta(field('content', 'Names printed small over the first message of each turn')),
    typing: z.boolean().default(false).meta(field('style', 'Show three dots on the left before each left message, as if the other person were typing')),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict()
  .superRefine((p, ctx) => {
    const chars = p.messages.reduce((n, m) => n + m.text.length, 0);
    if (chars > CHAT_MAX_CHARS) ctx.addIssue({ code: 'custom', path: ['messages'], message: `the messages are ${chars} characters in all; up to ${CHAT_MAX_CHARS} stay readable on a 9:16 frame: shorten them or split the chat over two scenes` });
  });

export const pollProps = z
  .object({
    question: z.string().min(1).max(100).meta(field('content', 'The question asked', { maxChars: 64, example: 'Which day suits the repair cafe best?' })),
    options: z
      .array(
        z
          .object({
            label: z.string().min(1).max(48).meta(field('content', 'The answer', { maxChars: 28, example: 'Saturday morning' })),
            votes: z.number().finite().min(0).max(1e12).meta(field('content', 'Votes for it (a count, or a share: only the proportions matter)', { example: 412 })),
          })
          .strict()
      )
      .min(2)
      .max(5)
      .meta(field('content', '2-5 answers in the order asked; each gets its share of the votes as a whole percent, adding up to 100')),
    winner: z.boolean().default(true).meta(field('style', 'Mark the answer with the most votes in the accent (none when two or more tie for the most)')),
    note: z.string().max(80).optional().meta(field('content', 'A small line under the results, e.g. how many voted and when', { maxChars: 48, example: 'Example data: 1,024 votes' })),
    locale: numberLocale.optional().meta(field('style', 'BCP 47 tag for the percent signs and digits (default en-US)', { example: 'de-DE' })),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict()
  .superRefine((p, ctx) => {
    if (!p.options.some((o) => o.votes > 0)) ctx.addIssue({ code: 'custom', path: ['options'], message: 'every answer has 0 votes: a poll needs at least one vote to show results' });
  });

/** The index of the answer with the most votes, or -1 when two or more tie for the most. */
export function pollWinner(votes: number[]): number {
  const top = Math.max(...votes);
  return votes.filter((v) => v === top).length === 1 ? votes.indexOf(top) : -1;
}

export const checklistProps = z
  .object({
    title: z.string().max(60).optional().meta(field('content', 'Heading above the list', { maxChars: 40, example: 'Before you go live' })),
    items: z
      .array(
        z
          .object({
            text: z.string().min(1).max(60).meta(field('content', 'The item, as a short line', { maxChars: 36, example: 'Back up the database' })),
            done: z.boolean().default(true).meta(field('content', 'Ticked (true, the default) or still open (false): an open item keeps an empty box and muted text')),
          })
          .strict()
      )
      .min(2)
      .max(6)
      .meta(field('content', '2-6 items, ticked in order')),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict();

export const timelineProps = z
  .object({
    title: z.string().max(60).optional().meta(field('content', 'Heading above the timeline', { maxChars: 40, example: 'From idea to launch' })),
    steps: z
      .array(
        z
          .object({
            label: z.string().min(1).max(24).meta(field('content', 'A date or a short marker, as written', { maxChars: 12, example: 'March 2026' })),
            title: z.string().min(1).max(48).meta(field('content', 'What happened or happens at this point', { maxChars: 28, example: 'First prototype' })),
          })
          .strict()
      )
      .min(2)
      .max(6)
      .meta(field('content', '2-6 steps in order along the line')),
    current: z.number().int().min(1).max(6).optional().meta(field('content', 'The step you are at, 1 to n (default: the last); the line is filled up to it and the steps after it stay muted')),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict()
  .superRefine((p, ctx) => {
    if (p.current !== undefined && p.current > p.steps.length) ctx.addIssue({ code: 'custom', path: ['current'], message: `current is ${p.current}, but there are ${p.steps.length} steps` });
  });

export const sectionDividerProps = z
  .object({
    number: z.string().min(1).max(6).meta(field('content', 'The section number as it should print, e.g. 03, 3 or IV', { maxChars: 4, example: '03' })),
    title: z.string().min(1).max(60).meta(field('content', 'The section title', { maxChars: 36, example: 'Pricing and plans' })),
    kicker: z.string().max(40).optional().meta(field('content', 'A short line above the title, e.g. "Part two"', { maxChars: 24 })),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict();

export const countdownProps = z
  .object({
    from: z.number().int().min(1).max(60).meta(field('content', 'Whole seconds to count down from; the number changes on each whole second of the scene, so make the scene this long plus a second', { example: 5 })),
    label: z.string().max(24).optional().meta(field('content', 'Shown in place of 0 when the count ends, e.g. "Live now"', { maxChars: 16 })),
    caption: z.string().max(60).optional().meta(field('content', 'A line above the number, e.g. "The session starts in"', { maxChars: 36 })),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict();

/** One side of a before-after split: a label, a line of text and/or a picture. */
const comparePane = (side: string, label: string) =>
  z
    .object({
      label: z.string().min(1).max(24).default(label).meta(field('content', `The small label of the ${side} side`, { maxChars: 12, example: label })),
      text: z.string().max(60).optional().meta(field('content', `What the ${side} state is, in a line`, { maxChars: 36 })),
      media: mediaRef.optional().meta(field('content', `A picture of the ${side} state: the id of an image in the manifest's assets, its fit, focus and dim`)),
    })
    .strict()
    .refine((p) => p.text !== undefined || p.media !== undefined, { message: 'give the side a `text`, a `media` picture or both' });

export const beforeAfterProps = z
  .object({
    title: z.string().max(60).optional().meta(field('content', 'Heading above the comparison', { maxChars: 40, example: 'The workshop, a year apart' })),
    before: comparePane('before', 'Before'),
    after: comparePane('after', 'After'),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict();

/** Asset references of a before-after scene: the pictures of both sides, then the scene's own media and logo. */
function beforeAfterMediaRefs(props: unknown): PropAssetRef[] {
  const p = (props ?? {}) as Record<string, { media?: { asset?: unknown } } | undefined>;
  const out: PropAssetRef[] = [];
  for (const side of ['before', 'after'] as const) {
    const a = p[side]?.media?.asset;
    if (typeof a === 'string') out.push({ path: [side, 'media', 'asset'], asset: a, mediaTypes: ['image'] });
  }
  return [...out, ...builtinMediaRefs(props)];
}

export const ctaEndCardProps = z
  .object({
    headline: z.string().min(1).max(60).meta(field('content', 'What to do next, as a short sentence', { maxChars: 40, example: 'Book a seat at the next workshop' })),
    action: z.string().min(1).max(48).meta(field('content', 'Where to do it: a URL, a handle or a place, printed as written', { maxChars: 32, example: 'example.org/workshop' })),
    mark: z
      .object({
        asset: slugId.describe("Id of an image in the manifest's assets (PNG, JPEG, WebP, GIF or SVG)"),
        size: z.number().min(6).max(40).default(14).describe('Height of the logo in layout units (1 % of the shorter side)'),
      })
      .strict()
      .optional()
      .meta(field('content', 'A logo drawn above the headline, part of the card (unlike `logo`, which sits in a corner)')),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict();

/** Asset references of a call-to-action end card: its mark, then the scene's own media and logo. */
function ctaMediaRefs(props: unknown): PropAssetRef[] {
  const a = ((props ?? {}) as { mark?: { asset?: unknown } }).mark?.asset;
  return [...(typeof a === 'string' ? [{ path: ['mark', 'asset'], asset: a, mediaTypes: ['image'] as const }] : []), ...builtinMediaRefs(props)];
}

/** A picture a template places in its own layout (D-156): an image asset, drawn whole or cropped, never dimmed. */
const placedPicture = z
  .object({
    asset: slugId.describe("Id of an image in the manifest's assets (PNG, JPEG, WebP, GIF or SVG)"),
    fit: z.enum(['cover', 'contain']).default('cover').describe('cover: fill the box and crop; contain: show the whole picture inside the box'),
    focus: z
      .object({ x: z.number().min(0).max(100).default(50), y: z.number().min(0).max(100).default(50) })
      .strict()
      .optional()
      .describe('Point kept in view when cropping, in percent of the picture (default the centre)'),
  })
  .strict();

export const featureCardProps = z
  .object({
    kicker: z.string().max(40).optional().meta(field('content', 'A short line above the title, e.g. the product area', { maxChars: 24, example: 'Scheduling' })),
    title: z.string().min(1).max(60).meta(field('content', 'The feature, as a short statement', { maxChars: 40, example: 'Book a room from the calendar' })),
    points: z
      .array(z.string().min(1).max(72).meta(field('content', 'One point, as a short line', { maxChars: 44, example: 'See which rooms are free as you pick a time' })))
      .min(1)
      .max(3)
      .meta(field('content', '1-3 short points under the title, revealed in order')),
    image: placedPicture.optional().meta(field('content', 'A picture of the feature beside the text (above it on tall frames): an image asset, its fit and focus')),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict();

/** Two callout points closer than this (percent of the screenshot) would put one marker over the other. */
const CALLOUT_SPACING = 12;

export const calloutProps = z
  .object({
    title: z.string().max(60).optional().meta(field('content', 'Heading above the screenshot', { maxChars: 40, example: 'Where to find the export settings' })),
    screenshot: z
      .object({ asset: slugId.describe("Id of an image in the manifest's assets (PNG, JPEG, WebP, GIF or SVG)") })
      .strict()
      .meta(field('content', 'The screenshot: an image asset, drawn whole (never cropped) and as large as the safe area allows')),
    callouts: z
      .array(
        z
          .object({
            x: z.number().min(0).max(100).meta(field('layout', 'Where the callout points across the screenshot, in percent of its width (0 is the left edge)', { example: 58 })),
            y: z.number().min(0).max(100).meta(field('layout', 'Where the callout points down the screenshot, in percent of its height (0 is the top edge)', { example: 22 })),
            label: z.string().min(1).max(48).meta(field('content', 'What is at that point, as a short line', { maxChars: 32, example: 'Choose the Export tab' })),
          })
          .strict()
      )
      .min(1)
      .max(3)
      .meta(field('content', `1-3 numbered points on the screenshot, at least ${CALLOUT_SPACING} percent apart; each gets a ring and a number, and its label is listed beside the screenshot`)),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict()
  .superRefine((p, ctx) => {
    p.callouts.forEach((a, i) => {
      for (let j = 0; j < i; j++) {
        const b = p.callouts[j]!;
        if (Math.hypot(a.x - b.x, a.y - b.y) < CALLOUT_SPACING) ctx.addIssue({ code: 'custom', path: ['callouts', i], message: `callouts ${j + 1} and ${i + 1} are closer than ${CALLOUT_SPACING} percent of the screenshot; their markers would overlap` });
      }
    });
  });

export const logoRevealProps = z
  .object({
    mark: z
      .object({
        asset: slugId.describe("Id of an image in the manifest's assets (an SVG or a PNG with transparency reads best)"),
        size: z.number().min(10).max(60).default(30).describe('Height of the logo in layout units (1 % of the shorter side); a wide logo is narrowed to the safe area'),
      })
      .strict()
      .meta(field('content', 'The logo, drawn whole and centred (unlike `logo`, which sits in a corner)')),
    tagline: z.string().max(60).optional().meta(field('content', 'A line under the logo', { maxChars: 40, example: 'Furniture made to be repaired' })),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict();

export const titleOverMediaProps = z
  .object({
    headline: z.string().min(1).max(80).meta(field('content', 'The title, as a short sentence', { maxChars: 48, example: 'A week on the north coast path' })),
    subline: z.string().max(120).optional().meta(field('content', 'One line under the headline', { maxChars: 80, example: 'Five days on foot, from the harbour to the lighthouse' })),
    media: mediaRef
      .extend({ dim: z.number().min(0).max(0.9).default(0).describe('How much the background colour covers the whole picture: 0 (none, the default here: the scrim keeps the text readable) to 0.9') })
      .meta(field('content', 'The picture or clip behind the title: the id of an image or video in the manifest\'s assets, its fit, focus and in-point')),
    scrim: z.number().min(0.5).max(0.95).default(0.75).meta(field('style', 'How strongly the background colour covers the picture behind the text, 0.5 to 0.95; it fades out above the text. The validator warns when the text would not meet WCAG contrast over the brightest (or darkest) picture')),
    accent: colourOverrides.accent,
    background: colourOverrides.background,
    logo: templateMediaProps.logo,
  })
  .strict();

export const tickerProps = z
  .object({
    label: z.string().max(20).optional().meta(field('content', 'A short fixed label before the moving line, e.g. "Today" or "Schedule"', { maxChars: 12, example: 'Today' })),
    items: z
      .array(z.string().min(1).max(60).meta(field('content', 'One item, as a short line', { maxChars: 40, example: 'Doors open at 9:30' })))
      .min(2)
      .max(12)
      .meta(field('content', '2-12 items that scroll past in order and repeat without a gap')),
    speed: z
      .number()
      .min(20)
      .max(600)
      .default(120)
      .meta(field('timing', 'Scroll speed in pixels per second of scene time, measured on a frame whose shorter side is 1080 px; it scales with the frame, so every size moves the same share of the frame per second. The theme speed does not change it')),
    position: z.enum(['bottom', 'top', 'middle']).default('bottom').meta(field('layout', 'Where the band sits in the content safe area')),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict();

export const outroProps = z
  .object({
    name: z.string().min(1).max(48).meta(field('content', 'Who is signing off: a name, a channel or a handle', { maxChars: 28, example: 'The workshop journal' })),
    handle: z.string().max(40).optional().meta(field('content', 'A handle or a second name line, printed as written', { maxChars: 24, example: '@workshop.example' })),
    link: z.string().max(60).optional().meta(field('content', 'A link line, printed as written and small', { maxChars: 36, example: 'example.org/journal' })),
    mark: z
      .object({
        asset: slugId.describe("Id of an image in the manifest's assets (PNG, JPEG, WebP, GIF or SVG)"),
        size: z.number().min(6).max(30).default(14).describe('Height of the logo in layout units (1 % of the shorter side)'),
      })
      .strict()
      .optional()
      .meta(field('content', 'A logo above the name, part of the card (unlike `logo`, which sits in a corner)')),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict();

/** Asset references of the images a template places under the props `keys` (each `{ asset }`), then the scene's own media and logo. */
const placedImageRefs =
  (...keys: string[]) =>
  (props: unknown): PropAssetRef[] => {
    const p = (props ?? {}) as Record<string, { asset?: unknown } | undefined>;
    const own = keys.flatMap((k) => {
      const a = p[k]?.asset;
      return typeof a === 'string' ? [{ path: [k, 'asset'], asset: a, mediaTypes: ['image'] as const }] : [];
    });
    return [...own, ...builtinMediaRefs(props)];
  };

export type LowerThirdProps = z.infer<typeof lowerThirdProps>;
export type NumberedStepsProps = z.infer<typeof numberedStepsProps>;
export type BigNumberProps = z.infer<typeof bigNumberProps>;
export type QuoteCardProps = z.infer<typeof quoteCardProps>;
export type BarChartProps = z.infer<typeof barChartProps>;
export type LineChartProps = z.infer<typeof lineChartProps>;
export type StatGridProps = z.infer<typeof statGridProps>;
export type PieChartProps = z.infer<typeof pieChartProps>;
export type TableProps = z.infer<typeof tableProps>;
export type CompareProps = z.infer<typeof compareProps>;
export type DeviceFrameProps = z.infer<typeof deviceFrameProps>;
export type ChatProps = z.infer<typeof chatProps>;
export type PollProps = z.infer<typeof pollProps>;
export type ChecklistProps = z.infer<typeof checklistProps>;
export type TimelineProps = z.infer<typeof timelineProps>;
export type SectionDividerProps = z.infer<typeof sectionDividerProps>;
export type CountdownProps = z.infer<typeof countdownProps>;
export type BeforeAfterProps = z.infer<typeof beforeAfterProps>;
export type CtaEndCardProps = z.infer<typeof ctaEndCardProps>;
export type FeatureCardProps = z.infer<typeof featureCardProps>;
export type CalloutProps = z.infer<typeof calloutProps>;
export type LogoRevealProps = z.infer<typeof logoRevealProps>;
export type TitleOverMediaProps = z.infer<typeof titleOverMediaProps>;
export type TickerProps = z.infer<typeof tickerProps>;
export type OutroProps = z.infer<typeof outroProps>;

export const iconRowProps = z
  .object({
    title: z.string().max(60).optional().meta(field('content', 'Heading above the icons', { maxChars: 40, example: 'What every plan includes' })),
    items: z
      .array(
        z
          .object({
            icon: iconName,
            label: z.string().min(1).max(40).meta(field('content', 'What the icon stands for, as a short line', { maxChars: 24, example: 'Daily backups' })),
          })
          .strict()
      )
      .min(2)
      .max(6)
      .meta(field('content', '2-6 items, each a built-in icon by name (list_assets kind=icon) and a label, shown in order')),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict();
export type IconRowProps = z.infer<typeof iconRowProps>;

/** The built-in icons an icon-row names (#441), raw or parsed props. */
function iconRowIcons(props: unknown): PropIconRef[] {
  const items = (props as { items?: unknown } | null | undefined)?.items;
  if (!Array.isArray(items)) return [];
  return items.flatMap((it, i) => (typeof (it as { icon?: unknown } | null)?.icon === 'string' ? [{ path: ['items', i, 'icon'], name: (it as { icon: string }).icon }] : []));
}

const TOKENS = ['colors.background', 'colors.surface', 'colors.text', 'colors.mutedText', 'colors.accent', 'fontFamily', 'headingWeight', 'motionSpeed', 'motion.ease', 'motion.exitEase'] as const satisfies readonly ThemeTokenName[];
const MEDIA = ' Optional `media` (a background image or video) and `logo`.';

export const COMPONENT_TEMPLATES = {
  'lower-third': {
    engine: 'html',
    title: 'Lower third',
    jobs: ['lower-third'],
    tags: ['name', 'caption', 'overlay', 'interview'],
    description:
      'A name and an optional title on a surface plate in a bottom corner of the safe area; an accent bar draws, the plate wipes open, the text rises in, and it leaves in the last half second. Paint no background with `output.alpha` to overlay it on other footage. 2-15 s.' + MEDIA,
    props: lowerThirdProps,
    minSeconds: 2,
    maxSeconds: 15,
    themeTokens: TOKENS,
    mediaAssets: builtinMediaRefs,
    examples: [
      { name: 'Amara Okafor', title: 'Head of climate research, North Sea Institute' },
      { name: 'Lisbon, Portugal', align: 'right' },
    ],
  },
  'numbered-steps': {
    engine: 'html',
    title: 'Numbered steps',
    jobs: ['list', 'explain'],
    tags: ['steps', 'how-to', 'process', 'sequence'],
    description:
      'An optional heading and 2-5 numbered steps (title and one line of detail) revealed in order, joined by an accent line that draws from one step to the next. Stacked on tall and square frames; on wide ones side by side (2-3 steps) or in two columns (4-5); text shrinks to fit. 3-20 s.' + MEDIA,
    props: numberedStepsProps,
    minSeconds: 3,
    maxSeconds: 20,
    themeTokens: TOKENS,
    mediaAssets: builtinMediaRefs,
    examples: [
      {
        title: 'Ship a release in three steps',
        steps: [
          { title: 'Tag the commit', body: 'Use the version number from the changelog' },
          { title: 'Run the release job', body: 'It builds, signs and uploads the image' },
          { title: 'Announce it', body: 'Post the notes where your users read them' },
        ],
      },
    ],
  },
  'big-number': {
    engine: 'html',
    title: 'Big number',
    jobs: ['data', 'hook'],
    tags: ['counter', 'odometer', 'stat', 'kpi', 'number'],
    description:
      'One figure that counts up from `from` to `value` with rolling digits (an odometer), with a prefix or suffix, a label and an optional comparison. Digits and grouping follow `locale`. The figure shrinks to fit. For a single number only: a range (25-30 s), a time in two units (3 min 40 s) or a step of a list is not one; use stat-grid for several figures, checklist or numbered-steps for steps, feature-card or html-title for a fact in words. 1.5-10 s.' + MEDIA,
    props: bigNumberProps,
    minSeconds: 1.5,
    maxSeconds: 10,
    themeTokens: TOKENS,
    mediaAssets: builtinMediaRefs,
    examples: [
      { value: 48210, label: 'Orders shipped in October', context: '+12% vs September' },
      { value: 99.95, decimals: 2, suffix: '%', label: 'Uptime over the last 90 days' },
      { value: 1234567.5, decimals: 1, prefix: '€', label: 'Raised for the community garden', locale: 'de-DE' },
    ],
  },
  'quote-card': {
    engine: 'html',
    title: 'Quote card',
    jobs: ['quote'],
    tags: ['quote', 'testimonial', 'citation'],
    description:
      'A quotation with an accent opening mark; the words ink in at reading pace, then the author and source appear under an accent rule. The quote shrinks to fit. 3-15 s.' + MEDIA,
    props: quoteCardProps,
    minSeconds: 3,
    maxSeconds: 15,
    themeTokens: TOKENS,
    mediaAssets: builtinMediaRefs,
    examples: [
      { quote: 'The most dangerous phrase in the language is: we have always done it this way.', author: 'Grace Hopper', source: 'Computer scientist' },
    ],
  },
  'bar-chart': {
    engine: 'html',
    title: 'Bar chart',
    jobs: ['data', 'compare'],
    tags: ['chart', 'bars', 'ranking', 'comparison'],
    description:
      'Horizontal bars from one label column and one number column of `data` (up to 10 rows), growing from a shared baseline in order, each with its value at the tip; `highlight` picks one bar out in the accent. Negative values grow left of the baseline. 3-15 s.' + MEDIA,
    props: withDataAsset(barChartProps),
    minSeconds: 3,
    maxSeconds: 15,
    themeTokens: TOKENS,
    mediaAssets: chartAssetRefs,
    examples: [
      {
        title: 'Loaves sold by day of the week',
        data: { columns: ['Day', 'Loaves'], rows: [['Mon', 120], ['Tue', 95], ['Wed', 110], ['Thu', 130], ['Fri', 210], ['Sat', 260]] },
        highlight: 'Sat',
        source: 'Example data',
      },
    ],
  },
  'line-chart': {
    engine: 'html',
    title: 'Line chart',
    jobs: ['data'],
    tags: ['chart', 'line', 'trend', 'time series'],
    description:
      'One to three number columns of `data` as lines over an x column (2-24 rows), drawn left to right on light gridlines with a few axis values; the first series is in the accent with its last value labelled, the others in text and muted colours with a legend. 3-15 s.' + MEDIA,
    props: withDataAsset(lineChartProps),
    minSeconds: 3,
    maxSeconds: 15,
    themeTokens: TOKENS,
    mediaAssets: chartAssetRefs,
    examples: [
      {
        title: 'Weekly sign-ups after the launch',
        data: { columns: ['Week', 'Sign-ups'], rows: [['W1', 1200], ['W2', 1850], ['W3', 1700], ['W4', 2600], ['W5', 3100], ['W6', 4050]] },
        source: 'Example data',
      },
      {
        title: 'Monthly revenue, this year and last',
        data: { columns: ['Month', 'This year', 'Last year'], rows: [['Jan', 41000, 35500], ['Feb', 43800, 36200], ['Mar', 52300, 40100], ['Apr', 50900, 42800], ['May', 61200, 45000]] },
        format: { decimals: 0, prefix: '$' },
        source: 'Example data',
      },
    ],
  },
  'stat-grid': {
    engine: 'html',
    title: 'Stat grid',
    jobs: ['data', 'compare'],
    tags: ['stats', 'kpi', 'numbers', 'grid'],
    description:
      'Two to six stats from `data`, one per row: a value, its label and an optional comparison, in a grid that reflows by frame shape (one row on wide frames for up to 4, two columns on square and tall ones); each tile rises in under an accent rule. 3-15 s.' + MEDIA,
    props: withDataAsset(statGridProps),
    minSeconds: 3,
    maxSeconds: 15,
    themeTokens: TOKENS,
    mediaAssets: chartAssetRefs,
    examples: [
      {
        title: 'The shop in numbers',
        data: {
          columns: ['Stat', 'Value', 'Change'],
          rows: [['Orders', 18240, '+12% vs last year'], ['Customers', 6310, null], ['Average basket', '€27', null], ['Countries shipped to', 14, '+3']],
        },
        context: 'Change',
        source: 'Example data',
      },
    ],
  },
  checklist: {
    engine: 'html',
    title: 'Checklist',
    jobs: ['list'],
    tags: ['checklist', 'to-do', 'requirements', 'progress'],
    description:
      'An optional heading and 2-6 items with a box each; the items rise in, then a tick draws in each box in order and the item turns from muted to full text. An item with `done: false` keeps an empty box and muted text. One column on tall and square frames, two on wide frames for 4-6 items; text shrinks to fit. 3-15 s.' + MEDIA,
    props: checklistProps,
    minSeconds: 3,
    maxSeconds: 15,
    themeTokens: TOKENS,
    mediaAssets: builtinMediaRefs,
    examples: [
      {
        title: 'Before you go live',
        items: [{ text: 'Back up the database' }, { text: 'Turn on error alerts' }, { text: 'Check the DNS records' }, { text: 'Write the status page note', done: false }],
      },
      { items: [{ text: 'Flour, water and salt' }, { text: 'A starter fed last night' }, { text: 'Twelve hours to rest' }] },
    ],
  },
  timeline: {
    engine: 'html',
    title: 'Timeline',
    jobs: ['list', 'explain'],
    tags: ['timeline', 'progress', 'roadmap', 'milestones', 'history'],
    description:
      'An optional heading and 2-6 dated or labelled steps along a line. The steps appear in order as an accent line draws through them up to `current` (default the last step), which gets a ring; steps after it stay muted on a hairline. Across the frame on wide frames, down it on square and tall ones; text shrinks to fit. 3-15 s.' + MEDIA,
    props: timelineProps,
    minSeconds: 3,
    maxSeconds: 15,
    themeTokens: TOKENS,
    mediaAssets: builtinMediaRefs,
    examples: [
      {
        title: 'From idea to launch',
        steps: [
          { label: 'March', title: 'Interviews with twelve shops' },
          { label: 'May', title: 'First prototype' },
          { label: 'July', title: 'Closed beta' },
          { label: 'October', title: 'Public launch' },
        ],
        current: 3,
      },
      {
        steps: [
          { label: 'Step 1', title: 'Order placed' },
          { label: 'Step 2', title: 'Packed' },
          { label: 'Step 3', title: 'On its way' },
        ],
      },
    ],
  },
  'section-divider': {
    engine: 'html',
    title: 'Section divider',
    jobs: ['transition', 'title'],
    tags: ['chapter', 'section', 'divider', 'part'],
    description:
      'A chapter card: the section number large in the accent, a hairline that draws beside it (under it on square and tall frames), an optional kicker and the title. The title shrinks to fit. 1.5-8 s.' + MEDIA,
    props: sectionDividerProps,
    minSeconds: 1.5,
    maxSeconds: 8,
    themeTokens: TOKENS,
    mediaAssets: builtinMediaRefs,
    examples: [
      { number: '02', kicker: 'Part two', title: 'Setting up the workshop' },
      { number: '3', title: 'What we learned' },
    ],
  },
  countdown: {
    engine: 'html',
    title: 'Countdown',
    jobs: ['hook', 'transition'],
    tags: ['countdown', 'timer', 'launch', 'live'],
    description:
      'Counts down from `from` whole seconds: the number changes on each whole second of the scene (not wall-clock time), an accent rule under it runs down over the count, and at zero `label` (if given) takes the number\'s place. An optional caption above. Make the scene `from` + 1 seconds long to see the end. 2-65 s.' + MEDIA,
    props: countdownProps,
    minSeconds: 2,
    maxSeconds: 65,
    themeTokens: TOKENS,
    mediaAssets: builtinMediaRefs,
    examples: [{ from: 5, caption: 'The live session starts in', label: 'Live now' }, { from: 3 }],
  },
  'before-after': {
    engine: 'html',
    title: 'Before and after',
    jobs: ['compare'],
    tags: ['before', 'after', 'comparison', 'split', 'reveal'],
    description:
      'Two states of one thing, each with a label, a line of text and/or a picture (`media`, an image asset). The before side fills the frame, then an accent divider slides in from the far edge to the middle and reveals the after side. Side by side on wide frames, stacked on square and tall ones. 3-15 s.' + MEDIA,
    props: beforeAfterProps,
    minSeconds: 3,
    maxSeconds: 15,
    themeTokens: TOKENS,
    mediaAssets: beforeAfterMediaRefs,
    examples: [
      { title: 'Filing the paperwork', before: { text: 'Paper forms in four folders' }, after: { text: 'One shared, searchable sheet' } },
      { before: { label: 'Draft', text: 'Twelve slides, three ideas' }, after: { label: 'Final', text: 'Five slides, one idea' } },
    ],
  },
  'cta-end-card': {
    engine: 'html',
    title: 'Call to action end card',
    jobs: ['end-card'],
    tags: ['cta', 'call to action', 'end card', 'outro', 'link'],
    description:
      'The closing card: an optional logo (`mark`, an image asset), a headline that says what to do next, and the action line (a URL, a handle or a place) with an accent rule drawing under it. Left aligned; the headline shrinks to fit. 2-10 s.' + MEDIA,
    props: ctaEndCardProps,
    minSeconds: 2,
    maxSeconds: 10,
    themeTokens: TOKENS,
    mediaAssets: ctaMediaRefs,
    examples: [
      { headline: 'Book a seat at the next workshop', action: 'example.org/workshop' },
      { headline: 'The full checklist is in the description', action: 'example.com/checklist' },
    ],
  },
  'icon-row': {
    engine: 'html',
    title: 'Icon row',
    jobs: ['list', 'explain'],
    tags: ['icons', 'features', 'benefits', 'includes', 'row'],
    description:
      'An optional heading and 2-6 items, each a built-in icon (by name; find one with list_assets kind=icon) over a short label. A short accent rule draws first, then the icons rise in one after another, drawn in the text colour with a stroke that follows the theme heading weight, each label a beat after its icon. One row on wide frames (three columns for five or six), two columns on square frames for four or more, a list with each icon beside its label on tall frames; text shrinks to fit. 3-15 s.' + MEDIA,
    props: iconRowProps,
    minSeconds: 3,
    maxSeconds: 15,
    themeTokens: TOKENS,
    mediaAssets: builtinMediaRefs,
    icons: iconRowIcons,
    examples: [
      {
        title: 'What every plan includes',
        items: [
          { icon: 'database-backup', label: 'Daily backups' },
          { icon: 'shield-check', label: 'Single sign-on' },
          { icon: 'headset', label: 'Support in your time zone' },
          { icon: 'chart-line', label: 'Monthly usage reports' },
        ],
      },
      { items: [{ icon: 'wheat', label: 'Stone-milled flour' }, { icon: 'droplets', label: 'Filtered water' }, { icon: 'timer', label: 'A twelve-hour rise' }] },
    ],
  },
  'feature-card': {
    engine: 'html',
    title: 'Feature card',
    jobs: ['explain', 'demo'],
    tags: ['feature', 'product', 'benefit', 'card'],
    description:
      'One product feature: an optional kicker, the title, an accent rule and 1-3 short points between hairlines, revealed in order. An optional picture (`image`, an image asset) sits beside the text on wide frames and above it on square and tall ones, and opens with a wipe. Text shrinks to fit. 3-15 s.' + MEDIA,
    props: featureCardProps,
    minSeconds: 3,
    maxSeconds: 15,
    themeTokens: TOKENS,
    mediaAssets: placedImageRefs('image'),
    examples: [
      { kicker: 'Scheduling', title: 'Book a room from the calendar', points: ['See which rooms are free as you pick a time', 'Repeat a booking every week in one step', 'Everyone invited gets the room in the invite'] },
      { title: 'Drafts that work offline', points: ['Write on the train and sync when you are back online', 'Edits from two devices are merged, not overwritten'], image: { asset: 'screenshot' } },
    ],
  },
  callout: {
    engine: 'html',
    title: 'Callout on a screenshot',
    jobs: ['demo', 'explain'],
    tags: ['screenshot', 'annotation', 'walkthrough', 'ui', 'how-to'],
    description:
      'A screenshot (`screenshot`, an image asset) drawn whole, as large as the safe area allows, with 1-3 numbered callouts at points given in percent of the image: a ring settles on each point in turn, with its number beside the ring, and the labels are listed in order beside the screenshot (below it on square and tall frames), so no label covers the image. An optional heading above. 3-15 s. The example names an image asset `screenshot`: use the id of your own.' + MEDIA,
    props: calloutProps,
    minSeconds: 3,
    maxSeconds: 15,
    themeTokens: TOKENS,
    mediaAssets: placedImageRefs('screenshot'),
    examples: [
      {
        title: 'Where to find the export settings',
        screenshot: { asset: 'screenshot' },
        callouts: [
          { x: 9, y: 30, label: 'Open Settings in the sidebar' },
          { x: 58, y: 22, label: 'Choose the Export tab' },
          { x: 82, y: 80, label: 'Save to apply the change' },
        ],
      },
    ],
  },
  'logo-reveal': {
    engine: 'html',
    title: 'Logo reveal',
    jobs: ['title', 'end-card'],
    tags: ['logo', 'brand', 'intro', 'outro', 'reveal'],
    description:
      'A logo (`mark`, an image asset) centred in the safe area, revealed by a mask that opens from its middle while it settles from a slightly larger scale; an accent rule draws under it and an optional tagline rises in. No spin, glow or particles. 2-8 s. The examples name an image asset `logo`: use the id of your own.' + MEDIA,
    props: logoRevealProps,
    minSeconds: 2,
    maxSeconds: 8,
    themeTokens: TOKENS,
    mediaAssets: placedImageRefs('mark'),
    examples: [{ mark: { asset: 'logo' }, tagline: 'Furniture made to be repaired' }, { mark: { asset: 'logo', size: 40 } }],
  },
  'title-over-media': {
    engine: 'html',
    title: 'Title over media',
    jobs: ['title', 'hook'],
    tags: ['title', 'photo', 'video', 'cover', 'opener'],
    description:
      'A headline and an optional subline over a picture or clip (`media`, required): an accent rule draws, the headline rises in at the bottom of the content safe area, and a scrim of the background colour (`scrim`) covers the picture behind the text and fades out above it. The text shrinks to fit. 2-12 s. The example names an image asset `photo`: use the id of your own. Optional `logo`.',
    props: titleOverMediaProps,
    minSeconds: 2,
    maxSeconds: 12,
    themeTokens: TOKENS,
    mediaAssets: builtinMediaRefs,
    examples: [
      { headline: 'A week on the north coast path', subline: 'Five days on foot, from the harbour to the lighthouse', media: { asset: 'photo' } },
      { headline: 'Planting the spring beds', subline: 'Seed trays, raised beds and a first row of beans', media: { asset: 'photo', focus: { x: 50, y: 70 } }, scrim: 0.85 },
    ],
  },
  ticker: {
    engine: 'html',
    title: 'Ticker',
    jobs: ['list', 'lower-third'],
    tags: ['ticker', 'crawl', 'news', 'schedule', 'overlay'],
    description:
      'A band with an optional fixed label and a line of 2-12 short items that scrolls from right to left at `speed` (pixels per second of scene time at 1080 px, scaled with the frame) and repeats without a gap. The band sits at the bottom, top or middle of the content safe area and grows taller on square and tall frames. Paint no background with `output.alpha` to overlay it on footage. 3-30 s.' + MEDIA,
    props: tickerProps,
    minSeconds: 3,
    maxSeconds: 30,
    themeTokens: TOKENS,
    mediaAssets: builtinMediaRefs,
    examples: [
      { label: 'Today', items: ['Doors open at 9:30', 'Joinery basics in the main hall at 10:00', 'Lunch from 12:30 in the yard', 'Open benches all afternoon'] },
      { items: ['The library opens late on Thursdays', 'Bring your card to borrow tools', 'Repair cafe every first Saturday'], speed: 90, position: 'top' },
    ],
  },
  outro: {
    engine: 'html',
    title: 'Outro',
    jobs: ['end-card'],
    tags: ['outro', 'sign-off', 'end screen', 'handle', 'channel'],
    description:
      'A quiet sign-off: an optional logo (`mark`, an image asset), the name, an optional handle and a small link line, centred under a short accent rule, each fading up in turn. No call to action: for one, use cta-end-card. 2-10 s.' + MEDIA,
    props: outroProps,
    minSeconds: 2,
    maxSeconds: 10,
    themeTokens: TOKENS,
    mediaAssets: placedImageRefs('mark'),
    examples: [
      { name: 'The workshop journal', handle: '@workshop.example', link: 'example.org/journal' },
      { name: 'Thanks for watching', handle: 'Amara Okafor', mark: { asset: 'logo', size: 12 } },
    ],
  },
  'pie-chart': {
    engine: 'html',
    title: 'Pie chart',
    jobs: ['data', 'compare'],
    tags: ['chart', 'pie', 'donut', 'share', 'breakdown'],
    description:
      `Parts of a whole from one label column and one number column of \`data\` (2-24 rows, values zero or more): slices drawn one after another clockwise from the top, as a pie or a ring (\`donut\`). The lead slice (\`highlight\`, default the first row) is in the accent and the others in neutral steps; a legend beside the pie (under it when the safe area is taller than wide, as on 4:5) names each slice with its share (percent of the total, adding up to 100), its value or both. More than ${PIE_MAX_SLICES} rows: the ${PIE_MAX_SLICES - 1} largest stay (and the lead), the rest are summed into one slice named \`other\`, drawn last. 3-15 s.` + MEDIA,
    props: withDataAsset(pieChartProps),
    minSeconds: 3,
    maxSeconds: 15,
    themeTokens: TOKENS,
    mediaAssets: chartAssetRefs,
    examples: [
      {
        title: 'What the bakery sold last week',
        data: { columns: ['Product', 'Items'], rows: [['Bread', 420], ['Pastries', 260], ['Cakes', 150], ['Coffee beans', 90]] },
        source: 'Example data',
      },
      {
        title: 'Where a workshop week goes',
        data: { columns: ['Task', 'Hours'], rows: [['Building', 18], ['Finishing', 9], ['Orders and email', 6], ['Cleaning up', 4], ['Deliveries', 3]] },
        donut: true,
        show: 'both',
        format: { decimals: 0, suffix: ' h' },
        source: 'Example data',
      },
    ],
  },
  table: {
    engine: 'html',
    title: 'Table',
    jobs: ['data', 'compare'],
    tags: ['table', 'rows', 'columns', 'figures', 'comparison'],
    description:
      `A header row and up to ${TABLE_MAX_ROWS} rows of \`data\` in up to ${TABLE_MAX_COLUMNS} columns (\`show\` picks and orders them). Number columns are right-aligned with tabular figures and print with \`format\` (or a column's own in \`formats\`), text as written, a dash for a missing value. An accent rule draws under the header, then the rows rise in order; \`highlight\` marks one row with a surface band. A table that would not stay readable on a 9:16 frame is refused at validation (more than ${TABLE_MAX_ROWS} rows or ${TABLE_MAX_COLUMNS} columns, or longest cells adding up to more than ${TABLE_MAX_CHARS} characters), never shrunk. 3-15 s.` + MEDIA,
    props: withDataAsset(tableProps),
    minSeconds: 3,
    maxSeconds: 15,
    themeTokens: TOKENS,
    mediaAssets: chartAssetRefs,
    examples: [
      {
        title: 'Orders by region, first quarter',
        data: { columns: ['Region', 'Orders', 'Revenue', 'Change'], rows: [['North', 1240, 48200, 12.5], ['East', 980, 39100, 4], ['South', 1515, 61800, -2.25], ['West', 760, 27400, null]] },
        formats: { Revenue: { decimals: 0, prefix: '$' }, Change: { decimals: 1, suffix: '%' } },
        highlight: 'South',
        source: 'Example data',
      },
      {
        title: 'Opening hours',
        data: { columns: ['Branch', 'Weekdays', 'Saturday'], rows: [['Market Street', '7:00-18:00', '8:00-14:00'], ['Station', '6:30-19:00', '7:00-16:00'], ['Old Town', '8:00-17:00', 'Closed']] },
      },
    ],
  },
  compare: {
    engine: 'html',
    title: 'Compare',
    jobs: ['compare', 'explain'],
    tags: ['compare', 'versus', 'myth and fact', 'pros and cons', 'two columns'],
    description:
      'Two columns under labels you write (myth and fact, question and answer, pros and cons, this and that) with 1-5 pairs of points. The labels and their rules come first, then each pair in order, the left point a beat before the right; side by side each pair shares a row, divided by a hairline (wide, square and 4:5 frames, and 9:16 with app overlays, whose safe area is about square); in a tall safe area (9:16 for `brief.platform` none, web, broadcast or presentation) the left block stacks over the right. `emphasis` picks the side that leads (its rule in the accent, its points in the text colour, the other side muted). Text shrinks to fit. 3-15 s.' + MEDIA,
    props: compareProps,
    minSeconds: 3,
    maxSeconds: 15,
    themeTokens: TOKENS,
    mediaAssets: builtinMediaRefs,
    examples: [
      {
        title: 'Renting or buying a bike for the summer',
        left: 'Renting',
        right: 'Buying',
        rows: [
          { left: 'Pay by the week', right: 'Pay once, up front' },
          { left: 'Repairs are included', right: 'Repairs are yours to arrange' },
          { left: 'Hand it back in the autumn', right: 'Keep it for next year' },
        ],
        emphasis: 'none',
      },
      {
        left: 'Instead of',
        right: 'Try',
        rows: [
          { left: 'A long status meeting', right: 'A written update every Friday' },
          { left: 'Replying to every message at once', right: 'Two set times a day for email' },
        ],
      },
    ],
  },
  'device-frame': {
    engine: 'html',
    title: 'Device frame',
    jobs: ['demo', 'explain'],
    tags: ['device', 'phone', 'laptop', 'browser', 'mockup', 'screen'],
    description:
      'An image or clip (`screen`) on the screen of a generic device: a phone, a tablet, a laptop or a browser window (plain shapes: no brand outline, notch, buttons or logo). The device is drawn as large as the safe area allows and rises in; the screen can hold still or carry a slow, even zoom or pan from the first frame until the exit (`screen.motion`). An optional heading and caption sit beside the device, or above it when that leaves the device larger, under a short accent rule. 3-15 s. The examples name image assets `photo` and `screenshot`: use the ids of your own.' + MEDIA,
    props: deviceFrameProps,
    minSeconds: 3,
    maxSeconds: 15,
    themeTokens: TOKENS,
    mediaAssets: deviceFrameMediaRefs,
    examples: [
      { device: 'phone', screen: { asset: 'photo', motion: 'pan-left' }, title: 'One photo from every day of the walk', caption: 'Shared from the trail, five days in a row' },
      { device: 'browser', screen: { asset: 'screenshot' }, address: 'example.org/settings', title: 'Every setting on one page' },
      {
        device: 'laptop',
        // The shared form (#436): a 10 % push towards the export settings, slow enough for a 3 s scene (20 % per 5 s at most).
        screen: { asset: 'screenshot', motion: { from: { focusX: 75, focusY: 45, scale: 1 }, to: { focusX: 75, focusY: 45, scale: 1.1 }, easing: 'linear' } },
        caption: 'The export settings, a step closer',
      },
    ],
  },
  chat: {
    engine: 'html',
    title: 'Chat',
    jobs: ['explain', 'quote', 'hook'],
    tags: ['chat', 'messages', 'conversation', 'dialogue', 'texts'],
    description:
      `A conversation of 2-8 messages (${CHAT_MAX_CHARS} characters in all at most) in plain bubbles on two sides, revealed one by one: each message is held for a reading time that grows with its length, so give the scene about half a second per message plus 1 s for every 15 characters, and 0.8 s for each typing pause (a shorter scene speeds the whole chat up). Right is the person the story follows, in an accent tint; left is the other person, on the surface tone. Optional \`names\` over the first message of each turn, and optional \`typing\` dots before each left message. No platform look. 3-30 s.` + MEDIA,
    props: chatProps,
    minSeconds: 3,
    maxSeconds: 30,
    themeTokens: TOKENS,
    mediaAssets: builtinMediaRefs,
    examples: [
      {
        messages: [
          { side: 'left', text: 'Is the repair cafe still on for Saturday?' },
          { side: 'right', text: 'Yes, from ten until one at the library.' },
          { side: 'left', text: 'Can I bring a lamp that flickers?' },
          { side: 'right', text: 'Bring it along. Someone will take a look.' },
        ],
        names: { left: 'Sam', right: 'Ana' },
        typing: true,
      },
      {
        messages: [
          { side: 'right', text: 'My order came without the shelf brackets.' },
          { side: 'left', text: 'Sorry about that. A set goes in the post today.' },
          { side: 'right', text: 'Thank you, that helps.' },
        ],
      },
    ],
  },
  poll: {
    engine: 'html',
    title: 'Poll',
    jobs: ['data', 'hook', 'compare'],
    tags: ['poll', 'vote', 'survey', 'results', 'question'],
    description:
      'A question and 2-5 answers, each with a result bar: the answers rise in order, then the bars grow to their share of the votes and the percentages appear. Shares are whole percents that add up to exactly 100 (largest remainder). With `winner` the answer with the most votes is the one accent (no answer is marked when two or more tie for the most); the others are neutral. An optional small `note` under the results. Text shrinks to fit. 3-15 s.' + MEDIA,
    props: pollProps,
    minSeconds: 3,
    maxSeconds: 15,
    themeTokens: TOKENS,
    mediaAssets: builtinMediaRefs,
    examples: [
      {
        question: 'Which day suits the repair cafe best?',
        options: [
          { label: 'Saturday morning', votes: 412 },
          { label: 'Saturday afternoon', votes: 268 },
          { label: 'Sunday morning', votes: 197 },
          { label: 'A weekday evening', votes: 147 },
        ],
        note: 'Example data: 1,024 votes',
      },
      { question: 'Would you join an evening class?', options: [{ label: 'Yes', votes: 58 }, { label: 'Maybe', votes: 27 }, { label: 'No', votes: 15 }], note: 'Example data, in percent' },
    ],
  },
} as const satisfies Record<string, TemplateDefinition>;
