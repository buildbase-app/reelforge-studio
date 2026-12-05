/**
 * Hand-polished reel: "Living room refresh" (fictional studio Hearth). 22 s,
 * one living room drawn front-on, before and after.
 *
 * Before is cold: one bare ceiling bulb, grey walls, an empty corner. A wipe
 * crosses the room and leaves the after: a floor lamp, a table lamp and
 * candles (light at three heights), warm 2700 K light, a big plant, cushions,
 * a rug and a picture. Then the three tips are pointed out on the room
 * itself. Dust in the light, swaying curtain folds and leaves are separate
 * shapes (the element count). Nothing is drawn below y=1440.
 */
import { BASE_CSS, script } from './base';
import { composition, type FlagshipReel } from './kit';

const DUR = 24;

const BODY = String.raw`
var WARM=[255,186,110],COOLW=[176,184,192],WALLB=[150,154,158],WALLA=[214,190,160],FLOORB=[96,96,98],FLOORA=[150,104,70],SOFA_B=[120,124,130],SOFA_A=[86,104,92],INK=[40,32,26];
var FY=1110;
var MOTE=[];for(var i=0;i<920;i++)MOTE.push([R()*W,R()*FY,R()*6.283,.15+R()*.4,1+R()*2.2]);
var FOLD=[];for(var i=0;i<150;i++)FOLD.push([R(),R()*6.283]);
var LEAF=[];for(var i=0;i<130;i++){LEAF.push([R()*6.283,.3+R()*.7,R()])}
function room(t,s){var wall=mix(WALLB,WALLA,s),floor=mix(FLOORB,FLOORA,s);
  var wg=g.createLinearGradient(0,0,0,FY);wg.addColorStop(0,rgba(mix(wall,[20,18,16],.35)));wg.addColorStop(1,rgba(wall));g.fillStyle=wg;g.fillRect(0,0,W,FY);ELEMENTS++;
  var fg=g.createLinearGradient(0,FY,0,H);fg.addColorStop(0,rgba(floor));fg.addColorStop(1,rgba(mix(floor,[10,8,6],.6)));g.fillStyle=fg;g.fillRect(0,FY,W,H-FY);ELEMENTS++;
  rr(0,FY-14,W,14,0,rgba(mix(wall,[255,255,255],.2)));
  /* window and curtain folds */rr(270,470,240,360,8,rgba(mix([150,170,190],[60,70,96],s)));g.strokeStyle=rgba([240,240,240],.8);g.lineWidth=8;g.strokeRect(270,470,240,360);g.beginPath();g.moveTo(390,470);g.lineTo(390,830);g.stroke();ELEMENTS+=2;
  for(var i=0;i<FOLD.length;i++){var f=FOLD[i];var x=230+f[0]*70+(f[0]>.5?250:0)+Math.sin(t*1.1+f[1])*4;g.strokeStyle=rgba(mix([200,200,204],[236,222,200],s),.22);g.lineWidth=5;g.beginPath();g.moveTo(x,440);g.quadraticCurveTo(x+Math.sin(t+f[1])*8,660,x+Math.sin(t*.8+f[1])*6,880);g.stroke();ELEMENTS++}
  /* picture on the wall, after only */if(s>0){g.save();g.globalAlpha=s;rr(600,520,240,170,6,rgba([246,238,224]));rr(618,538,204,134,4,rgba([196,120,80]));circ(760,580,24,rgba([246,200,120]));ELEMENTS+=2;g.restore()}
  /* rug */if(s>0){g.save();g.globalAlpha=s;g.fillStyle=rgba([206,170,130]);g.beginPath();g.ellipse(560,1250,440,90,0,0,6.283);g.fill();g.strokeStyle=rgba([170,120,80],.7);g.lineWidth=6;g.beginPath();g.ellipse(560,1250,400,74,0,0,6.283);g.stroke();ELEMENTS+=2;g.restore()}
  /* sofa */var sc=mix(SOFA_B,SOFA_A,s);rr(330,900,540,150,30,rgba(mix(sc,[0,0,0],.15)));rr(310,980,580,120,26,rgba(sc));rr(300,960,70,140,24,rgba(mix(sc,[0,0,0],.1)));rr(830,960,70,140,24,rgba(mix(sc,[0,0,0],.1)));rr(340,1090,20,40,6,rgba(INK));rr(840,1090,20,40,6,rgba(INK));
  if(s>0){g.save();g.globalAlpha=s;rr(380,920,130,110,26,rgba([232,200,150]));rr(690,920,130,110,26,rgba([196,110,80]));rr(520,1010,240,24,10,rgba([180,150,120]));g.restore()}
  /* coffee table and candles */rr(440,1180,320,30,10,rgba(mix([120,110,100],[110,74,48],s)));rr(470,1210,16,60,4,rgba(INK));rr(714,1210,16,60,4,rgba(INK));
  if(s>0){for(var k=0;k<3;k++){var cx=540+k*50,ch=40-k*10;rr(cx-12,1180-ch,24,ch,4,rgba([246,236,220],s));var fl=1+.12*Math.sin(t*13+k*2);circ(cx,1180-ch-10,7*fl,rgba([255,200,110],s))}}
  /* side table and table lamp */rr(910,1000,120,110,10,rgba(mix([110,110,110],[120,84,56],s)));if(s>0){g.save();g.globalAlpha=s;rr(958,900,12,100,4,rgba(INK));g.fillStyle=rgba([240,220,190]);g.beginPath();g.moveTo(916,900);g.lineTo(1012,900);g.lineTo(990,830);g.lineTo(938,830);g.closePath();g.fill();ELEMENTS++;g.restore()}
  /* floor lamp, left */if(s>0){g.save();g.globalAlpha=s;rr(196,580,10,530,4,rgba(INK));rr(150,1100,100,14,6,rgba(INK));g.fillStyle=rgba([240,220,190]);g.beginPath();g.moveTo(150,580);g.lineTo(250,580);g.lineTo(226,500);g.lineTo(174,500);g.closePath();g.fill();ELEMENTS++;g.restore()}
  /* plant, left corner */if(s>0){g.save();g.globalAlpha=s;rr(40,980,120,130,16,rgba([180,110,80]));for(var i=0;i<LEAF.length;i++){var L=LEAF[i];var a=-Math.PI/2+(L[0]-3.14)*.55+Math.sin(t*.9+L[2]*6)*.04;var len=120+L[1]*260;g.strokeStyle=rgba(mix([60,110,70],[100,150,90],L[2]),.9);g.lineWidth=12+L[1]*8;g.lineCap='round';g.beginPath();g.moveTo(100,990);g.quadraticCurveTo(100+Math.cos(a)*len*.5,990+Math.sin(a)*len*.4,100+Math.cos(a)*len,990+Math.sin(a)*len);g.stroke();ELEMENTS++}g.restore()}
  /* light: the bare bulb before, three warm pools after */
  var bulb=1-s;g.strokeStyle=rgba(INK,.8);g.lineWidth=3;g.beginPath();g.moveTo(820,0);g.lineTo(820,300);g.stroke();ELEMENTS++;circ(820,320,22,rgba(bulb>.5?[250,252,255]:[200,190,170]));
  if(bulb>0){var bg=g.createRadialGradient(820,320,10,820,320,900);bg.addColorStop(0,rgba(COOLW,.35*bulb));bg.addColorStop(1,rgba(COOLW,0));g.fillStyle=bg;g.fillRect(0,0,W,H);ELEMENTS++}
  if(s>0){var P=[[200,600,520],[964,880,360],[565,1150,260]];for(var k=0;k<3;k++){var pg=g.createRadialGradient(P[k][0],P[k][1],8,P[k][0],P[k][1],P[k][2]);pg.addColorStop(0,rgba(WARM,.55*s));pg.addColorStop(1,rgba(WARM,0));g.fillStyle=pg;g.fillRect(P[k][0]-P[k][2],P[k][1]-P[k][2],P[k][2]*2,P[k][2]*2);ELEMENTS++}}
  for(var i=0;i<MOTE.length;i++){var m=MOTE[i];var x=m[0]+Math.sin(t*m[3]+m[2])*26,y=m[1]+Math.cos(t*m[3]*.8+m[2])*26;circ(x,y,m[4],rgba(s>.5?WARM:COOLW,.12+.18*s))}}
function ring(x,y,r,a,lbl,dy){if(a<=0)return;g.strokeStyle=rgba([255,255,255],a);g.lineWidth=5;g.setLineDash([12,10]);g.beginPath();g.arc(x,y,r*(1+.04*Math.sin(a*6)),0,6.283);g.stroke();g.setLineDash([]);ELEMENTS++}
function scene(t){var wipe=eio(seg(t,9,10.6));if(wipe<=0){room(t,0)}else if(wipe>=1){room(t,1)}else{room(t,0);var x=wipe*W;g.save();g.beginPath();g.rect(0,0,x,H);g.clip();room(t,1);g.restore();g.fillStyle='#fff';g.fillRect(x-3,0,6,H);ELEMENTS++;circ(x,760,34,'#fff')}
  var tips=[[200,560,120,14.8],[964,880,100,15.4],[565,1150,110,16]];for(var k=0;k<3;k++){ring(tips[k][0],tips[k][1],tips[k][2],win(t,tips[k][3],21.5,.4))}
  var e=seg(t,21.5,22.2);if(e>0){g.fillStyle='rgba(28,20,14,'+(.6*e)+')';g.fillRect(0,0,W,H);ELEMENTS++}}
`;

const CSS =
  BASE_CSS +
  `
.hf-root{--ink:#FFF6EA;--soft:#F2DFC8;--mute:#D9BFA0;--card:rgba(40,28,20,.86);--line:rgba(255,200,140,.22);--accent:#FFBA6E;--on:#2A1606}
.cap{top:120px}.cap h2{font-size:100px;text-shadow:0 2px 24px rgba(0,0,0,.35)}
.tagb{position:absolute;opacity:0;padding:14px 22px;border-radius:16px;background:var(--card);border:2px solid var(--line);font:500 32px/1 var(--font);color:var(--ink)}
.ba{position:absolute;top:1380px;opacity:0;font:500 30px/1 "JetBrains Mono",monospace;color:#fff;background:rgba(0,0,0,.45);padding:10px 18px;border-radius:12px}
`;

const HTML = `
<div class="cap" data-in="0.3" data-out="5"><div class="k">Before / after · Hearth</div><h2>Same room.<br>New light</h2></div>
<div class="cap" data-in="5.2" data-out="8.9"><div class="k">Before</div><h2 style="font-size:84px">One ceiling light,<br>bare walls</h2></div>
<div class="ba" style="left:60px" data-in="5.2" data-out="9">Before</div>
<div class="cap" data-in="9" data-out="13.2"><div class="k">After</div><h2 style="font-size:84px">Three warm lamps,<br>plants, texture</h2></div>
<div class="ba" style="right:60px" data-in="10.6" data-out="13.2">After</div>
<div class="cap" data-in="13.3" data-out="21.5"><div class="k">Steal these tips</div><h2 style="font-size:84px">Light at<br>three heights</h2></div>
<div class="tagb" style="top:390px;left:60px" data-in="14.9" data-out="21.5">1 · Floor lamp, high</div>
<div class="tagb" style="top:700px;right:40px" data-in="15.5" data-out="21.5">2 · Table lamp, mid</div>
<div class="tagb" style="top:1290px;left:330px" data-in="16.1" data-out="21.5">3 · Candles, low</div>
<div class="chip" style="top:1370px" data-in="16.7" data-out="21.5">Warm bulbs, 2700 K · one big plant</div>
<div class="word" style="top:560px" data-in="21.6" data-out="24.5"><h1 style="font-size:190px">Hearth</h1><p>Same room. New light</p></div>
<div class="brand" style="top:900px;color:#F2DFC8" data-in="22.2" data-out="24.5">Fictional interior studio · a weekend refresh</div>
`;

export const ROOM: FlagshipReel = {
  slug: 'living-room-refresh',
  title: 'Living room refresh',
  category: 'Before & after',
  tags: ['before-after', 'interior', 'home'],
  description: 'A before-and-after for Hearth, a fictional interior studio: a cold room under one bare bulb is wiped into a warm one with lamps at three heights, a big plant and texture.',
  prompt:
    'A 24-second before-and-after reel for a fictional interior studio, Hearth. One living room drawn front-on: before, one bare ceiling bulb and bare walls; a wipe reveals the after with a floor lamp, a table lamp and candles, warm 2700 K light, a big plant, cushions, a rug and a picture; then the tips are pointed out on the room (light at three heights, warm bulbs, one big plant). Voice-over, music and sound effects; no social prompts.',
  duration: DUR,
  music: 'lofi',
  sfx: [
    { at: 5.2, kind: 'tick' },
    { at: 9.8, kind: 'whoosh' },
    { at: 14.9, kind: 'tick' },
    { at: 15.5, kind: 'tick' },
    { at: 16.1, kind: 'tick' },
    { at: 16.7, kind: 'pop' },
    { at: 9, kind: 'riser' },
    { at: 10.6, kind: 'chime' },
    { at: 21.6, kind: 'chime' },
  ],
  html: composition(DUR, HTML, CSS, script(5616, BODY)),
};
