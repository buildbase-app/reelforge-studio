/**
 * `pnpm formats:prove-templates`: one contact sheet per motion component
 * template (#382) in docs/proofs/templates/<template>.jpg. Rows, top to
 * bottom: 16:9, 1:1, 4:5, 9:16 and a 4K smoke render in the `midnight` theme
 * (the formats matrix sample, real sizes), then 16:9 again in a light theme
 * defined here, to show that the palette comes from the theme. Each row holds
 * four frames: entering, mid-entry, settled and leaving, with the content
 * safe area outlined. Every clip goes through the formats overflow check
 * (apps/server/test/formats/matrix.ts); report.json records the results.
 * Needs RENDERWELD_CHROMIUM_PATH and FFmpeg.
 *
 *   pnpm formats:prove-templates [--out docs/proofs/templates] [--only big-number]
 *   pnpm formats:prove-templates --same-data
 *
 * `--same-data` writes same-data.jpg instead: the example CSV file
 * (packages/media-pipeline/test/example-data.csv) with the very same props as
 * a bar chart, a pie chart and a table (one row each), settled, at 16:9, 1:1
 * and 9:16 (#437).
 *
 * Clips go to a temporary directory; only the sheets and the report are kept.
 */
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { COMPONENT_TEMPLATES, frameLayout, themeTokens } from '@renderweld/project-schema';
import { CSV_DATA, FORMATS, FORMAT_4K, SAMPLES, THEME, checkOverflow, engines, renderSample, type Format, type OverflowReport, type Rendered, type Sample } from '../../apps/server/test/formats/matrix';

const run = promisify(execFile);
const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const root = resolve(import.meta.dirname, '../..');
const outDir = resolve(flag('--out') ?? join(root, 'docs/proofs/templates'));
const only = flag('--only');
const cacheDir = join(root, '.render-cache');
const work = mkdtempSync(join(tmpdir(), 'renderweld-templates-'));
mkdirSync(outDir, { recursive: true });

/** A light theme for the last row: warm paper, ink text, one rust accent (AA contrast on the paper). */
const LIGHT = themeTokens.parse({
  colors: { background: '#f4f1ea', surface: '#e7e2d7', text: '#1f1d1a', mutedText: '#5c564d', accent: '#b0432a', accent2: '#2f6f73' },
  fontFamily: 'Inter, sans-serif',
  headingWeight: 650,
});

const ROW_HEIGHT = 240;
const GAP = 12;
const SHEET_BG = '0x2a2a2e';

/** Four frames of a clip side by side at ROW_HEIGHT, each with the content safe area outlined. */
async function row(r: Rendered, settled: number, out: string): Promise<number> {
  const { width, height } = r.output;
  const thumbW = Math.round((ROW_HEIGHT * width) / height / 2) * 2;
  const k = thumbW / width;
  const l = frameLayout(width, height);
  const picks = [0.1, 0.35, settled, 0.96].map((t) => Math.min(r.frames - 1, Math.round(r.frames * t)));
  const select = picks.map((n) => `eq(n\\,${n})`).join('+');
  const guide = `drawbox=x=${Math.round(l.box.x * k)}:y=${Math.round(l.box.y * k)}:w=${Math.round(l.box.width * k)}:h=${Math.round(l.box.height * k)}:color=0x9aa0a6@0.5:t=1`;
  // prettier-ignore
  await run('ffmpeg', ['-hide_banner', '-v', 'error', '-y', '-i', r.file,
    '-vf', `select='${select}',scale=${thumbW}:${ROW_HEIGHT}:flags=lanczos,${guide},tile=4x1:padding=${GAP}:margin=${GAP}:color=${SHEET_BG}`,
    '-fps_mode', 'passthrough', '-frames:v', '1', '-update', '1', out]);
  return thumbW * 4 + GAP * 5;
}

/** Rows padded to the widest one and stacked into a JPEG. */
async function sheet(rows: Array<{ file: string; width: number }>, out: string): Promise<void> {
  const width = Math.max(...rows.map((r) => r.width));
  const inputs = rows.flatMap((r) => ['-i', r.file]);
  const pads = rows.map((_, i) => `[${i}:v]pad=${width}:ih:0:0:color=${SHEET_BG}[r${i}]`).join(';');
  const stack = rows.map((_, i) => `[r${i}]`).join('') + `vstack=inputs=${rows.length}`;
  await run('ffmpeg', ['-hide_banner', '-v', 'error', '-y', ...inputs, '-filter_complex', `${pads};${stack}`, '-frames:v', '1', '-q:v', '4', '-update', '1', out]);
}

const plugins = engines();
const results: Array<{ template: string; format: string; theme: string; width: number; height: number; seconds: number; renderMillis: number } & OverflowReport> = [];
const sameData = args.includes('--same-data');
const templates = sameData ? [] : Object.keys(COMPONENT_TEMPLATES).filter((id) => !only || id === only);

/** One settled frame of a clip at ROW_HEIGHT, with the content safe area outlined; returns its width. */
async function still(r: Rendered, settled: number, out: string): Promise<number> {
  const { width, height } = r.output;
  const w = Math.round((ROW_HEIGHT * width) / height / 2) * 2;
  const k = w / width;
  const l = frameLayout(width, height);
  const n = Math.min(r.frames - 1, Math.round(r.frames * settled));
  const guide = `drawbox=x=${Math.round(l.box.x * k)}:y=${Math.round(l.box.y * k)}:w=${Math.round(l.box.width * k)}:h=${Math.round(l.box.height * k)}:color=0x9aa0a6@0.5:t=1`;
  // prettier-ignore
  await run('ffmpeg', ['-hide_banner', '-v', 'error', '-y', '-i', r.file, '-vf', `select='eq(n\\,${n})',scale=${w}:${ROW_HEIGHT}:flags=lanczos,${guide},pad=${w + GAP}:${ROW_HEIGHT + GAP * 2}:${GAP}:${GAP}:color=${SHEET_BG}`,
    '-fps_mode', 'passthrough', '-frames:v', '1', '-update', '1', out]);
  return w + GAP;
}

try {
  for (const id of templates) {
    const base = SAMPLES.find((s) => s.template === id);
    if (!base) throw new Error(`no formats sample for ${id} in apps/server/test/formats/matrix.ts`);
    const rows: Array<{ file: string; width: number }> = [];
    const plan: Array<{ f: Format; theme: 'midnight' | 'light'; sample: Sample }> = [
      ...FORMATS.map((f) => ({ f, theme: 'midnight' as const, sample: base })),
      // The 4K run is a smoke render: a short clip proves the size works end to end.
      { f: FORMAT_4K, theme: 'midnight', sample: { ...base, seconds: Math.max(3, base.seconds / 2) } },
      { f: FORMATS[0]!, theme: 'light', sample: base },
    ];
    for (const [i, p] of plan.entries()) {
      const started = Date.now();
      const r = await renderSample(plugins[p.sample.engine]!, p.sample, p.f, work, cacheDir, 30, p.theme === 'light' ? LIGHT : THEME);
      const renderMillis = Date.now() - started;
      // The overflow check compares pixels with the theme's background.
      const check = await checkOverflow(r, p.theme === 'light' ? { ...p.sample, props: { ...p.sample.props, background: LIGHT.colors.background } } : p.sample);
      results.push({ template: id, format: p.f.id, theme: p.theme, width: p.f.width, height: p.f.height, seconds: p.sample.seconds, renderMillis, ...check });
      console.log(`${check.ok ? 'ok  ' : 'FAIL'} ${id} ${p.f.id.padEnd(5)} ${p.theme.padEnd(8)} ${(renderMillis / 1000).toFixed(1)}s${check.problems.length ? ': ' + check.problems.join('; ') : ''}`);
      const file = join(work, `${id}-${i}.png`);
      rows.push({ file, width: await row(r, p.sample.settled, file) });
      rmSync(r.file, { force: true });
    }
    await sheet(rows, join(outDir, `${id}.jpg`));
  }
  if (sameData) {
    // The same props for all three: the CSV table and nothing else that differs.
    const props = { title: 'Orders by area, from one CSV file', data: CSV_DATA, source: 'Example data' };
    const rows: Array<{ file: string; width: number }> = [];
    for (const template of ['bar-chart', 'pie-chart', 'table']) {
      const sample: Sample = { template, engine: 'html', seconds: 4, settled: 0.85, props };
      const files: string[] = [];
      let width = 0;
      for (const f of [FORMATS[0]!, FORMATS[1]!, FORMATS[3]!]) {
        const r = await renderSample(plugins.html!, sample, f, work, cacheDir);
        const check = await checkOverflow(r, sample);
        results.push({ template, format: f.id, theme: 'midnight', width: f.width, height: f.height, seconds: sample.seconds, renderMillis: 0, ...check });
        console.log(`${check.ok ? 'ok  ' : 'FAIL'} same data ${template} ${f.id}${check.problems.length ? ': ' + check.problems.join('; ') : ''}`);
        const file = join(work, `same-${template}-${f.id}.png`);
        width += await still(r, sample.settled, file);
        files.push(file);
        rmSync(r.file, { force: true });
      }
      const file = join(work, `same-${template}.png`);
      await run('ffmpeg', ['-hide_banner', '-v', 'error', '-y', ...files.flatMap((f) => ['-i', f]), '-filter_complex', `hstack=inputs=${files.length}`, '-frames:v', '1', '-update', '1', file]);
      rows.push({ file, width });
    }
    await sheet(rows, join(outDir, 'same-data.jpg'));
  }
  if (!only && !sameData) {
    writeFileSync(
      join(outDir, 'report.json'),
      JSON.stringify({ generatedAt: new Date().toISOString(), command: 'pnpm formats:prove-templates', templates, results }, null, 2) + '\n'
    );
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`${results.length - failed.length}/${results.length} passed; sheets in ${outDir}`);
  if (failed.length) process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
