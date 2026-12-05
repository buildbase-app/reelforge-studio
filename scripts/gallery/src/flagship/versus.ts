/**
 * Hand-polished reel: "Manual vs agent editing". 24 s, a split screen on a
 * dark neutral, claims kept general and the numbers marked illustrative.
 *
 * Left, by hand: a timeline where a cursor drags and trims clips while the
 * minutes tick. Right, the agent: a scene file types itself, then a batch of
 * twenty reels renders at once, each thumbnail a grid of pixels filling in.
 * Then minutes per reel as three bars, and the closing line. The timeline's
 * waveform and the 800 thumbnail pixels are the element count. Nothing is
 * drawn below y=1440.
 */
import { BASE_CSS, script } from './base';
import { composition, type FlagshipReel } from './kit';

const DUR = 23;

const BODY = String.raw`
var BG=[17,17,19],PANEL=[26,26,30],INK=[236,236,240],MUTE=[120,120,132],ACC=[124,156,255],WARM=[230,150,90],CLIP=[[90,96,112],[110,100,140],[80,120,110]];
var MAN=[['{',MUTE],['  "theme": "midnight",',INK],['  "scenes": [',INK],['    { "engine": "hyperframes",',INK],['      "seconds": 6 },',INK],['    { "engine": "remotion",',INK],['      "seconds": 8 }',INK],['  ]',INK],['}',MUTE]];
var PIX=[];for(var k=0;k<20;k++){var hue=[[124,156,255],[255,160,110],[120,210,170],[240,200,100],[200,140,240]][k%5];for(var p=0;p<40;p++)PIX.push([k,p,R(),hue])}
function panel(x,y,w,h,a,title){g.save();g.globalAlpha=a;rr(x,y,w,h,26,rgba(PANEL),'rgba(255,255,255,.07)',2);text(title,x+28,y+52,'600 34px "Inter Display",Inter,sans-serif',rgba(INK));g.restore()}
function byHand(t,a){if(a<=0)return;panel(40,470,480,840,a,'By hand');g.save();g.globalAlpha=a;
  /* tracks and clips, one being dragged back and forth */for(var r=0;r<3;r++){rr(64,560+r*92,432,72,12,'rgba(255,255,255,.04)');for(var c=0;c<4;c++){var x=70+c*108,w=96;if(r==1&&c==2){x+=Math.sin(t*2.6)*30*seg(t,3.6,4.4);w+=Math.sin(t*1.7)*12}rr(x,566+r*92,w,60,10,rgba(CLIP[r],.9))}}
  var dx=70+2*108+Math.sin(t*2.6)*30*seg(t,3.6,4.4)+48,dy=566+92+30;g.fillStyle=rgba(INK);g.beginPath();g.moveTo(dx,dy);g.lineTo(dx,dy+40);g.lineTo(dx+11,dy+30);g.lineTo(dx+20,dy+48);g.lineTo(dx+27,dy+45);g.lineTo(dx+18,dy+27);g.lineTo(dx+32,dy+27);g.closePath();g.fill();ELEMENTS++;
  /* waveform */for(var i=0;i<340;i++){var x=66+i*1.27;var h=6+Math.abs(Math.sin(i*.31-t*3)*Math.sin(i*.07-t*.4))*44;g.fillStyle=rgba(MUTE,.55);g.fillRect(x,900-h/2+0,1.2,h);ELEMENTS++}
  var ph=66+((t*40)%430);g.fillStyle=rgba(WARM);g.fillRect(ph,548,3,380);ELEMENTS++;
  /* the clock */var m=Math.floor(lerp(0,45,seg(t,3.6,13.6)));text(m+' min',64,1040,'600 72px "Inter Display",Inter,sans-serif',rgba(WARM));text('and counting',64,1086,'500 26px "JetBrains Mono",monospace',rgba(MUTE));
  var L=['Drag every cut','Retime by eye','One reel at a time'];for(var i=0;i<3;i++){var la=seg(t,4+i*.6,4.4+i*.6);text('· '+L[i],64,1160+i*44,'500 30px "Inter Display",Inter,sans-serif',rgba(INK,.75*la))}g.restore()}
function agent(t,a){if(a<=0)return;panel(560,470,480,840,a,'Agent');g.save();g.globalAlpha=a;
  var n=Math.floor(seg(t,7.4,10.2)*9.99);for(var i=0;i<MAN.length;i++){if(i>n)break;text(MAN[i][0],584,560+i*30,'500 22px "JetBrains Mono",monospace',rgba(MAN[i][1],.85))}
  for(var k=0;k<20;k++){var cx=584+(k%5)*88,cy=850+Math.floor(k/5)*110;var start=11+k*.15,f=seg(t,start,start+1.1);rr(cx,cy,80,100,10,'rgba(255,255,255,.05)');
    for(var p=0;p<40;p++){var q=PIX[k*40+p];var px=cx+6+(p%5)*14,py=cy+6+Math.floor(p/5)*11.4;var on=(p/40)<f;var sh=.6+.4*Math.sin(t*3+q[2]*6);g.fillStyle=on?rgba(mix(q[3],[255,255,255],q[2]*.3),.55+.35*sh):rgba(MUTE,.14+.1*Math.sin(t*6+p+k));g.fillRect(px,py,11,8.6);ELEMENTS++}
    if(f>=1){circ(cx+70,cy+10,9,rgba(ACC))}}
  var done=Math.round(20*seg(t,11,14.2));text(done+' / 20 rendered',584,1290,'500 26px "JetBrains Mono",monospace',rgba(done==20?ACC:MUTE));g.restore()}
function bars(t,a){if(a<=0)return;g.save();g.globalAlpha=a;var B=[['By hand',45,WARM],['Template tool',20,MUTE],['Agent + manifest',6,ACC]];
  for(var i=0;i<3;i++){var y=640+i*190;var f=eo(seg(t,14.6+i*.5,15.8+i*.5));text(B[i][0],96,y,'500 38px "Inter Display",Inter,sans-serif',rgba(INK,.9));rr(96,y+26,Math.max(16,840*B[i][1]/45*f),56,14,rgba(B[i][2],i==1?.6:1));text(Math.round(B[i][1]*f)+' min',984,y,'600 44px "Inter Display",Inter,sans-serif',rgba(i==2?ACC:INK),'right')}g.restore()}
function strip(t,a){if(a<=0)return;g.save();g.globalAlpha=a;for(var k=0;k<14;k++){var x=((k*150-t*70)%2100+2100)%2100-150;var hue=PIX[(k%20)*40][3];rr(x,1010,130,190,16,rgba(hue,.18),rgba(hue,.6),2);for(var r=0;r<4;r++)rr(x+16,1040+r*36,98*(r==3?.5:.8),14,7,rgba(hue,.55))}rr(0,1240,W,6,3,'rgba(255,255,255,.08)');var ph=((t*90)%W);rr(ph,1226,4,34,2,rgba(ACC));g.restore()}
function scene(t){g.fillStyle=rgba(BG);g.fillRect(0,0,W,H);ELEMENTS++;
  var cols=1-.9*win(t,14.4,24,.6);byHand(t,lerp(.35,1,seg(t,.3,.9))*cols*(t<7.4?1:lerp(1,.55,seg(t,7.4,8))));agent(t,lerp(.35,1,seg(t,.3,.9))*cols*lerp(.4,1,seg(t,7.2,7.8)));bars(t,win(t,14.4,18.5,.5));strip(t,seg(t,18.6,19.4))}
`;

const CSS =
  BASE_CSS +
  `
.hf-root{--ink:#ECECF0;--soft:#C8C8D2;--mute:#787884;--accent:#7C9CFF;--on:#0A0F24}
.cap{top:150px}.cap h2{font-size:96px}
`;

const HTML = `
<div class="cap" data-in="0.3" data-out="3.5"><div class="k">Same reel, two ways</div><h2>By hand, or<br>with an <em>agent?</em></h2></div>
<div class="cap" data-in="3.6" data-out="6.9"><div class="k">By hand</div><h2 style="font-size:84px">Every cut, dragged</h2></div>
<div class="cap" data-in="7.4" data-out="14.3"><div class="k">With an agent</div><h2 style="font-size:84px">Write it. Render it.</h2><p style="font-size:40px">Repeatable · on brand · 20 at once</p></div>
<div class="cap" data-in="14.4" data-out="18.5"><div class="k">Minutes per reel</div><h2 style="font-size:84px">45 → <em>6</em></h2></div>
<div class="brand" style="top:1220px" data-in="15" data-out="18.5">Illustrative, varies by reel</div>
<div class="word" style="top:600px" data-in="18.6" data-out="23.5"><h1 style="font-size:130px">Let the agent<br>do the <span style="color:var(--accent)">timeline</span></h1></div>
`;

export const VERSUS: FlagshipReel = {
  slug: 'manual-vs-agent-editing',
  title: 'Manual vs agent editing',
  category: 'Comparison',
  tags: ['comparison', 'workflow', 'agents'],
  description: 'A split-screen comparison: a timeline where every cut is dragged by hand, against an agent that writes the scene file and renders a batch of twenty, then minutes per reel.',
  prompt:
    'A 23-second comparison of editing short videos by hand and letting an agent write the scene manifest and render it. Split screen: a timeline where a cursor drags clips while the minutes tick, against a scene file typing itself and a batch of twenty reels rendering at once; then minutes per reel as bars (45 by hand, 20 with a template tool, 6 with an agent, illustrative); end on "Let the agent do the timeline". Keep claims general, voice-over, music and sound effects.',
  duration: DUR,
  music: 'bright',
  sfx: [
    { at: 4, kind: 'tick' },
    { at: 4.6, kind: 'tick' },
    { at: 5.2, kind: 'tick' },
    { at: 12, kind: 'tick' },
    { at: 13, kind: 'tick' },
    { at: 16, kind: 'pop' },
    { at: 16.5, kind: 'pop' },
    { at: 11, kind: 'riser' },
    { at: 14.2, kind: 'chime' },
    { at: 15.6, kind: 'pop' },
  ],
  html: composition(DUR, HTML, CSS, script(5717, BODY)),
};
