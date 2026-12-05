/**
 * Hand-polished reel: "Five-day coastal road trip" (fictional route). 24 s
 * over a hand-drawn map: deep sea on the left, sand and contour lines on the
 * right, the coast road between them.
 *
 * The route draws from Harbor Bay down to Sandpoint while the distance counts
 * to 412 km; then a car travels it day by day, with a card for each stop (the
 * markets, the cliff hike, the sunsets). 1,100 glints shimmer on the sea,
 * which is where the element count comes from. Nothing is drawn below
 * y=1440 except the map itself.
 */
import { BASE_CSS, script } from './base';
import { composition, type FlagshipReel } from './kit';

const DUR = 24;

const BODY = String.raw`
var SEA=[14,58,82],SEA2=[10,40,60],SAND=[233,226,208],CONT=[196,184,156],ROAD=[226,88,62],INK=[24,30,36],FOAM=[207,232,242];
function coast(y){return 430+90*Math.sin(y/170)+40*Math.sin(y/63+1)}
var GL=[];while(GL.length<1100){var y=R()*1920,x=R()*560;if(x<coast(y)-18)GL.push([x,y,R()*6.283,10+R()*22,.6+R()*1.4])}
var STOPS=[['Harbor Bay',470],['Old Mill',760],['Cliffside',1020],['Sandpoint',1300]];
var RT=[];for(var y=430;y<=1340;y+=6)RT.push([coast(y)+56+14*Math.sin(y/40),y]);
function routeAt(f){var i=Math.min(RT.length-1,Math.floor(f*(RT.length-1)));return RT[i]}
function stopF(k){return (STOPS[k][1]-430)/(1340-430)}
function map(t){g.fillStyle=rgba(SAND);g.fillRect(0,0,W,H);ELEMENTS++;
  for(var k=6;k>=1;k--){g.strokeStyle=rgba(CONT,.55-k*.06);g.lineWidth=2;g.beginPath();for(var y=0;y<=1920;y+=16){var x=coast(y)+k*70+18*Math.sin(y/90+k);if(y==0)g.moveTo(x,y);else g.lineTo(x,y)}g.stroke();ELEMENTS++}
  var sg=g.createLinearGradient(0,0,560,0);sg.addColorStop(0,rgba(SEA2));sg.addColorStop(1,rgba(SEA));g.fillStyle=sg;g.beginPath();g.moveTo(0,0);for(var y=0;y<=1920;y+=8)g.lineTo(coast(y),y);g.lineTo(0,1920);g.closePath();g.fill();ELEMENTS++;
  /* surf line */g.strokeStyle=rgba(FOAM,.55);g.lineWidth=4;g.beginPath();for(var y=0;y<=1920;y+=8){var x=coast(y)-6-3*Math.sin(t*2+y/30);if(y==0)g.moveTo(x,y);else g.lineTo(x,y)}g.stroke();ELEMENTS++;
  for(var i=0;i<GL.length;i++){var q=GL[i];var s=Math.sin(t*q[4]+q[2]);var x=q[0]+Math.sin(t*.5+q[2])*8;g.strokeStyle=rgba(FOAM,.08+.22*Math.max(0,s));g.lineWidth=2;g.beginPath();g.moveTo(x,q[1]);g.lineTo(x+q[3]*(.6+.4*s),q[1]);g.stroke();ELEMENTS++}}
function route(t,f){if(f<=0)return;var n=Math.floor(f*(RT.length-1));g.lineCap='round';g.lineJoin='round';
  g.strokeStyle=rgba([255,255,255],.9);g.lineWidth=16;g.beginPath();for(var i=0;i<=n;i++){if(i==0)g.moveTo(RT[i][0],RT[i][1]);else g.lineTo(RT[i][0],RT[i][1])}g.stroke();
  g.strokeStyle=rgba(ROAD);g.lineWidth=8;g.setLineDash([22,14]);g.lineDashOffset=-t*30;g.stroke();g.setLineDash([]);ELEMENTS+=2;
  for(var k=0;k<4;k++){var sf=stopF(k);if(f<sf)continue;var p=routeAt(sf);var pop=back(seg(f,sf,sf+.06));g.save();g.translate(p[0],p[1]);g.scale(pop,pop);circ(0,0,20,'#fff');circ(0,0,12,rgba(ROAD));g.restore();
    text(STOPS[k][0],p[0]+36,p[1]+10,'600 34px "Inter Display",Inter,sans-serif',rgba(INK,cl(pop)),'left')}}
function car(t,f,a){if(a<=0)return;var p=routeAt(f),q=routeAt(Math.min(1,f+.01));var ang=Math.atan2(q[1]-p[1],q[0]-p[0]);g.save();g.globalAlpha=a;g.translate(p[0],p[1]);g.rotate(ang);
  rr(-30,-17,60,34,10,rgba(INK));rr(-10,-13,22,26,5,rgba([150,190,210]));g.restore();
  var ph=(t*1.3)%1;g.strokeStyle=rgba(ROAD,a*(1-ph));g.lineWidth=3;g.beginPath();g.arc(p[0],p[1],30+ph*40,0,6.283);g.stroke();ELEMENTS++}
var DAYS=[['Day 1–2','Harbor Bay','Markets',0],['Day 3','Cliffside','Cliff hike',2],['Day 4–5','Sandpoint','Sunsets',3]];
function icon(k,x,y,t){g.save();g.translate(x,y);if(k==0){for(var i=0;i<5;i++){g.fillStyle=rgba(i%2?[255,255,255]:ROAD);g.beginPath();g.moveTo(-50+i*20,-20);g.lineTo(-30+i*20,-20);g.lineTo(-30+i*20,6);g.arc(-40+i*20,6,10,0,Math.PI);g.closePath();g.fill();ELEMENTS++}}
  else if(k==1){g.fillStyle=rgba([88,110,96]);g.beginPath();g.moveTo(-56,26);g.lineTo(-18,-30);g.lineTo(4,-4);g.lineTo(22,-22);g.lineTo(56,26);g.closePath();g.fill();ELEMENTS++;circ(30,-30,8,rgba([240,200,90]))}
  else{var sy=6+Math.sin(t)*2;circ(0,sy,26,rgba([240,140,70]));g.fillStyle=rgba(SEA);g.fillRect(-56,10,112,20);ELEMENTS++;for(var i=0;i<3;i++){g.fillStyle=rgba(FOAM,.7);g.fillRect(-40+i*10,14+i*5,80-i*20,2);ELEMENTS++}}g.restore()}
function dayCard(t,k,a){if(a<=0)return;var d=DAYS[k];var p=routeAt(stopF(d[3]));var x=600,y=k<2?p[1]+40:p[1]-230;g.save();g.globalAlpha=a;g.translate((1-eo(a))*60,0);
  g.shadowColor='rgba(24,30,36,.18)';g.shadowBlur=40;g.shadowOffsetY=14;rr(x,y,400,170,24,'#FFFDF7');g.shadowColor='transparent';
  icon(k,x+330,y+80,t);text(d[0],x+30,y+58,'500 26px "JetBrains Mono",monospace',rgba([120,110,90]));text(d[1],x+30,y+108,'600 36px "Inter Display",Inter,sans-serif',rgba(INK));text(d[2],x+30,y+146,'500 30px "Inter Display",Inter,sans-serif',rgba([90,90,90]));g.restore()}
function scene(t){map(t);
  var rf=eio(seg(t,2.8,7));route(t,rf);
  var cf=t<7.2?0:t<10.4?stopF(0):t<13.9?lerp(stopF(0),stopF(2),eio(seg(t,10.2,11.2))):lerp(stopF(2),stopF(3),eio(seg(t,13.9,15.2)));car(t,cf,seg(t,7,7.5)*(1-seg(t,17.8,18.4)));
  dayCard(t,0,win(t,7.4,10.4));dayCard(t,1,win(t,10.9,13.8));dayCard(t,2,win(t,14,17.9));
  /* scrim under the captions, and the end card dim */var sc=g.createLinearGradient(0,0,0,560);sc.addColorStop(0,'rgba(8,24,36,.92)');sc.addColorStop(1,'rgba(8,24,36,0)');g.fillStyle=sc;g.fillRect(0,0,W,560);ELEMENTS++;
  var e=seg(t,18,18.8);if(e>0){g.fillStyle='rgba(8,24,36,'+(.72*e)+')';g.fillRect(0,0,W,H);ELEMENTS++}}
`;

const CSS =
  BASE_CSS +
  `
.hf-root{--ink:#F6F3EA;--soft:#DCE8EE;--mute:#9DB7C4;--accent:#FF8A6B;--on:#2A0E06}
.cap{top:150px}.cap h2{font-size:108px}
`;

const HTML = `
<div class="cap" data-in="0.3" data-out="2.8"><div class="k">A slow road trip</div><h2>Five days on<br>the coast road</h2></div>
<div class="cap" data-in="2.9" data-out="7.2"><div class="k">Harbor Bay → Sandpoint</div><h2><span data-count="412" data-a="2.9" data-b="7">0</span> km</h2></div>
<div class="cap" data-in="7.3" data-out="17.9"><div class="k">The plan</div><h2 style="font-size:96px">Five days,<br>four stops</h2></div>
<div class="word" style="top:600px" data-in="18.1" data-out="24.5"><h1 style="font-size:180px">Coast road</h1><p>Fictional route. Real wanderlust</p></div>
<div class="brand" style="top:1000px" data-in="19.2" data-out="24.5">412 km · 5 days · 4 stops</div>
`;

export const COAST: FlagshipReel = {
  slug: 'coastal-road-trip',
  title: 'Five-day coastal road trip',
  category: 'Travel',
  tags: ['travel', 'road-trip', 'map'],
  description: 'A travel reel over a hand-drawn coast map: the road draws 412 km from Harbor Bay to Sandpoint, then a car travels it day by day past markets, a cliff hike and sunsets.',
  prompt:
    'A 24-second travel reel for a fictional five-day coastal road trip, drawn as a map with a shimmering sea, sand and contour lines. The route draws from Harbor Bay to Sandpoint while the distance counts to 412 km; a car travels it with a card per stop (Day 1–2 Harbor Bay markets, Day 3 Cliffside hike, Day 4–5 Sandpoint sunsets); end on "Coast road, fictional route, real wanderlust". Voice-over, music and sound effects; no social prompts.',
  duration: DUR,
  music: 'drive',
  sfx: [
    { at: 3.4, kind: 'tick' },
    { at: 4.6, kind: 'tick' },
    { at: 5.8, kind: 'tick' },
    { at: 6.8, kind: 'tick' },
    { at: 2.9, kind: 'riser' },
    { at: 7.4, kind: 'pop' },
    { at: 10.9, kind: 'pop' },
    { at: 14, kind: 'pop' },
    { at: 18.1, kind: 'chime' },
  ],
  html: composition(DUR, HTML, CSS, script(4505, BODY)),
};
