/**
 * Hand-polished reel: "Air squat form tip". 20 s in a dark gym with chalk
 * dust in the air and one orange accent.
 *
 * A jointed athlete, drawn side-on, squats down and holds the bottom while
 * the three cues are drawn on the body (feet, knees over toes, chest up and
 * hips back), then runs the 20-rep set with a rep ring, and stands for the
 * sign-off. 1,000 chalk particles drift and puff at the bottom of every rep
 * (the element count). Nothing is drawn below y=1440.
 */
import { BASE_CSS, script } from './base';
import { composition, type FlagshipReel } from './kit';

const DUR = 20;

const BODY = String.raw`
var BG=[21,23,26],CHALK=[236,234,228],ACC=[255,107,44],BODYC=[226,224,218],MUTE=[120,124,130];
var F=1250,AX=470;
var DUST=[];for(var i=0;i<1100;i++)DUST.push([R()*W,200+R()*1240,R()*6.283,.2+R()*.5,1+R()*2.2,R()]);
function depth(t){if(t<2.4)return .5-.5*Math.cos(Math.PI*seg(t,.6,2.2));if(t<12.2)return lerp(1,.88,eio(seg(t,2.4,3.2)))+.02*Math.sin(t*2);if(t<16.4){var u=(t-12.2)/1.4;return lerp(.88,.5-.5*Math.cos(u*6.283),seg(t,12.2,12.7))}return lerp(.5-.5*Math.cos((16.4-12.2)/1.4*6.283),0,eo(seg(t,16.4,17.2)))}
function pose(d){var a1=.12+.5*d,a2=.08+1.32*d,a3=.1+.62*d;var A=[AX,F-24];var K=[A[0]+230*Math.sin(a1),A[1]-230*Math.cos(a1)];var Hp=[K[0]-240*Math.sin(a2),K[1]-240*Math.cos(a2)];
  var S=[Hp[0]+290*Math.sin(a3),Hp[1]-290*Math.cos(a3)];var Hd=[S[0]+86*Math.sin(a3),S[1]-86*Math.cos(a3)];var aa=lerp(.25,1.55,d);var Hn=[S[0]+230*Math.sin(aa),S[1]+230*Math.cos(aa)];var T=[A[0]+130,F-8];return {A:A,K:K,H:Hp,S:S,Hd:Hd,Hn:Hn,T:T,a3:a3}}
function limb(p,q,w,col){g.strokeStyle=col;g.lineWidth=w;g.lineCap='round';g.beginPath();g.moveTo(p[0],p[1]);g.lineTo(q[0],q[1]);g.stroke();ELEMENTS++}
function figure(P,a){var c=rgba(BODYC,a);limb([P.A[0]-30,F-14],P.T,30,c);limb(P.A,P.K,46,c);limb(P.K,P.H,54,c);limb(P.H,P.S,64,c);limb(P.S,P.Hn,30,c);circ(P.Hd[0],P.Hd[1],50,c)}
function dust(t,puff){for(var i=0;i<DUST.length;i++){var q=DUST[i];var x=q[0]+Math.sin(t*q[3]+q[2])*30,y=q[1]+Math.cos(t*q[3]*.7+q[2])*24-((t*12*q[3])%60);var near=cl(1-Math.abs(y-F)/300);
  var px=0,py=0;if(puff>0&&q[5]<.35){var dx=x-AX;px=Math.sign(dx)*puff*60*q[5];py=-puff*80*q[5]}circ(x+px,y+py,q[4],rgba(CHALK,.05+.18*near+.3*puff*(q[5]<.35?near:0)))}}
function guide(p,q,a,dash){g.strokeStyle=rgba(ACC,a);g.lineWidth=5;if(dash)g.setLineDash([14,12]);g.beginPath();g.moveTo(p[0],p[1]);g.lineTo(q[0],q[1]);g.stroke();g.setLineDash([]);ELEMENTS++}
function tick(x,y,a){circ(x,y,28,rgba(ACC,a));g.strokeStyle=rgba(BG,a);g.lineWidth=6;g.lineCap='round';g.beginPath();g.moveTo(x-12,y);g.lineTo(x-3,y+10);g.lineTo(x+13,y-10);g.stroke();ELEMENTS++}
function repRing(t,a){if(a<=0)return;var f=seg(t,12.2,16.2);g.save();g.globalAlpha=a;var cx=860,cy=640,r=110;
  g.lineWidth=18;g.strokeStyle=rgba(CHALK,.1);g.beginPath();g.arc(cx,cy,r,0,6.283);g.stroke();for(var i=0;i<20;i++){if(i/20>=f)break;g.strokeStyle=rgba(ACC);g.beginPath();g.arc(cx,cy,r,-Math.PI/2+i/20*6.283+.04,-Math.PI/2+(i+1)/20*6.283-.04);g.stroke();ELEMENTS++}
  text(String(Math.max(1,Math.ceil(f*20))),cx,cy+26,'600 76px "Inter Display",Inter,sans-serif',rgba(CHALK),'center');text('reps',cx,cy+64,'500 22px "JetBrains Mono",monospace',rgba(MUTE),'center');g.restore()}
function scene(t){g.fillStyle=rgba(BG);g.fillRect(0,0,W,H);ELEMENTS++;
  /* floor and a rubber mat */var fg=g.createLinearGradient(0,F,0,H);fg.addColorStop(0,'#24272B');fg.addColorStop(1,'#15171A');g.fillStyle=fg;g.fillRect(0,F,W,H-F);ELEMENTS++;rr(180,F-6,720,12,6,'rgba(255,255,255,.06)');
  var spot=g.createRadialGradient(AX+60,700,40,AX+60,800,700);spot.addColorStop(0,'rgba(255,255,255,.06)');spot.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=spot;g.fillRect(0,0,W,F);ELEMENTS++;
  var d=depth(t);var P=pose(d);
  /* ghost trail during the reps */if(t>12.2&&t<16.4){for(var k=1;k<=3;k++){figure(pose(depth(t-k*.09)),.08)}}
  var bottom=t>12.2&&t<16.4?Math.max(0,Math.cos(((t-12.2)/1.4)*6.283+Math.PI)):0;bottom=Math.pow(bottom,6);var puff=Math.max(bottom,win(t,2.4,3.4,.4));
  dust(t,puff);figure(P,1-.75*seg(t,16.3,16.9));
  /* cue 1: feet planted, shoulder-width marks on the floor */var c1=win(t,3,12.2,.4);if(c1>0){guide([AX-80,F+30],[AX+170,F+30],c1,false);for(var s=-1;s<=1;s+=2){guide([AX+45+s*125,F+10],[AX+45+s*125,F+50],c1,false)}text('shoulder-width',AX+45,F+90,'500 28px "JetBrains Mono",monospace',rgba(ACC,c1),'center');tick(AX+260,F+30,c1*seg(t,4.4,4.8))}
  /* cue 2: knee over toes */var c2=win(t,5.9,12.2,.4);if(c2>0){guide(P.K,[P.K[0],F],c2,true);tick(P.K[0]+70,P.K[1]-10,c2*seg(t,7.4,7.8))}
  /* cue 3: chest up, hips back */var c3=win(t,9,12.2,.4);if(c3>0){var up=[P.S[0]+130*Math.sin(P.a3+.9),P.S[1]-130*Math.cos(P.a3+.9)];guide([P.H[0],P.H[1]],[P.H[0]-120,P.H[1]],c3,false);
    g.fillStyle=rgba(ACC,c3);g.beginPath();g.moveTo(P.H[0]-140,P.H[1]);g.lineTo(P.H[0]-112,P.H[1]-16);g.lineTo(P.H[0]-112,P.H[1]+16);g.closePath();g.fill();ELEMENTS++;tick(up[0]+50,up[1],c3*seg(t,10.6,11))}
  repRing(t,win(t,12.2,16.8,.4))}
`;

const CSS =
  BASE_CSS +
  `
.hf-root{--ink:#ECEAE4;--soft:#CFCCC4;--mute:#8A8E94;--accent:#FF6B2C;--on:#1A0A02}
.cap{top:150px}.cap h2{font-size:104px}
.cap .n{display:inline-block;width:84px;height:84px;border-radius:50%;background:var(--accent);color:#1A0A02;text-align:center;font:600 54px/84px var(--font);margin-right:22px;vertical-align:10px;letter-spacing:0}
`;

const HTML = `
<div class="cap" data-in="0.3" data-out="2.5"><div class="k">Form check</div><h2>Squat better<br>in 3 cues</h2></div>
<div class="cap" data-in="3" data-out="5.8"><h2><i class="n">1</i>Feet<br><em>shoulder-width</em></h2></div>
<div class="cap" data-in="5.9" data-out="8.9"><h2><i class="n">2</i>Knees track<br>over toes</h2></div>
<div class="cap" data-in="9" data-out="12.1"><h2><i class="n">3</i>Chest up,<br>sit back</h2></div>
<div class="cap" data-in="12.2" data-out="16.2" style="right:320px"><div class="k">Set 1 of 3</div><h2>20 slow reps</h2><p>3 seconds down, each one</p></div>
<div class="word" style="top:260px" data-in="16.3" data-out="20.5"><h1 style="font-size:190px">Again<br><span style="color:var(--accent)">tomorrow</span></h1></div>
`;

export const SQUAT: FlagshipReel = {
  slug: 'air-squat-form-tip',
  title: 'Air squat form tip',
  category: 'Fitness',
  tags: ['fitness', 'form', 'workout'],
  description: 'A form tip in a dark gym: a jointed athlete holds the bottom of a squat while three cues are drawn on the body, then runs 20 reps with a rep ring as chalk dust puffs.',
  prompt:
    'A 20-second fitness reel: three cues for better air squats drawn on a side-on athlete holding the bottom position (feet shoulder-width, knees track over toes, chest up and sit back), then a 20-rep set with a rep ring and "3 seconds down", then "Again tomorrow". Dark gym, chalk dust, one orange accent, voice-over, music and sound effects; no social prompts.',
  duration: DUR,
  music: 'stomp',
  sfx: [
    { at: 2.4, kind: 'thump' },
    { at: 4.8, kind: 'tick' },
    { at: 7.8, kind: 'tick' },
    { at: 11, kind: 'tick' },
    { at: 16.2, kind: 'pop' },
    { at: 16.3, kind: 'chime' },
  ],
  html: composition(DUR, HTML, CSS, script(5111, BODY)),
};
