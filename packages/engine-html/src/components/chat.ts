import type { ChatProps } from '@renderweld/project-schema';
import { EASE_OUT, anim, esc, layoutOf, s3, shell, timeScale, type ComponentContext, type ComponentDom } from './shared';

/** Seconds a message is held before the next one: half a second plus a second for every 15 characters, at least 0.9 s. */
export const readSeconds = (text: string) => Math.max(0.9, 0.4 + text.length / 15);
/** How long the typing dots show before a left message. */
export const TYPING_SECONDS = 0.8;

/** When each message appears (seconds at speed 1), and when the last one has been read. */
export function chatTimes(props: ChatProps): { at: number[]; end: number } {
  const at: number[] = [];
  let t = 0.15;
  props.messages.forEach((m, i) => {
    if (props.typing && m.side === 'left') t += TYPING_SECONDS;
    at.push(t);
    if (i < props.messages.length - 1) t += readSeconds(m.text);
  });
  return { at, end: t + readSeconds(props.messages.at(-1)!.text) };
}

/**
 * "chat": a conversation in plain bubbles on two sides, revealed one message
 * at a time. Each message is held for a reading time from its length
 * (`readSeconds`); when the scene is shorter than the whole reading time the
 * timeline is compressed to fit (and the theme speed applies as everywhere),
 * so the last message is still read before the exit. Right is the person the
 * story follows (an accent tint over the surface: the one accent), left the
 * other (the surface tone). No tails, ticks, avatars or timestamps, so it
 * reads as no particular app. A name sits over the first message of each
 * turn. With `typing`, three dots show on the left before each left message,
 * in the very place the message then takes, so nothing shifts; they brighten
 * once in turn and do not loop. The whole chat is laid out from the start
 * (one fit-to-box block, centred, at most 120 units wide), so a message never
 * moves the others.
 */
export function chat(props: ChatProps, ctx: ComponentContext): ComponentDom {
  const l = layoutOf(ctx);
  const row = l.direction === 'row';
  const { at, end } = chatTimes(props);
  const k = timeScale(ctx, end, 1);
  const rows = props.messages
    .map((m, i) => {
      const turn = i === 0 || props.messages[i - 1]!.side !== m.side;
      const name = turn ? props.names?.[m.side] : undefined;
      const show = `animation-delay:${s3(at[i]! * k)}`;
      const typing =
        props.typing && m.side === 'left'
          ? `<div class="rfc-ct-typing" style="animation:${anim('rfc-ct-typing', TYPING_SECONDS * k, 'linear', (at[i]! - TYPING_SECONDS) * k)}">` +
            [0, 1, 2].map((d) => `<span style="animation-delay:${s3((at[i]! - TYPING_SECONDS + 0.15 + d * 0.17) * k)}"></span>`).join('') +
            '</div>'
          : '';
      return (
        `<div class="rfc-ct-row rfc-ct-${m.side}${turn && i > 0 ? ' rfc-ct-turn' : ''}">` +
        (name ? `<div class="rfc-ct-name" style="${show}">${esc(name)}</div>` : '') +
        `<div class="rfc-ct-msg">${typing}<div class="rfc-ct-bubble" style="${show}">${esc(m.text)}</div></div>` +
        '</div>'
      );
    })
    .join('');
  const body = `<div class="rfc-ct" data-rf-fit data-rf-fit-tol=".05" data-rf-fit-min="${Math.floor(l.unit * 2.4)}">${rows}</div>`;
  const u = 'var(--rf-unit)';
  const css =
    `.rfc-ct-host .rfc-body{justify-content:center;align-items:center}` +
    `.rfc-ct{width:min(100%,calc(${u}*120));max-height:100%;min-height:0;display:flex;flex-direction:column;gap:.4em;font-size:calc(${u}*${row ? 4.4 : 4.8})}` +
    `.rfc-ct-row{display:flex;flex-direction:column}` +
    // One entrance for every message and name; each element sets its own delay.
    `.rfc-ct-name,.rfc-ct-bubble{animation:${anim('rfc-rise', 0.45 * k, EASE_OUT, 0)}}` +
    `.rfc-ct-left{align-items:flex-start}.rfc-ct-right{align-items:flex-end}` +
    `.rfc-ct-turn{margin-top:.7em}` +
    `.rfc-ct-name{margin:0 .9em .3em;font-size:.68em;line-height:1.2;color:var(--rf-muted)}` +
    `.rfc-ct-msg{position:relative;max-width:80%}` +
    `.rfc-ct-bubble{padding:.55em .85em;border-radius:.9em;line-height:1.3;text-wrap:pretty;overflow-wrap:break-word}` +
    `.rfc-ct-left .rfc-ct-bubble{background:var(--rf-surface)}` +
    `.rfc-ct-right .rfc-ct-bubble{background:color-mix(in srgb,var(--rf-accent) 32%,var(--rf-surface))}` +
    // The dots take the message's own place, at its top left, and leave as it arrives.
    `.rfc-ct-typing{position:absolute;left:0;top:0;display:flex;gap:.28em;padding:.85em .9em;border-radius:.9em;background:var(--rf-surface)}` +
    `.rfc-ct-typing span{width:.42em;height:.42em;border-radius:50%;background:var(--rf-muted);animation:${anim('rfc-ct-dot', 0.2 * k, EASE_OUT, 0)}}` +
    `@keyframes rfc-ct-typing{0%{opacity:0}20%,90%{opacity:1}100%{opacity:0}}` +
    `@keyframes rfc-ct-dot{from{opacity:.3}to{opacity:1}}`;
  return shell('rfc-ct-host', props, ctx, body, css);
}
