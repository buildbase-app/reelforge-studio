/**
 * Hand-polished reel: "Pocket budget app" (fictional app). 21 s on a calm
 * paper-white background.
 *
 * The idea is spending sorted: 1,100 dots, one per transaction, scatter
 * across the screen in the hook, then sort into four streams that flow into
 * the category bars on the phone. When the savings line comes, the streams
 * turn into a jar filling up, and they settle for the end card. The phone is
 * the bright element; the chrome stays quiet. Nothing is drawn below y=1440.
 */
import { BASE_CSS, script } from './base';
import { composition, type FlagshipReel } from './kit';

const DUR = 21;

const BODY = String.raw`
var BG=[243,241,236],INK=[23,25,28],SOFT=[94,98,106],ACC=[232,96,60];
var CAT=[[[232,96,60],'Rent','$1,150'],[[64,120,200],'Groceries','$412'],[[70,160,120],'Transport','$96'],[[214,168,60],'Fun','$184']];
var PX=310,PY=470,PW=460,PH=930;
var DOTS=[];for(var i=0;i<1100;i++){DOTS.push({x:R()*W,y:120+R()*1320,c:i%4,ph:R(),sp:.25+R()*.35,side:R()<.5?-1:1,oy:R(),r:3+R()*4,p:R()*6.283})}
function barY(c){return PY+470+c*96}
function dots(t){var sort=eio(seg(t,2.6,4.2)),jar=eio(seg(t,10.8,12.2)),calm=eio(seg(t,15.3,16.5));
  for(var i=0;i<DOTS.length;i++){var d=DOTS[i];
    var cx=d.x+Math.sin(t*1.7+d.p)*40,cy=d.y+Math.cos(t*1.3+d.p)*40;
    var u=(d.ph+t*d.sp)%1;var sx=d.side<0?-40:W+40,sy=200+d.oy*1200;var tx=PX+60+Math.min(1,u*1.2)*0,ty=barY(d.c)+20;
    var fx=lerp(sx,PX+PW/2+d.side*(PW/2-40),eio(u)),fy=lerp(sy,ty,eio(u))+Math.sin(u*Math.PI)*-120*(d.oy-.5);
    var lev=eo(seg(t,11.2,15)),q=i/DOTS.length,jx,jy;if(q<lev){jx=394+(i%30)*9.8+Math.cos(t*2.4+i)*2.2;jy=1316-Math.floor(i/30)*8.6+Math.sin(t*2.4+i)*2.2}else{var fu=(d.ph+t*1.4)%1;jx=540+Math.sin(d.p)*90*(1-fu);jy=lerp(560,1316-Math.floor(lev*DOTS.length/30)*8.6,fu)}
    var x=lerp(lerp(lerp(cx,fx,sort),jx,jar),cx,calm),y=lerp(lerp(lerp(cy,fy,sort),jy,jar),cy,calm);
    var a=lerp(lerp(.5,.85*Math.sin(u*Math.PI),sort),.8,jar);a=lerp(a,.22,calm);if(y<520&&jar<.5)a*=.35;
    var col=jar>.5&&calm<.5?[70,160,120]:CAT[d.c][0];circ(x,y,d.r,rgba(col,a))}}
function phone(t,a,sc){if(a<=0)return;g.save();g.globalAlpha=a;g.translate(PX+PW/2,PY+PH/2);g.scale(sc,sc);g.translate(-PX-PW/2,-PY-PH/2);
  g.shadowColor='rgba(23,25,28,.22)';g.shadowBlur=80;g.shadowOffsetY=30;rr(PX-14,PY-14,PW+28,PH+28,72,rgba(INK));g.shadowColor='transparent';
  rr(PX,PY,PW,PH,60,'#FFFFFF');rr(PX+PW/2-60,PY+18,120,30,15,rgba(INK));
  text('October',PX+40,PY+130,'500 26px "Inter Display",Inter,sans-serif',rgba(SOFT));
  text('$2,480.16',PX+40,PY+200,'600 64px "Inter Display",Inter,sans-serif',rgba(INK));
  text('left to spend',PX+40,PY+240,'500 24px "Inter Display",Inter,sans-serif',rgba(SOFT));
  /* goal ring */var gf=eo(seg(t,8.8,10.6))*.62;g.lineWidth=16;g.lineCap='round';g.strokeStyle=rgba(INK,.08);g.beginPath();g.arc(PX+PW-100,PY+190,52,0,6.283);g.stroke();g.strokeStyle=rgba([70,160,120]);g.beginPath();g.arc(PX+PW-100,PY+190,52,-Math.PI/2,-Math.PI/2+6.283*Math.max(.001,gf));g.stroke();ELEMENTS+=2;
  text(Math.round(gf*100)+'%',PX+PW-100,PY+200,'600 26px "Inter Display",Inter,sans-serif',rgba(INK),'center');text('Lisbon trip',PX+PW-100,PY+280,'500 20px "Inter Display",Inter,sans-serif',rgba(SOFT),'center');
  text('Spending',PX+40,PY+400,'600 30px "Inter Display",Inter,sans-serif',rgba(INK));
  var W4=[1,.36,.09,.16];for(var c=0;c<4;c++){var y=barY(c);var f=eo(seg(t,4+c*.3,5.8+c*.3));text(CAT[c][1],PX+40,y,'500 26px "Inter Display",Inter,sans-serif',rgba(INK));text(CAT[c][2],PX+PW-40,y,'500 26px "Inter Display",Inter,sans-serif',rgba(SOFT),'right');
    rr(PX+40,y+16,PW-80,14,7,rgba(INK,.06));rr(PX+40,y+16,Math.max(14,(PW-80)*W4[c]*f),14,7,rgba(CAT[c][0]))}
  /* sync chip inside the app */var sy=win(t,4.9,7.4,.3);if(sy>0){rr(PX+40,PY+PH-120,PW-80,64,32,rgba(INK,.05*sy));circ(PX+74,PY+PH-88,8,rgba([70,160,120],sy));text('Synced just now',PX+96,PY+PH-79,'500 24px "Inter Display",Inter,sans-serif',rgba(SOFT,sy))}
  g.restore()}
function chip(x,y,lbl,a){if(a<=0)return;g.save();g.globalAlpha=a;g.translate(x,y+(1-a)*20);g.font='500 34px "Inter Display",Inter,sans-serif';var w=g.measureText(lbl).width+64;
  g.shadowColor='rgba(23,25,28,.12)';g.shadowBlur=24;g.shadowOffsetY=8;rr(-w/2,-36,w,72,36,'#FFFFFF');g.shadowColor='transparent';text(lbl,0,12,'500 34px "Inter Display",Inter,sans-serif',rgba(INK),'center');g.restore()}
function jar(t,a){if(a<=0)return;g.save();g.globalAlpha=a;g.strokeStyle=rgba(INK,.5);g.lineWidth=6;g.beginPath();g.moveTo(380,980);g.lineTo(380,1290);g.quadraticCurveTo(380,1330,420,1330);g.lineTo(660,1330);g.quadraticCurveTo(700,1330,700,1290);g.lineTo(700,980);g.stroke();rr(360,950,360,36,12,rgba(INK,.12));ELEMENTS++;g.restore()}
function scene(t){g.fillStyle=rgba(BG);g.fillRect(0,0,W,H);ELEMENTS++;
  var pa=eo(seg(t,2.6,3.6))*(1-seg(t,10.8,11.4)),pe=eo(seg(t,15.6,16.6));
  dots(t);phone(t,pa,lerp(.9,1,pa));
  chip(170,700,'Instant sync',win(t,5,10.8));chip(905,860,'Private',win(t,7.3,10.8));chip(190,1220,'Goals',win(t,8.9,10.8));
  jar(t,win(t,11,15.4,.5))}
`;

const CSS =
  BASE_CSS +
  `
.hf-root{--ink:#17191C;--soft:#3F434A;--mute:#7A7F88;--card:#FFFFFF;--line:rgba(23,25,28,.1);--accent:#E8603C;--on:#fff}
.cap{top:150px}.cap h2{font-size:104px}
`;

const HTML = `
<div class="cap c" data-in="0.3" data-out="2.7"><h2>Know where your<br>money goes</h2></div>
<div class="cap c" data-in="2.8" data-out="10.8" style="top:200px"><div class="k">Pocket · budget app</div><h2 style="font-size:84px">Money, made calm</h2></div>
<div class="cap c" data-in="10.9" data-out="15.3" style="top:300px"><div class="k">Saved in the first month</div><h2 style="font-size:180px">$<span data-count="312" data-a="11.4" data-b="15">0</span></h2><p style="font-size:36px;color:var(--mute)">Example user, illustrative</p></div>
<div class="word" style="top:560px" data-in="15.4" data-out="21.5"><h1>Pocket</h1><p>Free on iOS and Android</p><span class="cta">Download</span></div>
<div class="brand" style="top:1180px" data-in="16.4" data-out="21.5">Fictional app · rendered with RenderWeld</div>
`;

export const POCKET: FlagshipReel = {
  slug: 'pocket-budget-app-promo',
  title: 'Pocket budget app',
  category: 'App promo',
  tags: ['app', 'finance', 'mobile'],
  description: 'An app promo for Pocket, a fictional budget app: 1,100 transaction dots scatter, then sort into the spending bars on the phone, and fill a savings jar to $312.',
  prompt:
    'App store promo for Pocket, a fictional budgeting app, 21 seconds. Open on scattered transaction dots ("Know where your money goes") that sort into four streams flowing into the category bars on a phone; chips for instant sync, private and goals; then the dots fill a savings jar to $312 in the first month (illustrative), and end on "Free on iOS and Android" with a Download button. Calm, light look, voice-over, music and sound effects; no social prompts.',
  duration: DUR,
  music: 'bright',
  sfx: [
    { at: 2.6, kind: 'riser' },
    { at: 4.2, kind: 'pop' },
    { at: 5, kind: 'tick' },
    { at: 7.3, kind: 'tick' },
    { at: 8.9, kind: 'tick' },
    { at: 15, kind: 'chime' },
  ],
  html: composition(DUR, HTML, CSS, script(4404, BODY)),
};
