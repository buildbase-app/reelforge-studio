import type { SceneHold } from './plugins';
import { sceneTimes, templateHoldsOnTimeline } from './videoqa';

/**
 * The poster stored with every render and preview (#312, `render.poster.*`): which frame, how wide, which format.
 * It is cut from the finished picture by FFmpeg after the checks (no re-render).
 */
export interface PosterSettings {
  select: 'auto' | 'first' | 'middle' | 'at';
  atSeconds: number;
  width: number;
  format: 'png' | 'jpg';
}

export const POSTER_DEFAULTS: Readonly<PosterSettings> = Object.freeze({ select: 'auto', atSeconds: 1, width: 540, format: 'png' });

/** The file names a poster may have (the only ones get_render_output links and the output route serves). */
export const POSTER_FILE_PATTERN = /^poster\.(png|jpg)$/;
export const posterFile = (format: PosterSettings['format']) => `poster.${format}` as const;

/** What the render manifest records about its poster (`poster`). */
export interface PosterManifest {
  file: string;
  select: PosterSettings['select'];
  /** Why this frame: the template's hold after the first scene's entrance, the first scene's middle, ... */
  reason: 'first_scene_hold' | 'first_scene_middle' | 'first_frame' | 'middle_frame' | 'at_seconds';
  /** Time on the delivered video, seconds. */
  atSeconds: number;
  /** Frame index on the delivered video (a GIF's own frames for GIF output). */
  frame: number;
  width: number;
  height: number;
  bytes: number;
}

/**
 * The poster's time on the timeline, seconds (#312). `auto`: the first frame of the first hold the first scene's
 * template reports (#972, D-162: where its entrance has finished and its card holds), else the middle of the first
 * scene: a first frame is often still empty (an entrance starts from nothing). Clamped to the last frame.
 */
export function posterTime(
  settings: Pick<PosterSettings, 'select' | 'atSeconds'>,
  clips: ReadonlyArray<{ sceneId: string; startFrame: number; frames: number; holds?: ReadonlyArray<SceneHold> }>,
  fps: number,
  totalFrames: number
): { seconds: number; reason: PosterManifest['reason'] } {
  const last = Math.max(0, totalFrames - 1) / fps;
  const clamp = (s: number) => Math.min(Math.max(0, s), last);
  switch (settings.select) {
    case 'first':
      return { seconds: 0, reason: 'first_frame' };
    case 'middle':
      return { seconds: clamp(Math.floor(totalFrames / 2) / fps), reason: 'middle_frame' };
    case 'at':
      return { seconds: clamp(settings.atSeconds), reason: 'at_seconds' };
    default: {
      const times = sceneTimes(clips, fps);
      const first = times[0];
      if (!first) return { seconds: 0, reason: 'first_frame' };
      const hold = templateHoldsOnTimeline(clips, times).find((h) => h.sceneId === first.sceneId);
      if (hold) return { seconds: clamp(hold.start), reason: 'first_scene_hold' };
      return { seconds: clamp(Math.floor(((first.start + first.end) / 2) * fps) / fps), reason: 'first_scene_middle' };
    }
  }
}

/** The FFmpeg filter that picks frame `frame` and scales it to `width` (never wider than the video). */
export function posterFilter(frame: number, width: number, videoWidth: number): string {
  const w = Math.min(width, videoWidth);
  return `select=eq(n\\,${frame}),scale=${w}:-2`;
}
