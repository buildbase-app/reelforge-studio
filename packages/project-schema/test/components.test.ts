import { describe, expect, it } from 'vitest';
import {
  COMPONENT_TEMPLATES,
  TEMPLATES,
  TEMPLATE_JOBS,
  barChartProps,
  bigNumberProps,
  dataTable,
  dataTableFromCsv,
  formatPercent,
  percentShares,
  pieChartProps,
  tableProps,
  compareProps,
  chatProps,
  deviceFrameProps,
  pollProps,
  pollWinner,
  formatValue,
  lineChartProps,
  statGridProps,
  timelineProps,
  checklistProps,
  sectionDividerProps,
  beforeAfterProps,
  countdownProps,
  ctaEndCardProps,
  iconRowProps,
  BUILTIN_CATALOG,
  calloutProps,
  featureCardProps,
  logoRevealProps,
  outroProps,
  tickerProps,
  titleOverMediaProps,
  formatNumber,
  localeDigits,
  lowerThirdProps,
  numberedStepsProps,
  parseProject,
  templatePropsJsonSchema,
  type TemplateCatalog,
} from '../src/index';

/** A v0.2 project with one scene of a template, at its shortest designed length or 3 s; `assets` lists the images it names. */
function projectWith(template: string, props: Record<string, unknown>, assets?: Array<{ id: string; uri: string; mediaType: string; license?: object }>) {
  const def = TEMPLATES[template as keyof typeof TEMPLATES];
  return {
    schemaVersion: '0.2',
    projectId: 'components',
    title: 'Components',
    output: { width: 1080, height: 1920, fps: 30, format: 'mp4' },
    ...(assets?.length ? { assets } : {}),
    scenes: [{ id: 's1', engine: def.engine, template, durationFrames: Math.round(Math.max(3, def.minSeconds) * 30), props }],
  };
}

/** The image assets a catalogue example names (the picture templates' examples name `screenshot` and `logo`). */
const exampleAssets = (t: { mediaAssets: (p: unknown) => Array<{ asset: string }> }, ex: unknown) => [...new Set(t.mediaAssets(ex).map((r) => r.asset))].map((id) => ({ id, uri: `project://${id}.svg`, mediaType: 'image', license: { name: 'user-provided', redistributable: false } }));

describe('motion component templates (#382)', () => {
  const ids = Object.keys(COMPONENT_TEMPLATES);

  it('are in the built-in catalogue on the html engine', () => {
    expect(ids).toEqual(['lower-third', 'numbered-steps', 'big-number', 'quote-card', 'bar-chart', 'line-chart', 'stat-grid', 'checklist', 'timeline', 'section-divider', 'countdown', 'before-after', 'cta-end-card', 'icon-row', 'feature-card', 'callout', 'logo-reveal', 'title-over-media', 'ticker', 'outro', 'pie-chart', 'table', 'compare', 'device-frame', 'chat', 'poll']);
    for (const id of ids) expect(TEMPLATES[id as keyof typeof TEMPLATES].engine).toBe('html');
  });

  it('carry catalogue metadata: title, jobs from the fixed list, tags and 1-3 examples', () => {
    for (const [id, t] of Object.entries(COMPONENT_TEMPLATES)) {
      expect(t.title, id).toMatch(/^[A-Z][a-z ]+$/);
      expect(t.jobs.length, id).toBeGreaterThan(0);
      for (const j of t.jobs) expect(TEMPLATE_JOBS, id).toContain(j);
      expect(t.tags.length, id).toBeGreaterThan(0);
      expect(t.examples.length, id).toBeGreaterThanOrEqual(1);
      expect(t.examples.length, id).toBeLessThanOrEqual(3);
    }
  });

  it('every example is a valid scene of a v0.2 project, without warnings', () => {
    for (const [id, t] of Object.entries(COMPONENT_TEMPLATES)) {
      for (const ex of t.examples) {
        const r = parseProject(projectWith(id, ex as Record<string, unknown>, exampleAssets(t, ex)));
        expect(r.ok ? [] : r.issues, `${id} ${JSON.stringify(ex)}`).toEqual([]);
        if (r.ok) expect(r.warnings, id).toEqual([]);
      }
    }
  });

  it('props are strict: an unknown prop or a missing required one is refused with its path', () => {
    const r = parseProject(projectWith('lower-third', { name: 'A', subtitle: 'typo' }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.map((i) => i.path).join(' ')).toMatch(/props/);
    expect(lowerThirdProps.safeParse({ title: 'no name' }).success).toBe(false);
    expect(numberedStepsProps.safeParse({ steps: [{ title: 'only one' }] }).success).toBe(false);
    expect(numberedStepsProps.safeParse({ steps: Array.from({ length: 6 }, (_, i) => ({ title: `s${i}` })) }).success).toBe(false);
    expect(bigNumberProps.safeParse({ value: Number.POSITIVE_INFINITY, label: 'x' }).success).toBe(false);
    expect(checklistProps.safeParse({ items: [{ text: 'one' }] }).success).toBe(false);
    expect(checklistProps.parse({ items: [{ text: 'a' }, { text: 'b', done: false }] }).items.map((i) => i.done)).toEqual([true, false]);
    expect(sectionDividerProps.safeParse({ title: 'no number' }).success).toBe(false);
    const steps = [{ label: 'May', title: 'a' }, { label: 'June', title: 'b' }];
    expect(timelineProps.safeParse({ steps, current: 2 }).success).toBe(true);
    expect(timelineProps.safeParse({ steps, current: 3 }).error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`)).toEqual(['current: current is 3, but there are 2 steps']);
  });

  it('big-number shows one number: a range or a time in two units in the prefix or suffix is refused with where it belongs (#972)', () => {
    // What agents wrote in the acceptance run of #382: "25" with the suffix "-30 s", and "3" with "min 40s".
    for (const [prop, text] of [['suffix', '-30 s'], ['suffix', 'min 40s'], ['prefix', '1-']] as const) {
      const r = parseProject(projectWith('big-number', { value: 25, [prop]: text, label: 'Shot time' }));
      expect(r.ok, `${prop} ${text}`).toBe(false);
      if (!r.ok) {
        const issue = r.issues.find((i) => i.path.endsWith(prop))!;
        expect(issue.message).toContain(`the ${prop} holds no digits`);
        expect(issue.message).toMatch(/stat-grid.*checklist.*numbered-steps.*feature-card.*html-title/);
      }
    }
    // A sign or a unit is fine, in any script; superscripts are not digits.
    for (const props of [{ prefix: 'US$', suffix: ' tonnes' }, { suffix: '%' }, { suffix: ' m²' }, { prefix: '€', suffix: ' Mio.' }, { suffix: ' s' }]) {
      expect(bigNumberProps.safeParse({ value: 220, label: 'x', ...props }).success, JSON.stringify(props)).toBe(true);
    }
    expect(COMPONENT_TEMPLATES['big-number'].description).toContain('a range (25-30 s), a time in two units (3 min 40 s)');
  });

  it('countdown, before-after and cta-end-card: strict props, pane defaults, and pictures only from image assets', () => {
    expect(countdownProps.safeParse({ from: 0 }).success).toBe(false);
    expect(countdownProps.safeParse({ from: 61 }).success).toBe(false);
    expect(countdownProps.safeParse({ from: 2.5 }).success).toBe(false);
    const ba = beforeAfterProps.parse({ before: { text: 'a' }, after: { text: 'b' } });
    expect([ba.before.label, ba.after.label]).toEqual(['Before', 'After']);
    expect(beforeAfterProps.safeParse({ before: { label: 'Then' }, after: { text: 'b' } }).error?.issues.map((i) => i.path.join('.'))).toEqual(['before']);
    expect(ctaEndCardProps.safeParse({ headline: 'h' }).success).toBe(false);
    expect(ctaEndCardProps.parse({ headline: 'h', action: 'a', mark: { asset: 'brand' } }).mark?.size).toBe(14);
    // The pictures a scene places are checked against the manifest's assets: images only.
    const assets = [{ id: 'pic', uri: 'project://a.png', mediaType: 'image' }, { id: 'clip', uri: 'project://a.mp4', mediaType: 'video' }];
    const issues = (template: string, props: Record<string, unknown>) => {
      const r = parseProject({ ...projectWith(template, props), assets });
      return r.ok ? [] : r.issues.map((i) => `${i.path}: ${i.message}`);
    };
    expect(issues('before-after', { before: { media: { asset: 'pic' } }, after: { media: { asset: 'pic' }, text: 'b' } })).toEqual([]);
    expect(issues('before-after', { before: { media: { asset: 'clip' } }, after: { media: { asset: 'nope' } } }).join('\n')).toMatch(/before\.media\.asset.*is video; expected image[\s\S]*after\.media\.asset.*unknown asset id "nope"/);
    expect(issues('cta-end-card', { headline: 'h', action: 'a', mark: { asset: 'pic' } })).toEqual([]);
    expect(issues('cta-end-card', { headline: 'h', action: 'a', mark: { asset: 'clip' } }).join()).toMatch(/mark\.asset.*is video; expected image/);
  });

  it('icon-row: 2-6 items of a built-in icon name and a label; the catalogue checks each icon at its own path (#441)', () => {
    const item = (icon: string, label = 'A label') => ({ icon, label });
    expect(iconRowProps.safeParse({ items: [item('rocket')] }).success).toBe(false);
    expect(iconRowProps.safeParse({ items: Array.from({ length: 7 }, () => item('rocket')) }).success).toBe(false);
    expect(iconRowProps.safeParse({ items: [item('rocket'), item('Rocket')] }).error?.issues.map((i) => i.path.join('.'))).toEqual(['items.1.icon']);
    expect(iconRowProps.safeParse({ items: [item('rocket'), { icon: 'timer' }] }).success).toBe(false);
    expect(iconRowProps.safeParse({ items: [item('rocket'), item('timer')], align: 'left' }).success).toBe(false);
    expect(TEMPLATES['icon-row'].icons!({ items: [item('rocket'), item('timer')] })).toEqual([{ path: ['items', 0, 'icon'], name: 'rocket' }, { path: ['items', 1, 'icon'], name: 'timer' }]);
    expect(TEMPLATES['icon-row'].icons!({ items: 'nope' })).toEqual([]);
    const known = new Set(['rocket', 'timer']);
    const catalog: TemplateCatalog = { ...BUILTIN_CATALOG, icons: { has: (n: string) => known.has(n) } };
    const issues = (props: Record<string, unknown>, c = catalog) => {
      const r = parseProject(projectWith('icon-row', props), { catalog: c });
      return r.ok ? [] : r.issues.map((i) => `${i.path}: ${i.message}`);
    };
    expect(issues({ items: [item('rocket'), item('timer')] })).toEqual([]);
    expect(issues({ items: [item('rocket'), item('rokcet'), item('timer')] })).toEqual([expect.stringMatching(/^scenes\.0\.props\.items\.1\.icon: unknown icon "rokcet"/)]);
    expect(issues({ items: [item('rocket'), item('timer')] }, { ...BUILTIN_CATALOG, icons: null })).toEqual([
      expect.stringMatching(/^scenes\.0\.props\.items\.0\.icon: built-in icons are turned off/),
      expect.stringMatching(/^scenes\.0\.props\.items\.1\.icon: built-in icons are turned off/),
    ]);
  });

  it('feature-card, callout and logo-reveal: strict props, callouts kept apart, pictures only from image assets', () => {
    expect(featureCardProps.safeParse({ title: 't', points: [] }).success).toBe(false);
    expect(featureCardProps.safeParse({ title: 't', points: ['a', 'b', 'c', 'd'] }).success).toBe(false);
    expect(featureCardProps.parse({ title: 't', points: ['a'], image: { asset: 'pic' } }).image?.fit).toBe('cover');
    const shot = { asset: 'pic' };
    expect(calloutProps.safeParse({ screenshot: shot, callouts: [] }).success).toBe(false);
    expect(calloutProps.safeParse({ screenshot: shot, callouts: [{ x: 101, y: 0, label: 'a' }] }).success).toBe(false);
    expect(calloutProps.safeParse({ screenshot: shot, callouts: Array.from({ length: 4 }, (_, i) => ({ x: i * 30, y: 0, label: 'a' })) }).success).toBe(false);
    // Points closer than 12 % of the picture would put one ring over the other.
    const close = calloutProps.safeParse({ screenshot: shot, callouts: [{ x: 10, y: 10, label: 'a' }, { x: 50, y: 50, label: 'b' }, { x: 55, y: 58, label: 'c' }] });
    expect(close.error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`)).toEqual(['callouts.2: callouts 2 and 3 are closer than 12 percent of the screenshot; their markers would overlap']);
    expect(logoRevealProps.parse({ mark: { asset: 'pic' } }).mark.size).toBe(30);
    expect(logoRevealProps.safeParse({ mark: { asset: 'pic', size: 61 } }).success).toBe(false);
    expect(logoRevealProps.safeParse({ tagline: 'no mark' }).success).toBe(false);
    const assets = [{ id: 'pic', uri: 'project://a.png', mediaType: 'image' }, { id: 'clip', uri: 'project://a.mp4', mediaType: 'video' }];
    const issues = (template: string, props: Record<string, unknown>) => {
      const r = parseProject(projectWith(template, props, assets));
      return r.ok ? [] : r.issues.map((i) => `${i.path}: ${i.message}`);
    };
    expect(issues('feature-card', { title: 't', points: ['a'], image: { asset: 'pic' } })).toEqual([]);
    expect(issues('feature-card', { title: 't', points: ['a'], image: { asset: 'clip' } }).join()).toMatch(/image\.asset.*is video; expected image/);
    expect(issues('callout', { screenshot: { asset: 'nope' }, callouts: [{ x: 1, y: 1, label: 'a' }] }).join()).toMatch(/screenshot\.asset.*unknown asset id "nope"/);
    expect(issues('logo-reveal', { mark: { asset: 'clip' } }).join()).toMatch(/mark\.asset.*is video; expected image/);
    expect(issues('logo-reveal', { mark: { asset: 'pic' }, tagline: 'A line' })).toEqual([]);
  });

  it('title-over-media, ticker and outro: strict props, media required, speed bounded, the outro logo only from an image', () => {
    expect(titleOverMediaProps.safeParse({ headline: 'A title' }).success).toBe(false);
    const tom = titleOverMediaProps.parse({ headline: 'A title', media: { asset: 'pic' } });
    expect([tom.scrim, tom.media.dim]).toEqual([0.75, 0]);
    expect(titleOverMediaProps.safeParse({ headline: 'A title', media: { asset: 'pic' }, scrim: 0.4 }).success).toBe(false);
    expect(titleOverMediaProps.safeParse({ headline: 'A title', media: { asset: 'pic' }, scrim: 0.96 }).success).toBe(false);
    expect(tickerProps.safeParse({ items: ['only one'] }).success).toBe(false);
    expect(tickerProps.safeParse({ items: Array.from({ length: 13 }, () => 'x') }).success).toBe(false);
    expect(tickerProps.parse({ items: ['a', 'b'] })).toMatchObject({ speed: 120, position: 'bottom' });
    expect(tickerProps.safeParse({ items: ['a', 'b'], speed: 19 }).success).toBe(false);
    expect(tickerProps.safeParse({ items: ['a', 'b'], speed: 601 }).success).toBe(false);
    expect(outroProps.safeParse({ handle: '@a' }).success).toBe(false);
    expect(outroProps.parse({ name: 'A', mark: { asset: 'pic' } }).mark?.size).toBe(14);
    expect(outroProps.safeParse({ name: 'A', cta: 'Subscribe' }).success).toBe(false);
    const assets = [{ id: 'pic', uri: 'project://a.png', mediaType: 'image' }, { id: 'clip', uri: 'project://a.mp4', mediaType: 'video' }];
    const issues = (template: string, props: Record<string, unknown>) => {
      const r = parseProject(projectWith(template, props, assets));
      return r.ok ? [] : r.issues.map((i) => `${i.path}: ${i.message}`);
    };
    // The picture behind the title may be an image or a clip; the outro logo only an image.
    expect(issues('title-over-media', { headline: 'A title', media: { asset: 'pic' } })).toEqual([]);
    expect(issues('title-over-media', { headline: 'A title', media: { asset: 'clip' } })).toEqual([]);
    expect(issues('title-over-media', { headline: 'A title', media: { asset: 'nope' } }).join()).toMatch(/media\.asset.*unknown asset id "nope"/);
    expect(issues('outro', { name: 'A', mark: { asset: 'clip' } }).join()).toMatch(/mark\.asset.*is video; expected image/);
    expect(issues('ticker', { items: ['a', 'b'], speed: 300, position: 'middle' })).toEqual([]);
  });

  it('the props JSON Schema carries field roles and length guidance (#381)', () => {
    const schema = templatePropsJsonSchema(TEMPLATES['lower-third']) as { properties: Record<string, Record<string, unknown>> };
    expect(schema.properties.name).toMatchObject({ role: 'content', maxChars: 28, maxLength: 48, example: 'Amara Okafor' });
    expect(schema.properties.align).toMatchObject({ role: 'layout' });
    expect(schema.properties.accent).toMatchObject({ role: 'style' });
    const steps = templatePropsJsonSchema(TEMPLATES['numbered-steps']) as { properties: { steps: { items: { properties: Record<string, Record<string, unknown>> } } } };
    expect(steps.properties.steps.items.properties.title).toMatchObject({ role: 'content', maxChars: 28 });
  });

  it('read theme tokens only: no colour is part of a template definition', () => {
    for (const [id, t] of Object.entries(COMPONENT_TEMPLATES)) {
      expect(t.themeTokens, id).toContain('colors.accent');
      expect(JSON.stringify({ ...t, props: undefined }), id).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    }
  });
});

describe('locale number formatting', () => {
  it('groups and writes digits the way each locale does', () => {
    expect(formatNumber(1234567.5, 1, 'en-US')).toBe('1,234,567.5');
    expect(formatNumber(1234567.5, 1, 'de-DE')).toBe('1.234.567,5');
    expect(formatNumber(1234567.5, 1, 'hi-IN')).toBe('12,34,567.5');
    expect(formatNumber(1234567.5, 1, 'ar-EG')).toBe('١٬٢٣٤٬٥٦٧٫٥');
    expect(formatNumber(42, 2)).toBe('42.00');
    expect(localeDigits('ar-EG').join('')).toBe('٠١٢٣٤٥٦٧٨٩');
    expect(localeDigits('ja-JP').join('')).toBe('0123456789');
  });

  it('refuses a locale that is not a BCP 47 tag', () => {
    expect(bigNumberProps.safeParse({ value: 1, label: 'x', locale: 'de-DE' }).success).toBe(true);
    expect(bigNumberProps.safeParse({ value: 1, label: 'x', locale: 'not a locale' }).success).toBe(false);
  });
});

describe('the shared chart data input (#437)', () => {
  const data = { columns: ['Day', 'Loaves', 'Note'], rows: [['Mon', 120, 'busy'], ['Tue', null, null]] };

  it('one table schema: unique columns, a cell per column, numbers, text or null', () => {
    expect(dataTable.safeParse(data).success).toBe(true);
    const dup = dataTable.safeParse({ columns: ['a', 'a'], rows: [[1, 2]] });
    expect(dup.error?.issues.map((i) => i.message)).toEqual(['column names must be unique']);
    const short = dataTable.safeParse({ columns: ['a', 'b'], rows: [[1]] });
    expect(short.error?.issues[0]).toMatchObject({ path: ['rows', 0], message: 'row has 1 cells; the table has 2 columns' });
    expect(dataTable.safeParse({ columns: ['a', 'b'], rows: [[1, { x: 1 }]] }).success).toBe(false);
  });

  it('the same table feeds every chart; the mapping defaults to the label column and the first number column', () => {
    for (const schema of [barChartProps, lineChartProps, statGridProps]) expect(schema.safeParse({ data: { ...data, rows: [...data.rows, ['Wed', 90, null]] } }).success).toBe(true);
  });

  it('a mapping to a missing or non-number column is refused with its prop path', () => {
    const issue = (r: { error?: { issues: Array<{ path: PropertyKey[]; message: string }> } }) => r.error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    expect(issue(barChartProps.safeParse({ data, value: 'Note' }))).toEqual(['value: `value`: column "Note" must hold numbers (or null)']);
    expect(issue(barChartProps.safeParse({ data, label: 'Month' }))).toEqual(['label: `label`: no column "Month" in data.columns']);
    expect(issue(lineChartProps.safeParse({ data, series: ['Loaves', 'Price'] }))).toEqual(['series: `series`: no column "Price" in data.columns']);
    expect(issue(barChartProps.safeParse({ data: { columns: ['a', 'b'], rows: [['x', 'y']] } }))).toEqual(['value: no number column for `value` in data: name one']);
    expect(issue(statGridProps.safeParse({ data: { columns: ['a', 'b'], rows: [['x', 1]] } }))).toEqual(['data.rows: a stat grid shows 2-6 stats (one per row)']);
    expect(issue(lineChartProps.safeParse({ data: { columns: ['a', 'b'], rows: [['x', 1]] } }))).toEqual(['data.rows: a line needs at least 2 rows']);
  });

  it('formats values with the chart format and the locale, compact on axes', () => {
    expect(formatValue(1234.5, { decimals: 1, prefix: '$' })).toBe('$1,234.5');
    expect(formatValue(1234.5, { decimals: 1, suffix: ' €', locale: 'de-DE' })).toBe('1.234,5 €');
    expect(formatValue(61200, { prefix: '$' }, true)).toBe('$61.2K');
    expect(formatValue(-1200, { prefix: '$' })).toBe('-$1,200');
    expect(formatValue(2500000, { locale: 'de-DE' }, true)).toBe('2,5\u00a0Mio.');
  });

  it('the same table feeds the pie chart and the table too', () => {
    const t = { columns: ['Region', 'Orders', 'Revenue'], rows: [['North', 1240, 48200], ['East', 980, null]] };
    for (const schema of [barChartProps, pieChartProps, tableProps]) expect(schema.safeParse({ data: { ...t, rows: [...t.rows, ['West', 760, 27400]] } }).success).toBe(true);
  });

  it('pie-chart: parts of a whole need at least 2 rows, values of zero or more and a total above zero; the lead must be a row', () => {
    const issue = (p: object) => pieChartProps.safeParse(p).error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    const d = (rows: unknown[][]) => ({ data: { columns: ['k', 'v'], rows } });
    expect(pieChartProps.parse(d([['a', 1], ['b', 0]]))).toMatchObject({ donut: false, show: 'percent', other: 'Other' });
    expect(issue(d([['a', 1]]))).toEqual(['data.rows: a pie needs at least 2 rows (slices)']);
    expect(issue(d([['a', 1], ['b', -2], ['c', null]]))).toEqual(['data.rows.1.1: row 2: a slice needs a value of zero or more (got -2)', 'data.rows.2.1: row 3: a slice needs a value of zero or more (got none)']);
    expect(issue(d([['a', 0], ['b', 0]]))).toEqual(['data.rows: every value is zero: a pie needs a total above zero']);
    expect(issue({ ...d([['a', 1], ['b', 2]]), highlight: 'c' })).toEqual(['highlight: no row labelled "c" in column "k"']);
    expect(issue(d([['a', 'x'], ['b', 'y']]))).toEqual(['value: no number column for `value` in data: name one']);
    expect(pieChartProps.safeParse({ ...d([['a', 1], ['b', 2]]), other: 'x'.repeat(25) }).success).toBe(false);
  });

  it('table: more than 8 rows, more than 5 columns or a table too wide for 9:16 is refused with a message that says what to do', () => {
    const issue = (p: object) => tableProps.safeParse(p).error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    const rows = (n: number) => Array.from({ length: n }, (_, i) => [`r${i}`, i]);
    expect(tableProps.safeParse({ data: { columns: ['k', 'v'], rows: rows(8) } }).success).toBe(true);
    expect(issue({ data: { columns: ['k', 'v'], rows: rows(9) } })).toEqual(['data.rows: a table shows up to 8 rows; this data has 9: split it over two scenes, or show it as a chart']);
    const six = { columns: ['a', 'b', 'c', 'd', 'e', 'f'], rows: [[1, 2, 3, 4, 5, 6]] };
    expect(issue({ data: six })).toEqual(['show: the data has 6 columns; a table shows up to 5: name them in `show`']);
    expect(tableProps.safeParse({ data: six, show: ['f', 'a'] }).success).toBe(true);
    expect(issue({ data: six, show: ['a', 'g'] })).toEqual(['show.1: `show`: no column "g" in data.columns']);
    expect(issue({ data: six, show: ['a', 'b'], formats: { z: { decimals: 1 } } })).toEqual(['formats.z: `formats`: no column "z" in data.columns']);
    // Width: the longest cell of each column (headers by their longest word, numbers as printed) adds up to at most 44.
    const wide = { columns: ['Name', 'Revenue in the year'], rows: [['A neighbourhood with a long name, 40 ch.', 1234567]] };
    expect(issue({ data: wide, format: { prefix: 'US$' } })).toEqual(['data: the table is 52 characters wide (the longest cell of each shown column: Name 40, Revenue in the year 12); up to 44 stay readable on a 9:16 frame: shorten the longest cells or show fewer columns']);
    expect(tableProps.safeParse({ data: { ...wide, rows: [['A shorter name', 1234567]] }, format: { prefix: 'US$' } }).success).toBe(true);
    expect(issue({ data: { columns: ['k', 'v'], rows: rows(2) }, highlight: 'r9' })).toEqual(['highlight: no row whose first shown cell is "r9"']);
    expect(tableProps.safeParse({ data: { columns: ['k', 'v'], rows: rows(2) }, title: 'x'.repeat(61) }).success).toBe(false);
  });

  it('compare: two labels and 1-5 pairs of points, the right side leading by default', () => {
    const pair = { left: 'a', right: 'b' };
    expect(compareProps.parse({ left: 'Myth', right: 'Fact', rows: [pair] }).emphasis).toBe('right');
    expect(compareProps.safeParse({ left: 'Myth', right: 'Fact', rows: [] }).success).toBe(false);
    expect(compareProps.safeParse({ left: 'Myth', right: 'Fact', rows: Array(6).fill(pair) }).success).toBe(false);
    expect(compareProps.safeParse({ left: 'Myth', right: 'Fact', rows: [{ left: 'a' }] }).success).toBe(false);
    expect(compareProps.safeParse({ left: 'Myth', right: 'Fact', rows: [{ ...pair, right: 'x'.repeat(73) }] }).success).toBe(false);
    expect(compareProps.safeParse({ left: 'x'.repeat(33), right: 'Fact', rows: [pair] }).success).toBe(false);
  });

  it('shares in percent add up to exactly 100 (largest remainder) and print the locale way', () => {
    expect(percentShares([1, 1, 1])).toEqual([34, 33, 33]);
    expect(percentShares([1, 1, 1], 1)).toEqual([33.4, 33.3, 33.3]);
    expect(percentShares([20, 30, 50])).toEqual([20, 30, 50]);
    expect(percentShares([0, 0])).toEqual([0, 0]);
    for (const v of [[3, 7, 11, 13, 17, 19, 23], [1, 2, 2, 995], [0.1, 0.2, 0.3]]) expect(percentShares(v).reduce((a, b) => a + b, 0)).toBe(100);
    // The largest remainder wins the spare unit, not the first row: 2/7 = 28.57 beats 1/7 = 14.29.
    expect(percentShares([1, 2, 2, 2])).toEqual([14, 29, 29, 28]);
    expect(formatPercent(12.5, 1, 'de-DE')).toBe('12,5\u00a0%');
    expect(formatPercent(12, 0, 'en-US')).toBe('12%');
  });

  it('a CSV file is a data table: header columns, plain numbers as numbers, empty cells as null, quoted commas and quotes kept', () => {
    const csv = '\uFEFFName, Value ,Note\r\n"Harbour, old town",1240,"He said ""hi"""\r\n\r\nEast,-3.5e2,\nWest,"1,200",n/a\n';
    const t = dataTableFromCsv(csv);
    expect(t).toEqual({ columns: ['Name', 'Value', 'Note'], rows: [['Harbour, old town', 1240, 'He said "hi"'], ['East', -350, null], ['West', '1,200', 'n/a']] });
    expect(dataTable.safeParse(t).success).toBe(true);
    // A ragged line is left to the table check, which names the row.
    expect(dataTable.safeParse(dataTableFromCsv('a,b\n1\n')).error?.issues[0]).toMatchObject({ path: ['rows', 0] });
  });

  it('the props JSON Schema documents the data input', () => {
    const schema = templatePropsJsonSchema(TEMPLATES['bar-chart']) as { properties: Record<string, Record<string, unknown>> };
    expect(schema.properties.data).toMatchObject({ role: 'content', type: 'object' });
    expect(schema.properties.format).toMatchObject({ role: 'style' });
  });
});

describe('device-frame, chat and poll (#437)', () => {
  const msg = (side: 'left' | 'right', text = 'Hello there') => ({ side, text });
  const why = (r: { error?: { issues: Array<{ path: PropertyKey[]; message: string }> } }) => r.error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`);

  it('device-frame: a generic device around an image or video, with a camera move; landscape and address only where they fit', () => {
    const p = deviceFrameProps.parse({ device: 'phone', screen: { asset: 'shot' } });
    expect(p.screen).toEqual({ asset: 'shot', fit: 'cover', motion: 'none' });
    expect(p.landscape).toBe(false);
    expect(deviceFrameProps.safeParse({ device: 'watch', screen: { asset: 'shot' } }).success).toBe(false);
    // The screen is never dimmed, and blur-fill has no room on a screen.
    expect(deviceFrameProps.safeParse({ device: 'phone', screen: { asset: 'shot', dim: 0.4 } }).success).toBe(false);
    expect(deviceFrameProps.safeParse({ device: 'phone', screen: { asset: 'shot', fit: 'blur-fill' } }).success).toBe(false);
    expect(deviceFrameProps.safeParse({ device: 'phone', screen: { asset: 'shot', motion: 'spin' } }).success).toBe(false);
    expect(why(deviceFrameProps.safeParse({ device: 'laptop', landscape: true, screen: { asset: 'shot' } }))).toEqual(['landscape: a laptop is always landscape: `landscape` is for a phone or a tablet']);
    expect(why(deviceFrameProps.safeParse({ device: 'phone', address: 'example.org', screen: { asset: 'shot' } }))).toEqual(['address: only a browser window has an address bar']);
    expect(deviceFrameProps.safeParse({ device: 'browser', address: 'x'.repeat(49), screen: { asset: 'shot' } }).success).toBe(false);
  });

  it('device-frame: the screen takes an image or a video asset, with its in-point', () => {
    const assets = [
      { id: 'pic', uri: 'project://pic.png', mediaType: 'image' },
      { id: 'clip', uri: 'project://clip.mp4', mediaType: 'video' },
      { id: 'song', uri: 'project://song.mp3', mediaType: 'audio' },
    ];
    const issues = (props: Record<string, unknown>) => {
      const r = parseProject({ ...projectWith('device-frame', props), assets });
      return r.ok ? [] : r.issues.map((i) => `${i.path}: ${i.message}`);
    };
    expect(issues({ device: 'phone', screen: { asset: 'pic' } })).toEqual([]);
    expect(issues({ device: 'tablet', screen: { asset: 'clip', start: 2 } })).toEqual([]);
    expect(issues({ device: 'tablet', screen: { asset: 'song' } }).join()).toMatch(/screen\.asset.*is audio/);
    expect(TEMPLATES['device-frame'].mediaAssets({ device: 'phone', screen: { asset: 'clip', start: 2 } })).toEqual([{ path: ['screen', 'asset'], asset: 'clip', mediaTypes: ['image', 'video'], start: 2 }]);
  });

  it('chat: 2-8 messages on two sides, and a chat too long to read on 9:16 is refused with a message that says what to do', () => {
    expect(chatProps.parse({ messages: [msg('left'), msg('right')] }).typing).toBe(false);
    expect(chatProps.safeParse({ messages: [msg('left')] }).success).toBe(false);
    expect(chatProps.safeParse({ messages: Array(9).fill(msg('left')) }).success).toBe(false);
    expect(chatProps.safeParse({ messages: [msg('left'), msg('middle' as 'left')] }).success).toBe(false);
    expect(chatProps.safeParse({ messages: [msg('left'), msg('right', 'x'.repeat(141))] }).success).toBe(false);
    expect(chatProps.safeParse({ messages: [msg('left'), msg('right')], names: { left: 'x'.repeat(25) } }).success).toBe(false);
    const long = Array.from({ length: 4 }, (_, i) => msg(i % 2 ? 'right' : 'left', 'x'.repeat(106)));
    expect(why(chatProps.safeParse({ messages: long }))).toEqual(['messages: the messages are 424 characters in all; up to 420 stay readable on a 9:16 frame: shorten them or split the chat over two scenes']);
    expect(chatProps.safeParse({ messages: long.map((m) => ({ ...m, text: m.text.slice(1) })) }).success).toBe(true);
  });

  it('poll: 2-5 answers with votes of zero or more, at least one vote; the winner is the one most-voted answer, none on a tie', () => {
    const opt = (votes: number) => ({ label: 'An answer', votes });
    expect(pollProps.parse({ question: 'Q?', options: [opt(1), opt(2)] }).winner).toBe(true);
    expect(pollProps.safeParse({ question: 'Q?', options: [opt(1)] }).success).toBe(false);
    expect(pollProps.safeParse({ question: 'Q?', options: Array(6).fill(opt(1)) }).success).toBe(false);
    expect(pollProps.safeParse({ question: 'Q?', options: [opt(1), opt(-1)] }).success).toBe(false);
    expect(why(pollProps.safeParse({ question: 'Q?', options: [opt(0), opt(0)] }))).toEqual(['options: every answer has 0 votes: a poll needs at least one vote to show results']);
    expect(pollProps.safeParse({ question: 'x'.repeat(101), options: [opt(1), opt(2)] }).success).toBe(false);
    expect(pollWinner([412, 268, 197])).toBe(0);
    expect(pollWinner([10, 30, 30])).toBe(-1);
    expect(pollWinner([0, 0, 5])).toBe(2);
  });
});
