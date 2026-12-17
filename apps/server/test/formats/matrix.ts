/**
 * The format matrix (#287): every built-in template on its engine at every
 * standard aspect ratio, with an overflow check on the rendered pixels and a
 * contact sheet per format. Used by test/formats.test.ts (small, proportional
 * sizes) and by `pnpm formats:prove` (scripts/formats/prove.ts: real sizes,
 * writes docs/proofs/formats/).
 */
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { EnginePlugin } from '@renderweld/core';
import { htmlEngine } from '@renderweld/engine-html';
import { hyperframesEngine } from '@renderweld/engine-hyperframes';
import { motionCanvasEngine } from '@renderweld/engine-motion-canvas';
import { remotionEngine } from '@renderweld/engine-remotion';
import { resolveTools } from '@renderweld/media-pipeline';
import { builtinTheme, dataTable, dataTableFromCsv, frameLayout, type OutputSettings, type RenderScene, type ThemeTokens } from '@renderweld/project-schema';
import { EXAMPLE_CSV, writeExampleImages } from '../../../../packages/media-pipeline/test/media-fixtures';

/** The example CSV file as a `data` table: the pie chart and table samples show it unchanged (#437). */
export const CSV_DATA = dataTable.parse(dataTableFromCsv(readFileSync(EXAMPLE_CSV, 'utf8')));

const run = promisify(execFile);

export interface Format {
  id: string;
  label: string;
  width: number;
  height: number;
}

/** The formats every built-in template must render (#287). */
export const FORMATS: Format[] = [
  { id: '16x9', label: '16:9 (1920x1080)', width: 1920, height: 1080 },
  { id: '1x1', label: '1:1 (1080x1080)', width: 1080, height: 1080 },
  { id: '4x5', label: '4:5 (1080x1350)', width: 1080, height: 1350 },
  { id: '9x16', label: '9:16 (1080x1920)', width: 1080, height: 1920 },
];
export const FORMAT_4K: Format = { id: '4k', label: '4K UHD 16:9 (3840x2160)', width: 3840, height: 2160 };

/** Scale a format down proportionally (even dimensions, as H.264 yuv420p needs). */
export function scaled(f: Format, divisor: number): Format {
  const even = (n: number) => Math.max(16, Math.round(n / divisor / 2) * 2);
  return { ...f, width: even(f.width), height: even(f.height) };
}

export interface Sample {
  template: string;
  engine: string;
  seconds: number;
  /** When everything is on screen (fraction of the scene): the frame the overflow check reads. */
  settled: number;
  props: Record<string, unknown>;
}

/** Each template with its longest realistic text (near the schema maximums), so overflow shows up. */
export const SAMPLES: Sample[] = [
  {
    template: 'kinetic-title',
    engine: 'remotion',
    seconds: 3,
    settled: 0.75,
    props: { headline: 'Render every format from one project, no overflow', subline: 'Wide, square, portrait and tall from the same manifest' },
  },
  {
    template: 'animated-explainer',
    engine: 'motion-canvas',
    seconds: 4,
    settled: 0.95,
    props: {
      title: 'One manifest, every screen',
      points: [
        'Text scales from the shorter side of the frame',
        'Everything stays inside the title-safe area',
        'Wide frames put the title next to the points',
        'Tall frames keep clear of the app buttons',
      ],
    },
  },
  {
    template: 'html-title',
    engine: 'html',
    seconds: 3,
    settled: 0.8,
    props: {
      kicker: 'Any format',
      headline: 'Headlines shrink to fit their box instead of running off the edge of the frame',
      subline: 'The same scene at 16:9, 1:1, 4:5, 9:16 and 4K, laid out for each one',
    },
  },
  {
    template: 'hyperframes-title',
    engine: 'hyperframes',
    seconds: 3,
    settled: 0.8,
    props: {
      headline: 'Headlines shrink to fit their box instead of running off the edge of the frame',
      subline: 'The same scene at 16:9, 1:1, 4:5, 9:16 and 4K, laid out for each one',
    },
  },
  // The motion component library (#382): realistic long text for each.
  {
    template: 'lower-third',
    engine: 'html',
    seconds: 3,
    settled: 0.75,
    props: { name: 'Dr. Amara Okafor-Lindqvist', title: 'Head of climate research, North Sea Institute for Ocean Studies' },
  },
  {
    template: 'numbered-steps',
    engine: 'html',
    seconds: 5,
    settled: 0.84,
    props: {
      title: 'Publish a release in five steps',
      steps: [
        { title: 'Freeze the branch', body: 'Merge only fixes from here on' },
        { title: 'Write the changelog', body: 'One line per change, newest first' },
        { title: 'Tag the commit', body: 'Use the version number from the changelog' },
        { title: 'Run the release job', body: 'It builds, signs and uploads the image' },
        { title: 'Announce it', body: 'Post the notes where your users read them' },
      ],
    },
  },
  {
    template: 'big-number',
    engine: 'html',
    seconds: 3,
    settled: 0.8,
    props: { value: 1234567.5, decimals: 1, prefix: '€', locale: 'de-DE', label: 'Raised for the community garden since the spring of 2024', context: '+38% vs the year before' },
  },
  {
    template: 'quote-card',
    engine: 'html',
    seconds: 5,
    settled: 0.8,
    props: {
      quote: 'Perfection is achieved, not when there is nothing more to add, but when there is nothing left to take away.',
      author: 'Antoine de Saint-Exupéry',
      source: 'Wind, Sand and Stars, 1939',
    },
  },
  {
    template: 'bar-chart',
    engine: 'html',
    seconds: 4,
    settled: 0.85,
    props: {
      title: 'Share of trips by bike, by neighbourhood',
      data: { columns: ['Area', 'Share'], rows: [['Harbour and old town', 31.5], ['University quarter', 27], ['Riverside', 18.25], ['North hills', 6], ['Airport business park', 2.5]] },
      format: { decimals: 1, suffix: '%', locale: 'de-DE' },
      highlight: 'Riverside',
      source: 'Example data',
    },
  },
  {
    template: 'line-chart',
    engine: 'html',
    seconds: 4,
    settled: 0.85,
    props: {
      title: 'Monthly revenue, this year and last',
      data: { columns: ['Month', 'This year', 'Last year'], rows: [['January', 41000, 35500], ['February', 43800, 36200], ['March', 52300, null], ['April', 50900, 42800], ['May', 61200, 45000], ['June', 66400, 47100]] },
      format: { prefix: '$' },
      source: 'Example data',
    },
  },
  {
    template: 'stat-grid',
    engine: 'html',
    seconds: 4,
    settled: 0.85,
    props: {
      title: 'The first year in numbers',
      data: { columns: ['Stat', 'Value', 'Change'], rows: [['Orders shipped', 1824000, '+12% vs last year'], ['Customers', 6310, null], ['Average basket', '€27.40', '+€2.10'], ['Countries shipped to', 14, '+3'], ['Return rate', '1.8%', '-0.4 points']] },
      format: { decimals: 0 },
      context: 'Change',
      source: 'Example data',
    },
  },
  {
    template: 'checklist',
    engine: 'html',
    seconds: 4,
    settled: 0.85,
    props: {
      title: 'Before the workshop opens on Saturday',
      items: [
        { text: 'Sharpen the chisels and plane irons' },
        { text: 'Sweep the floor and empty the dust extractor' },
        { text: 'Print the cutting lists for each bench' },
        { text: 'Order more walnut from the timber yard', done: false },
        { text: 'Put out first-aid kits and ear protection' },
      ],
    },
  },
  {
    template: 'timeline',
    engine: 'html',
    seconds: 5,
    settled: 0.85,
    props: {
      title: 'Restoring the old mill, step by step',
      steps: [
        { label: 'Spring 2023', title: 'Survey of the roof and walls' },
        { label: 'Autumn 2023', title: 'New oak beams in the loft' },
        { label: 'Summer 2024', title: 'Waterwheel rebuilt by hand' },
        { label: 'Winter 2024', title: 'Flour milled again for the village' },
        { label: 'Spring 2025', title: 'Open days for schools and visitors' },
      ],
      current: 4,
    },
  },
  {
    template: 'section-divider',
    engine: 'html',
    seconds: 3,
    settled: 0.75,
    props: { number: '04', kicker: 'Part four of the course', title: 'Finishing, oiling and caring for hand-cut joints' },
  },
  {
    template: 'countdown',
    engine: 'html',
    seconds: 5,
    settled: 0.85,
    props: { from: 3, caption: 'The open workshop on joinery starts in', label: 'Doors open' },
  },
  {
    template: 'before-after',
    engine: 'html',
    seconds: 4,
    settled: 0.85,
    props: {
      title: 'The tool wall, before and after the weekend',
      before: { label: 'Friday', text: 'Saws and chisels in three crates under the bench' },
      after: { label: 'Sunday', text: 'Every tool on its own hook, in reach of the bench' },
    },
  },
  {
    template: 'cta-end-card',
    engine: 'html',
    seconds: 3,
    settled: 0.8,
    props: { headline: 'Book a seat at the next joinery workshop', action: 'example.org/workshops/joinery' },
  },
  {
    template: 'icon-row',
    engine: 'html',
    seconds: 4,
    settled: 0.85,
    props: {
      title: 'What every workshop seat includes',
      items: [
        { icon: 'hammer', label: 'Your own bench and tools' },
        { icon: 'ruler', label: 'Timber cut to size' },
        { icon: 'coffee', label: 'Lunch and coffee' },
        { icon: 'package', label: 'Your piece to take home' },
      ],
    },
  },
  // Templates that place pictures name the example images (EXAMPLE_IMAGES: `screenshot`, `logo`).
  {
    template: 'feature-card',
    engine: 'html',
    seconds: 4,
    settled: 0.85,
    props: {
      kicker: 'Workshop bookings',
      title: 'Reserve a bench and the tools that go with it',
      points: ['See which benches are free for the whole afternoon', 'Add the router table or the bandsaw in the same booking', 'A reminder goes out the evening before you come in'],
      image: { asset: 'screenshot' },
    },
  },
  {
    template: 'callout',
    engine: 'html',
    seconds: 4,
    settled: 0.9,
    props: {
      title: 'Where to change how exports are saved',
      screenshot: { asset: 'screenshot' },
      callouts: [
        { x: 9, y: 30, label: 'Open Settings from the sidebar on the left' },
        { x: 58, y: 22, label: 'Choose the Export tab at the top' },
        { x: 82, y: 80, label: 'Save to apply it to every new export' },
      ],
    },
  },
  {
    template: 'logo-reveal',
    engine: 'html',
    seconds: 3,
    settled: 0.8,
    props: { mark: { asset: 'logo', size: 36 }, tagline: 'Hand-cut joinery, made to be repaired for decades' },
  },
  // A full-frame picture would read as ink everywhere: `backdrop` is a landscape drawn in tones of the theme background (see renderSample).
  {
    template: 'title-over-media',
    engine: 'html',
    seconds: 3,
    settled: 0.8,
    props: { headline: 'A weekend course in hand-cut joinery, from the first mark to the last shaving', subline: 'Two days at the bench with chisels, saws and a marking gauge, and a joint of your own to take home', media: { asset: 'backdrop' } },
  },
  {
    template: 'ticker',
    engine: 'html',
    seconds: 4,
    settled: 0.6,
    props: { label: 'This weekend', items: ['Doors open at half past nine on Saturday morning', 'Joinery basics in the main hall', 'Lunch in the yard', 'Open benches all afternoon'], speed: 240 },
  },
  {
    template: 'outro',
    engine: 'html',
    seconds: 3,
    settled: 0.85,
    props: { name: 'The weekend joinery workshop', handle: '@weekend.joinery.example', link: 'example.org/workshops/joinery/weekend', mark: { asset: 'logo', size: 18 } },
  },
  {
    template: 'pie-chart',
    engine: 'html',
    seconds: 4,
    settled: 0.85,
    props: { title: 'Orders by area, last quarter', data: CSV_DATA, highlight: 'Riverside', source: 'Example data' },
  },
  {
    template: 'table',
    engine: 'html',
    seconds: 4,
    settled: 0.85,
    props: { title: 'Orders and revenue by area, last quarter', data: CSV_DATA, formats: { Revenue: { decimals: 0, prefix: '$' } }, highlight: 'Riverside', source: 'Example data' },
  },
  {
    template: 'compare',
    engine: 'html',
    seconds: 5,
    settled: 0.85,
    props: {
      title: 'Two ways to start a vegetable bed',
      left: 'Dig it over',
      right: 'Lay cardboard and compost',
      rows: [
        { left: 'Plant the same weekend', right: 'Wait a few weeks before planting' },
        { left: 'Weeds come back from turned soil', right: 'Weeds are smothered under the layers' },
        { left: 'Hard work on clay soil', right: 'No digging at all' },
        { left: 'Needs only a spade', right: 'Needs a load of compost' },
      ],
      emphasis: 'none',
    },
  },
  {
    template: 'device-frame',
    engine: 'html',
    seconds: 4,
    settled: 0.85,
    props: { device: 'phone', screen: { asset: 'backdrop', motion: 'zoom-in' }, title: 'A week of joinery classes, booked from your phone', caption: 'Pick a bench, a day and a teacher in under a minute' },
  },
  {
    template: 'chat',
    engine: 'html',
    seconds: 8,
    settled: 0.95,
    props: {
      messages: [
        { side: 'left', text: 'Are there still benches free on Saturday?' },
        { side: 'right', text: 'Two left in the morning class, none in the afternoon.' },
        { side: 'left', text: 'Morning works. Do I need my own chisels?' },
        { side: 'right', text: 'No, the workshop lends a set to everyone.' },
      ],
      names: { left: 'Jo', right: 'Workshop' },
    },
  },
  {
    template: 'poll',
    engine: 'html',
    seconds: 4,
    settled: 0.9,
    props: {
      question: 'Which joint would you like to learn first at the weekend workshop?',
      options: [
        { label: 'Dovetail', votes: 128 },
        { label: 'Mortise and tenon', votes: 97 },
        { label: 'Finger joint', votes: 41 },
        { label: 'Half lap', votes: 34 },
      ],
      note: 'Example data: 300 votes',
    },
  },
];

/** The `backdrop` image: hills and a low sun in tones within 40 of the theme background, so the overflow check does not read it as ink. */
function writeBackdrop(dir: string, background: string): { id: string; file: string; mediaType: 'image' } {
  const [r, g, b] = hexRgb(background);
  const sign = 0.2126 * r + 0.7152 * g + 0.0722 * b < 128 ? 1 : -1;
  const tone = (d: number) => '#' + [r, g, b].map((c) => Math.max(0, Math.min(255, c + sign * d)).toString(16).padStart(2, '0')).join('');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000"><rect width="1600" height="1000" fill="${tone(36)}"/>` +
    `<circle cx="1180" cy="330" r="70" fill="${tone(40)}"/><path d="M0 560 C260 470 520 500 760 540 S1260 470 1600 520 V1000 H0z" fill="${tone(26)}"/>` +
    `<path d="M0 650 C300 590 640 640 900 610 S1380 560 1600 620 V1000 H0z" fill="${tone(16)}"/><path d="M0 780 C420 740 820 800 1180 770 S1500 760 1600 780 V1000 H0z" fill="${tone(6)}"/></svg>`;
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `backdrop-${background.slice(1)}.svg`);
  writeFileSync(file, svg);
  return { id: 'backdrop', file, mediaType: 'image' };
}

export const THEME: ThemeTokens = builtinTheme('midnight')!.tokens;

export function engines(): Record<string, EnginePlugin> {
  return { remotion: remotionEngine(), 'motion-canvas': motionCanvasEngine(), html: htmlEngine(), hyperframes: hyperframesEngine() };
}

export interface Rendered {
  file: string;
  frames: number;
  output: OutputSettings;
}

/** Render one sample at a size with the engine plugin, the way the render pipeline calls it. */
export async function renderSample(engine: EnginePlugin, sample: Sample, f: Format, dir: string, cacheDir: string, fps: 24 | 30 = 30, theme: ThemeTokens = THEME): Promise<Rendered> {
  const output: OutputSettings = { width: f.width, height: f.height, fps, format: 'mp4' };
  const frames = Math.round(sample.seconds * fps);
  const scene: RenderScene = { id: `${sample.template}-${f.id}`, engine: sample.engine, template: sample.template, durationFrames: frames, props: sample.props, assets: [] };
  const workDir = join(dir, 'work', scene.id);
  mkdirSync(workDir, { recursive: true });
  const out = join(dir, `${scene.id}-${f.width}x${f.height}.mp4`);
  const tools = resolveTools();
  await engine.render(scene, {
    output,
    theme,
    out,
    workDir,
    cacheDir,
    tools,
    assets: new Map([...writeExampleImages(join(dir, 'example-images')), ['backdrop', writeBackdrop(join(dir, 'example-images'), theme.colors.background)]]),
    signal: new AbortController().signal,
    progress: () => undefined,
    log: () => undefined,
  });
  rmSync(workDir, { recursive: true, force: true });
  return { file: out, frames, output };
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** One decoded frame as RGB bytes. */
export async function frameRgb(file: string, frame: number, width: number, height: number): Promise<Buffer> {
  const { stdout } = await run(
    'ffmpeg',
    ['-hide_banner', '-v', 'error', '-i', file, '-vf', `select=eq(n\\,${frame})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
    { encoding: 'buffer', maxBuffer: width * height * 3 + 1024 }
  );
  return stdout as unknown as Buffer;
}

/**
 * Bounding box of everything that is not background: pixels whose colour is
 * more than `threshold` away from the theme background in any channel. Null
 * when the frame is empty.
 */
export function inkBox(rgb: Buffer, width: number, height: number, background: string, threshold = 48): Box | null {
  const [r, g, b] = hexRgb(background);
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      if (Math.abs(rgb[i]! - r) > threshold || Math.abs(rgb[i + 1]! - g) > threshold || Math.abs(rgb[i + 2]! - b) > threshold) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

export interface OverflowReport {
  ok: boolean;
  frame: number;
  ink: Box | null;
  /** The content safe area, grown by the tolerance. */
  allowed: Box;
  problems: string[];
}

/**
 * The overflow check on a rendered clip: at the settled frame, everything that
 * is not background must lie inside the content safe area (title safe, plus
 * the ui zone on tall frames), with a tolerance of 1.5 % of the shorter side
 * for antialiasing and compression; the text must also be readable (its box
 * at least a quarter of the safe area's width).
 */
export async function checkOverflow(r: Rendered, sample: Sample): Promise<OverflowReport> {
  const { width, height } = r.output;
  const frame = Math.min(r.frames - 1, Math.round(r.frames * sample.settled));
  const rgb = await frameRgb(r.file, frame, width, height);
  const l = frameLayout(width, height);
  const tol = Math.max(2, Math.ceil(l.unit * 1.5));
  const allowed: Box = { x0: l.box.x - tol, y0: l.box.y - tol, x1: l.box.x + l.box.width + tol, y1: l.box.y + l.box.height + tol };
  const ink = inkBox(rgb, width, height, (sample.props.background as string | undefined) ?? THEME.colors.background);
  const problems: string[] = [];
  if (!ink) problems.push('the settled frame is empty');
  else {
    if (ink.x0 < allowed.x0) problems.push(`text starts ${allowed.x0 - ink.x0}px left of the safe area`);
    if (ink.y0 < allowed.y0) problems.push(`text starts ${allowed.y0 - ink.y0}px above the safe area`);
    if (ink.x1 > allowed.x1) problems.push(`text ends ${ink.x1 - allowed.x1}px right of the safe area`);
    if (ink.y1 > allowed.y1) problems.push(`text ends ${ink.y1 - allowed.y1}px below the safe area`);
    if (ink.x0 <= 0 || ink.y0 <= 0 || ink.x1 >= width - 1 || ink.y1 >= height - 1) problems.push('text touches the frame edge (clipped)');
    if (ink.x1 - ink.x0 < l.box.width * 0.25) problems.push(`text block is only ${ink.x1 - ink.x0}px wide (box ${l.box.width}px): shrunk too far`);
  }
  return { ok: problems.length === 0, frame, ink, allowed, problems };
}

/**
 * One contact-sheet row: four frames of a clip (entry, middle, settled, end),
 * each with the content safe area drawn as a thin outline.
 */
export async function contactRow(r: Rendered, sample: Sample, thumbWidth: number, out: string): Promise<void> {
  const { width, height } = r.output;
  const thumbHeight = Math.round((thumbWidth * height) / width / 2) * 2;
  const k = thumbWidth / width;
  const l = frameLayout(width, height);
  const picks = [0.1, 0.4, sample.settled, 0.99].map((t) => Math.min(r.frames - 1, Math.round(r.frames * t)));
  const select = picks.map((n) => `eq(n\\,${n})`).join('+');
  const guide = `drawbox=x=${Math.round(l.box.x * k)}:y=${Math.round(l.box.y * k)}:w=${Math.round(l.box.width * k)}:h=${Math.round(l.box.height * k)}:color=0x9aa0a6@0.55:t=1`;
  await run('ffmpeg', [
    '-hide_banner', '-v', 'error', '-y', '-i', r.file,
    '-vf', `select='${select}',scale=${thumbWidth}:${thumbHeight}:flags=lanczos,${guide},tile=4x1:padding=12:margin=12:color=0x17171c`,
    '-fps_mode', 'passthrough', '-frames:v', '1', '-update', '1', out,
  ]);
}

/** Stack contact-sheet rows into one PNG. */
export async function stackRows(rows: string[], out: string): Promise<void> {
  const inputs = rows.flatMap((r) => ['-i', r]);
  await run('ffmpeg', ['-hide_banner', '-v', 'error', '-y', ...inputs, '-filter_complex', `vstack=inputs=${rows.length}`, '-frames:v', '1', '-update', '1', out]);
}
