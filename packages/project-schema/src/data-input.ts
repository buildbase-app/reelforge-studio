import { z } from 'zod';
import { DEFAULT_NUMBER_LOCALE, numberLocale } from './number-format';

/**
 * The one data input of every chart template (#437, used by the #382 bar
 * chart, line chart and stat grid): `data: { columns, rows }` inline, a
 * column mapping per template (which column is the label, which the values),
 * and one number format. One schema and one validator, so an agent learns it
 * once and the same table renders as any chart. A `dataAsset` (a stored CSV or
 * JSON file) joins this when stored data assets exist (#434).
 */

export const dataCell = z.union([z.number().finite(), z.string().max(60), z.null()]);
export type DataCell = z.infer<typeof dataCell>;

export const dataTable = z
  .object({
    columns: z.array(z.string().min(1).max(40)).min(2).max(8).meta({ description: 'Column names, in order; the mapping props name them', example: ['Month', 'Revenue'] }),
    rows: z
      .array(z.array(dataCell).max(8))
      .min(1)
      .max(24)
      .meta({ description: 'One array per row, a cell per column: a number, a string, or null for a missing value', example: [['Jan', 1200], ['Feb', 1450]] }),
  })
  .strict()
  .superRefine((t, ctx) => {
    if (new Set(t.columns).size !== t.columns.length) ctx.addIssue({ code: 'custom', path: ['columns'], message: 'column names must be unique' });
    t.rows.forEach((r, i) => {
      if (r.length !== t.columns.length) ctx.addIssue({ code: 'custom', path: ['rows', i], message: `row has ${r.length} cells; the table has ${t.columns.length} columns` });
    });
  });
export type DataTable = z.infer<typeof dataTable>;

/** How the numbers of a chart print: fraction digits, affixes and the locale's grouping and digits. */
export const numberFormatProps = z
  .object({
    decimals: z.number().int().min(0).max(3).default(0).meta({ description: 'Fraction digits shown' }),
    prefix: z.string().max(4).optional().meta({ description: 'Before each number, e.g. a currency sign', example: '$' }),
    suffix: z.string().max(8).optional().meta({ description: 'After each number, e.g. % or a unit', example: '%' }),
    locale: numberLocale.optional().meta({ description: 'BCP 47 tag for digit grouping and digits (default en-US)', example: 'de-DE' }),
  })
  .strict();
export type NumberFormatProps = z.infer<typeof numberFormatProps>;

/** `value` printed with the chart's format; `compact` (axis ticks) writes 12K, 1.2M in the locale's own words. */
export function formatValue(value: number, f: Partial<NumberFormatProps> = {}, compact = false): string {
  const d = f.decimals ?? 0;
  const parts = new Intl.NumberFormat(f.locale ?? DEFAULT_NUMBER_LOCALE, compact ? { notation: 'compact', maximumFractionDigits: 1 } : { minimumFractionDigits: d, maximumFractionDigits: d }).formatToParts(value);
  // The sign leads: -$1,200, not $-1,200.
  const sign = parts[0]?.type === 'minusSign' ? parts.shift()!.value : '';
  return `${sign}${f.prefix ?? ''}${parts.map((p) => p.value).join('')}${f.suffix ?? ''}`;
}

/** The index of column `name`, or of the first column `pick` accepts when `name` is not given. */
export function columnIndex(t: DataTable, name: string | undefined, pick: (i: number) => boolean = () => true): number {
  return name === undefined ? t.columns.findIndex((_, i) => pick(i)) : t.columns.indexOf(name);
}

/** Every non-null cell of column `i` is a number. */
export const isNumericColumn = (t: DataTable, i: number) => t.rows.every((r) => r[i] === null || typeof r[i] === 'number') && t.rows.some((r) => typeof r[i] === 'number');

/**
 * The shared mapping check: each mapped column exists in `data` and, where
 * `numeric`, holds numbers. A missing optional name falls back to the
 * template's default column, which must then exist too.
 */
export function checkMapping(t: DataTable, refs: Array<{ prop: string; index: number; name?: string | undefined; numeric?: boolean }>, ctx: z.RefinementCtx): void {
  for (const r of refs) {
    const label = r.name === undefined ? `no ${r.numeric ? 'number ' : ''}column for \`${r.prop}\` in data: name one` : `\`${r.prop}\`: no column "${r.name}" in data.columns`;
    if (r.index < 0) ctx.addIssue({ code: 'custom', path: [r.prop], message: label });
    else if (r.numeric && !isNumericColumn(t, r.index)) ctx.addIssue({ code: 'custom', path: [r.prop], message: `\`${r.prop}\`: column "${t.columns[r.index]}" must hold numbers (or null)` });
  }
}
