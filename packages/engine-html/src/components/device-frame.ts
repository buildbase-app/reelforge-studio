import { mediaLayersHtml, type DeviceFrameProps } from '@renderweld/project-schema';
import { EASE_OUT, LINE, anim, esc, exitTiming, layoutOf, px, shell, s3, timeScale, type ComponentContext, type ComponentDom } from './shared';

/**
 * A device's outline in device units (`d`, 1/100 of its shorter outer side):
 * outer size, the bezel around the screen, corner radii, and for a laptop the
 * base under the lid, for a browser the bar over the page.
 */
interface Shape {
  w: number;
  h: number;
  bezel: number;
  radius: number;
  screenRadius: number;
  base?: number;
  bar?: number;
}

/** The generic outlines: plain rounded shapes and an even bezel, no notch, camera, buttons or logo. */
export function deviceShape(device: DeviceFrameProps['device'], landscape: boolean): Shape {
  const turn = (s: Shape): Shape => (landscape ? { ...s, w: s.h, h: s.w } : s);
  switch (device) {
    case 'phone': // screen 9:19.5
      return turn({ w: 100, h: (91 * 19.5) / 9 + 9, bezel: 4.5, radius: 15, screenRadius: 10.5 });
    case 'tablet': // screen 3:4
      return turn({ w: 100, h: 130, bezel: 5, radius: 7, screenRadius: 2.5 });
    case 'laptop': // a 16:10 screen in a lid with a 2.6 d bezel, on a base 4 d high and 12 % wider than the lid
      return { w: (96 - 5.2) * 1.6 * 1.12 + 5.2 * 1.12, h: 100, bezel: 2.6, radius: 3.2, screenRadius: 0.8, base: 4 };
    case 'browser': // a 16:10 page under a 9 d bar
      return { w: 91 * 1.6, h: 100, bezel: 0, radius: 2.4, screenRadius: 0, bar: 9 };
  }
}

/** Camera moves (#436's preset names), as transforms of the screen picture from the first frame until the exit starts. */
const MOVES: Record<Exclude<DeviceFrameProps['screen']['motion'], 'none'>, [string, string]> = {
  'zoom-in': ['none', 'scale(1.15)'],
  'zoom-out': ['scale(1.15)', 'none'],
  // A pan keeps a 15 % zoom and travels across the margin it gives: 0.15 / 2 / 1.15 of the picture each way.
  'pan-left': ['scale(1.15) translateX(-6.5%)', 'scale(1.15) translateX(6.5%)'],
  'pan-right': ['scale(1.15) translateX(6.5%)', 'scale(1.15) translateX(-6.5%)'],
  'pan-up': ['scale(1.15) translateY(-6.5%)', 'scale(1.15) translateY(6.5%)'],
  'pan-down': ['scale(1.15) translateY(6.5%)', 'scale(1.15) translateY(-6.5%)'],
};

/**
 * "device-frame": a picture or clip on the screen of a generic device. The
 * device is drawn in device units from its stage (a size container), so it is
 * always as large as the stage allows at its own shape: a surface-toned body
 * with a hairline edge, and the screen inset by the bezel. The screen picture
 * uses the prop's fit and focus, is never dimmed, and can carry a camera move
 * from the first frame until the exit starts (linear, so the speed is even; the theme speed does not
 * change it, as it is not an entrance). With a heading or caption, the text
 * sits under a short accent rule (the one accent) above the device, or left of
 * it when the device is upright, the text fits a column beside it without
 * breaking a word, and that leaves the device larger at this safe area.
 */
export function deviceFrame(props: DeviceFrameProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const u = l.unit;
  const s = deviceShape(props.device, props.landscape);
  const hasText = props.title !== undefined || props.caption !== undefined;
  // The text block's height at a width, estimated at about half an em per character (title at `em`, caption at 0.69 of it).
  const textW = Math.min(0.42 * l.box.width, 72 * u);
  const lines = (chars: number, em: number, width: number) => (chars ? Math.ceil((chars * 0.52 * em * u) / width) : 0);
  const height = (em: number, width: number) =>
    (props.title ? 0.6 * em * u + lines(props.title.length, em, width) * em * 1.12 * u : 0) + (props.caption ? (lines(props.caption.length, em * 0.69, width) * 1.3 + 0.6) * em * 0.69 * u : 0);
  const textH = height(6.4, l.box.width) + 4 * u;
  const longest = Math.max(0, ...`${props.title ?? ''} ${props.caption ?? ''}`.split(/[\s-]+/).map((w) => w.length));
  const fit = (w: number, h: number) => Math.min(w / (s.w + 0.7), h / (s.h + 0.7));
  const besideFit = fit(l.box.width - textW - 5 * u, l.box.height);
  // Beside only for an upright device, when the text fits its column (no word broken, its height in the safe area), and when it leaves the device larger.
  const besideFits = s.w < s.h && longest * 0.6 * 7 * u <= textW && height(7, textW) <= l.box.height;
  const beside = hasText && besideFits && besideFit >= fit(l.box.width, l.box.height - textH);
  const textAt = 0;
  const deviceAt = hasText ? 0.2 : 0;
  const k = timeScale(ctx, deviceAt + 1);

  const screen = props.screen;
  const layer = ctx.media?.layer?.({ asset: screen.asset, fit: screen.fit, ...(screen.focus ? { focus: screen.focus } : {}), ...(screen.start !== undefined ? { start: screen.start } : {}), dim: 0 });
  const media = layer ? mediaLayersHtml(layer, undefined) : undefined;
  const move = screen.motion === 'none' ? undefined : MOVES[screen.motion];
  const origin = screen.motion.startsWith('zoom') ? `${screen.focus?.x ?? 50}% ${screen.focus?.y ?? 50}%` : '50% 50%';
  const pic = `<div class="rfc-df-pic"${move ? ` style="transform-origin:${origin};animation:rfc-df-move ${s3(exitTiming(ctx.seconds).at)} linear 0s both"` : ''}>${media?.under ?? ''}</div>`;
  const device =
    `<div class="rfc-df-device rfc-df-${props.device}">` +
    `<div class="rfc-df-body">` +
    (s.bar !== undefined ? `<div class="rfc-df-bar"><span class="rfc-df-address">${esc(props.address ?? '')}</span></div>` : '') +
    `<div class="rfc-df-screen">${pic}</div></div>` +
    (s.base !== undefined ? '<div class="rfc-df-base"></div>' : '') +
    '</div>';
  const text = hasText
    ? `<div class="rfc-df-text" data-rf-fit data-rf-fit-min="${Math.floor(u * 2.4)}">` +
      '<div class="rfc-df-rule"></div>' +
      (props.title ? `<h2 class="rfc-df-title">${esc(props.title)}</h2>` : '') +
      (props.caption ? `<p class="rfc-df-caption">${esc(props.caption)}</p>` : '') +
      '</div>'
    : '';
  const body = `<div class="rfc-df ${beside ? 'rfc-df-beside' : 'rfc-df-above'}">${text}<div class="rfc-df-stage">${device}</div></div>`;
  // One device unit: 1/100 of the shorter outer side of the largest device of this shape the stage holds,
  // keeping room for the 0.35 d hairline edge drawn outside the body.
  const d = `calc(min(100cqw / ${(s.w + 0.7).toFixed(3)}, 100cqh / ${(s.h + 0.7).toFixed(3)}))`;
  const at = (n: number) => `calc(var(--rfc-d)*${Math.round(n * 1000) / 1000})`;
  const lid = s.base !== undefined ? 1 / 1.12 : 1;
  const css =
    `.rfc-df{display:flex;height:100%;min-height:0;gap:calc(var(--rf-unit)*5)}` +
    `.rfc-df-beside{flex-direction:row;align-items:center;justify-content:center}` +
    // Beside, the stage is just as wide as the device, so the text and the device sit together in the middle.
    (beside ? `.rfc-df-beside .rfc-df-stage{flex:0 1 ${px(besideFit * (s.w + 0.7))}}` : '') +
    `.rfc-df-above{flex-direction:column}` +
    (hasText
      ? `.rfc-df-text{flex:0 0 auto;min-height:0;max-height:100%;${beside ? `width:${px(textW)};` : `max-height:${px(Math.max(textH, l.box.height * 0.4))};`}font-size:calc(var(--rf-unit)*${beside ? 7 : 6.4})}` +
        `.rfc-df-rule{width:1.2em;height:max(2px,.07em);margin-bottom:.5em;border-radius:.035em;background:var(--rf-accent);transform-origin:0 50%;animation:${anim('rfc-df-grow', 0.6 * k, EASE_OUT, textAt * k)}}` +
        `.rfc-df-title{margin:0;font-size:1em;line-height:1.12;font-weight:var(--rf-heading-weight);letter-spacing:-.015em;text-wrap:balance;overflow-wrap:break-word;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, (textAt + 0.1) * k)}}` +
        `.rfc-df-caption{margin:.6em 0 0;font-size:${beside ? 0.63 : 0.69}em;line-height:1.3;color:var(--rf-muted);text-wrap:pretty;overflow-wrap:break-word;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, (textAt + 0.25) * k)}}` +
        `@keyframes rfc-df-grow{from{transform:scaleX(0)}to{transform:none}}`
      : '') +
    `.rfc-df-stage{flex:1 1 0;align-self:stretch;min-width:0;min-height:0;container-type:size;display:flex;align-items:center;justify-content:center}` +
    `.rfc-df-device{--rfc-d:${d};flex:0 0 auto;width:${at(s.w)};height:${at(s.h)};display:flex;flex-direction:column;align-items:center;animation:${anim('rfc-df-in', 0.9 * k, EASE_OUT, deviceAt * k)}}` +
    `.rfc-df-body{flex:1 1 auto;width:${(lid * 100).toFixed(3)}%;min-height:0;display:flex;flex-direction:column;padding:${at(s.bezel)};border-radius:${at(s.radius)};background:var(--rf-surface);box-shadow:0 0 0 max(1px,${at(0.35)}) ${LINE}}` +
    `.rfc-df-screen{position:relative;flex:1 1 auto;min-height:0;overflow:hidden;border-radius:${at(s.screenRadius)};background:var(--rf-bg)}` +
    `.rfc-df-pic{position:absolute;inset:0}` +
    (s.bar !== undefined
      ? `.rfc-df-browser .rfc-df-screen{border-radius:0 0 ${at(s.radius)} ${at(s.radius)}}` +
        `.rfc-df-bar{flex:0 0 ${at(s.bar)};display:flex;align-items:center;padding:0 ${at(3)};border-bottom:max(1px,${at(0.35)}) solid ${LINE}}` +
        `.rfc-df-address{flex:0 1 ${at(90)};min-width:0;height:${at(5.6)};padding:0 ${at(2.4)};border-radius:${at(2.8)};background:var(--rf-bg);color:var(--rf-muted);font-size:${at(3)};line-height:${at(5.6)};white-space:nowrap;overflow:hidden}`
      : '') +
    (s.base !== undefined ? `.rfc-df-base{flex:0 0 ${at(s.base)};width:100%;border-radius:0 0 ${at(2)} ${at(2)};background:color-mix(in srgb,var(--rf-text) 12%,var(--rf-surface));box-shadow:0 0 0 max(1px,${at(0.35)}) ${LINE}}` : '') +
    (move ? `@keyframes rfc-df-move{from{transform:${move[0]}}to{transform:${move[1]}}}` : '') +
    `@keyframes rfc-df-in{from{opacity:0;transform:translateY(calc(var(--rf-unit)*4))}to{opacity:1;transform:none}}` +
    (media?.css ?? '');
  return shell('rfc-df-host', props, ctx, body, css);
}
