import { formatPercent, percentShares, pollWinner, type PollProps } from '@renderweld/project-schema';
import { EASE_OUT, anim, esc, layoutOf, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/**
 * "poll": the question, then 2-5 answers, each a label and a result bar on a
 * hairline track. The answers rise in order; then every bar grows to its
 * share at once (the poll closes) and the percentages fade in as the bars
 * settle. Shares are whole percents by largest remainder, so they add up to
 * exactly 100. With `winner`, the answer with the most votes (none on a tie
 * for the most) has the accent bar and a heavier label: the card's one accent.
 * The other bars are a neutral step. One column, centred, no wider than
 * 140 units on wide frames; the answers are one fit-to-box block in em.
 */
export function poll(props: PollProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const row = l.direction === 'row';
  const votes = props.options.map((o) => o.votes);
  const shares = percentShares(votes);
  const win = props.winner ? pollWinner(votes) : -1;
  const n = props.options.length;
  const optionsAt = 0.35;
  const barsAt = optionsAt + (n - 1) * 0.16 + 0.45;
  const k = timeScale(ctx, barsAt + 1.1);
  const items = props.options
    .map(
      (o, i) =>
        `<li class="${i === win ? 'rfc-pl-win' : ''}" style="animation:${anim('rfc-rise', 0.5 * k, EASE_OUT, (optionsAt + i * 0.16) * k)}">` +
        `<span class="rfc-pl-label">${esc(o.label)}</span>` +
        `<span class="rfc-pl-pct" style="animation:${anim('rfc-fade', 0.4 * k, EASE_OUT, (barsAt + 0.55) * k)}">${esc(formatPercent(shares[i]!, 0, props.locale))}</span>` +
        `<span class="rfc-pl-track"><span class="rfc-pl-bar" style="width:${shares[i]}%;animation:${anim('rfc-pl-grow', 0.9 * k, EASE_OUT, barsAt * k)}"></span></span>` +
        '</li>'
    )
    .join('');
  const body =
    `<div class="rfc-pl" data-rf-fit data-rf-fit-tol=".05" data-rf-fit-min="${Math.floor(l.unit * 2.4)}">` +
    `<h2 class="rfc-pl-q">${esc(props.question)}</h2>` +
    `<ol class="rfc-pl-list">${items}</ol>` +
    (props.note ? `<p class="rfc-pl-note" style="animation:${anim('rfc-fade', 0.4 * k, EASE_OUT, (barsAt + 0.55) * k)}">${esc(props.note)}</p>` : '') +
    '</div>';
  const u = 'var(--rf-unit)';
  const css =
    `.rfc-pl-host .rfc-body{justify-content:center;align-items:center}` +
    `.rfc-pl{width:min(100%,calc(${u}*140));max-height:100%;min-height:0;font-size:calc(${u}*${row ? 4.6 : 5})}` +
    `.rfc-pl-q{margin:0 0 1.1em;font-size:1.45em;line-height:1.12;font-weight:var(--rf-heading-weight);letter-spacing:-.015em;text-wrap:balance;overflow-wrap:break-word;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0)}}` +
    `.rfc-pl-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:.95em}` +
    `.rfc-pl-list li{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:1em;row-gap:.35em;align-items:baseline}` +
    `.rfc-pl-label{line-height:1.2;text-wrap:pretty;overflow-wrap:break-word}` +
    `.rfc-pl-pct{font-variant-numeric:tabular-nums;color:var(--rf-muted)}` +
    `.rfc-pl-track{grid-column:1/-1;height:.5em;border-radius:.25em;overflow:hidden;background:color-mix(in srgb,var(--rf-text) 12%,var(--rf-bg))}` +
    `.rfc-pl-bar{display:block;height:100%;border-radius:inherit;background:color-mix(in srgb,var(--rf-text) 45%,var(--rf-bg))}` +
    `.rfc-pl-win .rfc-pl-label,.rfc-pl-win .rfc-pl-pct{font-weight:600;color:var(--rf-text)}` +
    `.rfc-pl-win .rfc-pl-bar{background:var(--rf-accent)}` +
    `.rfc-pl-note{margin:1.4em 0 0;font-size:.72em;line-height:1.3;color:var(--rf-muted)}` +
    `@keyframes rfc-pl-grow{from{width:0}}`;
  return shell('rfc-pl-host', props, ctx, body, css);
}
