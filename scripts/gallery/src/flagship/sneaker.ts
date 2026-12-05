/**
 * Hand-polished reel: "Sneaker drop" (fictional brand Kerb). 15 s, black and
 * one volt accent.
 *
 * Stride 01 slams in through 600 speed lines that never stop streaking, then
 * the drop is shown as its real number: a grid of 300 pairs that fill up as
 * the count runs, get stamped "No restock", and then disappear one by one
 * ("once they're gone, they're gone"). The end card is the time and the
 * link. Nothing is drawn below y=1440.
 */
import { BASE_CSS, script } from './base';
import { composition, type FlagshipReel } from './kit';

const DUR = 15;

const BODY = String.raw`
var VOLT=[215,255,58],INK=[245,245,240],GREY=[60,60,58];
var SP=[];for(var i=0;i<1050;i++)SP.push([R()*1400,160+R()*1260,.6+R()*1.6,40+R()*220,R()]);
var GONE=[];for(var i=0;i<300;i++)GONE.push(R());
function speed(t,k){for(var i=0;i<SP.length;i++){var s=SP[i];var x=((s[0]-t*1400*s[2]*k)%1400+1400)%1400-160;g.strokeStyle=rgba(s[4]<.12?VOLT:INK,(s[4]<.12?.4:.1)*k);g.lineWidth=s[4]<.12?4:2;g.beginPath();g.moveTo(x,s[1]);g.lineTo(x+s[3]*k,s[1]);g.stroke();ELEMENTS++}}
function shoe(x,y,s,tilt){g.save();g.translate(x,y);g.rotate(tilt);g.scale(s,s);
  /* shadow */g.fillStyle='rgba(215,255,58,.18)';g.beginPath();g.ellipse(0,150,380,26,0,0,6.283);g.fill();ELEMENTS++;
  /* sole */rr(-360,70,720,70,34,rgba([236,236,230]));rr(-360,112,720,28,14,rgba(VOLT));
  /* upper */var ug=g.createLinearGradient(-300,-120,300,80);ug.addColorStop(0,rgba([40,40,40]));ug.addColorStop(1,rgba([16,16,16]));g.fillStyle=ug;g.beginPath();g.moveTo(-340,80);g.bezierCurveTo(-360,-20,-300,-110,-190,-120);g.lineTo(-60,-100);g.bezierCurveTo(40,-60,160,-10,300,10);g.bezierCurveTo(370,22,380,60,350,80);g.closePath();g.fill();ELEMENTS++;
  g.strokeStyle='rgba(255,255,255,.14)';g.lineWidth=3;g.stroke();
  /* panel line and heel tab */g.strokeStyle=rgba(VOLT);g.lineWidth=8;g.lineCap='round';g.beginPath();g.moveTo(-250,40);g.bezierCurveTo(-120,-10,40,10,230,40);g.stroke();ELEMENTS++;
  rr(-372,-90,40,110,14,rgba(VOLT));
  /* laces */for(var i=0;i<6;i++){circ(-150+i*40,-86+i*14,7,rgba(INK,.9));g.strokeStyle=rgba(INK,.8);g.lineWidth=5;g.beginPath();g.moveTo(-160+i*40,-70+i*14);g.lineTo(-120+i*40,-96+i*14);g.stroke();ELEMENTS++}
  text('01',140,50,'600 44px "Inter Display",Inter,sans-serif',rgba(INK,.5),'center');g.restore()}
function pairs(t,a){if(a<=0)return;var fill=eo(seg(t,4.1,6.4));for(var i=0;i<300;i++){var c=i%20,r=Math.floor(i/20);var x=126+c*42,y=660+r*42;var on=i/300<fill;var gone=seg(t,8+GONE[i]*1.5,8.2+GONE[i]*1.5);
    var al=a*(1-gone);if(al<=0)continue;rr(x,y,30,30,8,rgba(on?VOLT:GREY,al*(on?.95:.5)))}}
function stamp(t,a){if(a<=0)return;var s=lerp(1.6,1,back(seg(t,6.7,7.1)));g.save();g.globalAlpha=a;g.translate(540,980);g.rotate(-.12);g.scale(s,s);rr(-310,-78,620,156,20,'rgba(10,10,10,.85)',rgba(VOLT),8);text('NO RESTOCK',0,26,'600 76px "Inter Display",Inter,sans-serif',rgba(VOLT),'center');g.restore()}
function scene(t){g.fillStyle='#0A0A0A';g.fillRect(0,0,W,H);ELEMENTS++;
  var k=lerp(1,.35,seg(t,1.9,2.4));if(t>10)k=lerp(.35,1,seg(t,10,10.6))*(1-.5*seg(t,11.2,12.2));speed(t,k);
  var sx=lerp(1500,540,eo(seg(t,.9,1.9)));var sa=1-seg(t,3.9,4.3);if(sa>0){g.save();g.globalAlpha=sa;shoe(sx,1080,1.1,lerp(-.08,0,seg(t,1.9,2.3)));g.restore()}
  pairs(t,seg(t,4,4.4));stamp(t,win(t,6.7,9.8,.3));
  if(t>=10){var ea=seg(t,10,10.6);g.save();g.globalAlpha=ea;shoe(540,1100,.9,0);g.restore()}}
`;

const CSS =
  BASE_CSS +
  `
.hf-root{--ink:#F5F5F0;--soft:#D8D8D0;--mute:#8A8A84;--accent:#D7FF3A;--on:#0A0A0A}
.kin{position:absolute;left:70px;right:70px;opacity:0;font:600 230px/.9 var(--font);letter-spacing:-.065em;color:var(--ink)}
.kin em{font-style:normal;color:var(--accent)}
`;

const HTML = `
<div class="kin" style="top:250px" data-in="0.2" data-out="4">Stride<br><em>01</em></div>
<div class="cap" data-in="2.2" data-out="4" style="top:760px;left:auto;right:84px;text-align:right"><h2 style="font-size:96px">Drops Friday</h2><p>10:00 · Kerb</p></div>
<div class="cap" data-in="4" data-out="10" style="top:220px"><div class="k">Kerb · Stride 01</div><h2 style="font-size:150px"><span data-count="300" data-a="4.1" data-b="6.4">0</span> pairs</h2><p>Numbered. One drop</p></div>
<div class="word" style="top:240px" data-in="10.1" data-out="15.5"><h1 style="font-size:180px">Set your<br><span style="color:var(--accent)">alarm</span></h1><p>Friday 10:00 · kerb.example/stride</p></div>
<div class="brand" style="top:1330px" data-in="10.8" data-out="15.5">Fictional brand · rendered with RenderWeld</div>
`;

export const SNEAKER: FlagshipReel = {
  slug: 'sneaker-drop-hype',
  title: 'Sneaker drop',
  category: 'E-commerce',
  tags: ['drop', 'fashion', 'hype'],
  description: 'A hype reel for Stride 01 from Kerb, a fictional brand: the shoe slams in through speed lines, 300 pairs fill a grid, get stamped "No restock" and vanish one by one.',
  prompt:
    'A 15-second hype reel for a fictional sneaker drop, "Stride 01" from Kerb. Black with one volt accent: the shoe slams in through speed lines with "Drops Friday", then 300 numbered pairs fill a grid, get stamped "No restock" and disappear one by one, and end on "Set your alarm, Friday 10:00". Voice-over, music and sound effects; no social prompts.',
  duration: DUR,
  music: 'stomp',
  sfx: [
    { at: 0.2, kind: 'thump' },
    { at: 4, kind: 'pop' },
    { at: 8.4, kind: 'tick' },
    { at: 8.9, kind: 'tick' },
    { at: 9.4, kind: 'tick' },
    { at: 0.9, kind: 'riser' },
    { at: 2.2, kind: 'thump' },
    { at: 6.4, kind: 'pop' },
    { at: 6.7, kind: 'thump' },
    { at: 8, kind: 'whoosh' },
    { at: 10.1, kind: 'chime' },
  ],
  html: composition(DUR, HTML, CSS, script(5010, BODY)),
};
