import { SEEK_GRID, SEEK_MAX_DIFF, type FlashWindow, type LoopSeam, type MotionStretch, type VideoInterval } from '@renderweld/media-pipeline';
import { TEXT_SAMPLES_PER_SECOND, codePointLabel, type ClipTextCheck, type TextOverflowRule } from '@renderweld/project-schema';

/**
 * Picture checks on a finished render (#294, render.qa.*): pictures that freeze, pictures that are black, flashes,
 * motion energy and pictures that barely move, and the loop seam of a looping video,
 * measured on every frame after the encode; and the seek check, a few frames rendered again on their own. Results go to the render manifest (`videoQa`, `checks.freeze`,
 * `checks.black`) and get_render_output, so an agent that cannot watch its video still learns it froze.
 */
export interface VideoQaSettings {
  video: 'off' | 'warn' | 'fail';
  freezeSeconds: number;
  blackSeconds: number;
  /** Report pictures that barely move for this long (seconds); 0: motion is measured but no stretch is reported. */
  lowMotionSeconds: number;
  /** A frame that differs from the picture a second before by less than this (mean 8-bit luma levels on a 32x32 grid) counts as still. */
  motionFloor: number;
  /** Frames of each render rendered again on their own and compared (scenes whose engine renders frame ranges); 0: off. */
  seekFrames: number;
  /** Report text that runs out of the frame or its box for this long (seconds, sampled while DOM engines render); 0: off. */
  textSeconds: number;
}

export const VIDEO_QA_DEFAULTS: VideoQaSettings = { video: 'warn', freezeSeconds: 3, blackSeconds: 0.5, lowMotionSeconds: 3, motionFloor: 0.4, seekFrames: 2, textSeconds: 1 };

/** Whether scenes are rendered with text samples (EngineRenderContext.textCheck) under these settings. */
export function textCheckOn(qa: VideoQaSettings | undefined): boolean {
  const q = qa ?? VIDEO_QA_DEFAULTS;
  return q.video !== 'off' && (q.textSeconds ?? VIDEO_QA_DEFAULTS.textSeconds) > 0;
}

/** Text that broke a rule for `render.qa.textSeconds` or longer, placed on the video's timeline. */
export interface TextQaRun {
  sceneId: string;
  rule: TextOverflowRule;
  text: string;
  /** The element's box in frame pixels when it was first found. */
  box: { x: number; y: number; width: number; height: number };
  startSeconds: number;
  endSeconds: number;
  durationSeconds: number;
}

/** The text check in the render manifest (`videoQa.text`). */
export interface TextQaManifest {
  minSeconds: number;
  samplesPerSecond: number;
  /** Scenes whose engine sampled their text, and scenes it could not check (engines that draw text without a DOM page). */
  sampledScenes: string[];
  notSampledScenes: string[];
  /** Runs at least `minSeconds` long (reported as `video.text`). */
  runs: TextQaRun[];
  /** Shorter runs, not reported: text sliding across an edge on its way in or out. */
  shortRuns: number;
}

/** Joins the clips' text samples into the video's timeline and keeps the runs at least `minSeconds` long. */
export function textQa(clips: ReadonlyArray<{ sceneId: string; startFrame: number; text?: ClipTextCheck }>, fps: number, minSeconds: number): TextQaManifest {
  const offset = clips.length ? Math.min(...clips.map((c) => c.startFrame)) : 0;
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const runs: TextQaRun[] = [];
  let shortRuns = 0;
  for (const c of clips) {
    for (const run of c.text?.runs ?? []) {
      const start = (c.startFrame - offset + run.startFrame) / fps;
      const end = (c.startFrame - offset + run.endFrame) / fps;
      if (end - start < minSeconds - 1e-6) {
        shortRuns++;
        continue;
      }
      runs.push({ sceneId: c.sceneId, rule: run.rule, text: run.text, box: run.box, startSeconds: r3(start), endSeconds: r3(end), durationSeconds: r3(end - start) });
    }
  }
  const sampled = [...new Set(clips.filter((c) => c.text).map((c) => c.sceneId))];
  const notSampled = [...new Set(clips.filter((c) => !c.text).map((c) => c.sceneId))].filter((id) => !sampled.includes(id));
  return { minSeconds, samplesPerSecond: TEXT_SAMPLES_PER_SECOND, sampledScenes: sampled, notSampledScenes: notSampled, runs: runs.sort((a, b) => a.startSeconds - b.startSeconds), shortRuns };
}

/** Text drawn with characters no font has (#303, `text.missing_glyph`): an element of a scene, or a burned caption cue. */
export interface MissingGlyphFinding {
  /** The scene; null for burned captions. */
  sceneId: string | null;
  /** Where the text comes from: a prop path (`props.headline`) or `html` of the scene, or a caption cue (`captions.cues.2`). */
  path: string | null;
  /** The DOM element (`h1`, `p.rf-kicker`); null for captions. */
  element: string | null;
  text: string;
  /** The characters, as code points (`U+20BB7`). */
  codePoints: string[];
  /** The element's font-family list, or the caption font libass asked for. */
  fonts: string;
  startSeconds: number;
  endSeconds: number;
}

/** The missing-glyph check in the render manifest (`videoQa.glyphs`). */
export interface GlyphQaManifest {
  /** Scenes whose text was checked (the DOM engines', with the text check), and the others. */
  checkedScenes: string[];
  notCheckedScenes: string[];
  /** Burned captions were checked (libass reports what it cannot draw). */
  captionsChecked: boolean;
  findings: MissingGlyphFinding[];
}

/** The missing glyphs the engines found in the clips and libass found in the burned captions, on the video's timeline. */
export function glyphQa(
  clips: ReadonlyArray<{ sceneId: string; startFrame: number; text?: ClipTextCheck }>,
  fps: number,
  captions?: { burned: boolean; missingGlyphs?: ReadonlyArray<{ path: string; text: string; codePoints: number[]; font: string; startSeconds: number; endSeconds: number }> } | null
): GlyphQaManifest {
  const offset = clips.length ? Math.min(...clips.map((c) => c.startFrame)) : 0;
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const findings: MissingGlyphFinding[] = [];
  for (const c of clips) {
    for (const g of c.text?.glyphs ?? []) {
      findings.push({ sceneId: c.sceneId, path: g.path ?? null, element: g.element, text: g.text, codePoints: g.codePoints.map(codePointLabel), fonts: g.fonts, startSeconds: r3((c.startFrame - offset + g.startFrame) / fps), endSeconds: r3((c.startFrame - offset + g.endFrame) / fps) });
    }
  }
  for (const g of captions?.missingGlyphs ?? []) {
    findings.push({ sceneId: null, path: g.path, element: null, text: g.text, codePoints: g.codePoints.map(codePointLabel), fonts: g.font, startSeconds: r3(g.startSeconds), endSeconds: r3(g.endSeconds) });
  }
  const checked = [...new Set(clips.filter((c) => c.text?.glyphs).map((c) => c.sceneId))];
  const notChecked = [...new Set(clips.filter((c) => !c.text?.glyphs).map((c) => c.sceneId))].filter((id) => !checked.includes(id));
  return { checkedScenes: checked, notCheckedScenes: notChecked, captionsChecked: captions?.burned === true, findings: findings.sort((a, b) => a.startSeconds - b.startSeconds) };
}

export interface VideoQaIssue {
  rule: 'video.freeze' | 'video.black' | 'video.flash' | 'video.motion' | 'video.loop' | 'video.seek' | 'video.text' | 'text.missing_glyph';
  severity: 'warning' | 'error';
  message: string;
  startSeconds: number;
  endSeconds: number;
  durationSeconds: number;
  /** The scenes the stretch overlaps, in timeline order. */
  scenes: string[];
}

export interface VideoQaManifest {
  mode: VideoQaSettings['video'];
  thresholds: { freezeSeconds: number; blackSeconds: number | null };
  freezes: VideoInterval[];
  blacks: VideoInterval[];
  /** More than three general or red flashes in a second over a quarter of the picture (WCAG 2.2 SC 2.3.1). */
  flashes: FlashWindow[];
  /**
   * Motion energy per second, the stretches that barely move (outside the frozen ones) and, for a project with
   * `output.loop`, the seam from the last frame back to the first.
   */
  motion?: { floor: number; lowSeconds: number; energyPerSecond: number[]; lows: MotionStretch[]; loop?: LoopSeam };
  /** The seek check: each frame rendered on its own against the same frame of the video (SEEK_GRID luma grid). */
  seek?: { grid: number; maxDiff: number; frames: SeekResult[] };
  /** The text overflow check: text cut by the frame edge, by a clipping box, or running out of its own box. */
  text?: TextQaManifest;
  /** The missing-glyph check (#303): characters no font can draw, in scenes and burned captions. */
  glyphs?: GlyphQaManifest;
  /** Scenes marked `qa.hold` (#294): their stills are measured (`freezes`, `motion.lows`) but not reported as issues. */
  holds?: string[];
  /** Holds the templates reported (#972), on the output's timeline: a still inside one is not reported once the entrance moved. */
  templateHolds?: Array<{ sceneId: string; startSeconds: number; endSeconds: number }>;
  issues: VideoQaIssue[];
}

/** A frame the seek check renders on its own: frame `sceneFrame` of a scene, frame `timelineFrame` of the video. */
export interface SeekSample {
  sceneId: string;
  sceneFrame: number;
  timelineFrame: number;
}

/** What the seek check found for one frame; `error` when it could not be rendered or read (the render goes on). */
export interface SeekResult extends SeekSample {
  seconds: number;
  meanDiff?: number;
  maxDiff?: number;
  /** The engine's time for the frame on its own. */
  renderMillis?: number;
  error?: string;
}

/**
 * The frames to check: `count` frames spread evenly over the clips whose engine renders frame ranges, never the first
 * frame of a clip (the engine starts there in the render too, so it proves nothing). A chunk of a split scene counts
 * as a clip of its own.
 */
export function seekSamples(
  clips: ReadonlyArray<{ sceneId: string; engine: string; startFrame: number; frames: number; frameRange?: readonly [number, number] }>,
  canSeek: (engine: string) => boolean,
  count: number
): SeekSample[] {
  const spans = clips.filter((c) => c.frames > 1 && canSeek(c.engine));
  const total = spans.reduce((n, c) => n + c.frames - 1, 0);
  const k = Math.min(Math.max(0, Math.floor(count)), total);
  const out: SeekSample[] = [];
  for (let j = 0; j < k; j++) {
    let at = Math.floor(((j + 0.5) * total) / k);
    for (const c of spans) {
      if (at < c.frames - 1) {
        const offset = at + 1;
        out.push({ sceneId: c.sceneId, sceneFrame: (c.frameRange?.[0] ?? 0) + offset, timelineFrame: c.startFrame + offset });
        break;
      }
      at -= c.frames - 1;
    }
  }
  return out;
}

/**
 * The low-motion stretches that are not already reported as frozen: what is left of each after the freezes are taken
 * out, kept when still at least `lowSeconds` long (a freeze is the stronger finding for the same pictures).
 */
export function lowMotionOutsideFreezes(lows: MotionStretch[], freezes: VideoInterval[], lowSeconds: number): MotionStretch[] {
  const out: MotionStretch[] = [];
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  for (const low of lows) {
    let pieces: Array<[number, number]> = [[low.startSeconds, low.endSeconds]];
    for (const fz of freezes) {
      pieces = pieces.flatMap(([a, b]): Array<[number, number]> => {
        if (fz.endSeconds <= a || fz.startSeconds >= b) return [[a, b]];
        return [
          ...(fz.startSeconds > a ? [[a, fz.startSeconds] as [number, number]] : []),
          ...(fz.endSeconds < b ? [[fz.endSeconds, b] as [number, number]] : []),
        ];
      });
    }
    for (const [a, b] of pieces) if (b - a >= lowSeconds - 1e-6) out.push({ startSeconds: r3(a), endSeconds: r3(b), durationSeconds: r3(b - a), peakMotion: low.peakMotion });
  }
  return out;
}

/**
 * What is left of each stretch outside `holes` (the scenes marked `qa.hold`, #294), kept when still at least
 * `minSeconds` long: a deliberate still is not reported as frozen or as barely moving.
 */
export function outsideHolds<T extends { startSeconds: number; endSeconds: number; durationSeconds: number }>(items: T[], holes: ReadonlyArray<{ start: number; end: number }>, minSeconds: number): T[] {
  if (!holes.length) return items;
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const out: T[] = [];
  for (const item of items) {
    let pieces: Array<[number, number]> = [[item.startSeconds, item.endSeconds]];
    for (const h of holes) {
      pieces = pieces.flatMap(([a, b]): Array<[number, number]> => {
        if (h.end <= a || h.start >= b) return [[a, b]];
        return [...(h.start > a ? [[a, h.start] as [number, number]] : []), ...(h.end < b ? [[h.end, b] as [number, number]] : [])];
      });
    }
    for (const [a, b] of pieces) if (b - a >= minSeconds - 1e-6) out.push({ ...item, startSeconds: r3(a), endSeconds: r3(b), durationSeconds: r3(b - a) });
  }
  return out;
}

/**
 * How much of a template's entrance must have played before a still that runs into its hold counts as the hold (#972):
 * a still that starts in the first fifth of the way from the scene's start to the hold (or before the scene) means the
 * entrance did not play, a stuck render, and is reported whole. Studio default, measured on every component template's
 * example at 640x360 (docs/QA.md): an ease-out entrance changes the picture below the freeze check's noise floor over
 * its last part, so the still starts at 43 % to 91 % of the way to the hold, never earlier; a stuck scene starts at 0 %.
 */
export const HOLD_ENTRANCE_SHARE = 0.2;

/** A still that is not reported: a whole scene marked `qa.hold` (`scene`), or a hold its template reported (`template`). */
export interface DeclaredHold {
  sceneId: string;
  /** Where the scene starts on the output's timeline, in seconds. */
  sceneStart: number;
  start: number;
  end: number;
  kind: 'scene' | 'template';
}

/** The templates' holds (SceneClip.holds, in scene seconds) on the output's timeline, once per scene. */
export function templateHoldsOnTimeline(
  clips: ReadonlyArray<{ sceneId: string; holds?: ReadonlyArray<{ start: number; end: number }> }>,
  times: ReadonlyArray<{ sceneId: string; start: number; end: number }>
): DeclaredHold[] {
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const seen = new Set<string>();
  const out: DeclaredHold[] = [];
  for (const c of clips) {
    const t = times.find((x) => x.sceneId === c.sceneId);
    if (!t || !c.holds?.length || seen.has(c.sceneId)) continue;
    seen.add(c.sceneId);
    for (const h of c.holds) {
      const start = Math.max(t.start, t.start + h.start);
      const end = Math.min(t.end, t.start + h.end);
      if (end > start) out.push({ sceneId: c.sceneId, sceneStart: t.start, start: r3(start), end: r3(end), kind: 'template' });
    }
  }
  return out;
}

/**
 * What is left of each stretch outside the declared holds, kept when still at least `minSeconds` long. A scene marked
 * `qa.hold` always counts. A template's hold counts for a stretch only when the stretch starts after
 * HOLD_ENTRANCE_SHARE of the way from the scene's start to the hold: the picture moved at first, so the still is the
 * template holding its card, not a render that stuck (that one is reported whole, hold or not).
 */
export function outsideDeclaredHolds<T extends { startSeconds: number; endSeconds: number; durationSeconds: number }>(items: T[], holds: ReadonlyArray<DeclaredHold>, minSeconds: number): T[] {
  if (!holds.length) return items;
  return items.flatMap((item) =>
    outsideHolds(
      [item],
      holds.filter((h) => h.kind === 'scene' || item.startSeconds >= h.sceneStart + HOLD_ENTRANCE_SHARE * (h.start - h.sceneStart) - 1e-6),
      minSeconds
    )
  );
}

/** Where each scene sits in the output, in seconds (a preview of some scenes starts at its first clip). */
export function sceneTimes(clips: ReadonlyArray<{ sceneId: string; startFrame: number; frames: number }>, fps: number): Array<{ sceneId: string; start: number; end: number }> {
  if (!clips.length) return [];
  const offset = Math.min(...clips.map((c) => c.startFrame));
  const byId = new Map<string, { sceneId: string; start: number; end: number }>();
  for (const c of clips) {
    const start = (c.startFrame - offset) / fps;
    const end = (c.startFrame - offset + c.frames) / fps;
    const s = byId.get(c.sceneId);
    if (s) {
      s.start = Math.min(s.start, start);
      s.end = Math.max(s.end, end);
    } else byId.set(c.sceneId, { sceneId: c.sceneId, start, end });
  }
  return [...byId.values()].sort((a, b) => a.start - b.start);
}

const fmt = (s: number) => `${s.toFixed(2)} s`;
const sceneWords = (ids: string[]) => (ids.length === 0 ? '' : ids.length === 1 ? ` (scene "${ids[0]}")` : ` (scenes ${ids.map((i) => `"${i}"`).join(', ')})`);

/** The issues for what was measured: one per stretch, naming its scenes and what to change. */
export function videoQaIssues(
  measured: { freezes: VideoInterval[]; blacks: VideoInterval[]; flashes?: FlashWindow[]; lows?: MotionStretch[]; loop?: LoopSeam; seeks?: SeekResult[]; texts?: TextQaRun[]; glyphs?: MissingGlyphFinding[] },
  scenes: ReadonlyArray<{ sceneId: string; start: number; end: number }>,
  severity: VideoQaIssue['severity']
): VideoQaIssue[] {
  // A stretch overlaps a scene when it covers more than a frame or so of it (cuts land on frame edges).
  const overlapping = (iv: VideoInterval) => scenes.filter((s) => Math.min(s.end, iv.endSeconds) - Math.max(s.start, iv.startSeconds) > 0.05).map((s) => s.sceneId);
  const issues: VideoQaIssue[] = [];
  for (const iv of measured.freezes) {
    const ids = overlapping(iv);
    issues.push({
      rule: 'video.freeze',
      severity,
      message: `the picture does not change for ${fmt(iv.durationSeconds)}, from ${fmt(iv.startSeconds)} to ${fmt(iv.endSeconds)}${sceneWords(ids)}: a still that long reads as a frozen video. Add motion, shorten the scene, or raise render.qa.freezeSeconds if the hold is deliberate`,
      ...iv,
      scenes: ids,
    });
  }
  for (const iv of measured.blacks) {
    const ids = overlapping(iv);
    const opening = iv.startSeconds === 0;
    issues.push({
      rule: 'video.black',
      severity,
      message: `${fmt(iv.durationSeconds)} of black or near-black, empty picture from ${fmt(iv.startSeconds)}${sceneWords(ids)}${opening ? ': the first frame is black, so platforms show a black thumbnail and viewers scroll past' : ': nothing on screen that long reads as a gap. Bring the first element in sooner, and check that every layer and asset rendered'}`,
      ...iv,
      scenes: ids,
    });
  }
  for (const w of measured.flashes ?? []) {
    const iv = { startSeconds: w.startSeconds, endSeconds: w.endSeconds, durationSeconds: Math.round((w.endSeconds - w.startSeconds) * 1000) / 1000 };
    const ids = overlapping(iv);
    const what = w.kind === 'red' ? 'saturated red flashes' : 'flashes';
    issues.push({
      rule: 'video.flash',
      severity,
      message: w.extended
        ? `${what} at ${w.transitionsPerSecond / 2} a second, held for ${fmt(iv.durationSeconds)}, over a quarter of the picture or more, from ${fmt(iv.startSeconds)} to ${fmt(iv.endSeconds)}${sceneWords(ids)}: two to three flashes a second sustained for 5 s or more is a failure in EA IRIS (extended failure). Break it into bursts shorter than 5 s, slow it, shrink the flashing area below a quarter of the frame, or lower the contrast`
        : `${what} at up to ${w.transitionsPerSecond / 2} a second over a quarter of the picture or more, from ${fmt(iv.startSeconds)} to ${fmt(iv.endSeconds)}${sceneWords(ids)}: more than three a second can trigger seizures (WCAG 2.2, 2.3.1). Slow them to three a second or fewer, shrink the flashing area below a quarter of the frame, or lower the contrast`,
      ...iv,
      scenes: ids,
    });
  }
  for (const low of measured.lows ?? []) {
    const ids = overlapping(low);
    issues.push({
      rule: 'video.motion',
      severity,
      message: `the picture barely moves for ${fmt(low.durationSeconds)}, from ${fmt(low.startSeconds)} to ${fmt(low.endSeconds)}${sceneWords(ids)}: at most ${low.peakMotion} luma levels of change in any second, which reads as a stuck video even though it is not a perfect still. Add visible motion (a move, a zoom, the next line of text), shorten the scene, or raise render.qa.lowMotionSeconds if the hold is deliberate`,
      startSeconds: low.startSeconds,
      endSeconds: low.endSeconds,
      durationSeconds: low.durationSeconds,
      scenes: ids,
    });
  }
  if (measured.loop?.jump) {
    const last = scenes.at(-1);
    const first = scenes[0];
    const end = last?.end ?? 0;
    issues.push({
      rule: 'video.loop',
      severity,
      message: `the loop does not join: going from the last frame back to the first changes the picture by ${measured.loop.seamMotion} luma levels, against ${measured.loop.typicalMotion} for a normal frame change inside the video, so viewers see a jump each time it repeats. End on the picture you start with (bring every element back to its first position), or drop output.loop if the video is not meant to repeat`,
      startSeconds: end,
      endSeconds: end,
      durationSeconds: 0,
      scenes: [...new Set([last?.sceneId, first?.sceneId].filter((x): x is string => !!x))],
    });
  }
  for (const s of measured.seeks ?? []) {
    if (s.maxDiff === undefined || s.maxDiff <= SEEK_MAX_DIFF) continue;
    issues.push({
      rule: 'video.seek',
      severity,
      message: `frame ${s.sceneFrame} of scene "${s.sceneId}" (${fmt(s.seconds)} into the video) is not the same picture when the engine starts at it as in the full render: up to ${s.maxDiff} luma levels apart on a ${SEEK_GRID}x${SEEK_GRID} grid, where encoding alone stays under ${SEEK_MAX_DIFF}. The scene depends on the frames before it (random numbers without a seed, the clock, or state kept from frame to frame), so a render split into chunks (render.fanOut: scenes+chunks) can jump where the chunks meet. Work everything out from the frame number (in Remotion: useCurrentFrame, and random() with a seed)`,
      startSeconds: s.seconds,
      endSeconds: s.seconds,
      durationSeconds: 0,
      scenes: [s.sceneId],
    });
  }
  for (const t of measured.texts ?? []) {
    const what =
      t.rule === 'text.frame'
        ? 'runs off the edge of the frame, so part of it is cut off'
        : t.rule === 'text.clip'
          ? 'is cut off by a box that hides what overflows it (overflow: hidden)'
          : 'does not fit its box and runs out of it';
    const fix =
      t.rule === 'text.frame'
        ? 'Keep text inside the safe area (the --rf-safe-* variables), make it smaller or let it wrap, or move it wholly off the frame; mark text that is meant to run off with data-layout-allow-overflow'
        : 'Make the box bigger or the text smaller, or let it wrap (data-rf-fit shrinks text to its box)';
    issues.push({
      rule: 'video.text',
      severity,
      message: `the text "${t.text}" ${what} for ${fmt(t.durationSeconds)}, from ${fmt(t.startSeconds)} to ${fmt(t.endSeconds)} (scene "${t.sceneId}", its box at ${t.box.x},${t.box.y}, ${t.box.width}x${t.box.height} px). ${fix}`,
      startSeconds: t.startSeconds,
      endSeconds: t.endSeconds,
      durationSeconds: t.durationSeconds,
      scenes: [t.sceneId],
    });
  }
  for (const g of measured.glyphs ?? []) {
    const chars = g.codePoints.map((c) => `${c} ${String.fromCodePoint(parseInt(c.slice(2), 16))}`).join(', ');
    const where = g.sceneId === null ? `burned caption ${g.path}` : `scene "${g.sceneId}"${g.path ? `, ${g.path}` : ''}${g.element ? `, element ${g.element}` : ''}`;
    const fix =
      g.sceneId === null
        ? 'Set captions.style.fontFamily to a font that has them (a font asset of the project)'
        : "Add a font that has them to the project's assets and name it first in the theme's fontFamily or the scene's CSS";
    issues.push({
      rule: 'text.missing_glyph',
      severity,
      message: `the text "${g.text}" has characters no font can draw (${chars}), so they show as empty boxes or nothing, from ${fmt(g.startSeconds)} to ${fmt(g.endSeconds)} (${where}; fonts: ${g.fonts}). ${fix} (docs/public/manifest/fonts.md#scripts-and-languages)`,
      startSeconds: g.startSeconds,
      endSeconds: g.endSeconds,
      durationSeconds: Math.round((g.endSeconds - g.startSeconds) * 1000) / 1000,
      scenes: g.sceneId === null ? overlapping({ startSeconds: g.startSeconds, endSeconds: g.endSeconds, durationSeconds: g.endSeconds - g.startSeconds }) : [g.sceneId],
    });
  }
  return issues.sort((a, b) => a.startSeconds - b.startSeconds);
}
