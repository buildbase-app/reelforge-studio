import { spawnSync } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { h264Args, matroskaBitexact, PipelineError, run } from './ffmpeg';

export interface BurnOptions {
  ffmpeg: string;
  /** The assembled video (with its audio). */
  input: string;
  /** An ASS file; burned with libass (FFmpeg's `ass` filter). */
  assFile: string;
  out: string;
  /** Encoder of another output format (#302, formatPlan().master.video). Omitted: H.264 as in assembly. */
  video?: string[];
  /** The video has an alpha channel: libass draws into it too (`alpha=1`), so captions show over transparent areas. */
  alpha?: boolean;
  /** A folder next to the ASS file (a bare name) whose fonts libass loads before the system's (`fontsdir`, #447): the project's or bundled caption font. */
  fontsDir?: string;
  signal?: AbortSignal;
}

/**
 * Whether this FFmpeg has the libass `ass` filter (burned captions need it).
 * Debian/Ubuntu `ffmpeg` packages and the release image have it (D-107).
 */
export function hasLibass(ffmpeg: string): boolean {
  const r = spawnSync(ffmpeg, ['-hide_banner', '-filters'], { encoding: 'utf8' });
  return r.status === 0 && /^\s*\S+\s+ass\s+V->V/m.test(r.stdout ?? '');
}

/**
 * Burn captions into a video: one libass pass over the assembled file (every
 * frame kept, H.264 settings as in assembly, audio copied). FFmpeg runs in the
 * ASS file's directory and gets its bare name (and the fonts folder's), so no
 * path needs filter escaping. Returns the FFmpeg arguments for the render manifest.
 */
/** A character libass could not draw in any font (its own warning), and the font it asked for: "Inter, 700, 0". */
export interface LibassMissingGlyph {
  codePoint: number;
  font: string;
}

/**
 * libass's warnings for characters no font has (#303): "fontselect: failed to find any fallback with glyph 0x20BB7
 * for font: (Inter, 400, 0)", and "Glyph 0x... not found in font for (...)" when the fallback it found lacks it too.
 * libass draws the font's .notdef glyph for them (tofu). Read at FFmpeg's warning level (libass 0.17.1 in the image).
 */
export function libassMissingGlyphs(stderr: string): LibassMissingGlyph[] {
  const out = new Map<string, LibassMissingGlyph>();
  for (const m of stderr.matchAll(/(?:failed to find any fallback with glyph|Glyph) 0x([0-9A-Fa-f]{1,6})(?: not found in font)? for(?: font:)? \((.{0,200}?)\)\s*$/gm)) {
    const codePoint = parseInt(m[1]!, 16);
    const font = m[2]!.trim();
    out.set(`${codePoint}:${font}`, { codePoint, font });
  }
  return [...out.values()];
}

export async function burnSubtitles(o: BurnOptions): Promise<{ args: string[]; missingGlyphs: LibassMissingGlyph[] }> {
  if (!hasLibass(o.ffmpeg)) {
    throw new PipelineError('captions:burn', `${o.ffmpeg} has no libass "ass" filter; install an FFmpeg built with --enable-libass (e.g. the Debian/Ubuntu ffmpeg package) or use captions mode "sidecar"`);
  }
  const name = basename(o.assFile);
  if (!/^[\w.-]+$/.test(name)) throw new PipelineError('captions:burn', `unsafe subtitle file name "${name}"`);
  if (o.fontsDir !== undefined && !/^[\w-]+$/.test(o.fontsDir)) throw new PipelineError('captions:burn', `unsafe fonts folder name "${o.fontsDir}"`);
  // Warning level: libass reports characters no font has (libassMissingGlyphs) as warnings.
  const args = ['-hide_banner', '-v', 'warning', '-y', '-i', resolve(o.input), '-map', '0:v:0', '-map', '0:a?', '-vf', `ass=${name}${o.fontsDir ? `:fontsdir=${o.fontsDir}` : ''}${o.alpha ? ':alpha=1' : ''}`, ...(o.video ?? h264Args()), '-c:a', 'copy', ...matroskaBitexact(o.out), resolve(o.out)];
  const { stderr } = await run(o.ffmpeg, args, 'captions:burn', { signal: o.signal, cwd: dirname(resolve(o.assFile)) });
  return { args, missingGlyphs: libassMissingGlyphs(stderr) };
}

/**
 * Render an ASS file onto a black canvas and return the frames as 8-bit grey
 * pixels (frame after frame, row after row): frame f is the subtitle state at
 * f seconds. Used to measure caption boxes with libass itself (#397). Runs in
 * the ASS file's directory like burnSubtitles.
 */
export async function renderAssFrames(o: { ffmpeg: string; assFile: string; width: number; height: number; frames: number; fontsDir?: string; signal?: AbortSignal }): Promise<Buffer> {
  if (!hasLibass(o.ffmpeg)) throw new PipelineError('captions:measure', `${o.ffmpeg} has no libass "ass" filter`);
  const name = basename(o.assFile);
  if (!/^[\w.-]+$/.test(name)) throw new PipelineError('captions:measure', `unsafe subtitle file name "${name}"`);
  if (o.fontsDir !== undefined && !/^[\w-]+$/.test(o.fontsDir)) throw new PipelineError('captions:measure', `unsafe fonts folder name "${o.fontsDir}"`);
  const cwd = dirname(resolve(o.assFile));
  const out = `${name}.gray`;
  const args = ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=black:s=${o.width}x${o.height}:r=1:d=${o.frames}`, '-vf', `ass=${name}${o.fontsDir ? `:fontsdir=${o.fontsDir}` : ''}`, '-frames:v', String(o.frames), '-f', 'rawvideo', '-pix_fmt', 'gray', out];
  await run(o.ffmpeg, args, 'captions:measure', { signal: o.signal, cwd });
  const px = await readFile(join(cwd, out));
  await rm(join(cwd, out), { force: true });
  if (px.length !== o.width * o.height * o.frames) throw new PipelineError('captions:measure', `expected ${o.frames} frames of ${o.width}x${o.height}, got ${px.length} bytes`);
  return px;
}
