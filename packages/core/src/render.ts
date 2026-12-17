import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import {
  PipelineError,
  SEEK_GRID,
  SEEK_MAX_DIFF,
  assemble,
  assertDecodable,
  avDurations,
  checkExpectation,
  checkTimestamps,
  concatClips,
  detectVideoIssues,
  encodersOf,
  frameGrid,
  gridDifference,
  encoderSettings,
  formatSettings,
  h264Settings,
  encodeAudioOnly,
  probe,
  run,
  toolVersion,
  type ClipTransition,
  type Tools,
} from '@renderweld/media-pipeline';
import {
  fpsArg,
  fpsValue,
  framesToSeconds,
  safeAreaInsets,
  SCHEMA_VERSION,
  timeline,
  formatSpec,
  type FormatSpec,
  toRenderScene,
  transitionColorHex,
  type CaptionMode,
  type ClipTextCheck,
  type OutputSettings,
  type Project,
  type RenderAudioOptions,
  type RenderQaOptions,
  type ThemeTokens,
  type TimelineScene,
} from '@renderweld/project-schema';
import { AUDIO_DEFAULTS, audioChecks, audioPass, resolveAudioPlan, verifyAudio, type AudioDefaults } from './audio';
import { ApiError } from './errors';
import { captionPass } from './captions';
import { VIDEO_QA_DEFAULTS, glyphQa, lowMotionOutsideFreezes, outsideDeclaredHolds, sceneTimes, templateHoldsOnTimeline, seekSamples, textCheckOn, textQa, videoQaIssues, type SeekResult, type VideoQaIssue, type VideoQaManifest, type VideoQaSettings } from './videoqa';
import { writeJsonAtomic } from './fsutil';
import { CONTACT_SHEET_DEFAULTS, CONTACT_SHEET_FILE, framesImageWithinBudget, planContactSheet, sceneSpans, type ContactSheetManifest, type ContactSheetSettings } from './frames';
import { MP4_SPEC, checkFormatOutput, isAudioOnly, packageFormat, planFor } from './output-formats';
import type { Logger, ResolvedAsset, SceneHold } from './plugins';
import type { PluginRegistry } from './registry';
import { NOOP_TELEMETRY, coreInstruments, withSpan, type Telemetry } from './telemetry';
import { POSTER_DEFAULTS, posterFile, posterFilter, posterTime, type PosterManifest, type PosterSettings } from './poster';
import { clipEnvironment, clipKey, sceneAssetHashes, type ClipCache } from './clip-cache';

/** A quality gate set to `fail` that the finished render missed (#294). */
export interface QaFailure {
  gate: 'video' | 'loudness' | 'sfxMasking';
  rule: string;
  message: string;
}

/**
 * A render that missed a quality gate set to `fail` (#294). The render was finished and committed like any other, so
 * its files stay for inspection (get_render_output, get_frames, the manifest's `qaFailure`), and the job fails with
 * `qa_failed` (webhook `render.qa_failed`). `dir` is the committed directory (local) or the staging one (remote storage).
 */
export class QaFailedError extends ApiError {
  constructor(
    readonly runId: string,
    readonly dir: string,
    readonly failures: QaFailure[]
  ) {
    super(
      'qa_failed',
      422,
      `render ${runId} failed ${failures.length === 1 ? 'a quality check' : `${failures.length} quality checks`} set to fail; its files are kept for inspection (get_render_output ${runId}): ${failures.map((x) => x.message).join('; ')}`,
      { renderId: runId, failures }
    );
  }
}

/**
 * The server's quality-gate settings with one render's `qa` override applied (render_project's `qa`, #294): `mode`
 * sets every gate, a gate named on its own wins over it.
 */
export function withQaOverride(qa: RenderQaOptions | undefined, video: VideoQaSettings = VIDEO_QA_DEFAULTS, audio: AudioDefaults = AUDIO_DEFAULTS): { videoQa: VideoQaSettings; audioDefaults: AudioDefaults } {
  if (!qa) return { videoQa: video, audioDefaults: audio };
  return {
    videoQa: { ...video, video: qa.video ?? qa.mode ?? video.video },
    audioDefaults: { ...audio, loudnessQa: qa.loudness ?? qa.mode ?? audio.loudnessQa, sfxMaskingQa: qa.sfxMasking ?? qa.mode ?? audio.sfxMaskingQa ?? 'warn' },
  };
}

export interface RenderPipelineInput {
  runId: string;
  kind: 'render' | 'preview';
  project: Project;
  projectVersion: number;
  theme: ThemeTokens;
  assets: ReadonlyMap<string, ResolvedAsset>;
  registry: PluginRegistry;
  tools: Tools;
  /** <project>/renders */
  rendersDir: string;
  cacheDir: string;
  sceneIds?: string[];
  scale?: number;
  serverVersion: string;
  signal: AbortSignal;
  log: Logger;
  progress(stage: string, fraction: number, detail?: string): void;
  /** Spans for each engine render and FFmpeg step, render metrics (D-050). Default: none. */
  telemetry?: Telemetry;
  /** Overrides the manifest's `captions.mode` for this render (render_project's `captions`). */
  captionsMode?: CaptionMode;
  /** Overrides the manifest's audio toggles and loudness preset for this render (render_project's `audio`). */
  audio?: RenderAudioOptions;
  /** The server's `render.audio.*` settings (default: AUDIO_DEFAULTS). */
  audioDefaults?: AudioDefaults;
  /** The server's `render.qa.*` settings: picture checks after the encode (default: VIDEO_QA_DEFAULTS). */
  videoQa?: VideoQaSettings;
  /** The server's `render.contactSheet.*` settings: the sheet stored with the render (default: CONTACT_SHEET_DEFAULTS). */
  contactSheet?: ContactSheetSettings;
  /** The server's `render.poster.*` settings: the poster stored with the render (default: POSTER_DEFAULTS, #312). */
  poster?: PosterSettings;
  /** The server's captions.defaultMode when the job was queued (projects without captions.mode). */
  captionsDefault?: CaptionMode;
  /** GIF output larger than this fails its check (render.formats.gifMaxBytes; 0: no limit). */
  gifMaxBytes?: number;
  /** The scene clip cache for this render (#351); unset: off (render.clipCache.enabled false). */
  clipCache?: ClipCacheUse;
}

/** The scene clip cache as one render uses it (#351, D-161). */
export interface ClipCacheUse {
  cache: ClipCache;
  /** false: render every scene (render_project `cache: false`); the fresh clips are still kept. */
  read: boolean;
  workspaceId: string;
  projectId: string;
  serverVersion: string;
}

/**
 * How a scene's clip was made (#351): `reused` from the clip cache (with the run that rendered it), or `rendered`,
 * with why it was not reused: `miss` (not in the cache), `rejected` (an entry failed its check), `bypassed` (the
 * render asked for `cache: false`), `off` (render.clipCache.enabled is false) or `not-cacheable` (the engine does not
 * declare repeatable output, or this clip was not).
 */
export interface SceneCacheInfo {
  status: 'rendered' | 'reused';
  reason?: 'miss' | 'rejected' | 'bypassed' | 'off' | 'not-cacheable';
  /** The clip key (a SHA-256), when the engine is cacheable. */
  key?: string;
  /** reused: the render that made the clip, and how long its engine took. */
  sourceRunId?: string;
  renderMillis?: number;
}

export interface RenderPipelineResult {
  runId: string;
  dir: string;
  outputFile: string;
  manifestFile: string;
  /** null for audio-only formats. */
  posterFile: string | null;
  durationSeconds: number;
  frames: number;
  width: number;
  height: number;
  /** Frames per second as a number (29.97002997 for NTSC 29.97). */
  fps: number;
  /** The exact rate ffprobe reports (r_frame_rate), e.g. "30000/1001". */
  frameRate: string;
}

/** One rendered scene clip, as recorded in the render manifest. */
export interface SceneClip {
  sceneId: string;
  file: string;
  frames: number;
  engine: string;
  template: string | null;
  startFrame: number;
  /** A chunk of a long scene (render fan-out, D-097): its first and last frame within the scene; `frames` and `startFrame` are the chunk's. */
  frameRange?: [number, number];
  engineVersion: string;
  browserVersion?: string;
  millis: number;
  /** The text overflow samples of this clip (ClipResult.text), when its engine took them. */
  text?: ClipTextCheck;
  /** The template's holds by design (ClipResult.holds, #972), in seconds from the scene's start. */
  holds?: SceneHold[];
  /** Rendered or reused from the scene clip cache (#351). */
  cache?: SceneCacheInfo;
  /** Set by renderSceneClip when the engine said this clip is not repeatable (ClipResult.cacheable false); never stored. */
  uncacheable?: true;
}

/** What renderSceneClip needs: one scene of the timeline, rendered to `out` at `output`. */
export interface SceneRenderInput extends Pick<RenderPipelineInput, 'runId' | 'theme' | 'assets' | 'registry' | 'tools' | 'cacheDir' | 'signal' | 'log' | 'telemetry'> {
  scene: TimelineScene;
  output: OutputSettings;
  out: string;
  workDir: string;
  /** Engine progress for this scene (or frame range). */
  progress(done: number, total: number): void;
  /** Only these frames of the scene, inclusive (a fan-out chunk; the engine must declare frame ranges). */
  frameRange?: readonly [number, number];
  /** brief.platform (safe areas, #287). */
  platform?: string;
  /** Keep a transparent background (#302): the engine must declare output.alpha; the clip is ProRes 4444 with alpha. */
  alpha?: boolean;
  /** Ask the engine for text overflow samples (EngineRenderContext.textCheck). */
  textCheck?: boolean;
  /** A draft nobody delivers: a preview or a QA re-render (EngineRenderContext.preview). */
  preview?: boolean;
}

/**
 * Render one scene with its engine and check the clip (size, fps, at least
 * the scene's frames; pixel format and exact count are normalised later).
 * Used by the single-worker pipeline and by fan-out units (D-097).
 */
export async function renderSceneClip(input: SceneRenderInput): Promise<SceneClip> {
  const { scene, output, out, workDir, tools, log } = input;
  const { tracer, meter } = input.telemetry ?? NOOP_TELEMETRY;
  const metrics = coreInstruments(meter);
  const engine = input.registry.engine(scene.engine);
  const range = input.frameRange;
  const stage = `render:${scene.id}${range ? `[${range[0]}-${range[1]}]` : ''}`;
  if (range) {
    if (!engine.capabilities?.().frameRanges) throw new PipelineError(stage, `engine "${scene.engine}" does not render frame ranges`);
    if (input.alpha) throw new PipelineError(stage, 'a frame range cannot keep alpha (renders with alpha run on one worker)');
    if (!Number.isInteger(range[0]) || !Number.isInteger(range[1]) || range[0] < 0 || range[1] < range[0] || range[1] >= scene.durationFrames) {
      throw new PipelineError(stage, `frame range ${range[0]}-${range[1]} is not inside the scene's ${scene.durationFrames} frames`);
    }
  }
  if (input.alpha && engine.capabilities?.().output?.alpha !== true) throw new PipelineError(stage, `engine "${scene.engine}" cannot render a transparent background`);
  const frames = range ? range[1] - range[0] + 1 : scene.durationFrames;
  await mkdir(workDir, { recursive: true });
  // A cancel can land while the line above awaits: never hand an engine a signal that is already aborted (an engine
  // that only listens for the abort event would never hear it and run until the render timeout; #345).
  if (input.signal.aborted) throw new PipelineError(stage, 'cancelled');
  log(`${stage}: ${scene.engine}/${scene.template ?? 'html'} ${frames} frames${range ? ` (frames ${range[0]}-${range[1]} of ${scene.durationFrames})` : ''} at ${output.width}x${output.height}`);
  const engineAttrs = { 'renderweld.engine': scene.engine };
  const sceneStarted = Date.now();
  const res = await withSpan(
    tracer,
    `engine.render ${scene.engine}`,
    {
      ...engineAttrs,
      'renderweld.render.id': input.runId,
      'renderweld.scene.id': scene.id,
      'renderweld.scene.template': scene.template ?? 'html',
      'renderweld.scene.frames': frames,
      'renderweld.output.width': output.width,
      'renderweld.output.height': output.height,
      'renderweld.output.fps': fpsValue(output.fps),
    },
    () =>
      engine.render(toRenderScene(scene), {
        output,
        theme: input.theme,
        ...(input.platform ? { platform: input.platform } : {}),
        out,
        workDir,
        cacheDir: input.cacheDir,
        tools,
        assets: input.assets,
        signal: input.signal,
        log,
        progress: input.progress,
        ...(range ? { frameRange: [range[0], range[1]] as const } : {}),
        ...(input.alpha ? { alpha: true } : {}),
        ...(input.textCheck ? { textCheck: true } : {}),
        ...(input.preview ? { preview: true } : {}),
      })
  ).catch((e) => {
    metrics.sceneDuration.record((Date.now() - sceneStarted) / 1000, { ...engineAttrs, 'renderweld.outcome': 'error' });
    throw e;
  });
  const sceneSeconds = (Date.now() - sceneStarted) / 1000;
  metrics.sceneDuration.record(sceneSeconds, { ...engineAttrs, 'renderweld.outcome': 'ok' });
  metrics.framesRendered.add(frames, engineAttrs);
  if (sceneSeconds > 0) metrics.renderFps.record(frames / sceneSeconds, engineAttrs);
  await checkClip(input, stage, frames);
  log(`${stage}: done in ${(res.millis / 1000).toFixed(1)}s`);
  await rm(workDir, { recursive: true, force: true });
  return {
    sceneId: scene.id,
    file: out,
    frames,
    engine: scene.engine,
    template: scene.template ?? null,
    startFrame: scene.startFrame + (range ? range[0] : 0),
    ...(range ? { frameRange: [range[0], range[1]] as [number, number] } : {}),
    engineVersion: res.engineVersion,
    ...(res.browserVersion ? { browserVersion: res.browserVersion } : {}),
    millis: res.millis,
    ...(input.textCheck && res.text ? { text: res.text } : {}),
    ...(res.holds?.length ? { holds: res.holds } : {}),
    ...(res.cacheable === false ? { uncacheable: true as const } : {}),
  };
}

/** Probe a scene clip: size, fps and at least its frames (pixel format and exact count are normalised later). */
async function checkClip(input: SceneRenderInput, stage: string, frames: number): Promise<void> {
  const { tracer } = input.telemetry ?? NOOP_TELEMETRY;
  const info = await withSpan(tracer, 'ffprobe clip', { 'renderweld.render.id': input.runId }, () => probe(input.tools.ffprobe, input.out));
  const problems = checkExpectation(info, {
    width: input.output.width,
    height: input.output.height,
    fps: input.output.fps,
    frames,
    ...(input.alpha ? { videoCodec: 'prores' } : {}),
  }).filter((p) => !p.startsWith('pixel format') && !p.startsWith('frame count')); // normalised during assembly
  if (input.alpha && !info.pixelFormat.startsWith('yuva')) problems.push(`clip has pixel format ${info.pixelFormat}, expected one with alpha (ProRes 4444)`);
  if (info.frames < frames) problems.push(`clip has ${info.frames} frames, needs ${frames}`);
  if (problems.length) throw new PipelineError(stage, problems.join('; '));
}

/**
 * One scene clip through the scene clip cache (#351, D-161): copied from the cache when an entry with the scene's
 * key passes its checks, else rendered by renderSceneClip and kept. The render and fan-out units use it; the seek
 * check does not (it compares a fresh render with the video). Cache errors never fail the render.
 */
export async function sceneClip(input: SceneRenderInput, use: ClipCacheUse | undefined): Promise<SceneClip> {
  const metrics = coreInstruments((input.telemetry ?? NOOP_TELEMETRY).meter);
  const attrs = { 'renderweld.engine': input.scene.engine };
  const range = input.frameRange;
  const stage = `render:${input.scene.id}${range ? `[${range[0]}-${range[1]}]` : ''}`;
  const render = async (cache: SceneCacheInfo): Promise<SceneClip & { cacheable: boolean }> => {
    const { uncacheable, ...clip } = await renderSceneClip(input);
    const info: SceneCacheInfo = uncacheable ? { ...cache, reason: 'not-cacheable' } : cache;
    metrics.clipCache.add(1, { ...attrs, 'renderweld.outcome': info.reason ?? 'miss' });
    return { ...clip, cache: info, cacheable: !uncacheable };
  };
  const strip = ({ cacheable: _c, ...clip }: SceneClip & { cacheable: boolean }): SceneClip => clip;
  if (!use) return strip(await render({ status: 'rendered', reason: 'off' }));
  const identity = input.registry.engine(input.scene.engine).cacheIdentity?.();
  if (!identity) return strip(await render({ status: 'rendered', reason: 'not-cacheable' }));
  const key = clipKey({
    workspaceId: use.workspaceId,
    scene: input.scene,
    output: input.output,
    theme: input.theme,
    ...(input.platform ? { platform: input.platform } : {}),
    ...(range ? { frameRange: range } : {}),
    ...(input.alpha ? { alpha: true } : {}),
    ...(input.textCheck ? { textCheck: true } : {}),
    ...(input.preview ? { preview: true } : {}),
    engine: { id: input.scene.engine, identity },
    assets: await sceneAssetHashes(input.scene, input.theme, input.assets),
    environment: clipEnvironment(input.tools, use.serverVersion),
  });
  const frames = range ? range[1] - range[0] + 1 : input.scene.durationFrames;
  let reason: SceneCacheInfo['reason'] = use.read ? 'miss' : 'bypassed';
  if (use.read) {
    const started = Date.now();
    await mkdir(dirname(input.out), { recursive: true });
    const hit = await use.cache.get(key, use.workspaceId, input.out, input.log).catch((e: Error) => {
      input.log(`clip cache: lookup failed (${e.message}); rendering`);
      return 'rejected' as const;
    });
    if (hit && hit !== 'rejected') {
      try {
        await checkClip(input, stage, frames);
        metrics.clipCache.add(1, { ...attrs, 'renderweld.outcome': 'hit' });
        input.progress(frames, frames);
        input.log(`${stage}: reused from the clip cache (rendered by ${hit.source.runId}, key ${key.slice(0, 12)})`);
        const { text, browserVersion, ...c } = hit.clip;
        return {
          ...c,
          file: input.out,
          frames,
          startFrame: input.scene.startFrame + (range ? range[0] : 0),
          ...(range ? { frameRange: [range[0], range[1]] as [number, number] } : {}),
          ...(browserVersion ? { browserVersion } : {}),
          millis: Date.now() - started,
          ...(input.textCheck && text ? { text } : {}),
          cache: { status: 'reused', key, sourceRunId: hit.source.runId, renderMillis: hit.source.renderMillis },
        };
      } catch (e) {
        input.log(`clip cache: entry ${key.slice(0, 12)} is not a clip of this scene (${(e as Error).message}); rendering`);
        reason = 'rejected';
      }
    } else if (hit === 'rejected') reason = 'rejected';
  }
  const clip = await render({ status: 'rendered', reason, key });
  if (clip.cacheable) {
    const { text, browserVersion, frameRange, holds } = clip;
    await use.cache
      .put(key, use.workspaceId, clip.file, {
        clip: { sceneId: clip.sceneId, frames: clip.frames, engine: clip.engine, template: clip.template, engineVersion: clip.engineVersion, ...(browserVersion ? { browserVersion } : {}), ...(frameRange ? { frameRange } : {}), ...(text ? { text } : {}), ...(holds?.length ? { holds } : {}) },
        runId: input.runId,
        projectId: use.projectId,
        renderMillis: clip.millis,
      }, input.log)
      .catch((e: Error) => input.log(`clip cache: the clip of scene "${clip.sceneId}" could not be kept (${e.message})`));
  }
  return strip(clip);
}

/**
 * The clips as assemble() takes them, with each scene's transition (#119) on the clip that starts the scene, when the
 * clip before it is the previous scene's end (a preview of some scenes cuts between scenes that are not neighbours).
 * A fade to "theme" takes the theme's background colour.
 */
export function clipsWithTransitions(project: Project, clips: SceneClip[], themeBackground: string): Array<SceneClip & { transitionIn?: ClipTransition }> {
  const scenes = new Map(timeline(project).map((s) => [s.id, s]));
  return clips.map((c, i) => {
    const t = scenes.get(c.sceneId)?.transition;
    const prev = clips[i - 1];
    if (!t || (c.frameRange && c.frameRange[0] !== 0) || !prev || prev.startFrame + prev.frames !== c.startFrame) return c;
    return { ...c, transitionIn: { ...t, color: transitionColorHex(t.color, themeBackground) } };
  });
}

const even = (n: number) => Math.max(16, Math.round(n / 2) * 2);

/** Output settings for a preview: same fps, scaled size (even dimensions). */
export function scaledOutput(o: OutputSettings, scale = 1): OutputSettings {
  if (scale >= 1) return o;
  return { ...o, width: even(o.width * scale), height: even(o.height * scale) };
}

/**
 * The render pipeline: per-scene engine render → probe each clip → assemble
 * with music/voice/sfx → probe and decode the result → poster frame → render
 * manifest. Everything is written into `renders/.tmp-<runId>` and renamed to
 * `renders/<runId>` only when every check passed, so a failed or cancelled
 * run never replaces or corrupts a good output.
 */
export async function runRenderPipeline(input: RenderPipelineInput): Promise<RenderPipelineResult> {
  const { project, signal } = input;
  const output = scaledOutput(project.output, input.scale);
  const all = timeline(project);
  const scenes = input.sceneIds?.length ? all.filter((s) => input.sceneIds!.includes(s.id)) : all;
  if (scenes.length === 0) throw new PipelineError('setup', 'no scenes to render');

  const tmp = join(input.rendersDir, `.tmp-${input.runId}`);
  const finalDir = join(input.rendersDir, input.runId);
  // A worker that died mid-render (database queue, D-075) may have left this run's temp directory behind.
  await rm(tmp, { recursive: true, force: true });
  await mkdir(join(tmp, 'clips'), { recursive: true });
  const started = Date.now();
  // Output format (#302). Previews are always H.264 MP4 (quick review), whatever the manifest asks for.
  const spec = input.kind === 'preview' ? MP4_SPEC : formatSpec(project.output);

  try {
    // Audio only (m4a, wav): no scene is rendered; the mix covers the whole timeline.
    if (isAudioOnly(spec)) return await finishRender({ input, tmp, finalDir, clips: [], fullTimeline: scenes.length === all.length, output, started, spec, audioOnlyFrames: scenes.reduce((n, s) => n + s.durationFrames, 0) });
    const totalSceneFrames = scenes.reduce((n, s) => n + s.durationFrames, 0);
    let framesBefore = 0;
    const clips: SceneClip[] = [];

    for (const [i, scene] of scenes.entries()) {
      if (signal.aborted) throw new PipelineError('render', 'cancelled');
      const stage = `render:${scene.id}`;
      const out = join(tmp, 'clips', `${String(i + 1).padStart(2, '0')}-${scene.id}.${spec.alpha ? 'mov' : 'mp4'}`);
      input.progress(stage, (0.85 * framesBefore) / totalSceneFrames, `scene ${i + 1}/${scenes.length}`);
      clips.push(
        await sceneClip({
          ...input,
          scene,
          output,
          ...(project.brief?.platform ? { platform: project.brief.platform } : {}),
          out,
          ...(spec.alpha ? { alpha: true } : {}),
          ...(textCheckOn(input.videoQa) ? { textCheck: true } : {}),
          ...(input.kind === 'preview' ? { preview: true } : {}),
          workDir: join(tmp, 'work', scene.id),
          progress: (done, total) =>
            input.progress(stage, (0.85 * (framesBefore + Math.min(done, total))) / totalSceneFrames, `scene ${i + 1}/${scenes.length}: ${done}/${total} frames`),
        }, input.clipCache)
      );
      framesBefore += scene.durationFrames;
    }
    return await finishRender({ input, tmp, finalDir, clips, fullTimeline: scenes.length === all.length, output, started, spec });
  } catch (e) {
    await rm(tmp, { recursive: true, force: true });
    throw e;
  }
}

/** The assembled-and-committed half of a render: inputs from the scene clips onwards. */
export interface FinishRenderInput {
  input: RenderPipelineInput;
  /** The run's working directory; renamed to `finalDir` when every check passed. */
  tmp: string;
  finalDir: string;
  /** Scene clips in timeline order (files inside `tmp`). */
  clips: SceneClip[];
  /** Every scene of the project (audio is mixed only then). */
  fullTimeline: boolean;
  output: OutputSettings;
  started: number;
  /**
   * Render fan-out (D-097): the clips are normalised to the final encoding, so
   * join them with the concat demuxer and stream copy (no re-encode) and check
   * the joined timestamps and A/V durations too. Unset: assemble() re-encodes.
   */
  streamCopy?: boolean;
  /** Output format (#302); default H.264 MP4. Other formats never use streamCopy. */
  spec?: FormatSpec;
  /** Audio-only formats: the timeline's frames (there are no clips). */
  audioOnlyFrames?: number;
}

/**
 * The contact sheet stored with every render and preview (#379, render.contactSheet.*): get_frames' automatic
 * selection (or one frame every N seconds) from the assembled picture, labelled, as one JPEG under 1 MB. Made here so
 * an agent, a reviewer or the dashboard sees every scene and both sides of every cut without asking for it.
 */
async function storeContactSheet(f: { input: RenderPipelineInput; settings: ContactSheetSettings; video: string; out: string; output: OutputSettings; clips: SceneClip[]; frames: number }): Promise<ContactSheetManifest> {
  const { settings, output } = f;
  const plan = planContactSheet(settings, { frames: f.frames, fps: fpsValue(output.fps), scenes: sceneSpans(f.clips) });
  const overlay = settings.overlay === 'safe' ? safeAreaInsets(output.width, output.height, f.input.project.brief?.platform).content : undefined;
  const r = await framesImageWithinBudget({ ffmpeg: f.input.tools.ffmpeg, input: f.video, frameRate: fpsArg(output.fps), width: output.width, height: output.height, tiles: plan.tiles, tileWidth: settings.width, overlay, layout: 'sheet', out: f.out, signal: f.input.signal });
  return {
    file: CONTACT_SHEET_FILE,
    mode: plan.mode === 'every' ? 'every' : 'auto',
    ...(plan.everySeconds !== undefined ? { everySeconds: plan.everySeconds } : {}),
    overlay: settings.overlay,
    tileWidth: r.tileWidth,
    tileHeight: r.tileHeight,
    columns: r.columns,
    rows: r.rows,
    labels: r.labels,
    bytes: r.bytes[0]!,
    tiles: plan.tiles,
    ...(plan.omitted.length ? { omitted: plan.omitted } : {}),
  };
}

/**
 * The seek check (#294): render a few frames again on their own (the engine starts at the frame, as a chunk of a split
 * scene does) and compare each with the same frame of the finished video. A frame that cannot be rendered or read is
 * recorded with its error; the render itself goes on.
 */
async function checkSeek(f: { input: RenderPipelineInput; clips: SceneClip[]; output: OutputSettings; tmp: string; video: string; count: number }): Promise<SeekResult[]> {
  const { input, output } = f;
  const samples = seekSamples(f.clips, (engine) => input.registry.engine(engine).capabilities?.().frameRanges === true, f.count);
  if (!samples.length) return [];
  const scenes = new Map(timeline(input.project).map((s) => [s.id, s]));
  const fps = fpsValue(output.fps);
  const dir = join(f.tmp, 'work', 'seek');
  const results: SeekResult[] = [];
  try {
    for (const s of samples) {
      if (input.signal.aborted) throw new PipelineError('qa:seek', 'cancelled');
      const seconds = Math.round((s.timelineFrame / fps) * 1000) / 1000;
      const out = join(dir, `${s.sceneId}-f${s.sceneFrame}.mp4`);
      try {
        const clip = await renderSceneClip({
          ...input,
          scene: scenes.get(s.sceneId)!,
          output,
          ...(input.project.brief?.platform ? { platform: input.project.brief.platform } : {}),
          out,
          workDir: join(dir, `work-${s.sceneId}-f${s.sceneFrame}`),
          progress: () => undefined,
          frameRange: [s.sceneFrame, s.sceneFrame],
          preview: true, // a QA sample of one frame, never delivered
        });
        const [full, alone] = await Promise.all([
          frameGrid({ ffmpeg: input.tools.ffmpeg, input: f.video, frame: s.timelineFrame, fps, signal: input.signal }),
          frameGrid({ ffmpeg: input.tools.ffmpeg, input: out, frame: 0, fps, signal: input.signal }),
        ]);
        const diff = gridDifference(full, alone);
        input.log(`seek check: frame ${s.sceneFrame} of scene "${s.sceneId}" alone vs in the video: up to ${diff.maxDiff} levels apart (mean ${diff.meanDiff})`);
        results.push({ ...s, seconds, ...diff, renderMillis: clip.millis });
      } catch (e) {
        if (input.signal.aborted) throw e;
        const message = (e as Error).message.split('\n')[0]!.slice(0, 300);
        input.log(`seek check: frame ${s.sceneFrame} of scene "${s.sceneId}" could not be checked: ${message}`);
        results.push({ ...s, seconds, error: message });
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  return results;
}

/**
 * Assemble the clips with music/voice/sfx → probe and decode the result →
 * poster frame → render manifest (last) → rename `tmp` to `finalDir`. Shared
 * by the single-worker pipeline and the fan-out join (D-097). Leaves `tmp` in
 * place on failure (the caller removes it).
 */
export async function finishRender(f: FinishRenderInput): Promise<RenderPipelineResult> {
  const { input, tmp, finalDir, clips, fullTimeline, output, started } = f;
  const { project, tools, signal, log } = input;
  const { tracer } = input.telemetry ?? NOOP_TELEMETRY;
  const ffmpegSpan = <T>(name: string, fn: () => Promise<T>) => withSpan(tracer, name, { 'renderweld.render.id': input.runId }, fn);
  const rel = (p: string) => relative(tmp, p).split(sep).join('/');
  // Output format (#302): H.264 MP4 keeps the path below; others assemble a master with their encoder.
  const spec = f.spec ?? MP4_SPEC;
  const mp4 = spec.format === 'mp4';
  if (!mp4 && f.streamCopy) throw new PipelineError('assemble', 'only H.264 MP4 renders are joined by stream copy');
  const fmt = mp4 ? null : planFor(spec, await encodersOf(tools.ffmpeg));
  const outName = fmt?.file ?? 'final.mp4';
  const audioOnly = fmt?.kind === 'audio';

  // Audio (#301): one mix over the whole timeline, normalised, before assembly. Previews of a scene subset use silence.
  // GIF and PNG sequences carry no audio, so there is no mix (and no A/V or loudness check) for them.
  const totalFrames = audioOnly ? (f.audioOnlyFrames ?? 0) : clips.reduce((n, c) => n + c.frames, 0);
  const totalSeconds = framesToSeconds(totalFrames, output.fps);
  const audioPlan = resolveAudioPlan(project, input.audio, input.audioDefaults);
  input.progress('audio', 0.86);
  const audio = await ffmpegSpan('ffmpeg audio', () =>
    audioPass({ project, output, fullTimeline, totalSeconds, assets: input.assets, plan: audioPlan, tools, workDir: join(tmp, 'work', 'audio'), signal, log, ...(fmt && !fmt.audio ? { formatWithoutAudio: spec.format } : {}) })
  );
  if (audioOnly && audio.noAudio) {
    throw new PipelineError('audio', `a muted ${spec.format} render with render.audio.mutedTrack "none" has nothing to write; unmute it, or set render.audio.mutedTrack to "silent"`);
  }
  const { music, voice, sfx } = audio.manifest;
  const audioArgs = audio.noAudio ? { noAudio: true } : { audioFile: audio.file };

  input.progress('assemble', 0.87);
  const finalTmp = join(tmp, fmt?.master?.file ?? outName);
  // Transitions (#119) are made in the assembly graph: a fan-out join with one re-encodes the whole picture from the
  // units' clips instead of copying them (the engines still render in parallel; D-1xx in docs/DECISIONS.md).
  const assembleClips = clipsWithTransitions(project, clips, input.theme.colors.background);
  const transitions = assembleClips.filter((c) => c.transitionIn).length;
  const streamCopy = f.streamCopy && transitions === 0;
  if (f.streamCopy && !streamCopy) log(`join: ${transitions} scene transition(s); re-encoding with the filter graph instead of stream copy`);
  log(`${streamCopy ? 'join (concat, video stream copy)' : 'assemble'}: ${clips.length} clips${transitions ? ` with ${transitions} transition(s)` : ''}${music ? ' + music' : ''}${voice ? ' + voice' : ''}${sfx.length ? ` + ${sfx.length} sfx` : ''}`);
  const assembled = await ffmpegSpan(streamCopy ? 'ffmpeg join' : 'ffmpeg assemble', async () => fmt && !fmt.master
    ? { totalFrames, ...(await encodeAudioOnly({ ffmpeg: tools.ffmpeg, input: audio.file!, out: finalTmp, seconds: totalSeconds, codecArgs: spec.codec === 'aac' ? ['-c:a', 'aac', '-b:a', `${formatSettings().aacKbps}k`] : ['-c:a', 'pcm_s16le'], signal })) }
    : streamCopy
    ? concatClips({ ffmpeg: tools.ffmpeg, clips, out: finalTmp, fps: output.fps, listFile: join(tmp, 'concat.txt'), ...audioArgs, signal })
    : assemble({
    ffmpeg: tools.ffmpeg,
    ffprobe: tools.ffprobe,
    clips: assembleClips,
    out: finalTmp,
    width: output.width,
    height: output.height,
    fps: output.fps,
    ...audioArgs,
    ...(fmt?.master ? { encoding: fmt.master } : {}),
    signal,
  }));

  // Captions (#300, D-107): sidecars next to final.mp4, and the libass burn-in pass over the assembled file.
  input.progress('captions', 0.9);
  const captions = await ffmpegSpan('captions', () =>
    captionPass(
      {
        project,
        assets: input.assets,
        theme: input.theme,
        output,
        ...(input.captionsMode ? { modeOverride: input.captionsMode } : {}),
        ...(input.captionsDefault ? { defaultMode: input.captionsDefault } : {}),
        ...(fullTimeline ? {} : { subset: clips }),
        durationSeconds: framesToSeconds(assembled.totalFrames, output.fps),
        dir: tmp,
        workDir: join(tmp, 'work', 'captions'),
        ...(fmt ? { encoding: fmt.master ? { video: fmt.master.video, alpha: spec.alpha } : null } : {}),
        tools,
        signal,
        log,
      },
      finalTmp
    )
  );

  // Picture checks (#294, render.qa.*): frozen and black stretches, on every frame of the assembled picture (the
  // MP4, or the master the other formats are packaged from). Audio-only output has no picture.
  const qa = input.videoQa ?? VIDEO_QA_DEFAULTS;
  // Gates set to fail that the render missed: the render still finishes and is committed for inspection (#294).
  const qaFailures: QaFailure[] = [];
  let videoQa: VideoQaManifest | undefined;
  if (qa.video !== 'off' && !audioOnly) {
    const blackSeconds = spec.alpha ? 0 : qa.blackSeconds;
    // The loop seam is measured only on the whole timeline of a project marked output.loop (a preview is not the loop).
    const loop = project.output.loop === true && fullTimeline;
    const lowMotionSeconds = qa.lowMotionSeconds ?? VIDEO_QA_DEFAULTS.lowMotionSeconds;
    const motionFloor = qa.motionFloor ?? VIDEO_QA_DEFAULTS.motionFloor;
    const measured = await ffmpegSpan('ffmpeg picture check', () =>
      detectVideoIssues({
        ffmpeg: tools.ffmpeg,
        input: finalTmp,
        durationSeconds: framesToSeconds(assembled.totalFrames, output.fps),
        freezeSeconds: qa.freezeSeconds,
        blackSeconds,
        flashFps: fpsValue(output.fps),
        motion: { fps: fpsValue(output.fps), floor: motionFloor, lowSeconds: lowMotionSeconds, loop },
        signal,
      })
    );
    const lows = measured.motion ? lowMotionOutsideFreezes(measured.motion.lows, measured.freezes, lowMotionSeconds) : [];
    // The seek check renders frames again, so it runs on renders only (a preview is about speed) and never with alpha.
    const seekFrames = qa.seekFrames ?? VIDEO_QA_DEFAULTS.seekFrames;
    const seeks = input.kind === 'render' && !spec.alpha && seekFrames > 0 ? await ffmpegSpan('seek check', () => checkSeek({ input, clips, output, tmp, video: finalTmp, count: seekFrames })) : undefined;
    // Text overflow (#386): the samples the DOM engines took while rendering, joined into runs on the timeline.
    const text = textCheckOn(qa) ? textQa(clips, fpsValue(output.fps), qa.textSeconds ?? VIDEO_QA_DEFAULTS.textSeconds) : undefined;
    // Missing glyphs (#303): found by the DOM engines with the text samples, and by libass in burned captions.
    const glyphs = glyphQa(textCheckOn(qa) ? clips : clips.map(({ text: _t, ...c }) => c), fpsValue(output.fps), captions);
    // Deliberate stills (scene qa.hold, #294): measured, but neither frozen nor barely-moving pictures there are issues.
    // Holds a template reports (#972) count the same way for a still that starts once its entrance has moved.
    const times = sceneTimes(clips, fpsValue(output.fps));
    const holdIds = new Set(project.scenes.filter((s) => s.qa?.hold).map((s) => s.id));
    const holes = times.filter((t) => holdIds.has(t.sceneId));
    const templateHolds = templateHoldsOnTimeline(clips, times);
    const declared = [...holes.map((h) => ({ ...h, sceneStart: h.start, kind: 'scene' as const })), ...templateHolds];
    const issues = videoQaIssues(
      {
        ...measured,
        freezes: outsideDeclaredHolds(measured.freezes, declared, qa.freezeSeconds),
        lows: outsideDeclaredHolds(lows, declared, lowMotionSeconds),
        loop: measured.motion?.loop,
        ...(seeks ? { seeks } : {}),
        ...(text ? { texts: text.runs } : {}),
        glyphs: glyphs.findings,
      },
      times,
      qa.video === 'fail' ? 'error' : 'warning'
    );
    for (const i of issues) log(`picture qa (${i.severity}): ${i.message}`);
    if (qa.video === 'fail') qaFailures.push(...issues.map((i): QaFailure => ({ gate: 'video', rule: i.rule, message: i.message })));
    videoQa = {
      mode: qa.video,
      thresholds: { freezeSeconds: qa.freezeSeconds, blackSeconds: blackSeconds || null },
      freezes: measured.freezes,
      blacks: measured.blacks,
      flashes: measured.flashes,
      ...(measured.motion
        ? { motion: { floor: motionFloor, lowSeconds: lowMotionSeconds, energyPerSecond: measured.motion.energyPerSecond, lows, ...(measured.motion.loop ? { loop: measured.motion.loop } : {}) } }
        : {}),
      ...(seeks?.length ? { seek: { grid: SEEK_GRID, maxDiff: SEEK_MAX_DIFF, frames: seeks } } : {}),
      ...(text ? { text } : {}),
      glyphs,
      ...(holes.length ? { holds: holes.map((h) => h.sceneId) } : {}),
      ...(templateHolds.length ? { templateHolds: templateHolds.map((h) => ({ sceneId: h.sceneId, startSeconds: h.start, endSeconds: h.end })) } : {}),
      issues,
    };
  }
  const pictureCheck = (rule: VideoQaIssue['rule'], ran: boolean) => (!videoQa || !ran ? 'skipped' : videoQa.issues.some((i) => i.rule === rule) ? (qa.video === 'fail' ? 'fail' : 'warn') : 'pass');

  input.progress('validate', 0.93);
  let info: { width: number; height: number; fps: number; frameRate: string; frames: number; durationSeconds: number } & Record<string, unknown>;
  let formatChecks: Record<string, string> | null = null;
  let packaging: string[] | undefined;
  let outputTmp = finalTmp;
  // The poster (#312, render.poster.*): one frame of the finished picture, chosen on the timeline.
  const posterSettings = input.poster ?? POSTER_DEFAULTS;
  const posterName = posterFile(posterSettings.format);
  let poster: string | null = join(tmp, posterName);
  let posterInfo: PosterManifest | undefined;
  const fpsNum = fpsValue(output.fps);
  const posterAt = posterTime(posterSettings, clips, fpsNum, assembled.totalFrames);
  const makePoster = async (from: string, o: { frames?: number; vp9Alpha?: boolean } = {}) => {
    // A GIF has its own frame rate: the same time on its frames.
    const frames = o.frames ?? assembled.totalFrames;
    const rate = o.frames === undefined ? fpsNum : (frames * fpsNum) / Math.max(1, assembled.totalFrames);
    const f = Math.min(frames - 1, Math.max(0, Math.round(posterAt.seconds * rate)));
    await ffmpegSpan('ffmpeg poster', () =>
      run(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-y', ...(o.vp9Alpha ? ['-c:v', 'libvpx-vp9'] : []), '-i', from, '-vf', posterFilter(f, posterSettings.width, output.width), '-frames:v', '1', ...(posterSettings.format === 'jpg' ? ['-q:v', '2'] : []), poster!], 'poster')
    );
    const p = await probe(tools.ffprobe, poster!);
    posterInfo = { file: posterName, select: posterSettings.select, reason: posterAt.reason, atSeconds: Math.round(posterAt.seconds * 1000) / 1000, frame: f, width: p.width, height: p.height, bytes: (await stat(poster!)).size };
    posterFrame = f;
  };
  let posterFrame = 0;
  // The stored contact sheet (#379), from the assembled picture at the timeline's frames: made before a GIF's or PNG
  // zip's master is removed. A sheet that cannot be made is logged and left out; it never fails the render.
  const sheetSettings = input.contactSheet ?? CONTACT_SHEET_DEFAULTS;
  let contactSheet: ContactSheetManifest | undefined;
  const makeContactSheet = async () => {
    if (sheetSettings.select === 'off' || audioOnly) return;
    try {
      contactSheet = await ffmpegSpan('ffmpeg contact sheet', () =>
        storeContactSheet({ input, settings: sheetSettings, video: finalTmp, out: join(tmp, CONTACT_SHEET_FILE), output, clips, frames: assembled.totalFrames })
      );
      log(`contact sheet: ${contactSheet.tiles.length} frames, ${contactSheet.columns}x${contactSheet.rows} tiles of ${contactSheet.tileWidth}x${contactSheet.tileHeight}, ${contactSheet.bytes} bytes`);
    } catch (e) {
      if (signal.aborted) throw e;
      await rm(join(tmp, CONTACT_SHEET_FILE), { force: true });
      log(`contact sheet left out: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const problems: string[] = [];
  if (fmt) {
    // Other formats (#302): GIF / PNG zip from the master, then the format's own checks.
    const geometry = { width: output.width, height: output.height, fps: output.fps, frames: assembled.totalFrames };
    const pkg = await ffmpegSpan('ffmpeg package', () => packageFormat({ plan: fmt, tools, master: finalTmp, dir: tmp, workDir: join(tmp, 'work', 'format'), ...geometry, signal }));
    outputTmp = pkg.file;
    packaging = pkg.args;
    await mkdir(join(tmp, 'work', 'format'), { recursive: true });
    const fc = await ffmpegSpan('ffprobe output', () => checkFormatOutput({ plan: fmt, tools, pkg, workDir: join(tmp, 'work', 'format'), ...geometry, audio: !audio.noAudio, gifMaxBytes: input.gifMaxBytes ?? 0 }));
    problems.push(...fc.problems);
    info = fc.info;
    formatChecks = fc.checks;
    // The poster (render.poster.*); a GIF's frames are its own; VP9 alpha needs libvpx to decode its alpha.
    if (fmt.kind === 'audio') poster = null;
    else await makePoster(fmt.kind === 'image-sequence' ? finalTmp : outputTmp, { ...(fmt.kind === 'animation' ? { frames: pkg.frames } : {}), vp9Alpha: spec.codec === 'vp9' && spec.alpha });
    await makeContactSheet();
    if (fmt.master && !fmt.master.final) await rm(finalTmp, { force: true });
  } else {
    const probed = await ffmpegSpan('ffprobe output', () => probe(tools.ffprobe, finalTmp));
    info = { ...probed };
    problems.push(
      ...checkExpectation(probed, {
        width: output.width,
        height: output.height,
        fps: output.fps,
        frames: assembled.totalFrames,
        audio: !audio.noAudio,
        // r_frame_rate exactly the manifest's rate (30000/1001, not 2997/100; #302).
        exactRate: true,
      })
    );
    const expectedSeconds = framesToSeconds(assembled.totalFrames, output.fps);
    if (Math.abs(probed.durationSeconds - expectedSeconds) > 1 / fpsValue(output.fps) + 0.001) {
      problems.push(`duration is ${probed.durationSeconds}s, expected ${expectedSeconds}s`);
    }
    if (!audio.noAudio && probed.audioCodec !== 'aac') problems.push(`audio codec is ${probed.audioCodec}, expected aac`);
    if (f.streamCopy) {
      // A stream-copy join: every frame exactly once, one frame apart (no duplicated or missing frame at a boundary), and audio as long as video.
      problems.push(...(await ffmpegSpan('ffprobe timestamps', () => checkTimestamps(tools.ffprobe, finalTmp, assembled.totalFrames, output.fps))));
      const d = await avDurations(tools.ffprobe, finalTmp);
      if ((d.audio === null && !audio.noAudio) || (d.audio !== null && Math.abs(d.audio - expectedSeconds) > 0.05) || Math.abs(d.video - expectedSeconds) > 0.001) {
        problems.push(`A/V durations are ${d.video}s video / ${d.audio}s audio, expected ${expectedSeconds}s`);
      }
    }
    await ffmpegSpan('ffmpeg decode check', () => assertDecodable(tools.ffmpeg, finalTmp));
  }
  // Audio after the final encode: A/V sync (always a failure), loudness against the preset (render.audio.loudnessQa)
  // and masked sound effects (render.audio.sfxMaskingQa).
  // Formats without audio (GIF, PNG sequence) and muted renders without a track skip both; audio-only files have no
  // video to be in sync with, so only their loudness is checked.
  const audioQa = await ffmpegSpan('ffmpeg audio check', () => verifyAudio(tools, outputTmp, fpsValue(output.fps), audio.manifest, audioPlan.qa, signal, { sync: !audioOnly, sfxQa: audioPlan.sfxQa, durationSeconds: info.durationSeconds }));
  // A broken file (metadata, decode, A/V sync) fails as before and is not kept; a missed loudness or masking gate set
  // to fail is a quality failure: the render finishes and is kept.
  problems.push(...audioQa.syncProblems);
  if (problems.length) throw new PipelineError('validate:output', problems.join('; '));
  for (const issue of audioQa.manifest.qa?.issues ?? []) {
    if (issue.severity === 'fail') qaFailures.push({ gate: issue.rule.startsWith('sfx.') ? 'sfxMasking' : 'loudness', rule: issue.rule, message: issue.message });
  }
  for (const issue of audioQa.manifest.qa?.issues ?? []) log(`audio qa (${issue.severity}): ${issue.message}`);

  if (!fmt) {

    // The poster (render.poster.*: by default after the first scene's entrance), for agents and thumbnails.
    await makePoster(finalTmp);
    await makeContactSheet();
  }

  const engineVersions: Record<string, string> = {};
  for (const c of clips) engineVersions[c.engine] = c.engineVersion;
  const browsers = [...new Set(clips.map((c) => c.browserVersion).filter(Boolean))];
  const manifest = {
    renderId: input.runId,
    kind: input.kind,
    projectId: project.projectId,
    projectVersion: input.projectVersion,
    schemaVersion: SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    wallClockMillis: Date.now() - started,
    output: fmt ? { file: outName, ...(poster ? { poster: posterName, posterFrame } : {}), ...info } : { file: 'final.mp4', poster: posterName, posterFrame, ...info, encode: { ...encoderSettings(), ...h264Settings() } },
    ...(posterInfo ? { poster: posterInfo } : {}),
    scenes: clips.map(({ text: _text, ...c }) => ({ ...c, file: rel(c.file) })),
    audio: audioQa.manifest,
    theme: input.theme,
    versions: {
      server: input.serverVersion,
      node: process.version,
      ffmpeg: toolVersion(tools.ffmpeg),
      ffprobe: toolVersion(tools.ffprobe),
      engines: engineVersions,
      browser: browsers.length ? browsers : ['(not reported)'],
    },
    ...(packaging ? { ffmpegPackageArgs: packaging.map((arg) => (arg.startsWith(tmp) ? rel(arg) : arg)) } : {}),
    ffmpegAssembleArgs: assembled.args.map((arg) => (arg.startsWith(tmp) ? rel(arg) : arg.includes(sep) && arg.startsWith('/') ? '<asset>' : arg)),
    ...(captions ? { captions: { ...captions, ...(captions.burnArgs ? { burnArgs: captions.burnArgs.map((arg) => (arg.startsWith(tmp) ? rel(arg) : arg)) } : {}) } } : {}),
    checks: {
      ...(formatChecks ?? { metadata: 'pass', decode: 'pass', duration: 'pass', ...(f.streamCopy ? { timestamps: 'pass', avDuration: 'pass' } : {}) }),
      avSync: audio.noAudio || audioOnly ? 'skipped' : 'pass',
      ...audioChecks(audioQa.manifest),
      freeze: pictureCheck('video.freeze', true),
      black: pictureCheck('video.black', videoQa?.thresholds.blackSeconds != null),
      flash: pictureCheck('video.flash', true),
      motion: pictureCheck('video.motion', !!videoQa?.motion && videoQa.motion.lowSeconds > 0),
      loop: pictureCheck('video.loop', !!videoQa?.motion?.loop),
      seek: pictureCheck('video.seek', !!videoQa?.seek?.frames.some((s) => s.maxDiff !== undefined)),
      text: pictureCheck('video.text', !!videoQa?.text?.sampledScenes.length),
      glyphs: pictureCheck('text.missing_glyph', !!videoQa?.glyphs && (videoQa.glyphs.checkedScenes.length > 0 || videoQa.glyphs.captionsChecked)),
    },
    ...(videoQa ? { videoQa } : {}),
    ...(qaFailures.length ? { qaFailure: { failures: qaFailures } } : {}),
    ...(contactSheet ? { contactSheet } : {}),
    ...(f.streamCopy ? { join: { method: streamCopy ? 'concat demuxer, video stream copy' : 'filter graph, re-encoded (scene transitions)', clips: clips.length } } : {}),
    ...(transitions ? { transitions: assembleClips.flatMap((c) => (c.transitionIn ? [{ sceneId: c.sceneId, ...c.transitionIn }] : [])) } : {}),
    project,
  };
  await writeJsonAtomic(join(tmp, 'render-manifest.json'), manifest);
  await rm(join(tmp, 'work'), { recursive: true, force: true });

  if (signal.aborted) throw new PipelineError('render', 'cancelled');
  // Never overwrite: run ids are unique, and an existing dir is an error.
  if (await stat(finalDir).then(() => true, () => false)) {
    throw new PipelineError('finalize', `output directory already exists: ${input.runId}`);
  }
  await rename(tmp, finalDir);
  if (qaFailures.length) {
    log(`quality checks set to fail were missed; the render is kept for inspection: ${qaFailures.map((x) => `${x.gate} (${x.rule})`).join(', ')}`);
    throw new QaFailedError(input.runId, finalDir, qaFailures);
  }
  input.progress('done', 1);
  log(`done: ${info.width}x${info.height} @ ${info.fps}fps, ${info.frames} frames, ${info.durationSeconds}s`);
  return {
    runId: input.runId,
    dir: finalDir,
    outputFile: join(finalDir, relative(tmp, outputTmp)),
    manifestFile: join(finalDir, 'render-manifest.json'),
    posterFile: poster ? join(finalDir, posterName) : null,
    durationSeconds: info.durationSeconds,
    frames: info.frames,
    width: info.width,
    height: info.height,
    fps: info.fps,
    frameRate: info.frameRate,
  };
}
