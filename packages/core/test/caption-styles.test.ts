import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { burnSubtitles, hasLibass, resolveTools, run } from '@renderweld/media-pipeline';
import { BUILTIN_THEMES, formatSrt, migrate, parseProject, type CaptionCue, type OutputSettings } from '@renderweld/project-schema';
import {
  PluginRegistry,
  RenderWeldService,
  captionArea,
  captionFont,
  captionRenderStyle,
  captionSafeArea,
  createMemoryRepositories,
  displayLines,
  entryTags,
  estimateLine,
  measureCaptionLines,
  roundedRect,
  toAss,
  usesCaptionLayout,
  type CaptionMetrics,
  type CaptionRenderStyle,
} from '../src/index';
import { fakeEngine, tempDir } from './helpers';

/**
 * Caption styles (#397): rounded boxes ("chips"), a box behind the spoken or
 * emphasised word, entry animations, cue grouping and a caption region. The
 * ASS per style, then pixels of frames burned by the real libass pass, then
 * the manifest and merge-patch behaviour through the service.
 */

const { dir, cleanup } = tempDir('renderweld-caption-styles-');
afterAll(cleanup);
const tools = resolveTools();
const theme = BUILTIN_THEMES[0]!.tokens;
const sampleV01 = JSON.parse(readFileSync(new URL('../../../examples/sample-reel.json', import.meta.url), 'utf8'));
const sample = (() => {
  const r = migrate(sampleV01);
  if (!r.ok) throw new Error('sample must migrate');
  return r.manifest as any;
})();

/** A parsed project at this size with this caption style. */
function project(width: number, height: number, style: Record<string, unknown>) {
  const r = parseProject({ ...sample, output: { ...sample.output, width, height }, captions: { mode: 'burned', style } });
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.project;
}
const styleFor = (width: number, height: number, style: Record<string, unknown>) => {
  const p = project(width, height, style);
  return captionRenderStyle(p, theme, p.output, height > width ? 32 : 42);
};
const out = (width: number, height: number) => ({ width, height }) as OutputSettings;
const dialogues = (ass: string) => ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
const styleLine = (ass: string, name: string) => ass.split('\n').find((l) => l.startsWith(`Style: ${name},`));

const timed = (text: string, start: number, step: number): CaptionCue => ({
  start,
  end: start + step * text.split(' ').length,
  text,
  words: text.split(' ').map((t, i) => ({ text: t, start: start + i * step, end: start + (i + 1) * step - 0.02 })),
});

describe('ASS per caption style', () => {
  const cue: CaptionCue = { start: 0.5, end: 2, text: 'Plan your week', emphasis: [2] };

  it('the default style keeps libass layout: one event per cue, an opaque box, no position tags', () => {
    const st = styleFor(1080, 1920, {});
    expect(usesCaptionLayout(st)).toBe(false);
    const ass = toAss([{ start: 0.5, end: 2, text: 'Plan your week' }], out(1080, 1920), st, 'word');
    expect(styleLine(ass, 'Caption')).toMatch(/,3,\d+,0,2,86,86,384,1$/); // BorderStyle 3, alignment 2, safe-area margins
    expect(dialogues(ass)).toEqual(['Dialogue: 0,0:00:00.50,0:00:02.00,Caption,,0,0,0,,Plan your week']);
  });

  it('rounded boxes: a vector drawing per line behind the text, sized from the metrics, radius clamped to a pill', () => {
    const st = styleFor(1080, 1920, { boxRadius: 2, boxPadding: { x: 0.5, y: 0.25 }, background: '#0b5cff', backgroundOpacity: 0.6 });
    expect(usesCaptionLayout(st)).toBe(true);
    expect(st).toMatchObject({ padX: Math.round(st.fontPx * 0.5), padY: Math.round(st.fontPx * 0.25), radiusPx: st.fontPx * 2 });
    const metrics: CaptionMetrics = () => ({ x0: -100, x1: 100, y0: -30, y1: 30, words: [[-100, -40], [-30, 30], [40, 100]] });
    const ass = toAss([cue], out(1080, 1920), st, 'word', 'en', metrics);
    expect(styleLine(ass, 'Box')).toContain(',&H66FF5C0B,'); // the background at 60 % opacity (alpha 0x66)
    const [box, text] = dialogues(ass);
    const w = 200 + 2 * st.padX;
    const h = 60 + 2 * st.padY;
    // A pill: the radius is half the box height.
    expect(box).toContain(`\\p1}${roundedRect(w, h, h / 2)}{\\p0}`);
    expect(roundedRect(w, h, h / 2)).toMatch(/^m \d+ 0 l \d+ 0 b /);
    expect(text).toMatch(/^Dialogue: 2,.*Caption,,0,0,0,,\{\\pos\(540,\d+\)\\q2\}Plan your /);
    // The block sits on the bottom of the safe area: box centre = bottom - h / 2.
    const y = Number(/\\pos\(540,(\d+)\)/.exec(box!)![1]);
    expect(y).toBe(Math.round(1920 - captionSafeArea(1080, 1920).bottom - h / 2));
  });

  it('highlight box: one box event per spoken word with its time span, one for the whole cue behind an emphasised word', () => {
    const st = styleFor(1920, 1080, { background: 'none', highlightStyle: 'box', highlightColor: '#ffd400', highlightTextColor: '#111111' });
    const c = { ...timed('one two three', 1, 0.5), emphasis: [1] };
    const ass = toAss([c], out(1920, 1080), st, 'word', 'en');
    const boxes = dialogues(ass).filter((l) => l.includes(',HBox,'));
    expect(boxes.map((l) => l.split(',').slice(1, 3).join('-'))).toEqual(['0:00:01.00-0:00:02.50', '0:00:01.00-0:00:01.50', '0:00:01.50-0:00:02.00', '0:00:02.00-0:00:02.50']);
    expect(styleLine(ass, 'HBox')).toContain(',&H0000D4FF,');
    // The text on a box is highlightTextColor: inline for the emphasised word, an overlay layer for the spoken one.
    expect(dialogues(ass).find((l) => l.includes(',Caption,'))).toContain('{\\1c&H111111&}two{\\1c&HFFFFFF&}');
    expect(styleLine(ass, 'Word')).toContain(',&H00111111,');
    // Without word timings or highlight "none": only the emphasis box.
    expect(dialogues(toAss([c], out(1920, 1080), st, 'none', 'en')).filter((l) => l.includes(',HBox,'))).toHaveLength(1);
  });

  it('entry animations, the same on every event of a cue: fade, pop, slide-up', () => {
    const chip = { boxRadius: 0.4, background: '#000000' };
    const tags = (entry: string, extra: Record<string, unknown> = chip) => dialogues(toAss([cue], out(1080, 1920), styleFor(1080, 1920, { ...extra, entry }), 'none', 'en'));
    expect(tags('fade').every((l) => l.includes('\\fad(120,0)'))).toBe(true);
    expect(tags('pop').every((l) => l.includes('\\fscx70\\fscy70\\t(0,120,\\fscx100\\fscy100)'))).toBe(true);
    expect(tags('slide-up').every((l) => /\\move\(540,\d+,540,\d+,0,120\)\\fad\(120,0\)/.test(l))).toBe(true);
    expect(tags('none').some((l) => /\\fad|\\move|\\t\(/.test(l))).toBe(false);
    // libass layout (square box) gets an anchor point for the animation, so the cue grows from its anchor.
    expect(tags('pop', {})).toEqual([expect.stringMatching(/^Dialogue: 0,.*,,\{\\pos\(540,1536\)\\fscx70\\fscy70\\t\(0,120,\\fscx100\\fscy100\)\}Plan your week$/), expect.stringContaining(',Word,')]);
    expect(dialogues(toAss([cue], out(1080, 1920), styleFor(1080, 1920, { entry: 'fade', entryMs: 400 }), 'none'))[0]).toContain('\\fad(400,0)');
    // A popping event away from the centre moves with the scale, so boxes and text stay aligned.
    expect(entryTags('pop', 100, { x: 200, y: 50 }, { x: 100, y: 50 }, 0)).toBe('\\move(170,50,200,50,0,100)\\fscx70\\fscy70\\t(0,100,\\fscx100\\fscy100)');
  });

  it('later words start their highlight after the entry, so the overlay matches the animated text', () => {
    const st = styleFor(1080, 1920, { entry: 'pop', entryMs: 300 });
    const words = dialogues(toAss([timed('a b c', 1, 0.2)], out(1080, 1920), st, 'word')).filter((l) => l.includes(',Word,'));
    // Words at 1.0, 1.2 and 1.4 s; the entry ends at 1.3 s.
    expect(words.map((l) => l.split(',').slice(1, 3).join('-'))).toEqual(['0:00:01.00-0:00:01.30', '0:00:01.30-0:00:01.40', '0:00:01.40-0:00:01.60']);
    expect(words[0]).toContain('\\fscx70');
    expect(words[1]).not.toContain('\\fscx70');
  });

  it('textTransform uppercase changes the burned text only; key words in the colour style use an overlay', () => {
    const st = styleFor(1080, 1920, { textTransform: 'uppercase' });
    const ass = toAss([cue], out(1080, 1920), st, 'none', 'en');
    expect(dialogues(ass)[0]).toMatch(/,,PLAN YOUR WEEK$/);
    expect(dialogues(ass)[1]).toMatch(/,Word,.*\{\\1a&HFF&\}PLAN YOUR \{\\1a&H00&\}WEEK\{\\1a&HFF&\}$/);
    expect(formatSrt([cue])).toContain('Plan your week');
    expect(displayLines({ start: 0, end: 1, text: 'istanbul' }, { ...st, maxLineChars: 32 }, 'tr')).toEqual(['İSTANBUL']);
  });

  it('box padding with different x and y in libass layout; a region becomes the margins', () => {
    const st = styleFor(1920, 1080, { boxPadding: { x: 0.5, y: 0.1 }, region: { x: 0.1, y: 0.2, width: 0.5, height: 0.5 } });
    const ass = toAss([{ start: 0, end: 1, text: 'Hi' }], out(1920, 1080), st, 'none');
    expect(dialogues(ass)[0]).toContain(`{\\xbord${st.padX}\\ybord${st.padY}}Hi`);
    // Bottom of the region: margins left 192, right 1920 - 1152 = 768, bottom 1080 - 756 = 324.
    expect(styleLine(ass, 'Caption')).toMatch(/,2,192,768,324,1$/);
  });
});

describe('caption area: the region cut to the safe area', () => {
  const sa = captionSafeArea(1080, 1920); // 86 / 230 / 86 / 384
  it('keeps a region inside the safe area, in output pixels', () => {
    expect(captionArea(out(1080, 1920), sa, { x: 0.1, y: 0.5, width: 0.5, height: 0.2 })).toEqual({ area: { left: 108, top: 960, right: 648, bottom: 1344 }, clamped: false });
  });
  it('cuts a region that reaches into the platform UI zone', () => {
    expect(captionArea(out(1080, 1920), sa, { x: 0, y: 0.7, width: 1, height: 0.3 })).toEqual({ area: { left: 86, top: 1344, right: 994, bottom: 1536 }, clamped: true });
  });
  it('falls back to the safe area for a region outside it', () => {
    expect(captionArea(out(1080, 1920), sa, { x: 0, y: 0.9, width: 1, height: 0.1 })).toEqual({ area: { left: 86, top: 230, right: 994, bottom: 1536 }, clamped: true });
  });
  it('helpers: estimate and rounded rectangle', () => {
    expect(estimateLine('ab cd', 100).words).toHaveLength(2);
    expect(roundedRect(100, 40, 0)).toBe('m 0 0 l 100 0 100 40 0 40');
    expect(roundedRect(100, 40, 50)).toContain('b 0 9 9 0 20 0');
  });
});

// ---- pixels of burned frames -----------------------------------------------------------------

const BG = [64, 64, 64];
const BLUE = '#0b5cff';
const YELLOW = '#ffd400';

/** One frame as RGB bytes. */
async function frame(file: string, n: number, w: number, h: number): Promise<Buffer> {
  const raw = `${file}.${n}.rgb`;
  await run(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-i', file, '-vf', `select=eq(n\\,${n})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', raw], 'test-frame');
  const b = readFileSync(raw);
  expect(b.length).toBe(w * h * 3);
  return b;
}
const px = (f: Buffer, w: number, x: number, y: number) => [f[(y * w + x) * 3]!, f[(y * w + x) * 3 + 1]!, f[(y * w + x) * 3 + 2]!];
const near = (a: number[], b: number[], tol = 40) => a.every((v, i) => Math.abs(v - b[i]!) <= tol);
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** Bounding box of the pixels close to a colour (or matching a test). */
function bbox(f: Buffer, w: number, h: number, colour: number[] | ((p: number[]) => boolean), tol = 40) {
  const hit = typeof colour === 'function' ? colour : (p: number[]) => near(p, colour, tol);
  let x0 = Infinity;
  let x1 = -1;
  let y0 = Infinity;
  let y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!hit(px(f, w, x, y))) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  return x1 < 0 ? null : { x0, x1, y0, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

let fontFiles: string[] = [];
let fontName = 'Inter';
const bases = new Map<string, string>();
/** Burn cues with a style over a grey 2 s clip: the measuring pass and the burn pass, as captionPass runs them. */
async function burn(name: string, width: number, height: number, style: Record<string, unknown>, cues: CaptionCue[], highlight: 'none' | 'word' = 'word') {
  const key = `${width}x${height}`;
  if (!bases.has(key)) {
    const base = join(dir, `base-${key}.mp4`);
    await run(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x404040:s=${key}:r=30:d=2`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', base], 'test-base');
    bases.set(key, base);
  }
  const work = join(dir, name);
  mkdirSync(join(work, 'fonts'), { recursive: true });
  fontFiles.forEach((f, n) => copyFileSync(f, join(work, 'fonts', `f${n}${extname(f)}`)));
  const st: CaptionRenderStyle = { ...styleFor(width, height, style), fontName };
  let metrics: CaptionMetrics | undefined;
  if (usesCaptionLayout(st)) {
    const m = await measureCaptionLines(
      cues.flatMap((c) => displayLines(c, st)),
      { ffmpeg: tools.ffmpeg, fontName: st.fontName, fontPx: st.fontPx, bold: st.bold, dir: work, fontsDir: 'fonts', words: st.highlightStyle === 'box' }
    );
    metrics = (l) => m.get(l)!;
  }
  const ass = toAss(cues, out(width, height), st, highlight, 'en', metrics);
  writeFileSync(join(work, 'captions.ass'), ass);
  const file = join(work, 'final.mp4');
  await burnSubtitles({ ffmpeg: tools.ffmpeg, input: bases.get(key)!, assFile: join(work, 'captions.ass'), out: file, fontsDir: 'fonts' });
  return { file, st, metrics, at: (n: number) => frame(file, n, width, height) };
}

/** A blue chip, opaque, with round ends. */
const chip = { background: BLUE, backgroundOpacity: 1, boxRadius: 0.5, boxPadding: { x: 0.4, y: 0.25 } };

describe('burned caption styles (pixels)', () => {
  beforeAll(async () => {
    expect(hasLibass(tools.ffmpeg)).toBe(true);
    const f = await captionFont(theme.fontFamily);
    fontFiles = f.files;
    fontName = f.family;
  });
  const one: CaptionCue[] = [{ start: 0, end: 2, text: 'Rounded chip' }];

  it('a chip: the box is the background colour, its corners are rounded; a square box has filled corners', async () => {
    const w = 540;
    const h = 960;
    const round = await burn('chip', w, h, chip, one);
    const f = await round.at(30);
    const b = bbox(f, w, h, rgb(BLUE))!;
    expect(b, 'chip found').not.toBeNull();
    expect(Math.abs(b.cx - w / 2)).toBeLessThanOrEqual(2);
    // Inside the left padding, at mid height: the chip colour.
    expect(near(px(f, w, b.x0 + 3, Math.round(b.cy)), rgb(BLUE))).toBe(true);
    // The corner pixel is the clip's grey, the edge midpoint is the chip: rounded.
    expect(near(px(f, w, b.x0 + 1, b.y0 + 1), BG, 20), `corner ${px(f, w, b.x0 + 1, b.y0 + 1)}`).toBe(true);
    expect(near(px(f, w, b.x0 + 1, Math.round(b.cy)), rgb(BLUE))).toBe(true);
    // The box fits the measured text: padding of 0.4 em on each side of the text.
    expect(b.w).toBeGreaterThan(4 * round.st.fontPx);

    const square = await burn('square', w, h, { ...chip, boxRadius: 0 }, one);
    const g = await square.at(30);
    const s = bbox(g, w, h, rgb(BLUE))!;
    expect(near(px(g, w, s.x0 + 1, s.y0 + 1), rgb(BLUE)), `square corner ${px(g, w, s.x0 + 1, s.y0 + 1)}`).toBe(true);
  }, 60_000);

  it('background opacity: a half-transparent chip mixes its colour with the picture', async () => {
    const half = await burn('half', 540, 960, { ...chip, backgroundOpacity: 0.5 }, one);
    const f = await half.at(30);
    const st = half.st;
    // The chip's left padding at the line centre (bottom of the safe area minus half the box).
    const boxH = (half.metrics!('Rounded chip').y1 - half.metrics!('Rounded chip').y0) + 2 * st.padY;
    const y = Math.round(st.area.bottom - boxH / 2);
    const m = half.metrics!('Rounded chip');
    const x = Math.round(270 - (m.x1 - m.x0) / 2 - st.padX / 2);
    const mix = BG.map((v, i) => (v + rgb(BLUE)[i]!) / 2);
    expect(near(px(f, 540, x, y), mix, 25), `${px(f, 540, x, y)} vs ${mix}`).toBe(true);
  }, 60_000);

  it('the key-word box is behind the spoken word only during its time span; an emphasised word has one for the whole cue', async () => {
    const w = 960;
    const h = 540;
    const c = timed('alpha bravo charlie', 0.3, 0.4); // words 0.3-0.7, 0.7-1.1, 1.1-1.5
    const r = await burn('keyword', w, h, { background: 'none', highlightStyle: 'box', highlightColor: YELLOW, boxRadius: 0.3 }, [c]);
    const m = r.metrics!('alpha bravo charlie');
    const textLeft = w / 2 - (m.x0 + m.x1) / 2;
    const wordCentre = (k: number) => textLeft + (m.words[k]![0] + m.words[k]![1]) / 2;
    expect(bbox(await r.at(3), w, h, rgb(YELLOW))).toBeNull(); // 0.1 s: before the cue
    for (const [n, k] of [[15, 0], [27, 1], [39, 2]] as const) {
      const b = bbox(await r.at(n), w, h, rgb(YELLOW))!;
      expect(b, `frame ${n}`).not.toBeNull();
      expect(Math.abs(b.cx - wordCentre(k)), `frame ${n}: box at ${b.cx}, word ${k} at ${wordCentre(k)}`).toBeLessThanOrEqual(3);
      // Only that word: the box ends before the neighbouring words' centres.
      if (k > 0) expect(b.x0).toBeGreaterThan(wordCentre(k - 1));
      if (k < 2) expect(b.x1).toBeLessThan(wordCentre(k + 1));
    }
    expect(bbox(await r.at(50), w, h, rgb(YELLOW))).toBeNull(); // 1.67 s: after the cue

    const e = await burn('emphasis', w, h, { background: 'none', highlightStyle: 'box', highlightColor: YELLOW }, [{ start: 0, end: 2, text: 'alpha bravo charlie', emphasis: [1] }]);
    for (const n of [5, 45]) {
      const b = bbox(await e.at(n), w, h, rgb(YELLOW))!;
      expect(Math.abs(b.cx - wordCentre(1))).toBeLessThanOrEqual(3);
    }
  }, 90_000);

  it('entry animations: pop grows, slide-up rises, fade brightens between frame N and N + k; none is still', async () => {
    const cue: CaptionCue[] = [{ start: 0.5, end: 2, text: 'Rounded chip' }];
    // Bluish: also a chip that is still fading in (the clip is neutral grey, the text white).
    const bluish = (p: number[]) => p[2]! - p[0]! > 30;
    const at = async (entry: string, early: number) => {
      const r = await burn(`entry-${entry}`, 540, 960, { ...chip, entry, entryMs: 300 }, cue);
      return { early: bbox(await r.at(early), 540, 960, bluish), late: bbox(await r.at(30), 540, 960, bluish), r };
    };
    // Frame 16 is 33 ms into the 300 ms entry, frame 17 67 ms; frame 30 is after it.
    const pop = await at('pop', 16);
    expect(pop.early!.w).toBeLessThan(pop.late!.w * 0.85);
    expect(Math.abs(pop.early!.cy - pop.late!.cy)).toBeLessThanOrEqual(2); // it grows around its centre
    const slide = await at('slide-up', 17);
    expect(slide.early!.y0 - slide.late!.y0).toBeGreaterThan(5);
    // Moved, not scaled (only the half-transparent edges differ while it fades in).
    expect(Math.abs(slide.early!.w - slide.late!.w)).toBeLessThan(slide.late!.w * 0.05);
    const fade = await at('fade', 16);
    const f16 = await fade.r.at(16);
    const f30 = await fade.r.at(30);
    const probe = (f: Buffer) => px(f, 540, Math.round(fade.late!.x0 + 4), Math.round(fade.late!.cy));
    expect(probe(f16)[2]! - BG[2]!, `${probe(f16)} -> ${probe(f30)}`).toBeLessThan((probe(f30)[2]! - BG[2]!) * 0.5);
    const none = await at('none', 16);
    expect(none.early).toEqual(none.late);
  }, 120_000);

  it.each([
    ['9:16', 540, 960],
    ['16:9', 960, 540],
    ['1:1', 720, 720],
  ])('a region places the captions inside it at %s (top of the region, centred across it)', async (_name, w, h) => {
    const region = { x: 0.15, y: 0.3, width: 0.5, height: 0.3 };
    const r = await burn(`region-${w}x${h}`, w, h, { ...chip, region, position: 'top' }, one);
    expect(r.st.regionClamped).toBe(false);
    const b = bbox(await r.at(30), w, h, rgb(BLUE))!;
    expect(Math.abs(b.y0 - region.y * h)).toBeLessThanOrEqual(2);
    expect(Math.abs(b.cx - (region.x + region.width / 2) * w)).toBeLessThanOrEqual(2);
    // A square box in libass layout goes to the same place (centred in the region here).
    const sq = await burn(`region-sq-${w}x${h}`, w, h, { background: BLUE, backgroundOpacity: 1, region, position: 'center' }, one);
    const s = bbox(await sq.at(30), w, h, rgb(BLUE))!;
    expect(Math.abs(s.cx - (region.x + region.width / 2) * w)).toBeLessThanOrEqual(3);
    expect(Math.abs(s.cy - (region.y + region.height / 2) * h)).toBeLessThanOrEqual(4);
  }, 90_000);

  it('a region reaching into the platform UI zone of a 9:16 frame is clamped to the safe area', async () => {
    const r = await burn('region-clamp', 540, 960, { ...chip, region: { x: 0, y: 0.7, width: 1, height: 0.3 }, position: 'bottom' }, one);
    expect(r.st.regionClamped).toBe(true);
    const b = bbox(await r.at(30), 540, 960, rgb(BLUE))!;
    expect(Math.abs(b.y1 + 1 - (960 - captionSafeArea(540, 960).bottom))).toBeLessThanOrEqual(2);
  }, 60_000);
});

// ---- through the service: manifest, merge patch, theme tokens, a real render ---------------------

describe('caption styles through the service', () => {
  let svc: RenderWeldService;
  beforeAll(async () => {
    const registry = new PluginRegistry().registerEngine(fakeEngine('remotion')).registerEngine(fakeEngine('motion-canvas'));
    svc = await RenderWeldService.create(registry, { repositories: createMemoryRepositories(), dataDir: join(dir, 'data'), configSources: { env: { RENDERWELD_LICENCE_MODE: 'off' } } });
    await svc.createProject({ ...sample, projectId: 'styles', output: { ...sample.output, width: 540, height: 960 } });
  });

  it('update_captions style is a merge patch of captions.style: fields merge, null removes, region merges by field', async () => {
    let view = await svc.getCaptions({ projectId: 'styles' });
    view = await svc.updateCaptions('styles', { etag: view.etag, style: { boxRadius: 0.5, entry: 'pop', region: { x: 0.1, y: 0.6, width: 0.8, height: 0.2 } } });
    expect((await svc.getProject('styles')).manifest.captions.style).toEqual({ boxRadius: 0.5, entry: 'pop', region: { x: 0.1, y: 0.6, width: 0.8, height: 0.2 } });
    view = await svc.updateCaptions('styles', { etag: view.etag, style: { boxRadius: null, region: { y: 0.5 } } });
    expect((await svc.getProject('styles')).manifest.captions.style).toEqual({ entry: 'pop', region: { x: 0.1, y: 0.5, width: 0.8, height: 0.2 } });
    expect(view.style).toEqual({ entry: 'pop', region: { x: 0.1, y: 0.5, width: 0.8, height: 0.2 } });
    // The merged region must still lie inside the frame.
    await expect(svc.updateCaptions('styles', { etag: view.etag, style: { region: { x: 0.5 } } })).rejects.toMatchObject({ code: 'invalid_manifest', details: { issues: [expect.objectContaining({ path: 'captions.style.region.width' })] } });
    await expect(svc.updateCaptions('styles', { etag: view.etag, style: { entryMs: -1 } })).rejects.toMatchObject({ code: 'bad_request' });
    view = await svc.updateCaptions('styles', { etag: view.etag, style: { entry: null, region: null } });
    expect((await svc.getProject('styles')).manifest.captions.style).toBeUndefined();
  });

  it('update_project merges captions.style the same way (RFC 7396)', async () => {
    await svc.updateProject('styles', { captions: { style: { highlightStyle: 'box', region: { x: 0.1, y: 0.6, width: 0.8, height: 0.2 } } } });
    await svc.updateProject('styles', { captions: { style: { region: { height: 0.3 }, boxPadding: { x: 0.5 } } } });
    expect((await svc.getProject('styles')).manifest.captions.style).toEqual({ highlightStyle: 'box', boxPadding: { x: 0.5 }, region: { x: 0.1, y: 0.6, width: 0.8, height: 0.3 } });
    await expect(svc.updateProject('styles', { captions: { style: { region: { height: 0.5 } } } })).rejects.toMatchObject({ code: 'invalid_manifest' });
    await svc.updateProject('styles', { captions: { style: null } });
  });

  it('cue edits set key words; changing the text drops them', async () => {
    let view = await svc.getCaptions({ projectId: 'styles' });
    view = await svc.updateCaptions('styles', { etag: view.etag, cues: [{ start: 0, end: 1, text: 'Plan your week' }] });
    view = await svc.updateCaptions('styles', { etag: view.etag, edits: [{ index: 0, emphasis: [2] }] });
    expect(view.languages[0]!.cues[0]).toMatchObject({ emphasis: [2] });
    view = await svc.updateCaptions('styles', { etag: view.etag, edits: [{ index: 0, text: 'Plan it' }] });
    expect(view.languages[0]!.cues[0]!.emphasis).toBeUndefined();
    await expect(svc.updateCaptions('styles', { etag: view.etag, edits: [{ index: 0, emphasis: [5] }] })).rejects.toMatchObject({ code: 'invalid_manifest' });
    view = await svc.updateCaptions('styles', { etag: view.etag, cues: [] });
  });

  it('a theme made with create_theme groups the cues built from the voice (maxWordsPerCue, minCueSeconds)', async () => {
    await svc.createTheme({ id: 'karaoke', name: 'Karaoke', tokens: { ...theme, captionStyle: { ...theme.captionStyle, maxWordsPerCue: 2, minCueSeconds: 0.4 } } });
    const words = 'Plan your whole week in one minute'.split(' ').map((text, i) => ({ text, start: i * 0.25, end: i * 0.25 + 0.2 }));
    await svc.updateProject('styles', {
      theme: 'karaoke',
      assets: [...(await svc.getProject('styles')).manifest.assets, { id: 'voice', uri: 'project://voice.mp3', mediaType: 'audio', license: { name: 'user-provided', redistributable: false } }],
      audio: { voice: { asset: 'voice', startFrame: 0, words } },
    });
    const view = await svc.getCaptions({ projectId: 'styles' });
    expect(view).toMatchObject({ maxWordsPerCue: 2, minCueSeconds: 0.4 });
    expect(view.languages[0]!.cues.map((c) => c.text)).toEqual(['Plan your', 'whole week', 'in one', 'minute']);
    expect(view.languages[0]!.qa.issues.filter((i) => i.rule === 'minDuration')).toEqual([]);
    const report = await svc.validateProject('styles');
    expect(report.warnings.filter((w) => w.message.includes('[minDuration]'))).toEqual([]);
  });

  it('a render burns chips with a word box in the region, writes WebVTT cue settings and records the style', async () => {
    const assets = (await svc.getProject('styles')).manifest.assets.filter((a) => a.id !== 'voice');
    await svc.updateProject('styles', {
      theme: 'default',
      assets,
      audio: { voice: null },
      captions: { mode: 'both', language: 'en', cues: [timed('Plan your week', 0, 0.3)], style: { ...chip, highlightStyle: 'box', highlightColor: YELLOW, entry: 'pop', region: { x: 0.1, y: 0.4, width: 0.8, height: 0.3 }, position: 'center' } },
    });
    const done = await svc.jobs.waitFor((await svc.startRender('styles')).id, 120_000);
    expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
    const id = done.result!.renderId as string;
    const manifest = (await svc.getRenderManifest(id)) as any;
    expect(manifest.captions.style).toMatchObject({ highlightStyle: 'box', entry: 'pop', radiusPx: expect.any(Number), area: { left: 54, top: 384, right: 486, bottom: 672 }, regionClamped: false });
    expect(manifest.captions.burned).toBe(true);
    const ass = readFileSync((await svc.renderFile(id, 'captions.ass')).path, 'utf8');
    expect(ass).toContain('\\p1}m ');
    // The region's centre line (55 %), centre (50 %) and width (80 %): players place sidecar cues there too.
    expect(readFileSync((await svc.renderFile(id, 'captions.vtt')).path, 'utf8')).toMatch(/ --> \S+ line:55%,center position:50%,center size:80% align:center\nPlan/);
    const file = (await svc.renderFile(id)).path;
    // 0.4 s: the chip (blue) is centred in the region; the box of the spoken word ("your") sits on it.
    const f = await frame(file, 12, 540, 960);
    const b = bbox(f, 540, 960, rgb(BLUE))!;
    expect(Math.abs(b.cy - (384 + 672) / 2)).toBeLessThanOrEqual(4);
    const y = bbox(f, 540, 960, rgb(YELLOW))!;
    expect(y.y0).toBeGreaterThanOrEqual(b.y0);
    expect(y.y1).toBeLessThanOrEqual(b.y1);
  }, 180_000);
});
