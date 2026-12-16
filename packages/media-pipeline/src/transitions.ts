import { PipelineError } from './ffmpeg';
import { rateFraction, type Rate } from './rate';

/**
 * Scene transitions at assembly (#119): the filter graph that replaces the
 * plain concat when a clip has a `transitionIn`. Engine-independent: the
 * engines render their scenes exactly as for a cut, and the transition is made
 * here from the clips.
 *
 * Timing: the timeline keeps its length. The incoming clip starts on its own
 * first frame; the transition takes its first `frames` frames, and under them
 * the outgoing clip's last frame is held. So frame k of the transition
 * (0-based) mixes the held frame and frame k of the incoming clip, and every
 * frame outside a transition is the clip's own frame, as with a cut.
 *
 * Progress: frame k of an n-frame transition is at t = (k + 1) / (n + 1)
 * through it, eased: a 1-frame transition is a 50 % mix, and neither the first
 * nor the last frame is a copy of one side (that would waste a frame).
 *
 * Filters (all in FFmpeg 5.1, the release image's build, and checked there):
 * xfade's built-in fade, wipe*, slide* and zoomin for crossfade, wipe, push and
 * zoom; fade (to and from a colour) for fade; overlay with a per-frame position
 * for slide. Built-ins work in C per plane; xfade's `custom` expressions are
 * evaluated per pixel and took about 2 s per 1080x1920 frame, so they are not
 * used. xfade has no easing option on 5.1 and takes its progress from the
 * frames' timestamps, so the timestamps of the transition's frames are set to
 * the eased progress (microseconds of a 1 s transition) and set back to one
 * frame per tick afterwards.
 */

export type ClipTransitionType = 'crossfade' | 'fade' | 'wipe' | 'push' | 'slide' | 'zoom';
export type ClipTransitionEasing = 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out';
export type ClipTransitionDirection = 'left' | 'right' | 'up' | 'down';

export interface ClipTransition {
  type: ClipTransitionType;
  /** Frames the transition takes: the first `frames` frames of the incoming clip. */
  frames: number;
  easing: ClipTransitionEasing;
  /** wipe, push, slide: the direction the edge or the picture travels. */
  direction: ClipTransitionDirection;
  /** fade: the colour it goes through, #rrggbb. */
  color: string;
}

const TICKS = 1_000_000;

/** Easing of t in [0, 1] as an FFmpeg expression of `t` (a string standing for an expression). */
function easeExpr(easing: ClipTransitionEasing, t: string): string {
  switch (easing) {
    case 'linear':
      return `(${t})`;
    case 'ease-in':
      return `pow(${t},3)`;
    case 'ease-out':
      return `(1-pow(1-(${t}),3))`;
    case 'ease-in-out':
      return `if(lt(${t},0.5),4*pow(${t},3),1-pow(2-2*(${t}),3)/2)`;
  }
}

/** The same easing in JavaScript (frame split of `fade`, the xfade offset, tests). */
export function ease(easing: ClipTransitionEasing, t: number): number {
  switch (easing) {
    case 'linear':
      return t;
    case 'ease-in':
      return t ** 3;
    case 'ease-out':
      return 1 - (1 - t) ** 3;
    case 'ease-in-out':
      return t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
  }
}

/** Eased progress of frame k (0-based) of an n-frame transition: 0 is all outgoing, 1 all incoming. */
export function transitionProgress(easing: ClipTransitionEasing, k: number, n: number): number {
  return ease(easing, (k + 1) / (n + 1));
}

/** FFmpeg expression of the eased progress of frame N (of `frames`), scaled and offset: `scale * e + add`. */
const progressExpr = (easing: ClipTransitionEasing, frames: number, n = 'N') => easeExpr(easing, `(${n}+1)/${frames + 1}`);

/** Timestamps (1/1e6 s ticks) that make a 1 s xfade or fade see `scale * e(N) + add` as its progress. */
function easedPts(easing: ClipTransitionEasing, frames: number, scale = 1, add = 0, first = 0): string {
  const n = first ? `(N+${first})` : 'N';
  return `settb=1/${TICKS},setpts='floor((${scale}*${progressExpr(easing, frames, n)}+${add})*${TICKS}+0.5)'`;
}

const XFADE: Record<'crossfade' | 'wipe' | 'push' | 'zoom', (d: ClipTransitionDirection) => string> = {
  crossfade: () => 'fade',
  wipe: (d) => `wipe${d}`,
  // xfade's slide* moves both pictures: what this API calls push.
  push: (d) => `slide${d}`,
  zoom: () => 'zoomin',
};

/** Back to one frame per tick of the output rate, in the clip's pixel format. */
const retime = (fps: Rate, pixFmt: string) => {
  const { num, den } = fraction(fps);
  return `settb=${den}/${num},setpts=N,format=${pixFmt}`;
};

function fraction(fps: Rate): { num: number; den: number } {
  const [num, den = '1'] = rateFraction(fps).split('/');
  return { num: Number(num), den: Number(den) };
}

export interface TransitionGraphInput {
  /** Label of the outgoing clip's last frame, already held for `t.frames` frames. */
  held: string;
  /** Label of the incoming clip's first `t.frames` frames. */
  head: string;
  /** Label to write the transition's frames to. */
  out: string;
  t: ClipTransition;
  fps: Rate;
  pixFmt: string;
  /** Unique prefix for intermediate labels. */
  id: string;
}

/**
 * Filters for one transition: `[held]` and `[head]` (both exactly t.frames
 * frames, timestamps from 0, one per frame) into `[out]` (t.frames frames, one
 * per tick of `fps`, in `pixFmt`).
 */
export function transitionFilters(o: TransitionGraphInput): string[] {
  const { t, id } = o;
  const n = t.frames;
  if (!Number.isInteger(n) || n < 1) throw new PipelineError('assemble', `transition ${id}: ${n} frames`);
  switch (t.type) {
    case 'crossfade':
    case 'wipe':
    case 'push':
    case 'zoom': {
      // xfade's progress is 1 - (pts - first_pts - offset) / duration; with the first frame's pts as a negative
      // offset, frame k gets 1 - e(k), and e(k) is the share of the incoming clip.
      const firstTicks = Math.floor(transitionProgress(t.easing, 0, n) * TICKS + 0.5);
      // One extra frame on each side (progress 1), trimmed off after: FFmpeg 5.1's xfade ends its output when the
      // first input reaches its end and dropped the only frame of a 1-frame transition.
      const pad = 'tpad=stop_mode=clone:stop=1';
      return [
        `[${o.held}]${pad},${easedPts(t.easing, n)}[${id}a]`,
        `[${o.head}]${pad},${easedPts(t.easing, n)}[${id}b]`,
        `[${id}a][${id}b]xfade=transition=${XFADE[t.type](t.direction)}:duration=1:offset=-${(firstTicks / TICKS).toFixed(6)},trim=end_frame=${n},${retime(o.fps, o.pixFmt)}[${o.out}]`,
      ];
    }
    case 'fade': {
      // To the colour over the frames whose progress is under one half, then from it: the incoming clip's frames
      // of the first half are under the colour and not shown.
      let half = 0;
      while (half < n && transitionProgress(t.easing, half, n) < 0.5) half++;
      const color = t.color.replace('#', '0x');
      const parts: string[] = [];
      const segs: string[] = [];
      if (half > 0) {
        parts.push(`[${o.held}]trim=end_frame=${half},${easedPts(t.easing, n, 2, 0)},fade=t=out:st=0:d=1:color=${color},${retime(o.fps, o.pixFmt)}[${id}1]`);
        segs.push(`[${id}1]`);
      } else parts.push(`[${o.held}]nullsink`);
      if (half < n) {
        parts.push(`[${o.head}]trim=start_frame=${half},setpts=PTS-STARTPTS,${easedPts(t.easing, n, 2, -1, half)},fade=t=in:st=0:d=1:color=${color},${retime(o.fps, o.pixFmt)}[${id}2]`);
        segs.push(`[${id}2]`);
      } else parts.push(`[${o.head}]nullsink`);
      parts.push(segs.length === 1 ? `${segs[0]}null[${o.out}]` : `${segs.join('')}concat=n=2:v=1:a=0[${o.out}]`);
      return parts;
    }
    case 'slide': {
      // The incoming clip moves in over the held frame. The frame number comes from the timestamp (one tick per
      // frame from 0): overlay's own `n` counts from 1 on some versions.
      const { num, den } = fraction(o.fps);
      const e = progressExpr(t.easing, n, `floor(t*${num}/${den}+0.5)`);
      const rest = `(1-${e})`;
      const [x, y] =
        t.direction === 'left' ? [`W*${rest}`, '0'] : t.direction === 'right' ? [`-W*${rest}`, '0'] : t.direction === 'up' ? ['0', `H*${rest}`] : ['0', `-H*${rest}`];
      return [`[${o.held}][${o.head}]overlay=x='${x}':y='${y}':eval=frame:format=auto,${retime(o.fps, o.pixFmt)}[${o.out}]`];
    }
  }
}
