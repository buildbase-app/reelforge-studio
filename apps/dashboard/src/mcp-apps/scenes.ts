import { h } from '../dom';
import { timecode } from './player';

/** The scene list shared by the storyboard and the QA report: timings, a thumbnail, and the issues of each scene. */
export interface Issue {
  path: string;
  message: string;
  level: 'error' | 'warning';
}

/** "scenes.2.props.title" -> 2; anything else (output, audio, brief) is about the project. */
export const sceneIndex = (path: string) => {
  const m = /^scenes\.(\d+)(\.|$)/.exec(path);
  return m ? Number(m[1]) : null;
};

export function issueList(issues: Issue[]): HTMLElement | null {
  if (!issues.length) return null;
  return h(
    'ul',
    { class: 'checks issues' },
    issues.map((i) => h('li', { class: i.level === 'error' ? 'fail' : 'warn' }, h('span', { class: 'dot', 'aria-hidden': 'true' }), h('span', null, i.message, ' ', h('span', { class: 'sub mono' }, i.path)), h('span', { class: 'sub' }, i.level === 'error' ? 'Error' : 'Warning')))
  );
}

/** Draw one tile of the contact sheet into a canvas (no style attribute; the sheet is a signed link to this server). */
function thumb(sheet: HTMLImageElement | null, tile: { x: number; y: number; w: number; h: number; frame: number } | undefined, label: string): HTMLElement {
  if (!sheet || !tile) return h('div', { class: 'thumb empty-thumb', role: 'img', 'aria-label': `${label}: no picture yet` });
  const c = h('canvas', { class: 'thumb', width: tile.w, height: tile.h, role: 'img', 'aria-label': `${label}, frame ${tile.frame + 1}` });
  const draw = () => c.getContext('2d')?.drawImage(sheet, tile.x, tile.y, tile.w, tile.h, 0, 0, tile.w, tile.h);
  if (sheet.complete && sheet.naturalWidth) draw();
  else sheet.addEventListener('load', draw, { once: true });
  return c;
}

export function sceneList(view: any, issues: Issue[], thumbs = true): HTMLElement {
  const t = view.thumbnails;
  let sheet: HTMLImageElement | null = null;
  if (t?.sheet) {
    sheet = new Image();
    sheet.src = t.sheet;
  }
  return h(
    'ol',
    { class: thumbs ? 'scenes' : 'scenes no-thumbs' },
    (view.scenes as Array<{ id: string; startFrame: number; durationFrames: number; durationSeconds: number; engine: string; template?: string }>).map((s, i) =>
      h(
        'li',
        { class: 'scene' },
        thumbs ? thumb(sheet, t?.tiles?.[s.id], `Scene ${s.id}`) : null,
        h(
          'div',
          { class: 'scene-body' },
          h('h3', null, s.id),
          h('p', { class: 'meta' }, s.template ? `${s.template} · ${s.engine}` : s.engine),
          h('p', { class: 'mono timing' }, `${timecode(s.startFrame, view.fps)} – ${timecode(s.startFrame + s.durationFrames, view.fps)} · ${s.durationSeconds.toFixed(2)} s · ${s.durationFrames} frames`),
          issueList(issues.filter((x) => sceneIndex(x.path) === i))
        )
      )
    )
  );
}

export const issuesOf = (report: { errors?: Array<{ path: string; message: string }>; warnings?: Array<{ path: string; message: string }> }): Issue[] => [
  ...(report.errors ?? []).map((e) => ({ ...e, level: 'error' as const })),
  ...(report.warnings ?? []).map((w) => ({ ...w, level: 'warning' as const })),
];
