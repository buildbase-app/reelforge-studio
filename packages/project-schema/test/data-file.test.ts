import { describe, expect, it } from 'vitest';
import { DataFileError, dataTableFromCsv, describeDataFile, parseDataFile, parseProject } from '../src/index';

/** #434: stored CSV, TSV and JSON files are parsed with strict limits into the table shape of a chart's data (D-152). */
const opts = { maxRows: 100 };
const fails = (text: string, format: 'csv' | 'tsv' | 'json', message: RegExp, o = opts) => {
  let err: unknown;
  try {
    parseDataFile(text, format, o);
  } catch (e) {
    err = e;
  }
  expect(err).toBeInstanceOf(DataFileError);
  expect((err as Error).message).toMatch(message);
};

describe('DATA-FILE parseDataFile (#434)', () => {
  it('reads a CSV like a chart table: numbers, null for empty, trimmed text, quoted fields', () => {
    const t = parseDataFile('\uFEFFRegion,Revenue,Note\r\nNorth, 1200 ,"a, b"\r\n\r\nSouth,,"say ""hi"""\n', 'csv', opts);
    expect(t).toEqual({ columns: ['Region', 'Revenue', 'Note'], rows: [['North', 1200, 'a, b'], ['South', null, 'say "hi"']] });
    expect(describeDataFile(t, 'csv')).toEqual({ format: 'csv', rows: 2, columns: [{ name: 'Region', kind: 'text' }, { name: 'Revenue', kind: 'number' }, { name: 'Note', kind: 'text' }] });
  });

  it('keeps spreadsheet formulas as the text they are: stored verbatim, never evaluated', () => {
    const csv = 'Cell,Value\n=SUM(A1:A9),1\n"=HYPERLINK(""https://evil.example"",""x"")",2\n@cmd,3\n-2+3,4\n"=1+2",5\n';
    const t = parseDataFile(csv, 'csv', opts);
    expect(t.rows.map((r) => r[0])).toEqual(['=SUM(A1:A9)', '=HYPERLINK("https://evil.example","x")', '@cmd', '-2+3', '=1+2']);
    expect(t.rows.every((r) => typeof r[0] === 'string')).toBe(true);
  });

  it('reads TSV with tabs and JSON in three shapes', () => {
    expect(parseDataFile('Month\tUsers\nJan\t10\nFeb\t12\n', 'tsv', opts)).toEqual({ columns: ['Month', 'Users'], rows: [['Jan', 10], ['Feb', 12]] });
    const table = { columns: ['Month', 'Users'], rows: [['Jan', 10], ['Feb', null]] };
    expect(parseDataFile(JSON.stringify(table), 'json', opts)).toEqual(table);
    expect(parseDataFile(JSON.stringify([['Month', 'Users'], ['Jan', 10], ['Feb', null]]), 'json', opts)).toEqual(table);
    expect(parseDataFile(JSON.stringify([{ Month: 'Jan', Users: 10 }, { Month: 'Feb' }]), 'json', opts)).toEqual(table);
    // JSON strings stay as written, even when they look like numbers or formulas.
    expect(parseDataFile('[{"a":"=1+2","b":"1200"}]', 'json', opts).rows).toEqual([['=1+2', '1200']]);
  });

  it('refuses malformed files with the line', () => {
    fails('a,b\n1,2,3\n', 'csv', /^line 2: 3 fields; the header has 2/);
    fails('a,b\n"open,2\n', 'csv', /never closed/);
    fails('a,b\n"x"y,2\n', 'csv', /text after the closing quote/);
    fails('a,b\nx"y,2\n', 'csv', /a quote inside an unquoted field/);
    fails('a,a\n1,2\n', 'csv', /column "a" appears twice/);
    fails('a,\n1,2\n', 'csv', /column 2 has no name/);
    fails('a,b\n', 'csv', /no rows under the header/);
    fails('a\tb\n1\t2\n', 'csv', /looks like a TSV file/);
    fails('{"columns":["a"],"rows":[[1]],"x":1}', 'json', /unknown key "x"/);
    fails('[{"a":1},[1]]', 'json', /only objects .* or only arrays/);
    fails('[{"a":{"b":1}}]', 'json', /row 1, column "a": a cell is a number, a string or null \(got object\)/);
    fails('[{"a":true}]', 'json', /got boolean/);
    fails('[{"a":1e999}]', 'json', /too large/);
    fails('{"columns": ["a"],\n "rows": [[1],]}', 'json', /not valid JSON/);
  });

  it('refuses a file past the rows, columns or cell limit as soon as it passes it', () => {
    fails('a,b\n' + '1,2\n'.repeat(101), 'csv', /^line 102: more than 100 rows/);
    fails(Array.from({ length: 65 }, (_, i) => `c${i}`).join(',') + '\n', 'csv', /more than 64 columns/);
    fails(`a,b\n${'x'.repeat(1001)},1\n`, 'csv', /1001 characters long; the limit is 1000/);
    fails(JSON.stringify(Array.from({ length: 101 }, () => ({ a: 1 }))), 'json', /101 rows; the limit is 100/);
    fails(JSON.stringify([Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`k${i}`, 1]))]), 'json', /more than 64 different keys/);
  });

  it('refuses bombs fast: a JSON nesting bomb and a CSV of a million rows stop at the limit', () => {
    const deep = '['.repeat(4_000_000) + ']'.repeat(4_000_000);
    let t0 = performance.now();
    fails(deep, 'json', /nested deeper than 8 levels/);
    expect(performance.now() - t0).toBeLessThan(200);
    const rows = 'a,b\n' + '1,2\n'.repeat(1_000_000);
    t0 = performance.now();
    fails(rows, 'csv', /more than 10000 rows/, { maxRows: 10_000 });
    expect(performance.now() - t0).toBeLessThan(500);
    // Brackets inside strings do not count as nesting.
    expect(parseDataFile(JSON.stringify([{ a: '[[[[[[[[[[[[' }]), 'json', opts).rows).toEqual([['[[[[[[[[[[[[']]);
  });

  it('dataTableFromCsv keeps its lenient reading (ragged rows are left for the data schema)', () => {
    expect(dataTableFromCsv('a,b\n1\n"x"y,2')).toEqual({ columns: ['a', 'b'], rows: [[1], ['xy', 2]] });
  });
});

describe('SOURCES a project lists its source documents (#434)', () => {
  const base = {
    schemaVersion: '0.2',
    projectId: 'p',
    title: 'T',
    output: { width: 1080, height: 1920, fps: 30, format: 'mp4' },
    assets: [
      { id: 'report', uri: 'asset://ast-0123456789abcdef', mediaType: 'document' },
      { id: 'sales', uri: 'asset://ast-1123456789abcdef', mediaType: 'data' },
    ],
    scenes: [{ id: 's', engine: 'remotion', template: 'kinetic-title', durationSeconds: 3, props: { headline: 'Hi' } }],
  };
  it('accepts document and data assets with a note', () => {
    const r = parseProject({ ...base, sources: [{ asset: 'report', note: 'Q3 report, page 4' }, { asset: 'sales' }] });
    expect(r.ok).toBe(true);
  });
  it('refuses an unknown or repeated source, and a source shown in a scene', () => {
    const r = parseProject({ ...base, sources: [{ asset: 'nope' }, { asset: 'sales' }, { asset: 'sales' }], scenes: [{ ...base.scenes[0], assets: ['report'] }] });
    expect(r.ok).toBe(false);
    const issues = r.ok ? [] : r.issues.map((i) => `${i.path}: ${i.message}`);
    expect(issues).toContainEqual(expect.stringMatching(/^sources\.0\.asset: unknown asset id "nope"/));
    expect(issues).toContainEqual(expect.stringMatching(/^sources\.2\.asset: asset "sales" is listed twice/));
    expect(issues).toContainEqual(expect.stringMatching(/^scenes\.0\.assets\.0: asset "report" is a document file: sources are kept with the project/));
  });
  it('refuses a data file in html scene markup', () => {
    const r = parseProject({ ...base, scenes: [{ id: 'h', engine: 'html', html: '<img src="asset:sales">', durationSeconds: 3 }] });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.issues.some((i) => i.path === 'scenes.0.html' && /asset "sales" is a data file.*dataAsset/.test(i.message))).toBe(true);
  });
});
