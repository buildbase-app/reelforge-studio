/**
 * Hand-polished reel: "Fieldnote one-click publish" (fictional product).
 * 21 s on a cream page with a dot grid, like a notebook.
 *
 * The hook is the chore: the same post pasted four times, with keycaps. Then
 * the Fieldnote window, the cursor presses Publish, and the post's words fly
 * as ink to four channel cards that tick off one by one. The time saved and
 * the end card follow. The 1,200 grid dots breathe in a slow wave and the
 * flying words are separate shapes, which is where the element count comes
 * from. Nothing is drawn below y=1440 except the quiet grid.
 */
import { BASE_CSS, script } from './base';
import { composition, type FlagshipReel } from './kit';

const DUR = 23;

const BODY = String.raw`
var PAPER=[246,241,231],INK=[31,27,22],SOFT=[120,110,98],LINE=[31,27,22],ACC=[31,111,92],CARD=[255,253,248];
function grid(t,k){for(var r=0;r<40;r++)for(var c=0;c<30;c++){var x=24+c*36,y=((24+r*48-t*9)%1920+1920)%1920;var w=Math.sin(c*.25+r*.18-t*1.4);circ(x,y,1.6+.7*w*k,rgba(INK,.1+.05*w*k))}}
function bars(x,y,w,rows,seed,col,a){for(var i=0;i<rows;i++){var ww=w*(i==rows-1?.55:.82+.18*Math.sin(seed+i*1.7));rr(x,y+i*30,ww,14,7,rgba(col,a))}}
function post(x,y,s,a,tilt){g.save();g.globalAlpha=a;g.translate(x,y);g.rotate(tilt||0);g.scale(s,s);
  g.shadowColor='rgba(31,27,22,.12)';g.shadowBlur=30;g.shadowOffsetY=10;rr(-300,-170,600,340,24,rgba(CARD));g.shadowColor='transparent';
  rr(-300,-170,600,340,24,null,rgba(LINE,.1),2);rr(-260,-130,260,30,10,rgba(INK,.85));bars(-260,-70,520,5,3,SOFT,.45);g.restore()}
function key(x,y,lbl,a){g.save();g.globalAlpha=a;rr(x,y,112,96,18,rgba(CARD),rgba(LINE,.18),3);rr(x+4,y+86,104,8,4,rgba(LINE,.08));text(lbl,x+56,y+62,'500 40px "JetBrains Mono",monospace',rgba(INK),'center');g.restore()}
function cursor(x,y,press){g.save();g.translate(x,y);g.scale(1-press*.15,1-press*.15);g.fillStyle=rgba(INK);g.beginPath();g.moveTo(0,0);g.lineTo(0,54);g.lineTo(14,41);g.lineTo(25,64);g.lineTo(34,60);g.lineTo(23,37);g.lineTo(41,37);g.closePath();g.fill();g.strokeStyle='#fff';g.lineWidth=3;g.stroke();ELEMENTS++;g.restore()}
var ROWS=['Spring launch post','Newsletter #48','Pricing update','Hiring post'];
var CH=[['Blog','fieldnote.blog'],['Newsletter','2,140 readers'],['Social','@fieldnote'],['Community','forum']];
function app(t,a,press,pub){if(a<=0)return;g.save();g.globalAlpha=a;var x=80,y=520,w=920,h=640;
  g.shadowColor='rgba(31,27,22,.16)';g.shadowBlur=60;g.shadowOffsetY=24;rr(x,y,w,h,28,rgba(CARD));g.shadowColor='transparent';
  rr(x,y,w,64,{upperLeft:28,upperRight:28,lowerLeft:0,lowerRight:0},rgba([238,232,220]));for(var i=0;i<3;i++)circ(x+38+i*30,y+32,9,rgba(INK,.18));
  text('Fieldnote',x+w/2,y+42,'500 28px "Inter Display",Inter,sans-serif',rgba(SOFT),'center');
  /* sidebar */rr(x,y+64,250,h-64,{upperLeft:0,upperRight:0,lowerLeft:28,lowerRight:0},rgba([243,238,228]));
  for(var i=0;i<4;i++){var sel=i==0;if(sel)rr(x+14,y+90+i*64,222,52,12,rgba(INK,.06));text(ROWS[i],x+32,y+124+i*64,'500 24px "Inter Display",Inter,sans-serif',rgba(sel?INK:SOFT),'left')}
  /* editor */text('Spring launch post',x+300,y+150,'600 46px "Inter Display",Inter,sans-serif',rgba(INK),'left');
  text('Draft · 412 words',x+300,y+196,'500 24px "JetBrains Mono",monospace',rgba(SOFT),'left');
  bars(x+300,y+250,560,8,1,SOFT,.4*(1-pub*.6));
  /* publish button */var bx=x+w-230,by=y+96;var bs=1-press*.06;g.save();g.translate(bx+90,by+30);g.scale(bs,bs);rr(-100,-34,200,68,34,rgba(ACC));text(pub>0?'Published':'Publish',0,12,'600 30px "Inter Display",Inter,sans-serif','#fff','center');g.restore();
  g.restore()}
var FLY=[];for(var i=0;i<480;i++)FLY.push({sx:380+R()*560,sy:780+R()*240,ch:i%4,d:R()*.5,cv:(R()-.5)*300,w:10+R()*34});
function fly(t,t0){var f0=t-t0;if(f0<0||f0>4.2)return;for(var i=0;i<FLY.length;i++){var p=FLY[i];var f=eio(cl((f0-p.d-p.ch*.35)/1.4));if(f<=0||f>=1)continue;
  var tx=145+p.ch*230+50,ty=1300;var x=lerp(p.sx,tx,f)+Math.sin(f*Math.PI)*p.cv,y=lerp(p.sy,ty,f)-Math.sin(f*Math.PI)*180;rr(x,y,p.w*(1-f*.6),8,4,rgba(f>.8?ACC:INK,.75*(1-f*.5)))}}
function channels(t,a,t0){if(a<=0)return;g.save();g.globalAlpha=a;for(var i=0;i<4;i++){var x=80+i*232,y=1230;var done=seg(t,t0+1.2+i*.55,t0+1.5+i*.55);
  rr(x,y,212,170,22,rgba(CARD),rgba(done>0?ACC:LINE,done>0?.6:.12),3);text(CH[i][0],x+22,y+56,'600 30px "Inter Display",Inter,sans-serif',rgba(INK),'left');text(CH[i][1],x+22,y+92,'500 20px "JetBrains Mono",monospace',rgba(SOFT),'left');
  if(done>0){var s=back(done);circ(x+172,y+130,22*s,rgba(ACC));g.strokeStyle='#fff';g.lineWidth=5;g.lineCap='round';g.beginPath();g.moveTo(x+162,y+130);g.lineTo(x+170,y+138);g.lineTo(x+183,y+122);g.stroke();ELEMENTS++}
  else text('queued',x+22,y+140,'500 20px "JetBrains Mono",monospace',rgba(SOFT,.6),'left')}g.restore()}
function toast(t,a){if(a<=0)return;g.save();g.globalAlpha=a;var y=lerp(1080,1060,eo(a));rr(260,y,560,84,42,rgba(INK));circ(310,y+42,14,rgba([120,210,170]));text('Published to 4 channels',560,y+54,'500 32px "Inter Display",Inter,sans-serif','#fff','center');g.restore()}
function hours(t,a){if(a<=0)return;g.save();g.globalAlpha=a;/* a week as 40 hour blocks, 3 of them handed back */
  for(var i=0;i<40;i++){var x=150+(i%10)*80,y=760+Math.floor(i/10)*90;var back3=i>=37;var f=back3?eo(seg(t,14.6+(i-37)*.25,15.2+(i-37)*.25)):0;
    rr(x,y-f*30,64,70,12,rgba(back3?mix(INK,ACC,f):INK,back3?.12+.88*f:.1))}
  g.restore()}
function scene(t){g.fillStyle=rgba(PAPER);g.fillRect(0,0,W,H);ELEMENTS++;grid(t,1);
  /* hook: one post, pasted again and again */
  var hk=1-seg(t,3.8,4.3);if(hk>0){for(var k=3;k>=0;k--){var f=eo(seg(t,.5+k*.55,1+k*.55));if(k==0)f=1;post(540+k*26*f,920+k*60*f,1-.04*k,hk*(k==0?1:f*.9),(k%2?1:-1)*.03*k*f)}
    key(300,1300,'⌘C',hk*win(t,.6,3.9));key(440,1300,'⌘V',hk*win(t,.9,3.9));key(580,1300,'×4',hk*win(t,1.4,3.9))}
  var aa=eo(seg(t,4,4.8))*(1-seg(t,13.9,14.3));var press=win(t,8.3,8.7,.15);var pub=seg(t,8.5,8.8);
  app(t,aa,press,pub);
  if(t>4.8&&t<9){var f=eio(seg(t,6.6,8.3));cursor(lerp(560,850,f),lerp(1100,640,f),press)}
  fly(t,8.6);channels(t,aa*seg(t,8.4,8.9),8.6);toast(t,win(t,11.8,13.9,.3));
  hours(t,win(t,14.1,17.6,.4))}
`;

const CSS =
  BASE_CSS +
  `
.hf-root{--ink:#1F1B16;--soft:#4A4238;--mute:#8A7F70;--card:#FFFDF8;--line:rgba(31,27,22,.12);--accent:#1F6F5C;--on:#fff}
.cap h2{font-size:104px}
`;

const HTML = `
<div class="cap" data-in="0.3" data-out="4"><div class="k">The weekly chore</div><h2>Stop copy-pasting posts</h2></div>
<div class="cap" data-in="4.1" data-out="8.4"><div class="k">New in Fieldnote</div><h2>Publish <em>everywhere</em></h2></div>
<div class="cap" data-in="8.6" data-out="13.9"><div class="k">One click</div><h2>Every channel</h2></div>
<div class="cap c" data-in="14.1" data-out="17.6"><div class="k">Per writer, per week</div><h2><span data-count="3" data-a="14.6" data-b="15.6">0</span> hours back</h2></div>
<div class="chip" style="top:1180px;color:var(--mute);font-size:32px" data-in="15" data-out="17.6">Illustrative estimate for a 4-channel team</div>
<div class="word" style="top:620px" data-in="17.8" data-out="23.5"><h1>Fieldnote</h1><p>Write once. Publish everywhere</p><span class="cta">Try it free</span></div>
<div class="brand" style="top:1100px" data-in="18.6" data-out="23.5">fieldnote.example · fictional product</div>
`;

export const FIELDNOTE: FlagshipReel = {
  slug: 'fieldnote-one-click-publish',
  title: 'Fieldnote one-click publish',
  category: 'SaaS feature demo',
  tags: ['saas', 'feature', 'ui-demo'],
  description: 'A feature demo for Fieldnote, a fictional writing tool: one post pasted four times becomes one Publish click, and the words fly to four channels that tick off one by one.',
  prompt:
    'Show off the new "Publish everywhere" button in Fieldnote, a fictional content tool, in 23 seconds. Open on the chore of pasting one post four times, then the app window: the cursor presses Publish and the post goes out to a blog, a newsletter and two social channels, each ticking off. Then three hours saved a week and an end card with "Try it free". Cream paper look, voice-over, music and sound effects; no social prompts.',
  duration: DUR,
  music: 'bright',
  sfx: [
    { at: 0.6, kind: 'tick' },
    { at: 0.9, kind: 'tick' },
    { at: 1.4, kind: 'tick' },
    { at: 8.5, kind: 'pop' },
    { at: 9.8, kind: 'tick' },
    { at: 10.35, kind: 'tick' },
    { at: 10.9, kind: 'tick' },
    { at: 11.45, kind: 'chime' },
  ],
  html: composition(DUR, HTML, CSS, script(4202, BODY)),
};
