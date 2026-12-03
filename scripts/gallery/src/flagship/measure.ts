/**
 * Measures a flagship reel for the gallery bar (studio #807): loads the
 * composition in Chromium, seeks it every `step` seconds and counts, per
 * sampled frame:
 *
 * - htmlComponents: what the frame is made of, the shapes `draw(t)` paints on
 *   the canvas (`window.__rfElements`) plus the composition's DOM elements;
 * - animations: the painted shapes that move or change between that frame
 *   and the next one (1/30 s later), found by recording every canvas draw
 *   call and comparing the two frames shape by shape.
 *
 * Each count is the minimum over the sampled frames, so "1,000+" holds for
 * the whole reel, not just its busiest moment.
 *
 *   tsx scripts/gallery/src/flagship/measure.ts [slug...] [--write]
 *
 * prints the counts as JSON; --write stores them in counts.json, which the
 * gallery entry reads (a browser test checks the file still matches).
 */
import { createRequire } from 'node:module';
import type { FlagshipReel } from './kit';

export interface MeasuredCounts {
  htmlComponents: number;
  animations: number;
  /** Seconds between sampled frames. */
  step: number;
  samples: number;
}

/** Wraps the canvas API so every finished shape leaves a signature in `window.__rfShapes`. */
const RECORDER = `(() => {
  const P = CanvasRenderingContext2D.prototype;
  let path = [];
  window.__rfShapes = [];
  const r = (v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : typeof v === 'string' ? v : '');
  const style = (g) => [g.fillStyle, g.strokeStyle, r(g.globalAlpha), r(g.lineWidth)].map((s) => (typeof s === 'object' ? 'grad' : String(s))).join(',');
  // Where a shape lands on screen: the transform's linear part to 1/1000 and its offset to 0.1 px,
  // so a slow camera push (a fraction of a pixel per frame at the edges) still reads as movement.
  const tf = (g) => { const m = g.getTransform(); return [m.a, m.b, m.c, m.d].map((v) => Math.round(v * 1000) / 1000).concat([m.e, m.f].map(r)).join(','); };
  // A primitive starts with moveTo, arc, ellipse, rect or roundRect; lineTo and curves extend the current one.
  // Path2D objects keep their own list, so a shape built once and filled under a moving transform still counts.
  const own = new WeakMap();
  const listOf = (o) => { if (o instanceof CanvasRenderingContext2D) return path; let l = own.get(o); if (!l) own.set(o, (l = [])); return l; };
  const P2 = Path2D.prototype;
  for (const proto of [P, P2]) {
    for (const k of ['moveTo', 'arc', 'arcTo', 'ellipse', 'rect', 'roundRect']) {
      const f = proto[k]; if (!f) continue;
      proto[k] = function (...a) { listOf(this).push(k + a.map(r).join(',')); return f.apply(this, a); };
    }
    for (const k of ['lineTo', 'bezierCurveTo', 'quadraticCurveTo', 'closePath']) {
      const f = proto[k]; if (!f) continue;
      proto[k] = function (...a) { const l = listOf(this); const s = k + a.map(r).join(','); if (l.length) l[l.length - 1] += ';' + s; else l.push(s); return f.apply(this, a); };
    }
  }
  P2.addPath = ((f) => function (p, m) { const l = listOf(this); for (const x of listOf(p)) l.push(x + (m ? '@' + [m.a, m.b, m.c, m.d, m.e, m.f].map(r).join(',') : '')); return f.call(this, p, m); })(P2.addPath);
  P.beginPath = ((f) => function (...a) { path = []; return f.apply(this, a); })(P.beginPath);
  for (const k of ['fill', 'stroke']) {
    const f = P[k];
    P[k] = function (...a) { const src = a[0] instanceof Path2D ? listOf(a[0]) : path; const st = k + '|' + style(this) + '|' + tf(this); for (const p of src) window.__rfShapes.push(p + '|' + st); return f.apply(this, a); };
  }
  for (const k of ['fillRect', 'strokeRect', 'fillText', 'strokeText', 'drawImage']) {
    const f = P[k];
    P[k] = function (...a) { window.__rfShapes.push(k + '|' + a.filter((x) => typeof x !== 'object').map(r).join(',') + '|' + style(this) + '|' + tf(this)); return f.apply(this, a); };
  }
})();`;

export async function measureReel(reel: FlagshipReel, chromiumPath?: string, step = 0.5): Promise<MeasuredCounts> {
  const { chromium } = createRequire(import.meta.url)('playwright') as typeof import('playwright');
  const browser = await chromium.launch({ executablePath: chromiumPath || process.env.REELFORGE_CHROMIUM_PATH || process.env.RENDERWELD_CHROMIUM_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
    await page.addInitScript(RECORDER);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto("about:blank");
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:1080px;height:1920px;overflow:hidden;background:#000}</style></head><body><div id="rf" style="position:relative;width:1080px;height:1920px">${reel.html}</div></body></html>`);
    const frame = async (t: number) =>
      page.evaluate((tt) => {
        const w = window as unknown as { __rfSeek: (t: number) => void; __rfElements: number; __rfShapes: string[] };
        w.__rfShapes = [];
        w.__rfSeek(tt);
        return { elements: w.__rfElements, shapes: w.__rfShapes, dom: document.querySelectorAll('#rf *').length };
      }, t);
    let html = Infinity;
    let anim = Infinity;
    let samples = 0;
    for (let t = 0; t < reel.duration - 1 / 30; t += step) {
      const a = await frame(t);
      const b = await frame(t + 1 / 30);
      const n = Math.max(a.shapes.length, b.shapes.length);
      let changed = 0;
      for (let i = 0; i < n; i++) if (a.shapes[i] !== b.shapes[i]) changed++;
      if (process.env.RF_MEASURE_DEBUG) console.error(reel.slug, t.toFixed(1), a.elements + a.dom, changed, n);
      html = Math.min(html, a.elements + a.dom);
      anim = Math.min(anim, changed);
      samples++;
    }
    if (errors.length) throw new Error(`${reel.slug}: page errors while measuring: ${errors.join('; ')}`);
    return { htmlComponents: html, animations: anim, step, samples };
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && /measure\.ts$/.test(process.argv[1])) {
  const { FLAGSHIP } = await import('./index');
  const args = process.argv.slice(2);
  const write = args.includes('--write');
  const want = args.filter((a) => !a.startsWith('--'));
  const out: Record<string, MeasuredCounts> = {};
  for (const reel of FLAGSHIP.filter((r) => !want.length || want.includes(r.slug))) out[reel.slug] = await measureReel(reel);
  if (write) {
    const { readFileSync, writeFileSync } = await import('node:fs');
    const file = new URL('./counts.json', import.meta.url);
    const all = { ...(JSON.parse(readFileSync(file, 'utf8')) as Record<string, MeasuredCounts>), ...out };
    const sorted = Object.fromEntries(Object.keys(all).sort().map((k) => [k, all[k]]));
    writeFileSync(file, JSON.stringify(sorted, null, 2) + '\n');
  }
  console.log(JSON.stringify(out, null, 2));
}
