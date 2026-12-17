import { describe, expect, it } from 'vitest';
import {
  COMPONENT_TEMPLATES,
  TEMPLATES,
  TEMPLATE_JOBS,
  barChartProps,
  bigNumberProps,
  dataTable,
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
    expect(ids).toEqual(['lower-third', 'numbered-steps', 'big-number', 'quote-card', 'bar-chart', 'line-chart', 'stat-grid', 'checklist', 'timeline', 'section-divider', 'countdown', 'before-after', 'cta-end-card', 'icon-row', 'feature-card', 'callout', 'logo-reveal', 'title-over-media', 'ticker', 'outro']);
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

  it('the props JSON Schema documents the data input', () => {
    const schema = templatePropsJsonSchema(TEMPLATES['bar-chart']) as { properties: Record<string, Record<string, unknown>> };
    expect(schema.properties.data).toMatchObject({ role: 'content', type: 'object' });
    expect(schema.properties.format).toMatchObject({ role: 'style' });
  });
});
