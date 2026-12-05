/**
 * Hand-polished reel: "Aero headphones reveal" (fictional brand). One
 * HyperFrames composition, 24 s, drawn on a canvas by a pure function of time.
 * Black and white only, as the brief asks.
 *
 * The backdrop is the product's idea: a field of 1,200 points of sound. It
 * opens as noise (every point jittering), calms into smooth travelling waves
 * when the headphones arrive, and gathers into a ring for the end card. Acts:
 * the hook, active noise cancelling drawn as noise + anti-noise = silence,
 * the battery, the build and finishes, the end card. The voice-over (see
 * catalog/voice.ts) carries the story; the burned captions sit in the bottom
 * band, so nothing here is drawn below y=1440.
 */
import { composition, type FlagshipReel } from './kit';

const DUR = 24;

const SCRIPT = String.raw`
var cv=document.getElementById('cv'),g=cv.getContext('2d'),W=1080,H=1920;
var sd=20;function R(){sd=(sd+0x6d2b79f5)>>>0;var t=sd;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296}
function cl(x){return x<0?0:x>1?1:x}
function seg(t,a,b){return cl((t-a)/(b-a))}
function eo(x){x=cl(x);return 1-Math.pow(1-x,3)}
function eio(x){x=cl(x);return x<.5?4*x*x*x:1-Math.pow(-2*x+2,3)/2}
function lerp(a,b,f){return a+(b-a)*f}
function grey(v,a){return 'rgba('+v+','+v+','+v+','+a+')'}
var ELEMENTS=0;

/* ---------- the field: 30 x 40 points of sound ---------- */
var COLS=30,ROWS=40,PTS=[];
for(var r=0;r<ROWS;r++)for(var c=0;c<COLS;c++)PTS.push({c:c,r:r,x:18+c*36.6,y:24+r*48,p:R()*6.283,q:R()*6.283,f:.8+R()*2.4,a:R()});
function field(t,noise,ring,dim){
  var calm=1-noise;
  /* the noise steps ten times a second, like static */
  var tn=Math.floor(t*10)/10;
  /* the waves travel slower behind the middle scenes, so the product reads first */
  var tw=t<3.8?t*1.6:t<19.6?3.8*1.6+(t-3.8)*.5:3.8*1.6+15.8*.5+(t-19.6)*1.6;
  for(var i=0;i<PTS.length;i++){var P=PTS[i];
    var nx=Math.sin(tn*9*P.f+P.p)*26+Math.sin(tn*23+P.q)*10,ny=Math.cos(tn*11*P.f+P.q)*26;
    var wy=Math.sin(P.x/150-tw+P.r*.35)*18;
    var x=P.x+nx*noise,y=P.y+(ny-t*8)*noise+wy*calm;
    if(ring>0){var ang=i/PTS.length*6.283*3+t*.12,rad=330+(i%3)*26+Math.sin(ang*5+t*2)*8;var rx=540+Math.cos(ang)*rad,ry=820+Math.sin(ang)*rad;var e=eio(ring);x=lerp(x,rx,e);y=lerp(y,ry,e)}
    var size=lerp(3,3.4+1.4*Math.sin(P.x/90-tw*1.25+P.r*.3),calm);
    var al=(lerp(.16+P.a*.5,.32+.28*Math.sin(P.x/120-tw+P.r*.35+1),calm))*dim;
    g.fillStyle=grey(236,Math.max(.05,al));g.beginPath();g.arc(x,y,Math.max(1.2,size),0,6.283);g.fill();ELEMENTS++}}

/* ---------- Aero, drawn front on; turn squeezes it like a slow 3D spin ---------- */
function headphones(x,y,s,turn,fin){
  var body=fin==null?0:fin; /* 0 graphite, 1 silver */
  var shell=lerp(46,214,body),edge=lerp(90,246,body),pad=lerp(24,58,body);
  g.save();g.translate(x,y);g.scale(s*turn,s);
  /* band */
  g.lineCap='round';g.strokeStyle=grey(Math.round(lerp(30,170,body)),1);g.lineWidth=54;g.beginPath();g.arc(0,40,250,Math.PI*1.08,Math.PI*1.92);g.stroke();
  var bg=g.createLinearGradient(-250,-210,250,-210);bg.addColorStop(0,grey(Math.round(edge*.7),1));bg.addColorStop(.5,grey(edge,1));bg.addColorStop(1,grey(Math.round(edge*.6),1));
  g.strokeStyle=bg;g.lineWidth=30;g.beginPath();g.arc(0,40,250,Math.PI*1.1,Math.PI*1.9);g.stroke();
  /* sliders */
  for(var k=-1;k<=1;k+=2){g.fillStyle=grey(Math.round(lerp(120,200,body)),1);g.beginPath();g.roundRect(k*236-12,10,24,150,12);g.fill();ELEMENTS++;
    /* cup */
    var cg=g.createLinearGradient(k*220-90,120,k*220+90,420);cg.addColorStop(0,grey(Math.min(255,shell+40),1));cg.addColorStop(.55,grey(shell,1));cg.addColorStop(1,grey(Math.max(10,shell-34),1));
    g.fillStyle=cg;g.beginPath();g.roundRect(k*226-96,150,192,270,90);g.fill();
    g.fillStyle=grey(pad,1);g.beginPath();g.roundRect(k*226-(k<0?-60:96),178,36,214,18);g.fill();
    g.strokeStyle=grey(255,.18);g.lineWidth=3;g.beginPath();g.roundRect(k*226-90,156,180,258,84);g.stroke();
    /* highlight */g.fillStyle=grey(255,.16+.1*body);g.beginPath();g.ellipse(k*226-38,220,22,60,-.2,0,6.283);g.fill();ELEMENTS+=5}
  g.restore();
  /* floor shadow */g.fillStyle=grey(0,.5);g.beginPath();g.ellipse(x,y+460*s,300*s*turn,26*s,0,0,6.283);g.fill();ELEMENTS+=3}

/* ---------- noise + anti-noise = what you hear ---------- */
function wave(y0,amp,t,sign,shade,width,reveal,flat){
  g.strokeStyle=grey(shade,1);g.lineWidth=width;g.beginPath();
  for(var i=0;i<=120;i++){var x=100+i*7.333;if(i/120>reveal)break;
    var v=Math.sin(i*.31+t*7)*.6+Math.sin(i*.83-t*11)*.3+Math.sin(i*1.9+t*5)*.18;
    var y=y0+sign*v*amp*(1-flat);if(i==0)g.moveTo(x,y);else g.lineTo(x,y);ELEMENTS++}
  g.stroke()}

/* ---------- battery ring ---------- */
function ring(t,f){var cx=540,cy=820,r=300;
  g.lineWidth=30;g.strokeStyle=grey(255,.1);g.beginPath();g.arc(cx,cy,r,0,6.283);g.stroke();
  for(var i=0;i<80;i++){var a=-Math.PI/2+i/80*6.283;if(i/80>f)break;g.strokeStyle=grey(244,.92);g.lineWidth=30;g.beginPath();g.arc(cx,cy,r,a,a+6.283/80*.8);g.stroke();ELEMENTS++}
  for(var i=0;i<40;i++){var a=-Math.PI/2+i/40*6.283;g.strokeStyle=grey(255,i/40<=f?.5:.14);g.lineWidth=4;g.beginPath();g.moveTo(cx+Math.cos(a)*(r+34),cy+Math.sin(a)*(r+34));g.lineTo(cx+Math.cos(a)*(r+52),cy+Math.sin(a)*(r+52));g.stroke();ELEMENTS++}}

var CAP=[].slice.call(document.querySelectorAll('[data-in]'));
function captions(t){CAP.forEach(function(el){var a=+el.dataset.in,b=+el.dataset.out;var o=Math.min(seg(t,a,a+.45),1-seg(t,b-.35,b));el.style.opacity=o.toFixed(3);el.style.transform='translateY('+((1-eo(seg(t,a,a+.6)))*30).toFixed(1)+'px)'});
  var h=document.getElementById('n40');if(h)h.textContent=Math.round(40*eo(seg(t,10.4,12.6))).toString();}

var draw=function(t){ELEMENTS=0;g.setTransform(1,0,0,1,0,0);
  g.fillStyle='#0C0C0D';g.fillRect(0,0,W,H);
  var noise=1-eio(seg(t,1.9,3.8));
  var ring2=seg(t,19.6,21.4);
  var dim=t<3.8?.85:t<19.6?.55-.25*seg(t,3.8,5.2)+.25*seg(t,18.6,19.6):1;
  field(t,noise,ring2,dim);
  /* Act 1 (0-3.8): one big line of sound, jagged, then smoothed to a calm sine */
  if(t<4.4){var o1=1-seg(t,3.6,4.4);g.save();g.globalAlpha=o1;
    for(var L=0;L<5;L++){g.strokeStyle=grey(244,L==0?.95:.18);g.lineWidth=L==0?8:3;g.beginPath();
      for(var i=0;i<=180;i++){var x=-20+i*6.2;var jag=Math.sin(i*.9+t*13+L)*.5+Math.sin(i*2.3-t*17)*.35+Math.sin(i*.37+t*6)*.4;
        var sm=Math.sin(i*.07-t*2.2+L*.4)*.8;var v=lerp(jag,sm,eio(seg(t,1.9,3.6)));
        var y=900+L*26-50+v*(L==0?170:120)*(1-.3*L/5);if(i==0)g.moveTo(x,y);else g.lineTo(x,y);ELEMENTS++}
      g.stroke()}g.restore()}
  /* Act 2 (3.6-11): Aero arrives, then noise cancelling */
  if(t>=3.6&&t<15.2){var a2=eo(seg(t,3.6,5.2)),out=seg(t,9.9,10.5);
    var hy=lerp(1100,700,a2)-out*60,sc=lerp(.82,1,a2)*(1-.25*seg(t,6.6,7.6));
    if(t<10.5){g.save();g.globalAlpha=1-out;headphones(540,hy-(seg(t,6.6,7.6))*60,sc,.86+.14*Math.cos(t*.9),0);g.restore()}
    var w=seg(t,6.8,7.6);if(w>0&&t<10.6){var ga=w*(1-out);g.save();g.globalAlpha=ga;
      wave(1030,64,t,1,150,5,seg(t,6.9,7.9),0);
      wave(1180,64,t,-1,90,5,seg(t,7.6,8.6),0);
      wave(1350,64,t,1,250,8,seg(t,8.4,9.4),1);
      g.restore()}}
  /* Act 3 (10.2-15): forty hours */
  if(t>=10.2&&t<15.4){var a3=seg(t,10.2,10.7),o3=seg(t,14.8,15.4);g.save();g.globalAlpha=a3*(1-o3);ring(t,eo(seg(t,10.4,12.6)));
    /* charge bolt fills during the second line */
    var b=eo(seg(t,12.6,13.6));g.translate(540,1290);g.fillStyle=grey(244,.25+.75*b);g.beginPath();g.moveTo(-26,-54);g.lineTo(18,-54);g.lineTo(2,-10);g.lineTo(34,-10);g.lineTo(-22,58);g.lineTo(-6,8);g.lineTo(-36,8);g.closePath();g.fill();ELEMENTS++;g.restore()}
  /* Act 4 (15-19.6): build and finishes */
  if(t>=15&&t<20){var a4=eo(seg(t,15,16.2)),o4=seg(t,19.4,20);var fin=eio(seg(t,17.4,18.4));
    g.save();g.globalAlpha=a4*(1-o4);headphones(540,640,.82,.9+.1*Math.cos(t*.8),fin);g.restore()}
  /* Act 5 (19.6-24): the end card, the field gathers into a ring */
  captions(t);window.__rfElements=ELEMENTS};
`;

const CSS = `
.cap{position:absolute;left:84px;right:84px;opacity:0;color:#F4F4F5;font-family:"Inter Display",Inter,sans-serif;letter-spacing:-.02em;text-align:center}
.cap.top{top:240px}
.cap .k{font:500 34px/1.2 "JetBrains Mono","DejaVu Sans Mono",monospace;color:#A1A1A6;letter-spacing:0;margin-bottom:22px}
.cap h2{margin:0;font-size:132px;line-height:.96;font-weight:600;letter-spacing:-.045em}
.cap p{margin:0;font-size:56px;line-height:1.16;font-weight:500;color:#D4D4D8}
.hero h2{font-size:200px;letter-spacing:-.055em}
.lbl{position:absolute;left:100px;opacity:0;font:500 32px/1 "JetBrains Mono","DejaVu Sans Mono",monospace;color:#A1A1A6}
.facts{position:absolute;left:96px;right:96px;top:1040px;display:grid;gap:20px}
.fact{opacity:0;display:flex;justify-content:space-between;align-items:baseline;padding:26px 34px;border-radius:24px;background:rgba(24,24,27,.82);border:2px solid rgba(244,244,245,.12);color:#F4F4F5;font-family:"Inter Display",Inter,sans-serif}
.fact span{font-size:40px;color:#A1A1A6}.fact strong{font-size:60px;font-weight:600;letter-spacing:-.03em}
.sw{display:inline-block;width:34px;height:34px;border-radius:50%;margin-left:14px;vertical-align:-4px;border:2px solid rgba(255,255,255,.3)}
.chip{position:absolute;left:0;right:0;text-align:center;opacity:0;font:500 46px/1.2 "Inter Display",Inter,sans-serif;color:#F4F4F5}
.brand{position:absolute;left:0;right:0;top:1300px;text-align:center;opacity:0;font:500 30px/1.5 "JetBrains Mono","DejaVu Sans Mono",monospace;color:#8E8E93}
.word{position:absolute;left:0;right:0;top:700px;text-align:center;opacity:0;font-family:"Inter Display",Inter,sans-serif;color:#F4F4F5}
.word h1{margin:0;font-size:240px;line-height:1;font-weight:600;letter-spacing:-.06em}
.word p{margin:18px 0 0;font-size:58px;font-weight:500;color:#D4D4D8;letter-spacing:-.02em}
`;

const HTML = `
<div class="cap top hero" data-in="0.15" data-out="2.1"><h2>Less noise.</h2></div>
<div class="cap top hero" data-in="2.1" data-out="3.9"><h2>More you.</h2></div>
<div class="cap top" data-in="4.2" data-out="6.7"><div class="k">Aero · over-ear</div><h2>Silence, rebuilt</h2></div>
<div class="cap top" data-in="6.8" data-out="10.3"><div class="k">Adaptive noise control</div><p>Aero plays the room back<br><b style="color:#fff">inverted</b>, so it cancels out</p></div>
<div class="lbl" style="top:920px" data-in="7" data-out="10.3">The room</div>
<div class="lbl" style="top:1070px" data-in="7.7" data-out="10.3">Aero, inverted</div>
<div class="lbl" style="top:1240px" data-in="8.5" data-out="10.3">What you hear</div>
<div class="cap top" data-in="10.5" data-out="14.9"><div class="k">On one charge</div><h2><span id="n40">0</span> hours</h2></div>
<div class="chip" style="top:1380px" data-in="12.7" data-out="14.9">10 min plugged in = 5 h of play</div>
<div class="cap top" data-in="15.3" data-out="19.5"><div class="k">The build</div><h2 style="font-size:104px">Made to last</h2></div>
<div class="facts">
 <div class="fact" data-in="15.6" data-out="19.5"><span>Weight</span><strong>250 g</strong></div>
 <div class="fact" data-in="16.1" data-out="19.5"><span>Frame</span><strong>Recycled aluminium</strong></div>
 <div class="fact" data-in="16.8" data-out="19.5"><span>Finishes</span><strong>Graphite<i class="sw" style="background:#2E2E30"></i> Silver<i class="sw" style="background:#D6D6D6"></i></strong></div>
</div>
<div class="word" data-in="20.4" data-out="24.5"><h1>Aero</h1><p>Hear what matters</p></div>
<div class="brand" data-in="21.4" data-out="24.5">Fictional brand · rendered with RenderWeld</div>
`;

export const AERO: FlagshipReel = {
  slug: 'aero-headphones-reveal',
  title: 'Aero headphones reveal',
  category: 'Product launch',
  tags: ['launch', 'audio', 'reveal'],
  description: 'A black-and-white launch for Aero, fictional headphones: 1,200 points of sound calm from noise into waves, then noise cancelling drawn as noise plus anti-noise.',
  prompt:
    'Make a 24-second vertical launch reel for Aero, fictional noise-cancelling headphones. Black and white only. Open on visual noise that calms when the headphones arrive, show noise cancelling as noise plus inverted noise equals silence, a 40-hour battery ring with a fast-charge line, the build (250 g, recycled aluminium, graphite or silver), and end on the Aero wordmark with "Hear what matters". Voice-over, music bed and sound effects; no social prompts.',
  duration: DUR,
  music: 'pulse',
  sfx: [
    { at: 1.9, kind: 'riser' },
    { at: 3.8, kind: 'thump' },
    { at: 9.4, kind: 'chime' },
    { at: 12.6, kind: 'pop' },
    { at: 17.4, kind: 'whoosh' },
    { at: 21.2, kind: 'chime' },
  ],
  html: composition(DUR, HTML, CSS, SCRIPT),
};
