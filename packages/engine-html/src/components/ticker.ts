import type { TickerProps } from '@renderweld/project-schema';
import { EASE_OUT, anim, esc, layoutOf, px, s3, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/** Narrowest a character of the ticker's face can be, in em: the copies are counted from it, so the line never runs out. */
const MIN_CHAR_EM = 0.15;
/** Space between two items, in em (the separator sits in the middle). */
const GAP_EM = 2.2;

/**
 * "ticker": a surface band in the content safe area (bottom, top or middle)
 * with an optional fixed label, an accent hairline after it (the band's one
 * accent element) and a line of items that scrolls from right to left.
 *
 * The motion is a clock (D-156): one linear animation over the whole scene
 * moves the line by speed x seconds, in units of the frame (speed is px per
 * second at a 1080 px shorter side, so 4K moves the same share of the frame),
 * whatever the theme's motionSpeed. The line is the items repeated end to end;
 * there are enough copies, counted with the narrowest character the face can
 * have, to cover the band's width plus the whole distance, so the line repeats
 * without a gap and never runs out, and frame N is a function of N alone. The
 * band grows on square and tall frames (larger type), opens with a wipe,
 * keeps at least half its width for the line (a long label shrinks to fit) and
 * fades its two ends with a mask so items do not end at a hard edge. The
 * moving text is marked as meant to run off (`data-layout-allow-overflow`) for
 * the text check; the band and the label are checked as usual.
 */
export function ticker(props: TickerProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const shape = l.direction === 'row' ? 'wide' : ctx.height > ctx.width * 1.2 ? 'tall' : 'square';
  const fontUnits = { wide: 4.4, square: 5.2, tall: 6 }[shape];
  const k = timeScale(ctx, 0.9);
  // Distance in layout units: speed px/s at a 1080 px shorter side is speed / 10.8 units a second.
  const distance = Math.round(((props.speed * ctx.seconds) / 10.8) * 1000) / 1000;
  const fontPx = fontUnits * l.unit;
  const copyPx = props.items.reduce((sum, t) => sum + (t.length * MIN_CHAR_EM + GAP_EM) * fontPx, 0);
  const copies = Math.ceil((l.box.width + distance * l.unit) / copyPx) + 1;
  const copy = props.items.map((t) => `<span class="rfc-tk-item">${esc(t)}</span>`).join('');
  const body =
    `<div class="rfc-tk rfc-tk-${shape}">` +
    (props.label ? `<div class="rfc-tk-label" data-rf-fit data-rf-fit-min="${Math.floor(fontPx * 0.5)}">${esc(props.label)}</div><div class="rfc-tk-rule"></div>` : '') +
    '<div class="rfc-tk-view">' +
    // The clock: linear over the whole scene from its first frame, one iteration; not an entrance (D-156).
    `<div class="rfc-tk-line" data-layout-allow-overflow style="animation:rfc-tk-run ${s3(ctx.seconds)} linear 0s 1 both">${copy.repeat(copies)}</div>` +
    '</div></div>';
  const u = 'var(--rf-unit)';
  const radius = `calc(var(--rf-radius)*${u}*.8)`;
  const css =
    `.rfc-tk-host .rfc-body{justify-content:${{ bottom: 'flex-end', top: 'flex-start', middle: 'center' }[props.position]}}` +
    `.rfc-tk{display:flex;align-items:stretch;width:100%;overflow:hidden;border-radius:${radius};background:var(--rf-surface);font-size:calc(${u}*${fontUnits});line-height:1.25;` +
    `animation:${anim('rfc-tk-open', 0.6 * k, EASE_OUT, 0)}}` +
    `.rfc-tk-label{flex:0 0 auto;display:flex;align-items:center;max-width:50%;padding-left:${px(0.9 * fontPx)};white-space:nowrap;font-weight:var(--rf-heading-weight);animation:${anim('rfc-rise', 0.5 * k, EASE_OUT, 0.25 * k)}}` +
    // The gap before the rule is its margin, in the band's size: a label that shrinks to fit keeps it.
    `.rfc-tk-rule{flex:0 0 auto;width:max(2px,calc(${u}*.4));margin:.6em 0 .6em .7em;background:var(--rf-accent);transform-origin:50% 100%;animation:${anim('rfc-tk-draw', 0.5 * k, EASE_OUT, 0.15 * k)}}` +
    // The two ends fade out (the mask reads only opacity; black is opaque).
    `.rfc-tk-view{flex:1 1 0;min-width:0;overflow:hidden;padding:.7em 0;` +
    `-webkit-mask-image:linear-gradient(to right,transparent,black 1.2em,black calc(100% - 1.2em),transparent);mask-image:linear-gradient(to right,transparent,black 1.2em,black calc(100% - 1.2em),transparent)}` +
    `.rfc-tk-line{display:flex;width:max-content;white-space:nowrap}` +
    `.rfc-tk-item{position:relative;padding:0 ${GAP_EM / 2}em}` +
    // The separator: a small square in the muted colour, drawn (not text), centred in the gap before each item.
    `.rfc-tk-item::before{content:'';position:absolute;left:-.09em;top:50%;width:.18em;height:.18em;margin-top:-.09em;background:var(--rf-muted);opacity:.6}` +
    `.rfc-tk-tall .rfc-tk-view{padding-top:.8em;padding-bottom:.8em}` +
    `@keyframes rfc-tk-run{from{transform:none}to{transform:translateX(calc(${u}*-${distance}))}}` +
    `@keyframes rfc-tk-open{from{clip-path:inset(0 100% 0 0 round ${radius})}to{clip-path:inset(0 0 0 0 round ${radius})}}` +
    `@keyframes rfc-tk-draw{from{transform:scaleY(0)}to{transform:none}}`;
  return shell('rfc-tk-host', props, ctx, body, css);
}
