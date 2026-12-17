import React from 'react';
import { Img, useCurrentFrame, useVideoConfig } from 'remotion';
import type { LogoRef, MediaRef, SceneMedia } from '@renderweld/project-schema';
import { mediaKey, mediaUrlAt, motionAt, resolveMotion } from '@renderweld/project-schema/media';
import type { EaseToken } from '@renderweld/project-schema/motion';

/**
 * Background media and logo for Remotion templates (#299). Pictures come
 * from the render's own loopback asset origin (`__assets`, staged by
 * src/render.ts); a video is one picture per frame, so frame n shows picture
 * n: frame-pure, the same in a frame-range chunk as in a whole render.
 * Remotion's <Img> holds the frame until the picture has loaded. A pan and zoom (#436) is the
 * shared closed-form `motionAt` of the frame's time, as inline styles: frame-pure too.
 */

export const BackgroundMedia: React.FC<{ media: MediaRef; assets: Record<string, SceneMedia>; unit: number; ease?: EaseToken | undefined }> = ({ media, assets, unit, ease }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const m = assets[mediaKey(media.asset, media.start)];
  if (!m) return null;
  const src = mediaUrlAt(m, frame);
  const pos = `${media.focus?.x ?? 50}% ${media.focus?.y ?? 50}%`;
  const move = resolveMotion(media.motion, { focus: media.focus, defaultEnd: (durationInFrames - 1) / fps, themeEase: ease });
  const at = move ? motionAt(move, frame / fps) : undefined;
  const moved: React.CSSProperties = at
    ? { objectPosition: `${at.focusX}% ${at.focusY}%`, transformOrigin: `${at.focusX}% ${at.focusY}%`, transform: `scale(${at.scale})` }
    : {};
  const fill: React.CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectPosition: pos };
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
      {media.fit === 'blur-fill' ? <Img src={src} style={{ ...fill, objectFit: 'cover', filter: `blur(${3 * unit}px)`, transform: 'scale(1.08)' }} /> : null}
      <Img src={src} style={{ ...fill, objectFit: media.fit === 'cover' ? 'cover' : 'contain', ...moved }} />
    </div>
  );
};

export const Logo: React.FC<{ logo: LogoRef; assets: Record<string, SceneMedia>; unit: number; box: { x: number; y: number; width: number; height: number }; width: number; height: number }> = ({ logo, assets, unit, box, width, height }) => {
  const m = assets[logo.asset];
  if (!m) return null;
  const [v, h] = logo.corner.split('-') as ['top' | 'bottom', 'left' | 'right'];
  const size = logo.size * unit;
  return (
    <Img
      src={m.url}
      style={{
        position: 'absolute',
        [v]: v === 'top' ? box.y : height - box.y - box.height,
        [h]: h === 'left' ? box.x : width - box.x - box.width,
        width: size,
        height: size,
        objectFit: 'contain',
        objectPosition: `${h} ${v}`,
      }}
    />
  );
};
