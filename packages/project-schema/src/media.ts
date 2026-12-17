/**
 * Media for templates (#299): staged-asset descriptions, logo boxes and the
 * background layers of DOM templates. No dependencies, so the Remotion and
 * Motion Canvas browser bundles import it (`@renderweld/project-schema/media`,
 * hashed into their cache keys). Fit modes and `fitMedia` live in layout.ts
 * (#287) and are re-exported here so existing imports keep working.
 */

import { FIT_MODES, fitMedia, type FitMode, type FitResult, type Rect } from './layout';
import { easeFunction, type EaseToken } from './motion';

export { FIT_MODES, fitMedia, type FitMode, type FitResult };

export type MediaBox = Rect;

/** Blur radius of the `blur-fill` background as a share of the shorter frame side (3 layout units). */
export const BLUR_FILL_RADIUS = 0.03;

/** What a template is told about one staged asset (no file paths: a URL on the render's own origin). */
export interface SceneMedia {
  url: string;
  mediaType: 'image' | 'video' | 'font';
  /** Pixel size as displayed (rotation applied); 0 for fonts. */
  width: number;
  height: number;
  /**
   * Video: the pictures of the clip for this scene, one per frame. Picture i
   * is for scene frame `first + i`; `url` is the first one.
   */
  frames?: { urls: string[]; first: number };
}

/** The key a staged asset use goes by: the asset id, plus `@<start>` for a video with an in-point. */
export function mediaKey(asset: string, start?: number): string {
  return start ? `${asset}@${start}` : asset;
}

/** The picture a video shows at scene frame `frame` (clamped to the pictures there are), or the image's URL. */
export function mediaUrlAt(m: SceneMedia, frame: number): string {
  if (!m.frames) return m.url;
  const i = Math.min(m.frames.urls.length - 1, Math.max(0, Math.round(frame) - m.frames.first));
  return m.frames.urls[i]!;
}

/** Corner of the content safe area a logo sits in. */
export type LogoCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/** The square box a logo is fitted into (`contain`): `size` units wide, in a corner of `safe`. */
export function logoBox(safe: MediaBox, unit: number, corner: LogoCorner, size: number): MediaBox {
  const s = size * unit;
  const x = corner.endsWith('left') ? safe.x : safe.x + safe.width - s;
  const y = corner.startsWith('top') ? safe.y : safe.y + safe.height - s;
  return { x, y, width: s, height: s };
}

/**
 * Pan and zoom over a picture or clip (#436, the Ken Burns move). A camera state is the `focus` point
 * (0-100 per axis, the same as `focus` and CSS `object-position`) and a scale (1: the fit; 1.15: 15 % closer).
 * The picture is fitted to its box at that focus, then scaled by `scale` about the box point at the same
 * percentages, so the focus point stays put and `focus` keeps its meaning: 0 shows the picture's left (top)
 * edge, 100 its right (bottom) edge. With `cover` and a scale of at least 1 the picture always fills the box.
 */
export interface MotionFrame {
  focusX: number;
  focusY: number;
  scale: number;
}

/** A move with every default filled in: absolute times in scene seconds and one easing token. */
export interface ResolvedMotion {
  from: MotionFrame;
  to: MotionFrame;
  easing: EaseToken;
  startSeconds: number;
  endSeconds: number;
}

/** A move as a manifest writes it: a preset name or the full form (assetRefs.ts `mediaMotion`). */
export type MotionInput =
  | MotionPreset
  | { from: MotionFrame; to: MotionFrame; easing?: EaseToken | 'theme'; startSeconds?: number | undefined; endSeconds?: number | undefined };

export const MOTION_PRESETS = ['none', 'zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'pan-up', 'pan-down'] as const;
export type MotionPreset = (typeof MOTION_PRESETS)[number];
/** The scale of every preset: 15 % closer, within the craft limit of 20 % per 5 s on a scene of 3.75 s or more. */
export const MOTION_PRESET_SCALE = 1.15;
/** Scale bounds of a move (1 is the fit). */
export const MOTION_SCALE = { min: 0.5, max: 4 } as const;
/** Default easing of a move (camera moves ease in and out, skill camera-language rule 8). */
export const MOTION_DEFAULT_EASING: EaseToken = 'ease-in-out';

/**
 * A preset as its full form. `focus` is the item's own focus (default the centre): zooms close in on it, pans keep
 * it on the other axis and travel the whole margin the scaled picture has, edge to edge.
 */
export function motionPreset(name: Exclude<MotionPreset, 'none'>, focus: { x: number; y: number } = { x: 50, y: 50 }): { from: MotionFrame; to: MotionFrame } {
  const z = MOTION_PRESET_SCALE;
  const at = (focusX: number, focusY: number, scale: number): MotionFrame => ({ focusX, focusY, scale });
  switch (name) {
    case 'zoom-in':
      return { from: at(focus.x, focus.y, 1), to: at(focus.x, focus.y, z) };
    case 'zoom-out':
      return { from: at(focus.x, focus.y, z), to: at(focus.x, focus.y, 1) };
    case 'pan-left': // the view moves left, so the picture slides right
      return { from: at(100, focus.y, z), to: at(0, focus.y, z) };
    case 'pan-right':
      return { from: at(0, focus.y, z), to: at(100, focus.y, z) };
    case 'pan-up':
      return { from: at(focus.x, 100, z), to: at(focus.x, 0, z) };
    case 'pan-down':
      return { from: at(focus.x, 0, z), to: at(focus.x, 100, z) };
  }
}

/**
 * A manifest move with its defaults: the preset's values, the easing (`theme`: the theme's `motion.ease`, else
 * the default), and the times. `endSeconds` defaults to `defaultEnd`, normally the time of the scene's last frame,
 * so the last frame shows `to`. Undefined for no move.
 */
export function resolveMotion(
  m: MotionInput | undefined,
  o: { focus?: { x: number; y: number } | undefined; defaultEnd: number; themeEase?: EaseToken | undefined; defaultEasing?: EaseToken }
): ResolvedMotion | undefined {
  if (m === undefined || m === 'none') return undefined;
  const easingDefault = o.defaultEasing ?? MOTION_DEFAULT_EASING;
  if (typeof m === 'string') return { ...motionPreset(m, o.focus), easing: easingDefault, startSeconds: 0, endSeconds: Math.max(0, o.defaultEnd) };
  const easing = m.easing === undefined ? easingDefault : m.easing === 'theme' ? (o.themeEase ?? MOTION_DEFAULT_EASING) : m.easing;
  const startSeconds = m.startSeconds ?? 0;
  return { from: m.from, to: m.to, easing, startSeconds, endSeconds: Math.max(startSeconds, m.endSeconds ?? o.defaultEnd) };
}

/** The camera state at scene time `seconds`: closed form, a pure function of the time (the same in any chunk). */
export function motionAt(m: ResolvedMotion, seconds: number): MotionFrame {
  const span = m.endSeconds - m.startSeconds;
  const p = span <= 0 ? (seconds >= m.endSeconds ? 1 : 0) : Math.min(1, Math.max(0, (seconds - m.startSeconds) / span));
  const e = p === 0 ? 0 : p === 1 ? 1 : easeFunction(m.easing)(p);
  const lerp = (a: number, b: number) => a + (b - a) * e;
  return { focusX: lerp(m.from.focusX, m.to.focusX), focusY: lerp(m.from.focusY, m.to.focusY), scale: lerp(m.from.scale, m.to.scale) };
}

/** Where the picture is drawn in `box` at a camera state (`blur-fill` moves its contained picture; clip to the box). */
export function motionRect(box: Rect, mediaWidth: number, mediaHeight: number, fit: FitMode, f: MotionFrame): Rect {
  const r = fitMedia(box, mediaWidth, mediaHeight, fit === 'cover' ? 'cover' : 'contain', { x: f.focusX, y: f.focusY }).fg;
  const ox = box.x + (box.width * f.focusX) / 100;
  const oy = box.y + (box.height * f.focusY) / 100;
  return { x: ox + (r.x - ox) * f.scale, y: oy + (r.y - oy) * f.scale, width: r.width * f.scale, height: r.height * f.scale };
}

const n4 = (v: number) => String(Math.round(v * 1e6) / 1e6);

/** A camera state as CSS on an element that fills its box with `object-fit` (the same pixels as `motionRect`). */
export function motionStyle(f: MotionFrame): string {
  const pos = `${n4(f.focusX)}% ${n4(f.focusY)}%`;
  return `object-position:${pos};transform-origin:${pos};transform:scale(${n4(f.scale)})`;
}

/** Most keyframes one move gets (one per frame up to this, then evenly spaced frames: 60 s at 30 fps). */
const MAX_MOTION_KEYFRAMES = 1800;

/**
 * A move as a CSS animation for the DOM engines, sampled from `motionAt` at every frame time of the move, so a
 * renderer that seeks the animation to frame k / fps shows exactly the state of `motionAt` there. `name` must be
 * unique in the page. Returns the @keyframes rule and the `animation` value.
 */
export function motionCss(name: string, m: ResolvedMotion, fps: number): { keyframes: string; animation: string } {
  const span = m.endSeconds - m.startSeconds;
  if (span <= 0) {
    // A cut from `from` to `to` at the start time.
    return { keyframes: `@keyframes ${name}{from,to{${motionStyle(m.to)}}}`, animation: `${name} 0s linear ${n4(m.startSeconds)}s both` };
  }
  const frames = Math.floor(span * fps + 1e-9);
  const step = Math.max(1, Math.ceil(frames / MAX_MOTION_KEYFRAMES));
  const times: number[] = [];
  for (let k = 0; k <= frames; k += step) times.push(k / fps);
  if (times.at(-1)! < span) times.push(span);
  const rules = times.map((t) => `${(Math.min(1, t / span) * 100).toFixed(5)}%{${motionStyle(motionAt(m, m.startSeconds + t))}}`).join('');
  return { keyframes: `@keyframes ${name}{${rules}}`, animation: `${name} ${span}s linear ${m.startSeconds}s both` };
}

/** A short name for a move's keyframes (the same move and picture give the same name). */
export function motionName(m: ResolvedMotion, salt: string): string {
  const s = JSON.stringify([m, salt]);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return `rf-move-${(h >>> 0).toString(36)}`;
}

/** A background layer for DOM templates (html, hyperframes). */
export interface DomMediaLayer {
  url: string;
  fit: FitMode;
  focus?: { x: number; y: number };
  dim: number;
  /** `img` (pictures; the html engine swaps them per frame for video), or `video` (HyperFrames seeks it). */
  tag: 'img' | 'video';
  /** html engine: the staged video's key, set as data-rf-video. */
  videoKey?: string;
  /** HyperFrames video: the in-point, seconds. */
  start?: number;
  /** A pan and zoom (#436) and the output frame rate it is sampled at. */
  motion?: { move: ResolvedMotion; fps: number };
}

export interface DomLogo {
  url: string;
  corner: LogoCorner;
  size: number;
}

const attr = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Background media (fit mode, dimmed by the theme background) and a logo in a
 * corner of the content safe area, as html + css for DOM templates. `under`
 * goes first inside the template's full-frame wrapper, `over` last. Sizes use
 * the layout CSS variables (--rf-unit, --rf-safe-*).
 */
export function mediaLayersHtml(bg: DomMediaLayer | undefined, logo: DomLogo | undefined): { under: string; over: string; css: string } {
  let under = '';
  let over = '';
  let css = '';
  if (bg) {
    const pos = `${bg.focus?.x ?? 50}% ${bg.focus?.y ?? 50}%`;
    // The move (#436) is on the picture itself, the contained one for blur-fill; the blurred copy stays still.
    const move = bg.motion ? motionCss(motionName(bg.motion.move, bg.url), bg.motion.move, bg.motion.fps) : undefined;
    const el = (cls: string, fit: 'cover' | 'contain') => {
      const style = `object-fit:${fit};object-position:${pos}${move && cls === 'rf-media-fg' ? `;animation:${move.animation}` : ''}`;
      return bg.tag === 'video'
        ? `<video class="${cls}" src="${attr(bg.url)}" muted playsinline data-start="0"${bg.start ? ` data-media-start="${bg.start}"` : ''} style="${style}"></video>`
        : `<img class="${cls}" src="${attr(bg.url)}" alt=""${bg.videoKey ? ` data-rf-video="${attr(bg.videoKey)}"` : ''} style="${style}">`;
    };
    if (move) css += move.keyframes;
    under =
      '<div class="rf-media">' +
      (bg.fit === 'blur-fill' ? el('rf-media-bg', 'cover') + el('rf-media-fg', 'contain') : el('rf-media-fg', bg.fit)) +
      (bg.dim > 0 ? `<div class="rf-dim" style="opacity:${bg.dim}"></div>` : '') +
      '</div>';
    css +=
      '.rf-media{position:absolute;inset:0;overflow:hidden;z-index:0}' +
      '.rf-media>img,.rf-media>video{position:absolute;inset:0;width:100%;height:100%;display:block}' +
      '.rf-media-bg{filter:blur(calc(var(--rf-unit)*3));transform:scale(1.08)}' +
      '.rf-dim{position:absolute;inset:0;background:var(--rf-bg)}';
  }
  if (logo) {
    const [v, h] = logo.corner.split('-') as ['top' | 'bottom', 'left' | 'right'];
    over = `<img class="rf-logo" src="${attr(logo.url)}" alt="" style="${v}:var(--rf-safe-${v});${h}:var(--rf-safe-${h});width:calc(var(--rf-unit)*${logo.size});height:calc(var(--rf-unit)*${logo.size});object-position:${h} ${v}">`;
    css += '.rf-logo{position:absolute;object-fit:contain;z-index:2}';
  }
  return { under, over, css };
}

/** One @font-face (#303): a project font asset or a bundled font, on the render's asset origin. */
export interface FontFaceSpec {
  family: string;
  url: string;
  format: 'woff2' | 'woff' | 'truetype' | 'opentype';
  /** A weight or a range ("100 900" for a variable font). */
  weight: string;
  style: 'normal' | 'italic';
  /** Width range of a variable font ("75% 125%"). */
  stretch?: string;
  unicodeRange?: string;
}

/** Longest a render waits for its fonts before failing (shorter than any scene timeout). */
export const FONT_LOAD_TIMEOUT_MS = 15_000;

/** The family names in a CSS font-family list, unquoted ("Brand Sans", Inter, sans-serif -> [Brand Sans, Inter, sans-serif]). */
export function fontFamilies(list: string): string[] {
  return list
    .split(',')
    .map((f) => f.trim().replace(/^["']|["']$/g, '').trim())
    .filter(Boolean);
}

const cssString = (s: string) => `"${s.replace(/["\\\n]/g, '')}"`;

/** @font-face rules for DOM engines. */
export function fontFaceCss(faces: readonly FontFaceSpec[]): string {
  return faces
    .map(
      (f) =>
        `@font-face{font-family:${cssString(f.family)};src:url(${cssString(f.url)}) format("${f.format}");font-weight:${f.weight};font-style:${f.style};` +
        `${f.stretch ? `font-stretch:${f.stretch};` : ''}${f.unicodeRange ? `unicode-range:${f.unicodeRange};` : ''}font-display:block}`
    )
    .join('');
}

/**
 * Canvas engines (Remotion measures text with canvas, Motion Canvas draws
 * with it): add every face with the FontFace API and wait until all have
 * loaded, or fail naming the ones that did not, at most `timeoutMs`. Browser
 * only.
 */
export async function loadFontFaces(faces: readonly FontFaceSpec[], timeoutMs = FONT_LOAD_TIMEOUT_MS): Promise<void> {
  if (!faces.length) return;
  const g = globalThis as unknown as {
    FontFace: new (family: string, source: string, d: Record<string, string>) => { load(): Promise<unknown>; family: string };
    document: { fonts: { add(f: unknown): void } };
  };
  const failed: string[] = [];
  const loads = faces.map((f) => {
    const face = new g.FontFace(f.family, `url(${cssString(f.url)}) format("${f.format}")`, {
      weight: f.weight,
      style: f.style,
      ...(f.stretch ? { stretch: f.stretch } : {}),
      ...(f.unicodeRange ? { unicodeRange: f.unicodeRange } : {}),
    });
    g.document.fonts.add(face);
    return face.load().catch(() => failed.push(`${f.family} (${f.url.slice(f.url.lastIndexOf('/') + 1)})`));
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => (timer = setTimeout(() => resolve('timeout'), timeoutMs)));
  const r = await Promise.race([Promise.all(loads), timeout]);
  clearTimeout(timer);
  if (r === 'timeout') throw new Error(`fonts did not load within ${timeoutMs} ms`);
  if (failed.length) throw new Error(`font(s) did not load: ${failed.join(', ')}`);
}
