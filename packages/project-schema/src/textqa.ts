/**
 * Text overflow check for DOM engines (#294, #386): text must be fully in the frame or fully out of it, and fully
 * inside its own box. The renderer runs TEXT_SAMPLE_SCRIPT in the page at a few frames a second while it renders
 * (the page is already laid out at that frame, so a sample costs one DOM walk), and textRunTracker joins what the
 * samples find into runs: one element breaking one rule over consecutive samples. HyperFrames scenes get the same
 * samples from HyperFrames' own layout audit, run at the same times after the render (engine-hyperframes). The render pipeline reports the
 * runs that last long enough (render.qa.textSeconds) as `video.text`; an entrance or exit that slides text across the
 * frame edge is over in well under a second and never reported.
 */

/**
 * - `text.frame`: a word is partly inside and partly outside the frame (cut by the frame edge).
 * - `text.clip`: a word is partly hidden by a box that clips its content (`overflow: hidden`), so it shows cut.
 * - `text.box`: the text runs out of its own box (wider or taller than it), into whatever is next to it, or hidden.
 */
export type TextOverflowRule = 'text.frame' | 'text.clip' | 'text.box';

/** One element breaking one rule at one sampled frame, as TEXT_SAMPLE_SCRIPT returns it. */
export interface TextSample {
  rule: TextOverflowRule;
  /** The element, the same number at every sample of one page. */
  key: number;
  /** The element's text, whitespace collapsed, at most 80 characters. */
  text: string;
  /** The element's box in frame pixels, rounded: x, y, width, height. */
  box: [number, number, number, number];
}

/** One element breaking one rule over consecutive samples of a clip. Frames count from the clip's first frame. */
export interface TextOverflowRun {
  rule: TextOverflowRule;
  text: string;
  box: { x: number; y: number; width: number; height: number };
  /** The first sample that found it. */
  startFrame: number;
  /**
   * Exclusive: the last sample that found it plus one sample interval, at most the clip's frames. The run's real
   * length is known to within a sample interval (under 0.25 s), and this is the middle of what it can be.
   */
  endFrame: number;
}

/** What the check found in one clip: how many frames it sampled, and the runs. */
export interface ClipTextCheck {
  samples: number;
  /** Frames between samples. */
  step: number;
  runs: TextOverflowRun[];
  /** Text drawn with missing glyphs (`text.missing_glyph`, #303), one entry per element. Omitted: not checked. */
  glyphs?: MissingGlyphs[];
}

/** At least this many samples a second (#386). */
export const TEXT_SAMPLES_PER_SECOND = 4;

/** Frames between text samples at `fps`: at least TEXT_SAMPLES_PER_SECOND a second. */
export function textSampleStep(fps: number): number {
  return Math.max(1, Math.floor(fps / TEXT_SAMPLES_PER_SECOND));
}

/**
 * The page side of the check: an expression that returns TextSample[] for the frame on screen. Words are measured
 * with Range client rects (transforms included); a word counts when its element is shown (no `visibility: hidden`,
 * opacity above 0.05 counting every ancestor). Tolerances are those of the fit-to-box script and the formats test:
 * 1 px across, a quarter of the font size down (glyphs of tight line heights stick out a little). Words wholly out of
 * the frame, or wholly hidden by a clipping box, are not text on screen and break no rule. Elements inside
 * `data-rf-decoration`, `data-layout-ignore` or `data-layout-allow-overflow` (HyperFrames' marks for text that is
 * meant to run off) are left out.
 */
export const TEXT_SAMPLE_SCRIPT = String.raw`(() => {
  const W = innerWidth, H = innerHeight;
  const ids = window.__rfTextIds || (window.__rfTextIds = new WeakMap());
  const keyOf = (el) => {
    let k = ids.get(el);
    if (k === undefined) { k = window.__rfTextNext = (window.__rfTextNext || 0) + 1; ids.set(el, k); }
    return k;
  };
  const styles = new Map();
  const style = (el) => { let s = styles.get(el); if (!s) { s = getComputedStyle(el); styles.set(el, s); } return s; };
  const opacities = new Map();
  const opacity = (el) => {
    if (!el || el.nodeType !== 1) return 1;
    let o = opacities.get(el);
    if (o === undefined) { o = parseFloat(style(el).opacity || '1') * opacity(el.parentElement); opacities.set(el, o); }
    return o;
  };
  const clips = new Map();
  const clipOf = (el) => {
    if (!el || el.nodeType !== 1 || el === document.documentElement || el === document.body) return null;
    if (clips.has(el)) return clips.get(el);
    const up = clipOf(el.parentElement);
    const s = style(el);
    let c = up;
    if (s.overflowX !== 'visible' || s.overflowY !== 'visible') {
      const r = el.getBoundingClientRect();
      const own = { l: s.overflowX !== 'visible' ? r.left : -Infinity, r: s.overflowX !== 'visible' ? r.right : Infinity, t: s.overflowY !== 'visible' ? r.top : -Infinity, b: s.overflowY !== 'visible' ? r.bottom : Infinity };
      c = up ? { l: Math.max(up.l, own.l), r: Math.min(up.r, own.r), t: Math.max(up.t, own.t), b: Math.min(up.b, own.b) } : own;
    }
    clips.set(el, c);
    return c;
  };
  const SKIP = '[data-rf-decoration],[data-layout-ignore],[data-layout-allow-overflow],script,style,noscript,template,title';
  const found = new Map();
  const add = (rule, el) => {
    const id = rule + ':' + keyOf(el);
    if (found.has(id)) return;
    const r = el.getBoundingClientRect();
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    found.set(id, { rule, key: keyOf(el), text, box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] });
  };
  const boxes = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const data = node.data;
    if (!/\S/.test(data)) continue;
    const el = node.parentElement;
    if (!el || el.closest(SKIP)) continue;
    const s = style(el);
    if (s.visibility !== 'visible' || opacity(el) <= 0.05) continue;
    const fs = parseFloat(s.fontSize) || 16;
    const tx = 1, ty = fs * 0.25;
    const clip = clipOf(el);
    let shown = false;
    // What can show of the word: the frame, narrowed by every box above it that clips (#rf-root is the frame itself).
    const v = clip ? { l: Math.max(0, clip.l), r: Math.min(W, clip.r), t: Math.max(0, clip.t), b: Math.min(H, clip.b) } : { l: 0, r: W, t: 0, b: H };
    for (const m of data.matchAll(/\S+/g)) {
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      const r = range.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.right <= v.l + tx || r.left >= v.r - tx || r.bottom <= v.t + ty || r.top >= v.b - ty) continue;
      shown = true;
      const cut = { l: r.left < v.l - tx, r: r.right > v.r + tx, t: r.top < v.t - ty, b: r.bottom > v.b + ty };
      if (!cut.l && !cut.r && !cut.t && !cut.b) continue;
      // Cut where the frame's own edge is: the frame rule; anywhere else, a box that clips.
      const atFrame = (!cut.l || v.l <= 0.5) && (!cut.r || v.r >= W - 0.5) && (!cut.t || v.t <= 0.5) && (!cut.b || v.b >= H - 0.5);
      add(atFrame ? 'text.frame' : 'text.clip', el);
    }
    if (!shown) continue;
    let box = el;
    while (box && box !== document.body && (style(box).display === 'inline' || style(box).display === 'contents')) box = box.parentElement;
    if (!box || box === document.body || boxes.has(box) || box.closest(SKIP)) continue;
    boxes.add(box);
    if (!(box instanceof HTMLElement) || box.clientWidth === 0) continue;
    const bfs = parseFloat(style(box).fontSize) || fs;
    const tol = parseFloat(box.getAttribute('data-rf-fit-tol') || '.25');
    if (box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + Math.max(1, bfs * tol)) add('text.box', box);
  }
  return [...found.values()];
})()`;

/**
 * Joins samples into runs. `add` takes the samples of one frame, frames in increasing order; `finish` closes what is
 * still open and returns every run, in the order they started.
 */
export function textRunTracker(opts: { frames: number; step: number }) {
  const open = new Map<string, { run: TextOverflowRun; last: number }>();
  const done: TextOverflowRun[] = [];
  const close = (id: string) => {
    const o = open.get(id)!;
    o.run.endFrame = Math.min(opts.frames, o.last + opts.step);
    done.push(o.run);
    open.delete(id);
  };
  let samples = 0;
  return {
    add(frame: number, found: readonly TextSample[]): void {
      samples++;
      const seen = new Set<string>();
      for (const s of found) {
        const id = `${s.rule}:${s.key}`;
        seen.add(id);
        const o = open.get(id);
        if (o) o.last = frame;
        else open.set(id, { run: { rule: s.rule, text: s.text, box: { x: s.box[0], y: s.box[1], width: s.box[2], height: s.box[3] }, startFrame: frame, endFrame: frame }, last: frame });
      }
      for (const id of [...open.keys()]) if (!seen.has(id)) close(id);
    },
    finish(): ClipTextCheck {
      for (const id of [...open.keys()]) close(id);
      return { samples, step: opts.step, runs: done.sort((a, b) => a.startFrame - b.startFrame) };
    },
  };
}

// ---- missing glyphs (#303) --------------------------------------------------

/**
 * Missing glyphs ("tofu", #303): characters that no font can draw, so the browser draws the empty box or blank of the
 * font's `.notdef` glyph instead. Chromium tries every family of the element's font-family list, then the system's
 * fonts (fontconfig); a character none of them has is drawn as `.notdef` of the first font. The check draws each
 * character of the text on screen into a canvas with the element's own font (style, weight, family list) and compares
 * its advance and pixels with those of U+10FFFD and U+FFFFD, the last private-use code points, which no font maps: a
 * character drawn exactly like them is `.notdef`. Measuring the real fallback chain this way covers project fonts,
 * bundled fonts and whatever the machine has installed, which reading a font's character map cannot (D-175).
 */

/** One element whose text has characters drawn as `.notdef`, at one sample, as GLYPH_SAMPLE_SCRIPT returns it. */
export interface GlyphSample {
  /** The element, the same number at every sample of one page. */
  key: number;
  /** The element: tag, id and up to two classes (`h1`, `div.rf-kicker`). */
  element: string;
  /** The element's text, whitespace collapsed, at most 80 characters. */
  text: string;
  /** The element's computed font-family list. */
  fonts: string;
  /** The characters drawn as `.notdef`, as code points, in increasing order. */
  codePoints: number[];
}

/** One element of a clip whose text has missing glyphs: every character any sample found, and when it was seen. */
export interface MissingGlyphs {
  element: string;
  text: string;
  fonts: string;
  codePoints: number[];
  /** Where the text comes from in the scene: a prop path (`props.headline`), or `html` for the scene's own markup. */
  path?: string;
  /** The first sample that found it, and the last one plus a sample interval (at most the clip's frames). */
  startFrame: number;
  endFrame: number;
}

/**
 * The page side of the glyph check: an expression that returns GlyphSample[]. With `all` false, the text on screen at
 * this frame (shown, opacity above 0.05, its box in the frame); with `all`, every text node of the page (a page that is
 * not at a frame, such as a HyperFrames composition opened on its own). Results are cached per font and character, so
 * a sample after the first costs one DOM walk. Whitespace, control and format characters, combining marks and default
 * ignorable characters draw nothing of their own and are not checked; `text-transform: uppercase` is applied first.
 */
export function glyphSampleScript(all = false): string {
  return String.raw`(() => {
  const ALL = ${all ? 'true' : 'false'};
  const W = innerWidth, H = innerHeight;
  const g = window.__rfGlyphs || (window.__rfGlyphs = { ids: new WeakMap(), next: 0, cache: new Map(), refs: new Map() });
  if (!g.ctx) {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 64;
    g.ctx = c.getContext('2d', { willReadFrequently: true });
  }
  const ctx = g.ctx;
  const keyOf = (el) => { let k = g.ids.get(el); if (k === undefined) { k = ++g.next; g.ids.set(el, k); } return k; };
  // Advance and alpha pixels of a string drawn in this font, as one string.
  const draw = (font, s) => {
    ctx.clearRect(0, 0, 128, 64);
    ctx.font = font;
    const w = ctx.measureText(s).width;
    ctx.fillText(s, 16, 44);
    const d = ctx.getImageData(0, 0, 128, 64).data;
    let h = 0;
    for (let i = 3; i < d.length; i += 4) h = (Math.imul(h, 31) + d[i]) | 0;
    return w.toFixed(2) + ':' + h;
  };
  const notdef = (font) => {
    let r = g.refs.get(font);
    if (!r) { r = [draw(font, '\u{10FFFD}'), draw(font, '\u{FFFFD}')]; g.refs.set(font, r); }
    return r;
  };
  const missing = (font, ch) => {
    const k = font + '\u0000' + ch;
    let m = g.cache.get(k);
    if (m === undefined) { m = notdef(font).includes(draw(font, ch)); g.cache.set(k, m); }
    return m;
  };
  const NOT_DRAWN = /[\p{White_Space}\p{Cc}\p{Cf}\p{Cs}\p{M}\p{Default_Ignorable_Code_Point}]/u;
  const styles = new Map();
  const style = (el) => { let s = styles.get(el); if (!s) { s = getComputedStyle(el); styles.set(el, s); } return s; };
  const opacity = (el) => (!el || el.nodeType !== 1 ? 1 : parseFloat(style(el).opacity || '1') * opacity(el.parentElement));
  const describe = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + [...el.classList].slice(0, 2).map((c) => '.' + c).join('');
  const found = new Map();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const data = node.data;
    if (!/\S/.test(data)) continue;
    const el = node.parentElement;
    if (!el || el.closest('script,style,noscript,template,title')) continue;
    const s = style(el);
    if (!ALL) {
      if (s.visibility !== 'visible' || opacity(el) <= 0.05) continue;
      range.selectNodeContents(node);
      const r = range.getBoundingClientRect();
      if ((r.width === 0 && r.height === 0) || r.right <= 0 || r.left >= W || r.bottom <= 0 || r.top >= H) continue;
    }
    let text = data;
    if (s.textTransform === 'uppercase') {
      try { text = data.toLocaleUpperCase(el.closest('[lang]')?.lang || undefined); } catch { text = data.toUpperCase(); }
    }
    const font = s.fontStyle + ' ' + s.fontWeight + ' 32px ' + s.fontFamily;
    let cps = null;
    for (const ch of new Set(text)) {
      if (NOT_DRAWN.test(ch) || !missing(font, ch)) continue;
      (cps || (cps = new Set())).add(ch.codePointAt(0));
    }
    if (!cps) continue;
    const key = keyOf(el);
    const f = found.get(key);
    if (f) { for (const c of cps) f.cps.add(c); continue; }
    found.set(key, { key, element: describe(el), text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80), fonts: s.fontFamily, cps });
  }
  return [...found.values()].map(({ cps, ...f }) => ({ ...f, codePoints: [...cps].sort((a, b) => a - b) }));
})()`;
}

/** GLYPH_SAMPLE_SCRIPT for the frame on screen (glyphSampleScript(false)). */
export const GLYPH_SAMPLE_SCRIPT = glyphSampleScript(false);

/** "U+20BB7" for a code point. */
export function codePointLabel(cp: number): string {
  return `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
}

/**
 * Where text with these characters comes from in a scene: the first string prop (depth first, `props.items[2].title`)
 * that holds all of them, else the first that holds any; `html` for a scene with its own markup. Undefined when no
 * prop holds them (text a template writes itself).
 */
export function glyphTextPath(scene: { props?: unknown; html?: string }, codePoints: readonly number[]): string | undefined {
  const chars = codePoints.map((c) => String.fromCodePoint(c));
  if (scene.html !== undefined && chars.some((c) => scene.html!.includes(c))) return 'html';
  const leaves: Array<[string, string]> = [];
  const walk = (v: unknown, path: string) => {
    if (typeof v === 'string') leaves.push([path, v]);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
  };
  walk(scene.props, 'props');
  return (leaves.find(([, v]) => chars.every((c) => v.includes(c))) ?? leaves.find(([, v]) => chars.some((c) => v.includes(c))))?.[0];
}

/**
 * Joins glyph samples per element: every character any sample found, the first sample and the last plus `step`.
 * `finish` gives each element's prop path in `scene` (glyphTextPath).
 */
export function glyphTracker(opts: { frames: number; step: number }) {
  const els = new Map<number, MissingGlyphs & { cps: Set<number> }>();
  return {
    add(frame: number, found: readonly GlyphSample[]): void {
      for (const s of found) {
        const e = els.get(s.key);
        if (e) {
          for (const c of s.codePoints) e.cps.add(c);
          e.endFrame = Math.min(opts.frames, frame + opts.step);
        } else els.set(s.key, { element: s.element, text: s.text, fonts: s.fonts, codePoints: [], cps: new Set(s.codePoints), startFrame: frame, endFrame: Math.min(opts.frames, frame + opts.step) });
      }
    },
    finish(scene: { props?: unknown; html?: string }): MissingGlyphs[] {
      return [...els.values()].map(({ cps, ...e }) => {
        const codePoints = [...cps].sort((a, b) => a - b);
        const path = glyphTextPath(scene, codePoints);
        return { ...e, codePoints, ...(path ? { path } : {}) };
      });
    },
  };
}
