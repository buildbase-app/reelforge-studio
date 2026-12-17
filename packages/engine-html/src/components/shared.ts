import { frameLayout, mediaLayersHtml, type DomLogo, type DomMediaLayer, type EaseToken, type FrameLayout, type MediaRef } from '@renderweld/project-schema';

/**
 * Shared parts of the motion component templates (#382): the full-frame shell
 * (colour overrides, background media and logo, the content safe area, the
 * exit), timing and easing. Every animation is a CSS animation with fill
 * `both`; the html renderer pauses each one at frame / fps, so a frame is a
 * pure function of its time.
 *
 * Easing is deliberately small: one ease-out for everything that enters, one
 * ease-in for the exit. The theme motion tokens (D-154, #946) replace them:
 * `motion.ease` reaches every entrance as --rf-ease and `motion.exitEase` the
 * exit as --rf-ease-exit; without a token the template's own curve stands, so
 * the frames are those of a theme without motion tokens.
 */

/** The template's own entrance and exit curves, used when the theme sets no motion token. */
export const OWN_EASE_OUT = 'cubic-bezier(.16,1,.3,1)';
export const OWN_EASE_IN = 'cubic-bezier(.4,0,1,1)';
export const EASE_OUT = `var(--rf-ease,${OWN_EASE_OUT})`;
export const EASE_IN = `var(--rf-ease-exit,${OWN_EASE_IN})`;

export interface ComponentContext {
  /** Scene length in seconds. */
  seconds: number;
  /** Output size: layout units and safe areas come from it (D-108). */
  width: number;
  height: number;
  /** brief.platform (the app-overlay zone on tall frames). */
  platform?: string;
  /** Theme motionSpeed: 2 plays the entrances twice as fast. */
  speed: number;
  /** RenderScene.holdEnd: the scene ends the video or a transition follows, so the content stays instead of leaving. */
  holdEnd?: boolean;
  /** Output frame rate: a pan and zoom (#436) is sampled at every frame (default 30). */
  fps?: number;
  /** Theme motion.ease, for a move whose easing is "theme". */
  ease?: EaseToken | undefined;
  media?: {
    bg?: DomMediaLayer;
    logo?: DomLogo;
    /** A media prop the template places itself (before-after panes) as a layer; undefined when it was not staged. */
    layer?: (m: MediaRef) => DomMediaLayer | undefined;
    /** The URL of a staged image by asset id (cta-end-card's mark). */
    image?: (asset: string) => string | undefined;
    /** The pixel size of a staged image by asset id (callout fits its screenshot to it); undefined when it was not staged. */
    size?: (asset: string) => { width: number; height: number } | undefined;
  };
}

export interface ComponentDom {
  html: string;
  css: string;
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export const s3 = (n: number) => `${Math.max(0, Math.round(n * 1000) / 1000)}s`;
export const px = (n: number) => `${Math.round(n * 100) / 100}px`;

/** The exit: the content fades and rises out over the last `len` seconds, finishing a frame before the end. */
export function exitTiming(seconds: number): { at: number; len: number } {
  const len = Math.min(0.45, Math.max(0.2, seconds * 0.12));
  return { at: Math.max(0, seconds - len - 0.04), len };
}

/**
 * The time scale for a template's entrances: 1 / motionSpeed, shrunk when the
 * entrance (`entrySeconds` at speed 1) would not be over by `share` of the
 * time before the exit, so a short scene still settles before it leaves.
 */
export function timeScale(ctx: ComponentContext, entrySeconds: number, share = 0.8): number {
  const room = exitTiming(ctx.seconds).at * share;
  return Math.min(1 / ctx.speed, room / Math.max(entrySeconds, 1e-6));
}

/** A drawn line that structures a card (a box, a track, a divider): the text colour, pulled most of the way to the background. */
export const LINE = 'color-mix(in srgb,var(--rf-text) 34%,var(--rf-bg))';

/** `animation` shorthand: name, duration, easing, delay, fill both. */
export const anim = (name: string, dur: number, ease: string, delay: number) => `${name} ${s3(dur)} ${ease} ${s3(delay)} both`;

export function layoutOf(ctx: ComponentContext): FrameLayout {
  return frameLayout(ctx.width, ctx.height, ctx.platform);
}

/**
 * The full-frame shell: optional colour overrides (the wrapper paints a
 * background only when `background` is given, so `output.alpha` stays
 * transparent), media under, logo over, and a body padded to the content safe
 * area that leaves with the exit animation, unless the scene holds its end
 * (`holdEnd`: it ends the video, or a transition takes over).
 */
export function shell(cls: string, props: { accent?: string | undefined; background?: string | undefined }, ctx: ComponentContext, body: string, css: string): ComponentDom {
  const layers = mediaLayersHtml(ctx.media?.bg, ctx.media?.logo);
  const vars = (props.accent ? `--rf-accent:${props.accent};` : '') + (props.background ? `--rf-bg:${props.background};background:var(--rf-bg);` : '');
  const exit = exitTiming(ctx.seconds);
  const html = `<div class="rfc ${cls}"${vars ? ` style="${vars}"` : ''}>${layers.under}<div class="rfc-body">${body}</div>${layers.over}</div>`;
  return {
    html,
    css:
      '.rfc{position:absolute;inset:0;overflow:hidden;font-family:var(--rf-font);color:var(--rf-text)}' +
      '.rfc-body{position:absolute;inset:0;z-index:1;display:flex;flex-direction:column;padding:var(--rf-safe-top) var(--rf-safe-right) var(--rf-safe-bottom) var(--rf-safe-left)' +
      (ctx.holdEnd ? '}' : `;animation:${anim('rfc-exit', exit.len, EASE_IN, exit.at)}}`) +
      '.rfc-body *{box-sizing:border-box}' +
      '@keyframes rfc-exit{from{opacity:1;transform:none}to{opacity:0;transform:translateY(calc(var(--rf-unit)*-2))}}' +
      '@keyframes rfc-rise{from{opacity:0;transform:translateY(.35em)}to{opacity:1;transform:none}}' +
      '@keyframes rfc-fade{from{opacity:0}to{opacity:1}}' +
      css +
      layers.css,
  };
}
