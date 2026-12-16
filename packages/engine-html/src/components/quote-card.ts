import type { QuoteCardProps } from '@renderweld/project-schema';
import { EASE_OUT, anim, esc, layoutOf, px, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/**
 * "quote-card": an accent opening mark, the quotation (its closing mark kept
 * with the last word) and the attribution under a short accent rule. The
 * words ink in from a faint grey to full colour at a reading pace (about 15
 * words a second at most, all of them by 45 % of the scene), then the author
 * and source rise in. The quote is the only part that shrinks to fit; on wide
 * frames its line length is capped so it reads as a paragraph, not a banner.
 */
export function quoteCard(props: QuoteCardProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const words = props.quote.trim().split(/\s+/);
  const start = 0.35;
  const per = Math.min(0.07, Math.max(0.01, (ctx.seconds * 0.45 - start) / words.length));
  const inked = start + words.length * per + 0.4;
  const k = timeScale(ctx, inked + 0.6);
  const quote = words
    .map((w, i) => `<span style="animation:${anim('rfc-ink', 0.4 * k, EASE_OUT, (start + i * per) * k)}">${esc(w)}${i === words.length - 1 ? '&#8221;' : ''}</span>`)
    .join(' ');
  const body =
    '<figure class="rfc-q">' +
    '<div class="rfc-q-mark" data-rf-decoration>&#8220;</div>' +
    `<blockquote class="rfc-q-text" data-rf-fit data-rf-fit-min="${Math.floor(l.unit * 3.2)}">${quote}</blockquote>` +
    '<figcaption class="rfc-q-by" data-rf-fit><div class="rfc-q-rule"></div>' +
    `<div class="rfc-q-author">${esc(props.author)}</div>` +
    (props.source ? `<div class="rfc-q-source">${esc(props.source)}</div>` : '') +
    '</figcaption></figure>';
  const u = 'var(--rf-unit)';
  const measure = l.direction === 'row' ? `max-width:${px(135 * l.unit)};` : '';
  const css =
    `.rfc-q-host .rfc-body{justify-content:center}` +
    `.rfc-q{margin:0;display:flex;flex-direction:column;align-items:flex-start;max-height:100%;min-height:0;${measure}}` +
    `.rfc-q>*{flex-shrink:0;max-width:100%}` +
    `.rfc-q-mark{height:calc(${u}*10);font-size:calc(${u}*18);line-height:.9;font-weight:700;color:var(--rf-accent);animation:${anim('rfc-rise', 0.5 * k, EASE_OUT, 0)}}` +
    `.rfc-q-text{flex-shrink:1;min-height:0;width:100%;margin:0;font-size:calc(${u}*7);line-height:1.24;font-weight:500;letter-spacing:-.01em;text-wrap:pretty}` +
    `.rfc-q-text>span{animation-fill-mode:both}` +
    `.rfc-q-by{width:100%;margin-top:calc(${u}*5);font-size:calc(${u}*4.6);animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, inked * k)}}` +
    `.rfc-q-rule{width:calc(${u}*8);height:calc(${u}*.6);border-radius:calc(${u}*.3);background:var(--rf-accent);margin-bottom:calc(${u}*2.4)}` +
    `.rfc-q-author{line-height:1.25;font-weight:600}` +
    `.rfc-q-source{margin-top:.18em;font-size:.83em;line-height:1.3;color:var(--rf-muted)}` +
    `@keyframes rfc-ink{from{color:color-mix(in srgb,var(--rf-text) 28%,var(--rf-bg))}to{color:var(--rf-text)}}`;
  return shell('rfc-q-host', props, ctx, body, css);
}
