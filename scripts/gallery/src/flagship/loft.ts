/**
 * Hand-polished reel: "Sunny loft listing" (fictional listing). 23 s on warm
 * sand, the loft drawn as an architect's floor plan.
 *
 * "Light from three sides" is shown, not told: the walls draw on, and three
 * shafts of sun fall through the west, south and east windows and swing
 * across the rooms as the sun moves. 1,100 grains of light drift through the
 * plan and only glow where the sun is (the element count). Then the specs and
 * price, the balcony, the compass and the river, and the viewing card.
 * Nothing is drawn below y=1440.
 */
import { BASE_CSS, script } from './base';
import { composition, type FlagshipReel } from './kit';

const DUR = 23;

const BODY = String.raw`
var BG=[239,231,218],WALL=[43,38,32],SUN=[255,206,120],ACC=[194,96,58],RIVER=[111,163,184],SOFT=[120,108,92];
var X0=140,Y0=470,X1=940,Y1=1190;
/* walls as segments, drawn on in order */
var WALLS=[[X0,Y0,X1,Y0],[X1,Y0,X1,Y1],[X1,Y1,X0,Y1],[X0,Y1,X0,Y0],[560,Y0,560,760],[560,820,560,900],[560,900,X1,900],[760,900,760,Y1-120],[X0+300,Y0,X0+300,700]];
/* windows: west, south, east (start, end, inward direction) */
var WINS=[[[X0,560],[X0,860],[1,0]],[[260,Y1],[700,Y1],[0,-1]],[[X1,560],[X1,820],[-1,0]]];
var GR=[];for(var i=0;i<1100;i++)GR.push([X0+R()*(X1-X0),Y0+R()*(Y1-Y0),R()*6.283,.2+R()*.5,1+R()*2.4]);
function sunAng(t){return lerp(-.5,.5,seg(t,0,DUR_))}
var DUR_=${DUR};
function shaft(w,t){var a=w[0],b=w[1],n=w[2];var sk=sunAng(t)*260;var dx=n[0]*400+(n[1]!=0?sk:0),dy=n[1]*400+(n[0]!=0?sk*n[0]:0);return [a,b,[b[0]+dx,b[1]+dy],[a[0]+dx,a[1]+dy]]}
function inPoly(x,y,P){var c=false;for(var i=0,j=P.length-1;i<P.length;j=i++){if(((P[i][1]>y)!=(P[j][1]>y))&&(x<(P[j][0]-P[i][0])*(y-P[i][1])/(P[j][1]-P[i][1])+P[i][0]))c=!c}return c}
function plan(t,draw,lab,dim){
  /* floor */g.fillStyle=rgba([248,243,234],draw);g.fillRect(X0,Y0,X1-X0,Y1-Y0);ELEMENTS++;
  /* sun shafts */var S=[];var sa=seg(t,.8,2)*dim;for(var k=0;k<3;k++){var P=shaft(WINS[k],t);S.push(P);g.fillStyle=rgba(SUN,.32*sa);g.beginPath();g.moveTo(P[0][0],P[0][1]);for(var i=1;i<4;i++)g.lineTo(P[i][0],P[i][1]);g.closePath();g.save();g.beginPath();g.rect(X0,Y0,X1-X0,Y1-Y0);g.clip();var mx=(P[0][0]+P[1][0])/2,my=(P[0][1]+P[1][1])/2,ex=(P[2][0]+P[3][0])/2,ey=(P[2][1]+P[3][1])/2;var lg=g.createLinearGradient(mx,my,ex,ey);lg.addColorStop(0,rgba(SUN,.55*sa));lg.addColorStop(1,rgba(SUN,0));g.fillStyle=lg;g.beginPath();g.moveTo(P[0][0],P[0][1]);for(var i=1;i<4;i++)g.lineTo(P[i][0],P[i][1]);g.closePath();g.fill();g.restore();ELEMENTS++}
  /* light grains */for(var i=0;i<GR.length;i++){var q=GR[i];var x=q[0]+Math.sin(t*q[3]+q[2])*24,y=q[1]+Math.cos(t*q[3]*.8+q[2])*24;var lit=0;for(var k=0;k<3;k++)if(inPoly(x,y,S[k])){lit=1;break}
    circ(x,y,q[4]*(lit?1.3:1),rgba(lit?[255,236,190]:SOFT,(lit?.75:.08)*draw))}
  /* balcony hatch */var ba=lab*win(t,13.9,18.1);g.save();g.beginPath();g.rect(260,Y1,440,90);g.clip();g.strokeStyle=rgba(ACC,.25+.5*ba);g.lineWidth=3;for(var i=-10;i<30;i++){g.beginPath();g.moveTo(260+i*24,Y1);g.lineTo(260+i*24+90,Y1+90);g.stroke();ELEMENTS++}g.restore();
  g.strokeStyle=rgba(WALL,draw);g.lineWidth=4;g.strokeRect(260,Y1,440,90);ELEMENTS++;
  /* walls */g.strokeStyle=rgba(WALL);g.lineCap='square';for(var k=0;k<WALLS.length;k++){var f=cl(draw*WALLS.length-k);if(f<=0)break;var s=WALLS[k];g.lineWidth=k<4?16:10;g.beginPath();g.moveTo(s[0],s[1]);g.lineTo(lerp(s[0],s[2],f),lerp(s[1],s[3],f));g.stroke();ELEMENTS++}
  /* windows */for(var k=0;k<3;k++){var w=WINS[k];g.strokeStyle=rgba([150,200,220],draw);g.lineWidth=16;g.beginPath();g.moveTo(w[0][0],w[0][1]);g.lineTo(w[1][0],w[1][1]);g.stroke();g.strokeStyle='#fff';g.lineWidth=4;g.stroke();ELEMENTS+=2}
  /* rooms */if(lab>0){var L=[['Living + kitchen',750,690],['Bedroom',300,610],['Bedroom',300,980],['Bath',850,1000]];for(var k=0;k<4;k++)text(L[k][0],L[k][1],L[k][2],'500 30px "Inter Display",Inter,sans-serif',rgba(SOFT,lab*seg(t,3.4+k*.3,3.9+k*.3)),'center')}}
function compass(t,a){if(a<=0)return;g.save();g.globalAlpha=a;g.translate(900,380);circ(0,0,46,'#FFFDF8');g.strokeStyle=rgba(WALL,.3);g.lineWidth=2;g.beginPath();g.arc(0,0,46,0,6.283);g.stroke();
  g.rotate(Math.PI);g.fillStyle=rgba(ACC);g.beginPath();g.moveTo(0,-34);g.lineTo(12,6);g.lineTo(-12,6);g.closePath();g.fill();g.restore();text('S',900,460,'600 26px "Inter Display",Inter,sans-serif',rgba(ACC,a),'center');ELEMENTS+=2}
function river(t,a){if(a<=0)return;g.save();g.globalAlpha=a;var y=1320;g.fillStyle=rgba(RIVER,.9);g.beginPath();g.moveTo(0,y);for(var x=0;x<=W;x+=20)g.lineTo(x,y+Math.sin(x/120+t)*8);g.lineTo(W,y+120);g.lineTo(0,y+120);g.closePath();g.fill();ELEMENTS++;
  for(var i=0;i<40;i++){var x=((i*97+t*60)%1180)-50,yy=y+30+(i%4)*20;g.strokeStyle='rgba(255,255,255,.5)';g.lineWidth=3;g.beginPath();g.moveTo(x,yy);g.lineTo(x+40,yy);g.stroke();ELEMENTS++}g.restore()}
function scene(t){g.fillStyle=rgba(BG);g.fillRect(0,0,W,H);ELEMENTS++;
  var draw=eo(seg(t,.2,2.2)),lab=seg(t,3.2,3.8);var dim=1-.6*seg(t,18.1,18.9);
  g.save();g.globalAlpha=dim;plan(t,draw,lab,1);compass(t,win(t,13,18.2,.4));river(t,seg(t,15.8,16.4)*(1-seg(t,18.1,18.9)*.6));g.restore()}
`;

const CSS =
  BASE_CSS +
  `
.hf-root{--ink:#2B2620;--soft:#5A5046;--mute:#8C7E6C;--card:#FFFDF8;--line:rgba(43,38,32,.12);--accent:#C2603A;--on:#fff}
.cap{top:140px}.cap h2{font-size:104px}
.specs{position:absolute;left:96px;right:96px;top:1300px;display:flex;gap:16px;justify-content:center}
.sp{opacity:0;padding:18px 26px;border-radius:18px;background:var(--card);border:2px solid var(--line);font:500 36px/1 var(--font);color:var(--ink)}
.tag{position:absolute;opacity:0;padding:14px 22px;border-radius:16px;background:#FFFDF8;border:2px solid rgba(194,96,58,.4);font:500 32px/1 var(--font);color:var(--ink)}
.end{background:rgba(255,253,248,.92);left:120px;right:120px;padding:60px 0;border-radius:40px}
`;

const HTML = `
<div class="cap" data-in="0.3" data-out="2.3"><div class="k">Just listed</div><h2>Light from<br>three sides</h2></div>
<div class="cap" data-in="2.4" data-out="10.1"><div class="k">Just listed · Riverside</div><h2 style="font-size:96px">Sunny loft,<br>top floor</h2></div>
<div class="cap" data-in="10.2" data-out="12.9"><div class="k">Asking price</div><h2>$<span data-count="420000" data-from="400000" data-a="10.3" data-b="12">400,000</span></h2></div>
<div class="specs"><div class="sp" data-in="6.2" data-out="12.9">2 bed</div><div class="sp" data-in="7.4" data-out="12.9">1 bath</div><div class="sp" data-in="8.6" data-out="12.9">78 m²</div><div class="sp" data-in="4.6" data-out="12.9">Top floor</div></div>
<div class="cap" data-in="13" data-out="18.1"><div class="k">Why you'll love it</div><h2 style="font-size:92px">South-facing,<br>by the river</h2></div>
<div class="tag" style="top:1210px;left:720px" data-in="14.1" data-out="18.1">Balcony · 9 m²</div>
<div class="tag" style="top:1380px;left:96px" data-in="15.9" data-out="18.1">River · 5 min walk</div>
<div class="word end" style="top:620px" data-in="18.2" data-out="23.5"><h1 style="font-size:120px">Book a viewing</h1><p>Open house Saturday</p></div>
<div class="brand" style="top:1100px;color:#5A5046" data-in="19.3" data-out="23.5">Riverside (fictional) · 78 m² · $420,000</div>
`;

export const LOFT: FlagshipReel = {
  slug: 'sunny-loft-listing',
  title: 'Sunny loft listing',
  category: 'Real estate',
  tags: ['real-estate', 'listing', 'home'],
  description: 'A listing reel drawn as a floor plan: the walls draw on, sun falls through windows on three sides and swings across the rooms, then the price, the balcony and the river.',
  prompt:
    'A 23-second real estate reel for a fictional two-bed riverside loft, drawn as an architect\'s floor plan on warm sand. Walls draw on and sunlight falls through west, south and east windows and moves with the sun ("Light from three sides"); then top floor, 2 bed, 1 bath, 78 m² and a $420,000 price; south-facing with a 9 m² balcony and the river a 5-minute walk away; end on "Book a viewing, open house Saturday". Voice-over, music and sound effects; no social prompts.',
  duration: DUR,
  music: 'ambient',
  sfx: [
    { at: 4.6, kind: 'tick' },
    { at: 6.2, kind: 'tick' },
    { at: 7.4, kind: 'tick' },
    { at: 8.6, kind: 'tick' },
    { at: 10.3, kind: 'pop' },
    { at: 14.1, kind: 'tick' },
    { at: 15.9, kind: 'tick' },
    { at: 0.8, kind: 'riser' },
    { at: 12, kind: 'chime' },
  ],
  html: composition(DUR, HTML, CSS, script(4606, BODY)),
};
