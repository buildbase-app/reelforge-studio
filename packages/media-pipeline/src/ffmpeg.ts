import { execFile, spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { rateArg } from './rate';

/** Raised when a pipeline stage fails. Carries the stage name and tool output. */
export class PipelineError extends Error {
  constructor(
    readonly stage: string,
    message: string,
    readonly log = ''
  ) {
    super(`[${stage}] ${message}`);
    this.name = 'PipelineError';
  }
}

export interface Tools {
  ffmpeg: string;
  ffprobe: string;
}

/**
 * Locate FFmpeg and ffprobe. Uses FFMPEG_PATH / FFPROBE_PATH when set,
 * otherwise whatever is on PATH. Fails with an actionable message instead of
 * a bare ENOENT later (TEST_PLAN §3, "Missing FFmpeg").
 */
export function resolveTools(env: NodeJS.ProcessEnv = process.env): Tools {
  const tools = toolPaths(env);
  for (const [name, bin] of Object.entries(tools)) {
    const r = spawnSync(bin, ['-version'], { encoding: 'utf8' });
    if (r.error || r.status !== 0) {
      throw new PipelineError(
        'setup',
        `${name} was not found (tried "${bin}"). Install FFmpeg 6 or newer ` +
          `(e.g. "apt install ffmpeg" or "brew install ffmpeg"), or set ` +
          `${name === 'ffmpeg' ? 'FFMPEG_PATH' : 'FFPROBE_PATH'} to its full path.`
      );
    }
  }
  return tools;
}

/** The FFmpeg and ffprobe commands (FFMPEG_PATH / FFPROBE_PATH, else PATH), without checking them. */
export function toolPaths(env: NodeJS.ProcessEnv = process.env): Tools {
  return { ffmpeg: env.FFMPEG_PATH || 'ffmpeg', ffprobe: env.FFPROBE_PATH || 'ffprobe' };
}

/** First line of `<bin> -version` per binary, filled by toolVersion() and toolVersionAsync() (#319). */
const toolVersions = new Map<string, string>();

/**
 * First line of `<bin> -version`. Cached per binary after the first answer,
 * so only the first call for a binary starts a (synchronous) process. Request
 * paths use toolVersionAsync() or a value probed earlier instead (#319).
 */
export function toolVersion(bin: string): string {
  const cached = toolVersions.get(bin);
  if (cached) return cached;
  const r = spawnSync(bin, ['-version'], { encoding: 'utf8', timeout: 10_000 });
  const v = (r.stdout ?? '').split('\n')[0] ?? 'unknown';
  if (v && r.status === 0) toolVersions.set(bin, v);
  return v;
}

/**
 * First line of `<bin> -version` without blocking the event loop (an async
 * child process; always probes, and refreshes the cache toolVersion() reads).
 * null when the tool is missing or fails.
 */
export function toolVersionAsync(bin: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(bin, ['-version'], { encoding: 'utf8', timeout: 10_000, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      const v = err ? '' : (stdout.split('\n')[0] ?? '');
      if (v) toolVersions.set(bin, v);
      resolve(v || null);
    });
  });
}

/** The x86-64 instruction sets FFmpeg may use when the host has them all (#311, D-153): x86-64-v2, no AVX. */
export const X86_CPU_BASELINE = 'mmx+mmxext+sse+sse2+sse3+ssse3+sse4.1+sse4.2+cmov';
/** /proc/cpuinfo names of X86_CPU_BASELINE's sets (mmxext is part of SSE; sse3 is called pni). */
const X86_BASELINE_CPUINFO = ['mmx', 'sse', 'sse2', 'pni', 'ssse3', 'sse4_1', 'sse4_2', 'cmov'];

/**
 * `-cpuflags` for the FFmpeg commands that make or measure audio (#311, D-153). FFmpeg picks SIMD code for the host's
 * CPU, and its float audio code (mixing, resampling, fades, limiting, loudness measurement, the AAC and Opus input)
 * gives different samples with AVX2 and FMA3 than with SSE: two hosts of one image made different audio from the
 * same project. On an x86-64 host that has every set of X86_CPU_BASELINE these commands are held to exactly those
 * sets, so every such host runs the same code. Empty elsewhere: an x86-64 host without SSE4.2 (its audio may differ),
 * arm64 (FFmpeg 5.1 has no optional sets there beyond NEON, which every arm64 CPU has), and hosts without
 * /proc/cpuinfo. The flags only ever remove sets the CPU has, never add one.
 *
 * Not used for pictures: their output measured the same with and without AVX2, and with the flags FFmpeg 5.1 and 6.1
 * made a 10-bit crossfade that differed between runs (a race at the middle row with two filter threads).
 */
export function cpuBaselineArgs(cpuinfo: string | null = readCpuinfo(), arch: string = process.arch): string[] {
  if (arch !== 'x64' || !cpuinfo) return [];
  const line = cpuinfo.split('\n').find((l) => /^flags\s*:/.test(l));
  if (!line) return [];
  const have = new Set(line.slice(line.indexOf(':') + 1).trim().split(/\s+/));
  return X86_BASELINE_CPUINFO.every((f) => have.has(f)) ? ['-cpuflags', X86_CPU_BASELINE] : [];
}

function readCpuinfo(): string | null {
  try {
    return readFileSync('/proc/cpuinfo', 'utf8');
  } catch {
    return null;
  }
}

let cpuArgs: string[] | undefined;
/** cpuBaselineArgs() of this host, read once; goes first, before any input (a global option). */
export function hostCpuArgs(): string[] {
  return (cpuArgs ??= cpuBaselineArgs());
}

export interface RunResult {
  stdout: string;
  stderr: string;
}

/** Run a tool to completion. Rejects with the tail of stderr on failure. */
export function run(
  bin: string,
  args: string[],
  stage: string,
  opts: {
    signal?: AbortSignal;
    cwd?: string;
    /** The child's whole environment (default: inherited). Untrusted media is decoded with a scrubbed one. */
    env?: NodeJS.ProcessEnv;
    /** Kill the tool after this many milliseconds (rejects with a timeout error). */
    timeoutMs?: number;
  } = {}
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      signal: opts.signal,
      ...(opts.cwd ? { cwd: opts.cwd } : {}),
      ...(opts.env ? { env: opts.env } : {}),
      ...(opts.timeoutMs ? { timeout: opts.timeoutMs, killSignal: 'SIGKILL' as const } : {}),
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e) => reject(new PipelineError(stage, e.message, stderr)));
    child.on('close', (code, sig) => {
      if (code === 0) resolve({ stdout, stderr });
      else if (sig === 'SIGKILL' && opts.timeoutMs && !opts.signal?.aborted) reject(new PipelineError(stage, `${bin} did not finish within ${opts.timeoutMs} ms`, stderr.split('\n').slice(-30).join('\n')));
      else
        reject(
          new PipelineError(stage, `${bin} exited with code ${code}`, stderr.split('\n').slice(-30).join('\n'))
        );
    });
  });
}

/** run() for a command that makes or measures audio: hostCpuArgs() first (#311, D-153). */
export function runAudio(bin: string, args: string[], stage: string, opts: Parameters<typeof run>[3] = {}): Promise<RunResult> {
  return run(bin, [...hostCpuArgs(), ...args], stage, opts);
}

/**
 * x264 settings that bound an encode's memory (#307, D-117; render.encoderThreads, render.encoderLookahead).
 * x264's memory grows with its frame threads (auto: 1.5 per CPU core, so it grows with the machine, not the
 * video) and with the frames its rate control looks ahead; each frame it holds is several full-size planes.
 * Neither changes the bitstream's format (profile, references, B-frames: the preset does), so clips encoded
 * by workers with different values still join by stream copy (render fan-out, D-097).
 */
export interface EncoderSettings {
  /** x264 threads; 0 = x264's automatic choice (1.5 per core). Also caps the decoder and filter threads of the same ffmpeg. */
  threads: number;
  /** x264 rc-lookahead in frames; 0 = the preset's own (40 for `medium`). */
  lookahead: number;
}

/** The defaults: measured in docs/SCALE.md (1080x1920 and 3840x2160, peak memory and SSIM/PSNR against the frames). */
export const DEFAULT_ENCODER_SETTINGS: Readonly<EncoderSettings> = Object.freeze({ threads: 2, lookahead: 20 });
let encoder: EncoderSettings = { ...DEFAULT_ENCODER_SETTINGS };

/** Process-wide encoder settings (the server applies render.encoderThreads / render.encoderLookahead, also at runtime). */
export function setEncoderSettings(s: Partial<EncoderSettings>): void {
  encoder = { ...encoder, ...Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined)) };
}
export function encoderSettings(): Readonly<EncoderSettings> {
  return { ...encoder };
}

/** The decoder thread cap: goes before each `-i` (an input option applies to the next input only). */
export function inputThreadArgs(s: EncoderSettings = encoder): string[] {
  return s.threads > 0 ? ['-threads', String(s.threads)] : [];
}

/** The filter graph thread cap (global options: anywhere before the output). */
export function filterThreadArgs(s: EncoderSettings = encoder): string[] {
  return s.threads > 0 ? ['-filter_threads', String(s.threads), '-filter_complex_threads', String(s.threads)] : [];
}

/**
 * The encoder thread cap (an output option) for encoders other than x264
 * (#302: prores_ks, libvpx-vp9, libaom-av1, ffv1): the same render.encoderThreads.
 */
export function encoderThreadArgs(s: EncoderSettings = encoder): string[] {
  return s.threads > 0 ? ['-threads', String(s.threads)] : [];
}

/**
 * Matroska and WebM files carry a random segment UID and random track UIDs, so two muxes of the same streams
 * differed in a few bytes (#311, D-153). `-fflags +bitexact` derives them from the content instead (and writes the
 * muxer's name without its version); MP4 and MOV have no random fields.
 */
export function matroskaBitexact(out: string): string[] {
  return /\.(webm|mkv)$/i.test(out) ? ['-fflags', '+bitexact'] : [];
}

/** x264 presets (FFmpeg 5.1 and later), fastest first. */
export const H264_PRESETS = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'] as const;
/** H.264 profiles every 8-bit 4:2:0 player decodes (#312). */
export const H264_PROFILES = ['baseline', 'main', 'high'] as const;
/** H.264 levels an encode may be marked with; `auto`: x264 picks the lowest that fits (no `-level`). */
export const H264_LEVELS = ['auto', '3.0', '3.1', '3.2', '4.0', '4.1', '4.2', '5.0', '5.1', '5.2', '6.0', '6.1', '6.2'] as const;

/**
 * How the delivered H.264 MP4 is encoded (#312, runtime config `render.encode.*`; process-wide like
 * setEncoderSettings). Unlike threads and lookahead, these change the bitstream: every encode of one render must use
 * the same values (the fan-out join compares them, render-fanout.ts) and the clip cache key includes them.
 */
export interface H264Settings {
  /** x264 constant rate factor, 1 to 51; lower is better and larger (0 is lossless, which the profiles here refuse). */
  crf: number;
  preset: (typeof H264_PRESETS)[number];
  profile: (typeof H264_PROFILES)[number];
  level: (typeof H264_LEVELS)[number];
  /** A peak bitrate cap with CRF (VBV: `-maxrate`, `-bufsize` twice it), kbit/s; 0: none. */
  maxBitrateKbps: number;
  /** AAC bitrate of an MP4's audio track, kbit/s. */
  audioKbps: number;
}

/** The encode before #312 made it configurable: CRF 18, preset medium, profile high, no level or cap, AAC 192k. */
export const DEFAULT_H264_SETTINGS: Readonly<H264Settings> = Object.freeze({ crf: 18, preset: 'medium', profile: 'high', level: 'auto', maxBitrateKbps: 0, audioKbps: 192 });
let h264: H264Settings = { ...DEFAULT_H264_SETTINGS };

export function setH264Settings(s: Partial<H264Settings>): void {
  h264 = { ...h264, ...Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined)) };
}
export function h264Settings(): Readonly<H264Settings> {
  return { ...h264 };
}
/** The settings that differ from the defaults (render manifests, the clip cache key): {} with the defaults. */
export function h264Changes(s: H264Settings = h264): Partial<H264Settings> {
  return Object.fromEntries(Object.entries(s).filter(([k, v]) => DEFAULT_H264_SETTINGS[k as keyof H264Settings] !== v)) as Partial<H264Settings>;
}

/**
 * The encode of a scene clip an engine writes, before assembly (#312): the defaults' preset, profile and quality
 * (no level, no cap), or a lower CRF when `render.encode.h264Crf` asks for better than 18. An intermediate clip is
 * encoded again at assembly, so it is kept at least as good as the final file and as fast to make as before.
 */
export function intermediateH264(s: H264Settings = h264): H264Settings {
  return { ...DEFAULT_H264_SETTINGS, crf: Math.min(DEFAULT_H264_SETTINGS.crf, s.crf) };
}

/**
 * Video encoding settings of the delivered H.264 (assembly, the fan-out's normalised clips, the captions burn):
 * libx264, yuv420p, and `render.encode.*` (defaults: CRF 18, preset medium, profile high). With the defaults the
 * arguments are exactly those before #312, so the output is the same file (D-153).
 */
export function h264Args(s: EncoderSettings = encoder, v: H264Settings = h264): string[] {
  const x264 = [...(s.lookahead > 0 ? [`rc-lookahead=${s.lookahead}`] : [])];
  return [
    '-c:v',
    'libx264',
    '-preset',
    v.preset,
    '-crf',
    String(v.crf),
    '-pix_fmt',
    'yuv420p',
    '-profile:v',
    v.profile,
    ...(v.level !== 'auto' ? ['-level:v', v.level] : []),
    ...(v.maxBitrateKbps > 0 ? ['-maxrate', `${v.maxBitrateKbps}k`, '-bufsize', `${v.maxBitrateKbps * 2}k`] : []),
    ...(s.threads > 0 ? ['-threads', String(s.threads)] : []),
    ...(x264.length ? ['-x264-params', x264.join(':')] : []),
    '-movflags',
    '+faststart',
  ];
}

/**
 * @deprecated The encoding arguments with the default settings (the captions burn-in used them before #312; it now
 * uses h264Args()). Kept for callers outside this package.
 */
export const H264_ARGS: readonly string[] = h264Args({ ...DEFAULT_ENCODER_SETTINGS }, DEFAULT_H264_SETTINGS);

/** AAC encoder arguments of an MP4's audio track (render.encode.audioKbps; 192k by default). */
export function aacArgs(v: H264Settings = h264): string[] {
  return ['-c:a', 'aac', '-b:a', `${v.audioKbps}k`, '-ar', '48000'];
}

/**
 * The clip an engine writes when a render keeps alpha (#302, EngineRenderContext.alpha):
 * ProRes 4444 with a 16-bit alpha channel in a MOV (FFmpeg's prores_ks).
 */
export const ALPHA_CLIP_ARGS = ['-c:v', 'prores_ks', '-profile:v', '4', '-vendor', 'apl0', '-pix_fmt', 'yuva444p10le', '-alpha_bits', '16'];

export interface FrameEncoder {
  /** Write one PNG frame. Resolves once FFmpeg has accepted it. */
  write(png: Buffer): Promise<void>;
  /** Close stdin and wait for FFmpeg to finish the file. */
  finish(): Promise<void>;
  /** Kill FFmpeg (used on cancellation or upstream failure). */
  kill(): void;
}

/**
 * Start an FFmpeg process that turns a stream of PNG frames into an H.264 MP4
 * at a constant frame rate. Used by engines that produce frames rather than
 * video files.
 */
export function startPngEncoder(
  ffmpeg: string,
  out: string,
  /** A number or an exact "num/den" such as "30000/1001" (#302). */
  fps: number | string,
  stage = 'encode',
  /** alpha: keep the PNGs' alpha channel (ALPHA_CLIP_ARGS, `out` should end in .mov) instead of H.264. */
  opts: { alpha?: boolean } = {}
): FrameEncoder {
  const child = spawn(
    ffmpeg,
    [
      '-hide_banner',
      '-y',
      ...filterThreadArgs(),
      ...inputThreadArgs(),
      '-f',
      'image2pipe',
      '-framerate',
      rateArg(fps),
      '-c:v',
      'png',
      '-i',
      '-',
      // An engine's clip is encoded again at assembly: the intermediate settings (#312), not the delivered file's.
      ...(opts.alpha ? [...ALPHA_CLIP_ARGS, ...encoderThreadArgs()] : h264Args(encoder, intermediateH264())),
      '-r',
      rateArg(fps),
      '-an',
      out,
    ],
    { stdio: ['pipe', 'ignore', 'pipe'] }
  );
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', (e) => reject(new PipelineError(stage, e.message, stderr)));
    child.on('close', (code) =>
      code === 0
        ? resolve()
        : reject(
            new PipelineError(stage, `ffmpeg exited with code ${code}`, stderr.split('\n').slice(-30).join('\n'))
          )
    );
  });
  // Avoid an unhandled rejection if the caller kills before awaiting finish().
  done.catch(() => undefined);
  // Once ffmpeg exits (killed on cancel or timeout, or it failed), a pending or
  // later write fails with EPIPE. Without a listener that stream error is thrown
  // as an uncaught exception; keep it and report it through write() instead.
  let stdinError: Error | undefined;
  child.stdin.on('error', (e) => {
    stdinError ??= e;
  });

  return {
    write(png) {
      return new Promise((resolve, reject) => {
        if (stdinError) return reject(new PipelineError(stage, `ffmpeg stdin closed: ${stdinError.message}`, stderr));
        if (!child.stdin.writable) return reject(new PipelineError(stage, 'ffmpeg stdin closed', stderr));
        child.stdin.write(png, (err) => (err ? reject(new PipelineError(stage, err.message, stderr)) : resolve()));
      });
    },
    async finish() {
      child.stdin.end();
      await done;
    },
    kill() {
      child.kill('SIGKILL');
    },
  };
}
