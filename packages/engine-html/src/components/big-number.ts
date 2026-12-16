import { DEFAULT_NUMBER_LOCALE, formatNumber, localeDigits, type BigNumberProps } from '@renderweld/project-schema';
import { EASE_OUT, anim, esc, layoutOf, px, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/** Most whole turns a digit column makes before it settles, so a large count still reads as rolling digits, not a blur. */
const MAX_TURNS = 2;

export interface DigitColumn {
  /** Digit glyphs from top to bottom; '' is a blank cell (a place the start value does not have). */
  cells: string[];
}

/**
 * The odometer: one column per digit of the formatted end value, each a strip
 * of cells that slides up from the start value's digit at that place to the
 * end value's digit, passing every digit in between (at most MAX_TURNS whole
 * turns, then straight to the right digit), so every column lands on its
 * digit at the same moment. Other characters (grouping, decimal sign, minus)
 * stay still. Digits are the locale's own glyphs.
 */
export function odometer(props: Pick<BigNumberProps, 'value' | 'from' | 'decimals' | 'locale'>): Array<string | DigitColumn> {
  const locale = props.locale ?? DEFAULT_NUMBER_LOCALE;
  const decimals = props.decimals ?? 0;
  const glyphs = localeDigits(locale);
  const scale = 10 ** decimals;
  const end = Math.round(Math.abs(props.value) * scale);
  const start = Math.round(Math.abs(props.from ?? 0) * scale);
  const startDigits = String(start).length;
  const text = [...formatNumber(props.value, decimals, locale)];
  const out: Array<string | DigitColumn> = [];
  let place = 0;
  for (let i = text.length - 1; i >= 0; i--) {
    const ch = text[i]!;
    const d = glyphs.indexOf(ch);
    if (d < 0) {
      out.unshift(ch);
      continue;
    }
    const p = 10 ** place;
    const blank = place >= startDigits && place > 0;
    const s = blank ? 0 : Math.floor(start / p) % 10;
    let steps = Math.floor(end / p) - Math.floor(start / p);
    const dir = steps < 0 ? -1 : 1;
    steps = Math.abs(steps);
    if (steps > MAX_TURNS * 10) steps = MAX_TURNS * 10 + ((((d - s) * dir) % 10) + 10) % 10;
    const cells = [blank ? '' : glyphs[s]!];
    for (let j = 1; j <= steps; j++) cells.push(glyphs[(((s + dir * j) % 10) + 10) % 10]!);
    out.unshift({ cells });
    place++;
  }
  return out;
}

/**
 * "big-number": the figure (accent, heading weight, tabular digits) counts to
 * its value on the odometer, an accent rule draws under it, then the label
 * and the comparison rise in. Left aligned in the content safe area; the
 * figure is one line and shrinks to fit the width.
 */
export function bigNumber(props: BigNumberProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const count = 1.6;
  const k = timeScale(ctx, count + 0.5);
  const roll = anim('rfc-roll', count * k, EASE_OUT, 0.15 * k);
  const figure = odometer(props)
    .map((c) => {
      if (typeof c === 'string') return `<span class="rfc-bn-sep">${esc(c)}</span>`;
      const travel = c.cells.length - 1;
      const cells = c.cells.map((g) => `<span>${g ? esc(g) : '&#8199;'}</span>`).join('');
      return `<span class="rfc-bn-col"><span class="rfc-bn-strip" style="--rfc-to:${-travel * 1.1}em${travel ? `;animation:${roll}` : ''}">${cells}</span></span>`;
    })
    .join('');
  const body =
    '<div class="rfc-bn">' +
    `<div class="rfc-bn-fig" data-rf-fit data-rf-fit-min="${Math.floor(l.unit * 3)}">` +
    (props.prefix ? `<span class="rfc-bn-affix">${esc(props.prefix)}</span>` : '') +
    figure +
    (props.suffix ? `<span class="rfc-bn-affix">${esc(props.suffix)}</span>` : '') +
    '</div>' +
    '<div class="rfc-bn-rule"></div>' +
    `<div class="rfc-bn-label" data-rf-fit>${esc(props.label)}</div>` +
    (props.context ? `<div class="rfc-bn-context" data-rf-fit>${esc(props.context)}</div>` : '') +
    '</div>';
  const u = 'var(--rf-unit)';
  const measure = l.direction === 'row' ? `max-width:${px(150 * l.unit)};` : '';
  const css =
    `.rfc-bn-host .rfc-body{justify-content:center}` +
    `.rfc-bn{display:flex;flex-direction:column;align-items:flex-start;max-height:100%;${measure}}` +
    `.rfc-bn>*{flex-shrink:0;max-width:100%}` +
    `.rfc-bn-fig{width:100%;white-space:nowrap;font-size:calc(${u}*24);line-height:1.1;font-weight:var(--rf-heading-weight);letter-spacing:-.02em;color:var(--rf-accent);font-variant-numeric:tabular-nums lining-nums;animation:${anim('rfc-fade', 0.3 * k, EASE_OUT, 0)}}` +
    `.rfc-bn-col{display:inline-block;height:1.1em;overflow:hidden;vertical-align:top}` +
    `.rfc-bn-strip{display:block;transform:translateY(var(--rfc-to))}` +
    `.rfc-bn-strip>span{display:block;height:1.1em;text-align:center}` +
    `.rfc-bn-sep,.rfc-bn-affix{display:inline-block;vertical-align:top}` +
    `.rfc-bn-affix{font-size:.62em;line-height:1.775;color:var(--rf-text);margin:0 .06em}` +
    `.rfc-bn-rule{width:calc(${u}*14);height:calc(${u}*.8);margin:calc(${u}*3) 0 calc(${u}*3.5);border-radius:calc(${u}*.4);background:var(--rf-accent);transform-origin:0 50%;animation:${anim('rfc-grow', 0.7 * k, EASE_OUT, 0.5 * k)}}` +
    `.rfc-bn-label{width:100%;font-size:calc(${u}*5.6);line-height:1.25;font-weight:600;text-wrap:balance;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0.7 * k)}}` +
    `.rfc-bn-context{margin-top:calc(${u}*1.6);font-size:calc(${u}*4.2);line-height:1.3;color:var(--rf-muted);font-variant-numeric:tabular-nums;animation:${anim('rfc-rise', 0.6 * k, EASE_OUT, 0.85 * k)}}` +
    `@keyframes rfc-roll{from{transform:translateY(0)}to{transform:translateY(var(--rfc-to))}}` +
    `@keyframes rfc-grow{from{transform:scaleX(0)}to{transform:none}}`;
  return shell('rfc-bn-host', props, ctx, body, css);
}
