/**
 * Hand-polished reel: "Lumen desk lamp launch" (fictional brand). 24 s,
 * a desk at night drawn on a canvas by a pure function of time.
 *
 * The lamp is the one bright element: it switches on over a dark desk, its
 * light runs from cool morning white to warm evening amber while a sun
 * crosses the window (the "follows the sun" idea, 6500 K to 2700 K), the
 * battery fills to 72 hours, and the end card sits in the warm light. 1,100
 * dust motes drift through the beam, which is where the element count comes
 * from. Nothing is drawn below y=1440 (the burned captions).
 */
import { BASE_CSS, script } from './base';
import { composition, type FlagshipReel } from './kit';

const DUR = 24;

const BODY = String.raw`
var COOL=[214,228,255],WARM=[255,170,84],WALL=[22,18,16],WALL2=[34,27,22],DESK=[64,42,28],DESK2=[86,58,38];
function kel(t){return 6500-3800*eio(seg(t,6.4,13.6))}
function lightCol(t){return mix(COOL,WARM,eio(seg(t,6.4,13.6)))}
var MOTES=[];for(var i=0;i<1100;i++)MOTES.push({x:R()*W,y:200+R()*1100,p:R()*6.283,f:.2+R()*.6,s:1+R()*2.6,v:6+R()*16});
var HX=700,HY=700,BX=360,BY=1250;
function inCone(x,y){if(y<HY)return 0;var d=(y-HY)/(BY-HY+60);var half=60+d*360;var cx=HX-70*d;return cl(1-Math.abs(x-cx)/half)}
function sky(t,on){/* the window, top right: a sun crosses it as the day goes */
  var day=seg(t,5.6,13.6);var top=mix([120,160,210],[60,34,60],day),bot=mix([210,226,240],[230,120,70],day);
  g.save();g.globalAlpha=.9*on;var x=640,y=150,w=340,h=430;
  var sg=g.createLinearGradient(0,y,0,y+h);sg.addColorStop(0,rgba(top));sg.addColorStop(1,rgba(bot));rr(x,y,w,h,10,sg);
  var sx=lerp(x+40,x+w-40,day),sy=y+h-60-Math.sin(day*Math.PI)*260+ day*60;circ(sx,sy,34,rgba(mix([255,250,230],[255,190,110],day)));
  g.strokeStyle=rgba(WALL2);g.lineWidth=14;g.strokeRect(x,y,w,h);g.beginPath();g.moveTo(x+w/2,y);g.lineTo(x+w/2,y+h);g.moveTo(x,y+h/2);g.lineTo(x+w,y+h/2);g.stroke();ELEMENTS+=2;g.restore()}
function lamp(t,on,col){
  /* arm: base, two segments, head */
  var sw=Math.sin(t*.6)*.02;var jx=BX+40,jy=BY-380,j2x=HX+40,j2y=HY-70;
  g.lineCap='round';g.strokeStyle=rgba([40,36,34]);g.lineWidth=22;g.beginPath();g.moveTo(BX,BY-30);g.lineTo(jx,jy);g.lineTo(j2x,j2y);g.stroke();
  g.strokeStyle=rgba([120,108,98]);g.lineWidth=6;g.beginPath();g.moveTo(BX,BY-30);g.lineTo(jx,jy);g.lineTo(j2x,j2y);g.stroke();ELEMENTS+=2;
  circ(jx,jy,18,rgba([70,64,60]));circ(j2x,j2y,16,rgba([70,64,60]));
  rr(BX-130,BY-40,260,46,22,rgba([44,40,38]));rr(BX-122,BY-36,244,10,5,rgba([110,100,92],.6));
  g.save();g.translate(HX,HY);g.rotate(-.28+sw);
  var hg=g.createLinearGradient(-150,-60,150,40);hg.addColorStop(0,rgba([88,80,74]));hg.addColorStop(1,rgba([36,32,30]));
  g.fillStyle=hg;g.beginPath();g.moveTo(-170,30);g.quadraticCurveTo(-150,-70,0,-74);g.quadraticCurveTo(150,-70,170,30);g.closePath();g.fill();ELEMENTS++;
  g.fillStyle=rgba(col,.35+.65*on);g.beginPath();g.ellipse(0,30,168,16,0,0,6.283);g.fill();ELEMENTS++;g.restore();
  /* on/off flicker comes in through "on" */}
function cone(t,on,col){if(on<=0)return;
  var cg=g.createLinearGradient(0,HY,0,BY);cg.addColorStop(0,rgba(col,.34*on));cg.addColorStop(1,rgba(col,.05*on));
  g.fillStyle=cg;g.beginPath();g.moveTo(HX-160,HY+40);g.lineTo(HX+140,HY+20);g.lineTo(HX+290,BY);g.lineTo(HX-560,BY);g.closePath();g.fill();ELEMENTS++;
  var pg=g.createRadialGradient(HX-150,BY+40,20,HX-150,BY+40,480);pg.addColorStop(0,rgba(col,.5*on));pg.addColorStop(1,rgba(col,0));g.fillStyle=pg;g.fillRect(0,BY-480,W,960);ELEMENTS++}
function desk(t,on,col){var dg=g.createLinearGradient(0,BY,0,H);dg.addColorStop(0,rgba(mix(DESK2,col,.12*on)));dg.addColorStop(.35,rgba(DESK));dg.addColorStop(1,rgba([30,20,14]));g.fillStyle=dg;g.fillRect(0,BY,W,H-BY);ELEMENTS++;
  g.strokeStyle=rgba([255,255,255],.04);g.lineWidth=2;for(var i=0;i<18;i++){g.beginPath();g.moveTo(0,BY+8+i*10);g.bezierCurveTo(300,BY+12+i*10,700,BY+4+i*10,W,BY+9+i*10);g.stroke();ELEMENTS++}
  /* notebook, pen and mug, lit by the lamp */
  var lit=.35+.65*on;g.save();g.globalAlpha=lit;g.translate(440,BY+60);g.rotate(-.06);rr(-170,-40,340,120,8,rgba([236,228,212]));for(var i=0;i<7;i++){g.fillStyle=rgba([120,140,170],.4);g.fillRect(-150,-22+i*14,300,2);ELEMENTS++}
  g.fillStyle=rgba([40,36,34]);g.fillRect(-30,40,240,10);ELEMENTS++;g.restore();
  g.save();g.globalAlpha=lit;rr(760,BY-60,120,140,18,rgba([210,196,178]));g.strokeStyle=rgba([210,196,178]);g.lineWidth=14;g.beginPath();g.arc(890,BY+4,34,-1.3,1.3);g.stroke();ELEMENTS++;g.restore();
  /* steam from the mug */for(var i=0;i<12;i++){var l=(i/12+t*.25)%1;circ(800+Math.sin(l*8+i)*18,BY-70-l*160,8+l*14,rgba([255,255,255],.05*Math.sin(l*Math.PI)))}}
function motes(t,on,col){for(var i=0;i<MOTES.length;i++){var m=MOTES[i];var y=((m.y-t*m.v)%1100+1100)%1100+200;var x=m.x+Math.sin(t*m.f+m.p)*30;
  var c=inCone(x,y)*on;var a=.05+.6*c;circ(x,y,m.s*(1+c*.6),rgba(c>.05?col:[180,160,140],a))}}
function battery(t,f,a){if(a<=0)return;g.save();g.globalAlpha=a;var x=170,y=780,w=700,h=250;
  rr(x,y,w,h,40,rgba([20,16,14],.9),rgba(WARM,.7),5);rr(x+w+10,y+80,30,90,10,rgba(WARM,.7));
  for(var i=0;i<72;i++){var cx=x+26+(i%24)*27.4,cy=y+28+Math.floor(i/24)*66;var on=i/72<f;rr(cx,cy,20,56,5,rgba(on?mix([255,214,150],WARM,i/72):[70,56,46],on?1:.6))}
  g.restore()}
function scene(t){var on=t<1?0:t<1.6?(Math.sin(t*60)>0?.6:.15)*seg(t,1,1.6)+.4*seg(t,1,1.6):1;var col=lightCol(t);
  var wg=g.createLinearGradient(0,0,0,BY);wg.addColorStop(0,rgba(WALL));wg.addColorStop(1,rgba(mix(WALL2,col,.08*on)));g.fillStyle=wg;g.fillRect(0,0,W,H);ELEMENTS++;
  sky(t,seg(t,3.6,4.8)*(1-seg(t,14,14.6)));
  var dim=1-.55*win(t,14.2,19.7,.6);
  g.save();g.globalAlpha=dim;cone(t,on,col);desk(t,on,col);lamp(t,on,col);g.restore();
  motes(t,on*dim,col);
  battery(t,eo(seg(t,14.6,17)),win(t,14.2,19.7,.6));}
`;

const CSS =
  BASE_CSS +
  `
.hf-root{--ink:#FBF4EA;--soft:#E8D9C4;--mute:#B49C82;--card:rgba(30,22,16,.86);--line:rgba(255,190,120,.18);--accent:#FFB45C;--on:#2A1606}
.kel{font-variant-numeric:tabular-nums}
`;

const HTML = `
<div class="cap hero" data-in="0.3" data-out="3.4"><div class="k">Lumen · desk lamp</div><h2>Your desk,<br>lit right</h2></div>
<div class="cap" data-in="4.6" data-out="14.1" style="top:300px;left:84px;right:auto"><div class="k">Colour temperature</div><h2 class="kel" style="font-size:104px"><span data-count="2700" data-from="6500" data-a="6.4" data-b="13.6">6,500</span> K</h2><p>Follows the sun</p></div>
<div class="lbl" style="top:600px;left:660px" data-in="6.3" data-out="8.4">Morning · crisp</div>
<div class="lbl" style="top:600px;left:660px" data-in="8.5" data-out="14">Evening · warm</div>
<div class="cap c" data-in="14.3" data-out="19.6"><div class="k">Cordless</div><h2><span data-count="72" data-a="14.6" data-b="17">0</span> hours</h2><p>on one charge</p></div>
<div class="chip" style="top:1110px" data-in="17.3" data-out="19.6">Charges over USB-C</div>
<div class="word" style="top:150px" data-in="19.8" data-out="24.5"><h1 style="font-size:200px">Lumen</h1><p>Light that follows the sun</p><span class="cta">Pre-order now</span></div>
<div class="brand" style="top:1700px" data-in="22" data-out="24.5">lumen.example · fictional brand</div>
`;

export const LUMEN: FlagshipReel = {
  slug: 'lumen-desk-lamp-launch',
  title: 'Lumen desk lamp launch',
  category: 'Product launch',
  tags: ['launch', 'hardware', 'hero'],
  description: 'A warm launch for Lumen, a fictional desk lamp: it switches on over a dark desk, its light runs from cool morning white to warm evening amber, and the battery fills to 72 hours.',
  prompt:
    'Make a 24-second vertical launch reel for Lumen, a fictional smart desk lamp. Open on a dark desk where the lamp switches on, show its light moving from 6500 K to 2700 K as a sun crosses the window, a 72-hour cordless battery, and end on the Lumen wordmark with a pre-order button. Warm, premium look, voice-over, music and sound effects; no social prompts.',
  duration: DUR,
  music: 'drive',
  sfx: [
    { at: 1.0, kind: 'tick' },
    { at: 1.6, kind: 'thump' },
    { at: 13.6, kind: 'chime' },
    { at: 17, kind: 'pop' },
  ],
  html: composition(DUR, HTML, CSS, script(4101, BODY)),
};
