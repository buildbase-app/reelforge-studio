/**
 * Shared pieces for the hand-polished gallery reels: the canvas helpers every
 * scene script starts with, the caption timeline, and a base stylesheet the
 * reel tints with CSS variables.
 *
 * A scene script defines `scene(t)`, a pure function of time that paints the
 * canvas and adds to `ELEMENTS` for every shape it draws. `script()` wraps it
 * with the helpers and the `draw(t)` the composition seeks.
 *
 * Captions: every DOM node with `data-in`/`data-out` fades and rises in at
 * `in` and fades out at `out`. A node with `data-count` counts from
 * `data-from` (default 0) to `data-count` between `data-a` and `data-b`
 * seconds, with `data-dp` decimals and thousands separators.
 */

const HELPERS = String.raw`
var cv=document.getElementById('cv'),g=cv.getContext('2d'),W=1080,H=1920;
var sd=__SEED__;function R(){sd=(sd+0x6d2b79f5)>>>0;var t=sd;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296}
function cl(x){return x<0?0:x>1?1:x}
function seg(t,a,b){return cl((t-a)/(b-a))}
function eo(x){x=cl(x);return 1-Math.pow(1-x,3)}
function eio(x){x=cl(x);return x<.5?4*x*x*x:1-Math.pow(-2*x+2,3)/2}
function back(x){x=cl(x);var c=1.70158;return 1+(c+1)*Math.pow(x-1,3)+c*Math.pow(x-1,2)}
function lerp(a,b,f){return a+(b-a)*f}
function mix(c1,c2,f){return [Math.round(lerp(c1[0],c2[0],f)),Math.round(lerp(c1[1],c2[1],f)),Math.round(lerp(c1[2],c2[2],f))]}
function rgba(c,a){return 'rgba('+c[0]+','+c[1]+','+c[2]+','+(a==null?1:a)+')'}
function win(t,a,b,f){f=f||.4;return Math.min(seg(t,a,a+f),1-seg(t,b-f,b))}
function rr(x,y,w,h,r,fill,stroke,lw){g.beginPath();g.roundRect(x,y,w,h,r);if(fill){g.fillStyle=fill;g.fill()}if(stroke){g.strokeStyle=stroke;g.lineWidth=lw||2;g.stroke()}ELEMENTS++}
function circ(x,y,r,fill){g.fillStyle=fill;g.beginPath();g.arc(x,y,Math.max(.1,r),0,6.283);g.fill();ELEMENTS++}
function text(s,x,y,font,fill,align){g.font=font;g.fillStyle=fill;g.textAlign=align||'left';g.textBaseline='alphabetic';g.fillText(s,x,y);ELEMENTS++}
var ELEMENTS=0;
`;

const TIMELINE = String.raw`
var CAP=[].slice.call(document.querySelectorAll('[data-in]'));
var CNT=[].slice.call(document.querySelectorAll('[data-count]'));
function captions(t){CAP.forEach(function(el){var a=+el.dataset.in,b=+el.dataset.out;var o=Math.min(seg(t,a,a+.45),1-seg(t,b-.35,b));el.style.opacity=o.toFixed(3);el.style.transform='translateY('+((1-eo(seg(t,a,a+.6)))*30).toFixed(1)+'px)'});
  CNT.forEach(function(el){var f=eo(seg(t,+el.dataset.a,+el.dataset.b));var v=lerp(+(el.dataset.from||0),+el.dataset.count,f);var dp=+(el.dataset.dp||0);el.textContent=v.toLocaleString('en-US',{minimumFractionDigits:dp,maximumFractionDigits:dp})})}
var draw=function(t){ELEMENTS=0;g.setTransform(1,0,0,1,0,0);g.globalAlpha=1;scene(t);captions(t);window.__rfElements=ELEMENTS};
`;

/** The full scene script: helpers, the reel's own code (which defines `scene(t)`), the timeline. */
export function script(seed: number, body: string): string {
  return HELPERS.replace('__SEED__', String(seed)) + body + TIMELINE;
}

/**
 * Base caption styles. The reel sets `--ink`, `--soft`, `--mute`, `--card`,
 * `--line`, `--accent` and `--font` on `.hf-root`; nothing is placed below
 * y=1440, where the burned word captions sit.
 */
export const BASE_CSS = `
.hf-root{--ink:#F4F4F5;--soft:#D4D4D8;--mute:#A1A1AA;--card:rgba(24,24,27,.84);--line:rgba(244,244,245,.12);--accent:#F4F4F5;--font:"Inter Display",Inter,sans-serif}
.cap{position:absolute;left:84px;right:84px;top:220px;opacity:0;color:var(--ink);font-family:var(--font);letter-spacing:-.02em}
.cap.c{text-align:center}
.cap .k{font:500 34px/1.2 "JetBrains Mono","DejaVu Sans Mono",monospace;color:var(--mute);letter-spacing:0;margin-bottom:22px}
.cap h2{margin:0;font-size:120px;line-height:.98;font-weight:600;letter-spacing:-.045em}
.cap h2 em{font-style:normal;color:var(--accent)}
.cap p{margin:18px 0 0;font-size:52px;line-height:1.18;font-weight:500;color:var(--soft)}
.cap.hero h2{font-size:168px;letter-spacing:-.055em}
.lbl{position:absolute;opacity:0;font:500 32px/1.2 "JetBrains Mono","DejaVu Sans Mono",monospace;color:var(--mute)}
.facts{position:absolute;left:96px;right:96px;display:grid;gap:20px}
.fact{opacity:0;display:flex;justify-content:space-between;align-items:baseline;gap:24px;padding:26px 34px;border-radius:24px;background:var(--card);border:2px solid var(--line);color:var(--ink);font-family:var(--font)}
.fact span{font-size:40px;color:var(--mute)}.fact strong{font-size:56px;font-weight:600;letter-spacing:-.03em;text-align:right}
.chip{position:absolute;left:0;right:0;text-align:center;opacity:0;font:500 46px/1.2 var(--font);color:var(--ink)}
.brand{position:absolute;left:0;right:0;top:1330px;text-align:center;opacity:0;font:500 30px/1.5 "JetBrains Mono","DejaVu Sans Mono",monospace;color:var(--mute)}
.word{position:absolute;left:0;right:0;top:640px;text-align:center;opacity:0;font-family:var(--font);color:var(--ink)}
.word h1{margin:0;font-size:220px;line-height:1;font-weight:600;letter-spacing:-.06em}
.word p{margin:22px 0 0;font-size:58px;font-weight:500;color:var(--soft);letter-spacing:-.02em}
.cta{display:inline-block;margin-top:44px;padding:26px 56px;border-radius:999px;background:var(--accent);color:var(--on,#111);font:600 46px/1 var(--font);letter-spacing:-.02em}
`;
