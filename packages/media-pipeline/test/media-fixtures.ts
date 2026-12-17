import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/ffmpeg';

/**
 * Tiny synthetic media for asset tests (#299), shared by the engine and
 * server tests: a clip that shows its own frame number, a picture with known
 * colour patches, a tone, and helpers that read pixels back out of a render.
 */

/** Bits of the frame number a numbered clip shows, as vertical bars (least significant on the left). */
export const CLIP_BITS = 10;

/**
 * A clip whose frame n shows n in binary: CLIP_BITS vertical bars across the
 * full width, white for a 1 and black for a 0. `fps` may be a fraction
 * ("30000/1001"). Read it back with `readBars`.
 */
export async function makeNumberedClip(ffmpeg: string, file: string, o: { fps: string | number; frames: number; width?: number; height?: number }): Promise<string> {
  const w = o.width ?? 320;
  const h = o.height ?? 180;
  const bar = w / CLIP_BITS;
  await run(
    ffmpeg,
    [
      '-hide_banner',
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      `color=black:s=${w}x${h}:r=${o.fps}`,
      '-vf',
      `geq=lum='if(gt(mod(floor(N/pow(2\\,floor(X/${bar})))\\,2)\\,0.5)\\,235\\,16)':cb=128:cr=128`,
      '-frames:v',
      String(o.frames),
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-g',
      '48',
      file,
    ],
    'fixture-clip'
  );
  return file;
}

/** The four colours of `makeQuadImage`, clockwise from the top left. */
export const QUAD = { tl: [230, 30, 30], tr: [30, 200, 60], br: [40, 70, 230], bl: [240, 210, 20] } as const;

/** A picture split into four flat colour quadrants (QUAD), as PNG (or any format by extension). */
export async function makeQuadImage(ffmpeg: string, file: string, w = 200, h = 100): Promise<string> {
  const c = (rgb: readonly number[]) => `0x${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  const hw = w / 2;
  const hh = h / 2;
  await run(
    ffmpeg,
    [
      '-hide_banner',
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      `color=${c(QUAD.tl)}:s=${w}x${h}`,
      '-vf',
      `drawbox=x=${hw}:y=0:w=${hw}:h=${hh}:color=${c(QUAD.tr)}:t=fill,drawbox=x=${hw}:y=${hh}:w=${hw}:h=${hh}:color=${c(QUAD.br)}:t=fill,drawbox=x=0:y=${hh}:w=${hw}:h=${hh}:color=${c(QUAD.bl)}:t=fill`,
      '-frames:v',
      '1',
      file,
    ],
    'fixture-image'
  );
  return file;
}

/** A sine tone (an audio bed). */
export async function makeTone(ffmpeg: string, file: string, seconds: number, hz = 440): Promise<string> {
  await run(ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=${seconds}`, '-c:a', 'aac', '-b:a', '64k', file], 'fixture-tone');
  return file;
}

export interface Picture {
  width: number;
  height: number;
  rgb: Buffer;
  at(x: number, y: number): [number, number, number];
}

/** Frame `index` of a video (or a still picture) as RGB pixels. */
export async function readPicture(ffmpeg: string, file: string, index: number, size: { width: number; height: number }): Promise<Picture> {
  const { stdout } = await runBinary(ffmpeg, ['-hide_banner', '-v', 'error', '-i', file, '-vf', `select=eq(n\\,${index})`, '-vsync', '0', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  if (stdout.length !== size.width * size.height * 3) throw new Error(`frame ${index} of ${file}: ${stdout.length} bytes, expected ${size.width * size.height * 3}`);
  return {
    ...size,
    rgb: stdout,
    at(x, y) {
      const i = (Math.round(y) * size.width + Math.round(x)) * 3;
      return [stdout[i]!, stdout[i + 1]!, stdout[i + 2]!];
    },
  };
}

/** Every frame of a video (or an image sequence pattern such as dir/%06d.jpg) as RGB pixels, in one FFmpeg run. */
export async function readPictures(ffmpeg: string, input: string, size: { width: number; height: number }): Promise<Picture[]> {
  const { stdout } = await runBinary(ffmpeg, ['-hide_banner', '-v', 'error', ...(input.includes('%') ? ['-framerate', '1'] : []), '-i', input, '-vsync', '0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  const n = size.width * size.height * 3;
  const out: Picture[] = [];
  for (let o = 0; o + n <= stdout.length; o += n) {
    const rgb = stdout.subarray(o, o + n);
    out.push({ ...size, rgb, at: (x, y) => { const i = (Math.round(y) * size.width + Math.round(x)) * 3; return [rgb[i]!, rgb[i + 1]!, rgb[i + 2]!]; } });
  }
  return out;
}

/** Mean colour of a w x h box centred on (cx, cy). */
export function meanColor(p: Picture, cx: number, cy: number, r = 3): [number, number, number] {
  const sum: [number, number, number] = [0, 0, 0];
  let n = 0;
  for (let y = Math.round(cy - r); y <= Math.round(cy + r); y++) {
    for (let x = Math.round(cx - r); x <= Math.round(cx + r); x++) {
      const c = p.at(x, y);
      sum[0] += c[0];
      sum[1] += c[1];
      sum[2] += c[2];
      n++;
    }
  }
  return sum.map((v) => Math.round(v / n)) as [number, number, number];
}

/**
 * Where a picture changes from colour `a` to colour `b` along a row (or a column with `axis: 'y'`), to a tenth of a
 * pixel, from luma (H.264 keeps it at full resolution; colour is subsampled): the first sample from `start` whose luma
 * is past the middle from `a` to `b`, placed inside the pixel by how far its luma is between them. null if never.
 */
export function edgeAt(p: Picture, line: number, a: readonly number[], b: readonly number[], axis: 'x' | 'y' = 'x', start = 0): number | null {
  const n = axis === 'x' ? p.width : p.height;
  const luma = (c: readonly number[]) => 0.299 * c[0]! + 0.587 * c[1]! + 0.114 * c[2]!;
  const ya = luma(a);
  const yb = luma(b);
  for (let i = Math.max(0, Math.round(start)); i < n; i++) {
    const share = (luma(axis === 'x' ? p.at(i, line) : p.at(line, i)) - ya) / (yb - ya);
    if (share > 0.5) {
      const prev = i > start ? Math.min(1, Math.max(0, (luma(axis === 'x' ? p.at(i - 1, line) : p.at(line, i - 1)) - ya) / (yb - ya))) : 0;
      // The edge's coverage of this pixel and the one before it.
      return i + 1 - Math.min(1, share) - prev;
    }
  }
  return null;
}

/** Largest per-channel difference between two colours. */
export function colorDistance(a: readonly number[], b: readonly number[]): number {
  return Math.max(...a.map((v, i) => Math.abs(v - (b[i] ?? 0))));
}

/** The number a numbered clip shows inside `rect` of a picture (bars read at mid-height). */
export function readBars(p: Picture, rect: { x: number; y: number; width: number; height: number }): number {
  let n = 0;
  const bar = rect.width / CLIP_BITS;
  for (let b = 0; b < CLIP_BITS; b++) {
    const [r, g, bl] = meanColor(p, rect.x + bar * (b + 0.5), rect.y + rect.height / 2, Math.max(1, Math.min(bar / 4, rect.height / 4)));
    if ((r + g + bl) / 3 > 128) n |= 1 << b;
  }
  return n;
}

function runBinary(bin: string, args: string[]): Promise<{ stdout: Buffer }> {
  return import('node:child_process').then(
    ({ spawn }) =>
      new Promise((resolve, reject) => {
        const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        const out: Buffer[] = [];
        let err = '';
        child.stdout.on('data', (d: Buffer) => out.push(d));
        child.stderr.on('data', (d) => (err += d));
        child.on('error', reject);
        child.on('close', (code) => (code === 0 ? resolve({ stdout: Buffer.concat(out) }) : reject(new Error(`${bin} exited ${code}: ${err.slice(-500)}`))));
      })
  );
}

/** Share of the pixels in `rect` (default: the whole picture) within `tolerance` of `color` per channel: how much text of that colour is drawn. */
export function inkRatio(p: Picture, color: readonly number[], rect = { x: 0, y: 0, width: p.width, height: p.height }, tolerance = 60): number {
  let hit = 0;
  let n = 0;
  for (let y = Math.round(rect.y); y < Math.round(rect.y + rect.height); y++) {
    for (let x = Math.round(rect.x); x < Math.round(rect.x + rect.width); x++) {
      const c = p.at(x, y);
      n++;
      if (Math.abs(c[0] - color[0]!) <= tolerance && Math.abs(c[1] - color[1]!) <= tolerance && Math.abs(c[2] - color[2]!) <= tolerance) hit++;
    }
  }
  return n ? hit / n : 0;
}

/** The tiny test fonts (packages/core/test/fixtures/fonts, made by make-fonts.py): every glyph of "RF Block" is a solid box. */
export const TEST_FONTS = new URL('../../core/test/fixtures/fonts/', import.meta.url).pathname;

/**
 * The example images the catalogue examples of the picture templates name (#382): `screenshot`, a plain settings
 * screen of a made-up app (no text, no brand; the callout example points at its sidebar entry, its fourth tab and
 * its save button), and `logo`, a flat two-shape mark. SVG, so they are exact at any size and need no tool to make.
 */
export const EXAMPLE_IMAGES: Record<string, string> = {
  screenshot: [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000">',
    '<rect width="1600" height="1000" fill="#f7f7f5"/>',
    '<rect width="1600" height="64" fill="#ffffff"/><rect y="64" width="1600" height="1" fill="#e4e4e0"/>',
    '<circle cx="40" cy="32" r="12" fill="#d0d0ca"/><rect x="560" y="18" width="480" height="28" rx="14" fill="#f0f0ed"/><circle cx="1556" cy="32" r="14" fill="#d9d9d4"/>',
    '<rect y="65" width="288" height="935" fill="#f0f0ec"/><rect x="288" y="65" width="1" height="935" fill="#e4e4e0"/>',
    '<rect x="16" y="280" width="256" height="40" rx="8" fill="#e2e2dc"/>',
    ...[150, 200, 250, 300, 350, 400, 450].map((y, i) => {
      const c = y === 300 ? '#6f6f69' : '#c6c6c0';
      return `<rect x="40" y="${y - 8}" width="16" height="16" rx="4" fill="${c}"/><rect x="68" y="${y - 5}" width="${[120, 96, 140, 104, 132, 88, 116][i]}" height="10" rx="5" fill="${c}"/>`;
    }),
    '<rect x="336" y="108" width="300" height="22" rx="6" fill="#3a3a37"/><rect x="336" y="144" width="460" height="10" rx="5" fill="#b9b9b3"/>',
    ...[[336, 96], [472, 112], [624, 112], [776, 84], [880, 96], [1016, 100]].map(([x, w]) => `<rect x="${x}" y="215" width="${w}" height="10" rx="5" fill="${x === 880 ? '#3a3a37' : '#a3a39d'}"/>`),
    '<rect x="336" y="243" width="1216" height="1" fill="#e4e4e0"/><rect x="872" y="240" width="112" height="4" rx="2" fill="#2f6fd0"/>',
    '<rect x="336.5" y="280.5" width="1215" height="440" rx="12" fill="#ffffff" stroke="#e4e4e0"/>',
    ...[330, 410, 490, 570, 650].map(
      (y, i) => `<rect x="376" y="${y - 5}" width="${[160, 128, 176, 144, 120][i]}" height="10" rx="5" fill="#b0b0aa"/>` + (i === 3 ? `<rect x="1456" y="${y - 12}" width="44" height="24" rx="12" fill="#2f6fd0"/><circle cx="1488" cy="${y}" r="9" fill="#ffffff"/>` : `<rect x="760.5" y="${y - 19.5}" width="740" height="39" rx="8" fill="#f5f5f2" stroke="#dcdcd7"/>`)
    ),
    '<rect x="1080.5" y="776.5" width="128" height="47" rx="8" fill="#ffffff" stroke="#d4d4cf"/><rect x="1116" y="795" width="56" height="10" rx="5" fill="#8a8a84"/>',
    '<rect x="1232" y="776" width="160" height="48" rx="8" fill="#2f6fd0"/><rect x="1284" y="795" width="56" height="10" rx="5" fill="#ffffff"/>',
    '</svg>',
  ].join(''),
  // A landscape: pale sky, a low sun, three bands of hills and a strip of sea; bright at the top, so a scrim has work to do.
  photo: [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000">',
    '<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#cfe0e8"/><stop offset="1" stop-color="#f3eee2"/></linearGradient></defs>',
    '<rect width="1600" height="1000" fill="url(#sky)"/><circle cx="1180" cy="330" r="70" fill="#fbf6e9"/>',
    '<path d="M0 560 C260 470 520 500 760 540 S1260 470 1600 520 V1000 H0z" fill="#9fb3a8"/>',
    '<path d="M0 650 C300 590 640 640 900 610 S1380 560 1600 620 V1000 H0z" fill="#6f8a7c"/>',
    '<rect y="720" width="1600" height="70" fill="#8fa9b4"/>',
    '<path d="M0 780 C420 740 820 800 1180 770 S1500 760 1600 780 V1000 H0z" fill="#3f5a4d"/>',
    '</svg>',
  ].join(''),
  logo: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320"><path d="M160 16a144 144 0 1 0 144 144H160z" fill="#5b8f86"/><rect x="176" y="16" width="128" height="128" rx="28" fill="#9cc2bb"/></svg>',
};

/** Write EXAMPLE_IMAGES to `dir` as project image assets (id, file, media type), ready for an engine's `assets` map. */
export function writeExampleImages(dir: string): Map<string, { id: string; file: string; mediaType: 'image' }> {
  mkdirSync(dir, { recursive: true });
  return new Map(
    Object.entries(EXAMPLE_IMAGES).map(([id, svg]) => {
      const file = join(dir, `${id}.svg`);
      writeFileSync(file, svg);
      return [id, { id, file, mediaType: 'image' as const }];
    })
  );
}

/**
 * One CSV file of example data (#437): orders and revenue by area. The same
 * file feeds the bar chart, the pie chart and the table in the tests, the
 * formats samples and the contact sheets, unchanged.
 */
export const EXAMPLE_CSV = join(import.meta.dirname, 'example-data.csv');
