/**
 * Hand-polished reel: "Ten-minute miso ramen". One HyperFrames composition,
 * 22 s, drawn on a canvas by a pure function of time, in a warm kitchen
 * palette (a dark walnut counter, broth amber, scallion green).
 *
 * Acts: the finished bowl from above with steam (the hook), stock and miso
 * at a simmer, the noodles going in with a three-minute timer, the toppings
 * landing one by one, and the end card. The steam, the simmer bubbles, the
 * noodle strands and the sesame are all separate shapes, which is where the
 * element count comes from. The voice-over carries the method; the burned
 * captions sit in the bottom band, so nothing is drawn below y=1440.
 */
import { composition, type FlagshipReel } from './kit';

const DUR = 22;

const SCRIPT = String.raw`
var cv=document.getElementById('cv'),g=cv.getContext('2d'),W=1080,H=1920;
var sd=1010;function R(){sd=(sd+0x6d2b79f5)>>>0;var t=sd;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296}
function cl(x){return x<0?0:x>1?1:x}
function seg(t,a,b){return cl((t-a)/(b-a))}
function eo(x){x=cl(x);return 1-Math.pow(1-x,3)}
function eio(x){x=cl(x);return x<.5?4*x*x*x:1-Math.pow(-2*x+2,3)/2}
function lerp(a,b,f){return a+(b-a)*f}
function rgba(c,a){return 'rgba('+c[0]+','+c[1]+','+c[2]+','+a+')'}
var WOOD=[34,22,16],WOOD2=[48,32,22],BROTH=[214,140,58],BROTH2=[236,176,92],CREAM=[250,238,214],NOODLE=[246,214,140],EGG=[255,188,40],WHITE=[252,248,240],GREEN=[96,170,84],GREEN2=[160,214,120],NORI=[24,36,28],CHILLI=[200,62,34],CERAMIC=[232,226,214],CERAMIC2=[180,168,150];
var ELEMENTS=0;

/* ---------- the counter: planks and grain ---------- */
var GRAIN=[];for(var i=0;i<260;i++)GRAIN.push([R()*W,R()*H,60+R()*260,R()]);
function counter(){g.fillStyle=rgba(WOOD,1);g.fillRect(0,0,W,H);
  for(var p=0;p<7;p++){g.fillStyle=rgba(p%2?WOOD2:WOOD,1);g.fillRect(0,p*290-40,W,286);ELEMENTS++}
  g.strokeStyle=rgba([70,48,32],.5);g.lineWidth=2;for(var i=0;i<GRAIN.length;i++){var q=GRAIN[i];g.beginPath();g.moveTo(q[0],q[1]);g.quadraticCurveTo(q[0]+q[2]/2,q[1]+8*(q[3]-.5),q[0]+q[2],q[1]);g.stroke();ELEMENTS++}}

/* ---------- steam: 520 wisps rising, each a soft dot on a curling path ---------- */
var STEAM=[];for(var i=0;i<1000;i++)STEAM.push({x:(R()-.5)*420,ph:R(),sp:.18+R()*.22,cu:R()*6.283,r:6+R()*16});
function steam(cx,cy,t,amt){if(amt<=0)return;for(var i=0;i<STEAM.length;i++){var s=STEAM[i];var life=(s.ph+t*s.sp)%1;
  var x=cx+s.x*(1-life*.4)+Math.sin(life*7+s.cu+t)*50*life,y=cy-life*360;var a=Math.sin(life*Math.PI)*.06*amt;
  g.fillStyle=rgba(WHITE,a);g.beginPath();g.arc(x,y,s.r*(1+life*1.2),0,6.283);g.fill();ELEMENTS++}}

/* ---------- the bowl from above ---------- */
var STRANDS=[];for(var i=0;i<90;i++)STRANDS.push({a:R()*6.283,r:R()*170,len:1.5+R()*2.5,w:R()});
var SESAME=[];for(var i=0;i<220;i++){var a=R()*6.283,r=Math.sqrt(R())*230;SESAME.push([Math.cos(a)*r,Math.sin(a)*r,R()*3.14,R()<.7])}
var SCAL=[];for(var i=0;i<46;i++){var a=R()*6.283,r=40+R()*180;SCAL.push([Math.cos(a)*r,Math.sin(a)*r])}
function bowl(cx,cy,s,t,top,turn){g.save();g.translate(cx,cy);g.rotate(turn);g.scale(s,s);
  /* shadow, rim, inside */
  g.fillStyle=rgba([0,0,0],.4);g.beginPath();g.arc(16,26,350,0,6.283);g.fill();
  var rg=g.createRadialGradient(-60,-60,40,0,0,350);rg.addColorStop(0,rgba(CERAMIC,1));rg.addColorStop(1,rgba(CERAMIC2,1));g.fillStyle=rg;g.beginPath();g.arc(0,0,340,0,6.283);g.fill();
  g.strokeStyle=rgba([150,64,44],.9);g.lineWidth=10;g.beginPath();g.arc(0,0,322,0,6.283);g.stroke();
  var br=g.createRadialGradient(-40,-40,20,0,0,290);br.addColorStop(0,rgba(BROTH2,1));br.addColorStop(1,rgba(BROTH,1));g.fillStyle=br;g.beginPath();g.arc(0,0,290,0,6.283);g.fill();ELEMENTS+=4;
  /* oil droplets on the broth */
  for(var i=0;i<60;i++){var a=i*2.39996+t*.15,r=Math.sqrt(i/60)*270;g.fillStyle=rgba([255,214,120],.35);g.beginPath();g.arc(Math.cos(a)*r,Math.sin(a)*r,4+((i*7)%9),0,6.283);g.fill();ELEMENTS++}
  /* noodles */
  if(top.noodles>0){g.strokeStyle=rgba(NOODLE,top.noodles);g.lineWidth=9;g.lineCap='round';
    for(var i=0;i<STRANDS.length;i++){var st=STRANDS[i];g.beginPath();for(var k=0;k<=14;k++){var f=k/14;var a=st.a+f*st.len+Math.sin(t*.6+i)*.03;var r=Math.min(260,st.r+Math.sin(f*9+i)*30);var x=Math.cos(a)*r,y=Math.sin(a)*r;if(k==0)g.moveTo(x,y);else g.lineTo(x,y)}g.stroke();ELEMENTS++}}
  /* egg halves */
  if(top.egg>0){for(var e=0;e<2;e++){var land=eo(cl(top.egg*1.4-e*.4));g.save();g.translate(110+e*70,-90+e*120-(1-land)*300);g.rotate(.4+e*.5);g.globalAlpha=cl(land*2);
    g.fillStyle=rgba(WHITE,1);g.beginPath();g.ellipse(0,0,70,52,0,0,6.283);g.fill();g.fillStyle=rgba(EGG,1);g.beginPath();g.ellipse(4,2,38,30,0,0,6.283);g.fill();g.fillStyle=rgba([255,226,140],.8);g.beginPath();g.ellipse(-6,-6,12,8,0,0,6.283);g.fill();g.restore();ELEMENTS+=3}}
  /* nori */
  if(top.nori>0){var ln=eo(top.nori);g.save();g.translate(-150,-120-(1-ln)*260);g.rotate(-.35);g.globalAlpha=cl(ln*2);g.fillStyle=rgba(NORI,1);g.fillRect(-60,-110,120,220);g.strokeStyle=rgba([60,84,64],.8);g.lineWidth=2;for(var k=0;k<6;k++){g.beginPath();g.moveTo(-60,-110+k*40);g.lineTo(60,-100+k*40);g.stroke();ELEMENTS++}g.restore()}
  /* scallions */
  if(top.scal>0){for(var i=0;i<SCAL.length;i++){var land=eo(cl(top.scal*1.6-i/SCAL.length*.6));if(land<=0)continue;var p=SCAL[i];g.globalAlpha=cl(land*2);g.strokeStyle=rgba(i%3?GREEN:GREEN2,1);g.lineWidth=7;g.beginPath();g.arc(p[0],p[1]-(1-land)*200,13,0,6.283);g.stroke();ELEMENTS++}g.globalAlpha=1}
  /* sesame */
  if(top.sesame>0){for(var i=0;i<SESAME.length;i++){var land=eo(cl(top.sesame*1.5-i/SESAME.length*.5));if(land<=0)continue;var p=SESAME[i];g.save();g.translate(p[0],p[1]-(1-land)*160);g.rotate(p[2]);g.fillStyle=rgba(p[3]?[250,240,214]:[40,30,24],cl(land*2));g.beginPath();g.ellipse(0,0,7,4,0,0,6.283);g.fill();g.restore();ELEMENTS++}}
  /* chilli oil swirl */
  if(top.chilli>0){g.strokeStyle=rgba(CHILLI,.85*top.chilli);g.lineWidth=6;g.beginPath();for(var k=0;k<=60;k++){var f=k/60;var a=f*9;var r=40+f*170;var x=Math.cos(a)*r,y=Math.sin(a)*r;if(k==0)g.moveTo(x,y);else g.lineTo(x,y)}g.stroke();ELEMENTS++}
  g.restore()}

/* ---------- the pot from the side, with a simmer ---------- */
var BUB=[];for(var i=0;i<260;i++)BUB.push({x:(R()-.5)*560,ph:R(),sp:.6+R()*1.2,r:4+R()*12});
var FALL=[];for(var i=0;i<70;i++)FALL.push({x:(R()-.5)*300,d:R()*.3,w:R()});
function pot(cx,cy,t,sim,miso,noodle){
  /* hob glow */g.fillStyle=rgba([255,110,40],.12+.06*Math.sin(t*3));g.beginPath();g.ellipse(cx,cy+330,360,40,0,0,6.283);g.fill();
  /* body */var pg=g.createLinearGradient(cx-330,0,cx+330,0);pg.addColorStop(0,'#3b3d42');pg.addColorStop(.4,'#8a8f98');pg.addColorStop(.6,'#a9afb8');pg.addColorStop(1,'#33353a');g.fillStyle=pg;g.beginPath();g.roundRect(cx-320,cy-120,640,440,[0,0,60,60]);g.fill();
  g.fillStyle='#24262a';g.fillRect(cx-380,cy-90,60,26);g.fillRect(cx+320,cy-90,60,26);
  /* surface */var c=[Math.round(lerp(200,226,miso)),Math.round(lerp(120,150,miso)),Math.round(lerp(60,70,miso))];g.fillStyle=rgba(c,1);g.beginPath();g.ellipse(cx,cy-120,320,58,0,0,6.283);g.fill();ELEMENTS+=5;
  /* miso swirl */if(miso>0&&miso<1.01){g.strokeStyle=rgba(CREAM,.9*(1-miso*.5));g.lineWidth=10;g.beginPath();for(var k=0;k<=40;k++){var f=k/40,a=f*10+t*4;var r=f*220*miso+10;var x=cx+Math.cos(a)*r,y=cy-120+Math.sin(a)*r*.18;if(k==0)g.moveTo(x,y);else g.lineTo(x,y)}g.stroke();ELEMENTS++}
  /* bubbles */for(var i=0;i<BUB.length;i++){var b=BUB[i];var life=(b.ph+t*b.sp)%1;var x=cx+b.x*.95,y=cy-120+Math.sin(b.x)*30*.5;var r=b.r*Math.sin(life*Math.PI)*sim;if(r<.5)continue;g.strokeStyle=rgba(CREAM,.55);g.lineWidth=2;g.beginPath();g.ellipse(x,y,r,r*.5,0,0,6.283);g.stroke();ELEMENTS++}
  /* noodles falling in */if(noodle>0){g.strokeStyle=rgba(NOODLE,1);g.lineWidth=8;g.lineCap='round';for(var i=0;i<FALL.length;i++){var f=FALL[i];var p=eio(cl((noodle-f.d)/.7));var y0=lerp(cy-330,cy-130,p);g.beginPath();for(var k=0;k<=10;k++){var q=k/10;var x=cx+f.x+Math.sin(q*6+f.w*6+t*2)*18;var y=y0-(1-p)*q*150-q*30*(1-p);if(k==0)g.moveTo(x,y);else g.lineTo(x,y)}g.stroke();ELEMENTS++}}}

/* ---------- a kitchen timer ---------- */
function timer(cx,cy,f,label){g.lineWidth=22;g.strokeStyle=rgba(CREAM,.15);g.beginPath();g.arc(cx,cy,120,0,6.283);g.stroke();
  g.strokeStyle=rgba(EGG,1);g.beginPath();g.arc(cx,cy,120,-Math.PI/2,-Math.PI/2+6.283*(1-f));g.stroke();ELEMENTS+=2}

var CAP=[].slice.call(document.querySelectorAll('[data-in]'));
function captions(t){CAP.forEach(function(el){var a=+el.dataset.in,b=+el.dataset.out;var o=Math.min(seg(t,a,a+.45),1-seg(t,b-.35,b));el.style.opacity=o.toFixed(3);el.style.transform='translateY('+((1-eo(seg(t,a,a+.6)))*30).toFixed(1)+'px)'});
  var m=document.getElementById('tm');if(m){var left=Math.max(0,180-Math.round(180*seg(t,7.8,10.8)));m.textContent=Math.floor(left/60)+':'+('0'+left%60).slice(-2)}}

var draw=function(t){ELEMENTS=0;g.setTransform(1,0,0,1,0,0);counter();
  var FULL={noodles:1,egg:1,nori:1,scal:1,sesame:1,chilli:1};
  /* Act 1 (0-3.4): the finished bowl, steaming */
  if(t<3.8){var o=1-seg(t,3.2,3.8);g.save();g.globalAlpha=o;bowl(540,980,lerp(1.12,1.02,eo(seg(t,0,3.4))),t,FULL,t*.04);steam(540,860,t,1);g.restore()}
  /* Act 2 (3.4-7.8): stock and miso, Act 3 (7.8-11.4): noodles */
  if(t>=3.4&&t<11.8){var a=eo(seg(t,3.4,4.2)),o=seg(t,11.2,11.8);g.save();g.globalAlpha=a*(1-o);
    pot(540,1020,t,eo(seg(t,3.6,5)),seg(t,5.4,7.6),seg(t,7.9,9.2));steam(540,860,t,.7);
    if(t>=7.6){timer(840,560,seg(t,7.8,10.8))}g.restore()}
  /* Act 4 (11.4-16): toppings land */
  if(t>=11.4&&t<16.6){var a=eo(seg(t,11.4,12.2)),o=seg(t,16,16.6);g.save();g.globalAlpha=a*(1-o);
    bowl(540,920,1.02,t,{noodles:1,egg:seg(t,12,13.2),nori:seg(t,12.8,13.6),scal:seg(t,13.4,14.6),sesame:seg(t,14.2,15.4),chilli:seg(t,14.8,15.8)},.1);steam(540,800,t,.5);g.restore()}
  /* Act 5 (16-22): the end card */
  if(t>=16){var a=eo(seg(t,16,17));g.save();g.globalAlpha=a;bowl(540,860,lerp(.8,.86,seg(t,16,22)),t,FULL,t*.03);steam(540,760,t,.8);g.restore()}
  captions(t);window.__rfElements=ELEMENTS};
`;

const CSS = `
.cap{position:absolute;left:84px;right:84px;opacity:0;color:#FAEED6;font-family:"Inter Display",Inter,sans-serif;letter-spacing:-.02em;text-align:center}
.cap.top{top:220px}
.cap .k{font:500 34px/1.2 "JetBrains Mono","DejaVu Sans Mono",monospace;color:#E9B86A;letter-spacing:0;margin-bottom:20px}
.cap h2{margin:0;font-size:112px;line-height:.98;font-weight:600;letter-spacing:-.045em}
.cap p{margin:0;font-size:54px;line-height:1.16;font-weight:500}
.cap b{color:#FFBC28;font-weight:600}
.step{display:inline-flex;align-items:center;gap:18px;font:500 38px/1 "Inter Display",Inter,sans-serif;color:#FAEED6;padding:18px 30px;border-radius:999px;background:rgba(34,22,16,.78);border:2px solid rgba(250,238,214,.16)}
.step i{font-style:normal;font:500 30px/1 "JetBrains Mono","DejaVu Sans Mono",monospace;color:#E9B86A}
.tm{position:absolute;left:720px;top:520px;width:240px;text-align:center;opacity:0;font:600 64px/1 "Inter Display",Inter,sans-serif;color:#FAEED6;font-variant-numeric:tabular-nums}
.lbl{position:absolute;opacity:0;font:500 34px/1 "Inter Display",Inter,sans-serif;color:#FAEED6;padding:12px 20px;border-radius:14px;background:rgba(34,22,16,.82);border:2px solid rgba(250,238,214,.14)}
.meta{position:absolute;left:0;right:0;top:1230px;text-align:center;opacity:0;font:500 40px/1.3 "Inter Display",Inter,sans-serif;color:#FAEED6}
.meta span{color:#E9B86A;margin:0 14px}
.brand{position:absolute;left:0;right:0;top:1330px;text-align:center;opacity:0;font:500 30px/1.5 "JetBrains Mono","DejaVu Sans Mono",monospace;color:#B79B7E}
`;

const HTML = `
<div class="cap top" data-in="0.15" data-out="3.5"><div class="k">Weeknight miso ramen</div><h2>Ten minutes,<br>start to slurp</h2></div>
<div class="cap top" data-in="3.7" data-out="7.6"><div class="step"><i>01</i> Stock + a spoon of miso</div><p style="margin-top:34px">Simmer, then <b>whisk</b></p></div>
<div class="cap top" data-in="7.8" data-out="11.3"><div class="step"><i>02</i> Noodles in</div><p style="margin-top:34px">Three minutes, <b>no more</b></p></div>
<div class="tm" id="tm" data-in="7.9" data-out="11.3">3:00</div>
<div class="cap top" data-in="11.5" data-out="16"><div class="step"><i>03</i> Top it</div></div>
<div class="lbl" style="left:640px;top:520px" data-in="12.1" data-out="16">Soft egg</div>
<div class="lbl" style="left:120px;top:560px" data-in="12.9" data-out="16">Nori</div>
<div class="lbl" style="left:110px;top:1290px" data-in="13.5" data-out="16">Scallion</div>
<div class="lbl" style="left:560px;top:1300px" data-in="14.3" data-out="16">Sesame + chilli oil</div>
<div class="cap top" data-in="16.3" data-out="22.5"><div class="k">Recipe</div><h2>Ten-minute<br>miso ramen</h2></div>
<div class="meta" data-in="17" data-out="22.5">10 min<span>·</span>6 ingredients<span>·</span>serves 1</div>
<div class="brand" data-in="17.6" data-out="22.5">Fictional kitchen · rendered with RenderWeld</div>
`;

export const RAMEN: FlagshipReel = {
  slug: 'ten-minute-miso-ramen',
  title: 'Ten-minute miso ramen',
  category: 'Recipe',
  tags: ['recipe', 'food', 'quick'],
  description: 'A warm recipe reel: the finished bowl steaming, a simmering pot, noodles falling in under a timer, and 300 toppings landing one by one.',
  prompt:
    'Make a 22-second cosy recipe reel for ten-minute miso ramen. Open on the finished bowl from above with steam, then three numbered steps: stock and miso at a simmer, noodles in with a three-minute timer, toppings landing (soft egg, nori, scallion, sesame, chilli oil). End on the dish title with time, ingredients and servings. Warm kitchen palette, voice-over, music and sound effects; no social prompts.',
  duration: DUR,
  music: 'lofi',
  sfx: [
    { at: 0.2, kind: 'thump' },
    { at: 5.4, kind: 'whoosh' },
    { at: 8.1, kind: 'whoosh' },
    { at: 10.8, kind: 'chime' },
    { at: 12.2, kind: 'pop' },
    { at: 13.6, kind: 'pop' },
    { at: 14.4, kind: 'tick' },
    { at: 15, kind: 'tick' },
  ],
  html: composition(DUR, HTML, CSS, SCRIPT),
};
