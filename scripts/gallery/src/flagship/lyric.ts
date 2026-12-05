/**
 * Hand-polished reel: "Kinetic lyrics: Run all night" (original demo hook,
 * fictional artist). 16 s, music only, no voice-over.
 *
 * The lyric is the picture: one word per beat at 120 bpm, slammed in on the
 * canvas with a pop, over a night road that runs toward the horizon while
 * the sky turns from deep night to dawn across the reel ("till the light").
 * 900 stars twinkle and fade as the light comes, an equaliser rides the
 * horizon, and the second half opens into a radial visualiser around the
 * title. Nothing is drawn below y=1440.
 */
import { BASE_CSS, script } from './base';
import { composition, type FlagshipReel } from './kit';

const DUR = 16;

const BODY = String.raw`
var NIGHT=[11,10,36],DUSK=[60,24,80],DAWN=[255,138,91],GOLD=[255,214,120],PINK=[255,92,150],INK=[255,244,236];
var STARS=[];for(var i=0;i<1060;i++)STARS.push([R()*W,R()*1120,R()*6.283,1+R()*1.6,R()]);
var WORDS=[['We',.5,PINK],['run',1,INK],['all',1.5,INK],['night',2,GOLD],['we',4,PINK],['run',4.5,INK],['till',5,INK],['the',5.5,INK],['light',6,GOLD]];
var BEAT=.5;function beat(t){var p=(t%BEAT)/BEAT;return Math.pow(1-p,3)}
function level(i,t){return .35+.3*Math.sin(i*.7+t*5)+.25*Math.sin(i*1.9-t*7)+.4*beat(t)*Math.max(0,Math.sin(i*.33+1))}
var HZ=1150;
function scene(t){var day=eio(seg(t,1,16.6))*.96;var top=mix(NIGHT,mix(DUSK,[90,60,120],day),day),hor=mix(DUSK,DAWN,day);
  var sg=g.createLinearGradient(0,0,0,HZ);sg.addColorStop(0,rgba(top));sg.addColorStop(1,rgba(hor));g.fillStyle=sg;g.fillRect(0,0,W,HZ);ELEMENTS++;
  /* the sun coming up */var su=seg(t,8,16);if(su>0){var sy=HZ+120-su*220;var gl=g.createRadialGradient(540,sy,10,540,sy,420);gl.addColorStop(0,rgba(GOLD,.85*su));gl.addColorStop(1,rgba(GOLD,0));g.fillStyle=gl;g.fillRect(0,0,W,HZ);circ(540,sy,110,rgba([255,226,160],su));ELEMENTS++}
  for(var i=0;i<STARS.length;i++){var s=STARS[i];var tw=.5+.5*Math.sin(t*(1.5+s[4]*3)+s[2]);circ(s[0],s[1],s[3],rgba(INK,(1-day*.7)*(.2+.6*tw)*(1-s[1]/HZ*.6)))}
  /* road */g.fillStyle='#120E1E';g.fillRect(0,HZ,W,H-HZ);ELEMENTS++;
  g.fillStyle='#1E1830';g.beginPath();g.moveTo(520,HZ);g.lineTo(560,HZ);g.lineTo(1080,H);g.lineTo(0,H);g.closePath();g.fill();ELEMENTS++;
  for(var k=0;k<14;k++){var u=((k/14)+t*.9)%1;var z=Math.pow(u,2.2);var y=HZ+z*(H-HZ),w2=4+z*30,h2=6+z*90;g.fillStyle=rgba(GOLD,.85*u);g.fillRect(540-w2/2,y,w2,h2);ELEMENTS++}
  for(var s=-1;s<=1;s+=2){for(var k=0;k<20;k++){var u=((k/20)+t*1.2)%1;var z=Math.pow(u,2);var x=540+s*(20+z*620),y=HZ+z*(H-HZ);circ(x,y,1+z*6,rgba(s<0?PINK:GOLD,.7*u))}}
  /* equaliser on the horizon */for(var i=0;i<48;i++){var h=level(i,t)*90*(1-seg(t,7.6,8.4)*.5);var x=40+i*21;rr(x,HZ-h,12,h,4,rgba(mix(PINK,GOLD,i/47),.75))}
  /* radial visualiser, second half */var rv=seg(t,7.8,8.6);if(rv>0){for(var i=0;i<120;i++){var a=i/120*6.283-Math.PI/2;var l=20+level(i,t)*110;var r0=230;g.strokeStyle=rgba(mix(PINK,GOLD,(Math.sin(a)+1)/2),.9*rv);g.lineWidth=7;g.lineCap='round';g.beginPath();g.moveTo(540+Math.cos(a)*r0,700+Math.sin(a)*r0);g.lineTo(540+Math.cos(a)*(r0+l),700+Math.sin(a)*(r0+l));g.stroke();ELEMENTS++}
    circ(540,700,210+beat(t)*8,rgba([20,14,34],.85*rv))}
  /* the words, one per beat */for(var i=0;i<WORDS.length;i++){var w=WORDS[i];var t0=w[1],t1=i<WORDS.length-1?WORDS[i+1][1]:7.6;if(i==3)t1=3.8;if(t<t0||t>t1+.25)continue;
    var pop=back(seg(t,t0,t0+.18)),out=seg(t,t1,t1+.25);var big=w[0]=='night'||w[0]=='light';g.save();g.translate(540,640);g.scale(pop*(1+out*.3),pop*(1+out*.3));g.globalAlpha=1-out;
    text(w[0],0,big?90:70,'600 '+(big?300:240)+'px "Inter Display",Inter,sans-serif',rgba(w[2]),'center');g.restore()}}
`;

const CSS =
  BASE_CSS +
  `
.hf-root{--ink:#FFF4EC;--soft:#FFD9C8;--mute:#FFB89A;--accent:#FFD678}
.vt{position:absolute;left:0;right:0;top:630px;text-align:center;opacity:0;color:var(--ink);font-family:var(--font)}
.vt h1{margin:0;font-size:92px;line-height:1;font-weight:600;letter-spacing:-.04em}
.vt p{margin:16px 0 0;font:500 28px/1.4 "JetBrains Mono",monospace;color:var(--soft)}
`;

const HTML = `
<div class="vt" style="top:610px" data-in="8.4" data-out="16.5"><h1>Run<br>All Night</h1></div>
<div class="vt" style="top:1070px" data-in="8.8" data-out="16.5"><p>Original demo · fictional artist</p></div>
<div class="brand" style="top:1210px;color:#FFD9C8" data-in="9.4" data-out="16.5">we run all night, we run till the light</div>
`;

export const LYRIC: FlagshipReel = {
  slug: 'kinetic-lyric-run-all-night',
  title: 'Kinetic lyrics: Run all night',
  category: 'Music',
  tags: ['music', 'lyrics', 'kinetic-type'],
  description: 'A lyric video for an original demo hook: one word per beat over a night road while the sky turns to dawn, an equaliser on the horizon, then a radial visualiser.',
  prompt:
    'A 16-second lyric video for an original demo hook, "we run all night, we run till the light": one word per beat at 120 bpm with a pop, over a night road running to the horizon while the sky turns from night to dawn and the stars fade; an equaliser on the horizon, then a radial visualiser around the title "Run All Night" (original demo, fictional artist). Music only, no voice-over.',
  duration: DUR,
  music: 'drive',
  sfx: [
    { at: 0.5, kind: 'tick' },
    { at: 1, kind: 'tick' },
    { at: 1.5, kind: 'tick' },
    { at: 4, kind: 'tick' },
    { at: 4.5, kind: 'tick' },
    { at: 5, kind: 'tick' },
    { at: 5.5, kind: 'tick' },
    { at: 10, kind: 'pop' },
    { at: 12, kind: 'pop' },
    { at: 14, kind: 'pop' },
    { at: 2, kind: 'thump' },
    { at: 6, kind: 'thump' },
    { at: 7.8, kind: 'riser' },
    { at: 8.4, kind: 'chime' },
  ],
  html: composition(DUR, HTML, CSS, script(5414, BODY)),
};
