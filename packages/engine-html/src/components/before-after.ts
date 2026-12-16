import { mediaLayersHtml, type BeforeAfterProps } from '@renderweld/project-schema';
import { EASE_OUT, anim, esc, layoutOf, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

type Pane = BeforeAfterProps['before'];

/**
 * "before-after": one box, split in two. Each side is a full-box layer (its
 * picture, or a surface tone: the before side a step quieter than the after
 * side) under its label and text, which sit in that side's half. The before
 * layer starts over the whole box; an accent divider then slides in from the
 * far edge to the middle, and the before layer is clipped to the divider as
 * it goes, so the after side is revealed behind it (one easing for both, so
 * the edge and the divider stay together). Side by side on wide frames (layout
 * direction `row`), stacked on square and tall ones (before on top). Pictures
 * use the media props' fit, focus and dim; the dim keeps the text readable.
 */
export function beforeAfter(props: BeforeAfterProps, ctx: ComponentContext): ComponentDom {
  const across = layoutOf(ctx).direction === 'row';
  const first = props.title ? 0.4 : 0.05;
  const slideAt = first + 0.55;
  const slide = 1.1;
  const k = timeScale(ctx, slideAt + slide + 0.5);
  let mediaCss = '';
  const layer = (p: Pane, cls: string, style = '') => {
    const m = p.media ? ctx.media?.layer?.(p.media) : undefined;
    const layers = m ? mediaLayersHtml(m, undefined) : undefined;
    if (layers) mediaCss = layers.css;
    return `<div class="rfc-ba-layer ${cls}"${style ? ` style="${style}"` : ''}>${layers?.under ?? ''}</div>`;
  };
  const text = (p: Pane, cls: string, at: number) =>
    `<div class="rfc-ba-half ${cls}"><div class="rfc-ba-text" data-rf-fit style="animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, at)}">` +
    `<div class="rfc-ba-label">${esc(p.label)}</div>` +
    (p.text ? `<div class="rfc-ba-line">${esc(p.text)}</div>` : '') +
    '</div></div>';
  const body =
    '<div class="rfc-ba">' +
    (props.title ? `<h2 class="rfc-ba-title" data-rf-fit>${esc(props.title)}</h2>` : '') +
    `<div class="rfc-ba-box ${across ? 'rfc-ba-across' : 'rfc-ba-down'}">` +
    layer(props.after, 'rfc-ba-after') +
    layer(props.before, 'rfc-ba-before', `animation:${anim(across ? 'rfc-ba-clip-x' : 'rfc-ba-clip-y', slide * k, EASE_OUT, slideAt * k)}`) +
    text(props.before, 'rfc-ba-h1', first * k) +
    // The after text arrives as the divider settles beside it.
    text(props.after, 'rfc-ba-h2', (slideAt + slide * 0.6) * k) +
    `<div class="rfc-ba-slide" style="animation:${anim(across ? 'rfc-ba-slide-x' : 'rfc-ba-slide-y', slide * k, EASE_OUT, slideAt * k)}"><span class="rfc-ba-divider"></span></div>` +
    '</div></div>';
  const u = 'var(--rf-unit)';
  const radius = `calc(var(--rf-radius)*${u}*.8)`;
  const css =
    `.rfc-ba{display:flex;flex-direction:column;height:100%;min-height:0}` +
    `.rfc-ba-title{flex-shrink:0;margin:0 0 calc(${u}*4);font-size:calc(${u}*7);line-height:1.1;font-weight:var(--rf-heading-weight);letter-spacing:-.015em;text-wrap:balance;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0)}}` +
    `.rfc-ba-box{position:relative;flex:1 1 auto;min-height:0;overflow:hidden;border-radius:${radius};animation:${anim('rfc-fade', 0.4 * k, EASE_OUT, first * k)}}` +
    `.rfc-ba-layer{position:absolute;inset:0;overflow:hidden}` +
    `.rfc-ba-after{background:var(--rf-surface)}` +
    `.rfc-ba-before{background:color-mix(in srgb,var(--rf-surface) 45%,var(--rf-bg))}` +
    `.rfc-ba-half{position:absolute;z-index:1;display:flex;flex-direction:column;justify-content:flex-end;padding:calc(${u}*4)}` +
    `.rfc-ba-text{max-height:100%;min-height:0;font-size:calc(${u}*${across ? 6 : 6.4})}` +
    `.rfc-ba-label{font-size:.66em;line-height:1.3;color:var(--rf-muted)}` +
    `.rfc-ba-line{margin-top:.2em;line-height:1.15;font-weight:var(--rf-heading-weight);letter-spacing:-.01em;text-wrap:balance}` +
    `.rfc-ba-slide{position:absolute;inset:0;z-index:2;pointer-events:none}` +
    `.rfc-ba-divider{position:absolute;background:var(--rf-accent)}` +
    // Across: halves left and right, the divider a vertical line, entering from the right edge.
    `.rfc-ba-across .rfc-ba-half{top:0;bottom:0;width:50%}.rfc-ba-across .rfc-ba-h1{left:0}.rfc-ba-across .rfc-ba-h2{left:50%}` +
    `.rfc-ba-across .rfc-ba-before{clip-path:inset(0 50% 0 0)}` +
    `.rfc-ba-across .rfc-ba-divider{top:0;bottom:0;left:calc(50% - ${u}*.3);width:max(2px,calc(${u}*.6))}` +
    // Down: halves top and bottom, the divider a horizontal line, entering from the bottom edge.
    `.rfc-ba-down .rfc-ba-half{left:0;right:0;height:50%}.rfc-ba-down .rfc-ba-h1{top:0}.rfc-ba-down .rfc-ba-h2{top:50%}` +
    `.rfc-ba-down .rfc-ba-before{clip-path:inset(0 0 50% 0)}` +
    `.rfc-ba-down .rfc-ba-divider{left:0;right:0;top:calc(50% - ${u}*.3);height:max(2px,calc(${u}*.6))}` +
    `@keyframes rfc-ba-clip-x{from{clip-path:inset(0 0 0 0)}to{clip-path:inset(0 50% 0 0)}}` +
    `@keyframes rfc-ba-clip-y{from{clip-path:inset(0 0 0 0)}to{clip-path:inset(0 0 50% 0)}}` +
    `@keyframes rfc-ba-slide-x{from{transform:translateX(50%)}to{transform:none}}` +
    `@keyframes rfc-ba-slide-y{from{transform:translateY(50%)}to{transform:none}}` +
    mediaCss;
  return shell('rfc-ba-host', props, ctx, body, css);
}
