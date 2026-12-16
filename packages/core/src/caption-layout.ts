import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { renderAssFrames } from '@renderweld/media-pipeline';
import type { CaptionEntry } from '@renderweld/project-schema';

/**
 * Caption layout for chips and highlight boxes (#397, docs/CAPTIONS.md#style):
 * libass draws the text, and we draw the boxes as ASS vector drawings, so we
 * need each line's box and each word's place in it. They are measured by
 * libass itself (one small render of opaque boxes, BorderStyle 3), with the
 * same font, size and weight as the burn pass, so shaping, kerning and
 * variable fonts match exactly. Without libass an estimate is used.
 */

/** A line's text box and each word's horizontal span, in pixels relative to the line's `\an5\pos` point. */
export interface LineMetrics {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** One [x0, x1] per word of the line (split on spaces). */
  words: Array<[number, number]>;
}

export type CaptionMetrics = (line: string) => LineMetrics;

/** Text for an ASS event: braces would start override blocks and a backslash an escape, so neither reaches libass as such. */
export function assText(s: string): string {
  return s.replace(/\\/g, '\\⁠').replace(/\{/g, '(').replace(/\}/g, ')');
}

/** Average advance of a character in em, for estimates (bold sans fonts are about 0.5-0.55). */
export const CHAR_EM = 0.55;

/** A line's box from average character widths (no libass): centred, 1.2 em tall. */
export function estimateLine(line: string, fontPx: number): LineMetrics {
  const words: Array<[number, number]> = [];
  const space = fontPx * CHAR_EM * 0.5;
  const tokens = line.split(' ');
  const width = tokens.reduce((n, t) => n + t.length * fontPx * CHAR_EM, 0) + space * Math.max(0, tokens.length - 1);
  let x = -width / 2;
  for (const t of tokens) {
    const w = t.length * fontPx * CHAR_EM;
    words.push([x, x + w]);
    x += w + space;
  }
  return { x0: -width / 2, x1: width / 2, y0: -fontPx * 0.6, y1: fontPx * 0.6, words };
}

/** Border of the measuring boxes: libass draws no opaque box without one, and grows it by exactly this much. */
const PROBE_BORDER = 4;

/**
 * Measure lines with libass: every line (and, with `words`, every word of
 * it) is drawn as an opaque white box in its own slot of a black canvas, and
 * the box edges are read back from the pixels. Returns metrics per line text.
 */
export async function measureCaptionLines(
  lines: readonly string[],
  o: { ffmpeg: string; fontName: string; fontPx: number; bold: boolean; dir: string; fontsDir?: string; words: boolean; signal?: AbortSignal }
): Promise<Map<string, LineMetrics>> {
  const unique = [...new Set(lines.filter((l) => l.length))];
  const out = new Map<string, LineMetrics>();
  if (!unique.length) return out;
  const items: Array<{ line: string; word: number }> = [];
  for (const line of unique) {
    items.push({ line, word: -1 });
    if (o.words) line.split(' ').forEach((_, j) => items.push({ line, word: j }));
  }
  const even = (n: number) => 2 * Math.ceil(n / 2);
  // Wide enough for 1.3 em per character (wider than any common font) and a margin.
  const width = Math.min(16384, even(Math.max(...unique.map((l) => l.length)) * o.fontPx * 1.3 + 4 * o.fontPx));
  const slot = even(o.fontPx * 3);
  const perFrame = Math.max(1, Math.floor(4096 / slot));
  const frames = Math.ceil(items.length / perFrame);
  const height = perFrame * slot;
  const cx = width / 2;
  const events = items.map((it, n) => {
    const f = Math.floor(n / perFrame);
    const j = n % perFrame;
    const tokens = it.line.split(' ');
    const text = it.word < 0 ? assText(it.line) : tokens.map((t, k) => (k === it.word ? `{\\3a&H00&}${assText(t)}{\\3a&HFF&}` : assText(t))).join(' ');
    const lead = it.word < 0 ? '' : '\\3a&HFF&';
    // Frame f of the 1 fps canvas is at f seconds.
    return `Dialogue: 0,${hms(f)}.00,${hms(f)}.50,M,,0,0,0,,{\\pos(${cx},${j * slot + slot / 2})\\q2${lead}}${text}`;
  });
  const ass = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: M,${o.fontName.replace(/,/g, ' ')},${o.fontPx},&HFF000000,&HFF000000,&H00FFFFFF,&HFF000000,${o.bold ? -1 : 0},0,0,0,100,100,0,0,3,${PROBE_BORDER},0,5,0,0,0,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
  await mkdir(o.dir, { recursive: true });
  const assFile = join(o.dir, 'measure.ass');
  await writeFile(assFile, ass);
  const px = await renderAssFrames({ ffmpeg: o.ffmpeg, assFile, width, height, frames, ...(o.fontsDir ? { fontsDir: o.fontsDir } : {}), ...(o.signal ? { signal: o.signal } : {}) });
  const boxOf = (n: number) => {
    const f = Math.floor(n / perFrame);
    const j = n % perFrame;
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (let y = j * slot; y < (j + 1) * slot; y++) {
      const row = f * width * height + y * width;
      for (let x = 0; x < width; x++) {
        if (px[row + x]! > 127) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x0 === Infinity) return null;
    const cy = j * slot + slot / 2;
    return { x0: x0 + PROBE_BORDER - cx, x1: x1 + 1 - PROBE_BORDER - cx, y0: y0 + PROBE_BORDER - cy, y1: y1 + 1 - PROBE_BORDER - cy };
  };
  let n = 0;
  for (const line of unique) {
    const est = estimateLine(line, o.fontPx);
    const box = boxOf(n++);
    const m: LineMetrics = box ? { ...box, words: [] } : est;
    if (o.words) {
      m.words = line.split(' ').map((_, k) => {
        const w = boxOf(n++);
        return w ? [w.x0, w.x1] : est.words[k]!;
      });
    } else if (box) {
      // Words in proportion to the estimate, stretched to the measured line.
      const k = (box.x1 - box.x0) / (est.x1 - est.x0 || 1);
      m.words = est.words.map(([a, b]) => [box.x0 + (a - est.x0) * k, box.x0 + (b - est.x0) * k]);
    }
    out.set(line, m);
  }
  return out;
}

const hms = (s: number) => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

/**
 * An ASS drawing (`\p1`) of a w x h rectangle with corners of radius r
 * (cubic Béziers, kappa 0.5523), in integer pixels from (0, 0), so its
 * bounding box is exactly [0, w] x [0, h] and `\an5\pos` centres it.
 */
export function roundedRect(w: number, h: number, r: number): string {
  const W = Math.max(1, Math.round(w));
  const H = Math.max(1, Math.round(h));
  const R = Math.round(Math.max(0, Math.min(r, W / 2, H / 2)));
  if (R === 0) return `m 0 0 l ${W} 0 ${W} ${H} 0 ${H}`;
  const k = Math.round(R * 0.4477); // R * (1 - 0.5523): control point distance from the corner
  return [
    `m ${R} 0`,
    `l ${W - R} 0`,
    `b ${W - k} 0 ${W} ${k} ${W} ${R}`,
    `l ${W} ${H - R}`,
    `b ${W} ${H - k} ${W - k} ${H} ${W - R} ${H}`,
    `l ${R} ${H}`,
    `b ${k} ${H} 0 ${H - k} 0 ${H - R}`,
    `l 0 ${R}`,
    `b 0 ${k} ${k} 0 ${R} 0`,
  ].join(' ');
}

/** Start scale of the pop entry, in percent. */
export const POP_FROM = 70;

/**
 * Position and entry animation tags for one event drawn at `p` (its `\pos`).
 * `l` is the centre the whole line animates around: every event of a line
 * gets the same scale, and an event away from the centre moves with it
 * (pos = l + s * (p - l), linear like `\t`), so boxes and text stay aligned
 * while they pop. `\move`, `\t`, `\fscx`/`\fscy` and `\fad` are in libass
 * since long before 0.17 (the release image has 0.17.1).
 */
export function entryTags(entry: CaptionEntry, ms: number, p: { x: number; y: number }, l: { x: number; y: number }, slidePx: number): string {
  const P = { x: Math.round(p.x), y: Math.round(p.y) };
  const pos = `\\pos(${P.x},${P.y})`;
  if (entry === 'none' || ms <= 0) return pos;
  if (entry === 'fade') return `${pos}\\fad(${ms},0)`;
  if (entry === 'slide-up') return `\\move(${P.x},${P.y + Math.round(slidePx)},${P.x},${P.y},0,${ms})\\fad(${ms},0)`;
  const s = POP_FROM / 100;
  const from = { x: Math.round(l.x + s * (P.x - l.x)), y: Math.round(l.y + s * (P.y - l.y)) };
  const place = from.x === P.x && from.y === P.y ? pos : `\\move(${from.x},${from.y},${P.x},${P.y},0,${ms})`;
  return `${place}\\fscx${POP_FROM}\\fscy${POP_FROM}\\t(0,${ms},\\fscx100\\fscy100)`;
}
