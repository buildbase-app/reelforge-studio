/**
 * Hand-polished reel: "How solar panels work". 24 s, a cutaway of one
 * silicon cell on deep cobalt.
 *
 * Sunlight rains in as photon streaks the whole time; the silicon lattice
 * jiggles; photons knock electrons loose (bright dots leaving holes); the
 * electric field at the junction pushes them up; and they run round the wire
 * to light a house. Four plain steps, numbered in the captions. Photons,
 * atoms, electrons and current are all separate shapes (the element count).
 * Nothing is drawn below y=1440.
 */
import { BASE_CSS, script } from './base';
import { composition, type FlagshipReel } from './kit';

const DUR = 22;

const BODY = String.raw`
var BG=[10,22,56],BG2=[16,36,92],SUNC=[255,214,102],ATOM=[120,150,220],NL=[40,70,150],PL=[28,50,112],ELEC=[140,230,255],INK=[236,242,255],COPPER=[226,150,90];
var CX0=90,CX1=740,CY0=660,CJ=780,CY1=1180;
var LAT=[];for(var r=0;r<14;r++)for(var c=0;c<24;c++)LAT.push([CX0+30+c*(CX1-CX0-60)/23,CJ-80+r*((CY1-30)-(CJ-80))/13,R()*6.283]);
var PH=[];for(var i=0;i<780;i++)PH.push({x:R()*1200-100,ph:R(),sp:.5+R()*.5,hit:CY0+R()*(CY1-CY0-40)});
var EL=[];for(var i=0;i<180;i++){var a=LAT[Math.floor(R()*LAT.length)];EL.push({a:a,tb:4.8+R()*4,dx:(R()-.5)*40,up:.6+R()*.8,ph:R()})}
/* the circuit: up from the top contact, across, down to the house, back under the cell */
var LOOP=[[700,CY0],[700,560],[900,560],[900,880],[900,1060],[900,1260],[400,1260],[400,CY1]];
var LL=[],tot=0;for(var i=1;i<LOOP.length;i++){var d=Math.hypot(LOOP[i][0]-LOOP[i-1][0],LOOP[i][1]-LOOP[i-1][1]);LL.push(d);tot+=d}
function onLoop(u){var s=u*tot;for(var i=0;i<LL.length;i++){if(s<=LL[i]){var f=s/LL[i];return [lerp(LOOP[i][0],LOOP[i+1][0],f),lerp(LOOP[i][1],LOOP[i+1][1],f)]}s-=LL[i]}return LOOP[LOOP.length-1]}
function cell(t){/* glass, n layer, junction, p layer, back contact */
  rr(CX0,CY0-30,CX1-CX0,30,6,'rgba(190,220,255,.18)');
  g.fillStyle=rgba(NL);g.fillRect(CX0,CY0,CX1-CX0,CJ-CY0);g.fillStyle=rgba(PL);g.fillRect(CX0,CJ,CX1-CX0,CY1-CJ);ELEMENTS+=2;
  g.fillStyle=rgba(COPPER,.9);g.fillRect(CX0,CY1,CX1-CX0,14);for(var i=0;i<6;i++){g.fillRect(CX0+40+i*110,CY0-6,24,12);ELEMENTS++}ELEMENTS++;
  g.strokeStyle='rgba(255,255,255,.25)';g.setLineDash([10,10]);g.lineWidth=2;g.beginPath();g.moveTo(CX0,CJ);g.lineTo(CX1,CJ);g.stroke();g.setLineDash([]);ELEMENTS++;
  text('n-type',CX0+20,CY0+40,'500 26px "JetBrains Mono",monospace',rgba(INK,.55));text('p-type',CX0+20,CY1-20,'500 26px "JetBrains Mono",monospace',rgba(INK,.55));
  for(var i=0;i<LAT.length;i++){var a=LAT[i];circ(a[0]+Math.sin(t*7+a[2])*2.2,a[1]+Math.cos(t*6+a[2])*2.2,6,rgba(ATOM,.55))}}
function photons(t){for(var i=0;i<PH.length;i++){var p=PH[i];var u=(p.ph+t*p.sp)%1;var y=lerp(-80,p.hit,u),x=p.x+(y+80)*.35;if(x<CX0-60||x>CX1+40){y=lerp(-80,1440,u);x=p.x+(y+80)*.35}
  g.strokeStyle=rgba(SUNC,(y<520?.22:.5)*Math.min(1,(1-u)*6));g.lineWidth=3;g.beginPath();g.moveTo(x,y);g.lineTo(x-14,y-40);g.stroke();ELEMENTS++}}
function electrons(t){for(var i=0;i<EL.length;i++){var e=EL[i];if(t<e.tb)continue;var a=e.a;var pop=seg(t,e.tb,e.tb+.4);
  var ex=a[0]+e.dx*pop+Math.sin(t*5+i)*4,ey=a[1]-20*pop;var push=seg(t,9.6+e.ph*1.5,11.5+e.ph*2);ey=lerp(ey,CY0+14+e.ph*30,eio(push*e.up>1?1:push*e.up));
  var gone=seg(t,14.3+e.ph,14.8+e.ph);circ(ex,ey,7,rgba(ELEC,.95*(1-gone)));
  /* the hole left behind */g.strokeStyle=rgba([255,255,255],.5*pop*(1-gone));g.lineWidth=2;g.beginPath();g.arc(a[0],a[1],8,0,6.283);g.stroke();ELEMENTS++}}
function field(t,a){if(a<=0)return;for(var i=0;i<7;i++){var x=CX0+60+i*90,y=CJ+30-((t*40+i*13)%40);g.strokeStyle=rgba([255,255,255],.7*a);g.lineWidth=4;g.beginPath();g.moveTo(x,y+30);g.lineTo(x,y-20);g.moveTo(x-12,y-6);g.lineTo(x,y-22);g.lineTo(x+12,y-6);g.stroke();ELEMENTS++}}
function circuit(t,a,cur){if(a<=0)return;g.save();g.globalAlpha=a;g.strokeStyle=rgba(COPPER);g.lineWidth=8;g.lineJoin='round';g.beginPath();g.moveTo(LOOP[0][0],LOOP[0][1]);for(var i=1;i<LOOP.length;i++)g.lineTo(LOOP[i][0],LOOP[i][1]);g.stroke();ELEMENTS++;
  for(var i=0;i<140;i++){var u=(i/140+t*.08)%1;var p=onLoop(u);circ(p[0],p[1],5,rgba(ELEC,.9*cur))}
  /* the house and its bulb */var hx=900,hy=960;g.fillStyle=rgba(BG);g.strokeStyle=rgba(INK,.85);g.lineWidth=6;g.beginPath();g.moveTo(hx-110,hy-20);g.lineTo(hx,hy-120);g.lineTo(hx+110,hy-20);g.lineTo(hx+110,hy+100);g.lineTo(hx-110,hy+100);g.closePath();g.fill();g.stroke();ELEMENTS++;
  var lit=seg(t,15.4,16)*cur;var bg2=g.createRadialGradient(hx,hy+20,4,hx,hy+20,120);bg2.addColorStop(0,rgba(SUNC,.8*lit));bg2.addColorStop(1,rgba(SUNC,0));g.fillStyle=bg2;g.beginPath();g.arc(hx,hy+20,120,0,6.283);g.fill();circ(hx,hy+20,22,rgba(lit>.1?SUNC:[90,100,130]));ELEMENTS++;g.restore()}
function scene(t){var bg=g.createLinearGradient(0,0,0,H);bg.addColorStop(0,rgba(BG2));bg.addColorStop(1,rgba(BG));g.fillStyle=bg;g.fillRect(0,0,W,H);ELEMENTS++;
  /* the sun, top left */var sg=g.createRadialGradient(-40,-40,10,-40,-40,520);sg.addColorStop(0,'rgba(255,214,102,.55)');sg.addColorStop(1,'rgba(255,214,102,0)');g.fillStyle=sg;g.fillRect(0,0,W,700);ELEMENTS++;
  cell(t);circuit(t,seg(t,13.8,14.6),seg(t,14.3,15));electrons(t);field(t,win(t,9.6,14.6));photons(t);
  var e=seg(t,17.3,18.1);if(e>0){g.fillStyle='rgba(10,22,56,'+(.7*e)+')';g.fillRect(0,0,W,H);ELEMENTS++}}
`;

const CSS =
  BASE_CSS +
  `
.hf-root{--ink:#ECF2FF;--soft:#C7D4F5;--mute:#8EA2D8;--accent:#FFD666;--on:#0A1638}
.cap{top:140px}.cap h2{font-size:100px}
.lbl{color:#C7D4F5}
`;

const HTML = `
<div class="cap" data-in="0.3" data-out="2.7"><div class="k">Explainer · 4 steps</div><h2>How does a solar<br>panel work?</h2></div>
<div class="cap" data-in="2.8" data-out="7"><div class="k">1 / 4</div><h2>Light hits<br><em>silicon</em></h2></div>
<div class="cap" data-in="7" data-out="9.5"><div class="k">2 / 4</div><h2>Electrons<br>break free</h2></div>
<div class="cap" data-in="9.6" data-out="14.2"><div class="k">3 / 4</div><h2>A field pushes<br>them one way</h2></div>
<div class="lbl" style="top:800px;left:560px" data-in="10" data-out="14.2">electric field</div>
<div class="cap" data-in="14.3" data-out="17.3"><div class="k">4 / 4</div><h2>Wires carry<br>the current home</h2></div>
<div class="word" style="top:620px" data-in="17.4" data-out="22.5"><h1 style="font-size:150px">Sunlight in.<br><span style="color:var(--accent)">Power out.</span></h1></div>
<div class="brand" style="top:1060px;color:#C7D4F5" data-in="18.4" data-out="22.5">A simplified cutaway of one silicon cell</div>
`;

export const SOLAR: FlagshipReel = {
  slug: 'how-solar-panels-work',
  title: 'How solar panels work',
  category: 'Explainer',
  tags: ['education', 'science', 'energy'],
  description: 'A cutaway of one silicon cell: photons rain in, knock electrons loose, the field at the junction pushes them up and the current runs round a wire to light a house.',
  prompt:
    'A 22-second explainer of how a solar panel turns light into electricity, drawn as a cutaway of one silicon cell on deep cobalt. Photon streaks rain in, the lattice jiggles, electrons break free leaving holes, the electric field at the junction pushes them up, and the current runs round a copper wire to light a house. Four numbered steps, voice-over, music and sound effects; end on "Sunlight in. Power out."',
  duration: DUR,
  music: 'ambient',
  sfx: [
    { at: 4.8, kind: 'pop' },
    { at: 6.2, kind: 'pop' },
    { at: 15.4, kind: 'chime' },
  ],
  html: composition(DUR, HTML, CSS, script(4707, BODY)),
};
