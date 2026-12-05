/**
 * Hand-polished reel: "Night market" (fictional event). 21 s at dusk on a
 * harbour pier.
 *
 * The world does the selling: a sunset sky, stall silhouettes with striped
 * awnings, six strings of bulbs that switch on with the word "Lights" and
 * sway, paper lanterns drifting up, and their light shimmering on the water.
 * Bulbs, lanterns and reflections are separate shapes (the element count).
 * The ticket, the running order and the countdown sit on calm cards. Nothing
 * is drawn below y=1440 except the water.
 */
import { BASE_CSS, script } from './base';
import { composition, type FlagshipReel } from './kit';

const DUR = 21;

const BODY = String.raw`
var TOP=[38,18,62],MID=[150,52,92],LOW=[246,138,74],SIL=[24,14,30],BULB=[255,214,140],LANT=[255,150,80],WATER=[30,16,40];
var STR=[];for(var s=0;s<6;s++){var y0=260+s*70,sag=60+s*14;var B=[];for(var i=0;i<52;i++)B.push(R());STR.push({y:y0,sag:sag,b:B,ph:R()*6.283})}
var LN=[];for(var i=0;i<120;i++)LN.push({x:R()*W,ph:R(),sp:.03+R()*.04,sw:R()*6.283,s:.6+R()*.8});
var RF=[];for(var i=0;i<560;i++)RF.push([R()*W,1220+R()*700,R()*6.283,6+R()*26]);
var STALLS=[[0,160],[170,200],[390,150],[560,210],[790,140],[950,180]];
function sky(t){var g1=g.createLinearGradient(0,0,0,1220);g1.addColorStop(0,rgba(TOP));g1.addColorStop(.55,rgba(MID));g1.addColorStop(1,rgba(LOW));g.fillStyle=g1;g.fillRect(0,0,W,1220);ELEMENTS++;
  circ(760,1150,120,'rgba(255,200,120,.55)')}
function stalls(t,on){for(var k=0;k<STALLS.length;k++){var x=STALLS[k][0],w=STALLS[k][1];g.fillStyle=rgba(SIL);g.fillRect(x,1060,w,170);ELEMENTS++;
    for(var i=0;i<6;i++){g.fillStyle=i%2?rgba([60,30,50]):rgba([230,90,70],.35+.5*on);g.beginPath();g.moveTo(x+i*w/6,1030);g.lineTo(x+(i+1)*w/6,1030);g.lineTo(x+(i+1)*w/6,1070);g.arc(x+(i+.5)*w/6,1070,w/12,0,Math.PI);g.closePath();g.fill();ELEMENTS++}
    var glow=g.createRadialGradient(x+w/2,1150,4,x+w/2,1150,w*.7);glow.addColorStop(0,rgba(BULB,.45*on));glow.addColorStop(1,rgba(BULB,0));g.fillStyle=glow;g.fillRect(x,1080,w,150);ELEMENTS++}
  g.fillStyle=rgba(SIL);g.fillRect(0,1210,W,24);ELEMENTS++}
function lights(t,on){for(var s=0;s<STR.length;s++){var S=STR[s];var sw=Math.sin(t*1.2+S.ph)*10;g.strokeStyle='rgba(20,10,24,.7)';g.lineWidth=2;g.beginPath();
    for(var i=0;i<=52;i++){var f=i/52,x=-20+f*1120,y=S.y+Math.sin(f*Math.PI)*(S.sag+sw);if(i==0)g.moveTo(x,y);else g.lineTo(x,y)}g.stroke();ELEMENTS++;
    for(var i=0;i<52;i++){var f=(i+.5)/52,x=-20+f*1120,y=S.y+Math.sin(f*Math.PI)*(S.sag+sw)+10;var lit=cl((on*1.4-f*.4-s*.05)*2);var tw=.75+.25*Math.sin(t*3+S.b[i]*20);
      if(lit>0){var gl=g.createRadialGradient(x,y,1,x,y,22);gl.addColorStop(0,rgba(BULB,.5*lit*tw));gl.addColorStop(1,rgba(BULB,0));g.fillStyle=gl;g.fillRect(x-22,y-22,44,44);ELEMENTS++}
      circ(x,y,5,rgba(lit>0?BULB:[90,70,80],lit>0?.6+.4*lit*tw:.8))}}}
function lanterns(t,a){if(a<=0)return;for(var i=0;i<LN.length;i++){var L=LN[i];var u=(L.ph+t*L.sp)%1;var y=1150-u*1100,x=L.x+Math.sin(t*.7+L.sw)*30;var al=a*Math.sin(u*Math.PI);
  var gl=g.createRadialGradient(x,y,2,x,y,30*L.s);gl.addColorStop(0,rgba(LANT,.6*al));gl.addColorStop(1,rgba(LANT,0));g.fillStyle=gl;g.fillRect(x-30*L.s,y-30*L.s,60*L.s,60*L.s);ELEMENTS++;rr(x-7*L.s,y-10*L.s,14*L.s,20*L.s,4,rgba([255,190,110],al))}}
function water(t,on){var wg=g.createLinearGradient(0,1230,0,H);wg.addColorStop(0,rgba([70,30,60]));wg.addColorStop(1,rgba(WATER));g.fillStyle=wg;g.fillRect(0,1230,W,H-1230);ELEMENTS++;
  for(var i=0;i<RF.length;i++){var q=RF[i];var s=Math.sin(t*1.6+q[2]+q[1]/40);var x=((q[0]+t*14)%(W+40))-20;g.strokeStyle=rgba(BULB,(.06+.22*on)*(.35+.65*Math.max(0,s)));g.lineWidth=3;g.beginPath();g.moveTo(x,q[1]);g.lineTo(x+q[3],q[1]);g.stroke();ELEMENTS++}}
function scene(t){var on=seg(t,2.4,3.2);sky(t);lanterns(t,seg(t,11,12)*.9+.25);stalls(t,on);lights(t,on);water(t,on);
  var dim=win(t,3.4,15.4,.4)*.5;if(dim>0){g.fillStyle='rgba(20,8,28,'+dim+')';g.fillRect(0,0,W,H);ELEMENTS++}}
`;

const CSS =
  BASE_CSS +
  `
.hf-root{--ink:#FFF4EA;--soft:#F6D9C8;--mute:#D9A48E;--card:rgba(32,14,40,.88);--line:rgba(255,200,150,.22);--accent:#FFB067;--on:#2A0E06}
.kin{position:absolute;left:0;right:0;top:560px;text-align:center;opacity:0;font:600 220px/1 var(--font);letter-spacing:-.06em;color:var(--ink)}
.ticket{position:absolute;left:110px;right:110px;top:520px;opacity:0;border-radius:36px;background:#FFF4EA;color:#2A1020;font-family:var(--font);overflow:hidden}
.ticket .t{padding:44px 54px 30px}.ticket .t .k{font:500 30px/1 "JetBrains Mono",monospace;color:#9A5A48;margin-bottom:18px}
.ticket h3{margin:0;font-size:120px;line-height:.92;font-weight:600;letter-spacing:-.05em}
.ticket .s{border-top:4px dashed rgba(42,16,32,.25);padding:26px 54px 40px;font-size:40px;line-height:1.4;color:#5A2E3A}
.cd{display:flex;gap:22px;justify-content:center;margin-top:30px}
.cd div{background:var(--card);border:2px solid var(--line);border-radius:26px;padding:24px 30px;min-width:170px;text-align:center}
.cd b{display:block;font:600 110px/1 var(--font);letter-spacing:-.04em;font-variant-numeric:tabular-nums}.cd span{font:500 30px/1.6 "JetBrains Mono",monospace;color:var(--mute)}
`;

const HTML = `
<div class="kin" data-in="0.35" data-out="1">Food</div>
<div class="kin" data-in="1" data-out="2.4">Music</div>
<div class="kin" data-in="2.4" data-out="3.5" style="color:#FFD68C">Lights</div>
<div class="ticket" data-in="3.5" data-out="7.1"><div class="t"><div class="k">Admit one · free entry</div><h3>Night<br>Market</h3></div><div class="s">Fri 9 May · 7pm<br>Pier 4, Harbor (fictional)</div></div>
<div class="cap" data-in="7.2" data-out="13.3" style="top:420px"><div class="k">Tonight</div><h2 style="font-size:96px">The running order</h2></div>
<div class="facts" style="top:700px">
 <div class="fact" data-in="7.2" data-out="13.3"><span>7:00 pm</span><strong>Stalls open</strong></div>
 <div class="fact" data-in="8.8" data-out="13.3"><span>8:30 pm</span><strong>Live band</strong></div>
 <div class="fact" data-in="11" data-out="13.3"><span>10:00 pm</span><strong>Lantern walk</strong></div>
</div>
<div class="cap c" data-in="13.4" data-out="15.4" style="top:520px"><div class="k">Opens in</div><div class="cd"><div><b>6</b><span>days</span></div><div><b>14</b><span>hrs</span></div><div><b data-count="5" data-from="12" data-a="13.5" data-b="15.2">12</b><span>min</span></div></div></div>
<div class="word" style="top:560px" data-in="15.4" data-out="21.5"><h1 style="font-size:170px">See you there</h1><p>Fri 9 May · Pier 4</p></div>
`;

export const MARKET: FlagshipReel = {
  slug: 'night-market-event',
  title: 'Night market',
  category: 'Event',
  tags: ['event', 'local', 'ticket'],
  description: 'An event promo at dusk on a harbour pier: strings of bulbs switch on with "Lights", lanterns drift up, then a ticket, the running order and a countdown.',
  prompt:
    'A 21-second event promo for a fictional night market, set at dusk on a harbour pier with stall silhouettes, strings of bulbs that switch on with the word "Lights", lanterns drifting up and light on the water. Kinetic words Food, Music, Lights; a ticket (Fri 9 May, 7pm, Pier 4); the running order (7pm stalls, 8:30pm live band, 10pm lantern walk); a countdown; end on "See you there". Voice-over, music and sound effects; no social prompts.',
  duration: DUR,
  music: 'pulse',
  sfx: [
    { at: 0.4, kind: 'thump' },
    { at: 1, kind: 'thump' },
    { at: 2.5, kind: 'thump' },
    { at: 2.7, kind: 'riser' },
    { at: 3.5, kind: 'pop' },
    { at: 15.2, kind: 'tick' },
    { at: 15.4, kind: 'chime' },
  ],
  html: composition(DUR, HTML, CSS, script(4909, BODY)),
};
