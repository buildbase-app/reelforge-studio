import { fill, h } from '../dom';

/**
 * <rw-player> (#354): one render, or the variants of one render side by side, under one set of controls: play,
 * a frame-exact scrubber with the scene timeline, step by one frame, and jump to a scene. A small custom element
 * with no framework and no inline style, so it runs under the views' strict CSP and in the dashboard alike.
 */
export interface PlayerSource {
  label: string;
  kind: string;
  src?: string;
  poster?: string;
  width: number;
  height: number;
}
export interface PlayerScene {
  sceneId: string;
  start: number;
  end: number;
}
export interface PlayerData {
  title: string;
  fps: number;
  frames: number;
  sources: PlayerSource[];
  scenes: PlayerScene[];
}

/** Frame 43 at 30 fps -> "0:01.43" (minutes, seconds and the frame within the second). */
export function timecode(frame: number, fps: number): string {
  const f = Math.max(0, Math.round(frame));
  const whole = Math.floor(f / fps);
  const ff = String(Math.round(f - whole * fps)).padStart(2, '0');
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}.${ff}`;
}

export const sceneAt = (scenes: PlayerScene[], frame: number) => scenes.find((s) => frame >= s.start && frame <= s.end)?.sceneId ?? null;

export class RwPlayer extends HTMLElement {
  private d: PlayerData | null = null;
  private media: HTMLMediaElement[] = [];
  private range = h('input', { type: 'range', min: '0', step: '1', value: '0', class: 'scrub' });
  private readout = h('p', { class: 'readout mono', 'aria-hidden': 'true' });
  private playBtn = h('button', { type: 'button', class: 'btn btn-primary play' }, 'Play');
  private sceneList = h('ol', { class: 'scene-jumps' });

  /** The frame on screen (the first source's). */
  get frame(): number {
    return Number(this.range.value);
  }

  set data(d: PlayerData) {
    this.d = d;
    this.render();
  }

  private render(): void {
    const d = this.d;
    if (!d) return;
    this.media = [];
    const screens = d.sources.map((s, i) => {
      const label = `${d.title}${d.sources.length > 1 ? `, ${s.label}` : ''}, ${s.width} × ${s.height}`;
      let el: HTMLElement;
      if (s.kind === 'video' && s.src) {
        const v = h('video', { preload: 'metadata', playsinline: true, muted: d.sources.length > 1 && i > 0, width: s.width, height: s.height, 'aria-label': label, ...(s.poster ? { poster: s.poster } : {}) });
        v.src = s.src;
        v.addEventListener('error', () => this.dispatchEvent(new CustomEvent('rw-media-error', { bubbles: true })));
        this.media.push(v);
        el = v;
      } else if (s.kind === 'audio' && s.src) {
        el = h('audio', { controls: true, preload: 'metadata', 'aria-label': label, src: s.src });
      } else {
        el = h('img', { alt: label, width: s.width, height: s.height, src: s.kind === 'image' ? s.src : s.poster });
      }
      return h('figure', { class: 'screen-fig' }, h('div', { class: 'screen' }, el), d.sources.length > 1 ? h('figcaption', { class: 'meta' }, `${s.label} · ${s.width} × ${s.height}`) : null);
    });
    const hasVideo = this.media.length > 0;
    this.range.max = String(Math.max(0, d.frames - 1));
    this.range.setAttribute('aria-label', 'Frame');
    this.range.oninput = () => this.seek(Number(this.range.value));
    this.playBtn.onclick = () => this.toggle();
    const step = (n: number) => h('button', { type: 'button', class: 'btn btn-quiet', 'aria-label': n < 0 ? 'Previous frame' : 'Next frame', onclick: () => this.seek(this.frame + n) }, n < 0 ? '‹' : '›');
    const main = this.media[0];
    if (main) {
      main.addEventListener('timeupdate', () => this.show(Math.min(d.frames - 1, Math.floor(main.currentTime * d.fps + 1e-6))));
      main.addEventListener('ended', () => this.setPlaying(false));
      main.addEventListener('pause', () => this.setPlaying(false));
      main.addEventListener('play', () => this.setPlaying(true));
    }
    fill(
      this.sceneList,
      d.scenes.map((s) => h('li', null, h('button', { type: 'button', class: 'scene-jump', onclick: () => this.seek(s.start) }, h('span', null, s.sceneId), h('span', { class: 'mono sub' }, timecode(s.start, d.fps)))))
    );
    fill(
      this,
      h('div', { class: d.sources.length > 1 ? 'screens multi' : 'screens' }, screens),
      hasVideo
        ? h(
            'div',
            { class: 'controls' },
            h('div', { class: 'transport' }, this.playBtn, step(-1), step(1), this.readout),
            h('label', { class: 'scrub-wrap' }, h('span', { class: 'sr-only' }, 'Frame'), this.range),
            d.scenes.length > 1 ? h('nav', { 'aria-label': 'Scenes' }, this.sceneList) : null
          )
        : null
    );
    this.show(0);
  }

  private setPlaying(on: boolean): void {
    this.playBtn.textContent = on ? 'Pause' : 'Play';
    if (!on) for (const m of this.media.slice(1)) m.pause();
  }

  toggle(): void {
    const main = this.media[0];
    if (!main) return;
    if (main.paused) {
      for (const m of this.media) {
        if (m !== main) m.currentTime = main.currentTime;
        void m.play().catch(() => undefined);
      }
    } else for (const m of this.media) m.pause();
  }

  /** Show exactly frame `f` in every source (the middle of the frame, so rounding never lands on its neighbour). */
  seek(f: number): void {
    const d = this.d;
    if (!d) return;
    const frame = Math.max(0, Math.min(d.frames - 1, Math.round(f)));
    for (const m of this.media) {
      m.pause();
      m.currentTime = (frame + 0.5) / d.fps;
    }
    this.show(frame);
  }

  private show(frame: number): void {
    const d = this.d;
    if (!d) return;
    this.range.value = String(frame);
    const scene = sceneAt(d.scenes, frame);
    const text = `${timecode(frame, d.fps)} · frame ${frame + 1} of ${d.frames}${scene ? ` · ${scene}` : ''}`;
    this.readout.textContent = text;
    this.range.setAttribute('aria-valuetext', text);
    for (const li of this.sceneList.querySelectorAll('button')) li.setAttribute('aria-current', String(li.firstElementChild?.textContent === scene));
  }
}

if (!customElements.get('rw-player')) customElements.define('rw-player', RwPlayer);
