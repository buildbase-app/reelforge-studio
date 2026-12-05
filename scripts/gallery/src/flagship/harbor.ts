/**
 * Hand-polished reel: "Harbor FC match recap" (fictional teams). One
 * HyperFrames composition, 25 s, drawn on a canvas by a pure function of time:
 * a night stadium in cobalt, with 1,300 fans in the stands whose phone lights
 * and scarves flicker all match long.
 *
 * Acts: the full-time score under the floodlights, the four goals replayed on
 * a top-down pitch (each ball path drawn with its trail), the match stats as
 * mirrored bars, the player of the match, and the end card. The voice-over
 * carries the story; the burned captions sit in the bottom band, so nothing
 * is drawn below y=1440 except the stands.
 */
import { composition, type FlagshipReel } from './kit';

const DUR = 25;

const SCRIPT = String.raw`
var cv=document.getElementById('cv'),g=cv.getContext('2d'),W=1080,H=1920;
var sd=1903;function R(){sd=(sd+0x6d2b79f5)>>>0;var t=sd;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296}
function cl(x){return x<0?0:x>1?1:x}
function seg(t,a,b){return cl((t-a)/(b-a))}
function eo(x){x=cl(x);return 1-Math.pow(1-x,3)}
function eio(x){x=cl(x);return x<.5?4*x*x*x:1-Math.pow(-2*x+2,3)/2}
function lerp(a,b,f){return a+(b-a)*f}
function rgba(c,a){return 'rgba('+c[0]+','+c[1]+','+c[2]+','+a+')'}
var NIGHT=[8,14,32],NAVY=[14,28,60],COBALT=[52,110,246],SKYB=[120,176,255],WHITE=[240,244,252],GRASS=[22,92,58],GRASS2=[28,108,68],LINE=[220,236,230],RED=[232,76,64],GOLD=[255,196,72],MUTED=[150,168,200];
var ELEMENTS=0;

/* ---------- pitch geometry (Harbor attack the top goal) ---------- */
var PX=202,PY=380,PW=676,PH=1040;
function px(u){return PX+u*PW}function py(v){return PY+v*PH}

/* ---------- the crowd: 1,300 fans around the pitch ---------- */
var FANS=[];
for(var i=0;i<1300;i++){var side=i%4,u=R(),d=R();var x,y;
  if(side==0){x=lerp(8,PX-24,d);y=lerp(PY-140,PY+PH+120,u)}
  else if(side==1){x=lerp(PX+PW+24,W-8,d);y=lerp(PY-140,PY+PH+120,u)}
  else if(side==2){x=lerp(8,W-8,u);y=lerp(140,PY-36,d)}
  else{x=lerp(8,W-8,u);y=lerp(PY+PH+36,1560,d)}
  FANS.push({x:x,y:y,home:R()<.72,ph:R()*6.283,sp:1+R()*3,phone:R()<.12})}
function crowd(t,cheer,dim){for(var i=0;i<FANS.length;i++){var f=FANS[i];var bob=Math.sin(t*f.sp*2+f.ph)*3*cheer;
  var c=f.home?COBALT:[200,200,210];var a=(.32+.22*Math.sin(t*f.sp+f.ph))*dim;
  if(f.phone){c=WHITE;a=(.5+.5*Math.sin(t*5*f.sp+f.ph))*dim}
  g.fillStyle=rgba(c,Math.max(.06,a));g.beginPath();g.arc(f.x,f.y+bob,f.phone?3:5,0,6.283);g.fill();ELEMENTS++}}

/* ---------- floodlights ---------- */
function floods(t,a){for(var k=0;k<4;k++){var x=k<2?60:1020,y=k%2?1600:170;var gr=g.createRadialGradient(x,y,0,x,y,620);gr.addColorStop(0,rgba(SKYB,.22*a));gr.addColorStop(1,rgba(SKYB,0));g.fillStyle=gr;g.fillRect(x-620,y-620,1240,1240);
  for(var b=0;b<6;b++){g.fillStyle=rgba(WHITE,.9*a);g.fillRect(x-30+(b%3)*20,y-14+Math.floor(b/3)*18,14,12);ELEMENTS++}}}

/* ---------- the pitch from above ---------- */
function pitch(a){g.save();g.globalAlpha=a;
  for(var s=0;s<10;s++){g.fillStyle=rgba(s%2?GRASS:GRASS2,1);g.fillRect(PX,PY+s*PH/10,PW,PH/10+1);ELEMENTS++}
  g.strokeStyle=rgba(LINE,.8);g.lineWidth=4;g.strokeRect(PX,PY,PW,PH);
  g.beginPath();g.moveTo(PX,py(.5));g.lineTo(PX+PW,py(.5));g.stroke();
  g.beginPath();g.arc(px(.5),py(.5),88,0,6.283);g.stroke();
  for(var e=0;e<2;e++){var y0=e?PY+PH:PY,dir=e?-1:1;g.strokeRect(px(.2),e?y0-160:y0,PW*.6,160);g.strokeRect(px(.36),e?y0-56:y0,PW*.28,56);
    g.fillStyle=rgba(LINE,.9);g.beginPath();g.arc(px(.5),y0+dir*112,5,0,6.283);g.fill();
    g.fillStyle=rgba(WHITE,.25);g.fillRect(px(.44),e?y0:y0-18,PW*.12,18);ELEMENTS+=5}
  ELEMENTS+=4;g.restore()}

/* ---------- a goal: ball path with a trail, a net ripple at the end ---------- */
function bezier(p,f){var u=1-f;return [u*u*p[0]+2*u*f*p[2]+f*f*p[4],u*u*p[1]+2*u*f*p[3]+f*f*p[5]]}
function goal(path,t0,t,col){var f=eo(seg(t,t0,t0+1));if(t<t0)return;
  for(var k=0;k<36;k++){var q=f*k/35;var pt=bezier(path,q);g.fillStyle=rgba(col,.12+.5*k/35);g.beginPath();g.arc(pt[0],pt[1],3+5*k/35,0,6.283);g.fill();ELEMENTS++}
  var b=bezier(path,f);g.fillStyle=rgba(WHITE,1);g.beginPath();g.arc(b[0],b[1],15,0,6.283);g.fill();g.strokeStyle=rgba(NIGHT,.8);g.lineWidth=3;g.stroke();ELEMENTS++;
  var r=seg(t,t0+1,t0+1.8);if(r>0&&r<1){g.strokeStyle=rgba(WHITE,(1-r)*.8);g.lineWidth=4;g.beginPath();g.arc(path[4],path[5],20+r*90,0,6.283);g.stroke();ELEMENTS++}}

/* ---------- stats bars ---------- */
function bars(t){var rows=[[58,42],[14,6],[7,3]];for(var i=0;i<3;i++){var f=eo(seg(t,13.9+i*.45,15.1+i*.45));var y=760+i*220;var h=rows[i][0],a=rows[i][1],tot=h+a;
  g.fillStyle=rgba(WHITE,.08);g.beginPath();g.roundRect(120,y,840,44,22);g.fill();
  g.fillStyle=rgba(COBALT,1);g.beginPath();g.roundRect(540-420*h/tot*f,y,420*h/tot*f,44,[22,0,0,22]);g.fill();
  g.fillStyle=rgba([196,200,214],1);g.beginPath();g.roundRect(540,y,420*a/tot*f,44,[0,22,22,0]);g.fill();ELEMENTS+=3}}

/* ---------- the shirt ---------- */
function shirt(cx,cy,s,t){g.save();g.translate(cx,cy);g.scale(s,s);
  var sg=g.createLinearGradient(-200,-200,200,240);sg.addColorStop(0,rgba(SKYB,1));sg.addColorStop(1,rgba(COBALT,1));g.fillStyle=sg;
  g.beginPath();g.moveTo(-90,-220);g.quadraticCurveTo(0,-170,90,-220);g.lineTo(230,-150);g.lineTo(290,-10);g.lineTo(200,30);g.lineTo(170,-40);g.lineTo(170,250);g.lineTo(-170,250);g.lineTo(-170,-40);g.lineTo(-200,30);g.lineTo(-290,-10);g.lineTo(-230,-150);g.closePath();g.fill();
  g.strokeStyle=rgba(WHITE,.9);g.lineWidth=10;g.beginPath();g.moveTo(-90,-220);g.quadraticCurveTo(0,-150,90,-220);g.stroke();
  for(var k=0;k<9;k++){g.fillStyle=rgba(WHITE,.06);g.fillRect(-170+k*40,-180,18,430);ELEMENTS++}
  g.fillStyle=rgba(WHITE,1);g.font='600 300px "Inter Display",Inter,sans-serif';g.textAlign='center';g.fillText('9',0,170);
  g.restore();ELEMENTS+=4}

var CAP=[].slice.call(document.querySelectorAll('[data-in]'));
function captions(t){CAP.forEach(function(el){var a=+el.dataset.in,b=+el.dataset.out;var o=Math.min(seg(t,a,a+.45),1-seg(t,b-.35,b));el.style.opacity=o.toFixed(3);el.style.transform='translateY('+((1-eo(seg(t,a,a+.6)))*30).toFixed(1)+'px)'})}

var draw=function(t){ELEMENTS=0;g.setTransform(1,0,0,1,0,0);
  g.fillStyle=rgba(NIGHT,1);g.fillRect(0,0,W,H);
  var onPitch=seg(t,4.2,5)*(1-seg(t,13.4,14));
  var cheer=Math.max(1-seg(t,0,4),seg(t,6.2,7)*(1-seg(t,7,8.2)),seg(t,10.8,11.6)*(1-seg(t,11.6,12.6)),seg(t,13.2,13.6)*(1-seg(t,13.6,14.6)),seg(t,20,21));
  crowd(t,cheer,t<4.4||t>20.4?1:.7);floods(t,1);
  /* Act 1 (0-4.4): full time under the lights; a dark slab carries the score */
  var a1=1-seg(t,4,4.6);if(a1>0){g.fillStyle=rgba(NIGHT,.82*a1);g.beginPath();g.roundRect(90,600,900,480,48);g.fill();ELEMENTS++}
  /* Act 2 (4.4-14): the goals */
  if(onPitch>0){pitch(onPitch);g.save();g.globalAlpha=onPitch;
    goal([px(.98),py(0),px(.7),py(.1),px(.5),py(0)],5.2,t,SKYB);
    goal([px(.5),py(.892),px(.5),py(.95),px(.56),py(1)],7.6,t,RED);
    goal([px(.3),py(.28),px(.38),py(.1),px(.47),py(0)],9.8,t,SKYB);
    goal([px(.5),py(.7),px(.62),py(.3),px(.52),py(0)],12.2,t,SKYB);
    g.restore()}
  /* Act 3 (13.6-16.8): stats */
  if(t>=13.6&&t<16.8){g.save();g.globalAlpha=seg(t,13.6,14.1)*(1-seg(t,16.2,16.8));g.fillStyle=rgba(NIGHT,.86);g.beginPath();g.roundRect(70,560,940,760,40);g.fill();bars(t);g.restore()}
  /* Act 4 (16.6-20.8): player of the match */
  if(t>=16.6&&t<20.8){g.save();g.globalAlpha=seg(t,16.6,17.2)*(1-seg(t,20.2,20.8));shirt(540,880,lerp(.9,1,eo(seg(t,16.6,20.4))),t);g.restore()}
  /* Act 5 (20.4-25): crest */
  if(t>=20.4){var a5=eo(seg(t,20.4,21.2));g.save();g.globalAlpha=a5;g.translate(540,800);g.scale(lerp(.9,1,a5),lerp(.9,1,a5));
    g.fillStyle=rgba(COBALT,1);g.beginPath();g.moveTo(-170,-200);g.lineTo(170,-200);g.lineTo(170,20);g.quadraticCurveTo(170,170,0,240);g.quadraticCurveTo(-170,170,-170,20);g.closePath();g.fill();
    g.strokeStyle=rgba(WHITE,.9);g.lineWidth=10;g.stroke();
    g.strokeStyle=rgba(WHITE,1);g.lineWidth=12;for(var k=0;k<3;k++){g.beginPath();for(var i=0;i<=40;i++){var x=-120+i*6,y=-60+k*60+Math.sin(i*.35+t*2+k)*14;if(i==0)g.moveTo(x,y);else g.lineTo(x,y)}g.stroke();ELEMENTS++}
    g.restore();ELEMENTS+=2}
  captions(t);window.__rfElements=ELEMENTS};
`;

const CSS = `
.cap{position:absolute;left:84px;right:84px;opacity:0;color:#F0F4FC;font-family:"Inter Display",Inter,sans-serif;letter-spacing:-.02em;text-align:center}
.cap.top{top:200px}
.cap .k{font:500 34px/1.2 "JetBrains Mono","DejaVu Sans Mono",monospace;color:#9DB4D8;letter-spacing:0;margin-bottom:18px}
.cap h2{margin:0;font-size:96px;line-height:1;font-weight:600;letter-spacing:-.04em}
.score{position:absolute;left:90px;right:90px;top:660px;opacity:0;text-align:center;font-family:"Inter Display",Inter,sans-serif;color:#F0F4FC}
.score .k{font:500 34px/1.2 "JetBrains Mono","DejaVu Sans Mono",monospace;color:#9DB4D8;margin-bottom:20px}
.score .row{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:20px}
.score .t{font-size:46px;font-weight:600;line-height:1.1}
.score .n{font-size:260px;font-weight:600;letter-spacing:-.05em;line-height:1;font-variant-numeric:tabular-nums}
.score .n em{font-style:normal;color:#5B6E92;margin:0 .08em}
.score .ft{margin-top:24px;font:500 34px/1.2 "JetBrains Mono","DejaVu Sans Mono",monospace;color:#FFC448}
.min{position:absolute;opacity:0;font:600 40px/1 "Inter Display",Inter,sans-serif;color:#081020;background:#F0F4FC;padding:14px 22px;border-radius:14px}
.min span{font-weight:500;color:#3A4A6A;margin-left:10px}
.min.away{background:#E84C40;color:#fff}.min.away span{color:#FFE2DE}
.sl{position:absolute;left:120px;right:120px;opacity:0;display:flex;justify-content:space-between;font-family:"Inter Display",Inter,sans-serif;color:#F0F4FC}
.sl b{font-size:64px;font-weight:600;font-variant-numeric:tabular-nums}.sl span{font-size:36px;color:#9DB4D8;align-self:center}
.potm{position:absolute;left:0;right:0;top:1180px;opacity:0;text-align:center;font-family:"Inter Display",Inter,sans-serif;color:#F0F4FC}
.potm b{display:block;font-size:110px;font-weight:600;letter-spacing:-.04em;line-height:1}.potm span{font-size:40px;color:#9DB4D8}
.word{position:absolute;left:0;right:0;top:1100px;opacity:0;text-align:center;font-family:"Inter Display",Inter,sans-serif;color:#F0F4FC}
.word h1{margin:0;font-size:128px;line-height:1;font-weight:600;letter-spacing:-.05em}.word p{margin:16px 0 0;font-size:44px;color:#9DB4D8}
.brand{position:absolute;left:0;right:0;top:1340px;text-align:center;opacity:0;font:500 30px/1.5 "JetBrains Mono","DejaVu Sans Mono",monospace;color:#7D8DAD}
`;

const HTML = `
<div class="score" data-in="0.15" data-out="4.5"><div class="k">City League · full time</div><div class="row"><div class="t">Harbor<br>FC</div><div class="n">3<em>–</em>1</div><div class="t">Ridge<br>United</div></div><div class="ft">Harbor win at home</div></div>
<div class="cap top" data-in="4.6" data-out="13.6"><div class="k">The goals</div><h2>Four moments</h2></div>
<div class="min" style="left:560px;top:420px" data-in="5.4" data-out="13.6">12'<span>Header from a corner</span></div>
<div class="min away" style="left:120px;top:1230px" data-in="7.8" data-out="13.6">38'<span>Ridge, penalty</span></div>
<div class="min" style="left:230px;top:560px" data-in="10" data-out="13.6">61'<span>From 30 m</span></div>
<div class="min" style="left:520px;top:700px" data-in="12.4" data-out="13.6">88'<span>Counter</span></div>
<div class="cap top" data-in="13.8" data-out="16.6"><div class="k">Harbor FC vs Ridge United</div><h2>The numbers</h2></div>
<div class="sl" style="top:680px" data-in="13.9" data-out="16.6"><b>58%</b><span>Possession</span><b>42%</b></div>
<div class="sl" style="top:900px" data-in="14.35" data-out="16.6"><b>14</b><span>Shots</span><b>6</b></div>
<div class="sl" style="top:1120px" data-in="14.8" data-out="16.6"><b>7</b><span>Corners</span><b>3</b></div>
<div class="cap top" data-in="16.8" data-out="20.4"><div class="k">Player of the match</div><h2>Number nine</h2></div>
<div class="potm" data-in="17.4" data-out="20.4"><b>2 goals</b><span>12' header · 61' from 30 m</span></div>
<div class="word" data-in="21" data-out="25.5"><h1>Harbor FC</h1><p>Next: away at Westpoint, Saturday</p></div>
<div class="brand" data-in="21.6" data-out="25.5">Fictional club · rendered with RenderWeld</div>
`;

export const HARBOR: FlagshipReel = {
  slug: 'harbor-fc-match-recap',
  title: 'Harbor FC match recap',
  category: 'Sports',
  tags: ['sports', 'football', 'stats'],
  description: 'A night-match recap for fictional Harbor FC: 1,300 fans under the floodlights, all four goals replayed on the pitch, mirrored stat bars and the player of the match.',
  prompt:
    'Make a 25-second match recap for the fictional Harbor FC, who beat Ridge United 3-1. A night stadium in cobalt with the crowd in the stands. Open on the full-time score, replay the four goals as ball paths on a top-down pitch with the minutes, show possession, shots and corners as mirrored bars, then the player of the match (number nine, two goals) and end on the club crest. Voice-over, music and sound effects; no social prompts.',
  duration: DUR,
  music: 'stomp',
  sfx: [
    { at: 0.2, kind: 'thump' },
    { at: 4.6, kind: 'whoosh' },
    { at: 6.2, kind: 'thump' },
    { at: 8.6, kind: 'thump' },
    { at: 10.8, kind: 'thump' },
    { at: 13.2, kind: 'thump' },
    { at: 13.9, kind: 'pop' },
    { at: 14.35, kind: 'pop' },
    { at: 14.8, kind: 'pop' },
    { at: 16.8, kind: 'whoosh' },
    { at: 17.4, kind: 'chime' },
    { at: 21, kind: 'chime' },
  ],
  html: composition(DUR, HTML, CSS, SCRIPT),
};
