import { z } from 'zod';
import { slugId } from './common';
import { DEFAULT_NUMBER_LOCALE, numberLocale } from './number-format';

/**
 * The one data input of every chart template (#437, used by the #382 bar
 * chart, line chart and stat grid): `data: { columns, rows }` inline, or
 * `dataAsset` naming a stored CSV, TSV or JSON file (#434), a column mapping
 * per template (which column is the label, which the values), and one number
 * format. One schema and one validator, so an agent learns it once and the
 * same table renders as any chart or table.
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

/**
 * Shares of `values` in percent, rounded to `decimals`, that add up to exactly
 * 100 (largest remainder: every share is rounded down, then the units left
 * over go to the largest remainders, the earlier row first on a tie). All
 * zeros give all zeros.
 */
export function percentShares(values: number[], decimals = 0): number[] {
  const total = values.reduce((a, v) => a + v, 0);
  if (total <= 0) return values.map(() => 0);
  const unit = 10 ** decimals;
  const raw = values.map((v) => (v / total) * 100 * unit);
  const down = raw.map(Math.floor);
  let left = 100 * unit - down.reduce((a, v) => a + v, 0);
  const order = raw.map((r, i) => ({ i, rest: r - down[i]! })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const o of order) {
    if (left-- <= 0) break;
    down[o.i]!++;
  }
  return down.map((d) => d / unit);
}

/** A share in percent (0-100) the way `locale` writes percentages (12 %, ١٢٪), with `decimals` fraction digits. */
export function formatPercent(share: number, decimals = 0, locale = DEFAULT_NUMBER_LOCALE): string {
  return new Intl.NumberFormat(locale, { style: 'percent', minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(share / 100);
}

const CSV_NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

/** A CSV or TSV cell as a table value: a plain number becomes a number, an empty cell null, anything else trimmed text. */
const delimitedValue = (s: string): DataCell => {
  const t = s.trim();
  return t === '' ? null : CSV_NUMBER.test(t) ? Number(t) : t;
};

/** Why a stored data file was refused (#434), with the line (CSV, TSV, JSON) where that is known. */
export class DataFileError extends Error {
  constructor(
    message: string,
    readonly line?: number
  ) {
    super(line === undefined ? message : `line ${line}: ${message}`);
    this.name = 'DataFileError';
  }
}

interface DelimitedOptions {
  delimiter: string;
  /** Refuse an unterminated quote and text after a closing quote, instead of reading them as text. */
  strict?: boolean;
  /** Stop with DataFileError past this many non-blank lines (the header counts). */
  maxLines?: number;
  maxCellChars?: number;
  maxColumns?: number;
}

/**
 * The lines of a delimited file (RFC 4180 quoting: double-quoted fields with "" inside, CRLF or LF lines, an
 * optional UTF-8 byte order mark), blank lines skipped, each with the number of the line it starts on. One pass,
 * stopped at the first limit it passes, so a huge file costs no more than the part read.
 */
function delimitedLines(text: string, o: DelimitedOptions): Array<{ cells: string[]; line: number }> {
  const lines: Array<{ cells: string[]; line: number }> = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let closed = false;
  let lineNo = 1;
  let startLine = 1;
  const src = text.replace(/^\uFEFF/, '');
  const endCell = () => {
    if (o.maxCellChars !== undefined && cell.length > o.maxCellChars) throw new DataFileError(`a cell is ${cell.length} characters long; the limit is ${o.maxCellChars}`, startLine);
    cells.push(cell);
    cell = '';
    closed = false;
    if (o.maxColumns !== undefined && cells.length > o.maxColumns) throw new DataFileError(`more than ${o.maxColumns} columns`, startLine);
  };
  const endLine = () => {
    endCell();
    if (cells.length > 1 || cells[0]!.trim() !== '') {
      lines.push({ cells, line: startLine });
      if (o.maxLines !== undefined && lines.length > o.maxLines) throw new DataFileError(`more than ${o.maxLines - 1} rows`, startLine);
    }
    cells = [];
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') (quoted = false), (closed = true);
      else {
        if (c === '\n') lineNo++;
        cell += c;
      }
    } else if (c === '"' && (!o.strict || cell.trim() === '')) {
      if (o.strict) cell = '';
      quoted = true;
    } else if (c === o.delimiter) endCell();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      endLine();
      startLine = ++lineNo;
    } else {
      if (o.strict && closed && c !== ' ' && c !== '\t') throw new DataFileError('text after the closing quote of a field', startLine);
      if (o.strict && c === '"') throw new DataFileError('a quote inside an unquoted field (quote the whole field and double the quote: "a ""b"" c")', startLine);
      cell += c;
    }
  }
  if (o.strict && quoted) throw new DataFileError('a quoted field is never closed', startLine);
  if (cell !== '' || cells.length) endLine();
  return lines;
}

/**
 * A CSV file (RFC 4180: commas, double-quoted fields with "" inside, CRLF or
 * LF lines, an optional UTF-8 byte order mark) as a `data` table: the first
 * line names the columns, every other line is a row. A cell that is a plain
 * number (1200, -3.5, 1e6; no grouping or currency signs) becomes a number, an
 * empty cell `null`, anything else text; cells are trimmed. Blank lines are
 * skipped. The result is not validated: parse it with `dataTable`.
 */
export function dataTableFromCsv(text: string): { columns: string[]; rows: DataCell[][] } {
  const [head, ...body] = delimitedLines(text, { delimiter: ',' });
  return { columns: (head?.cells ?? []).map((h) => h.trim()), rows: body.map((r) => r.cells.map(delimitedValue)) };
}

// ---- stored data files (#434) ------------------------------------------------

/** The formats of a `data` asset. */
export const DATA_FILE_FORMATS = ['csv', 'tsv', 'json'] as const;
export type DataFileFormat = (typeof DATA_FILE_FORMATS)[number];

/**
 * Fixed limits of a stored data file, on top of its size and row count (the `assets.dataMaxBytes` and
 * `assets.dataMaxRows` settings): enough for any table a reel shows, small enough that a hostile file is refused
 * after one bounded pass.
 */
export const DATA_FILE_LIMITS = {
  /** Columns of one table. */
  maxColumns: 64,
  /** Characters in one cell or column name. */
  maxCellChars: 1000,
  /** Nesting of a JSON file ({ "columns", "rows": [[...]] } needs 3). */
  maxJsonDepth: 8,
} as const;

export interface DataFileOptions {
  maxRows: number;
  maxColumns?: number;
  maxCellChars?: number;
  maxJsonDepth?: number;
}

/** A parsed data file: column names in order, one array of cells per row. Cells may be longer than a chart's. */
export interface DataFileTable {
  columns: string[];
  rows: DataCell[][];
}

function checkColumns(names: unknown[], line: number | undefined, lim: Required<DataFileOptions>): string[] {
  if (names.length === 0) throw new DataFileError('no columns: the first row names them', line);
  if (names.length > lim.maxColumns) throw new DataFileError(`${names.length} columns; the limit is ${lim.maxColumns}`, line);
  const seen = new Set<string>();
  return names.map((n, i) => {
    if (typeof n !== 'string') throw new DataFileError(`column ${i + 1}: a column name is text (got ${n === null ? 'null' : typeof n})`, line);
    const name = n.trim();
    if (!name) throw new DataFileError(`column ${i + 1} has no name`, line);
    if (name.length > lim.maxCellChars) throw new DataFileError(`column ${i + 1}: the name is longer than ${lim.maxCellChars} characters`, line);
    if (seen.has(name)) throw new DataFileError(`column "${name.slice(0, 60)}" appears twice`, line);
    seen.add(name);
    return name;
  });
}

/** The deepest nesting of a JSON text, found in one pass without parsing it; stops as soon as it passes `max`. */
function jsonTooDeep(text: string, max: number): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 92) i++; // backslash: skip the escaped character
      else if (c === 34) inString = false;
    } else if (c === 34) inString = true;
    else if (c === 91 || c === 123) {
      if (++depth > max) return true;
    } else if (c === 93 || c === 125) depth--;
  }
  return false;
}

function jsonCell(v: unknown, where: () => string, maxChars: number): DataCell {
  if (v === null) return null;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new DataFileError(`${where()}: the number is too large`);
    return v;
  }
  if (typeof v === 'string') {
    if (v.length > maxChars) throw new DataFileError(`${where()}: the text is ${v.length} characters long; the limit is ${maxChars}`);
    return v;
  }
  throw new DataFileError(`${where()}: a cell is a number, a string or null (got ${Array.isArray(v) ? 'an array' : typeof v})`);
}

/**
 * A stored CSV, TSV or JSON file as a table (#434), refused with DataFileError at the first problem: a malformed
 * line, a ragged row, a duplicate or empty column name, or a limit passed (rows, columns, cell length, JSON depth).
 *
 * CSV and TSV: the first line names the columns; a cell that is a plain number becomes a number, an empty cell null,
 * anything else trimmed text, kept exactly as written: `=SUM(A1:A9)` stays that text and is never evaluated.
 * JSON: `{ "columns": [...], "rows": [[...]] }` (the shape of a chart's `data`), an array of objects (the keys, in
 * the order they first appear, are the columns; a missing key is null), or an array of arrays whose first array
 * names the columns. A JSON cell is a number, a string (kept as written) or null.
 */
export function parseDataFile(text: string, format: DataFileFormat, opts: DataFileOptions): DataFileTable {
  const lim: Required<DataFileOptions> = {
    maxRows: opts.maxRows,
    maxColumns: opts.maxColumns ?? DATA_FILE_LIMITS.maxColumns,
    maxCellChars: opts.maxCellChars ?? DATA_FILE_LIMITS.maxCellChars,
    maxJsonDepth: opts.maxJsonDepth ?? DATA_FILE_LIMITS.maxJsonDepth,
  };
  if (format === 'json') return parseJsonTable(text, lim);
  const lines = delimitedLines(text, { delimiter: format === 'tsv' ? '\t' : ',', strict: true, maxLines: lim.maxRows + 1, maxCellChars: lim.maxCellChars, maxColumns: lim.maxColumns });
  const [head, ...body] = lines;
  if (!head) throw new DataFileError('the file is empty');
  const columns = checkColumns(head.cells, head.line, lim);
  if (columns.length === 1 && format === 'csv' && head.cells[0]!.includes('\t')) throw new DataFileError('the header has tabs and no commas: this looks like a TSV file (send it as text/tab-separated-values or name it .tsv)', head.line);
  if (!body.length) throw new DataFileError('no rows under the header');
  const rows = body.map(({ cells, line }) => {
    if (cells.length !== columns.length) throw new DataFileError(`${cells.length} field${cells.length === 1 ? '' : 's'}; the header has ${columns.length}`, line);
    return cells.map(delimitedValue);
  });
  return { columns, rows };
}

function parseJsonTable(text: string, lim: Required<DataFileOptions>): DataFileTable {
  const src = text.replace(/^\uFEFF/, '');
  if (jsonTooDeep(src, lim.maxJsonDepth)) throw new DataFileError(`JSON nested deeper than ${lim.maxJsonDepth} levels`);
  let v: unknown;
  try {
    v = JSON.parse(src);
  } catch (e) {
    const pos = /position (\d+)/.exec((e as Error).message)?.[1];
    const line = pos === undefined ? undefined : src.slice(0, Number(pos)).split('\n').length;
    throw new DataFileError(`not valid JSON (${(e as Error).message.replace(/\s*\(line \d+ column \d+\)$/, '').slice(0, 160)})`, line);
  }
  const tooMany = (n: number) => {
    if (n > lim.maxRows) throw new DataFileError(`${n} rows; the limit is ${lim.maxRows}`);
  };
  const cell = (r: number, name: string, x: unknown) => jsonCell(x, () => `row ${r + 1}, column "${name.slice(0, 60)}"`, lim.maxCellChars);
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    const extra = Object.keys(o).filter((k) => k !== 'columns' && k !== 'rows');
    if (!Array.isArray(o.columns) || !Array.isArray(o.rows) || extra.length) {
      throw new DataFileError('a JSON object must be { "columns": [names], "rows": [[cells]] }, and nothing else' + (extra.length ? ` (unknown key "${extra[0]!.slice(0, 40)}")` : ''));
    }
    const columns = checkColumns(o.columns, undefined, lim);
    tooMany(o.rows.length);
    if (!o.rows.length) throw new DataFileError('"rows" is empty');
    const rows = o.rows.map((r, i) => {
      if (!Array.isArray(r) || r.length !== columns.length) throw new DataFileError(`row ${i + 1}: ${Array.isArray(r) ? `${r.length} cells; there are ${columns.length} columns` : 'a row is an array of cells'}`);
      return r.map((x, j) => cell(i, columns[j]!, x));
    });
    return { columns, rows };
  }
  if (!Array.isArray(v) || v.length === 0) throw new DataFileError('expected { "columns", "rows" }, an array of objects, or an array of arrays with a header row first');
  if (v.every((r) => Array.isArray(r))) {
    const [head, ...body] = v as unknown[][];
    const columns = checkColumns(head!, undefined, lim);
    tooMany(body.length);
    if (!body.length) throw new DataFileError('no rows under the header row');
    return {
      columns,
      rows: body.map((r, i) => {
        if (r.length !== columns.length) throw new DataFileError(`row ${i + 1}: ${r.length} cells; the header row has ${columns.length}`);
        return r.map((x, j) => cell(i, columns[j]!, x));
      }),
    };
  }
  if (v.every((r) => r !== null && typeof r === 'object' && !Array.isArray(r))) {
    tooMany(v.length);
    const names: string[] = [];
    const known = new Set<string>();
    for (const r of v as Array<Record<string, unknown>>) {
      for (const k of Object.keys(r)) {
        if (known.has(k)) continue;
        known.add(k);
        names.push(k);
        if (names.length > lim.maxColumns) throw new DataFileError(`more than ${lim.maxColumns} different keys (columns)`);
      }
    }
    const columns = checkColumns(names, undefined, lim);
    return { columns, rows: (v as Array<Record<string, unknown>>).map((r, i) => names.map((k, j) => cell(i, columns[j]!, Object.hasOwn(r, k) ? r[k] : null))) };
  }
  throw new DataFileError('a JSON array must hold only objects (one per row) or only arrays (a header row, then one per row)');
}

/** What a data file holds, for its asset's metadata: the row count and each column's name and kind. */
export function describeDataFile(t: DataFileTable, format: DataFileFormat): { format: DataFileFormat; rows: number; columns: Array<{ name: string; kind: 'number' | 'text' | 'mixed' | 'empty' }> } {
  return {
    format,
    rows: t.rows.length,
    columns: t.columns.map((name, i) => {
      let num = 0;
      let txt = 0;
      for (const r of t.rows) {
        if (typeof r[i] === 'number') num++;
        else if (typeof r[i] === 'string') txt++;
      }
      return { name, kind: num && txt ? 'mixed' : num ? 'number' : txt ? 'text' : 'empty' };
    }),
  };
}

// ---- a chart's table from a stored data file (#434) ----------------------------

const colName = z.string().min(1).max(DATA_FILE_LIMITS.maxCellChars);

/** `dataAsset`: a chart reads its table from a data asset of the manifest instead of inline `data`. */
export const dataAssetRef = z
  .object({
    asset: slugId.describe("Id of a data asset (CSV, TSV or JSON) in the manifest's assets"),
    columns: z.array(colName).min(2).max(8).optional().describe("The file's columns to read, in this order (default: every column, when there are 8 or fewer)"),
    rename: z.record(colName, z.string().min(1).max(40)).optional().describe('New names for columns, file name -> name in the chart, e.g. { "rev_usd": "Revenue" }; the mapping props use the new names'),
    rows: z
      .object({
        from: z.number().int().min(1).default(1).describe('The first row to read, counted from 1 (the header is not a row)'),
        count: z.number().int().min(1).max(24).optional().describe('How many rows to read (default: the rest, at most 24)'),
      })
      .strict()
      .optional()
      .describe('Which rows to read (default: all, when there are 24 or fewer)'),
  })
  .strict();
export type DataAssetRef = z.infer<typeof dataAssetRef>;

/**
 * The table a chart reads from a parsed data file through its `dataAsset` (columns picked and renamed, rows sliced),
 * or the problems with paths inside `dataAsset`. The table is not validated: the template's schema does that.
 */
export function tableFromDataFile(t: DataFileTable, ref: DataAssetRef): { table: { columns: string[]; rows: DataCell[][] } } | { issues: Array<{ path: (string | number)[]; message: string }> } {
  const issues: Array<{ path: (string | number)[]; message: string }> = [];
  const list = (names: string[]) => names.slice(0, 12).map((n) => `"${n.slice(0, 40)}"`).join(', ') + (names.length > 12 ? ', ...' : '');
  const picked = ref.columns ?? t.columns;
  if (!ref.columns && t.columns.length > 8) issues.push({ path: ['columns'], message: `the file has ${t.columns.length} columns; a chart reads up to 8: name them in \`dataAsset.columns\` (the file's columns: ${list(t.columns)})` });
  const index = picked.map((name, i) => {
    const at = t.columns.indexOf(name);
    if (at < 0) issues.push({ path: ['columns', i], message: `no column "${name.slice(0, 60)}" in the file (its columns: ${list(t.columns)})` });
    return at;
  });
  for (const from of Object.keys(ref.rename ?? {})) if (!picked.includes(from)) issues.push({ path: ['rename', from], message: `"${from.slice(0, 60)}" is not one of the columns read (${list(picked)})` });
  const first = (ref.rows?.from ?? 1) - 1;
  if (first >= t.rows.length) issues.push({ path: ['rows', 'from'], message: `the file has ${t.rows.length} rows; row ${first + 1} does not exist` });
  const slice = t.rows.slice(first, ref.rows?.count === undefined ? undefined : first + ref.rows.count);
  if (ref.rows?.count === undefined && slice.length > 24) issues.push({ path: ['rows'], message: `${slice.length} rows to read; a chart reads up to 24: pick them with \`dataAsset.rows\` { from, count }` });
  if (issues.length) return { issues };
  return { table: { columns: picked.map((n) => ref.rename?.[n] ?? n), rows: slice.map((r) => index.map((i) => r[i]!)) } };
}
